mod ai_cli;
mod dictation;
mod pdfops;
mod store;
mod tools;
mod transcribe;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            store::store_load,
            store::store_save,
            store::data_dir,
            store::startup_files,
            store::read_file,
            store::write_file,
            store::write_temp,
            pdfops::pdf_merge,
            pdfops::pdf_extract,
            pdfops::pdf_split,
            pdfops::pdf_edit,
            pdfops::pdf_compress,
            pdfops::pdf_protect,
            pdfops::pdf_unlock,
            tools::detect_tools,
            tools::office_convert,
            tools::ocr_work_dir,
            tools::ocr_pages,
            tools::webpage_to_pdf,
            tools::pdf_to_pdfa,
            transcribe::whisper_models,
            transcribe::whisper_download,
            transcribe::whisper_cancel_download,
            transcribe::whisper_delete,
            transcribe::transcribe,
            dictation::dictation_start,
            dictation::dictation_stop,
            ai_cli::detect_cli_backends,
            ai_cli::list_cli_models,
            ai_cli::run_cli,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
