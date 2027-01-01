use crate::Sonora;
use raw_window_handle::{HasWindowHandle, RawWindowHandle};
use slint::ComponentHandle;
#[derive(Clone)]
struct TransportTarget(std::sync::mpsc::Sender<i32>);
impl TransportTarget {
    fn dispatch(&self, id: i32) {
        let _ = self.0.send(id);
    }
}
include!("../../src-tauri/src/transport.rs");
pub struct ControlsState {
    hwnd: HWND,
    pub events: std::sync::mpsc::Receiver<i32>,
    previous: Option<(bool, bool, bool, String)>,
}
impl ControlsState {
    pub fn attach(ui: &Sonora) -> Option<Self> {
        let handle = ui.window().window_handle();
        let RawWindowHandle::Win32(win) = handle.window_handle().ok()?.as_raw() else {
            return None;
        };
        let hwnd = HWND(win.hwnd.get() as _);
        let (send, events) = std::sync::mpsc::channel();
        WINDOW.replace(Some(TransportTarget(send)));
        unsafe {
            CREATED.set(RegisterWindowMessageW(w!("TaskbarButtonCreated")));
            let _ = SetWindowSubclass(hwnd, Some(hook), 501, 0);
        }
        Some(Self {
            hwnd,
            events,
            previous: None,
        })
    }
    pub fn update(&mut self, active: bool, playing: bool, de: bool, title: String, author: String) {
        let state = (active, playing, de, title);
        if self.previous.as_ref() == Some(&state) {
            return;
        }
        STATE.set((active, playing, de));
        let _ = render(self.hwnd);
        WINDOW.with_borrow(|slot| {
            if let Some(target) = slot {
                let _ = transport(self.hwnd, target, active, playing, &state.3, &author);
            }
        });
        self.previous = Some(state);
    }
}
