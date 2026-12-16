use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

fn store_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("store");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn key_path(app: &AppHandle, key: &str) -> Result<PathBuf, String> {
    if key.is_empty() || !key.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err("Invalid store key".into());
    }
    Ok(store_dir(app)?.join(format!("{key}.json")))
}

#[tauri::command]
pub fn store_load(app: AppHandle, key: String) -> Result<Option<String>, String> {
    let path = key_path(&app, &key)?;
    if !path.exists() {
        return Ok(None);
    }
    fs::read_to_string(path).map(Some).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn store_save(app: AppHandle, key: String, value: String) -> Result<(), String> {
    let path = key_path(&app, &key)?;
    // Write to a sibling temp file first so a crash mid-write never truncates saved data.
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, value).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn data_dir(app: AppHandle) -> Result<String, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.to_string_lossy().into_owned())
}

fn pdf_paths<I: IntoIterator<Item = std::ffi::OsString>>(args: I) -> Vec<String> {
    args.into_iter()
        .filter_map(|arg| {
            let path = PathBuf::from(arg);
            let is_pdf = path
                .extension()
                .map(|ext| ext.to_string_lossy().eq_ignore_ascii_case("pdf"))
                .unwrap_or(false);
            if is_pdf && path.is_file() {
                Some(path.to_string_lossy().into_owned())
            } else {
                None
            }
        })
        .collect()
}

/// PDF files passed as command-line arguments, e.g. `oort paper.pdf`.
#[tauri::command]
pub fn startup_files() -> Vec<String> {
    pdf_paths(std::env::args_os().skip(1))
}

fn pct_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn header(request: &tauri::ipc::Request<'_>, name: &str) -> Result<String, String> {
    request
        .headers()
        .get(name)
        .and_then(|v| v.to_str().ok())
        .map(pct_decode)
        .ok_or_else(|| "Missing path header".to_string())
}

fn raw_body(request: tauri::ipc::Request<'_>) -> Result<Vec<u8>, String> {
    match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => Ok(bytes.clone()),
        _ => Err("Expected a raw request body".into()),
    }
}

#[tauri::command]
pub fn read_file(path: String) -> Result<tauri::ipc::Response, String> {
    let bytes = fs::read(&path).map_err(|e| format!("Could not read {path}: {e}"))?;
    Ok(tauri::ipc::Response::new(bytes))
}

// Raw bodies avoid turning multi-megabyte PDFs into JSON number arrays over IPC.
#[tauri::command]
pub fn write_file(request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let path = header(&request, "x-path")?;
    let data = raw_body(request)?;
    fs::write(&path, data).map_err(|e| format!("Could not write {path}: {e}"))
}

#[tauri::command]
pub fn write_temp(request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let name = header(&request, "x-name")?;
    let safe: String = name.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '.' || *c == '-' || *c == '_').collect();
    if safe.is_empty() {
        return Err("Invalid temp file name".into());
    }
    let dir = std::env::temp_dir().join(format!("oort-{}", std::process::id()));
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(safe);
    fs::write(&path, raw_body(request)?).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::ffi::OsString;

    #[test]
    fn startup_files_keeps_existing_pdf_arguments_only() {
        let dir = std::env::temp_dir().join(format!("oort-test-cli-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let lower = dir.join("paper.pdf");
        let upper = dir.join("PAPER.PDF");
        let text = dir.join("notes.txt");
        fs::write(&lower, b"%PDF").unwrap();
        fs::write(&upper, b"%PDF").unwrap();
        fs::write(&text, b"text").unwrap();
        let args: Vec<OsString> = vec![
            lower.clone().into_os_string(),
            upper.clone().into_os_string(),
            text.into_os_string(),
            dir.join("missing.pdf").into_os_string(),
            OsString::from("--flag"),
        ];
        let found = pdf_paths(args);
        assert_eq!(
            found,
            vec![
                lower.to_string_lossy().into_owned(),
                upper.to_string_lossy().into_owned()
            ]
        );
        let _ = fs::remove_dir_all(&dir);
    }
}
