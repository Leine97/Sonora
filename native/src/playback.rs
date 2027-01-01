use super::{Result, engine, server::Catalog};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{collections::HashMap, path::PathBuf, time::Instant};
#[cfg(test)]
pub fn root() -> PathBuf {
    static TMP: std::sync::OnceLock<tempfile::TempDir> = std::sync::OnceLock::new();
    TMP.get_or_init(|| tempfile::tempdir().unwrap())
        .path()
        .to_owned()
}
#[cfg(not(test))]
pub fn root() -> PathBuf {
    PathBuf::from(std::env::var_os("LOCALAPPDATA").unwrap()).join("SonoraNative")
}
pub fn digest(s: &str) -> String {
    format!("{:x}", Sha256::digest(s.as_bytes()))
}
pub fn store(file: &std::path::Path, value: &impl Serialize) -> Result<()> {
    let mut temp =
        tempfile::NamedTempFile::new_in(file.parent().unwrap()).map_err(|e| e.to_string())?;
    serde_json::to_writer(&mut temp, value).map_err(|e| e.to_string())?;
    temp.persist(file).map_err(|e| e.to_string())?;
    Ok(())
}
#[derive(Clone, Serialize, Deserialize, Default, Debug)]
#[serde(default, rename_all = "camelCase")]
pub struct Track {
    pub content_url: String,
    pub start_offset: f64,
    pub duration: f64,
}
#[derive(Clone, Serialize, Deserialize, Default, Debug)]
#[serde(default)]
pub struct Chapter {
    pub title: String,
    pub start: f64,
    pub end: f64,
}
#[derive(Default)]
pub struct Source {
    pub session: String,
    pub tracks: Vec<Track>,
    pub chapters: Vec<Chapter>,
    pub position: f64,
}
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum DownloadScope {
    NextFile,
    FiveAhead,
    Full,
    Until(f64),
}

// Native settings originally stored 1 for five ahead and 2 for full.
mod download_policy {
    use serde::{Deserialize, Deserializer, Serializer};
    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<usize, D::Error> {
        Ok(match usize::deserialize(d)? {
            1 => 2,
            2 => 3,
            3 => 1,
            _ => 0,
        })
    }
    pub fn serialize<S: Serializer>(index: &usize, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_u64(match index {
            1 => 3,
            2 => 1,
            3 => 2,
            _ => 0,
        })
    }
}
pub enum Command {
    Open(usize, u64, String, f64, bool),
    Sync(String, String, f64, f64, f64, bool),
    Download(String, f64, DownloadScope, PathBuf, u64, u32),
    PauseDownloads(bool),
    SaveBook(String, String),
    Read(String, String, bool),
    Write(reqwest::Method, String, Value),
    Bookmark(String, u64, Option<String>),
    Chapters(String),
    Stats,
    Review(i32),
    Progress(usize, String, f64, f64, bool, String),
    Cancel,
    Check(bool),
    Update(String),
    Admin(String),
    AdminOverview,
}
pub type Bus = tokio::sync::mpsc::UnboundedSender<Command>;
#[derive(Serialize, Deserialize)]
#[serde(default)]
pub struct Prefs {
    pub speed: f64,
    pub volume: f32,
    pub boost: bool,
    pub gain: u32,
    pub retries: u32,
    pub cleanup: u32,
    pub automatic: Vec<String>,
    pub rewind_enabled: bool,
    pub clarity: bool,
    pub output: String,
    pub auto: bool,
    pub chapter: bool,
    pub rewind: u32,
    pub medium: u32,
    pub long: u32,
    pub fade: u32,
    pub night: bool,
    pub bed: u32,
    pub wake: u32,
    pub restart: bool,
    pub minutes: u32,
    pub back: i32,
    pub forward: i32,
    pub queue: Vec<String>,
    pub points: Vec<(String, f64)>,
    pub current: String,
    #[serde(default)]
    pub last_chapters: Vec<Chapter>,
    #[serde(with = "download_policy")]
    pub auto_download: usize,
    pub limit: u64,
    pub folder: PathBuf,
    pub downloads: HashMap<String, (Vec<Track>, Vec<Chapter>)>,
    pub shelves: std::collections::BTreeMap<String, Vec<String>>,
    pub read: Vec<String>,
    pub hearts: Vec<String>,
    pub pinned: Vec<String>,
    pub preload: bool,
    pub ebooks: bool,
    pub list: bool,
    pub travel: bool,
    pub german: bool,
    pub updates: bool,
}
impl Default for Prefs {
    fn default() -> Self {
        Self {
            speed: 1.,
            volume: 0.85,
            gain: 0,
            retries: 0,
            cleanup: 0,
            automatic: Vec::new(),
            rewind_enabled: false,
            boost: false,
            clarity: false,
            output: String::new(),
            auto: false,
            chapter: false,
            rewind: 0,
            medium: 10,
            long: 20,
            fade: 0,
            night: false,
            bed: 22,
            wake: 6,
            restart: false,
            minutes: 30,
            back: 15,
            forward: 30,
            queue: vec![],
            points: vec![],
            current: String::new(),
            last_chapters: Vec::new(),
            auto_download: 0,
            limit: 0,
            folder: PathBuf::new(),
            downloads: HashMap::new(),
            shelves: Default::default(),
            read: vec![],
            hearts: vec![],
            pinned: Vec::new(),
            preload: false,
            ebooks: false,
            list: false,
            travel: false,
            german: false,
            updates: true,
        }
    }
}
struct Held {
    session: engine::Session,
    position: f64,
    speed: f64,
    gain: u32,
    clarity: bool,
    output: String,
    travel: bool,
}
pub struct Player {
    held: Option<Held>,
    pub prefs: Prefs,
    pub dir: PathBuf,
    pub current: Option<usize>,
    pub position: f64,
    pub source: Source,
    pub active: Option<engine::Session>,
    pub offset: f64,
    pub generation: u64,
    pub loading: bool,
    pub sleep: Option<Instant>,
    pub sleep_end: Option<f64>,
    pub muted: bool,
    pub offline: bool,
    expired: Option<Instant>,
    paused: Option<Instant>,
    last: Instant,
    listened: f64,
    pub bus: Bus,
    pub transcoded: bool,
}
impl Player {
    pub fn new(bus: Bus) -> Self {
        Self {
            bus,
            prefs: Default::default(),
            dir: PathBuf::new(),
            current: None,
            position: 0.,
            source: Default::default(),
            active: None,
            held: None,
            offset: 0.,
            generation: 0,
            loading: false,
            sleep: None,
            sleep_end: None,
            muted: false,
            offline: false,
            expired: None,
            paused: None,
            last: Instant::now(),
            listened: 0.,
            transcoded: false,
        }
    }
    pub fn load(&mut self, c: &Catalog) {
        self.restore(c, true)
    }
    pub fn restore(&mut self, c: &Catalog, cleanup: bool) {
        self.dir = root().join(&c.account);
        self.prefs = std::fs::read(self.dir.join("settings.json"))
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        let p = &mut self.prefs;
        if p.folder.as_os_str().is_empty() {
            p.folder = self.dir.join("audio")
        }
        p.speed = p.speed.clamp(0.5, 3.);
        p.volume = p.volume.clamp(0., 1.);
        if cleanup && p.cleanup > 0 {
            let cutoff = chrono::Utc::now().timestamp_millis().max(0) as u64;
            for b in &c.items {
                if b.progress < 1.
                    || b.last == 0
                    || b.last.saturating_add(p.cleanup as u64 * 86400000) > cutoff
                    || p.pinned.contains(&b.id)
                    || !p.automatic.contains(&b.id)
                {
                    continue;
                }
                if let Some((tracks, _)) = p.downloads.get(&b.id) {
                    let mut done = true;
                    for t in tracks {
                        let file = p.folder.join(digest(&t.content_url));
                        if file.is_file() && std::fs::remove_file(file).is_err() {
                            done = false;
                        }
                    }
                    if done {
                        p.downloads.remove(&b.id);
                        p.automatic.retain(|id| id != &b.id);
                    }
                }
            }
        }
        self.current = c.items.iter().position(|b| b.id == p.current && !b.ebook);
        if let Some(i) = self.current {
            let b = &c.items[i];
            self.position = b.progress as f64 * b.duration;
            self.source.chapters = p
                .downloads
                .get(&b.id)
                .map(|d| &d.1)
                .filter(|v| !v.is_empty())
                .unwrap_or(&p.last_chapters)
                .clone();
            self.prefs.current = b.id.clone()
        }
    }
    pub fn move_audio(&mut self, to: PathBuf) -> Result<()> {
        use std::{fs, io};
        if self.active.is_some() || self.loading {
            return Err("Pause before moving downloads".into());
        }
        let from = &self.prefs.folder;
        if from == &to {
            return Ok(());
        }
        fs::create_dir_all(&to).map_err(|e| e.to_string())?;
        if from.is_dir() && from.canonicalize().ok() == to.canonicalize().ok() {
            return Ok(());
        }
        let paths = self
            .prefs
            .downloads
            .values()
            .flat_map(|(tracks, _)| tracks)
            .map(|t| digest(&t.content_url))
            .collect::<std::collections::BTreeSet<_>>();
        let mut moved = vec![];
        let result = (|| -> Result<()> {
            for key in paths {
                let source = from.join(&key);
                let dest = to.join(key);
                if !source.is_file() {
                    continue;
                }
                if dest.exists() {
                    return Err("Destination already contains this download".into());
                }
                if fs::hard_link(&source, &dest).is_err() {
                    let mut input = fs::File::open(&source).map_err(|e| e.to_string())?;
                    let mut temp =
                        tempfile::NamedTempFile::new_in(&to).map_err(|e| e.to_string())?;
                    let length = input.metadata().map_err(|e| e.to_string())?.len();
                    if io::copy(&mut input, &mut temp).map_err(|e| e.to_string())? != length {
                        return Err("Incomplete transfer".into());
                    }
                    temp.as_file().sync_all().map_err(|e| e.to_string())?;
                    temp.persist_noclobber(&dest).map_err(|e| e.to_string())?;
                }
                moved.push((source, dest));
            }
            Ok(())
        })();
        let old = std::mem::replace(&mut self.prefs.folder, to);
        if let Err(e) = result.and_then(|_| store(&self.dir.join("settings.json"), &self.prefs)) {
            self.prefs.folder = old;
            for (_, dest) in moved {
                let _ = fs::remove_file(dest);
            }
            return Err(e);
        }
        let mut remaining = 0;
        for (src, _) in moved {
            if fs::remove_file(src).is_err() {
                remaining += 1;
            }
        }
        if remaining > 0 {
            return Err(format!(
                "Folder changed. {remaining} files remain in the previous folder."
            ));
        }
        Ok(())
    }
    pub fn save(&self) {
        if !self.dir.as_os_str().is_empty() {
            let _ = store(&self.dir.join("settings.json"), &self.prefs);
        }
    }
    pub fn sync(&mut self, c: &Catalog, close: bool) {
        let Some(i) = self.current else { return };
        let b = &c.items[i];
        if self.source.tracks.is_empty() {
            return;
        }
        let _ = self.bus.send(Command::Sync(
            self.source.session.clone(),
            b.id.clone(),
            self.position,
            b.duration,
            self.listened,
            close,
        ));
        self.listened = 0.;
        if close {
            self.source.tracks.clear();
            self.source.session.clear()
        }
        self.save()
    }
    pub fn buffering(&self) -> bool {
        self.loading || self.active.as_ref().is_some_and(engine::Session::waiting)
    }
    pub fn toggle_pause(&mut self, c: &Catalog) {
        let Some(session) = self.active.take() else {
            return self.pause(c);
        };
        self.position = self.offset + session.suspend();
        let p = &self.prefs;
        self.held = Some(Held {
            session,
            position: self.position,
            speed: p.speed,
            gain: p.gain,
            clarity: p.clarity,
            output: p.output.clone(),
            travel: p.travel,
        });
        self.paused = Some(Instant::now());
        self.sync(c, false);
    }
    pub fn release_paused(&mut self, c: &Catalog) {
        if self.held.take().is_some() {
            self.sync(c, true);
        }
    }
    pub fn pause(&mut self, c: &Catalog) {
        self.held = None;
        self.generation += 1;
        self.loading = false;
        self.active = None;
        self.sync(c, true);
        self.paused = Some(Instant::now())
    }
    pub fn checkpoint(&mut self) {
        let p = &mut self.prefs;
        if !p.current.is_empty() {
            p.points.insert(0, (p.current.clone(), self.position));
            p.points.truncate(100);
        }
    }
    pub fn open(&mut self, c: &Catalog, i: usize, at: Option<f64>, transcode: bool) -> Result<()> {
        let b = &c.items[i];
        if b.ebook {
            let _ = self.bus.send(Command::Read(
                b.id.clone(),
                b.format.clone(),
                self.prefs.german,
            ));
            return Ok(());
        }
        let same = self.current == Some(i);
        let rewind = same && self.paused.is_some_and(|t| t.elapsed().as_secs() >= 30);
        let mut time = at.unwrap_or_else(|| {
            if same {
                self.position
            } else {
                b.progress as f64 * b.duration
            }
        });
        if time >= b.duration {
            time = 0.
        }
        if rewind && at.is_none() {
            let seconds = self.paused.unwrap().elapsed().as_secs();
            time = (time - self.prefs.rewind_for(seconds) as f64).max(0.)
        }
        if !transcode && self.sleep.is_none() && self.sleep_end.is_none() && at.is_none() {
            use chrono::Timelike;
            let p = &self.prefs;
            let hour = chrono::Local::now().hour();
            if p.bedtime(hour)
                || p.restart && self.expired.is_some_and(|t| t.elapsed().as_secs() < 90)
            {
                self.sleep = Some(
                    Instant::now()
                        + std::time::Duration::from_secs(p.minutes.clamp(1, 240) as u64 * 60),
                );
            }
            self.expired = None;
        }
        let p = &self.prefs;
        if same
            && at.is_none()
            && !transcode
            && p.current == b.id
            && let Some(h) = self.held.as_mut()
            && h.position == time
            && h.speed == p.speed
            && h.output == p.output
            && h.gain == p.gain
            && h.clarity == p.clarity
            && h.travel == p.travel
            && h.session.resume(if self.muted { 0. } else { p.volume })
        {
            self.active = self.held.take().map(|h| h.session);
            self.paused = None;
            self.last = Instant::now();
            return Ok(());
        }
        self.pause(c);
        self.paused = None;
        self.transcoded = transcode;
        self.position = time;
        self.current = Some(i);
        if !same {
            self.prefs.last_chapters.clear();
        }
        self.prefs.current = b.id.clone();
        self.save();
        if !same {
            self.source = Source::default();
            self.sleep_end = None
        }
        if !transcode && let Some((tracks, chapters)) = self.prefs.downloads.get(&b.id) {
            let local: Vec<_> = tracks
                .iter()
                .filter(|t| self.prefs.folder.join(digest(&t.content_url)).is_file())
                .cloned()
                .collect();
            if track_index(&local, time).is_some() {
                self.source = Source {
                    tracks: local,
                    chapters: chapters.clone(),
                    position: time,
                    ..Default::default()
                };
                return self.decode();
            }
        }
        if self.offline || self.prefs.travel {
            return Err("This part is not downloaded".into());
        }
        self.bus
            .send(Command::Open(
                i,
                self.generation,
                b.id.clone(),
                time,
                transcode,
            ))
            .map_err(|_| "Reconnect to the server")?;
        self.loading = true;
        Ok(())
    }
    pub fn decode(&mut self) -> Result<()> {
        self.active = None;
        let t = &self.source.tracks
            [track_index(&self.source.tracks, self.position).ok_or("Missing audio track")?];
        self.offset = t.start_offset;
        let p = &self.prefs;
        let url = if self.source.session.is_empty() {
            p.folder
                .join(digest(&t.content_url))
                .to_string_lossy()
                .to_string()
        } else {
            t.content_url.clone()
        };
        let request = engine::Request {
            action: "open".into(),
            url: url.clone(),
            output: p.output.clone(),
            seconds: (self.position - self.offset).max(0.),
            speed: p.speed,
            volume: if self.muted { 0. } else { p.volume },
            clarity: p.clarity,
            boost: p.gain.min(9) as f64,
        };
        self.active = Some(engine::Session::start(&self.dir, &url, &request)?);
        self.last = Instant::now();
        Ok(())
    }
    pub fn seek(&mut self, c: &mut Catalog, t: f64) -> Result<()> {
        let Some(i) = self.current else { return Ok(()) };
        self.release_paused(c);
        self.checkpoint();
        let t = t.clamp(0., c.items[i].duration);
        if t >= c.items[i].duration && (self.loading || self.active.is_some()) {
            self.position = t;
            c.items[i].progress = 1.;
            return self.advance(c);
        }
        if self.loading || self.active.is_some() && track_index(&self.source.tracks, t).is_none() {
            return self.open(c, i, Some(t), false);
        }
        self.position = t;
        c.items[i].progress = (t / c.items[i].duration) as f32;
        if self.active.is_some() {
            self.decode()?;
            self.sync(c, false)
        }
        Ok(())
    }
    pub fn chapter(&self) -> Option<&Chapter> {
        self.source
            .chapters
            .iter()
            .rev()
            .find(|ch| ch.start <= self.position)
    }
    pub fn advance(&mut self, c: &Catalog) -> Result<()> {
        let current = self.current;
        self.pause(c);
        while !self.prefs.queue.is_empty() {
            let id = self.prefs.queue.remove(0);
            if let Some(i) = c.items.iter().position(|b| b.id == id) {
                return self.open(c, i, None, false);
            }
        }
        if self.prefs.auto
            && let Some(i) = current
        {
            if let Some(j) = next_volume(c, i) {
                return self.open(c, j, None, false);
            }
        }
        Ok(())
    }
    pub fn tick(&mut self, c: &mut Catalog) -> Result<()> {
        let now = Instant::now();
        if self.sleep.is_some_and(|t| now >= t)
            || self.sleep_end.is_some_and(|t| self.position >= t)
        {
            self.expired = Some(now);
            self.sleep = None;
            self.sleep_end = None;
            self.pause(c);
            return Ok(());
        }
        let (Some(i), Some(session)) = (self.current, self.active.as_mut()) else {
            return Ok(());
        };
        let until = self
            .sleep
            .map(|t| t.saturating_duration_since(now).as_secs_f64())
            .or_else(|| {
                self.sleep_end
                    .map(|t| (t - self.position) / self.prefs.speed)
            });
        let factor = if self.prefs.fade == 0 {
            1.
        } else {
            until.map_or(1., |left| (left / self.prefs.fade as f64).clamp(0., 1.))
        };
        session.set_volume(if self.muted {
            0.
        } else {
            self.prefs.volume * factor as f32
        });
        let status = session.status();
        let d = c.items[i].duration;
        if let Some(t) = status["time"].as_f64() {
            self.position = (t + self.offset).min(d)
        }
        if status["state"] == "playing" {
            self.listened += now.duration_since(self.last).as_secs_f64().min(1.);
        }
        self.last = now;
        c.items[i].progress = (self.position / d) as f32;
        c.items[i].last = chrono::Utc::now().timestamp_millis() as u64;
        c.items[i].hidden = false;
        if status["state"] == "ended" {
            let end = self
                .source
                .tracks
                .iter()
                .find(|t| t.start_offset == self.offset)
                .map(|t| t.start_offset + t.duration)
                .unwrap_or(d);
            self.position = end.min(d);
            if self.sleep_end.is_some_and(|t| end >= t) {
                self.sleep_end = None;
                self.pause(c);
                return Ok(());
            }
            if end < d - 0.1 {
                if track_index(&self.source.tracks, end).is_some() {
                    return self.decode();
                }
                return self.open(c, i, Some(end), false);
            }
            c.items[i].progress = 1.;
            self.position = d;
            self.advance(c)?
        } else if matches!(status["state"].as_str(), Some("error" | "device")) {
            if !self.transcoded && !self.source.session.is_empty() {
                return self.open(c, i, Some(self.position), true);
            }
            self.pause(c);
            return Err("Audio unavailable. Check your output device.".into());
        } else if self.listened >= 10. {
            self.sync(c, false)
        }
        Ok(())
    }
}
pub fn next_volume(c: &Catalog, i: usize) -> Option<usize> {
    let parse = |s: &str| {
        s.rsplit_once(" #")
            .and_then(|(name, n)| n.parse::<f64>().ok().map(|n| (name.to_owned(), n)))
    };
    let (series, num) = parse(&c.items[i].series)?;
    c.items
        .iter()
        .enumerate()
        .filter(|(_, b)| !b.ebook && b.progress < 1.)
        .filter_map(|(j, b)| {
            parse(&b.series)
                .filter(|(s, n)| *s == series && *n > num)
                .map(|(_, n)| (j, n))
        })
        .min_by(|a, b| a.1.total_cmp(&b.1))
        .map(|(i, _)| i)
}
pub fn travel(
    c: &Catalog,
    current: Option<usize>,
    position: f64,
    prefs: &Prefs,
    hours: u32,
) -> Vec<(usize, f64, f64)> {
    let mut queue = prefs
        .queue
        .iter()
        .filter_map(|id| c.items.iter().position(|b| &b.id == id && !b.ebook));
    let mut next = current.or_else(|| queue.next()).or_else(|| {
        c.items
            .iter()
            .enumerate()
            .filter(|(_, b)| !b.ebook && b.progress > 0. && b.progress < 1.)
            .max_by_key(|(_, b)| b.last)
            .map(|(i, _)| i)
    });
    let mut need = hours as f64 * 3600. * prefs.speed;
    let mut plan = vec![];
    let mut seen = std::collections::HashSet::new();
    while let Some(i) = next {
        if need <= 0. {
            break;
        }
        if seen.insert(i) {
            let b = &c.items[i];
            let start = if current == Some(i) {
                position
            } else if b.progress >= 1. {
                0.
            } else {
                b.progress as f64 * b.duration
            };
            let end = (start + need).min(b.duration);
            if end > start {
                plan.push((i, start, end));
                need -= end - start;
            }
        }
        next = queue
            .find(|j| !seen.contains(j))
            .or_else(|| next_volume(c, i).filter(|j| !seen.contains(j)));
    }
    plan
}
#[test]
fn travel_uses_position_queue_speed_and_next_volume() {
    let mut c = Catalog::default();
    for i in 1..=4 {
        c.items.push(crate::server::Item {
            id: i.to_string(),
            series: format!("Example #{i}"),
            duration: 3600.,
            ..Default::default()
        })
    }
    let prefs = Prefs {
        speed: 1.5,
        queue: vec!["1".into(), "3".into()],
        ..Default::default()
    };
    assert_eq!(
        travel(&c, Some(0), 1800., &prefs, 1),
        vec![(0, 1800., 3600.), (2, 0., 3600.)]
    );
    assert_eq!(
        travel(&c, Some(0), 1800., &prefs, 2).last(),
        Some(&(3, 0., 3600.))
    );
}
pub fn track_index(tracks: &[Track], at: f64) -> Option<usize> {
    tracks
        .iter()
        .rposition(|t| t.start_offset <= at + 0.001 && t.start_offset + t.duration > at + 0.001)
}
pub fn progress(time: f64, duration: f64) -> Value {
    json!({"currentTime":time,"duration":duration,"progress":time/duration.max(1.),"isFinished":time>=duration-0.1})
}

impl Prefs {
    fn rewind_for(&self, seconds: u64) -> u32 {
        match seconds {
            _ if self.rewind == 0 && !self.rewind_enabled => 0,
            0..30 => 0,
            30..300 => self.rewind,
            300..3600 => self.medium,
            _ => self.long,
        }
    }
    fn bedtime(&self, hour: u32) -> bool {
        self.night
            && if self.bed > self.wake {
                hour >= self.bed || hour < self.wake
            } else {
                hour >= self.bed && hour < self.wake
            }
    }
}
#[test]
fn rewind_and_night_boundaries() {
    let mut p = Prefs::default();
    assert_eq!(p.rewind_for(7200), 0);
    assert!(!p.bedtime(2));
    p.rewind = 3;
    p.night = true;
    assert_eq!([29, 30, 300, 3600].map(|s| p.rewind_for(s)), [0, 3, 10, 20]);
    assert!(p.bedtime(22) && p.bedtime(0) && !p.bedtime(6));
}

#[test]
fn restored_player_uses_fresh_progress_to_pick_the_cached_chapter() {
    let (tx, _) = tokio::sync::mpsc::unbounded_channel();
    let mut p = Player::new(tx);
    let mut c = Catalog {
        account: "chapter-fixture".into(),
        ..Default::default()
    };
    c.items.push(crate::server::Item {
        id: "story".into(),
        duration: 100.,
        progress: 0.1,
        ..Default::default()
    });
    p.dir = root().join(&c.account);
    std::fs::create_dir_all(&p.dir).unwrap();
    p.prefs.current = "story".into();
    p.prefs.last_chapters = vec![
        Chapter {
            title: "One".into(),
            start: 0.,
            end: 50.,
        },
        Chapter {
            title: "Two".into(),
            start: 50.,
            end: 100.,
        },
    ];
    p.save();
    p.restore(&c, false);
    assert_eq!(p.chapter().unwrap().title, "One");
    c.items[0].progress = 0.75;
    p.load(&c);
    assert_eq!(p.chapter().unwrap().title, "Two");
    assert!(p.active.is_none());
}
#[test]
fn storage_preserves_pins_manual_titles_and_unrelated_files() {
    use std::fs;
    let (tx, _) = tokio::sync::mpsc::unbounded_channel();
    let mut p = Player::new(tx);
    let mut c = Catalog {
        account: "storage-fixture".into(),
        ..Default::default()
    };
    p.dir = root().join(&c.account);
    let from = p.dir.join("audio");
    let to = p.dir.join("destination");
    fs::create_dir_all(&from).unwrap();
    fs::create_dir_all(&to).unwrap();
    p.prefs.folder = from.clone();
    p.prefs.cleanup = 1;
    p.prefs.pinned.push("pinned".into());
    for id in ["manual", "pinned", "automatic"] {
        c.items.push(crate::server::Item {
            id: id.into(),
            last: 1,
            progress: 1.,
            ..Default::default()
        });
        fs::write(from.join(digest(id)), id).unwrap();
        p.prefs.downloads.insert(
            id.into(),
            (
                vec![Track {
                    content_url: id.into(),
                    ..Default::default()
                }],
                vec![],
            ),
        );
        if id != "manual" {
            p.prefs.automatic.push(id.into());
        }
    }
    fs::write(from.join("other"), "unrelated").unwrap();
    fs::write(to.join(digest("manual")), "collision").unwrap();
    assert!(p.move_audio(to.clone()).is_err());
    assert_eq!(
        fs::read_to_string(to.join(digest("manual"))).unwrap(),
        "collision"
    );
    fs::remove_file(to.join(digest("manual"))).unwrap();
    p.move_audio(to.clone()).unwrap();
    assert_eq!(fs::read_to_string(from.join("other")).unwrap(), "unrelated");
    p.restore(&c, false);
    assert!(to.join(digest("automatic")).is_file());
    p.load(&c);
    assert_eq!(p.prefs.folder, to);
    assert!(to.join(digest("pinned")).is_file() && to.join(digest("manual")).is_file());
    assert!(!to.join(digest("automatic")).exists());
}

#[test]
fn resume_reuses_local_and_remote_sessions_after_long_pauses() {
    for id in ["", "server"] {
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let mut p = Player::new(tx);
        let mut c = Catalog::default();
        c.items.push(crate::server::Item {
            id: "story".into(),
            duration: 100.,
            ..Default::default()
        });
        p.current = Some(0);
        p.prefs.current = "story".into();
        p.source.session = id.into();
        p.source.tracks.push(Track {
            duration: 100.,
            ..Default::default()
        });
        p.offset = 20.;
        p.active = Some(engine::Session::simulated(5.));
        for seconds in [1, 3600] {
            p.toggle_pause(&c);
            assert!(p.active.is_none());
            assert!(matches!(
                rx.try_recv(),
                Ok(Command::Sync(_, _, 25., _, _, false))
            ));
            p.paused = Some(Instant::now() - std::time::Duration::from_secs(seconds));
            p.tick(&mut c).unwrap();
            p.open(&c, 0, None, false).unwrap();
            assert!(p.active.is_some());
            assert!(rx.try_recv().is_err());
        }
        p.toggle_pause(&c);
        rx.try_recv().unwrap();
        p.seek(&mut c, 40.).unwrap();
        assert!(p.held.is_none());
        assert!(matches!(
            rx.try_recv(),
            Ok(Command::Sync(_, _, _, _, _, true))
        ));
    }
}

#[test]
fn automatic_download_choices_preserve_existing_preferences() {
    for (saved, choice) in [(0, 0), (1, 2), (2, 3), (3, 1)] {
        let prefs: Prefs = serde_json::from_value(json!({"auto_download":saved})).unwrap();
        assert_eq!(prefs.auto_download, choice);
        assert_eq!(serde_json::to_value(prefs).unwrap()["auto_download"], saved);
    }
}
