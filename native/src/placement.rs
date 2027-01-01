use crate::{App, Sonora, playback};
use raw_window_handle::{HasWindowHandle, RawWindowHandle};
use serde::{Deserialize, Serialize};
use slint::ComponentHandle;
use windows::Win32::{
    Foundation::{HWND, RECT},
    Graphics::Gdi::{GetMonitorInfoW, MONITOR_DEFAULTTONEAREST, MONITORINFO, MonitorFromRect},
    UI::WindowsAndMessaging::{
        GetWindowPlacement, SW_SHOWMAXIMIZED, SW_SHOWMINIMIZED, SW_SHOWNORMAL, SetWindowPlacement,
        WINDOWPLACEMENT, WPF_RESTORETOMAXIMIZED,
    },
};

#[derive(Serialize, Deserialize, Debug, PartialEq)]
struct Placement {
    left: i32,
    top: i32,
    width: i32,
    height: i32,
    maximized: bool,
}

impl Placement {
    fn capture(p: &WINDOWPLACEMENT) -> Option<Self> {
        let r = p.rcNormalPosition;
        let width = r.right.checked_sub(r.left)?;
        let height = r.bottom.checked_sub(r.top)?;
        if width <= 0 || height <= 0 {
            return None;
        }
        Some(Self {
            left: r.left,
            top: r.top,
            width,
            height,
            maximized: p.showCmd == SW_SHOWMAXIMIZED.0 as u32
                || (p.showCmd == SW_SHOWMINIMIZED.0 as u32
                    && p.flags.contains(WPF_RESTORETOMAXIMIZED)),
        })
    }
    fn rect(&self) -> Option<RECT> {
        if self.width <= 0 || self.height <= 0 {
            return None;
        }
        Some(RECT {
            left: self.left,
            top: self.top,
            right: self.left.checked_add(self.width)?,
            bottom: self.top.checked_add(self.height)?,
        })
    }
    fn fit(&self, area: RECT) -> RECT {
        let width = self.width.min(area.right - area.left);
        let height = self.height.min(area.bottom - area.top);
        // Keep intentional edge placement (including invisible resize borders)
        // whenever the title bar is still reachable.
        let left = if self.left > area.right - 80
            || self.left + self.width < area.left + 80
            || width != self.width
        {
            self.left.clamp(area.left, area.right - width)
        } else {
            self.left
        };
        let top =
            if self.top < area.top - 12 || self.top > area.bottom - 40 || height != self.height {
                self.top.clamp(area.top, area.bottom - height)
            } else {
                self.top
            };
        RECT {
            left,
            top,
            right: left + width,
            bottom: top + height,
        }
    }
}
fn handle(ui: &Sonora) -> Option<HWND> {
    let handle = ui.window().window_handle();
    let RawWindowHandle::Win32(win) = handle.window_handle().ok()?.as_raw() else {
        return None;
    };
    Some(HWND(win.hwnd.get() as _))
}
fn path(mini: bool) -> std::path::PathBuf {
    playback::root().join(if mini {
        "mini-window.json"
    } else {
        "window.json"
    })
}
pub fn save(ui: &Sonora) {
    let Some(hwnd) = handle(ui) else { return };
    let mut p = WINDOWPLACEMENT {
        length: size_of::<WINDOWPLACEMENT>() as u32,
        ..Default::default()
    };
    if unsafe { GetWindowPlacement(hwnd, &mut p) }.is_err() {
        return;
    }
    if let Some(place) = Placement::capture(&p) {
        let file = path(ui.global::<App>().get_mini());
        if std::fs::create_dir_all(file.parent().unwrap()).is_ok() {
            let _ = playback::store(&file, &place);
        }
    }
}
fn restore(ui: &Sonora) -> bool {
    let mini = ui.global::<App>().get_mini();
    let Some(hwnd) = handle(ui) else { return false };
    let Some(saved) = std::fs::read(path(mini))
        .ok()
        .and_then(|b| serde_json::from_slice::<Placement>(&b).ok())
    else {
        return false;
    };
    let Some(rect) = saved.rect() else {
        return false;
    };
    let mut info = MONITORINFO {
        cbSize: size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    let monitor = unsafe { MonitorFromRect(&rect, MONITOR_DEFAULTTONEAREST) };
    if !unsafe { GetMonitorInfoW(monitor, &mut info) }.as_bool() {
        return false;
    }
    // WINDOWPLACEMENT uses workspace coordinates, not screen coordinates.
    let area = RECT {
        left: info.rcMonitor.left,
        top: info.rcMonitor.top,
        right: info.rcMonitor.left + (info.rcWork.right - info.rcWork.left),
        bottom: info.rcMonitor.top + (info.rcWork.bottom - info.rcWork.top),
    };
    let p = WINDOWPLACEMENT {
        length: size_of::<WINDOWPLACEMENT>() as u32,
        rcNormalPosition: saved.fit(area),
        showCmd: if saved.maximized && !mini {
            SW_SHOWMAXIMIZED
        } else {
            SW_SHOWNORMAL
        }
        .0 as u32,
        ..Default::default()
    };
    unsafe { SetWindowPlacement(hwnd, &p) }.is_ok()
}
pub fn attach(ui: &Sonora) {
    restore(ui);
    let weak = ui.as_weak();
    ui.window().on_close_requested(move || {
        if let Some(ui) = weak.upgrade() {
            save(&ui);
        }
        slint::CloseRequestResponse::HideWindow
    });
}
pub fn toggle(ui: &Sonora, previous: &mut Option<slint::PhysicalSize>) {
    let window = ui.window();
    let app = ui.global::<App>();
    save(ui);
    if let Some(size) = previous.take() {
        app.set_mini(false);
        if !restore(ui) {
            window.set_size(size);
        }
    } else {
        *previous = Some(window.size());
        window.set_maximized(false);
        app.set_mini(true);
        if !restore(ui) {
            window.set_size(slint::LogicalSize::new(660., 64.));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn keeps_secondary_monitor_position_and_maximized_restore_bounds() {
        let rect = RECT {
            left: -1800,
            top: 60,
            right: -600,
            bottom: 860,
        };
        let p = WINDOWPLACEMENT {
            rcNormalPosition: rect,
            showCmd: SW_SHOWMINIMIZED.0 as u32,
            flags: WPF_RESTORETOMAXIMIZED,
            ..Default::default()
        };
        let saved = Placement::capture(&p).unwrap();
        assert!(saved.maximized);
        assert_eq!(
            saved.fit(RECT {
                left: -1920,
                top: 0,
                right: 0,
                bottom: 1040
            }),
            rect
        );
        assert_eq!(
            saved,
            serde_json::from_slice(&serde_json::to_vec(&saved).unwrap()).unwrap()
        );
        assert_ne!(path(true), path(false));
    }
    #[test]
    fn recovers_from_monitor_removal_and_bad_coordinates() {
        let mut saved = Placement {
            left: 2100,
            top: -900,
            width: 1380,
            height: 840,
            maximized: false,
        };
        let area = RECT {
            left: 0,
            top: 0,
            right: 1280,
            bottom: 720,
        };
        assert_eq!(saved.fit(area), area);
        saved.left = i32::MAX;
        assert!(saved.rect().is_none());
        saved.width = 0;
        assert!(saved.rect().is_none());
    }
}
