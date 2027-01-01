use std::cell::{Cell, RefCell};
use windows::{
    Foundation::TypedEventHandler,
    Media::{
        MediaPlaybackStatus, MediaPlaybackType, SystemMediaTransportControls as Controls,
        SystemMediaTransportControlsButton as Button,
        SystemMediaTransportControlsButtonPressedEventArgs as Pressed,
    },
    Win32::System::WinRT::ISystemMediaTransportControlsInterop,
    Win32::{
        Foundation::*,
        System::Com::*,
        UI::{Shell::*, WindowsAndMessaging::*},
    },
    core::w,
};

thread_local! {
    static WINDOW: RefCell<Option<tauri::WebviewWindow>> = const { RefCell::new(None) };
    static CREATED: Cell<u32> = const {Cell::new(0)};
    static STATE: Cell<(bool,bool,bool)> = const {Cell::new((false,false,false))};
    static ADDED: Cell<bool> = const { Cell::new(false) };
    static MEDIA: RefCell<Option<Controls>> = const {RefCell::new(None)};
}

// With native audio WebView2 no longer receives the Windows hardware media keys.
fn transport(
    hwnd: HWND,
    window: &tauri::WebviewWindow,
    active: bool,
    playing: bool,
    title: &str,
    artist: &str,
) -> windows::core::Result<()> {
    MEDIA.with_borrow_mut(|slot| {
        if slot.is_none() && active {
            let factory =
                windows::core::factory::<Controls, ISystemMediaTransportControlsInterop>()?;
            let controls: Controls = unsafe { factory.GetForWindow(hwnd)? };
            let handle = window.clone();
            controls.ButtonPressed(&TypedEventHandler::<Controls, Pressed>::new(
                move |_, args| {
                    let Some(args) = args.as_ref() else {
                        return Ok(());
                    };
                    let id = match args.Button()? {
                        Button::Play => 504,
                        Button::Pause | Button::Stop => 505,
                        Button::Previous => 506,
                        Button::Next => 507,
                        Button::Rewind => 501,
                        Button::FastForward => 503,
                        _ => return Ok(()),
                    };
                    let _ = handle.eval(format!("window.sonoraTransport?.({id})"));
                    Ok(())
                },
            ))?;
            controls.SetIsPlayEnabled(true)?;
            controls.SetIsPauseEnabled(true)?;
            controls.SetIsNextEnabled(true)?;
            controls.SetIsPreviousEnabled(true)?;
            controls.SetIsRewindEnabled(true)?;
            controls.SetIsFastForwardEnabled(true)?;
            *slot = Some(controls);
        }
        if let Some(controls) = slot {
            controls.SetIsEnabled(active)?;
            controls.SetPlaybackStatus(if !active {
                MediaPlaybackStatus::Stopped
            } else if playing {
                MediaPlaybackStatus::Playing
            } else {
                MediaPlaybackStatus::Paused
            })?;
            if active {
                let info = controls.DisplayUpdater()?;
                info.SetType(MediaPlaybackType::Music)?;
                let music = info.MusicProperties()?;
                music.SetTitle(&title.into())?;
                music.SetArtist(&artist.into())?;
                info.Update()?;
            }
        }
        Ok(())
    })
}

fn icon(kind: usize) -> windows::core::Result<HICON> {
    let mut pixels = [0u32; 32 * 32];
    for y in 0i32..32 {
        for x in 0i32..32 {
            let v = (y - 16).abs();
            let dx = if kind == 0 { 31 - x } else { x };
            let on = match kind {
                1 => x >= 9 && x <= 25 && v * 4 <= (25 - x) * 3,
                3 => (8..=23).contains(&x) && !(14..18).contains(&x) && v <= 10,
                _ => [5, 15]
                    .iter()
                    .any(|a| dx >= *a && dx <= a + 10 && v <= a + 10 - dx),
            };
            if on {
                pixels[(y * 32 + x) as usize] = 0xffffffff
            }
        }
    }
    // Both buffers cover the full 32x32 monochrome mask and BGRA image.
    unsafe {
        CreateIcon(
            None,
            32,
            32,
            1,
            32,
            [0xff; 128].as_ptr(),
            pixels.as_ptr().cast(),
        )
    }
}
fn render(hwnd: HWND) -> windows::core::Result<()> {
    let (active, playing, de) = STATE.get();
    // Tauri dispatches the command and window callback on the window's COM thread.
    unsafe {
        let list: ITaskbarList3 = CoCreateInstance(&TaskbarList, None, CLSCTX_INPROC_SERVER)?;
        list.HrInit()?;
        let mut buttons = [THUMBBUTTON::default(); 3];
        let labels = if de {
            [
                "Zurück",
                if playing { "Pause" } else { "Wiedergabe" },
                "Vor",
            ]
        } else {
            [
                "Skip back",
                if playing { "Pause" } else { "Play" },
                "Skip forward",
            ]
        };
        for (i, b) in buttons.iter_mut().enumerate() {
            b.iId = 501 + i as u32;
            b.dwMask = THB_ICON | THB_TOOLTIP | THB_FLAGS;
            b.dwFlags = if active { THBF_ENABLED } else { THBF_DISABLED };
            b.hIcon = icon(if i == 1 && playing { 3 } else { i }).unwrap_or_default();
            let mut tip = [0u16; 260];
            for (dst, c) in tip.iter_mut().zip(labels[i].encode_utf16()) {
                *dst = c;
            }
            b.szTip = tip;
        }
        let result = if ADDED.get() {
            list.ThumbBarUpdateButtons(hwnd, &buttons)
        } else {
            list.ThumbBarAddButtons(hwnd, &buttons)
        };
        for b in buttons {
            let _ = DestroyIcon(b.hIcon);
        }
        ADDED.set(result.is_ok());
        result
    }
}
unsafe extern "system" fn hook(
    hwnd: HWND,
    msg: u32,
    wp: WPARAM,
    lp: LPARAM,
    id: usize,
    _: usize,
) -> LRESULT {
    if msg != 0 && msg == CREATED.get() {
        ADDED.set(false);
        let _ = render(hwnd);
    } else if msg == WM_COMMAND && (wp.0 >> 16) as u32 == THBN_CLICKED {
        let button = wp.0 & 65535;
        if (501..=503).contains(&button) {
            WINDOW.with_borrow(|slot| {
                if let Some(window) = slot {
                    let _ = window.eval(format!("window.sonoraTransport?.({button})"));
                }
            });
            return LRESULT(0);
        }
    } else if msg == WM_NCDESTROY {
        unsafe {
            let _ = RemoveWindowSubclass(hwnd, Some(hook), id);
        }
        WINDOW.replace(None);
    }
    unsafe { DefSubclassProc(hwnd, msg, wp, lp) }
}
pub fn attach(window: tauri::WebviewWindow) {
    if let Ok(hwnd) = window.hwnd() {
        WINDOW.replace(Some(window));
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
            let _ = transport(hwnd, &target, active, playing, &title, &artist);
        }
    });
}
