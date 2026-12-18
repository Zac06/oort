//! Live dictation: the default microphone is captured natively (no webview permission prompts), cut into
//! phrases at pauses, and each phrase is transcribed with the model chosen in Settings.
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use whisper_rs::{FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters};

const RATE: usize = 16_000;
const FRAME: usize = RATE / 10; // 100 ms
// shortcut: fixed loudness gate. Quiet microphones may need a lower value; make it a setting if that comes up.
const SPEECH_RMS: f32 = 0.012;

static SESSION: Mutex<Option<Arc<AtomicBool>>> = Mutex::new(None);

#[derive(Serialize, Clone)]
#[serde(tag = "kind", rename_all = "lowercase")]
enum Event {
    Level { level: f32 },
    Text { text: String },
    Error { message: String },
    Done,
}

/// Linear resampler from the microphone rate to 16 kHz that keeps its position between calls.
struct Resampler {
    step: f64,
    pos: f64,
    src: Vec<f32>,
}

impl Resampler {
    fn new(from_rate: u32) -> Self {
        Resampler { step: from_rate as f64 / RATE as f64, pos: 0.0, src: Vec::new() }
    }

    fn process(&mut self, input: &[f32], out: &mut Vec<f32>) {
        self.src.extend_from_slice(input);
        while self.pos + 1.0 < self.src.len() as f64 {
            let i = self.pos as usize;
            let frac = (self.pos - i as f64) as f32;
            out.push(self.src[i] + (self.src[i + 1] - self.src[i]) * frac);
            self.pos += self.step;
        }
        let used = (self.pos as usize).min(self.src.len());
        self.src.drain(..used);
        self.pos -= used as f64;
    }
}

const STALL: Duration = Duration::from_secs(2);
/// Extra time before the first samples are expected (some sound servers take a moment to start a capture).
const STARTUP_GRACE: Duration = Duration::from_secs(4);

/// Notices a microphone that stopped delivering audio (suspended, unplugged, or a stalled stream).
struct Stall {
    since: std::time::Instant,
}

impl Stall {
    /// True once `STALL` has passed without any samples; then it starts counting again.
    fn check(&mut self, got_samples: bool, now: std::time::Instant) -> bool {
        if got_samples {
            self.since = now;
            false
        } else if now.duration_since(self.since) >= STALL {
            self.since = now;
            true
        } else {
            false
        }
    }
}

fn rms(frame: &[f32]) -> f32 {
    (frame.iter().map(|s| s * s).sum::<f32>() / frame.len().max(1) as f32).sqrt()
}

/// Cuts a 16 kHz stream into phrases: after a pause that follows some speech, or at 20 seconds.
#[derive(Default)]
struct Chunker {
    speech: usize,
    silence: usize,
    buf: Vec<f32>,
}

impl Chunker {
    fn push(&mut self, frame: &[f32]) -> Option<Vec<f32>> {
        self.buf.extend_from_slice(frame);
        if rms(frame) > SPEECH_RMS {
            self.speech += 1;
            self.silence = 0;
        } else {
            self.silence += 1;
        }
        if self.speech == 0 {
            // Nothing said yet: keep only a short lead-in so the first word is not clipped.
            let keep = 3 * FRAME;
            if self.buf.len() > keep {
                self.buf.drain(..self.buf.len() - keep);
            }
            return None;
        }
        if (self.silence >= 7 && self.speech >= 3) || self.buf.len() >= 20 * RATE {
            return Some(self.take());
        }
        None
    }

    fn flush(&mut self) -> Option<Vec<f32>> {
        if self.speech >= 2 { Some(self.take()) } else { None }
    }

    fn take(&mut self) -> Vec<f32> {
        self.speech = 0;
        self.silence = 0;
        std::mem::take(&mut self.buf)
    }
}

fn transcribe_chunk(ctx: &WhisperContext, audio: &[f32], language: Option<&str>, translate: bool) -> Result<String, String> {
    let mut audio = audio.to_vec();
    if audio.len() < RATE + 1600 {
        audio.resize(RATE + 1600, 0.0); // whisper needs at least a second of input
    }
    let mut state = ctx.create_state().map_err(|e| e.to_string())?;
    let mut params = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
    params.set_n_threads(std::thread::available_parallelism().map(|n| n.get().min(8) as i32).unwrap_or(4));
    params.set_language(language);
    params.set_translate(translate);
    params.set_single_segment(true);
    params.set_no_context(true);
    params.set_print_special(false);
    params.set_print_progress(false);
    params.set_print_realtime(false);
    params.set_print_timestamps(false);
    state.full(params, &audio).map_err(|e| format!("Transcription failed: {e}"))?;
    let mut text = String::new();
    for index in 0..state.full_n_segments() {
        if let Some(segment) = state.get_segment(index) {
            text.push_str(segment.to_str().unwrap_or_default());
        }
    }
    let text = text.trim().to_string();
    // Whisper reports silence and noise as "[BLANK_AUDIO]", "(music)" and similar.
    let noise = (text.starts_with('[') && text.ends_with(']')) || (text.starts_with('(') && text.ends_with(')'));
    Ok(if noise { String::new() } else { text })
}

/// Keeps the microphone open; dropping it stops capturing.
enum Capture {
    Stream(#[allow(dead_code)] cpal::Stream), // held only to keep the microphone open
    Process(std::process::Child),
}

impl Drop for Capture {
    fn drop(&mut self) {
        if let Capture::Process(child) = self {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

/// Opens one input device and starts streaming its mono samples into `shared`.
fn open_device(device: &cpal::Device, shared: &Arc<Mutex<Vec<f32>>>) -> Result<(Capture, u32, String), String> {
    use cpal::traits::{DeviceTrait, StreamTrait};
    let config = device.default_input_config().map_err(|e| e.to_string())?;
    let rate = config.sample_rate().0;
    let channels = config.channels().max(1) as usize;
    let format = config.sample_format();
    let stream_config: cpal::StreamConfig = config.into();
    let on_error = |e| eprintln!("microphone error: {e}");
    // Mixes each frame down to mono and appends it to the shared buffer.
    macro_rules! input {
        ($t:ty, $to_f32:expr) => {{
            let shared = shared.clone();
            device.build_input_stream(
                &stream_config,
                move |data: &[$t], _| {
                    let mut buf = shared.lock().unwrap();
                    for frame in data.chunks(channels) {
                        buf.push(frame.iter().map(|&s| $to_f32(s)).sum::<f32>() / channels as f32);
                    }
                },
                on_error,
                None,
            )
        }};
    }
    let stream = match format {
        cpal::SampleFormat::F32 => input!(f32, |s: f32| s),
        cpal::SampleFormat::I16 => input!(i16, |s: i16| s as f32 / 32768.0),
        cpal::SampleFormat::U16 => input!(u16, |s: u16| (s as f32 - 32768.0) / 32768.0),
        other => return Err(format!("unsupported sample format {other:?}")),
    }
    .map_err(|e| e.to_string())?;
    stream.play().map_err(|e| e.to_string())?;
    let label = format!("microphone \"{}\" at {rate} Hz, {channels} channel(s)", device.name().unwrap_or_default());
    Ok((Capture::Stream(stream), rate, label))
}

/// Lower is tried first. Sound-server devices work when raw hardware is busy or ALSA has no "default" configured.
fn device_rank(name: &str) -> u8 {
    let name = name.to_lowercase();
    if name.starts_with("pipewire") || name.starts_with("pulse") {
        0
    } else if name == "default" || name.starts_with("sysdefault") {
        1
    } else if name.starts_with("hw:") || name.starts_with("plughw:") {
        3
    } else {
        2
    }
}

/// Tries the host's default input device only. Quiet: nothing else is probed.
fn open_default(shared: &Arc<Mutex<Vec<f32>>>) -> Result<(Capture, u32, String), String> {
    use cpal::traits::HostTrait;
    let device = cpal::default_host().default_input_device().ok_or("no default input device")?;
    open_device(&device, shared).map_err(|e| format!("default: {e}"))
}

/// Last resort: every other input device that opens, sound-server devices first. Listing them makes ALSA open
/// each PCM on the system (JACK, OSS, dsnoop...), which prints a lot of harmless errors, so it comes last.
fn open_any(shared: &Arc<Mutex<Vec<f32>>>) -> Result<(Capture, u32, String), String> {
    use cpal::traits::{DeviceTrait, HostTrait};
    let devices = cpal::default_host().input_devices().map_err(|e| e.to_string())?;
    let mut candidates: Vec<(u8, String, cpal::Device)> = devices
        .map(|d| {
            let name = d.name().unwrap_or_default();
            (device_rank(&name), name, d)
        })
        .filter(|(_, name, _)| name != "default")
        .collect();
    candidates.sort_by_key(|(rank, _, _)| *rank);
    let mut failures = Vec::new();
    for (_, name, device) in &candidates {
        match open_device(device, shared) {
            Ok(found) => return Ok(found),
            Err(e) => failures.push(format!("{name}: {e}")),
        }
    }
    failures.truncate(3);
    Err(if failures.is_empty() { "no other input device was found".into() } else { failures.join("; ") })
}

/// Reads little-endian f32 samples from a capture program's stdout into `shared`.
fn spawn_reader(mut command: std::process::Command, shared: &Arc<Mutex<Vec<f32>>>) -> Result<Capture, String> {
    use std::io::Read;
    use std::process::Stdio;
    let mut child = command.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().map_err(|e| e.to_string())?;
    let mut out = child.stdout.take().ok_or("no output pipe")?;
    let shared = shared.clone();
    std::thread::spawn(move || {
        let mut buf = [0u8; 6400];
        let mut carry: Vec<u8> = Vec::new();
        while let Ok(n) = out.read(&mut buf) {
            if n == 0 {
                break;
            }
            carry.extend_from_slice(&buf[..n]);
            let whole = carry.len() / 4 * 4;
            let mut samples = shared.lock().unwrap();
            samples.extend(carry[..whole].chunks_exact(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]])));
            drop(samples);
            carry.drain(..whole);
        }
    });
    // A capture tool that cannot reach the sound server exits straight away.
    std::thread::sleep(Duration::from_millis(300));
    if let Ok(Some(status)) = child.try_wait() {
        return Err(format!("exited with {status}"));
    }
    Ok(Capture::Process(child))
}

/// PulseAudio and PipeWire (through pipewire-pulse) both serve `parec`, with 16 kHz mono resampling done by the server.
/// Last resort: measured against a PulseAudio server, `parec` delivers nothing for its first two seconds.
#[cfg(target_os = "linux")]
fn open_parec(shared: &Arc<Mutex<Vec<f32>>>) -> Result<(Capture, u32, String), String> {
    let mut command = std::process::Command::new("parec");
    command.args(["--format=float32le", "--rate=16000", "--channels=1", "--latency-msec=100"]);
    spawn_reader(command, shared).map(|capture| (capture, RATE as u32, "parec".to_string())).map_err(|e| format!("parec: {e}"))
}

/// Runs `probe` with stderr silenced. ALSA and JACK print a line for every sound device they cannot open,
/// which is expected while looking for one that works.
#[cfg(unix)]
fn quietly<T>(probe: impl FnOnce() -> T) -> T {
    use std::os::fd::AsRawFd;
    let Ok(null) = std::fs::OpenOptions::new().write(true).open("/dev/null") else {
        return probe();
    };
    // SAFETY: plain fd duplication; stderr is restored before returning.
    unsafe {
        let saved = libc::dup(2);
        libc::dup2(null.as_raw_fd(), 2);
        let result = probe();
        libc::dup2(saved, 2);
        libc::close(saved);
        result
    }
}

#[cfg(not(unix))]
fn quietly<T>(probe: impl FnOnce() -> T) -> T {
    probe()
}

/// Default device, then any other input device that opens, then (Linux) `parec`.
fn open_microphone(shared: &Arc<Mutex<Vec<f32>>>) -> Result<(Capture, u32), String> {
    let mut problems = Vec::new();
    let mut attempts: Vec<Box<dyn Fn() -> Result<(Capture, u32, String), String> + '_>> = vec![Box::new(|| quietly(|| open_default(shared))), Box::new(|| quietly(|| open_any(shared)))];
    #[cfg(target_os = "linux")]
    attempts.push(Box::new(|| open_parec(shared)));
    for attempt in attempts {
        match attempt() {
            Ok((capture, rate, label)) => {
                eprintln!("oort dictation: {label}");
                return Ok((capture, rate));
            }
            Err(e) => problems.push(e),
        }
    }
    let hint = if cfg!(target_os = "linux") { " Install pipewire-alsa (or pulseaudio-utils) so oort can reach your sound server, and check that a microphone is connected and not disabled." } else { "" };
    Err(format!("Could not open the microphone ({}).{hint}", problems.join(" | ")))
}

fn session(app: &AppHandle, model_path: std::path::PathBuf, language: Option<String>, translate: bool, stop: &AtomicBool, ready: &Sender<Result<(), String>>) -> Result<(), String> {
    let ctx = WhisperContext::new_with_params(&model_path, WhisperContextParameters::default()).map_err(|e| format!("Could not load the model: {e}"))?;
    let shared = Arc::new(Mutex::new(Vec::<f32>::new()));
    let (first, rate) = open_microphone(&shared)?;
    let mut microphone = Some(first);
    let _ = ready.send(Ok(()));
    let language = language.filter(|l| !l.trim().is_empty() && l != "auto");
    let mut resampler = Resampler::new(rate);
    let mut chunker = Chunker::default();
    let mut samples: Vec<f32> = Vec::new();
    let say = |audio: Vec<f32>| match transcribe_chunk(&ctx, &audio, language.as_deref(), translate) {
        Ok(text) if !text.is_empty() => {
            let _ = app.emit("dictation", Event::Text { text });
        }
        Ok(_) => {}
        Err(message) => {
            let _ = app.emit("dictation", Event::Error { message });
        }
    };
    let mut drain = |samples: &mut Vec<f32>, last: bool| {
        while samples.len() >= FRAME {
            let frame: Vec<f32> = samples.drain(..FRAME).collect();
            let _ = app.emit("dictation", Event::Level { level: rms(&frame) });
            if let Some(phrase) = chunker.push(&frame) {
                say(phrase);
            }
        }
        if last {
            if let Some(phrase) = chunker.flush() {
                say(phrase);
            }
        }
    };
    let mut stall = Stall { since: std::time::Instant::now() + STARTUP_GRACE };
    let mut reported = false;
    while !stop.load(Ordering::Relaxed) {
        std::thread::sleep(Duration::from_millis(100));
        let raw = std::mem::take(&mut *shared.lock().unwrap());
        if stall.check(!raw.is_empty(), std::time::Instant::now()) {
            eprintln!("oort dictation: no audio for {} s, reopening the microphone", STALL.as_secs());
            microphone = None; // close it first so the same device can be opened again
            match open_microphone(&shared) {
                Ok((reopened, new_rate)) => {
                    microphone = Some(reopened);
                    resampler = Resampler::new(new_rate);
                    reported = false;
                }
                Err(message) if !reported => {
                    reported = true;
                    let _ = app.emit("dictation", Event::Error { message: format!("The microphone stopped sending audio and could not be reopened. {message}") });
                }
                Err(_) => {}
            }
        }
        resampler.process(&raw, &mut samples);
        drain(&mut samples, false);
    }
    drop(microphone);
    let raw = std::mem::take(&mut *shared.lock().unwrap());
    resampler.process(&raw, &mut samples);
    drain(&mut samples, true);
    Ok(())
}

/// Starts listening. Returns once the model is loaded and the microphone is open, or with the reason it could not.
#[tauri::command]
pub async fn dictation_start(app: AppHandle, model_id: String, language: Option<String>, translate: bool) -> Result<(), String> {
    let model_path = crate::transcribe::model_file(&app, &model_id)?;
    let stop = {
        let mut current = SESSION.lock().unwrap();
        if current.is_some() {
            return Err("Dictation is already running".into());
        }
        let flag = Arc::new(AtomicBool::new(false));
        *current = Some(flag.clone());
        flag
    };
    let (tx, rx) = channel::<Result<(), String>>();
    std::thread::spawn(move || {
        if let Err(message) = session(&app, model_path, language, translate, &stop, &tx) {
            let _ = tx.send(Err(message));
        }
        *SESSION.lock().unwrap() = None;
        let _ = app.emit("dictation", Event::Done);
    });
    crate::tools::blocking(move || rx.recv().map_err(|_| "Dictation stopped unexpectedly".to_string())?).await
}

#[tauri::command]
pub fn dictation_stop() {
    if let Some(flag) = SESSION.lock().unwrap().as_ref() {
        flag.store(true, Ordering::Relaxed);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resampler_converts_48k_to_16k() {
        let mut r = Resampler::new(48_000);
        let mut out = Vec::new();
        r.process(&vec![0.5; 4800], &mut out);
        r.process(&vec![0.5; 4800], &mut out);
        assert!((out.len() as i64 - 3200).abs() <= 2, "got {}", out.len());
        assert!(out.iter().all(|s| (s - 0.5).abs() < 1e-6));
    }

    #[test]
    fn reader_turns_a_capture_programs_bytes_into_samples() {
        let shared = Arc::new(Mutex::new(Vec::new()));
        // 1 second of silence as 16 kHz f32 samples, then the program ends.
        let mut command = std::process::Command::new("sh");
        command.args(["-c", "head -c 64000 /dev/zero; sleep 1"]);
        let capture = spawn_reader(command, &shared).expect("the program starts");
        std::thread::sleep(Duration::from_millis(300));
        assert_eq!(shared.lock().unwrap().len(), 16_000);
        drop(capture);
    }

    #[test]
    fn a_program_that_exits_at_once_is_reported() {
        let shared = Arc::new(Mutex::new(Vec::new()));
        let command = std::process::Command::new("false");
        assert!(spawn_reader(command, &shared).is_err());
    }

    #[test]
    fn sound_server_devices_are_tried_before_raw_hardware() {
        assert!(device_rank("pipewire") < device_rank("hw:CARD=PCH,DEV=0"));
        assert!(device_rank("pulse") < device_rank("sysdefault:CARD=PCH"));
    }

    #[test]
    fn speech_after_a_long_silence_is_still_measured_and_cut() {
        let (mut resampler, mut chunker, mut samples) = (Resampler::new(48_000), Chunker::default(), Vec::new());
        let (mut levels, mut phrases) = (Vec::new(), 0);
        let mut feed = |raw: Vec<f32>| {
            resampler.process(&raw, &mut samples);
            while samples.len() >= FRAME {
                let frame: Vec<f32> = samples.drain(..FRAME).collect();
                levels.push(rms(&frame));
                if chunker.push(&frame).is_some() {
                    phrases += 1;
                }
            }
        };
        for _ in 0..50 {
            feed(vec![0.0005; 4800]); // 5 s of near silence, in 100 ms ticks
        }
        for n in 0..10 {
            feed((0..4800).map(|i| 0.3 * (((n * 4800 + i) as f32) * 0.05).sin()).collect()); // 1 s of speech
        }
        for _ in 0..10 {
            feed(vec![0.0005; 4800]); // the pause that ends the phrase
        }
        assert!(levels[..49].iter().all(|l| *l < 0.01), "silence stays quiet");
        assert!(levels[51..59].iter().all(|l| *l > 0.1), "speech after a long silence is measured");
        assert_eq!(phrases, 1);
    }

    #[test]
    fn a_microphone_that_goes_quiet_for_two_seconds_is_flagged_once_per_interval() {
        let start = std::time::Instant::now();
        let mut stall = Stall { since: start };
        assert!(!stall.check(true, start + Duration::from_secs(1)));
        assert!(!stall.check(false, start + Duration::from_millis(2500))); // 1.5 s since the last samples
        assert!(stall.check(false, start + Duration::from_millis(3100))); // 2.1 s
        assert!(!stall.check(false, start + Duration::from_millis(3200))); // counting again
        assert!(!stall.check(true, start + Duration::from_secs(4)));
    }

    #[test]
    #[ignore = "needs a running PulseAudio or PipeWire server"]
    fn opens_a_microphone_through_the_sound_server() {
        let shared = Arc::new(Mutex::new(Vec::new()));
        let (capture, rate) = open_microphone(&shared).expect("a microphone opens");
        std::thread::sleep(Duration::from_secs(4));
        assert!(!shared.lock().unwrap().is_empty(), "samples arrive (rate {rate})");
        drop(capture);
    }

    #[cfg(unix)]
    #[test]
    fn quiet_probing_returns_the_result_and_restores_stderr() {
        assert_eq!(quietly(|| 7), 7);
        eprintln!("stderr works again");
    }

    #[test]
    fn chunker_cuts_after_a_pause_and_ignores_leading_silence() {
        let mut c = Chunker::default();
        let quiet = vec![0.0; FRAME];
        let loud = vec![0.3; FRAME];
        for _ in 0..20 {
            assert!(c.push(&quiet).is_none());
        }
        assert!(c.buf.len() <= 3 * FRAME);
        for _ in 0..5 {
            assert!(c.push(&loud).is_none());
        }
        let mut cut = None;
        for _ in 0..7 {
            cut = c.push(&quiet);
        }
        let phrase = cut.expect("a pause after speech ends the phrase");
        assert!(phrase.len() >= 5 * FRAME);
        assert!(c.flush().is_none());
    }
}
