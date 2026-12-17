use futures_util::StreamExt;
use serde::Serialize;
use std::collections::HashMap;
use std::fs::File;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use tauri::{AppHandle, Emitter, Manager};
use whisper_rs::{FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters};

#[derive(Serialize, Clone)]
pub struct ModelInfo {
    id: String,
    name: String,
    size_mb: u32,
    downloaded: bool,
    /// Bytes already on disk from an unfinished download; the next download resumes from here.
    partial: u64,
    /// True while a download is running, so a reopened dialog can pick it up again.
    downloading: bool,
    path: String,
}

/// Cancel flags of the downloads in flight, keyed by model id.
static DOWNLOADS: LazyLock<Mutex<HashMap<String, Arc<AtomicBool>>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

pub(crate) const CANCELLED: &str = "cancelled";

// whisper.cpp GGML models hosted by ggerganov on Hugging Face.
const MODELS: &[(&str, &str, u32)] = &[
    ("tiny-q5_1", "Tiny (quantized)", 32),
    ("tiny", "Tiny", 75),
    ("base-q5_1", "Base (quantized)", 60),
    ("base", "Base", 142),
    ("small-q5_1", "Small (quantized)", 190),
    ("small", "Small", 466),
    ("medium-q5_0", "Medium (quantized)", 539),
    ("large-v3-turbo-q5_0", "Large v3 Turbo (quantized)", 574),
];

fn models_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("models");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn model_url(id: &str) -> String {
    format!("https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-{id}.bin")
}

fn model_name(id: &str) -> Result<&'static str, String> {
    MODELS
        .iter()
        .find(|(m, _, _)| *m == id)
        .map(|(_, name, _)| *name)
        .ok_or_else(|| format!("Unknown model: {id}"))
}

/// Path of a downloaded model, or a message telling the user to download it.
pub(crate) fn model_file(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    let name = model_name(id)?;
    let path = models_dir(app)?.join(format!("ggml-{id}.bin"));
    if path.is_file() { Ok(path) } else { Err(format!("Download the {name} model in Settings > Speech first")) }
}

#[tauri::command]
pub fn whisper_models(app: AppHandle) -> Result<Vec<ModelInfo>, String> {
    let dir = models_dir(&app)?;
    let active = DOWNLOADS.lock().unwrap();
    Ok(MODELS
        .iter()
        .map(|(id, name, size)| {
            let path = dir.join(format!("ggml-{id}.bin"));
            let part = dir.join(format!("ggml-{id}.bin.part"));
            ModelInfo {
                id: id.to_string(),
                name: name.to_string(),
                size_mb: *size,
                downloaded: path.is_file(),
                partial: std::fs::metadata(&part).map(|m| m.len()).unwrap_or(0),
                downloading: active.contains_key(*id),
                path: path.to_string_lossy().into_owned(),
            }
        })
        .collect())
}

#[tauri::command]
pub async fn whisper_download(app: AppHandle, id: String) -> Result<(), String> {
    model_name(&id)?;
    let cancel = {
        let mut active = DOWNLOADS.lock().unwrap();
        if active.contains_key(&id) {
            return Err("This model is already downloading".into());
        }
        let flag = Arc::new(AtomicBool::new(false));
        active.insert(id.clone(), flag.clone());
        flag
    };
    let result = download_model(&app, &id, &cancel).await;
    DOWNLOADS.lock().unwrap().remove(&id);
    result
}

/// Stops a running download. The partial file is kept so the download can resume later.
#[tauri::command]
pub fn whisper_cancel_download(id: String) {
    if let Some(flag) = DOWNLOADS.lock().unwrap().get(&id) {
        flag.store(true, Ordering::Relaxed);
    }
}

async fn download_model(app: &AppHandle, id: &str, cancel: &AtomicBool) -> Result<(), String> {
    use std::io::Write;
    let name = model_name(id)?;
    let dir = models_dir(app)?;
    let path = dir.join(format!("ggml-{id}.bin"));
    if path.is_file() {
        return Ok(());
    }
    let part = dir.join(format!("ggml-{id}.bin.part"));
    let existing = std::fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
    let mut request = reqwest::Client::new().get(model_url(id));
    if existing > 0 {
        request = request.header(reqwest::header::RANGE, format!("bytes={existing}-"));
    }
    let response = request.send().await.map_err(|e| format!("Could not reach Hugging Face: {e}"))?;
    let status = response.status();
    if status == reqwest::StatusCode::RANGE_NOT_SATISFIABLE {
        let _ = std::fs::remove_file(&part);
        return Err("The partial download was out of date and has been discarded. Start the download again.".into());
    }
    if !status.is_success() {
        return Err(format!("Hugging Face returned {status} for {name}"));
    }
    // 206 continues the partial file; a plain 200 means the server ignored the range, so start over.
    let resumed = status == reqwest::StatusCode::PARTIAL_CONTENT;
    let mut downloaded = if resumed { existing } else { 0 };
    let total = downloaded + response.content_length().unwrap_or(0);
    let mut file = std::fs::OpenOptions::new()
        .create(true)
        .write(true)
        .append(resumed)
        .truncate(!resumed)
        .open(&part)
        .map_err(|e| e.to_string())?;
    let progress = |downloaded: u64| {
        let _ = app.emit("model-progress", serde_json::json!({ "id": id, "downloaded": downloaded, "total": total }));
    };
    progress(downloaded);
    let mut stream = response.bytes_stream();
    let mut last_emit = downloaded;
    while let Some(chunk) = stream.next().await {
        if cancel.load(Ordering::Relaxed) {
            return Err(CANCELLED.into());
        }
        let chunk = chunk.map_err(|e| format!("Download interrupted: {e}"))?;
        file.write_all(&chunk).map_err(|e| e.to_string())?;
        downloaded += chunk.len() as u64;
        if downloaded - last_emit > 256 * 1024 {
            last_emit = downloaded;
            progress(downloaded);
        }
    }
    drop(file);
    if total > 0 && downloaded != total {
        return Err("Download ended early. Start it again to resume.".into());
    }
    progress(downloaded);
    std::fs::rename(&part, &path).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn whisper_delete(app: AppHandle, id: String) -> Result<(), String> {
    model_name(&id)?;
    if DOWNLOADS.lock().unwrap().contains_key(&id) {
        return Err("Cancel the download first".into());
    }
    let dir = models_dir(&app)?;
    // Removes the finished model and any partial download of it.
    for file in [format!("ggml-{id}.bin"), format!("ggml-{id}.bin.part")] {
        let path = dir.join(file);
        if path.exists() {
            std::fs::remove_file(path).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

// Decodes mp3/m4a/aac/wav/flac/ogg to the 16 kHz mono float samples whisper expects.
fn decode_audio(path: &str) -> Result<Vec<f32>, String> {
    use symphonia::core::audio::SampleBuffer;
    use symphonia::core::codecs::DecoderOptions;
    use symphonia::core::formats::FormatOptions;
    use symphonia::core::io::MediaSourceStream;
    use symphonia::core::meta::MetadataOptions;
    use symphonia::core::probe::Hint;

    let file = File::open(path).map_err(|e| format!("Could not open the audio file: {e}"))?;
    let stream = MediaSourceStream::new(Box::new(file), Default::default());
    let mut hint = Hint::new();
    if let Some(ext) = Path::new(path).extension().and_then(|e| e.to_str()) {
        hint.with_extension(ext);
    }
    let probed = symphonia::default::get_probe()
        .format(&hint, stream, &FormatOptions::default(), &MetadataOptions::default())
        .map_err(|e| format!("Unsupported audio file: {e}"))?;
    let mut format = probed.format;
    let track = format.default_track().ok_or("The file has no audio track")?.clone();
    let mut decoder = symphonia::default::get_codecs()
        .make(&track.codec_params, &DecoderOptions::default())
        .map_err(|e| format!("Unsupported audio codec: {e}"))?;
    let sample_rate = track.codec_params.sample_rate.unwrap_or(48_000);
    let channels = track.codec_params.channels.map(|c| c.count()).unwrap_or(2).max(1);
    let mut mono: Vec<f32> = Vec::new();
    loop {
        let packet = match format.next_packet() {
            Ok(packet) => packet,
            Err(symphonia::core::errors::Error::IoError(ref e))
                if e.kind() == std::io::ErrorKind::UnexpectedEof =>
            {
                break;
            }
            Err(symphonia::core::errors::Error::ResetRequired) => break,
            Err(e) => return Err(format!("Could not read audio: {e}")),
        };
        if packet.track_id() != track.id {
            continue;
        }
        let decoded = match decoder.decode(&packet) {
            Ok(decoded) => decoded,
            Err(symphonia::core::errors::Error::DecodeError(_)) => continue,
            Err(e) => return Err(format!("Could not decode audio: {e}")),
        };
        let spec = *decoded.spec();
        let mut buffer = SampleBuffer::<f32>::new(decoded.capacity() as u64, spec);
        buffer.copy_interleaved_ref(decoded);
        for frame in buffer.samples().chunks(channels) {
            mono.push(frame.iter().sum::<f32>() / channels as f32);
        }
    }
    if mono.is_empty() {
        return Err("The audio file contains no samples".into());
    }
    if sample_rate != 16_000 {
        let ratio = sample_rate as f64 / 16_000.0;
        let out_len = (mono.len() as f64 / ratio) as usize;
        let mut resampled = Vec::with_capacity(out_len);
        for i in 0..out_len {
            let pos = i as f64 * ratio;
            let idx = pos.floor() as usize;
            let frac = (pos - idx as f64) as f32;
            let a = mono[idx.min(mono.len() - 1)];
            let b = mono[(idx + 1).min(mono.len() - 1)];
            resampled.push(a + (b - a) * frac);
        }
        mono = resampled;
    }
    Ok(mono)
}

#[derive(Serialize, Clone)]
pub struct Segment {
    start: f64,
    end: f64,
    text: String,
}

#[tauri::command]
pub async fn transcribe(
    app: AppHandle,
    model_id: String,
    audio_path: String,
    language: Option<String>,
    translate: bool,
) -> Result<Vec<Segment>, String> {
    let model_path = model_file(&app, &model_id)?;
    let audio = decode_audio(&audio_path)?;
    let language = language.filter(|l| !l.trim().is_empty() && l != "auto");
    tauri::async_runtime::spawn_blocking(move || {
        // shortcut: CPU-only inference; enable the whisper-rs cuda/metal features when a GPU build is needed.
        let ctx = WhisperContext::new_with_params(&model_path, WhisperContextParameters::default())
            .map_err(|e| format!("Could not load the model: {e}"))?;
        let mut state = ctx.create_state().map_err(|e| e.to_string())?;
        let mut params = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
        let threads = std::thread::available_parallelism().map(|n| n.get().min(8) as i32).unwrap_or(4);
        params.set_n_threads(threads);
        params.set_language(language.as_deref());
        params.set_translate(translate);
        params.set_print_special(false);
        params.set_print_progress(false);
        params.set_print_realtime(false);
        params.set_print_timestamps(false);
        let handle = app.clone();
        params.set_progress_callback_safe(move |percent| {
            let _ = handle.emit("transcribe-progress", percent);
        });
        state
            .full(params, &audio)
            .map_err(|e| format!("Transcription failed: {e}"))?;
        let mut segments = Vec::new();
        for index in 0..state.full_n_segments() {
            if let Some(segment) = state.get_segment(index) {
                let text = segment.to_str().unwrap_or_default().trim().to_string();
                if !text.is_empty() {
                    segments.push(Segment {
                        start: segment.start_timestamp() as f64 / 100.0,
                        end: segment.end_timestamp() as f64 / 100.0,
                        text,
                    });
                }
            }
        }
        Ok(segments)
    })
    .await
    .map_err(|e| format!("Transcription task failed: {e}"))?
}
