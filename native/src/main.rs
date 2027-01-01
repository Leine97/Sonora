#![windows_subsystem = "windows"]
use serde::{Deserialize, Serialize};
use slint::{ComponentHandle, Model, ModelRc, Timer, TimerMode, VecModel};
use std::collections::BTreeMap;
use std::{
    cell::RefCell,
    path::PathBuf,
    process::{Child, Command},
    rc::Rc,
    time::{Duration, Instant},
};
type Result<T> = std::result::Result<T, String>;
mod controls;
#[path = "../../src-tauri/src/audio_engine.rs"]
mod engine;
mod live;
mod playback;
mod server;
mod updates;
slint::include_modules!();

const GENRES: [&str; 9] = [
    "Science Fiction",
    "Fantasy",
    "Mystery",
    "Science Fiction",
    "Fiction",
    "Travel",
    "Fantasy",
    "Travel",
    "Nature",
];
const SERIES: [&str; 9] = [
    "The Silent Earth",
    "Tidal Worlds",
    "",
    "The Silent Earth",
    "",
    "",
    "Tidal Worlds",
    "",
    "",
];
const SPEED: [f64; 8] = [0.5, 0.75, 1., 1.25, 1.5, 1.75, 2., 2.5];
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
#[derive(Deserialize)]
struct Title {
    title: String,
    author: String,
    duration: f64,
}
#[derive(Serialize, Deserialize)]
#[serde(default)]
struct Saved {
    pos: [f64; 9],
    heart: [bool; 9],
    history: Vec<usize>,
    queue: Vec<usize>,
    marks: Vec<(usize, f64)>,
    points: Vec<(usize, f64)>,
    speed: f64,
    volume: f32,
    chapter: bool,
    auto: bool,
    clarity: bool,
    boost: bool,
    rewind: bool,
    listened: f64,
}
impl Default for Saved {
    fn default() -> Self {
        Self {
            pos: [8., 0., 10., 0., 12., 0., 0., 0., 0.],
            heart: [false; 9],
            history: vec![0, 2, 4],
            queue: vec![],
            marks: vec![],
            points: vec![],
            speed: 1.,
            volume: 0.85,
            chapter: false,
            auto: false,
            clarity: false,
            boost: false,
            rewind: false,
            listened: 0.,
        }
    }
}
struct State {
    titles: Vec<Title>,
    saved: Saved,
    dir: PathBuf,
    previous_size: Option<slint::PhysicalSize>,
    session: Option<engine::Session>,
    current: usize,
    focus: usize,
    selected: usize,
    view: String,
    panel: String,
    back: Vec<(String, usize)>,
    groups: Vec<(String, Vec<usize>)>,
    selection: Vec<usize>,
    reader: Option<Child>,
    timer: Option<Instant>,
    chapter_stop: Option<(usize, f64)>,
    paused: Option<Instant>,
    notice: Option<Instant>,
    last_tick: Instant,
    muted: bool,
}
fn clock(t: f64) -> String {
    let t = t.max(0.) as u32;
    format!("{}:{:02}", t / 60, t % 60)
}
fn model<T: Clone + 'static>(v: Vec<T>) -> ModelRc<T> {
    Rc::new(VecModel::from(v)).into()
}
fn row(a: &str, b: &str, n: i32, c: &str) -> Row {
    Row {
        title: a.into(),
        hint: b.into(),
        value: n,
        more: c.into(),
        tools: Default::default(),
    }
}
fn yes(b: bool) -> &'static str {
    if b { "On" } else { "Off" }
}
impl State {
    fn new() -> Self {
        let dir = PathBuf::from(std::env::var_os("LOCALAPPDATA").unwrap())
            .join("SonoraNativePreview")
            .join(env!("CARGO_PKG_VERSION"));
        Self::load(dir)
    }
    fn load(dir: PathBuf) -> Self {
        std::fs::create_dir_all(&dir).unwrap();
        let mut saved: Saved = std::fs::read(dir.join("sample.json"))
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        if !SPEED.contains(&saved.speed) {
            saved.speed = 1.;
        }
        saved.volume = saved.volume.clamp(0., 1.);
        saved.points.retain(|&(i, _)| i < 9);
        saved.history.retain(|&i| i < 9);
        saved.queue.retain(|&i| i < 9);
        saved.marks.retain(|&(i, _)| i < 9);
        let current = saved.history.first().copied().unwrap_or(0);
        Self {
            titles: serde_json::from_str(include_str!("../assets/samples.json")).unwrap(),
            saved,
            dir,
            previous_size: None,
            current,
            focus: current,
            selected: current,
            session: None,
            view: "Home".into(),
            panel: String::new(),
            back: vec![],
            groups: vec![],
            selection: vec![],
            reader: None,
            timer: None,
            chapter_stop: None,
            paused: None,
            notice: None,
            last_tick: Instant::now(),
            muted: false,
        }
    }
    fn save(&self) {
        if let Ok(bytes) = serde_json::to_vec(&self.saved) {
            let _ = std::fs::write(self.dir.join("sample.json"), bytes);
        }
    }
    fn book(&self, app: &App, i: usize) -> Book {
        let b = &self.titles[i];
        let pos = self.saved.pos.get(i).copied().unwrap_or(0.);
        Book {
            busy: false,
            pinned: false,
            ebook: i == 9,
            language: Default::default(),
            byline: Default::default(),
            id: i as i32,
            title: b.title.as_str().into(),
            author: b.author.as_str().into(),
            year: (2025 - i).to_string().into(),
            theme: 0,
            cover_title: Default::default(),
            cover_author: Default::default(),
            layers: Default::default(),
            art: app.get_covers().row_data(i).unwrap_or_default(),
            favorite: self.saved.heart.get(i).copied().unwrap_or(false),
            chapter: if i == 9 {
                "The last train"
            } else if pos < 10. {
                "Opening"
            } else {
                "Part two"
            }
            .into(),
            progress: (pos / b.duration.max(1.)) as f32,
            remaining: if i == 9 {
                "EPUB".into()
            } else if pos >= b.duration {
                "Finished".into()
            } else if pos > 0. {
                format!("{} left", clock((b.duration - pos) / self.saved.speed)).into()
            } else {
                clock(b.duration).into()
            },
        }
    }
    fn books(&self, app: &App, v: &[usize]) -> ModelRc<Book> {
        model(v.iter().map(|&i| self.book(app, i)).collect())
    }
    fn tell(&mut self, app: &App, s: &str) {
        app.set_message(s.into());
        self.notice = Some(Instant::now() + Duration::from_secs(3));
    }
    fn hero(&self) -> usize {
        match self.view.as_str() {
            "Books" => 9,
            "Details" => self.focus,
            _ => self
                .saved
                .history
                .iter()
                .copied()
                .find(|&i| self.saved.pos[i] < self.titles[i].duration)
                .unwrap_or(0),
        }
    }
    fn transport(&self, app: &App) {
        let i = self.current;
        let t = self.saved.pos[i];
        let d = self.titles[i].duration;
        let (start, end) = if !self.saved.chapter {
            (0., d)
        } else if t < 10. {
            (0., 10.)
        } else {
            (10., d)
        };
        app.set_current(self.book(app, i));
        app.set_playing(self.session.is_some());
        app.set_elapsed(clock(t - start).into());
        app.set_end(clock(end - start).into());
        app.set_progress(((t - start) / (end - start)) as f32);
        app.set_speed(format!("{}×", self.saved.speed).into());
        app.set_volume(if self.muted { 0. } else { self.saved.volume });
        app.set_queue(self.saved.queue.len() as i32);
        let h = self.hero();
        app.set_hero(self.book(app, h));
        let eta = chrono::Local::now()
            + chrono::Duration::seconds(
                ((self.titles[h].duration - self.saved.pos.get(h).copied().unwrap_or(0.))
                    / self.saved.speed) as i64,
            );
        app.set_finish(if h == 9 {
            "".into()
        } else {
            format!(" · Ends {}", eta.format("%H:%M")).into()
        });
        app.set_timer(if self.timer.is_some() || self.chapter_stop.is_some() {
            "On".into()
        } else {
            "".into()
        });
    }
    fn sync(&mut self, ui: &Sonora) {
        let a = ui.global::<App>();
        self.transport(&a);
        a.set_view(self.view.as_str().into());
        a.set_panel(self.panel.as_str().into());
        let q = a.get_query().to_lowercase();
        let recent: Vec<usize> = self
            .saved
            .history
            .iter()
            .copied()
            .filter(|&i| self.saved.pos[i] > 0. && self.saved.pos[i] < self.titles[i].duration)
            .collect();
        a.set_recent(self.books(&a, &recent));
        a.set_added(self.books(&a, &[0, 1, 2, 3, 4]));
        let page = if !q.is_empty() {
            "Search"
        } else {
            self.view.as_str()
        };
        for (overlay, page) in [(false, page), (true, self.panel.as_str())] {
            if page.is_empty() {
                continue;
            }
            let mut items = vec![];
            let mut rows = vec![];
            let b = &self.titles[self.current];
            match page {
                "Search" => {
                    items = (0..10)
                        .filter(|&i| {
                            format!(
                                "{} {} {}",
                                self.titles[i].title,
                                self.titles[i].author,
                                SERIES.get(i).unwrap_or(&"")
                            )
                            .to_lowercase()
                            .contains(&q)
                        })
                        .collect()
                }
                "All audiobooks" | "Recently added" => {
                    items = (0..9).collect();
                    if page == "All audiobooks" {
                        items.sort_by_key(|&i| &self.titles[i].title)
                    }
                }
                "In progress" => items = recent.clone(),
                "Favorites" => items = (0..9).filter(|&i| self.saved.heart[i]).collect(),
                "History" => items = self.saved.history.clone(),
                "Series" | "Authors" | "Genres" | "Narrators" | "Collections" | "Playlists" => {
                    let mut groups = BTreeMap::<String, Vec<usize>>::new();
                    for i in 0..9 {
                        let name = match page {
                            "Series" => SERIES[i],
                            "Authors" => &self.titles[i].author,
                            "Genres" => GENRES[i],
                            "Narrators" => "CMU SLT",
                            "Collections" => {
                                if i < 4 {
                                    "Beyond the horizon"
                                } else {
                                    "Quiet escapes"
                                }
                            }
                            _ => {
                                if [1, 3, 5].contains(&i) {
                                    "Evening listening"
                                } else {
                                    ""
                                }
                            }
                        };
                        if !name.is_empty() {
                            groups.entry(name.into()).or_default().push(i)
                        }
                    }
                    self.groups = groups.into_iter().collect();
                    for (n, (title, list)) in self.groups.iter().enumerate() {
                        rows.push(row(title, &format!("{} titles", list.len()), n as i32, "›"))
                    }
                }
                "Settings" => {
                    rows.push(row(
                        "Playback speed",
                        "Change narration speed",
                        0,
                        &format!("{}×", self.saved.speed),
                    ));
                    for (n, (title, hint, on)) in [
                        (
                            "Show chapter progress",
                            "Seek within the active chapter",
                            self.saved.chapter,
                        ),
                        (
                            "Play next book in series",
                            "After the queue ends",
                            self.saved.auto,
                        ),
                        (
                            "Smart rewind",
                            "Go back 3 seconds after a 30-second break",
                            self.saved.rewind,
                        ),
                        ("Voice clarity", "Emphasize speech", self.saved.clarity),
                        ("Volume boost", "Increase gain by 3 dB", self.saved.boost),
                    ]
                    .iter()
                    .enumerate()
                    {
                        rows.push(row(title, hint, n as i32 + 1, yes(*on)))
                    }
                    rows.push(row(
                        "Books",
                        "Open an EPUB, PDF or CBZ from this computer",
                        6,
                        "Open",
                    ));
                    rows.push(row(
                        "Sonora · Sample library",
                        "Isolated sample library • local settings only",
                        7,
                        env!("CARGO_PKG_VERSION"),
                    ))
                }
                "Statistics" => {
                    rows.push(row(
                        "Listening time",
                        "Sample library on this device",
                        -1,
                        &clock(self.saved.listened),
                    ));
                    for &i in &self.saved.history {
                        rows.push(row(
                            &self.titles[i].title,
                            &self.titles[i].author,
                            i as i32,
                            &clock(self.saved.pos[i]),
                        ))
                    }
                }
                "Books" => rows.push(row("Open a local book", "EPUB, PDF or CBZ", 1, "Browse")),
                "Details" | "Menu" => {
                    let i = if page == "Details" {
                        self.focus
                    } else {
                        self.selected
                    };
                    let title = &self.titles[i];
                    rows.push(row(
                        &title.title,
                        &title.author,
                        0,
                        if self.current == i && self.session.is_some() {
                            "Pause"
                        } else {
                            "Play"
                        },
                    ));
                    rows.push(row("Add to queue", "", 1, "+"));
                    rows.push(row(
                        if self.saved.heart[i] {
                            "Remove from favorites"
                        } else {
                            "Add to favorites"
                        },
                        "",
                        2,
                        "♡",
                    ));
                    rows.push(row("Opening", "", 3, "0:00"));
                    rows.push(row("Part two", "", 4, "0:10"));
                    rows.push(row("Mark as listened", "", 5, "✓"));
                    rows.push(row("Reset progress", "", 6, "↺"));
                }
                "Chapters" => {
                    rows.push(row(
                        "Position history",
                        "Return to an earlier position",
                        2,
                        "›",
                    ));
                    rows.push(row("Opening", &b.title, 0, "0:00"));
                    rows.push(row("Part two", &b.title, 1, "0:10"));
                }
                "Position history" => {
                    for (n, &(i, t)) in self.saved.points.iter().enumerate() {
                        if i == self.current {
                            rows.push(row(&b.title, "", n as i32, &clock(t)))
                        }
                    }
                }
                "Bookmarks" => {
                    rows.push(row(
                        "Save bookmark",
                        &b.title,
                        -1,
                        &clock(self.saved.pos[self.current]),
                    ));
                    for (n, &(i, t)) in self.saved.marks.iter().enumerate() {
                        rows.push(row(
                            &self.titles[i].title,
                            &self.titles[i].author,
                            n as i32,
                            &clock(t),
                        ))
                    }
                }
                "Queue" => {
                    if self.saved.queue.is_empty() {
                        rows.push(row(
                            "Your queue is empty",
                            "Right-click a title to add it",
                            -2,
                            "",
                        ))
                    } else {
                        rows.push(row("Clear queue", "", -1, "×"))
                    }
                    for (n, &i) in self.saved.queue.iter().enumerate() {
                        rows.push(row(
                            &self.titles[i].title,
                            &self.titles[i].author,
                            n as i32,
                            "Play",
                        ))
                    }
                }
                "Sleep timer" => {
                    for n in [5, 10, 15, 20, 30, 45, 60, 90] {
                        rows.push(row(&format!("{n} minutes"), "", n, ""))
                    }
                    rows.push(row("End of chapter", "", -1, ""));
                    rows.push(row("Turn off", "", 0, ""))
                }
                "Playback speed" => {
                    for (i, &v) in SPEED.iter().enumerate() {
                        rows.push(row(
                            &format!("{v}×"),
                            "",
                            i as i32,
                            if v == self.saved.speed { "✓" } else { "" },
                        ))
                    }
                }
                "Home" => {}
                _ => items = self.selection.clone(),
            }
            if overlay {
                a.set_overlay(model(rows))
            } else {
                a.set_books(self.books(&a, &items));
                a.set_rows(model(rows));
            }
        }
    }
    fn start(&mut self, a: &App) {
        self.session = None;
        let i = self.current;
        if self.saved.pos[i] >= self.titles[i].duration - 0.02 {
            self.saved.pos[i] = 0.;
        }
        let path = self.dir.join(format!("sample-{i}.mp3"));
        let r = engine::Request {
            action: "open".into(),
            url: String::new(),
            output: String::new(),
            seconds: self.saved.pos[i],
            speed: self.saved.speed,
            volume: if self.muted { 0. } else { self.saved.volume },
            clarity: self.saved.clarity,
            boost: if self.saved.boost { 3. } else { 0. },
        };
        let result = std::fs::write(&path, SAMPLES[i])
            .map_err(|e| e.to_string())
            .and_then(|_| engine::Session::start(&self.dir, &path.to_string_lossy(), &r));
        match result {
            Ok(session) => {
                self.session = Some(session);
                self.last_tick = Instant::now();
                self.saved.history.retain(|&n| n != i);
                self.saved.history.insert(0, i)
            }
            Err(e) => self.tell(a, &e),
        }
    }
    fn checkpoint(&mut self) {
        let i = self.current;
        self.saved.points.insert(0, (i, self.saved.pos[i]));
        self.saved.points.truncate(60);
    }
    fn jump(&mut self, a: &App, t: f64, play: bool) {
        self.checkpoint();
        self.saved.pos[self.current] = t.clamp(0., self.titles[self.current].duration);
        if play {
            if self.saved.pos[self.current] >= self.titles[self.current].duration {
                self.session = None;
                self.advance(a)
            } else {
                self.start(a)
            }
        }
    }
    fn play(&mut self, a: &App, i: usize) {
        if i == 9 {
            self.open(a, false);
            return;
        }
        if i == self.current && self.session.is_some() {
            self.checkpoint();
            self.session = None;
            self.paused = Some(Instant::now());
            return;
        }
        if i == self.current
            && self.saved.rewind
            && self.paused.is_some_and(|ts| ts.elapsed().as_secs() >= 30)
        {
            self.saved.pos[i] = (self.saved.pos[i] - 3.).max(0.);
        }
        self.paused = None;
        self.current = i;
        self.start(a);
    }
    fn advance(&mut self, a: &App) {
        let i = self.current;
        let next = if !self.saved.queue.is_empty() {
            Some(self.saved.queue.remove(0))
        } else if self.saved.auto && !SERIES[i].is_empty() {
            (i + 1..9)
                .find(|&n| SERIES[n] == SERIES[i] && self.saved.pos[n] < self.titles[n].duration)
        } else {
            None
        };
        if let Some(n) = next {
            self.current = n;
            self.start(a)
        }
    }
    fn open(&mut self, a: &App, local: bool) {
        if self
            .reader
            .as_mut()
            .is_some_and(|child| matches!(child.try_wait(), Ok(None)))
        {
            self.tell(a, "Reader already open");
            return;
        }
        let mut command = Command::new(match reader_path() {
            Ok(path) => path,
            Err(e) => {
                self.tell(a, &e);
                return;
            }
        });
        if local {
            command.arg("--local");
        }
        match command.spawn() {
            Ok(p) => self.reader = Some(p),
            Err(_) => self.tell(a, "Could not start the reader"),
        }
    }
    fn navigate(&mut self, ui: &Sonora, name: &str, id: usize) {
        let a = ui.global::<App>();
        a.set_query("".into());
        self.panel.clear();
        if self.view != name {
            self.back.push((self.view.clone(), self.focus));
            self.view = name.into();
        }
        self.focus = id;
        ui.invoke_reset_scroll();
    }
    fn action(&mut self, ui: &Sonora, what: &str, id: i32) {
        let a = ui.global::<App>();
        let i = if id < 0 { self.current } else { id as usize };
        let active = self.session.is_some();
        match what {
            "Select" => {
                let page = if self.panel.is_empty() {
                    self.view.clone()
                } else {
                    self.panel.clone()
                };
                match page.as_str() {
                    "Series" | "Authors" | "Genres" | "Narrators" | "Playlists" | "Collections" => {
                        let (name, list) = self.groups[i].clone();
                        self.selection = list;
                        self.navigate(ui, &name, 0)
                    }
                    "Playback speed" => {
                        self.saved.speed = SPEED[i];
                        self.panel.clear();
                        if active {
                            self.start(&a)
                        }
                    }
                    "Sleep timer" => {
                        self.timer =
                            (id > 0).then(|| Instant::now() + Duration::from_secs(id as u64 * 60));
                        self.chapter_stop = (id < 0).then(|| {
                            let i = self.current;
                            (
                                i,
                                if self.saved.pos[i] < 10. {
                                    10.
                                } else {
                                    self.titles[i].duration
                                },
                            )
                        });
                        self.panel.clear();
                        self.tell(
                            &a,
                            if id == 0 {
                                "Timer off"
                            } else {
                                "Sleep timer set"
                            },
                        );
                    }
                    "Settings" => {
                        match i {
                            0 => self.panel = "Playback speed".into(),
                            1 => self.saved.chapter ^= true,
                            2 => self.saved.auto ^= true,
                            3 => self.saved.rewind ^= true,
                            4 => self.saved.clarity ^= true,
                            5 => self.saved.boost ^= true,
                            6 => self.open(&a, true),
                            _ => {}
                        }
                        if active && matches!(i, 4 | 5) {
                            self.start(&a)
                        }
                    }
                    "Menu" | "Details" => {
                        let n = if page == "Menu" {
                            self.selected
                        } else {
                            self.focus
                        };
                        self.panel.clear();
                        match i {
                            0 => self.play(&a, n),
                            1 => self.add(&a, n),
                            2 => self.saved.heart[n] ^= true,
                            3 | 4 => {
                                self.current = n;
                                self.jump(&a, if i == 3 { 0. } else { 10. }, true)
                            }
                            5 | 6 => {
                                if n == self.current {
                                    self.session = None
                                }
                                self.saved.pos[n] =
                                    if i == 5 { self.titles[n].duration } else { 0. };
                                self.tell(&a, "Progress updated")
                            }
                            _ => {}
                        }
                    }
                    "Chapters" => {
                        if i == 2 {
                            self.panel = "Position history".into()
                        } else {
                            self.jump(&a, i as f64 * 10., active);
                            self.panel.clear()
                        }
                    }
                    "Position history" => {
                        self.jump(&a, self.saved.points[i].1, true);
                        self.panel.clear()
                    }
                    "Queue" => {
                        if id == -1 {
                            self.saved.queue.clear()
                        } else if id >= 0 {
                            self.current = self.saved.queue.remove(i);
                            self.start(&a);
                            self.panel.clear()
                        }
                    }
                    "Bookmarks" => {
                        if id == -1 {
                            self.saved
                                .marks
                                .push((self.current, self.saved.pos[self.current]));
                            self.tell(&a, "Bookmark saved")
                        } else {
                            let (n, t) = self.saved.marks[i];
                            self.current = n;
                            self.jump(&a, t, true);
                            self.panel.clear()
                        }
                    }
                    "Statistics" => {
                        if id >= 0 {
                            self.navigate(ui, "Details", i)
                        }
                    }
                    "Books" => self.open(&a, true),
                    _ => {}
                }
            }
            "Mini" => {
                let w = ui.window();
                self.panel.clear();
                if let Some(size) = self.previous_size.take() {
                    a.set_mini(false);
                    w.set_size(size)
                } else {
                    self.previous_size = Some(w.size());
                    w.set_maximized(false);
                    a.set_mini(true);
                    w.set_size(slint::LogicalSize::new(660., 64.))
                }
            }
            "Search" => {
                ui.invoke_reset_scroll();
                self.panel.clear();
            }
            "Play" => self.play(&a, i),
            "Favorite" => self.saved.heart[i] ^= true,
            "Add" => self.add(&a, i),
            "Details" | "Menu" if i == 9 => self.navigate(ui, "Books", 9),
            "Menu" => {
                self.selected = i;
                self.panel = "Menu".into()
            }
            "Mute" => {
                self.muted ^= true;
                if let Some(s) = &self.session {
                    s.set_volume(if self.muted { 0. } else { self.saved.volume });
                }
            }
            "Previous" => {
                let t = self.saved.pos[i];
                self.jump(&a, if t > 14. { 10. } else { 0. }, active)
            }
            "Next" => {
                if self.saved.pos[i] < 10. {
                    self.jump(&a, 10., active)
                } else {
                    self.advance(&a)
                }
            }
            "Skip" => self.jump(&a, self.saved.pos[self.current] + id as f64, active),
            "Close" => self.panel.clear(),
            "Escape" => {
                if a.get_artwork() {
                    a.set_artwork(false)
                } else if !self.panel.is_empty() {
                    self.panel.clear()
                } else if !a.get_query().is_empty() {
                    a.set_query("".into())
                } else if let Some((name, n)) = self.back.pop() {
                    self.view = name;
                    self.focus = n;
                    ui.invoke_reset_scroll()
                }
            }
            "Chapters" | "Queue" | "Playback speed" | "Sleep timer" | "Bookmarks" if id >= 0 => {
                self.panel = if self.panel == what {
                    String::new()
                } else {
                    what.into()
                };
            }
            "Local" => self.open(&a, true),
            "Exit" => {
                let _ = slint::quit_event_loop();
            }
            "Refresh" => self.tell(&a, "Sample library up to date"),
            _ => self.navigate(ui, what, i),
        }
        self.sync(ui);
        if what != "Search" {
            self.save()
        }
    }
    fn add(&mut self, a: &App, i: usize) {
        self.saved.queue.push(i);
        self.tell(a, "Added to queue")
    }
    fn tick(&mut self, ui: &Sonora) {
        let a = ui.global::<App>();
        let now = Instant::now();
        if self.notice.is_some_and(|t| t <= now) {
            a.set_message("".into());
            self.notice = None;
        }
        if self.timer.is_some_and(|t| t <= now) {
            self.timer = None;
            self.session = None;
            self.tell(&a, "Sleep timer ended");
            self.sync(ui);
            self.save();
        }
        if let Some(s) = &mut self.session {
            let st = s.status();
            let i = self.current;
            let old = self.saved.pos[i];
            let t = st["time"].as_f64().unwrap_or(old);
            self.saved.pos[i] = t.min(self.titles[i].duration);
            if st["state"] == "playing" {
                self.saved.listened += (now - self.last_tick).as_secs_f64().min(0.5)
            }
            self.last_tick = now;
            if let Some((book, end)) = self.chapter_stop {
                if i != book {
                    self.chapter_stop = None;
                } else if t >= end || st["state"] == "ended" {
                    self.session = None;
                    self.saved.pos[i] = end;
                    self.chapter_stop = None;
                    self.tell(&a, "Sleep timer ended");
                    self.save();
                    self.sync(ui);
                    return;
                }
            }
            if st["state"] == "ended" {
                self.session = None;
                self.saved.pos[i] = self.titles[i].duration;
                self.advance(&a);
                self.save();
                self.sync(ui);
            } else if st["state"] == "error" || st["state"] == "device" {
                self.session = None;
                self.tell(&a, "Playback failed. Check your output device.");
                self.sync(ui);
            } else if t.floor() != old.floor() {
                if t as u64 % 5 == 0 {
                    self.save()
                }
                self.sync(ui)
            } else {
                self.transport(&a)
            }
        }
    }
}
#[cfg(not(feature = "bundled-reader"))]
fn reader_path() -> Result<PathBuf> {
    Ok(std::env::current_exe()
        .map_err(|e| e.to_string())?
        .with_file_name("native_reader.exe"))
}

#[cfg(feature = "bundled-reader")]
fn reader_path() -> Result<PathBuf> {
    use sha2::{Digest, Sha256};
    use std::io::Write;
    const READER: &[u8] = include_bytes!(env!("SONORA_READER"));
    let dir = playback::root().join("reader");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let hash = Sha256::digest(READER);
    let path = dir.join(format!("reader-{hash:x}.exe"));
    if !std::fs::read(&path).is_ok_and(|bytes| Sha256::digest(bytes) == hash) {
        let mut file = tempfile::Builder::new()
            .suffix(".exe")
            .tempfile_in(&dir)
            .map_err(|e| e.to_string())?;
        file.write_all(READER).map_err(|e| e.to_string())?;
        file.persist(&path).map_err(|e| e.to_string())?;
    }
    Ok(path)
}

fn main() -> std::result::Result<(), slint::PlatformError> {
    #[cfg(feature = "ui-test")]
    if std::env::var_os("SONORA_UI_TEST").is_some() {
        // Render into memory, without winit, a desktop window or input injection.
        use slint::platform::{
            self, WindowAdapter,
            software_renderer::{MinimalSoftwareWindow, RepaintBufferType},
        };
        struct Offscreen;
        impl platform::Platform for Offscreen {
            fn create_window_adapter(
                &self,
            ) -> std::result::Result<Rc<dyn WindowAdapter>, slint::PlatformError> {
                Ok(MinimalSoftwareWindow::new(RepaintBufferType::NewBuffer))
            }
        }
        platform::set_platform(Box::new(Offscreen)).unwrap();
    }
    let ui = Sonora::new()?;
    if !std::env::args().any(|arg| arg == "--sample") {
        return live::run(ui);
    }
    let state = Rc::new(RefCell::new(State::new()));
    state.borrow_mut().sync(&ui);
    let a = ui.global::<App>();
    let weak = ui.as_weak();
    let s = state.clone();
    a.on_act(move |what, n| {
        if let Some(ui) = weak.upgrade() {
            s.borrow_mut().action(&ui, &what, n)
        }
    });
    let weak = ui.as_weak();
    let s = state.clone();
    ui.on_keyboard(move |k| {
        if let Some(ui) = weak.upgrade() {
            s.borrow_mut().action(&ui, &k, -1)
        }
    });
    let weak = ui.as_weak();
    let s = state.clone();
    a.on_slide(move |mode, f| {
        if let Some(ui) = weak.upgrade() {
            let a = ui.global::<App>();
            let mut s = s.borrow_mut();
            let f = f.clamp(0., 1.);
            if mode == "volume" {
                s.saved.volume = f;
                s.muted = false;
                if let Some(session) = &s.session {
                    session.set_volume(f)
                }
            } else {
                let i = s.current;
                let d = s.titles[i].duration;
                let active = s.session.is_some();
                let (start, end) = if !s.saved.chapter {
                    (0., d)
                } else if s.saved.pos[i] < 10. {
                    (0., 10.)
                } else {
                    (10., d)
                };
                s.jump(&a, start + (end - start) * f as f64, active)
            }
            s.sync(&ui);
        }
    });
    let timer = Timer::default();
    let weak = ui.as_weak();
    let s = state.clone();
    timer.start(TimerMode::Repeated, Duration::from_millis(150), move || {
        if let Some(ui) = weak.upgrade() {
            s.borrow_mut().tick(&ui)
        }
    });
    ui.run()?;
    state.borrow().save();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sample_profile_round_trip() {
        let dir = tempfile::tempdir().unwrap();
        let mut state = State::load(dir.path().into());
        assert_eq!(state.titles.len(), SAMPLES.len() + 1);
        assert!(state.titles[..9].iter().all(|b| b.duration > 10.));
        state.saved.queue = vec![3, 5, 9];
        state.saved.history = vec![9, 2, 0];
        state.saved.heart[2] = true;
        state.saved.speed = 1.5;
        state.saved.marks.push((3, 4.));
        state.save();
        let restored = State::load(dir.path().into());
        assert_eq!(restored.current, 2);
        assert_eq!(restored.hero(), 2);
        assert_eq!(restored.saved.queue, [3, 5]);
        assert_eq!(restored.saved.marks, [(3, 4.)]);
        assert!(restored.saved.heart[2]);
        assert_eq!(restored.saved.speed, 1.5);
    }

    #[test]
    fn keep_the_last_sixty_positions() {
        let dir = tempfile::tempdir().unwrap();
        let mut state = State::load(dir.path().into());
        for n in 0..70 {
            state.saved.pos[0] = n as f64 / 10.;
            state.checkpoint();
        }
        assert_eq!(state.saved.points.len(), 60);
        assert_eq!(state.saved.points[0], (0, 6.9));
        assert_eq!(state.saved.points[59], (0, 1.));
    }
}
