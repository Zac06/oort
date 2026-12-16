use futures_util::StreamExt;
use serde::Serialize;
use std::fs::File;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter, Manager};
use whisper_rs::{FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters};

#[derive(Serialize, Clone)]
pub struct ModelInfo {
    id: String,
    name: String,
    size_mb: u32,
    downloaded: bool,
    path: String,
}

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

#[tauri::command]
pub fn whisper_models(app: AppHandle) -> Result<Vec<ModelInfo>, String> {
    let dir = models_dir(&app)?;
    Ok(MODELS
        .iter()
        .map(|(id, name, size)| {
            let path = dir.join(format!("ggml-{id}.bin"));
            ModelInfo {
                id: id.to_string(),
                name: name.to_string(),
                size_mb: *size,
                downloaded: path.is_file(),
                path: path.to_string_lossy().into_owned(),
            }
        })
        .collect())
}

#[tauri::command]
pub async fn whisper_download(app: AppHandle, id: String) -> Result<(), String> {
    let name = model_name(&id)?;
    let dir = models_dir(&app)?;
    let path = dir.join(format!("ggml-{id}.bin"));
    if path.is_file() {
        return Ok(());
    }
    let part = dir.join(format!("ggml-{id}.bin.part"));
    let response = reqwest::get(&model_url(&id))
        .await
        .map_err(|e| format!("Could not reach Hugging Face: {e}"))?;
    if !response.status().is_success() {
        return Err(format!("Hugging Face returned {} for {name}", response.status()));
    }
    let total = response.content_length().unwrap_or(0);
    let mut file = std::fs::File::create(&part).map_err(|e| e.to_string())?;
    let mut stream = response.bytes_stream();
    let mut downloaded: u64 = 0;
    let mut last_emit: u64 = 0;
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| format!("Download interrupted: {e}"))?;
        use std::io::Write;
        file.write_all(&chunk).map_err(|e| e.to_string())?;
        downloaded += chunk.len() as u64;
        if downloaded - last_emit > 512 * 1024 {
            last_emit = downloaded;
            let _ = app.emit(
                "model-progress",
                serde_json::json!({ "id": id, "downloaded": downloaded, "total": total }),
            );
        }
    }
    drop(file);
    let _ = app.emit("model-progress", serde_json::json!({ "id": id, "downloaded": downloaded, "total": total }));
    std::fs::rename(&part, &path).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn whisper_delete(app: AppHandle, id: String) -> Result<(), String> {
    model_name(&id)?;
    let path = models_dir(&app)?.join(format!("ggml-{id}.bin"));
    if path.exists() {
        std::fs::remove_file(path).map_err(|e| e.to_string())?;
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
    let name = model_name(&model_id)?;
    let model_path = models_dir(&app)?.join(format!("ggml-{model_id}.bin"));
    if !model_path.is_file() {
        return Err(format!("Download the {name} model before transcribing"));
    }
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
