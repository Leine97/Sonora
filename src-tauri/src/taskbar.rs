#[derive(Clone)]
struct TransportTarget(tauri::WebviewWindow);
impl TransportTarget {
    fn dispatch(&self, id: i32) {
        let _ = self.0.eval(format!("window.sonoraTransport?.({id})"));
    }
}
include!("transport.rs");
pub fn attach(window: tauri::WebviewWindow) {
    if let Ok(hwnd) = window.hwnd() {
        WINDOW.replace(Some(TransportTarget(window)));
        unsafe {
            CREATED.set(RegisterWindowMessageW(w!("TaskbarButtonCreated")));
            let _ = SetWindowSubclass(hwnd, Some(hook), 501, 0);
        }
    }
}
#[tauri::command]
pub fn thumbnail(
    window: tauri::WebviewWindow,
    active: bool,
    playing: bool,
    german: bool,
    title: String,
    artist: String,
) {
    let target = window.clone();
    let _ = window.run_on_main_thread(move || {
        STATE.set((active, playing, german));
        if let Ok(hwnd) = target.hwnd() {
            let _ = render(hwnd);
            let _ = transport(hwnd, &TransportTarget(target), active, playing, &title, &artist);
        }
    });
}
