use super::Result;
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
        Arc,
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
    pub volume: AtomicU32,
    paused: AtomicBool,
    drained: AtomicBool,
    lost: AtomicBool,
}

enum Backend {
    Device {
        child: Child,
        stream: cpal::Stream,
    },
    #[cfg(test)]
    Simulated,
}
pub struct Session {
    backend: Backend,
    clock: Arc<Clock>,
    offset: f64,
    per_second: f64,
    previous: u64,
    moved: Instant,
    exit: Option<bool>,
}
impl Drop for Backend {
    fn drop(&mut self) {
        match self {
            Self::Device { child, .. } => {
                let _ = child.kill();
                let _ = child.wait();
            }
            #[cfg(test)]
            Self::Simulated => {}
        }
    }
}

#[derive(Deserialize)]
pub struct Request {
    pub action: String,
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub output: String,
    #[serde(default)]
    pub seconds: f64,
    #[serde(default)]
    pub speed: f64,
    #[serde(default)]
    pub volume: f32,
    #[serde(default)]
    pub clarity: bool,
    #[serde(default)]
    pub boost: f64,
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

fn renderer<T: cpal::SizedSample + cpal::FromSample<f32>>(
    clock: Arc<Clock>,
    rx: mpsc::Receiver<Vec<u8>>,
) -> impl FnMut(&mut [T]) {
    let mut buf = Vec::new();
    let mut cursor = 0;
    move |data| {
        // Leave the partially consumed chunk and bounded decoder queue intact.
        if clock.paused.load(Relaxed) {
            data.fill(T::from_sample(0.));
            return;
        }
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
    }
}

fn output<T: cpal::SizedSample + cpal::FromSample<f32> + 'static>(
    device: &cpal::Device,
    config: &cpal::StreamConfig,
    clock: Arc<Clock>,
    rx: mpsc::Receiver<Vec<u8>>,
) -> Result<cpal::Stream> {
    let error = clock.clone();
    let mut render = renderer(clock, rx);
    device
        .build_output_stream(
            config,
            move |data: &mut [T], _| {
                render(data);
            },
            move |_| error.lost.store(true, Relaxed),
            None,
        )
        .map_err(|e| e.to_string())
}

impl Session {
    pub fn start(dir: &Path, url: &str, r: &Request) -> Result<Self> {
        if r.action != "open" {
            return Err("Expected an open request".into());
        }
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
        let exe = decoder(dir)?;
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
                if url.starts_with("http://") {
                    "http,tcp"
                } else {
                    "file"
                },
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
            url,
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
            backend: Backend::Device { child, stream },
            clock,
            offset: r.seconds,
            per_second: rate as f64 * channels as f64 / r.speed,
            previous: 0,
            moved: Instant::now(),
            exit: None,
        })
    }
    pub fn waiting(&self) -> bool {
        self.clock.samples.load(Relaxed) == 0 || self.moved.elapsed().as_millis() > 400
    }
    pub fn suspend(&self) -> f64 {
        self.clock.paused.store(true, Relaxed);
        match &self.backend {
            Backend::Device { stream, .. } => {
                if stream.pause().is_err() {
                    self.clock.lost.store(true, Relaxed);
                }
            }
            #[cfg(test)]
            Backend::Simulated => {}
        }
        self.offset + self.clock.samples.load(Relaxed) as f64 / self.per_second
    }
    pub fn resume(&mut self, volume: f32) -> bool {
        self.moved = Instant::now();
        if self.clock.lost.load(Relaxed)
            || self.clock.drained.load(Relaxed)
            || self.status()["state"] == "error"
            || self.exit == Some(false)
        {
            return false;
        }
        self.set_volume(volume);
        self.clock.paused.store(false, Relaxed);
        match &self.backend {
            Backend::Device { stream, .. } => stream.play().is_ok(),
            #[cfg(test)]
            Backend::Simulated => true,
        }
    }
    #[cfg(test)]
    pub fn simulated(offset: f64) -> Self {
        Self {
            backend: Backend::Simulated,
            clock: Arc::default(),
            offset,
            per_second: 1.,
            previous: 0,
            moved: Instant::now(),
            exit: None,
        }
    }
    pub fn set_volume(&self, volume: f32) {
        self.clock
            .volume
            .store(volume.clamp(0., 1.).to_bits(), Relaxed)
    }
    pub fn status(&mut self) -> Value {
        let n = self.clock.samples.load(Relaxed);
        if n != self.previous {
            self.moved = Instant::now();
            self.previous = n;
        }
        if self.exit.is_none() {
            self.exit = match &mut self.backend {
                Backend::Device { child, .. } => {
                    child.try_wait().ok().flatten().map(|s| s.success())
                }
                #[cfg(test)]
                Backend::Simulated => None,
            };
        }
        let done = self.clock.drained.load(Relaxed) && self.exit.is_some();
        let state = if self.clock.lost.load(Relaxed) {
            "device"
        } else if done && self.exit == Some(true) && n > 0 {
            "ended"
        } else if done || self.moved.elapsed().as_secs() > 25 {
            "error"
        } else if self.waiting() {
            "waiting"
        } else {
            "playing"
        };
        json!({"state":state,"time":self.offset+n as f64/self.per_second})
    }
}

#[test]
fn pause_preserves_pending_samples_and_clock() {
    let mut session = Session::simulated(0.);
    session.set_volume(1.);
    let (tx, rx) = mpsc::channel();
    tx.send(
        [0.25f32, 0.5, 0.75]
            .into_iter()
            .flat_map(f32::to_le_bytes)
            .collect(),
    )
    .unwrap();
    let mut render = renderer(session.clock.clone(), rx);
    let mut data = [0f32];
    assert!(session.waiting());
    render(&mut data);
    assert!(!session.waiting());
    assert_eq!(data, [0.25]);
    assert_eq!(session.suspend(), 1.);
    render(&mut data);
    assert_eq!(data, [0.]);
    assert_eq!(session.suspend(), 1.);
    assert!(session.resume(1.));
    render(&mut data);
    assert_eq!(data, [0.5]);
    session.clock.lost.store(true, Relaxed);
    assert!(!session.resume(1.));
}
