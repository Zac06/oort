use lopdf::Document;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::Command;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub(crate) fn command(exe: &str) -> Command {
    #[allow(unused_mut)]
    let mut cmd = Command::new(exe);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

#[cfg(windows)]
const EXE_SUFFIX: &str = ".exe";
#[cfg(not(windows))]
const EXE_SUFFIX: &str = "";

// GUI apps launched from Finder/Start menu don't inherit the shell PATH, so check the usual install dirs too.
fn search_dirs() -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|p| std::env::split_paths(&p).collect())
        .unwrap_or_default();
    let extra: &[&str] = if cfg!(target_os = "macos") {
        &["/opt/homebrew/bin", "/usr/local/bin", "/opt/local/bin", "/Applications/LibreOffice.app/Contents/MacOS"]
    } else if cfg!(windows) {
        &[]
    } else {
        &["/usr/local/bin", "/snap/bin", "/usr/lib/libreoffice/program", "/var/lib/flatpak/exports/bin"]
    };
    dirs.extend(extra.iter().map(PathBuf::from));
    dirs
}

pub(crate) fn find_exe(names: &[&str]) -> Option<String> {
    for dir in search_dirs() {
        for name in names {
            let candidate = dir.join(format!("{name}{EXE_SUFFIX}"));
            if candidate.is_file() {
                return Some(candidate.to_string_lossy().into_owned());
            }
        }
    }
    if cfg!(windows) {
        let roots = [
            std::env::var("ProgramFiles").unwrap_or_else(|_| "C:\\Program Files".into()),
            std::env::var("ProgramFiles(x86)").unwrap_or_else(|_| "C:\\Program Files (x86)".into()),
        ];
        let known: &[(&[&str], &str)] = &[
            (&["soffice"], "LibreOffice\\program\\soffice.exe"),
            (&["tesseract"], "Tesseract-OCR\\tesseract.exe"),
            (&["chromium", "chrome", "msedge"], "Google\\Chrome\\Application\\chrome.exe"),
            (&["chromium", "chrome", "msedge"], "Microsoft\\Edge\\Application\\msedge.exe"),
            (&["chromium", "chrome", "msedge"], "Chromium\\Application\\chrome.exe"),
        ];
        for names_wanted in names {
            for (aliases, rel) in known {
                if aliases.contains(names_wanted) {
                    for root in &roots {
                        let candidate = Path::new(root).join(rel);
                        if candidate.is_file() {
                            return Some(candidate.to_string_lossy().into_owned());
                        }
                    }
                }
            }
        }
        if names.contains(&"gs") {
            for root in &roots {
                if let Ok(entries) = std::fs::read_dir(Path::new(root).join("gs")) {
                    for entry in entries.flatten() {
                        let candidate = entry.path().join("bin").join("gswin64c.exe");
                        if candidate.is_file() {
                            return Some(candidate.to_string_lossy().into_owned());
                        }
                    }
                }
            }
        }
    }
    None
}

fn libreoffice() -> Option<String> {
    find_exe(&["soffice", "libreoffice"])
}
fn tesseract() -> Option<String> {
    find_exe(&["tesseract"])
}
fn ghostscript() -> Option<String> {
    find_exe(&["gs", "gswin64c", "gswin32c"])
}
fn browser() -> Option<String> {
    find_exe(&["chromium", "google-chrome", "google-chrome-stable", "chrome", "microsoft-edge"])
}

#[derive(Serialize)]
pub struct ToolStatus {
    id: String,
    name: String,
    found: bool,
    path: Option<String>,
    hint: String,
}

fn status(id: &str, name: &str, found: Option<String>, hint: &str) -> ToolStatus {
    ToolStatus {
        id: id.into(),
        name: name.into(),
        found: found.is_some(),
        path: found,
        hint: hint.into(),
    }
}

#[tauri::command]
pub fn detect_tools() -> Vec<ToolStatus> {
    vec![
        status("libreoffice", "LibreOffice", libreoffice(), "Install LibreOffice to convert between PDF and Word/PowerPoint."),
        status("tesseract", "Tesseract OCR", tesseract(), "Install Tesseract (with language data) to make scanned PDFs searchable."),
        status("ghostscript", "Ghostscript", ghostscript(), "Install Ghostscript to convert PDFs to PDF/A."),
        status("browser", "Chromium or Chrome", browser(), "Install Chromium, Chrome or Edge to save web pages as PDF."),
    ]
}

/// Runs blocking work (child processes, PDF rewriting) off the main thread. A plain `fn` command runs on the
/// main thread in Tauri, which freezes the window until the work ends.
pub(crate) async fn blocking<T: Send + 'static>(work: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(|e| format!("Background task failed: {e}"))?
}

fn output_of(mut cmd: Command) -> Result<std::process::Output, String> {
    cmd.output().map_err(|e| format!("{e}"))
}

fn stderr_of(output: &std::process::Output) -> String {
    let text = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if text.is_empty() { format!("exit code {:?}", output.status.code()) } else { text.lines().take(6).collect::<Vec<_>>().join(" ") }
}

fn unique_dir(tag: &str) -> PathBuf {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let dir = std::env::temp_dir().join(format!("oort-{tag}-{}-{nanos}", std::process::id()));
    let _ = std::fs::create_dir_all(&dir);
    dir
}

#[tauri::command]
pub async fn office_convert(input_path: String, target: String) -> Result<tauri::ipc::Response, String> {
    crate::tools::blocking(move || office_convert_sync(input_path, target)).await.map(tauri::ipc::Response::new)
}

fn office_convert_sync(input_path: String, target: String) -> Result<Vec<u8>, String> {
    let exe = libreoffice().ok_or("LibreOffice is not installed. Install it and reopen this tool.")?;
    if !["pdf", "docx", "pptx"].contains(&target.as_str()) {
        return Err("Unsupported output format".into());
    }
    let input = Path::new(&input_path);
    if !input.is_file() {
        return Err("The input file does not exist".into());
    }
    let ext = input.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    let dir = unique_dir("office");
    let profile = dir.join("profile");
    let profile_url = format!("file://{}", profile.to_string_lossy().replace('\\', "/"));
    let mut cmd = command(&exe);
    cmd.arg("--headless").arg("--norestore").arg(format!("-env:UserInstallation={profile_url}"));
    // LibreOffice opens PDFs in Draw; force the Writer/Impress import filter for PDF sources.
    if ext == "pdf" && target == "docx" {
        cmd.arg("--infilter=writer_pdf_import");
    } else if ext == "pdf" && target == "pptx" {
        cmd.arg("--infilter=impress_pdf_import");
    }
    cmd.arg("--convert-to").arg(&target).arg("--outdir").arg(&dir).arg(input);
    let output = output_of(cmd).map_err(|e| format!("Could not start LibreOffice: {e}"))?;
    let result = std::fs::read_dir(&dir)
        .map_err(|e| e.to_string())?
        .flatten()
        .map(|e| e.path())
        .find(|p| p.is_file() && p.extension().map(|e| e.eq_ignore_ascii_case(&target)).unwrap_or(false));
    let bytes = match result {
        Some(file) => std::fs::read(&file).map_err(|e| e.to_string())?,
        None => return Err(format!("LibreOffice could not convert this file. {}", stderr_of(&output))),
    };
    let _ = std::fs::remove_dir_all(&dir);
    Ok(bytes)
}

#[tauri::command]
pub async fn ocr_pages(png_paths: Vec<String>, lang: String, out_dir: String) -> Result<tauri::ipc::Response, String> {
    crate::tools::blocking(move || ocr_pages_sync(png_paths, lang, out_dir)).await.map(tauri::ipc::Response::new)
}

fn ocr_pages_sync(png_paths: Vec<String>, lang: String, out_dir: String) -> Result<Vec<u8>, String> {
    let exe = tesseract().ok_or("Tesseract is not installed. Install it and reopen this tool.")?;
    if png_paths.is_empty() {
        return Err("No pages to recognize".into());
    }
    let lang = if lang.trim().is_empty() { "eng".to_string() } else { lang.trim().to_string() };
    if !lang.chars().all(|c| c.is_ascii_alphanumeric() || c == '+' || c == '_' || c == '-') {
        return Err("Language must look like eng or eng+ita".into());
    }
    let work = PathBuf::from(&out_dir);
    std::fs::create_dir_all(&work).map_err(|e| e.to_string())?;
    let mut merged = Document::with_version("1.7");
    let pages_id = merged.new_object_id();
    let mut kids: Vec<lopdf::Object> = Vec::new();
    let mut next_base = 1u32;
    for (index, png) in png_paths.iter().enumerate() {
        let base = work.join(format!("ocr-{}-{index}", std::process::id()));
        let mut cmd = command(&exe);
        cmd.arg(png).arg(&base).arg("-l").arg(&lang).arg("pdf");
        let output = output_of(cmd).map_err(|e| format!("Could not start Tesseract: {e}"))?;
        if !output.status.success() {
            return Err(format!("Tesseract failed on page {}: {}", index + 1, stderr_of(&output)));
        }
        let pdf_path = base.with_extension("pdf");
        let mut doc = Document::load(&pdf_path).map_err(|e| format!("Tesseract output unreadable: {e}"))?;
        let _ = std::fs::remove_file(&pdf_path);
        // Merge by pulling the page object tree from this single-page document with fresh ids.
        doc.renumber_objects_with(next_base);
        next_base = doc.max_id + 1;
        let doc_pages = doc.get_pages();
        let root_pages_ref = doc.catalog().and_then(|c| c.get(b"Pages")).and_then(|o| o.as_reference()).ok();
        let page_id = *doc_pages.values().next().ok_or("Tesseract produced no page")?;
        for (id, obj) in doc.objects.iter() {
            let mut obj = obj.clone();
            if let lopdf::Object::Dictionary(d) | lopdf::Object::Stream(lopdf::Stream { dict: d, .. }) = &mut obj {
                d.remove(b"Parent");
                if id == &page_id {
                    d.set("Parent", lopdf::Object::Reference(pages_id));
                }
            }
            merged.objects.insert(*id, obj);
        }
        let _ = root_pages_ref;
        kids.push(lopdf::Object::Reference(page_id));
    }
    let mut pages = lopdf::dictionary! { "Type" => "Pages", "Count" => kids.len() as i64 };
    pages.set("Kids", lopdf::Object::Array(kids));
    merged.objects.insert(pages_id, lopdf::Object::Dictionary(pages));
    let catalog_id = merged.add_object(lopdf::dictionary! { "Type" => "Catalog", "Pages" => lopdf::Object::Reference(pages_id) });
    merged.trailer.set("Root", lopdf::Object::Reference(catalog_id));
    let mut bytes = Vec::new();
    merged.save_to(&mut bytes).map_err(|e| e.to_string())?;
    let _ = std::fs::remove_dir_all(&work);
    Ok(bytes)
}

#[tauri::command]
pub fn ocr_work_dir() -> Result<String, String> {
    let dir = std::env::temp_dir().join(format!("oort-ocr-{}", std::process::id()));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.to_string_lossy().into_owned())
}

#[tauri::command]
pub async fn webpage_to_pdf(url: String) -> Result<tauri::ipc::Response, String> {
    crate::tools::blocking(move || webpage_to_pdf_sync(url)).await.map(tauri::ipc::Response::new)
}

fn webpage_to_pdf_sync(url: String) -> Result<Vec<u8>, String> {
    let exe = browser().ok_or("No Chromium-based browser found. Install Chromium, Chrome or Edge and reopen this tool.")?;
    let parsed = url.trim();
    if !(parsed.starts_with("http://") || parsed.starts_with("https://")) {
        return Err("Enter a full address starting with http:// or https://".into());
    }
    let dir = unique_dir("web");
    let out = dir.join("page.pdf");
    let mut cmd = command(&exe);
    cmd.arg("--headless=new")
        .arg("--disable-gpu")
        .arg("--no-sandbox")
        .arg("--no-first-run")
        .arg("--no-pdf-header-footer")
        .arg(format!("--user-data-dir={}", dir.join("profile").display()))
        .arg(format!("--print-to-pdf={}", out.display()))
        .arg(parsed);
    let output = output_of(cmd).map_err(|e| format!("Could not start the browser: {e}"))?;
    let bytes = std::fs::read(&out).map_err(|_| format!("The page could not be saved. {}", stderr_of(&output)))?;
    let _ = std::fs::remove_dir_all(&dir);
    Ok(bytes)
}

#[tauri::command]
pub async fn pdf_to_pdfa(path: String) -> Result<tauri::ipc::Response, String> {
    crate::tools::blocking(move || pdf_to_pdfa_sync(path)).await.map(tauri::ipc::Response::new)
}

fn pdf_to_pdfa_sync(path: String) -> Result<Vec<u8>, String> {
    let exe = ghostscript().ok_or("Ghostscript is not installed. Install it and reopen this tool.")?;
    if !Path::new(&path).is_file() {
        return Err("The input file does not exist".into());
    }
    let dir = unique_dir("pdfa");
    let out = dir.join("out.pdf");
    let mut cmd = command(&exe);
    // shortcut: relies on Ghostscript's bundled colour data; a custom PDF/A output intent is not embedded.
    cmd.arg("-dBATCH")
        .arg("-dNOPAUSE")
        .arg("-dSAFER")
        .arg("-sDEVICE=pdfwrite")
        .arg("-dPDFA=2")
        .arg("-dPDFACompatibilityPolicy=1")
        .arg("-sColorConversionStrategy=RGB")
        .arg(format!("-sOutputFile={}", out.display()))
        .arg(&path);
    let output = output_of(cmd).map_err(|e| format!("Could not start Ghostscript: {e}"))?;
    if !output.status.success() {
        return Err(format!("Ghostscript failed: {}", stderr_of(&output)));
    }
    let bytes = std::fs::read(&out).map_err(|e| e.to_string())?;
    let _ = std::fs::remove_dir_all(&dir);
    Ok(bytes)
}
