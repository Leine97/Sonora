use super::*;
use crate::{
    controls::ControlsState,
    playback::{Command as Action, DownloadScope, Player, digest, root},
};
use reqwest::Method;
use serde_json::{Value, json};
include!("interaction.rs");
use server::{Catalog, Event, Groups};
use slint::{Image, Rgba8Pixel, SharedPixelBuffer};
use std::collections::{HashMap, HashSet};

#[derive(Clone, Default)]
struct Page {
    name: String,
    query: String,
    subset: Option<Vec<usize>>,
    details: Option<usize>,
    limit: usize,
    series: bool,
    sort: i32,
    filter: i32,
}
struct Browser {
    data: Catalog,
    angled: HashMap<(usize, bool), Image>,
    player: Player,
    worker: Option<std::thread::JoinHandle<()>>,
    controls: Option<ControlsState>,
    panel: String,
    target: usize,
    transfers: Vec<String>,
    preloaded: String,
    prefetch: Option<(usize, usize, usize)>,
    library: String,
    overview: Option<[usize; 4]>,
    classic: bool,
    stats: Value,
    review: Option<Value>,
    notebook: String,
    results: Vec<usize>,
    week: bool,
    notice: Option<Instant>,
    previous: Option<slint::PhysicalSize>,
    removed: Option<(usize, Vec<String>)>,
    undo: Option<(usize, f64, bool)>,
    page: Page,
    back: Vec<Page>,
    groups: Groups,
    events: std::sync::mpsc::Receiver<Event>,
    refreshing: bool,
    queued_action: Option<(String, i32, Option<String>)>,
    covers: tokio::sync::mpsc::UnboundedSender<String>,
    pending: HashSet<usize>,
    images: HashMap<usize, Image>,
    visible: HashSet<usize>,
    began: Instant,
    reported: bool,
}
// Slint's software renderer ignores rotation. Rasterize just the two back
// layers once per visible cover using the same transform as .stack in style.css.
fn angled_cover(source: &Image, right: bool) -> Image {
    let Some(src) = source.to_rgba8() else {
        return Image::default();
    };
    let (w, h) = (src.width() as f32, src.height() as f32);
    let scale = w.min(h) / 144.;
    let (sin, cos) = (if right { 9f32 } else { -9f32 }).to_radians().sin_cos();
    let mut dst = SharedPixelBuffer::<Rgba8Pixel>::new(200, 200);
    for (i, p) in dst.make_mut_slice().iter_mut().enumerate() {
        let x = (i % 200) as f32 - 99.5;
        let y = (i / 200) as f32 - 99.5;
        let u = x * cos + y * sin - if right { 14.4 } else { -14.4 };
        let v = y * cos - x * sin;
        let d = ((u.abs() - 63.).max(0.).powi(2) + (v.abs() - 63.).max(0.).powi(2)).sqrt() - 9.;
        if d <= 0. {
            *p = src.as_slice()[((h * 0.5 + v * scale) as usize).min(src.height() as usize - 1)
                * src.width() as usize
                + ((w * 0.5 + u * scale) as usize).min(src.width() as usize - 1)];
        } else if d < 14. {
            p.a = ((1. - d / 14.).powi(2) * 92.) as u8;
        }
    }
    Image::from_rgba8(dst)
}

fn next_volumes(
    books: &[server::Item],
    ordered: &[usize],
    finished: impl Fn(usize) -> bool,
) -> Vec<usize> {
    let mut groups = BTreeMap::<&str, Vec<(f64, usize)>>::new();
    for &i in ordered {
        for entry in books[i].series.split(", ").filter(|s| !s.is_empty()) {
            let (name, number) = entry.rsplit_once(" #").unwrap_or((entry, ""));
            groups
                .entry(name)
                .or_default()
                .push((number.parse().unwrap_or(f64::MAX), i));
        }
    }
    let mut successors = HashMap::<usize, Vec<usize>>::new();
    for group in groups.values_mut() {
        group.sort_by(|a, b| {
            a.0.total_cmp(&b.0)
                .then_with(|| books[a.1].title.cmp(&books[b.1].title))
        });
        for pair in group.windows(2) {
            let (before, after) = (pair[0].1, pair[1].1);
            if finished(before)
                && !finished(after)
                && books[after].reading["ebookProgress"]
                    .as_f64()
                    .unwrap_or_default()
                    == 0.
            {
                successors.entry(before).or_default().push(after);
            }
        }
    }
    let mut seen = HashSet::new();
    ordered
        .iter()
        .filter_map(|i| successors.get(i))
        .flatten()
        .copied()
        .filter(|i| seen.insert(*i))
        .collect()
}

#[test]
fn series_shelf_follows_volume_order_and_skips_started_books() {
    let mut books: Vec<_> = ["A #3", "A #1", "A #2", "B #2", "B #1"]
        .into_iter()
        .map(|name| server::Item {
            series: name.into(),
            ..Default::default()
        })
        .collect();
    let ids = [4, 1, 2, 0, 3];
    let read = |i| i == 1 || i == 4;
    assert_eq!(next_volumes(&books, &ids, read), vec![3, 2]);
    books[3].reading = json!({"ebookProgress":0.1});
    assert_eq!(next_volumes(&books, &ids, read), vec![2]);
}

fn plain(html: &str) -> String {
    let mut tag = false;
    html.chars()
        .filter_map(|c| match c {
            '<' => {
                tag = true;
                Some(' ')
            }
            '>' => {
                tag = false;
                None
            }
            _ if tag => None,
            _ => Some(c),
        })
        .collect::<String>()
        .replace("&amp;", "&")
        .replace("&nbsp;", " ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}
fn duration(t: f64) -> String {
    if t < 60. {
        return clock(t);
    }
    let m = (t / 60.).floor() as u64;
    if m < 60 {
        format!("{m}m")
    } else {
        format!("{}h {}m", m / 60, m % 60)
    }
}
fn badge(language: &str) -> String {
    match language.to_lowercase().as_str() {
        "de" | "deu" | "ger" | "german" | "deutsch" => "DE".into(),
        "en" | "english" | "eng" => "EN".into(),
        _ => language.chars().take(2).collect::<String>().to_uppercase(),
    }
}
fn home() -> Page {
    Page {
        name: "Home".into(),
        limit: 60,
        ..Default::default()
    }
}
impl Browser {
    fn begin(ui: &Sonora, credentials: Option<(String, String, String, bool)>) -> Self {
        let a = ui.global::<App>();
        a.set_live(true);
        a.set_login(false);
        a.set_panel("".into());
        a.set_current(Book::default());
        a.set_progress(0.);
        a.set_finish("".into());
        a.set_message("".into());
        a.set_playing(false);
        a.set_busy_player(false);
        a.set_account("".into());
        a.set_status("Loading your library…".into());
        a.set_summary("Audiobookshelf".into());
        a.set_hero(Book::default());
        a.set_books(Default::default());
        a.set_rows(Default::default());
        a.set_more(false);

        a.set_query("".into());
        a.set_view("Home".into());
        let (tx, events) = std::sync::mpsc::channel();
        let (covers, rx) = tokio::sync::mpsc::unbounded_channel();
        #[cfg(feature = "ui-test")]
        let test = std::env::var_os("SONORA_UI_TEST").is_some();
        #[cfg(not(feature = "ui-test"))]
        let test = false;
        let (bus, worker) = if test {
            (
                tokio::sync::mpsc::unbounded_channel().0,
                std::thread::spawn(|| {}),
            )
        } else {
            server::start(tx, rx, credentials)
        };
        Self {
            data: Default::default(),
            review: None,
            angled: Default::default(),
            player: Player::new(bus),
            worker: Some(worker),
            controls: None,
            panel: String::new(),
            target: 0,
            notebook: String::new(),
            results: Vec::new(),
            week: true,
            transfers: vec![],
            prefetch: None,
            preloaded: String::new(),
            library: String::new(),
            overview: None,
            classic: false,
            stats: Value::Null,
            notice: None,
            previous: None,
            removed: None,
            undo: None,
            page: home(),
            back: vec![],
            groups: vec![],
            events,
            covers,
            refreshing: false,
            queued_action: None,
            pending: Default::default(),
            images: Default::default(),
            visible: Default::default(),
            began: Instant::now(),
            reported: false,
        }
    }
    fn tick(&mut self, ui: &Sonora) {
        let a = ui.global::<App>();
        let mut changed = false;
        if self.notice.is_some_and(|t| Instant::now() >= t) {
            self.notice = None;
            self.removed = None;
            self.undo = None;
            a.set_undo(false);
            a.set_message("".into())
        }
        let before = (
            self.player.position as u64,
            self.player.active.is_some(),
            self.player.current,
        );
        if let Err(e) = self.player.tick(&mut self.data) {
            self.tell(&a, &e)
        }
        if before
            != (
                self.player.position as u64,
                self.player.active.is_some(),
                self.player.current,
            )
        {
            changed = true
        }
        while let Some(button) = self
            .controls
            .as_ref()
            .and_then(|c| c.events.try_recv().ok())
        {
            let (what, id) = match button {
                501 => ("Skip", -self.player.prefs.back),
                502 => ("Play", -1),
                503 => ("Skip", self.player.prefs.forward),
                504 if self.player.active.is_none() => ("Play", -1),
                505 if self.player.active.is_some() => ("Play", -1),
                506 => ("Previous", -1),
                507 => ("Next", -1),
                _ => continue,
            };
            self.act(ui, what, id)
        }
        while let Ok(event) = self.events.try_recv() {
            match event {
                Event::Failed(s) => a.set_status(s.into()),
                Event::Login(s) => {
                    self.refreshing = false;
                    self.queued_action = None;
                    self.player.release_paused(&self.data);
                    self.data = Default::default();
                    self.player.current = None;
                    a.set_current(Book::default());
                    a.set_login(true);
                    a.set_status(s.into());
                }
                Event::Update(v) => {
                    if a.get_update_progress() < 0 {
                        a.set_update_version(v.into());
                        a.set_update_error("".into());
                    }
                }
                Event::UpdateProgress(n) => a.set_update_progress(n as i32),
                Event::UpdateFailed(error) => {
                    a.set_update_progress(-1);
                    a.set_update_error(
                        match error.as_str() {
                            "Verification failed" => {
                                "Update verification failed. Nothing was installed."
                            }
                            "Cannot replace" | "Update storage unavailable" => {
                                "Check free space and folder permissions, then try again."
                            }
                            _ => "Download failed. Please try again.",
                        }
                        .into(),
                    );
                }
                Event::Exit => {
                    let _ = slint::quit_event_loop();
                }
                Event::Offline => self.player.offline = true,
                Event::Notice(s) => {
                    self.tell(&a, &s);
                    changed = true
                }
                Event::Chapters(id, chapters) => {
                    if self.player.prefs.current == id {
                        if chapters.is_empty() && self.panel == "Chapters" {
                            self.tell(&a, "No chapters available")
                        }
                        if !chapters.is_empty() && self.player.source.tracks.is_empty() {
                            self.player.prefs.last_chapters = chapters.clone();
                            self.player.source.chapters = chapters;
                            self.player.save();
                        }
                        changed = true
                    }
                }
                Event::AdminOverview(users, online, sessions, backups) => {
                    self.overview = Some([users, online, sessions, backups]);
                    changed = true;
                }
                Event::Review(v) => {
                    self.review = Some(v);
                    changed = true;
                }
                Event::Stats(stats) => {
                    self.stats = stats;
                    changed = true
                }
                Event::Playlist(lib, id) => {
                    self.data.playlists.insert(lib, id);
                }
                Event::Updated(i, t, hide) => {
                    let b = &mut self.data.items[i];
                    b.progress = (t / b.duration) as f32;
                    b.hidden = hide;
                    if self.undo.is_some() {
                        a.set_undo(true);
                        a.set_message("Progress updated".into());
                        self.notice = Some(Instant::now() + Duration::from_secs(8));
                    }
                    if self.player.current == Some(i) {
                        self.player.position = t
                    }
                    changed = true;
                }
                Event::Transfers(ids) => {
                    if ids.is_empty() {
                        a.set_paused(false)
                    }
                    self.transfers = ids;
                    changed = true;
                }
                Event::Downloaded(id, tracks, chapters) => {
                    self.player.prefs.downloads.insert(id, (tracks, chapters));
                    self.player.save();
                    changed = true
                }
                Event::Opened(i, g, r) => {
                    if g != self.player.generation || self.player.current != Some(i) {
                        if let Ok(source) = r {
                            let _ = self.player.bus.send(Action::Write(
                                Method::POST,
                                format!("/api/session/{}/close", source.session),
                                Value::Null,
                            ));
                        }
                        continue;
                    }
                    self.player.loading = false;
                    match r {
                        Ok(source) => {
                            self.player.position = source.position;
                            self.player.prefs.last_chapters = source.chapters.clone();
                            self.player.save();
                            self.player.source = source;
                            if let Err(e) = self.player.decode() {
                                self.player.pause(&self.data);
                                self.tell(&a, &e)
                            }
                            if self.player.active.is_some() {
                                self.prefetch = None;
                            }
                        }
                        Err(e) => self.tell(&a, &e),
                    }
                    changed = true
                }
                Event::Cached(c) => {
                    self.refreshing = true;
                    self.player.release_paused(&self.data);
                    self.player.restore(&c, false);
                    a.set_status("".into());
                    a.set_initial(
                        c.username
                            .chars()
                            .next()
                            .unwrap_or('?')
                            .to_uppercase()
                            .to_string()
                            .into(),
                    );
                    a.set_account(c.username.as_str().into());
                    self.data = c;
                    changed = true;
                    eprintln!(
                        "Cached library available after {} ms",
                        self.began.elapsed().as_millis()
                    );
                }
                Event::Ready(c) => {
                    if self.refreshing {
                        let fresh: HashMap<_, _> = c
                            .items
                            .iter()
                            .enumerate()
                            .map(|(i, b)| (b.id.as_str(), i))
                            .collect();
                        let remap =
                            |i: usize| fresh.get(self.data.items.get(i)?.id.as_str()).copied();
                        self.images = std::mem::take(&mut self.images)
                            .into_iter()
                            .filter_map(|(i, v)| Some((remap(i)?, v)))
                            .collect();
                        self.pending = std::mem::take(&mut self.pending)
                            .into_iter()
                            .filter_map(remap)
                            .collect();
                        for page in self.back.iter_mut().chain(std::iter::once(&mut self.page)) {
                            if let Some(ids) = page.subset.as_mut() {
                                *ids = ids.iter().copied().filter_map(remap).collect();
                            }
                            if let Some(i) = page.details {
                                if let Some(j) = remap(i) {
                                    page.details = Some(j)
                                } else {
                                    *page = home()
                                }
                            }
                        }
                        self.angled.clear();
                        self.refreshing = false;
                    }
                    a.set_status("".into());
                    a.set_summary(
                        format!("{} books  ·  {} libraries", c.items.len(), c.libraries).into(),
                    );
                    self.player.release_paused(&self.data);
                    self.player.load(&c);
                    if self.player.current.is_some()
                        && self.player.source.chapters.is_empty()
                        && !self.player.offline
                    {
                        let _ = self.send(Action::Chapters(self.player.prefs.current.clone()));
                    }
                    if self.player.prefs.updates && !self.player.offline {
                        let _ = self.send(Action::Check(false));
                    }
                    a.set_initial(
                        c.username
                            .chars()
                            .next()
                            .unwrap_or('?')
                            .to_uppercase()
                            .to_string()
                            .into(),
                    );
                    a.set_account(
                        format!(
                            "{}{}",
                            c.username,
                            if self.player.offline {
                                " · Offline"
                            } else {
                                ""
                            }
                        )
                        .into(),
                    );
                    self.data = c;
                    changed = true;
                }
                Event::Cover(key, pixels) => {
                    let Some(i) = self.data.items.iter().position(|b| b.id == key) else {
                        continue;
                    };
                    self.pending.remove(&i);
                    if self.visible.contains(&i) {
                        let image = pixels
                            .map(|p| {
                                Image::from_rgba8(
                                    SharedPixelBuffer::<Rgba8Pixel>::clone_from_slice(
                                        p.as_raw(),
                                        p.width(),
                                        p.height(),
                                    ),
                                )
                            })
                            .unwrap_or_default();
                        self.angled.remove(&(i, true));
                        self.angled.remove(&(i, false));
                        self.images.insert(i, image);
                        changed = true;
                    }
                }
            }
        }
        if self.player.active.is_some()
            && self.player.prefs.preload
            && self.data.download
            && !self.player.offline
            && !self.player.prefs.travel
        {
            let next = self.player.prefs.queue.first().cloned().unwrap_or_default();
            if next != self.preloaded {
                if let Some(i) = self.data.items.iter().position(|b| b.id == next) {
                    self.auto_save(i, DownloadScope::FiveAhead);
                }
                self.preloaded = next;
            }
        }
        let policy = self.player.prefs.auto_download;
        if let Some(i) = self.player.current
            && self.player.active.is_some()
            && policy > 0
            && self.data.download
            && !self.player.offline
            && !self.player.prefs.travel
        {
            let at = self.player.position;
            let source = &self.player.source;
            let part = if policy == 3 {
                0
            } else if policy == 1 || source.chapters.is_empty() {
                source.tracks.partition_point(|t| t.start_offset <= at)
            } else {
                source.chapters.partition_point(|ch| ch.start <= at)
            };
            if self.prefetch != Some((i, part, policy)) {
                self.prefetch = Some((i, part, policy));
                self.auto_save(
                    i,
                    match policy {
                        1 => DownloadScope::NextFile,
                        3 => DownloadScope::Full,
                        _ => DownloadScope::FiveAhead,
                    },
                );
            }
        } else if policy == 0 {
            self.prefetch = None;
        }
        if self.player.active.is_some() && !changed {
            self.transport(ui);
        }
        if changed {
            self.render(ui);
            if !self.refreshing
                && let Some((name, n, key)) = self.queued_action.take()
            {
                if let Some(key) = key {
                    if let Some(idx) = self.data.items.iter().position(|b| b.id == key) {
                        self.act(ui, &name, idx as i32);
                    }
                } else {
                    self.act(ui, &name, n)
                }
            }
            if !self.reported && self.pending.is_empty() {
                eprintln!(
                    "Home ready, {} covers decoded after {} ms",
                    self.images.values().filter(|v| v.size().width > 0).count(),
                    self.began.elapsed().as_millis()
                );
                self.reported = true;
                if let Some(path) = std::env::var_os("SONORA_WINDOW_SNAPSHOT") {
                    let weak = ui.as_weak();
                    Timer::single_shot(Duration::from_millis(250), move || {
                        if let Some(ui) = weak.upgrade() {
                            match ui.window().take_snapshot() {
                                Ok(p) => {
                                    if let Err(err) = image::save_buffer(
                                        path,
                                        p.as_bytes(),
                                        p.width(),
                                        p.height(),
                                        image::ColorType::Rgba8,
                                    ) {
                                        eprintln!("Snapshot failed {err}")
                                    }
                                }
                                Err(e) => eprintln!("Snapshot failed {e}"),
                            }
                        }
                    });
                }
            }
        }
    }
    fn book(&self, i: usize) -> Book {
        let b = &self.data.items[i];
        let p = if self.player.prefs.ebooks && !b.format.is_empty() {
            b.reading["ebookProgress"].as_f64().unwrap_or_default() as f32
        } else {
            b.progress
        };
        let mut info = vec![b.author.clone()];
        if !b.year.is_empty() {
            info.push(b.year.clone())
        }
        if !b.narrator.is_empty() {
            info.push(format!(
                "{} {}",
                if self.player.prefs.german {
                    "Gelesen von"
                } else {
                    "Read by"
                },
                b.narrator
            ))
        }
        Book {
            ebook: b.ebook || (self.player.prefs.ebooks && !b.format.is_empty()),
            pinned: self.player.prefs.pinned.contains(&b.id),
            busy: self.transfers.contains(&b.id),
            year: duration(b.duration).into(),
            favorite: if self.player.prefs.ebooks {
                self.player.prefs.hearts.contains(&b.id)
            } else {
                self.fav(i)
            },
            id: i as i32,
            title: b.title.as_str().into(),
            cover_title: b.title.as_str().into(),
            cover_author: b.author.to_uppercase().into(),
            theme: (b.title.encode_utf16().map(|u| u as usize).sum::<usize>() % 9) as i32,
            author: b.author.as_str().into(),
            language: badge(&b.language).into(),
            layers: Default::default(),
            art: self.images.get(&i).cloned().unwrap_or_default(),
            byline: if b.narrator.is_empty() {
                info.join(" · ")
            } else {
                let reader = info.pop().unwrap();
                format!("{} / {}", info.join(" · "), reader)
            }
            .into(),
            progress: p,
            chapter: if b.ebook {
                "Ebook".into()
            } else if p > 0. {
                format!(
                    "{:.0}% {}",
                    p * 100.,
                    if self.player.prefs.german {
                        "gehört"
                    } else {
                        "listened"
                    }
                )
                .into()
            } else {
                "Audiobook".into()
            },
            remaining: if self.page.name == "Downloads" {
                let de = self.player.prefs.german;
                if let Some(pos) = self.transfers.iter().position(|id| id == &b.id) {
                    if pos == 0 {
                        if de {
                            "Wird geladen…"
                        } else {
                            "Downloading…"
                        }
                    } else if de {
                        "Warteschlange"
                    } else {
                        "Queued"
                    }
                    .into()
                } else if let Some((tracks, _)) = self.player.prefs.downloads.get(&b.id) {
                    let count = tracks
                        .iter()
                        .filter(|t| {
                            self.player
                                .prefs
                                .folder
                                .join(digest(&t.content_url))
                                .is_file()
                        })
                        .count();
                    if count == tracks.len() {
                        if de { "Heruntergeladen" } else { "Downloaded" }.into()
                    } else {
                        format!(
                            "{count}/{} {}",
                            tracks.len(),
                            if de { "Teile" } else { "tracks" }
                        )
                        .into()
                    }
                } else {
                    Default::default()
                }
            } else if p >= 1. {
                if self.player.prefs.german {
                    "Beendet".into()
                } else {
                    "Finished".into()
                }
            } else if b.ebook {
                "Ebook".into()
            } else if p > 0. {
                format!(
                    "{} {}",
                    duration(b.duration * (1. - p as f64) / self.player.prefs.speed),
                    if self.player.prefs.german {
                        "übrig"
                    } else {
                        "left"
                    }
                )
                .into()
            } else {
                duration(b.duration).into()
            },
            ..Default::default()
        }
    }
    fn model(&self, ids: &[usize]) -> ModelRc<Book> {
        model(
            ids.iter()
                .map(|&i| {
                    let mut book = self.book(i);
                    if self.page.series
                        && let Some(n) = self.data.items[i]
                            .series
                            .split(", ")
                            .filter_map(|s| s.rsplit_once(" #"))
                            .find(|(name, _)| *name == self.page.name)
                            .map(|(_, n)| n)
                    {
                        book.author = format!(
                            "{} {n} · {}",
                            if self.player.prefs.german {
                                "Band"
                            } else {
                                "Vol."
                            },
                            book.author
                        )
                        .into();
                    }
                    book
                })
                .collect(),
        )
    }
    fn render(&mut self, ui: &Sonora) {
        let a = ui.global::<App>();
        let books = &self.data.items;
        if self.data.account.is_empty() && books.is_empty() {
            return;
        }
        let page = &self.page;
        let reading = self.player.prefs.ebooks;
        a.set_reading(reading);
        a.set_available(
            books
                .iter()
                .any(|b| !b.ebook && !b.hidden && b.progress < 1.),
        );
        if self.panel == "Book details" {
            let i = self.target;
            let b = &books[i];
            a.set_selected(self.book(i));
            a.set_description(plain(&b.description).into());
            a.set_edition(
                [b.format.to_uppercase(), b.year.clone(), b.series.clone()]
                    .into_iter()
                    .filter(|v| !v.is_empty())
                    .collect::<Vec<_>>()
                    .join(" · ")
                    .into(),
            );
            a.set_saved_book(
                self.player
                    .dir
                    .join("books")
                    .join(format!("{}.{}", b.id, b.format))
                    .is_file(),
            );
            a.set_read_book(self.player.prefs.read.contains(&b.id));
            a.set_shelves(model(
                self.player
                    .prefs
                    .shelves
                    .iter()
                    .map(|(name, ids)| row(name, "", 0, yes(ids.contains(&b.id))))
                    .collect(),
            ));
        }
        a.set_print_series(page.series && page.query.is_empty() && reading);
        a.set_section(
            if page.subset.is_some() {
                self.back
                    .last()
                    .map(|p| p.name.as_str())
                    .unwrap_or_default()
            } else {
                page.name.as_str()
            }
            .into(),
        );
        a.set_series(page.series && page.query.is_empty() && !reading);
        a.set_console(self.classic);
        a.set_admin_counts(model(
            self.overview
                .unwrap_or_default()
                .into_iter()
                .map(|n| n.to_string().into())
                .collect(),
        ));
        a.set_libraries(model(
            self.data
                .names
                .iter()
                .map(|(name, _)| name.as_str().into())
                .collect(),
        ));
        a.set_role(
            if self.data.role == "root" {
                "Root"
            } else {
                "Administrator"
            }
            .into(),
        );
        a.set_has_podcasts(books.iter().any(|b| b.id.contains('/')));
        a.set_transfers(self.transfers.len() as i32);
        if page.name == "Downloads" && !reading {
            let trip = crate::playback::travel(
                &self.data,
                self.player.current,
                self.player.position,
                &self.player.prefs,
                a.get_hours() as u32,
            );
            a.set_trip(model(
                trip.iter()
                    .map(|&(i, start, end)| {
                        row(
                            &books[i].title,
                            "",
                            i as i32,
                            &duration((end - start) / self.player.prefs.speed),
                        )
                    })
                    .collect(),
            ));
            a.set_trip_short(
                trip.iter().map(|(_, start, end)| end - start).sum::<f64>() + 0.001
                    < self.player.prefs.speed * 3600. * a.get_hours() as f64,
            );
        }
        a.set_can_download(self.data.download);
        if matches!(page.name.as_str(), "Settings" | "Downloads") {
            let bytes: u64 = std::fs::read_dir(&self.player.prefs.folder)
                .into_iter()
                .flatten()
                .flatten()
                .filter_map(|f| f.metadata().ok())
                .map(|m| m.len())
                .sum();
            a.set_storage(
                if bytes >= 1073741824 {
                    format!("{:.2} GB", bytes as f64 / 1073741824.)
                } else {
                    format!("{:.1} MB", bytes as f64 / 1048576.)
                }
                .into(),
            );
        }
        a.set_list_mode(self.player.prefs.list);
        a.set_sort(page.sort);
        a.set_filter(page.filter);
        a.set_grouped(
            page.query.is_empty()
                && page.subset.is_none()
                && matches!(
                    page.name.as_str(),
                    "Series" | "Genres" | "Playlists" | "Collections" | "Authors" | "Narrators"
                ),
        );
        a.set_alphabetical(Default::default());
        let accepts = |b: &server::Item| {
            if reading {
                !b.format.is_empty()
            } else {
                !b.ebook
            }
        };
        let fraction = |b: &server::Item| {
            if reading {
                b.reading["ebookProgress"].as_f64().unwrap_or_default() as f32
            } else {
                b.progress
            }
        };
        a.set_view(page.name.as_str().into());
        let included = |i: usize| self.library.is_empty() || books[i].library == self.library;
        let mut ids: Vec<usize> = (0..books.len())
            .filter(|&i| included(i) && accepts(&books[i]))
            .collect();
        let mut rows = vec![];
        let mut hero = None;
        let mut recent = vec![];
        let mut latest = vec![];
        let mut next = vec![];
        let mut finished = vec![];
        let mut alphabetical = Vec::new();
        self.groups.clear();
        if !page.query.is_empty() {
            let q = page.query.to_lowercase();
            ids = (0..books.len())
                .filter(|&i| {
                    let b = &books[i];
                    included(i)
                        && accepts(b)
                        && [
                            &b.title,
                            &b.author,
                            &b.series,
                            &b.narrator,
                            &b.genres.join(" "),
                        ]
                        .iter()
                        .any(|s| s.to_lowercase().contains(&q))
                })
                .collect();
        } else if let Some(i) = page.details {
            ids.clear();
            hero = Some(i);
            let b = &books[i];
            a.set_description(plain(&b.description).into());
            for (k, v) in [
                ("Author", &b.author),
                ("Series", &b.series),
                ("Narrator", &b.narrator),
                ("Language", &b.language),
                ("Genres", &b.genres.join(", ")),
            ] {
                if !v.is_empty() {
                    rows.push(row(k, v, rows.len() as i32, ""))
                }
            }
        } else if let Some(subset) = &page.subset {
            ids = subset.clone();
            if a.get_series() {
                let left: Vec<_> = ids
                    .iter()
                    .copied()
                    .filter(|&i| books[i].progress < 1.)
                    .collect();
                let next = left
                    .iter()
                    .find(|&&i| books[i].progress > 0.)
                    .or_else(|| left.first())
                    .copied();
                let seconds: f64 = left
                    .iter()
                    .map(|&i| books[i].duration * (1. - books[i].progress as f64))
                    .sum();
                a.set_series_done(format!("{} / {}", ids.len() - left.len(), ids.len()).into());
                a.set_series_time(duration(seconds / self.player.prefs.speed).into());
                a.set_series_parts(model(ids.iter().map(|&i| books[i].progress).collect()));
                a.set_series_next(next.map_or(-1, |i| i as i32));
                a.set_up_next(
                    next.map(|i| {
                        let book = &books[i];
                        let seconds =
                            book.duration * (1. - book.progress as f64) / self.player.prefs.speed;
                        let end = chrono::Local::now() + chrono::Duration::seconds(seconds as i64);
                        format!(
                            "{} · {} {}",
                            book.title,
                            if self.player.prefs.german {
                                "Endet"
                            } else {
                                "Ends"
                            },
                            end.format("%H:%M")
                        )
                        .into()
                    })
                    .unwrap_or_default(),
                );
                let mut prev = 0u32;
                let mut gaps = Vec::new();
                for &i in &ids {
                    if let Some(n) = books[i]
                        .series
                        .rsplit_once(" #")
                        .and_then(|(_, v)| v.parse::<u32>().ok())
                    {
                        if n > prev.saturating_add(1) {
                            gaps.push(if n - prev == 2 {
                                (n - 1).to_string()
                            } else {
                                format!("{}–{}", prev + 1, n - 1)
                            })
                        }
                        prev = n;
                    }
                }
                a.set_missing(gaps.join(", ").into());
            }
        } else {
            match page.name.as_str() {
                "Home"
                | "Next in your series"
                | "Favorites"
                | "Finished"
                | "In progress"
                | "Recently added"
                    if reading =>
                {
                    let done = |i: usize| {
                        self.player.prefs.read.contains(&books[i].id)
                            || fraction(&books[i]) >= 0.999
                    };
                    let favorite = |i: usize| self.player.prefs.hearts.contains(&books[i].id);
                    let active = |i: usize| !done(i) && fraction(&books[i]) > 0.;
                    if page.name == "Home" {
                        alphabetical = ids
                            .iter()
                            .copied()
                            .filter(|&i| favorite(i))
                            .take(20)
                            .collect();
                        ids.sort_by_key(|&i| std::cmp::Reverse(books[i].added));
                        latest = ids.iter().copied().take(20).collect();
                    }
                    ids.sort_by_key(|&i| std::cmp::Reverse(books[i].last));
                    match page.name.as_str() {
                        "Home" => {
                            next = next_volumes(books, &ids, done);
                            next.truncate(20);
                            finished = ids.iter().copied().filter(|&i| done(i)).take(20).collect();
                            let mut started = ids.iter().copied().filter(|&i| active(i));
                            hero = started.next();
                            recent = started.take(20).collect();
                            ids.clear();
                        }
                        "Next in your series" => ids = next_volumes(books, &ids, done),
                        "Finished" => ids.retain(|&i| done(i)),
                        "Favorites" => ids.retain(|&i| favorite(i)),
                        "In progress" => {
                            ids.retain(|&i| active(i));
                            ids = ids.into_iter().skip(1).collect();
                        }
                        _ => ids.sort_by_key(|&i| std::cmp::Reverse(books[i].added)),
                    }
                }
                "History" if reading => {
                    ids.retain(|&i| {
                        fraction(&books[i]) > 0. || books[i].reading["ebookLocation"].is_string()
                    });
                    ids.sort_by_key(|&i| std::cmp::Reverse(books[i].last));
                }
                "Home" | "In progress" | "History" | "Recently added" => {
                    ids.sort_by_key(|&i| std::cmp::Reverse(books[i].added));
                    if page.name == "Home" {
                        hero = ids
                            .iter()
                            .copied()
                            .find(|&i| !books[i].hidden && fraction(&books[i]) < 1.);
                        alphabetical = ids.clone();
                        alphabetical.sort_by_cached_key(|&i| books[i].title.to_lowercase());
                        alphabetical.truncate(6);
                    }
                    latest = ids.iter().take(6).copied().collect();
                    if page.name != "Recently added" {
                        ids.retain(|&i| {
                            let b = &books[i];
                            if page.name == "History" {
                                b.last > 0
                            } else {
                                fraction(b) > 0. && fraction(b) < 1. && !b.hidden
                            }
                        });
                        ids.sort_by_key(|&i| std::cmp::Reverse(books[i].last));
                    }
                    if page.name == "Home" {
                        recent = ids.iter().copied().take(6).collect();
                        hero = recent.first().copied().or(hero);
                        ids.clear()
                    } else {
                        latest.clear()
                    }
                }
                "Podcasts" => ids.retain(|&i| books[i].id.contains('/')),
                "Comics" => ids.retain(|&i| {
                    matches!(
                        books[i].format.to_lowercase().as_str(),
                        "cbz" | "cbr" | "cb7" | "cbt" | "zip"
                    )
                }),
                "All audiobooks" | "All books" | "From your library" => {
                    ids.sort_by_cached_key(|&i| books[i].title.to_lowercase())
                }
                "Books" => {
                    ids = (0..books.len())
                        .filter(|&i| included(i) && !books[i].format.is_empty())
                        .collect()
                }
                "Series" | "Authors" | "Genres" | "Narrators" => {
                    let mut groups = BTreeMap::<String, Vec<usize>>::new();
                    for i in ids.drain(..) {
                        let b = &books[i];
                        let names = match page.name.as_str() {
                            "Series" => b
                                .series
                                .split(", ")
                                .map(|s| s.rsplit_once(" #").map_or(s, |x| x.0).to_owned())
                                .collect(),
                            "Genres" => b.genres.clone(),
                            "Authors" if reading => vec![b.author.clone()],
                            "Authors" => b.author.split(", ").map(str::to_owned).collect(),
                            _ => b.narrator.split(", ").map(str::to_owned).collect(),
                        };
                        for n in names {
                            if !n.is_empty() {
                                groups.entry(n).or_default().push(i)
                            }
                        }
                    }
                    if page.name == "Series" {
                        for (name, list) in groups.iter_mut() {
                            list.sort_by(|&a, &b| {
                                let number = |i: usize| {
                                    books[i]
                                        .series
                                        .split(", ")
                                        .filter_map(|s| s.rsplit_once(" #"))
                                        .find(|(s, _)| *s == name.as_str())
                                        .and_then(|(_, n)| n.parse::<f64>().ok())
                                        .unwrap_or(if reading { f64::MAX } else { 0. })
                                };
                                number(a)
                                    .total_cmp(&number(b))
                                    .then_with(|| books[a].title.cmp(&books[b].title))
                            })
                        }
                    }
                    self.groups = groups.into_iter().collect();
                    self.groups
                        .sort_by_cached_key(|(name, _)| name.to_lowercase());
                }
                "Collections" if reading => {
                    self.groups = self
                        .player
                        .prefs
                        .shelves
                        .iter()
                        .map(|(name, keys)| {
                            (
                                name.clone(),
                                ids.iter()
                                    .copied()
                                    .filter(|&i| keys.contains(&books[i].id))
                                    .collect::<Vec<_>>(),
                            )
                        })
                        .filter(|(_, items)| !items.is_empty())
                        .collect();
                    ids.clear();
                }
                "Playlists" | "Collections" => {
                    ids.clear();
                    self.groups = self.data.lists.get(&page.name).cloned().unwrap_or_default();
                    for (_, list) in &mut self.groups {
                        list.retain(|&i| included(i) && accepts(&books[i]))
                    }
                    self.groups.retain(|(_, list)| !list.is_empty())
                }
                "Favorites" => {
                    ids = self
                        .data
                        .lists
                        .get("Playlists")
                        .into_iter()
                        .flatten()
                        .filter(|(s, _)| s == "Fav")
                        .flat_map(|(_, items)| items.iter().copied())
                        .collect();
                }
                "Bookmarks" => {
                    ids.clear();
                    for (n, (i, title, t)) in self.data.bookmarks.iter().enumerate() {
                        let query = a.get_mark_search().to_lowercase();
                        if !title.to_lowercase().contains(&query)
                            && !books[*i].title.to_lowercase().contains(&query)
                        {
                            continue;
                        }
                        rows.push(Row {
                            tools: "mark".into(),
                            ..row(title, &books[*i].title, n as i32, &timestamp(*t))
                        });
                    }
                }
                "Notebook" => {
                    let mut sections = Vec::new();
                    for i in ids.drain(..) {
                        let b = &books[i];
                        let file = self
                            .player
                            .dir
                            .join("books")
                            .join(format!("{}.marks.json", b.id));
                        let Some(notes) = std::fs::read(file)
                            .ok()
                            .and_then(|bytes| serde_json::from_slice::<Vec<Value>>(&bytes).ok())
                        else {
                            continue;
                        };
                        if notes.is_empty() {
                            continue;
                        }
                        sections.push(format!("## {}", b.title));
                        for note in notes {
                            let label = note["label"].as_str().unwrap_or_default();
                            let comment = note["note"].as_str().unwrap_or_default();
                            let mut entry = format!("> {}", label.replace('\n', "\n> "));
                            if !comment.is_empty() {
                                entry.push_str("\n\n");
                                entry.push_str(comment)
                            }
                            sections.push(entry);
                            rows.push(row(
                                label,
                                &format!("{} · {}", b.title, comment),
                                i as i32,
                                "›",
                            ));
                        }
                    }
                    self.notebook = sections.join("\n\n");
                }
                "Settings" => {
                    ids.clear();
                    rows = self.settings();
                }
                "Downloads" if reading => ids.retain(|&i| {
                    self.player
                        .dir
                        .join("books")
                        .join(format!("{}.{}", books[i].id, books[i].format))
                        .is_file()
                }),
                "Downloads" => {
                    ids.retain(|&i| {
                        (reading
                            && self
                                .player
                                .dir
                                .join("books")
                                .join(format!("{}.{}", books[i].id, books[i].format))
                                .is_file())
                            || self.player.prefs.downloads.contains_key(&books[i].id)
                            || self.transfers.contains(&books[i].id)
                    });
                }
                "Statistics" => {
                    let today = chrono::Local::now().date_naive();
                    let count = if self.week { 7 } else { 30 };
                    let days: Vec<_> = (0..count)
                        .rev()
                        .map(|n| {
                            self.stats["days"][(today - chrono::Duration::days(n)).to_string()]
                                .as_f64()
                                .unwrap_or_default()
                        })
                        .collect();
                    let peak = days.iter().copied().fold(60., f64::max);
                    a.set_period(duration(days.iter().sum()).into());
                    a.set_week_days(model(
                        (0..count)
                            .rev()
                            .map(|n| {
                                (today - chrono::Duration::days(n))
                                    .format(if count == 7 { "%a" } else { "%d" })
                                    .to_string()
                                    .into()
                            })
                            .collect(),
                    ));
                    a.set_activity(model(days.iter().map(|t| (t / peak) as f32).collect()));
                    a.set_day_labels(model(
                        days.iter()
                            .enumerate()
                            .map(|(i, &t)| {
                                let date = today - chrono::Duration::days(count - 1 - i as i64);
                                format!("{} · {}", date.format("%d.%m."), timestamp(t)).into()
                            })
                            .collect(),
                    ));
                    let streak = (0..)
                        .take_while(|&n| {
                            self.stats["days"][(today - chrono::Duration::days(n)).to_string()]
                                .as_f64()
                                .unwrap_or_default()
                                > 0.
                        })
                        .count();
                    rows.push(row(
                        "Active days",
                        "",
                        -1,
                        &format!("{}/{}", days.iter().filter(|&&t| t > 0.).count(), count),
                    ));
                    rows.push(row(
                        "Daily average",
                        "",
                        -1,
                        &duration(days.iter().sum::<f64>() / count as f64),
                    ));
                    rows.push(row(
                        "Best day",
                        "",
                        -1,
                        &duration(days.iter().copied().fold(0., f64::max)),
                    ));
                    let unit = match (self.player.prefs.german, streak == 1) {
                        (true, true) => "Tag",
                        (true, false) => "Tage",
                        (false, true) => "day",
                        _ => "days",
                    };
                    rows.push(row("Current streak", "", -1, &format!("{streak} {unit}")));
                    a.set_metrics(model(std::mem::take(&mut rows)));
                    let mut top: Vec<_> = books
                        .iter()
                        .enumerate()
                        .filter_map(|(i, b)| {
                            let time = self.stats["items"][&b.id]["timeListening"].as_f64()?;
                            (time > 0.).then_some((i, b, time))
                        })
                        .collect();
                    top.sort_by(|a, b| b.2.total_cmp(&a.2));
                    for (i, b, time) in top.into_iter().take(5) {
                        rows.push(row(&b.title, "Most listened", i as i32, &duration(time)));
                    }
                    let sessions=self.stats["recentSessions"].as_array().into_iter().flatten().take(10).map(|s|{
                        let title=s["displayTitle"].as_str().or_else(||s["mediaMetadata"]["title"].as_str()).or_else(||self.stats["items"][s["libraryItemId"].as_str().unwrap_or_default()]["mediaMetadata"]["title"].as_str()).unwrap_or("Audiobook");
                        let date=s["updatedAt"].as_i64().and_then(chrono::DateTime::from_timestamp_millis).map(|v|v.with_timezone(&chrono::Local).format(if self.player.prefs.german{"%d.%m.%y %H:%M"}else{"%m/%d/%y %H:%M"}).to_string()).unwrap_or_default();
                        row(title,&date,-1,&timestamp(s["timeListening"].as_f64().unwrap_or_default()))
                    }).collect();
                    a.set_sessions(model(sessions));
                    let start = today - chrono::Duration::days(364);
                    a.set_start_day(chrono::Datelike::weekday(&start).num_days_from_monday() as i32);
                    let mut active = 0;
                    let calendar = (0..365)
                        .map(|offset| {
                            let date = start + chrono::Duration::days(offset);
                            let seconds = self.stats["days"][date.to_string()]
                                .as_f64()
                                .unwrap_or_default();
                            if seconds > 0. {
                                active += 1;
                            }
                            row(
                                &format!(
                                    "{} · {}",
                                    date.format(if self.player.prefs.german {
                                        "%d.%m.%Y"
                                    } else {
                                        "%B %e, %Y"
                                    }),
                                    duration(seconds)
                                ),
                                "",
                                seconds.round() as i32,
                                "",
                            )
                        })
                        .collect();
                    a.set_calendar(model(calendar));
                    a.set_active_days(active);
                    ids.clear()
                }
                _ => ids.clear(),
            }
        }
        let mut group_cards = vec![];
        let mut previews = Vec::new();
        if a.get_grouped() {
            for (i, (_, list)) in self.groups.iter().enumerate().take(page.limit) {
                if let Some(&j) = list.first() {
                    previews.push((i, j));
                }
            }
        }
        ids.retain(|&i| {
            accepts(&books[i])
                && match page.filter {
                    1 => fraction(&books[i]) == 0.,
                    2 => fraction(&books[i]) > 0. && fraction(&books[i]) < 1.,
                    3 => fraction(&books[i]) >= 1.,
                    _ => true,
                }
        });
        match page.sort {
            1 => ids.sort_by_cached_key(|&i| books[i].title.to_lowercase()),
            2 => ids.sort_by_cached_key(|&i| books[i].author.to_lowercase()),
            3 => ids.sort_by_key(|&i| std::cmp::Reverse(books[i].added)),
            4 => ids.sort_by(|&i, &j| books[j].duration.total_cmp(&books[i].duration)),
            5 => ids.sort_by_key(|&i| std::cmp::Reverse(books[i].last)),
            _ => {}
        }
        self.results = ids.clone();
        let total = if a.get_grouped() {
            self.groups.len()
        } else if page.name == "Bookmarks" && page.query.is_empty() {
            rows.len()
        } else {
            ids.len()
        };
        a.set_count(total as i32);
        a.set_more(total > page.limit && (a.get_grouped() || !ids.is_empty()));

        ids.truncate(page.limit);
        self.visible.clear();
        for i in hero
            .into_iter()
            .chain(self.player.current)
            .chain(alphabetical.iter().chain(&next).chain(&finished).copied())
            .chain(
                previews
                    .iter()
                    .flat_map(|&(g, _)| self.groups[g].1.iter().take(3).copied()),
            )
            .chain(recent.iter().chain(&latest).chain(&ids).copied())
        {
            if books[i].cover
                && self.visible.insert(i)
                && !self.images.contains_key(&i)
                && self.pending.insert(i)
            {
                let _ = self.covers.send(books[i].id.clone());
            }
        }
        self.images.retain(|i, _| self.visible.contains(i));
        self.angled
            .retain(|(i, _), _| self.visible.contains(i) && a.get_grouped() && !reading);
        a.set_hero(hero.map(|i| self.book(i)).unwrap_or_default());
        a.set_next_volumes(self.model(&next));
        a.set_completed_books(self.model(&finished));
        a.set_recent(self.model(&recent));
        a.set_added(self.model(&latest));
        a.set_alphabetical(self.model(&alphabetical));
        if page.name == "Statistics" {
            let count = |key: &str| self.stats[key].as_object().map_or(0, |v| v.len());
            a.set_totals(model(vec![
                count("items").to_string().into(),
                count("days").to_string().into(),
                format!(
                    "{:.0}",
                    self.stats["totalTime"].as_f64().unwrap_or_default() / 60.
                )
                .into(),
            ]));
            a.set_year(
                (chrono::Datelike::year(&chrono::Local::now()) - 1)
                    .to_string()
                    .into(),
            );
            let mut fields = Vec::new();
            if let Some(review) = &self.review
                && let Some(time) = review["totalListeningTime"].as_f64()
            {
                fields.push(row("Listening time", "", 0, &duration(time)));
                fields.push(row(
                    "Sessions",
                    "",
                    0,
                    &review["totalListeningSessions"]
                        .as_u64()
                        .unwrap_or_default()
                        .to_string(),
                ));
                fields.push(row(
                    "Books finished",
                    "",
                    0,
                    &review["numBooksFinished"]
                        .as_u64()
                        .unwrap_or_default()
                        .to_string(),
                ));
                for (key, value) in [
                    ("Top author", &review["topAuthors"][0]["name"]),
                    ("Top genre", &review["topGenres"][0]["genre"]),
                    ("Top narrator", &review["mostListenedNarrator"]["name"]),
                ] {
                    if let Some(name) = value.as_str() {
                        fields.push(row(key, "", 0, name));
                    }
                }
            }
            a.set_year_fields(model(fields));
            a.set_annual(
                if self.review.is_some() {
                    "Year in review unavailable."
                } else {
                    "Loading"
                }
                .into(),
            );
        }
        if a.get_grouped() {
            for (i, j) in previews {
                let (name, list) = &self.groups[i];
                let finished = list
                    .iter()
                    .filter(|&&idx| {
                        fraction(&books[idx]) >= 1.
                            || reading && self.player.prefs.read.contains(&books[idx].id)
                    })
                    .count();
                let mut book = self.book(j);
                // The web stack renders the first three covers in reverse paint order.
                let count = list.len().min(3);
                let mut layers = Vec::new();
                for (n, &idx) in list.iter().take(count).enumerate() {
                    let theme = books[idx]
                        .title
                        .encode_utf16()
                        .map(|u| u as usize)
                        .sum::<usize>()
                        % 9;
                    let fallback;
                    let art =
                        if let Some(art) = self.images.get(&idx).filter(|a| a.size().width > 0) {
                            art
                        } else if reading {
                            continue;
                        } else {
                            fallback = a.get_themes().row_data(theme).unwrap_or_default();
                            &fallback
                        };
                    let right = n == count - 1;
                    layers.push(if reading || n == 0 {
                        art.clone()
                    } else {
                        self.angled
                            .entry((idx, right))
                            .or_insert_with(|| angled_cover(art, right))
                            .clone()
                    });
                }
                book.layers = model(layers);
                book.id = i as i32;
                book.title = name.as_str().into();
                let len = list.len();
                book.author = if self.player.prefs.german {
                    format!("{len} Titel · {finished} beendet")
                } else {
                    format!(
                        "{len} {} · {finished} finished",
                        if len == 1 { "title" } else { "titles" }
                    )
                }
                .into();
                if page.name != "Series" {
                    book.author = if self.player.prefs.german {
                        format!("{len} Titel")
                    } else {
                        format!("{len} {}", if len == 1 { "title" } else { "titles" })
                    }
                    .into()
                }
                if reading {
                    book.author = format!(
                        "{} {}",
                        len,
                        match (self.player.prefs.german, len == 1) {
                            (true, true) => "Buch",
                            (true, false) => "Bücher",
                            (false, true) => "book",
                            _ => "books",
                        }
                    )
                    .into();
                }
                if reading && finished > 0 {
                    book.author = format!(
                        "{} · {finished} {}",
                        book.author,
                        if self.player.prefs.german {
                            "gelesen"
                        } else {
                            "read"
                        }
                    )
                    .into();
                }
                group_cards.push(book)
            }
            a.set_books(model(group_cards));
        } else {
            a.set_books(self.model(&ids));
        }
        a.set_rows(model(rows));
        self.overlay(&a);
        self.transport(ui);
    }
    fn act(&mut self, ui: &Sonora, what: &str, id: i32) {
        let a = ui.global::<App>();
        let i = id as usize;
        if matches!(what, "Dismiss update" | "Install update") {
            let version = a.get_update_version();
            if version.is_empty() || a.get_update_progress() >= 0 {
                return;
            }
            if what == "Dismiss update" {
                a.set_update_version("".into());
            } else {
                crate::placement::save(ui);
                self.player.pause(&self.data);
                match self.send(Action::Update(version.to_string())) {
                    Ok(()) => a.set_update_progress(0),
                    Err(error) => a.set_update_error(error.into()),
                }
            }
            return;
        }
        // Never start playback or mutate stale server state before reconciliation.
        if self.refreshing
            && !(what == "Select" && a.get_grouped() && self.panel.is_empty())
            && !matches!(
                what,
                "Exit"
                    | "Refresh"
                    | "Home"
                    | "All audiobooks"
                    | "All books"
                    | "Settings"
                    | "Outputs"
                    | "Choose output"
                    | "About Sonora"
                    | "Downloads"
                    | "Authors"
                    | "Genres"
                    | "Series"
                    | "Narrators"
                    | "Favorites"
                    | "Playlists"
                    | "Collections"
                    | "History"
                    | "Bookmarks"
                    | "Search"
                    | "Escape"
                    | "More"
                    | "Sort"
                    | "Filter"
                    | "Mode"
                    | "List mode"
                    | "Recently added"
                    | "From your library"
                    | "In progress"
            )
        {
            let key = if matches!(what, "Play" | "Menu" | "Details" | "Add" | "Favorite") {
                self.data.items.get(i).map(|b| b.id.clone())
            } else {
                None
            };
            self.queued_action = Some((what.to_owned(), id, key));
            return;
        }
        self.queued_action = None;
        match self.interact(ui, what, id) {
            Ok(true) => {
                self.render(ui);
                return;
            }
            Err(e) => {
                self.tell(&a, &e);
                self.render(ui);
                return;
            }
            _ => {}
        }
        match what {
            "Exit" => {
                let _ = slint::quit_event_loop();
                return;
            }
            "Refresh" => {
                if self.player.active.is_some() || self.player.loading {
                    self.tell(&a, "Pause before refreshing your library");
                    return;
                }
                self.reconnect(ui, None);
                ui.invoke_reset_scroll();
                return;
            }
            _ if self.data.account.is_empty() && self.data.items.is_empty() => return,
            "Mode" => {
                self.player.prefs.ebooks = id == 1;
                self.player.save();
                self.page = home();
                self.back.clear();
            }
            "Sort" | "Filter" => {
                if what == "Sort" {
                    self.page.sort = id
                } else {
                    self.page.filter = id
                }
                self.page.limit = 60;
            }
            "List mode" => {
                self.player.prefs.list = !self.player.prefs.list;
                self.player.save();
            }
            "More" => {
                self.page.limit += 60;
                self.render(ui);
                return;
            }
            "Search" => {
                self.page.query = a.get_query().to_string();
                self.page.filter = 0;
                self.page.sort = 0;
                self.page.limit = 60;
            }
            "Escape" => {
                if !self.page.query.is_empty() {
                    self.page.query.clear();
                    self.page.limit = 60;
                } else {
                    self.page = self.back.pop().unwrap_or_else(home)
                }
            }
            _ => {
                let mut new = Page {
                    name: what.into(),
                    sort: if what == "History" && self.player.prefs.ebooks {
                        5
                    } else {
                        0
                    },
                    ..home()
                };
                match what {
                    "Details" if i < self.data.items.len() => {
                        new.name = "Details".into();
                        new.details = Some(i)
                    }
                    "Select"
                        if matches!(self.page.name.as_str(), "Bookmarks" | "Statistics")
                            && i < self.data.items.len() =>
                    {
                        new.name = "Details".into();
                        new.details = Some(i)
                    }
                    "Select" => {
                        let Some((title, items)) = self.groups.get(i) else {
                            return;
                        };
                        new.series = self.page.name == "Series";
                        new.name = title.clone();
                        new.subset = Some(items.clone());
                    }
                    "Next in your series"
                    | "Finished"
                    | "Podcasts"
                    | "About Sonora"
                    | "All books"
                    | "Notebook"
                    | "Comics"
                    | "From your library"
                    | "Settings"
                    | "Downloads"
                    | "Home"
                    | "All audiobooks"
                    | "History"
                    | "Series"
                    | "Playlists"
                    | "Collections"
                    | "Narrators"
                    | "Authors"
                    | "Genres"
                    | "Books"
                    | "Bookmarks"
                    | "Statistics"
                    | "Favorites"
                    | "Recently added"
                    | "In progress" => {}
                    _ => return,
                }
                self.back.push(std::mem::replace(&mut self.page, new));
            }
        }
        a.set_query(self.page.query.as_str().into());
        ui.invoke_reset_scroll();
        self.render(ui);
    }
}
pub fn run(ui: Sonora) -> std::result::Result<(), slint::PlatformError> {
    let dict: HashMap<String, String> =
        serde_json::from_str(include_str!("../assets/de.json")).unwrap();
    ui.global::<App>().on_translate(move |key| {
        dict.get(key.as_str())
            .map(|s| s.as_str().into())
            .unwrap_or(key)
    });
    #[cfg(feature = "ui-test")]
    if let Some(path) = std::env::var_os("SONORA_UI_TEST") {
        return smoke(&ui, PathBuf::from(path));
    }
    let state = Rc::new(RefCell::new(Browser::begin(&ui, None)));
    ui.show()?;
    crate::placement::attach(&ui);
    state.borrow_mut().controls = ControlsState::attach(&ui);
    let weak = ui.as_weak();
    let s = state.clone();
    ui.global::<App>().on_slide(move |mode, f| {
        if let Some(ui) = weak.upgrade() {
            s.borrow_mut().slide(&ui, &mode, f.clamp(0., 1.))
        }
    });
    let weak = ui.as_weak();
    let s = state.clone();
    ui.global::<App>().on_act(move |action, n| {
        if let Some(ui) = weak.upgrade() {
            s.borrow_mut().act(&ui, &action, n)
        }
    });
    let weak = ui.as_weak();
    let s = state.clone();
    ui.on_keyboard(move |action| {
        if let Some(ui) = weak.upgrade() {
            s.borrow_mut().act(&ui, &action, -1)
        }
    });
    let timer = Rc::new(Timer::default());
    let wake = Rc::downgrade(&timer);
    let weak = ui.as_weak();
    let state2 = state.clone();
    timer.start(TimerMode::Repeated, Duration::from_millis(16), move || {
        if let Some(ui) = weak.upgrade() {
            let mut s = state.borrow_mut();
            s.tick(&ui);
            let delay = if s.began.elapsed() < Duration::from_secs(2) && !s.reported {
                16
            } else if !s.pending.is_empty() {
                48
            } else {
                120
            };
            if let Some(timer) = wake.upgrade()
                && timer.interval() != Duration::from_millis(delay)
            {
                timer.set_interval(Duration::from_millis(delay));
            }
        }
    });
    let result = slint::run_event_loop();
    if ui.window().is_visible() {
        crate::placement::save(&ui);
    }
    timer.stop();
    let mut b = state2.borrow_mut();
    b.finish();
    result
}

#[cfg(feature = "ui-test")]
fn smoke(ui: &Sonora, path: PathBuf) -> std::result::Result<(), slint::PlatformError> {
    let mut app = Browser::begin(ui, None);
    let a = ui.global::<App>();
    let snap = |name: &str| {
        let p = ui.window().take_snapshot().unwrap();
        image::save_buffer(
            path.join(format!("{name}.png")),
            p.as_bytes(),
            p.width(),
            p.height(),
            image::ColorType::Rgba8,
        )
        .unwrap();
    };
    ui.show()?;
    ui.window().set_size(slint::LogicalSize::new(1380., 840.));
    a.set_login(true);
    a.set_status("".into());
    snap("login");
    a.set_login(false);
    a.set_initial("T".into());
    a.set_account("Test account".into());
    let temp = tempfile::tempdir().unwrap();
    app.player.dir = temp.path().into();
    app.player.prefs.folder = temp.path().into();
    app.data = Catalog {
        username: "Test account".into(),
        role: "admin".into(),
        server: "https://example.org".into(),
        download: true,
        ..Default::default()
    };
    for j in 0..65 {
        app.data.items.push(server::Item {
            id: j.to_string(),
            title: format!("Title {j}"),
            series: format!("Series {} #1", j % 12),
            author: "Lena West".into(),
            duration: 200.,
            progress: if j < 3 { 0.25 } else { 0. },
            ..Default::default()
        });
    }
    app.render(ui);
    assert_eq!(a.get_recent().row_count(), 3);
    snap("native-home");
    let (updates, events) = std::sync::mpsc::channel();
    let original_events = std::mem::replace(&mut app.events, events);
    let panel = a.get_panel();
    updates.send(Event::Update("1.2.3".into())).unwrap();
    app.tick(ui);
    assert_eq!(a.get_panel(), panel);
    assert_eq!(a.get_update_version(), "1.2.3");
    snap("native-update");
    updates.send(Event::UpdateProgress(47)).unwrap();
    app.tick(ui);
    app.act(ui, "Dismiss update", 0);
    assert_eq!(a.get_update_version(), "1.2.3");
    assert_eq!(a.get_update_progress(), 47);
    snap("native-update-progress");
    updates
        .send(Event::UpdateFailed("Verification failed".into()))
        .unwrap();
    app.tick(ui);
    assert_eq!(a.get_update_progress(), -1);
    assert!(!a.get_update_error().is_empty());
    app.act(ui, "Dismiss update", 0);
    assert!(a.get_update_version().is_empty());
    assert_eq!(a.get_panel(), panel);
    app.events = original_events;
    app.player.current = Some(0);
    app.player.prefs.current = "0".into();
    app.player.loading = true;
    app.transport(ui);
    assert!(a.get_busy_player());
    snap("native-buffering");
    app.act(ui, "Play", -1);
    assert!(!app.player.loading && !a.get_busy_player());
    assert!(app.player.active.is_none());
    for panel in ["Playback speed", "Sleep timer", "Bookmarks"] {
        app.act(ui, panel, 1);
        snap(&format!("native-{panel}"));
        app.act(ui, "Close", 0);
    }
    app.act(ui, "Series", -1);
    snap("native-series");
    app.act(ui, "Select", 0);
    snap("native-group");
    assert!(a.get_series());
    app.act(ui, "About Sonora", -1);
    snap("native-about");
    app.act(ui, "Downloads", -1);
    snap("native-downloads");
    for choice in [1, 2, 3, 0] {
        app.act(ui, "Auto download", choice);
        assert_eq!(a.get_auto_download(), choice);
    }
    app.act(ui, "Mode", 1);
    app.act(ui, "All books", -1);
    snap("native-books");
    app.act(ui, "Mode", 0);
    app.act(ui, "All audiobooks", -1);
    snap("native-library");
    app.act(ui, "Filter", 2);
    assert_eq!(a.get_count(), 3);
    app.act(ui, "Filter", 0);
    assert_eq!(a.get_books().row_count(), 60);
    app.act(ui, "More", 0);
    assert_eq!(a.get_books().row_count(), 65);
    app.act(ui, "Details", 1);
    snap("native-detail");
    for i in 0..6 {
        app.data.items[i].format = "epub".into();
    }
    app.act(ui, "Mode", 1);
    app.data.items[1].series = "Series 0 #2".into();
    app.player.prefs.read.push("0".into());
    app.act(ui, "Home", -1);
    assert_eq!(a.get_next_volumes().row_count(), 1);
    assert_eq!(a.get_completed_books().row_count(), 1);
    for heading in ["Next in your series", "Finished"] {
        app.act(ui, heading, -1);
        assert_eq!(a.get_view(), heading);
        assert_eq!(a.get_books().row_count(), 1);
        app.act(ui, "Home", -1);
    }
    app.player.prefs.read.clear();
    app.data.items[1].series = "Series 1 #1".into();
    app.act(ui, "Details", 0);
    snap("native-bookdetail");
    app.act(ui, "Close", 0);
    for (mode, names) in [
        (
            0,
            vec![
                "Home",
                "All audiobooks",
                "Series",
                "Collections",
                "Playlists",
                "Authors",
                "Narrators",
                "Genres",
                "Favorites",
                "History",
                "Bookmarks",
                "Downloads",
            ],
        ),
        (
            1,
            vec![
                "Home",
                "All books",
                "Series",
                "Collections",
                "Authors",
                "Genres",
                "Comics",
                "Favorites",
                "History",
                "Notebook",
                "Downloads",
            ],
        ),
    ] {
        app.act(ui, "Mode", mode);
        for name in names {
            app.act(ui, name, -1);
            assert_eq!(a.get_view(), name);
            snap(&format!("{mode}-{name}"));
        }
        a.set_query("Title".into());
        app.act(ui, "Search", -1);
        snap(&format!("{mode}-Search"));
    }
    app.act(ui, "Mode", 0);
    app.act(ui, "Settings", 0);
    snap("settings");
    app.page = Page {
        name: "Server management".into(),
        ..home()
    };
    app.render(ui);
    snap("native-admin");
    app.page = Page {
        name: "Settings".into(),
        ..home()
    };
    app.render(ui);
    app.act(ui, "Select", 1);
    assert!(a.get_german());
    snap("einstellungen");
    app.act(ui, "Select", 1);
    // Compare the top edge of each pill, the strip and the cards below it.
    // These horizontal slices contain no glyphs, so both locales must match.
    for role in ["admin", "user"] {
        app.data.role = role.into();
        for width in [940, 1024, 1180, 1200, 1280, 1366, 1380, 1440, 1600] {
            ui.window()
                .set_size(slint::LogicalSize::new(width as f32, 840.));
            app.render(ui);
            let en = ui.window().take_snapshot().unwrap();
            app.act(ui, "Select", 1);
            assert!(a.get_german());
            let de = ui.window().take_snapshot().unwrap();
            if [940, 1280, 1380].contains(&width) {
                snap(&format!("settings-{role}-{width}-de"));
            }
            for y in [150, 178, 236, 269, 320] {
                let range = (y * width + width / 3)..((y + 1) * width - 10);
                assert!(
                    en.as_slice()[range.clone()] == de.as_slice()[range],
                    "Settings layout moved at {width}px, {role}, row {y}"
                );
            }
            app.act(ui, "Select", 1);
            assert!(!a.get_german());
        }
    }
    app.data.role = "admin".into();
    ui.window().set_size(slint::LogicalSize::new(1380., 840.));
    app.render(ui);
    app.act(ui, "Menu", 9);
    snap("menu");
    app.act(ui, "Select", 3);
    assert_eq!(app.player.prefs.queue, ["9"]);
    app.act(ui, "Queue", 0);
    snap("native-queue");
    assert_eq!(a.get_overlay().row_count(), 2);
    app.act(ui, "Add", 8);
    app.act(ui, "Move", 1);
    assert_eq!(app.player.prefs.queue, ["8", "9"]);
    app.act(ui, "Dequeue", 1);
    app.act(ui, "Undo", 0);
    assert_eq!(app.player.prefs.queue, ["8", "9"]);
    app.act(ui, "Dequeue", 1);
    assert_eq!(app.player.prefs.queue, ["8"]);
    app.data.bookmarks.push((0, "First bookmark".into(), 56.));
    app.act(ui, "Bookmarks", 1);
    app.act(ui, "Rename", 0);
    assert_eq!(a.get_note(), "First bookmark");
    snap("bookmark");
    app.act(ui, "Close", 0);
    app.stats =
        json!({"totalTime":4656,"days":{(chrono::Local::now().date_naive().to_string()):456}});
    app.page = Page {
        name: "Statistics".into(),
        ..home()
    };
    app.render(ui);
    snap("stats");
    app.review = Some(
        json!({"totalListeningTime":7200,"totalListeningSessions":3,"numBooksFinished":1,"topAuthors":[{"name":"Author"}],"topGenres":[{"genre":"Fantasy"}],"mostListenedNarrator":{"name":"Narrator"}}),
    );
    app.stats["recentSessions"] =
        json!([{"displayTitle":"Test title","timeListening":555,"updatedAt":1700000000000i64}]);
    app.render(ui);
    assert_eq!(a.get_calendar().row_count(), 365);
    assert_eq!(a.get_year_fields().row_count(), 6);
    assert_eq!(a.get_sessions().row_count(), 1);
    snap("stats-sessions");
    app.act(ui, "Period", 0);
    assert_eq!(a.get_activity().row_count(), 30);
    assert!(app.player.active.is_none());
    if let Some(file) = std::env::var_os("SONORA_UI_CATALOG") {
        let file = PathBuf::from(file);
        let mut local = Browser::begin(ui, None);
        local.data = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
        local.player.dir = temp.path().join("isolated");
        local.player.prefs.folder = temp.path().join("isolated/audio");
        a.set_account(local.data.username.as_str().into());
        a.set_initial(
            local
                .data
                .username
                .chars()
                .next()
                .unwrap_or('?')
                .to_uppercase()
                .to_string()
                .into(),
        );
        a.set_status("".into());
        a.set_message("".into());
        local.render(ui);
        let capture = |local: &mut Browser, name: &str| {
            for &i in &local.visible {
                let key = local.data.items[i].id.split('/').next().unwrap();
                let path = file
                    .parent()
                    .unwrap()
                    .join("covers")
                    .join(format!("{key}.jpg"));
                if let Ok(bytes) = std::fs::read(path)
                    && let Ok(im) = image::load_from_memory(&bytes)
                {
                    let p = im.to_rgba8();
                    local.images.insert(
                        i,
                        Image::from_rgba8(SharedPixelBuffer::<Rgba8Pixel>::clone_from_slice(
                            p.as_raw(),
                            p.width(),
                            p.height(),
                        )),
                    );
                }
            }
            local.render(ui);
            snap(name);
        };
        capture(&mut local, "library-home");
        for (mode, names) in [
            (
                0,
                &[
                    "All audiobooks",
                    "Series",
                    "Collections",
                    "Playlists",
                    "Authors",
                    "Narrators",
                    "Genres",
                    "Favorites",
                    "History",
                    "Bookmarks",
                    "Downloads",
                ][..],
            ),
            (
                1,
                &[
                    "Home",
                    "All books",
                    "Series",
                    "Collections",
                    "Authors",
                    "Genres",
                    "Comics",
                    "Favorites",
                    "History",
                    "Notebook",
                    "Downloads",
                ][..],
            ),
        ] {
            local.act(ui, "Mode", mode);
            for &name in names {
                local.act(ui, name, -1);
                assert_eq!(a.get_view(), name);
                capture(&mut local, &format!("cached-{mode}-{name}"));
                if !local.groups.is_empty() {
                    local.act(ui, "Select", 0);
                    capture(&mut local, &format!("cached-{mode}-{name}-inside"));
                }
            }
        }
        local.act(ui, "Mode", 0);
        local.stats = app.stats.clone();
        local.page = Page {
            name: "Statistics".into(),
            ..home()
        };
        for mode in [0, 1] {
            local.player.prefs.ebooks = mode == 1;
            capture(&mut local, &format!("cached-{mode}-Statistics"));
        }
        local.player.prefs.ebooks = false;
        local.act(ui, "Settings", 0);
        capture(&mut local, "cached-settings");
        assert!(a.get_outputs().row_count() > 0);
        local.act(ui, "Choose output", 0);
        assert!(a.get_panel().is_empty());
        local.player.current = Some(0);
        local.player.position = 15.;
        local.player.source.chapters = vec![crate::playback::Chapter {
            title: "Chapter 18".into(),
            start: 10.,
            end: 90.,
        }];
        local.render(ui);
        assert_eq!(a.get_current().chapter, "Chapter 18");
        snap("cached-player");
        // Events go only to the in-memory software window, never to Windows.
        use slint::platform::{PointerEventButton, WindowEvent};
        let move_to = |x, y| {
            ui.window().dispatch_event(WindowEvent::PointerMoved {
                position: slint::LogicalPosition::new(x, y),
            });
            slint::platform::update_timers_and_animations();
            std::thread::sleep(Duration::from_millis(180));
            slint::platform::update_timers_and_animations();
        };
        let click = |x, y| {
            let position = slint::LogicalPosition::new(x, y);
            let button = PointerEventButton::Left;
            ui.window()
                .dispatch_event(WindowEvent::PointerPressed { position, button });
            ui.window()
                .dispatch_event(WindowEvent::PointerReleased { position, button });
        };
        let responses = Rc::new(RefCell::new(Vec::new()));
        let log = responses.clone();
        a.on_act(move |what, n| log.borrow_mut().push((what.to_string(), n)));
        move_to(110., 801.);
        snap("hover-meta");
        click(110., 821.);
        assert!(responses.borrow().iter().any(|(s, _)| s == "Details"));
        move_to(45., 805.);
        snap("hover-art");
        move_to(690., 808.);
        snap("hover-play");
        a.set_outputs(model(vec![
            "Windows default".into(),
            "Studio speakers".into(),
            "Headphones".into(),
        ]));
        move_to(430., 379.);
        click(430., 379.);
        assert!(responses.borrow().iter().any(|(s, _)| s == "Outputs"));
        snap("output-open");
        move_to(434., 456.);
        snap("output-hover");
        click(434., 456.);
        eprintln!("Offscreen input events {:?}", responses.borrow());
        assert!(
            responses
                .borrow()
                .iter()
                .any(|(s, n)| s == "Choose output" && *n == 1)
        );
        assert!(local.player.active.is_none());
    }
    ui.hide()
}
