use super::{Result, Shared, allowed};
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    io::{Read, Write},
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering::Relaxed},
        mpsc,
    },
    time::Instant,
};

const BINARY: &[u8] = include_bytes!("../target/audio/ffmpeg.exe");

fn decoder(dir: &Path) -> Result<PathBuf> {
    let hash = Sha256::digest(BINARY);
    let path = dir.join(format!("audio-{hash:x}.exe"));
    if !std::fs::read(&path).is_ok_and(|b| Sha256::digest(b) == hash) {
        let mut f = tempfile::Builder::new()
            .suffix(".exe")
            .tempfile_in(dir)
            .map_err(|e| e.to_string())?;
        f.write_all(BINARY).map_err(|e| e.to_string())?;
        f.persist(&path).map_err(|e| e.to_string())?;
    }
    Ok(path)
}

#[derive(Default)]
struct Clock {
    samples: AtomicU64,
    volume: AtomicU32,
    drained: AtomicBool,
    lost: AtomicBool,
}

struct Session {
    child: Child,
    _stream: cpal::Stream,
    clock: Arc<Clock>,
    offset: f64,
    per_second: f64,
    previous: u64,
    moved: Instant,
    exit: Option<bool>,
}
impl Drop for Session {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[derive(Deserialize)]
pub struct Request {
    action: String,
    #[serde(default)]
    url: String,
    #[serde(default)]
    output: String,
    #[serde(default)]
    seconds: f64,
    #[serde(default)]
    speed: f64,
    #[serde(default)]
    volume: f32,
    #[serde(default)]
    clarity: bool,
    #[serde(default)]
    boost: f64,
}

fn filters(r: &Request) -> String {
    let mut fx = vec![];
    // The HLS demuxer seeks to a segment. Trim within that segment before tempo changes.
    if r.url.ends_with(".m3u8") && r.seconds > 0. {
        fx.push(format!("atrim=start={}", r.seconds));
    }
    if r.speed > 2. {
        fx.push("atempo=2".into());
        fx.push(format!("atempo={}", r.speed / 2.));
    } else if r.speed != 1. {
        fx.push(format!("atempo={}", r.speed));
    }
    if r.clarity {
        fx.push("equalizer=f=2500:t=q:w=0.8:g=4".into());
    }
    if r.boost != 0. {
        fx.push(format!("volume={}dB", r.boost.clamp(0., 18.)));
    }
    if r.clarity || r.boost != 0. {
        fx.push("alimiter=limit=0.94:level=false".into());
    }
    if fx.is_empty() {
        "anull".into()
    } else {
        fx.join(",")
    }
}

fn output<T: cpal::SizedSample + cpal::FromSample<f32>>(
    device: &cpal::Device,
    config: &cpal::StreamConfig,
    clock: Arc<Clock>,
    rx: mpsc::Receiver<Vec<u8>>,
) -> Result<cpal::Stream> {
    let error = clock.clone();
    let mut buf = Vec::new();
    let mut cursor = 0;
    device
        .build_output_stream(
            config,
            move |data: &mut [T], _| {
                let gain = f32::from_bits(clock.volume.load(Relaxed));
                let mut used = 0;
                for out in data.iter_mut() {
                    if cursor == buf.len() {
                        match rx.try_recv() {
                            Ok(chunk) => {
                                buf = chunk;
                                cursor = 0;
                            }
                            Err(e) => {
                                if matches!(e, mpsc::TryRecvError::Disconnected) && used == 0 {
                                    clock.drained.store(true, Relaxed);
                                }
                                break;
                            }
                        }
                    }
                    let sample = f32::from_le_bytes(buf[cursor..cursor + 4].try_into().unwrap());
                    *out = T::from_sample((sample * gain).clamp(-1., 1.));
                    cursor += 4;
                    used += 1;
                }
                data[used..].fill(T::from_sample(0.));
                clock.samples.fetch_add(used as u64, Relaxed);
            },
            move |_| error.lost.store(true, Relaxed),
            None,
        )
        .map_err(|e| e.to_string())
}

impl Session {
    fn start(state: &Shared, r: &Request) -> Result<Self> {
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
        if !(0.5..=3.).contains(&r.speed) || r.seconds < 0. {
            return Err("Invalid position or speed".into());
        }
        let host = cpal::default_host();
        let device = if r.output.is_empty() {
            None
        } else {
            host.output_devices()
                .ok()
                .and_then(|mut ds| ds.find(|d| d.name().ok().as_ref() == Some(&r.output)))
        }
        .or_else(|| host.default_output_device())
        .ok_or("No audio output")?;
        let format = device.default_output_config().map_err(|e| e.to_string())?;
        let config = format.config();
        let rate = config.sample_rate.0;
        let channels = config.channels;
        let clock = Arc::new(Clock::default());
        clock
            .volume
            .store(r.volume.clamp(0., 1.).to_bits(), Relaxed);
        // Keep decoder I/O off the WASAPI thread. Backpressure caps PCM at two seconds.
        let (tx, rx) = mpsc::sync_channel(100);
        let stream = match format.sample_format() {
            cpal::SampleFormat::F32 => output::<f32>(&device, &config, clock.clone(), rx),
            cpal::SampleFormat::I16 => output::<i16>(&device, &config, clock.clone(), rx),
            cpal::SampleFormat::I32 => output::<i32>(&device, &config, clock.clone(), rx),
            _ => Err("Unsupported speaker format".into()),
        }?;
        let exe = decoder(state.file.parent().ok_or("Missing app directory")?)?;
        let mut command = Command::new(exe);
        command
            .creation_flags(0x08000000)
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .stdout(Stdio::piped())
            .args([
                "-nostdin",
                "-loglevel",
                "error",
                "-protocol_whitelist",
                "http,tcp",
                "-rw_timeout",
                "20000000",
            ]);
        if r.seconds > 0. {
            if url.ends_with(".m3u8") {
                command.args(["-copyts", "-start_at_zero"]);
            }
            command.args(["-ss", &r.seconds.to_string()]);
        }
        command.args([
            "-i",
            &url,
            "-map",
            "0:a:0",
            "-vn",
            "-af",
            &filters(r),
            "-ar",
            &rate.to_string(),
            "-ac",
            &channels.to_string(),
            "-f",
            "f32le",
            "pipe:1",
        ]);
        stream.play().map_err(|e| e.to_string())?;
        let mut child = command.spawn().map_err(|e| e.to_string())?;
        let mut pipe = child.stdout.take().unwrap();
        std::thread::spawn(move || {
            let size = (rate / 50) as usize * channels as usize * 4;
            loop {
                let mut chunk = vec![0; size];
                let mut n = 0;
                while n < size {
                    match pipe.read(&mut chunk[n..]) {
                        Ok(0) | Err(_) => break,
                        Ok(len) => n += len,
                    }
                }
                chunk.truncate(n / 4 * 4);
                if chunk.is_empty() || tx.send(chunk).is_err() || n < size {
                    break;
                }
            }
        });
        Ok(Self {
            child,
            _stream: stream,
            clock,
            offset: r.seconds,
            per_second: rate as f64 * channels as f64 / r.speed,
            previous: 0,
            moved: Instant::now(),
            exit: None,
        })
    }
    fn status(&mut self) -> Value {
        let n = self.clock.samples.load(Relaxed);
        if n != self.previous {
            self.moved = Instant::now();
            self.previous = n;
        }
        if self.exit.is_none() {
            self.exit = self.child.try_wait().ok().flatten().map(|s| s.success());
        }
        let done = self.clock.drained.load(Relaxed) && self.exit.is_some();
        let state = if self.clock.lost.load(Relaxed) {
            "device"
        } else if done && self.exit == Some(true) && n > 0 {
            "ended"
        } else if done || self.moved.elapsed().as_secs() > 25 {
            "error"
        } else if n == 0 || self.moved.elapsed().as_millis() > 400 {
            "waiting"
        } else {
            "playing"
        };
        json!({"state":state,"time":self.offset+n as f64/self.per_second})
    }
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
                *active = Some(Session::start(&state, &payload)?);
            }
            "volume" => {
                if let Some(a) = active.as_ref() {
                    a.clock
                        .volume
                        .store(payload.volume.clamp(0., 1.).to_bits(), Relaxed);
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

// Only allow segments belonging to the current Audiobookshelf session.
// Relative references keep the loopback route and its account checks.
pub async fn playlist(mut response: reqwest::Response, path: &str) -> axum::response::Response {
    use axum::{http::StatusCode, response::IntoResponse};
    let mut data = Vec::new();
    loop {
        let chunk = match response.chunk().await {
            Ok(Some(c)) => c,
            Ok(None) => break,
            Err(_) => return StatusCode::BAD_GATEWAY.into_response(),
        };
        if data.len() + chunk.len() > 8 * 1024 * 1024 {
            return StatusCode::BAD_GATEWAY.into_response();
        }
        data.extend_from_slice(&chunk);
    }
    let Ok(text) = std::str::from_utf8(&data) else {
        return StatusCode::BAD_GATEWAY.into_response();
    };
    let dir = path.rsplit_once('/').unwrap().0;
    let mut out = String::new();
    for line in text.lines().map(str::trim) {
        if line.starts_with('#') {
            if line.to_ascii_uppercase().contains("URI=") {
                return StatusCode::BAD_GATEWAY.into_response();
            }
            out.push_str(line);
        } else if !line.is_empty() {
            let segment = line.split('?').next().unwrap();
            let name = segment.strip_prefix(&format!("{dir}/")).unwrap_or(segment);
            if !allowed(&format!("{dir}/{name}")) {
                return StatusCode::BAD_GATEWAY.into_response();
            }
            out.push_str(name);
        }
        out.push('\n');
    }
    ([("content-type", "application/vnd.apple.mpegurl")], out).into_response()
}
