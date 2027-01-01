use super::{
    Result, Shared, allowed,
    audio_engine::{Request, Session},
};
use cpal::traits::{DeviceTrait, HostTrait};
use serde_json::{Value, json};
use std::sync::Mutex;

fn track_url(state: &Shared, r: &Request) -> Result<String> {
    let path = r.url.strip_prefix(&state.media).unwrap_or("");
    let sample = r
        .url
        .strip_prefix("sample:")
        .and_then(|n| n.strip_suffix(".mp3"))
        .and_then(|n| n.strip_prefix('/'))
        .and_then(|n| n.parse::<usize>().ok())
        .filter(|n| *n < 9);
    let url = if let Some(n) = sample {
        format!("{}/sample/{n}", state.media)
    } else if allowed(path) && (path.starts_with("/hls/") || path.contains("/file/")) {
        r.url.clone()
    } else {
        return Err("Invalid track".into());
    };
    if !url.starts_with("http://") {
        return Err("Invalid media origin".into());
    }
    Ok(url)
}
static ACTIVE: Mutex<Option<Session>> = Mutex::new(None);
pub fn stop() {
    if let Ok(mut active) = ACTIVE.lock() {
        active.take();
    }
}

#[tauri::command]
pub async fn windows_audio(state: tauri::State<'_, Shared>, payload: Request) -> Result<Value> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut payload = payload;
        if state.fixture {
            payload.volume = 0.;
        }
        if payload.action == "outputs" {
            let devices = cpal::default_host()
                .output_devices()
                .map_err(|e| e.to_string())?;
            return Ok(json!(
                devices.filter_map(|d| d.name().ok()).collect::<Vec<_>>()
            ));
        }
        let mut active = ACTIVE.lock().map_err(|_| "Audio unavailable")?;
        match payload.action.as_str() {
            "stop" => {
                active.take();
            }
            "open" => {
                active.take();
                *active = Some(Session::start(
                    state.file.parent().ok_or("Missing app directory")?,
                    &track_url(&state, &payload)?,
                    &payload,
                )?);
            }
            "volume" => {
                if let Some(a) = active.as_ref() {
                    a.set_volume(payload.volume);
                }
            }
            "status" => {
                return active
                    .as_mut()
                    .map(Session::status)
                    .ok_or("No active track".into());
            }
            _ => return Err("Invalid audio action".into()),
        }
        Ok(Value::Null)
    })
    .await
    .map_err(|e| e.to_string())?
}
pub fn sample(index: usize, headers: &axum::http::HeaderMap) -> axum::response::Response {
    use axum::{http::StatusCode, response::IntoResponse};
    const SAMPLES: [&[u8]; 9] = [
        include_bytes!("../../public/0.mp3"),
        include_bytes!("../../public/1.mp3"),
        include_bytes!("../../public/2.mp3"),
        include_bytes!("../../public/3.mp3"),
        include_bytes!("../../public/4.mp3"),
        include_bytes!("../../public/5.mp3"),
        include_bytes!("../../public/6.mp3"),
        include_bytes!("../../public/7.mp3"),
        include_bytes!("../../public/8.mp3"),
    ];
    let Some(&bytes) = SAMPLES.get(index) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let len = bytes.len();
    let start = headers.get("range").and_then(|s| {
        s.to_str()
            .ok()?
            .strip_prefix("bytes=")?
            .split_once('-')?
            .0
            .parse::<usize>()
            .ok()
    });
    if let Some(n) = start {
        if n >= len {
            return StatusCode::RANGE_NOT_SATISFIABLE.into_response();
        }
        return (
            StatusCode::PARTIAL_CONTENT,
            [
                ("content-range", format!("bytes {n}-{}/{len}", len - 1)),
                ("content-type", "audio/mpeg".into()),
                ("accept-ranges", "bytes".into()),
            ],
            &bytes[n..],
        )
            .into_response();
    }
    (
        [("content-type", "audio/mpeg"), ("accept-ranges", "bytes")],
        bytes,
    )
        .into_response()
}

include!("playlist.rs");
