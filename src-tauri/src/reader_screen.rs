use super::Result;
#[cfg(windows)]
fn reader_power(awake: bool) -> u32 {
    use windows_sys::Win32::System::Power::{
        ES_CONTINUOUS, ES_DISPLAY_REQUIRED, ES_SYSTEM_REQUIRED, SetThreadExecutionState,
    };
    let flags = if awake {
        ES_CONTINUOUS | ES_DISPLAY_REQUIRED | ES_SYSTEM_REQUIRED
    } else {
        ES_CONTINUOUS
    };
    unsafe { SetThreadExecutionState(flags) }
}

#[cfg(windows)]
#[tauri::command]
pub fn reader_screen(
    window: tauri::WebviewWindow,
    awake: bool,
    full: bool,
    reader: Option<bool>,
) -> Result<()> {
    static PRIOR: std::sync::Mutex<Option<bool>> = std::sync::Mutex::new(None);
    {
        let mut prior = PRIOR.lock().map_err(|e| e.to_string())?;
        let current = window.is_fullscreen().map_err(|e| e.to_string())?;
        let target = if reader.unwrap_or(false) {
            prior.get_or_insert(current);
            full
        } else {
            prior.take().unwrap_or(current)
        };
        if target != current {
            window.set_fullscreen(target).map_err(|e| e.to_string())?;
        }
    }
    // Execution state belongs to a thread. Set and clear it on the same
    // long-lived UI thread, never on an arbitrary async runtime worker.
    window
        .run_on_main_thread(move || {
            if reader_power(awake) == 0 {
                eprintln!("Windows could not update the reader power request");
            }
        })
        .map_err(|e| e.to_string())
}
