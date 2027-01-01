#![windows_subsystem = "windows"]
use reqwest::Url;
include!("../src/browse.rs");
include!("../src/reader_lookup.rs");
type Result<T> = std::result::Result<T, String>;
#[path = "../src/reader_screen.rs"]
mod reader_screen;
fn requested_book() -> Option<std::path::PathBuf> {
    let mut args = std::env::args_os().skip(1);
    if args.next()? != "--book" {
        return None;
    }
    let path = std::path::PathBuf::from(args.next()?).canonicalize().ok()?;
    let root = std::path::PathBuf::from(std::env::var_os("LOCALAPPDATA")?)
        .join("SonoraNative")
        .canonicalize()
        .ok()?;
    if !path.starts_with(&root)
        || path.parent()?.file_name()? != "books"
        || path.metadata().ok()?.len() > 512 * 1024 * 1024
    {
        return None;
    }
    Some(path)
}
#[tauri::command]
fn book_info() -> Option<serde_json::Value> {
    let path = requested_book()?.with_extension("meta.json");
    serde_json::from_slice(&std::fs::read(path).ok()?).ok()
}
#[tauri::command]
fn reading_marks(marks: Vec<serde_json::Value>) -> Result<()> {
    let path = requested_book()
        .ok_or("Missing book")?
        .with_extension("marks.json");
    let mut file =
        tempfile::NamedTempFile::new_in(path.parent().unwrap()).map_err(|e| e.to_string())?;
    serde_json::to_writer(&mut file, &marks).map_err(|e| e.to_string())?;
    file.persist(path).map_err(|e| e.to_string())?;
    Ok(())
}
#[tauri::command]
fn reading_position(location: String, fraction: f64, at: u64) -> Result<()> {
    if location.len() > 16384 || !(0.0..=1.0).contains(&fraction) {
        return Err("Invalid location".into());
    }
    let path = requested_book()
        .ok_or("Missing book")?
        .with_extension("position.json");
    let mut file =
        tempfile::NamedTempFile::new_in(path.parent().unwrap()).map_err(|e| e.to_string())?;
    serde_json::to_writer(
        &mut file,
        &serde_json::json!({"ebookLocation":location,"ebookProgress":fraction,"at":at}),
    )
    .map_err(|e| e.to_string())?;
    file.persist(path).map_err(|e| e.to_string())?;
    Ok(())
}
#[tauri::command]
fn book_name() -> Option<String> {
    Some(requested_book()?.file_name()?.to_str()?.to_owned())
}
#[tauri::command]
async fn read_book() -> Result<tauri::ipc::Response> {
    let path = requested_book().ok_or("Missing book")?;
    Ok(tauri::ipc::Response::new(
        tokio::fs::read(path).await.map_err(|e| e.to_string())?,
    ))
}
#[tauri::command]
fn pick_local() -> bool {
    std::env::args().nth(1).as_deref() == Some("--local")
}
#[tauri::command]
fn close_reader(window: tauri::WebviewWindow) {
    let _ = window.destroy();
}
fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            reader_screen::reader_screen,
            reader_lookup,
            close_reader,
            read_book,
            reading_position,
            reading_marks,
            book_info,
            book_name,
            pick_local
        ])
        .run(tauri::generate_context!("reader/tauri.conf.json"))
        .expect("Reader launch");
}
