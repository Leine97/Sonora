const ADMIN_PAGES: [(&str, &str, &str); 12] = [
    ("General", "general", ""),
    ("Libraries", "libraries", "libraries"),
    ("Users", "users", "users"),
    ("API keys", "api-keys", "api-keys"),
    ("Listening sessions", "listening-sessions", "sessions"),
    ("Backups", "backups", "backups"),
    ("Logs", "logs", "log"),
    ("Notifications", "notifications", "notifications"),
    ("Email", "email", "email"),
    ("Metadata", "item-metadata-utils", "item-metadata-utils"),
    ("RSS feeds", "rss-feeds", "rss-feeds"),
    ("Authentication", "authentication", "authentication"),
];
use cpal::traits::{DeviceTrait, HostTrait};
fn devices() -> Vec<String> {
    let mut out = vec!["Windows default".into()];
    if let Ok(ds) = cpal::default_host().output_devices() {
        for name in ds.filter_map(|d| d.name().ok()) {
            if !out.contains(&name) {
                out.push(name)
            }
        }
    }
    out
}
fn timestamp(t: f64) -> String {
    let s = t.max(0.) as u64;
    if s < 3600 {
        clock(t)
    } else {
        format!("{}:{:02}:{:02}", s / 3600, s / 60 % 60, s % 60)
    }
}
impl Browser {
    fn finish(&mut self) {
        self.player.pause(&self.data);
        self.player.save();
        let (bus, _) = tokio::sync::mpsc::unbounded_channel();
        self.player.bus = bus;
        if let Some(thread) = self.worker.take() {
            let start = Instant::now();
            while !thread.is_finished() && start.elapsed() < Duration::from_secs(3) {
                std::thread::sleep(Duration::from_millis(15))
            }
            if thread.is_finished() {
                let _ = thread.join();
            }
        }
    }
    fn reconnect(&mut self, ui: &Sonora, login: Option<(String, String, String, bool)>) {
        self.finish();
        let controls = self.controls.take();
        *self = Self::begin(ui, login);
        self.controls = controls
    }
    fn tell(&mut self, a: &App, s: &str) {
        a.set_message(s.into());
        self.notice = Some(Instant::now() + Duration::from_secs(4))
    }
    fn fav(&self, i: usize) -> bool {
        self.data
            .lists
            .get("Playlists")
            .is_some_and(|groups| groups.iter().any(|(s, v)| s == "Fav" && v.contains(&i)))
    }
    fn favorite(&mut self, i: usize) -> Result<()> {
        let b = &self.data.items[i];
        let lib = &b.library;
        let remove = self.fav(i);
        let items = if let Some((id, ep)) = b.id.split_once('/') {
            json!([{"libraryItemId":id,"episodeId":ep}])
        } else {
            json!([{"libraryItemId":b.id}])
        };
        let action = if let Some(id) = self.data.playlists.get(lib) {
            Action::Write(
                Method::POST,
                format!(
                    "/api/playlists/{id}/batch/{}",
                    if remove { "remove" } else { "add" }
                ),
                json!({"items":items}),
            )
        } else {
            Action::Write(
                Method::POST,
                "/api/playlists".into(),
                json!({"libraryId":lib,"name":"Fav","items":items}),
            )
        };
        self.send(action)?;
        let lists = self.data.lists.entry("Playlists".into()).or_default();
        if remove {
            for (_, v) in lists.iter_mut().filter(|(s, _)| s == "Fav") {
                v.retain(|n| *n != i)
            }
        } else if let Some((_, v)) = lists.iter_mut().find(|(s, _)| s == "Fav") {
            v.push(i)
        } else {
            lists.push(("Fav".into(), vec![i]))
        }
        Ok(())
    }
    fn send(&self, act: Action) -> Result<()> {
        self.player
            .bus
            .send(act)
            .map_err(|_| "Reconnect to the server".into())
    }
    fn download(&mut self, i: usize, full: bool) {
        let key = &self.data.items[i].id;
        self.player.prefs.automatic.retain(|id| id != key);
        self.transfer(
            i,
            if full {
                DownloadScope::Full
            } else {
                DownloadScope::FiveAhead
            },
        );
    }
    fn auto_save(&mut self, i: usize, scope: DownloadScope) {
        let key = &self.data.items[i].id;
        let p = &mut self.player.prefs;
        if !p.downloads.contains_key(key)
            && !self.transfers.contains(key)
            && !p.automatic.contains(key)
        {
            p.automatic.push(key.clone());
        }
        self.transfer(i, scope);
    }
    fn transfer(&self, i: usize, scope: DownloadScope) {
        let b = &self.data.items[i];
        let p = &self.player.prefs;
        let _ = self.send(Action::Download(
            b.id.clone(),
            if self.player.current == Some(i) {
                self.player.position
            } else {
                b.duration * b.progress as f64
            },
            scope,
            p.folder.clone(),
            p.limit,
            p.retries,
        ));
    }
    fn span(&self) -> (f64, f64) {
        let p = &self.player;
        if p.prefs.chapter
            && let Some(ch) = p.chapter()
        {
            return (ch.start, ch.end);
        }
        (
            0.,
            p.current
                .map(|i| self.data.items[i].duration)
                .unwrap_or_default(),
        )
    }
    fn transport(&mut self, ui: &Sonora) {
        let a = ui.global::<App>();
        let p = &self.player;
        let pref = &p.prefs;
        a.set_playing(p.active.is_some());
        a.set_busy_player(p.buffering());
        a.set_has_episode(pref.current.contains('/'));
        a.set_can_advance(
            !p.loading
                && (!pref.queue.is_empty()
                    || p.source.chapters.iter().any(|c| c.start > p.position)
                    || (pref.auto
                        && p.current
                            .and_then(|i| crate::playback::next_volume(&self.data, i))
                            .is_some())),
        );
        a.set_sleep_label(
            p.sleep
                .map(|end| {
                    format!(
                        "{}m",
                        end.saturating_duration_since(Instant::now())
                            .as_secs()
                            .div_ceil(60)
                    )
                })
                .unwrap_or_default()
                .into(),
        );
        a.set_german(pref.german);
        a.set_backward(pref.back);
        a.set_forward(pref.forward);
        a.set_speed(format!("{}×", pref.speed).into());
        a.set_queue(pref.queue.len() as i32);
        a.set_options(model(vec![
            i32::from(pref.rewind_enabled || pref.rewind > 0),
            pref.rewind as i32,
            pref.medium as i32,
            pref.long as i32,
            pref.minutes as i32,
            pref.fade as i32,
            i32::from(pref.restart),
            i32::from(pref.night),
            pref.bed as i32,
            pref.wake as i32,
            i32::from(pref.clarity),
            pref.gain as i32,
            (pref.limit >> 30) as i32,
            pref.retries as i32,
            pref.cleanup as i32,
        ]));
        a.set_ends(model(
            p.source
                .chapters
                .iter()
                .filter(|ch| ch.end > p.position)
                .take(3)
                .map(|ch| duration((ch.end - p.position) / pref.speed).into())
                .collect(),
        ));
        a.set_rate(((pref.speed - 0.5) / 2.5) as f32);
        a.set_preload(pref.preload);
        a.set_auto_download(pref.auto_download as i32);
        a.set_admin(matches!(self.data.role.as_str(), "root" | "admin"));
        a.set_prefs(model(self.settings()));
        a.set_volume(if p.muted { 0. } else { pref.volume });
        a.set_timer(if p.sleep.is_some() || p.sleep_end.is_some() {
            "On".into()
        } else {
            "".into()
        });
        if let Some(i) = p.current {
            let (mut start, end) = self.span();
            start = start.min(end);
            let t = p.position;
            let mut book = self.book(i);
            if p.loading {
                book.chapter = "Connecting…".into()
            } else if let Some(ch) = p.chapter().filter(|ch| !ch.title.is_empty()) {
                book.chapter = ch.title.as_str().into()
            } else {
                book.chapter = book.author.clone()
            }
            a.set_current(book);
            a.set_progress(((t - start) / (end - start).max(0.01)).clamp(0., 1.) as f32);
            a.set_elapsed(timestamp(t - start).into());
            a.set_end(timestamp(end - start).into());
        } else if !a.get_current().title.is_empty() {
            a.set_current(Book::default());
            a.set_progress(0.);
        }
        if let Some(h) = self.data.items.get(a.get_hero().id as usize) {
            let eta = chrono::Local::now()
                + chrono::Duration::seconds(
                    (h.duration * (1. - h.progress as f64) / pref.speed) as i64,
                );
            a.set_finish(if h.ebook || h.progress >= 1. {
                "".into()
            } else {
                format!(
                    " · {} {}",
                    if pref.german { "Endet" } else { "Ends" },
                    eta.format("%H:%M")
                )
                .into()
            });
        }
        if let Some(c) = &mut self.controls {
            let b = a.get_current();
            c.update(
                p.current.is_some(),
                p.active.is_some(),
                pref.german,
                b.title.to_string(),
                b.author.to_string(),
            )
        }
    }
    fn slide(&mut self, ui: &Sonora, mode: &str, f: f32) {
        if self.refreshing && mode != "volume" {
            return;
        }
        if mode == "volume" {
            self.player.prefs.volume = f;
            self.player.muted = false;
            if let Some(s) = &self.player.active {
                s.set_volume(f)
            }
            self.player.save()
        } else {
            let (start, end) = self.span();
            if let Err(e) = self
                .player
                .seek(&mut self.data, start + (end - start) * f as f64)
            {
                self.tell(&ui.global::<App>(), &e)
            }
        }
        self.transport(ui)
    }
    fn settings(&self) -> Vec<Row> {
        let p = &self.player.prefs;
        let mut rows = vec![
            row(&self.data.username, &self.data.server, 0, "Sign out"),
            row(
                "Language",
                "",
                1,
                if p.german { "Deutsch" } else { "English" },
            ),
            row("Playback speed", "", 2, &format!("{}×", p.speed)),
            row(
                "Audio output",
                if p.output.is_empty() {
                    "System default"
                } else {
                    &p.output
                },
                3,
                "›",
            ),
            row("Show chapter progress", "", 4, yes(p.chapter)),
            row("Play next book in series", "", 5, yes(p.auto)),
            row(
                "Smart rewind",
                "After 30 seconds paused",
                6,
                &if p.rewind == 0 {
                    "Off".into()
                } else {
                    format!("{}s", p.rewind)
                },
            ),
            row("Skip back", "", 7, &format!("{}s", p.back)),
            row("Skip forward", "", 8, &format!("{}s", p.forward)),
            row("Voice clarity", "", 9, yes(p.clarity)),
            row("Volume boost", "", 10, yes(p.boost)),
            row("Download folder", &p.folder.to_string_lossy(), 11, "Choose"),
            row(
                "Automatic downloads",
                "",
                12,
                [
                    "Off",
                    "Current and next file",
                    "Stay five chapters ahead",
                    "Entire title on play",
                ][p.auto_download],
            ),
            row(
                "Download limit",
                "",
                13,
                &if p.limit == 0 {
                    "Off".into()
                } else {
                    format!("{} GB", p.limit >> 30)
                },
            ),
            row("Travel mode", "Only play downloads", 14, yes(p.travel)),
            row("Open a local book", "EPUB, PDF or CBZ", 15, "Open"),
            row(
                "Cancel download",
                self.transfers
                    .first()
                    .and_then(|id| self.data.items.iter().find(|b| &b.id == id))
                    .map_or("", |b| b.title.as_str()),
                16,
                "Cancel",
            ),
            row("Automatic update checks", "GitHub", 17, yes(p.updates)),
            row("Check for updates", env!("CARGO_PKG_VERSION"), 19, "Check"),
        ];
        if matches!(self.data.role.as_str(), "root" | "admin") {
            rows.push(row("Server management", "Audiobookshelf", 18, "›"))
        }
        rows
    }
    fn overlay(&self, a: &App) {
        a.set_panel(self.panel.as_str().into());
        let p = &self.player;
        let mut rows = vec![];
        match self.panel.as_str() {
            "Menu" => {
                let i = self.target;
                let b = &self.data.items[i];
                rows.push(row(&b.title, "", -1, ""));
                if !b.ebook && !p.prefs.ebooks {
                    let complete = p.prefs.downloads.get(&b.id).is_some_and(|(tracks, _)| {
                        !tracks.is_empty()
                            && tracks
                                .iter()
                                .all(|t| p.prefs.folder.join(digest(&t.content_url)).is_file())
                    });
                    if complete || self.transfers.contains(&b.id) {
                        rows.push(row(
                            if complete {
                                "Downloaded"
                            } else {
                                "Downloading…"
                            },
                            "",
                            12,
                            "",
                        ));
                    } else if self.data.download {
                        rows.push(row(
                            if b.id.contains('/') {
                                "Download full episode"
                            } else {
                                "Download full book"
                            },
                            "",
                            1,
                            "",
                        ));
                        if !b.id.contains('/') {
                            rows.push(row("Download next 5 chapters", "", 2, ""))
                        }
                    }
                    if !p.offline {
                        if b.progress > 0. && b.progress < 1. && !b.hidden {
                            rows.push(row("Remove from In Progress", "", 6, ""))
                        }
                        if b.progress < 1. {
                            rows.push(row("Mark as listened", "", 5, ""))
                        }
                        if b.progress > 0. {
                            rows.push(row(
                                if b.progress >= 1. {
                                    "Mark as unplayed"
                                } else {
                                    "Reset progress"
                                },
                                "",
                                7,
                                "",
                            ))
                        }
                    }
                    rows.push(row("Add to queue", "", 3, ""));
                }
                rows.push(row(
                    if self.fav(i) {
                        "Remove from favorites"
                    } else {
                        "Add to favorites"
                    },
                    "",
                    4,
                    "",
                ));
                rows.push(row("Details", "", 11, ""));
            }
            "Audio enhancements" | "Rules" => {
                let settings = self.settings();
                for &j in if self.panel == "Rules" {
                    &[13, 14]
                } else {
                    &[9, 10]
                } {
                    rows.push(settings[j].clone())
                }
            }
            "Queue" => {
                if !p.prefs.queue.is_empty() {
                    rows.push(row("Clear queue", "", -1, ""));
                }
                for (n, id) in p.prefs.queue.iter().enumerate() {
                    if let Some(b) = self.data.items.iter().find(|b| &b.id == id) {
                        rows.push(Row {
                            tools: "queue".into(),
                            ..row(
                                &b.title,
                                &timestamp(b.duration * b.progress as f64),
                                n as i32,
                                "",
                            )
                        });
                    }
                }
            }
            "Edit bookmark" => rows.push(row("Save bookmark", "", 0, "✓")),
            "Bookmarks" => {
                if p.current.is_some() {
                    rows.push(row("Save bookmark", "", -1, &timestamp(p.position)))
                }
                for (n, (i, title, time)) in self.data.bookmarks.iter().enumerate() {
                    rows.push(Row {
                        tools: "mark".into(),
                        ..row(
                            title,
                            &self.data.items[*i].title,
                            n as i32,
                            &timestamp(*time),
                        )
                    });
                }
            }
            "Chapters" => {
                rows.push(row("Position history", "", -1, "›"));
                for (n, ch) in p.source.chapters.iter().enumerate() {
                    rows.push(row(&ch.title, "", n as i32, &timestamp(ch.start)))
                }
                if p.source.chapters.is_empty() {
                    rows.push(row("Chapters load during playback", "", -2, ""))
                }
            }
            "Position history" => {
                for (n, (id, t)) in p.prefs.points.iter().enumerate() {
                    if let Some(b) = self.data.items.iter().find(|b| &b.id == id) {
                        rows.push(row(&b.title, "", n as i32, &timestamp(*t)))
                    }
                }
            }
            "Playback speed" => {
                rows.push(row("Slower", "", -1, "−0.05×"));
                rows.push(row("Faster", "", -2, "+0.05×"));
                for (n, s) in SPEED.iter().enumerate() {
                    rows.push(row(
                        &format!("{s}×"),
                        "",
                        n as i32,
                        if *s == p.prefs.speed { "✓" } else { "" },
                    ))
                }
            }
            "Libraries" => {
                rows.push(row("All libraries", "", -1, ""));
                for (n, (name, _)) in self.data.names.iter().enumerate() {
                    rows.push(row(name, "", n as i32, ""))
                }
            }
            "Smart rewind" => {
                let pref = &p.prefs;
                rows.push(row("Smart rewind", "", 0, yes(pref.rewind != 0)));
                for (n, (label, seconds)) in [
                    ("30 s – 5 min", pref.rewind),
                    ("5 min – 1 h", pref.medium),
                    ("> 1 h", pref.long),
                ]
                .iter()
                .enumerate()
                {
                    rows.push(row(label, "", n as i32 + 1, &format!("{seconds}s")))
                }
            }
            "Timer settings" => {
                let x = &p.prefs;
                rows = vec![
                    row("Default minutes", "", 0, &x.minutes.to_string()),
                    row("Fade out", "", 1, &format!("{}s", x.fade)),
                    row("Restart if resumed within 90s", "", 2, yes(x.restart)),
                    row("Start automatically at bedtime", "", 3, yes(x.night)),
                    row("From", "", 4, &format!("{:02}:00", x.bed)),
                    row("Until", "", 5, &format!("{:02}:00", x.wake)),
                ];
            }
            "Sleep timer" => {
                rows.push(row("Timer settings", "", -3, "›"));
                if p.sleep.is_some() {
                    rows.push(row("Extend by 5 minutes", "", -2, "+"))
                }
                for n in [5, 10, 15, 20, 30, 45, 60, 90] {
                    rows.push(row(
                        &format!("{n} {}", if p.prefs.german { "Minuten" } else { "minutes" }),
                        "",
                        n,
                        "",
                    ))
                }
                rows.push(row("End of chapter", "", -1, ""));
                rows.push(row("Turn off", "", 0, ""))
            }
            "Server management" => {
                if let Some([users, online, sessions, backups]) = self.overview {
                    rows.push(row(
                        &format!("{users} users · {online} online"),
                        &format!("{sessions} sessions · {backups} backups"),
                        -4,
                        "Refresh",
                    ));
                }
                rows.push(row(
                    "Server console",
                    &self.data.server,
                    -3,
                    if self.classic { "Classic" } else { "Current" },
                ));
                rows.push(row("Server backup", "", -2, "Create"));
                for (i, (name, _)) in self.data.names.iter().enumerate() {
                    rows.push(row(name, "Scan library", i as i32, "Scan"))
                }
                for (n, (name, _, _)) in ADMIN_PAGES.iter().enumerate() {
                    rows.push(row(name, "", -10 - n as i32, "↗"))
                }
            }
            "Update available" => {
                rows.push(row(&self.update, "Download and restart", 1, "Update"));
                rows.push(row("Later", "", 0, "×"))
            }
            "Reset progress" | "Confirm scan" | "Confirm backup" | "Remove download"
            | "Sign out" => {
                rows.push(row(&self.panel, "Confirm", 1, "✓"));
                rows.push(row("Cancel", "", 0, "×"))
            }
            _ => {}
        }
        a.set_overlay(model(rows));
    }
    fn interact(&mut self, ui: &Sonora, what: &str, id: i32) -> Result<bool> {
        let a = ui.global::<App>();
        let n = id as usize;
        let current = self.player.current;
        let i = if id < 0 { current.unwrap_or(0) } else { n };
        match what {
            "Settings" | "Outputs" => {
                let mut names = devices();
                let saved = &self.player.prefs.output;
                let missing = !saved.is_empty() && !names.contains(saved);
                if missing {
                    names.insert(1, saved.clone());
                }
                a.set_no_device(missing);
                a.set_outputs(model(names.into_iter().map(Into::into).collect()));
                if what == "Outputs" {
                    return Ok(true);
                }
                self.panel.clear();
                a.set_panel("".into());
                return Ok(false);
            }
            "Choose output" => {
                let Some(label) = a.get_outputs().row_data(n) else {
                    return Ok(true);
                };
                let name = if n == 0 {
                    String::new()
                } else {
                    label.to_string()
                };
                if name == self.player.prefs.output {
                    return Ok(true);
                }
                self.player.prefs.output = name;
                a.set_no_device(false);
                if self.player.active.is_some() {
                    self.player.decode()?;
                }
            }
            "Login" => {
                let credentials = (
                    a.get_server().to_string(),
                    a.get_username().to_string(),
                    a.get_password().to_string(),
                    a.get_remember(),
                );
                a.set_password("".into());
                self.reconnect(ui, Some(credentials));
            }
            "Sample" => {
                std::process::Command::new(std::env::current_exe().unwrap())
                    .arg("--sample")
                    .spawn()
                    .map_err(|e| e.to_string())?;
                let _ = slint::quit_event_loop();
            }
            "Details" | "Menu" if self.player.prefs.ebooks && n < self.data.items.len() => {
                self.target = n;
                self.panel = "Book details".into();
                a.set_collection("".into());
            }
            "Book favorite" | "Book read" if self.panel == "Book details" => {
                let key = &self.data.items[self.target].id;
                let list = if what == "Book favorite" {
                    &mut self.player.prefs.hearts
                } else {
                    &mut self.player.prefs.read
                };
                if list.contains(key) {
                    list.retain(|k| k != key)
                } else {
                    list.push(key.clone())
                }
            }
            "Book collection" if self.panel == "Book details" => {
                let shelves = &mut self.player.prefs.shelves;
                let name = if id < 0 {
                    a.get_collection().trim().to_owned()
                } else {
                    shelves.keys().nth(n).cloned().unwrap_or_default()
                };
                if !name.is_empty() {
                    let key = &self.data.items[self.target].id;
                    let list = shelves.entry(name.clone()).or_default();
                    if list.contains(key) {
                        list.retain(|k| k != key)
                    } else {
                        list.push(key.clone())
                    }
                    if list.is_empty() {
                        shelves.remove(&name);
                    }
                    a.set_collection("".into());
                }
            }
            "Book author" if self.panel == "Book details" => {
                let name = self.data.items[self.target].author.clone();
                self.panel.clear();
                let items = self
                    .data
                    .items
                    .iter()
                    .enumerate()
                    .filter(|(_, b)| !b.format.is_empty() && b.author == name)
                    .map(|(i, _)| i)
                    .collect();
                self.back.push(std::mem::replace(
                    &mut self.page,
                    Page {
                        name,
                        subset: Some(items),
                        ..home()
                    },
                ));
                ui.invoke_reset_scroll();
            }
            "Book save" if self.panel == "Book details" => {
                let b = &self.data.items[self.target];
                if a.get_saved_book() {
                    let file = self
                        .player
                        .dir
                        .join("books")
                        .join(format!("{}.{}", b.id, b.format));
                    if !b
                        .id
                        .bytes()
                        .chain(b.format.bytes())
                        .all(|v| v.is_ascii_alphanumeric() || b"-_".contains(&v))
                    {
                        return Err("Invalid book".into());
                    }
                    std::fs::remove_file(file).map_err(|e| e.to_string())?;
                } else {
                    self.send(Action::SaveBook(b.id.clone(), b.format.clone()))?;
                    self.tell(&a, "Downloading…");
                }
            }
            "Escape" if a.get_artwork() => a.set_artwork(false),
            "Close" | "Escape" if !self.panel.is_empty() => self.panel.clear(),
            _ if self.data.items.is_empty() && self.data.account.is_empty() => return Ok(false),
            "Pin" if n < self.data.items.len() => {
                let key = &self.data.items[n].id;
                let v = &mut self.player.prefs.pinned;
                if v.contains(key) {
                    v.retain(|k| k != key)
                } else {
                    v.push(key.clone())
                }
            }
            "Remove" if n < self.data.items.len() => {
                self.target = n;
                self.panel = "Remove download".into();
            }
            "Finish download" if n < self.data.items.len() => self.download(n, true),
            "Download remaining" => {
                if let Some(items) = self.page.subset.clone() {
                    for j in items {
                        if self.data.items[j].progress < 1. {
                            self.download(j, true)
                        }
                    }
                }
            }
            "Trip hours" => a.set_hours(id),
            "Pause downloads" => {
                self.send(Action::PauseDownloads(!a.get_paused()))?;
                a.set_paused(!a.get_paused());
            }
            "Travel plan" => {
                let p = &mut self.player.prefs;
                for (i, start, end) in crate::playback::travel(
                    &self.data,
                    self.player.current,
                    self.player.position,
                    p,
                    a.get_hours() as u32,
                ) {
                    let key = self.data.items[i].id.clone();
                    p.automatic.retain(|id| id != &key);
                    self.player
                        .bus
                        .send(Action::Download(
                            key,
                            start,
                            DownloadScope::Until(end),
                            p.folder.clone(),
                            p.limit,
                            p.retries,
                        ))
                        .map_err(|_| "Reconnect to download")?;
                }
            }
            "Admin action" if matches!(self.data.role.as_str(), "admin" | "root") => {
                self.panel = "Server management".into();
                let result = self.interact(ui, "Select", id);
                if self.panel == "Server management" {
                    self.panel.clear()
                }
                return result;
            }
            "Document" => {
                let text = match id {
                    0 => include_str!("../../NOTICE"),
                    1 => include_str!("../../LICENSE"),
                    2 => concat!(
                        "The native Windows interface uses Slint 1.19.1 by the Slint Developers under GPL-3.0-only. https://github.com/slint-ui/slint\n\n",
                        include_str!("../../THIRD-PARTY-NOTICES.txt")
                    ),
                    _ => "",
                };
                a.set_document(text.into());
            }
            "Project" => {
                let link = if id == 0 {
                    "https://github.com/Leine97/Sonora"
                } else {
                    concat!(
                        "https://github.com/Leine97/Sonora/tree/v",
                        env!("CARGO_PKG_VERSION")
                    )
                };
                std::process::Command::new("explorer.exe")
                    .arg(link)
                    .spawn()
                    .map_err(|e| e.to_string())?;
            }
            "Copy notes" if !self.notebook.is_empty() => {
                arboard::Clipboard::new()
                    .and_then(|mut c| c.set_text(self.notebook.clone()))
                    .map_err(|_| "Clipboard unavailable")?;
                self.tell(&a, "Notebook copied as Markdown");
            }
            "Undo" if self.removed.is_some() => {
                let (index, items) = self.removed.take().unwrap();
                let index = index.min(self.player.prefs.queue.len());
                self.player.prefs.queue.splice(index..index, items);
                a.set_message("".into());
                a.set_undo(false);
            }
            "Undo" => {
                self.panel = "Menu".into();
                a.set_message("".into());
                a.set_undo(false);
                return self.interact(ui, "Select", 9);
            }
            "Select"
                if self.page.name == "Notebook"
                    && self.panel.is_empty()
                    && n < self.data.items.len() =>
            {
                let b = &self.data.items[n];
                self.send(Action::Read(
                    b.id.clone(),
                    b.format.clone(),
                    self.player.prefs.german,
                ))?;
            }
            "Option" => {
                let (idx, v) = (id / 1000, (id % 1000) as u32);
                let p = &mut self.player.prefs;
                match idx {
                    0 => {
                        p.rewind_enabled = !(p.rewind_enabled || p.rewind > 0);
                        p.rewind = if p.rewind_enabled { 3 } else { 0 };
                    }
                    1 => p.rewind = v,
                    2 => p.medium = v,
                    3 => p.long = v,
                    4 => p.minutes = v.clamp(1, 180),
                    5 => p.fade = v,
                    6 => p.restart ^= true,
                    7 => p.night ^= true,
                    8 => p.bed = v,
                    9 => p.wake = v,
                    10 => p.clarity ^= true,
                    11 => p.gain = v,
                    12 => p.limit = (v as u64) << 30,
                    13 => p.retries = v,
                    14 => p.cleanup = v,
                    _ => {}
                }
                if matches!(idx, 10 | 11) && self.player.active.is_some() {
                    self.player.decode()?
                }
            }
            "After chapters" => {
                if let Some(ch) = self
                    .player
                    .source
                    .chapters
                    .iter()
                    .filter(|ch| ch.end > self.player.position)
                    .nth(n)
                {
                    self.player.sleep_end = Some(ch.end);
                    self.player.sleep = None;
                    self.panel.clear();
                }
            }
            "Period" => self.week = !self.week,
            "Year review" => {
                if self
                    .review
                    .as_ref()
                    .is_none_or(|v| !v["totalListeningTime"].is_number())
                {
                    self.review = None;
                    self.send(Action::Review(
                        chrono::Datelike::year(&chrono::Local::now()) - 1,
                    ))?;
                }
            }
            "Menu" | "Favorite" | "Add" | "Play" if i >= self.data.items.len() => return Ok(true),
            "Mini" => {
                let w = ui.window();
                self.panel.clear();
                if let Some(size) = self.previous.take() {
                    a.set_mini(false);
                    w.set_size(size)
                } else {
                    self.previous = Some(w.size());
                    w.set_maximized(false);
                    a.set_mini(true);
                    w.set_size(slint::LogicalSize::new(660., 64.))
                }
            }
            "Play all" | "Queue all" if !self.results.is_empty() => {
                let play = what == "Play all";
                if play {
                    self.player.open(&self.data, self.results[0], None, false)?;
                    self.player.prefs.queue.clear();
                }
                self.player.prefs.queue.extend(
                    self.results
                        .iter()
                        .skip(usize::from(play))
                        .map(|&i| self.data.items[i].id.clone()),
                );
                if !play {
                    self.tell(&a, "Added to queue")
                }
            }
            "Play"
                if id >= 0 && self.player.prefs.ebooks && !self.data.items[i].format.is_empty() =>
            {
                let b = &self.data.items[i];
                self.send(Action::Read(
                    b.id.clone(),
                    b.format.clone(),
                    self.player.prefs.german,
                ))?;
            }
            "Detail download" => self.download(self.page.details.unwrap(), id == 1),
            "Mark finished" => {
                let i = self.page.details.unwrap_or(i);
                self.target = i;
                self.panel = "Menu".into();
                return self.interact(
                    ui,
                    "Select",
                    if self.data.items[i].progress >= 1. {
                        7
                    } else {
                        5
                    },
                );
            }
            "Mark search" => {}
            "Rules" | "Audio enhancements" | "Smart rewind" => self.panel = what.into(),
            "Preload" => self.player.prefs.preload ^= true,
            "Set speed" => {
                self.player.prefs.speed = (id as f64 / 100.).clamp(0.5, 3.);
                if self.player.active.is_some() {
                    self.player.decode()?
                }
            }
            "Skip back" => self.player.prefs.back = id,
            "Skip forward" => self.player.prefs.forward = id,
            "Auto download" => self.player.prefs.auto_download = n.min(3),
            "Default folder" => {
                if !self.transfers.is_empty() {
                    return Err("Wait for downloads to finish".into());
                }
                self.player.release_paused(&self.data);
                self.player.move_audio(self.player.dir.join("audio"))?;
            }
            "Play" => {
                if id < 0
                    && current.is_none()
                    && self.player.prefs.queue.is_empty()
                    && self.page.details.is_some()
                {
                    self.player
                        .open(&self.data, self.page.details.unwrap(), None, false)?
                } else if id < 0 && current.is_none() {
                    if !self.player.prefs.queue.is_empty() {
                        self.player.advance(&self.data)?;
                    } else if let Some(j) = self
                        .data
                        .items
                        .iter()
                        .enumerate()
                        .filter(|(_, b)| {
                            !b.ebook && !b.hidden && b.progress > 0. && b.progress < 1.
                        })
                        .max_by_key(|(_, b)| b.last)
                        .map(|(i, _)| i)
                        .or_else(|| {
                            self.data
                                .items
                                .iter()
                                .enumerate()
                                .filter(|(_, b)| !b.ebook && !b.hidden && b.progress < 1.)
                                .max_by_key(|(_, b)| b.added)
                                .map(|(i, _)| i)
                        })
                    {
                        self.player.open(&self.data, j, None, false)?
                    }
                } else if current == Some(i)
                    && (self.player.loading || self.player.active.is_some())
                {
                    self.player.toggle_pause(&self.data)
                } else {
                    self.player.open(&self.data, i, None, false)?
                }
            }
            "Favorite" => self.favorite(i)?,
            "Add" => {
                self.player.prefs.queue.push(self.data.items[i].id.clone());
                self.tell(&a, "Added to queue")
            }
            "Menu" => {
                self.target = i;
                self.panel = what.into()
            }
            "Queue" | "Playback speed" | "Sleep timer" | "Chapters" | "Libraries" => {
                if what == "Sleep timer" {
                    a.set_timer_input(self.player.prefs.minutes.to_string().into());
                }
                if what == "Chapters"
                    && current.is_some()
                    && self.player.source.chapters.is_empty()
                    && !self.player.offline
                {
                    self.send(Action::Chapters(self.player.prefs.current.clone()))?;
                }
                self.panel = if self.panel == what {
                    String::new()
                } else {
                    what.into()
                }
            }
            "Bookmarks" if id >= 0 => {
                a.set_note("".into());
                self.panel = what.into()
            }
            "Mute" => {
                self.player.muted ^= true;
                if let Some(s) = &self.player.active {
                    s.set_volume(if self.player.muted {
                        0.
                    } else {
                        self.player.prefs.volume
                    })
                }
            }
            "Skip" => self
                .player
                .seek(&mut self.data, self.player.position + id as f64)?,
            "Previous" => {
                let t = self.player.position;
                let target = self
                    .player
                    .source
                    .chapters
                    .iter()
                    .rev()
                    .find(|ch| ch.start < t - 3.)
                    .map_or(0., |ch| ch.start);
                self.player.seek(&mut self.data, target)?
            }
            "Next" => {
                if let Some(ch) = self
                    .player
                    .source
                    .chapters
                    .iter()
                    .find(|ch| ch.start > self.player.position + 0.1)
                {
                    self.player.seek(&mut self.data, ch.start)?
                } else {
                    self.player.advance(&self.data)?
                }
            }
            "Move" if n > 0 && n < self.player.prefs.queue.len() => {
                self.player.prefs.queue.swap(n, n - 1)
            }
            "Dequeue" if n < self.player.prefs.queue.len() => {
                let key = self.player.prefs.queue.remove(n);
                self.removed = Some((n, vec![key]));
                self.tell(&a, "Removed from queue");
                a.set_undo(true);
            }
            "Rename" if n < self.data.bookmarks.len() => {
                self.target = n;
                a.set_note(self.data.bookmarks[n].1.as_str().into());
                self.panel = "Edit bookmark".into();
            }
            "Delete mark" if n < self.data.bookmarks.len() => {
                let (j, _, t) = self.data.bookmarks[n];
                self.send(Action::Bookmark(
                    self.data.items[j].id.clone(),
                    t as u64,
                    None,
                ))?;
                self.data.bookmarks.remove(n);
            }
            "Select"
                if self.panel.is_empty()
                    && self.page.name == "Bookmarks"
                    && n < self.data.bookmarks.len() =>
            {
                let (j, _, t) = self.data.bookmarks[n];
                self.player.open(&self.data, j, Some(t), false)?
            }
            "Select" if !self.panel.is_empty() => {
                let panel = std::mem::take(&mut self.panel);
                match panel.as_str() {
                    "Rules" | "Audio enhancements" => {
                        self.interact(ui, "Preference", id)?;
                        self.panel = panel;
                    }
                    "Menu" => {
                        let i = self.target;
                        let b = &self.data.items[i];
                        match id {
                            0 => self.player.open(&self.data, i, None, false)?,
                            10 => self.send(Action::Read(
                                b.id.clone(),
                                b.format.clone(),
                                self.player.prefs.german,
                            ))?,
                            1 | 2 => {
                                self.download(i, id == 1);
                                self.tell(&a, "Downloading…")
                            }
                            3 => {
                                self.player.prefs.queue.push(b.id.clone());
                                self.tell(&a, "Added to queue")
                            }
                            4 => self.favorite(i)?,
                            11 | 12 => {
                                self.act(
                                    ui,
                                    if id == 11 { "Details" } else { "Downloads" },
                                    i as i32,
                                );
                                return Ok(true);
                            }
                            7 => self.panel = "Reset progress".into(),
                            5 | 6 | 17 => {
                                if current == Some(i) {
                                    self.player.pause(&self.data)
                                }
                                self.removed = None;
                                self.undo = Some((i, b.duration * b.progress as f64, b.hidden));
                                self.send(Action::Progress(
                                    i,
                                    b.id.clone(),
                                    match id {
                                        5 => b.duration,
                                        6 => b.duration * b.progress as f64,
                                        _ => 0.,
                                    },
                                    b.duration,
                                    id == 6,
                                    b.progress_id.clone(),
                                ))?;
                            }
                            8 => self.panel = "Remove download".into(),
                            9 => {
                                if let Some((j, t, h)) = self.undo.take() {
                                    let b = &self.data.items[j];
                                    self.send(Action::Progress(
                                        j,
                                        b.id.clone(),
                                        t,
                                        b.duration,
                                        h,
                                        b.progress_id.clone(),
                                    ))?
                                }
                            }
                            _ => {}
                        }
                    }
                    "Reset progress" if id == 1 => {
                        self.panel = "Menu".into();
                        return self.interact(ui, "Select", 17);
                    }
                    "Update available" if id == 1 => {
                        self.player.pause(&self.data);
                        self.send(Action::Update(self.update.clone()))?;
                        self.tell(&a, "Downloading update…")
                    }
                    "Server management" => match id {
                        -3 => {
                            self.classic ^= true;
                            self.panel = panel
                        }
                        -4 => {
                            self.send(Action::AdminOverview)?;
                            self.panel = panel
                        }
                        n if n <= -10 => {
                            let (_, current, legacy) = ADMIN_PAGES[(-10 - n) as usize];
                            let route = if !self.classic {
                                format!("/settings/{current}")
                            } else if legacy.is_empty() {
                                "/config/".to_owned()
                            } else {
                                format!("/config/{legacy}/")
                            };
                            std::process::Command::new("explorer.exe")
                                .arg(format!("{}{route}", self.data.server))
                                .spawn()
                                .map_err(|e| e.to_string())?;
                        }
                        -2 => self.panel = "Confirm backup".into(),
                        _ => {
                            self.target = n;
                            self.panel = "Confirm scan".into()
                        }
                    },
                    "Confirm backup" if id == 1 => self.send(Action::Admin(String::new()))?,
                    "Confirm scan" if id == 1 => {
                        self.send(Action::Admin(self.data.names[self.target].1.clone()))?
                    }
                    "Remove download" if id == 1 => {
                        let b = &self.data.items[self.target];
                        if self.transfers.contains(&b.id) {
                            return Err("Cancel download first".into());
                        }
                        if self.player.current == Some(self.target) && self.player.active.is_some()
                        {
                            return Err("Pause before removing this download".into());
                        }
                        if self.player.current == Some(self.target) {
                            self.player.release_paused(&self.data);
                        }
                        if let Some((tracks, _)) = self.player.prefs.downloads.get(&b.id) {
                            for t in tracks {
                                let file = self.player.prefs.folder.join(digest(&t.content_url));
                                if file.is_file() {
                                    std::fs::remove_file(file).map_err(|e| e.to_string())?
                                }
                            }
                        }
                        self.player.prefs.downloads.remove(&b.id);
                    }
                    "Libraries" => {
                        self.library = if id < 0 {
                            String::new()
                        } else {
                            self.data.names[n].1.clone()
                        };
                        self.page = home();
                        self.back.clear();
                        a.set_query("".into());
                        ui.invoke_reset_scroll();
                    }
                    "Queue" => {
                        if id < 0 {
                            self.removed = Some((0, std::mem::take(&mut self.player.prefs.queue)));
                            self.panel = "Queue".into();
                            self.tell(&a, "Queue cleared");
                            a.set_undo(true)
                        } else {
                            let key = self.player.prefs.queue.remove(n);
                            if let Some(i) = self.data.items.iter().position(|b| b.id == key) {
                                self.player.open(&self.data, i, None, false)?
                            }
                        }
                    }
                    "Edit bookmark" if self.target < self.data.bookmarks.len() => {
                        let (j, _, t) = self.data.bookmarks[self.target];
                        let title: String = a.get_note().trim().chars().take(255).collect();
                        let title = if title.is_empty() {
                            timestamp(t)
                        } else {
                            title
                        };
                        self.send(Action::Bookmark(
                            self.data.items[j].id.clone(),
                            t as u64,
                            Some(title.clone()),
                        ))?;
                        self.data.bookmarks[self.target].1 = title;
                        self.tell(&a, "Bookmark saved");
                        if self.page.name != "Bookmarks" {
                            self.panel = "Bookmarks".into()
                        }
                    }
                    "Bookmarks" => {
                        if id == -1 {
                            if let Some(i) = current {
                                let b = &self.data.items[i];
                                if b.id.contains('/') {
                                    return Err("Audiobook bookmarks only".into());
                                }
                                let t = self.player.position.floor();
                                let title =
                                    a.get_note().trim().chars().take(255).collect::<String>();
                                let title = if title.is_empty() {
                                    timestamp(t)
                                } else {
                                    title
                                };
                                a.set_note("".into());
                                self.send(Action::Bookmark(
                                    b.id.clone(),
                                    t as u64,
                                    Some(title.clone()),
                                ))?;
                                self.data
                                    .bookmarks
                                    .retain(|(j, _, time)| *j != i || *time != t);
                                self.data.bookmarks.push((i, title, t));
                                self.tell(&a, "Bookmark saved")
                            }
                        } else {
                            let (j, _, t) = self.data.bookmarks[n];
                            self.player.open(&self.data, j, Some(t), false)?
                        }
                    }
                    "Position history" => {
                        let (key, t) = self.player.prefs.points[n].clone();
                        if let Some(i) = self.data.items.iter().position(|b| b.id == key) {
                            self.player.open(&self.data, i, Some(t), false)?
                        }
                    }
                    "Chapters" => {
                        if id == -1 {
                            self.panel = "Position history".into()
                        } else if let Some(ch) = self.player.source.chapters.get(n) {
                            self.player.seek(&mut self.data, ch.start)?
                        }
                    }
                    "Smart rewind" => {
                        let p = &mut self.player.prefs;
                        if id == 0 {
                            p.rewind = if p.rewind > 0 { 0 } else { 3 }
                        } else {
                            let v = match id {
                                1 => &mut p.rewind,
                                2 => &mut p.medium,
                                _ => &mut p.long,
                            };
                            *v = match *v {
                                0 => 3,
                                3 => 5,
                                5 => 10,
                                10 => 15,
                                15 => 20,
                                20 => 30,
                                _ => 3,
                            }
                        }
                        self.panel = panel
                    }
                    "Timer settings" => {
                        let p = &mut self.player.prefs;
                        match id {
                            0 => p.minutes = if p.minutes >= 120 { 5 } else { p.minutes + 5 },
                            1 => {
                                p.fade = match p.fade {
                                    0 => 5,
                                    5 => 10,
                                    10 => 20,
                                    20 => 30,
                                    _ => 0,
                                }
                            }
                            2 => p.restart ^= true,
                            3 => p.night ^= true,
                            4 => p.bed = (p.bed + 1) % 24,
                            _ => p.wake = (p.wake + 1) % 24,
                        }
                        self.panel = panel
                    }
                    "Sleep timer" => {
                        if id == -3 {
                            self.panel = "Timer settings".into();
                            return Ok(true);
                        }
                        if id == -2 {
                            self.player.sleep = Some(
                                self.player.sleep.unwrap_or_else(Instant::now)
                                    + Duration::from_secs(300),
                            );
                            return Ok(true);
                        }
                        self.player.sleep =
                            (id > 0).then(|| Instant::now() + Duration::from_secs(id as u64 * 60));
                        self.player.sleep_end = if id < 0 {
                            Some(self.player.chapter().ok_or("No active chapter")?.end)
                        } else {
                            None
                        }
                    }
                    "Playback speed" => {
                        self.player.prefs.speed = if id < 0 {
                            ((self.player.prefs.speed * 20.).round()
                                + if id == -1 { -1. } else { 1. })
                            .clamp(10., 60.)
                                / 20.
                        } else {
                            SPEED[n]
                        };
                        if self.player.active.is_some() {
                            self.player.decode()?
                        }
                    }
                    "Sign out" if id == 1 => {
                        self.finish();
                        let path = root().join("session.bin");
                        if path.exists() {
                            std::fs::remove_file(path).map_err(|e| e.to_string())?
                        }
                        self.data = Default::default();
                        self.images.clear();
                        a.set_login(true);
                        a.set_status("".into());
                        a.set_current(Book::default());
                        a.set_playing(false);
                        a.set_panel("".into());
                    }
                    _ => {}
                }
            }
            "Select" if self.page.details.is_some() && id >= 0 && id < 5 => {
                if let Some(tag) = a.get_rows().row_data(n) {
                    let name = tag.hint.to_string();
                    let items = self
                        .data
                        .items
                        .iter()
                        .enumerate()
                        .filter(|(_, b)| match tag.title.as_str() {
                            "Series" => b.series.split(" #").next() == name.split(" #").next(),
                            "Author" => b.author == name,
                            "Narrator" => b.narrator == name,
                            "Language" => b.language == name,
                            _ => b.genres.join(", ") == name,
                        })
                        .map(|(i, _)| i)
                        .collect();
                    self.back.push(std::mem::replace(
                        &mut self.page,
                        Page {
                            name,
                            subset: Some(items),
                            ..home()
                        },
                    ));
                    ui.invoke_reset_scroll();
                }
            }
            "Select" if self.page.details.is_some() && id == 100 => {
                self.target = self.page.details.unwrap();
                self.panel = "Menu".into()
            }
            "Preference" | "Select" if what == "Preference" || self.page.name == "Settings" => {
                let p = &mut self.player.prefs;
                match id {
                    0 => self.panel = "Sign out".into(),
                    1 => p.german ^= true,
                    2 => self.panel = "Playback speed".into(),
                    3 => return Ok(true),
                    4 => p.chapter ^= true,
                    5 => p.auto ^= true,
                    6 => self.panel = "Smart rewind".into(),
                    7 | 8 => {
                        let v = if id == 7 { &mut p.back } else { &mut p.forward };
                        *v = match *v {
                            5 => 10,
                            10 => 15,
                            15 => 20,
                            20 => 30,
                            30 => 45,
                            45 => 60,
                            _ => 5,
                        }
                    }
                    9 => p.clarity ^= true,
                    10 => p.boost ^= true,
                    11 => {
                        if let Some(folder) = rfd::FileDialog::new().pick_folder() {
                            if !self.transfers.is_empty() {
                                return Err("Wait for downloads to finish".into());
                            }
                            self.player.release_paused(&self.data);
                            self.player
                                .move_audio(folder.join("Sonora").join(&self.data.account))?;
                        }
                    }
                    12 => p.auto_download = (p.auto_download + 1) % 4,
                    13 => {
                        p.limit = match p.limit >> 30 {
                            0 => 2,
                            2 => 5,
                            5 => 10,
                            10 => 20,
                            _ => 0,
                        } << 30
                    }
                    14 => p.travel ^= true,
                    15 => {
                        std::process::Command::new(crate::reader_path()?)
                            .arg("--local")
                            .spawn()
                            .map_err(|e| e.to_string())?;
                    }
                    16 => self.send(Action::Cancel)?,
                    17 => p.updates ^= true,
                    18 if matches!(self.data.role.as_str(), "root" | "admin") => {
                        self.send(Action::AdminOverview)?;
                        self.back.push(std::mem::replace(
                            &mut self.page,
                            Page {
                                name: "Server management".into(),
                                ..home()
                            },
                        ));
                        ui.invoke_reset_scroll();
                    }
                    19 => self.send(Action::Check(true))?,
                    _ => {}
                }
                if matches!(id, 9 | 10) && self.player.active.is_some() {
                    self.player.decode()?
                }
            }
            "Statistics" => {
                self.send(Action::Stats)?;
                return Ok(false);
            }
            _ => {
                self.panel.clear();
                a.set_panel("".into());
                return Ok(false);
            }
        }
        self.player.save();
        Ok(true)
    }
}
