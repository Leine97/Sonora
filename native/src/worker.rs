use crate::playback::{digest, progress, root, store};
use tokio::io::AsyncWriteExt;
use tokio::sync::mpsc::UnboundedReceiver;
async fn open(client: &ClientHandle, id: &str, time: f64, force: bool) -> Result<Source> {
    let endpoint = id.split_once('/').map_or_else(
        || format!("/api/items/{id}/play"),
        |(book, ep)| format!("/api/items/{book}/play/{ep}"),
    );
    let data=client.api(Method::POST,&endpoint,json!({"deviceInfo":{"deviceId":client.account().await,"clientName":"Sonora","clientVersion":env!("CARGO_PKG_VERSION"),"deviceName":"Windows","deviceType":"desktop"},"mediaPlayer":"html5","forceTranscode":force,"supportedMimeTypes":["audio/mpeg","audio/mp3","audio/mp4","audio/m4a","audio/x-m4a","audio/x-m4b","audio/aac","audio/flac","audio/ogg","audio/webm","audio/wav"]})).await?;
    let session = text(&data["id"]);
    if !safe(&session) {
        return Err("Invalid playback session".into());
    }
    let result = (|| {
        let mut tracks: Vec<Track> = serde_json::from_value(data["audioTracks"].clone())
            .map_err(|_| "No audio available")?;
        if tracks.is_empty() {
            return Err("Empty playback session".into());
        }
        for t in &mut tracks {
            t.content_url = client.source(&t.content_url)?;
        }
        let chapters = serde_json::from_value(data["chapters"].clone()).unwrap_or_default();
        Ok(Source {
            session: session.clone(),
            tracks,
            chapters,
            position: time,
        })
    })();
    if result.is_err() {
        let _ = client
            .api(
                Method::POST,
                &format!("/api/session/{session}/close"),
                Value::Null,
            )
            .await;
    }
    result
}
async fn fetch(
    client: &ClientHandle,
    url: String,
    path: &std::path::Path,
    limit: u64,
) -> Result<u64> {
    if path.is_file() {
        return Ok(0);
    }
    let mut response = client.clone().get(url).await?;
    if response.status() != 200 {
        return Err(format!("Download refused ({})", response.status()));
    }
    let dir = path.parent().unwrap();
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let (file, temp) = tempfile::NamedTempFile::new_in(dir)
        .map_err(|e| e.to_string())?
        .into_parts();
    let mut file = tokio::fs::File::from_std(file);
    let mut size = 0;
    while let Some(bytes) = response
        .chunk()
        .await
        .map_err(|e| e.without_url().to_string())?
    {
        size += bytes.len() as u64;
        if size > limit {
            return Err("Download limit reached".into());
        }
        file.write_all(&bytes).await.map_err(|e| e.to_string())?;
    }
    if size == 0 {
        return Err("Empty download".into());
    }
    file.flush().await.map_err(|e| e.to_string())?;
    drop(file);
    temp.persist(path).map_err(|e| e.to_string())?;
    Ok(size)
}
fn selected_tracks<'a>(
    tracks: &'a [Track],
    chapters: &[Chapter],
    time: f64,
    scope: DownloadScope,
) -> &'a [Track] {
    if scope == DownloadScope::Full {
        return tracks;
    }
    let current = tracks
        .partition_point(|t| t.start_offset <= time)
        .saturating_sub(1);
    let remaining = &tracks[current..];
    let end = match scope {
        DownloadScope::NextFile => return &remaining[..remaining.len().min(2)],
        DownloadScope::FiveAhead if chapters.is_empty() => {
            return &remaining[..remaining.len().min(6)];
        }
        DownloadScope::FiveAhead => {
            let index = chapters
                .partition_point(|ch| ch.start <= time)
                .saturating_sub(1);
            chapters.get(index + 6).map_or(f64::INFINITY, |ch| ch.start)
        }
        DownloadScope::Until(end) => {
            let start = tracks.partition_point(|t| t.start_offset + t.duration <= time);
            let stop = tracks.partition_point(|t| t.start_offset < end);
            return &tracks[start..stop.max(start)];
        }
        DownloadScope::Full => unreachable!(),
    };
    &remaining[..remaining.partition_point(|t| t.start_offset < end)]
}
async fn download(
    client: ClientHandle,
    id: String,
    time: f64,
    scope: DownloadScope,
    folder: PathBuf,
    limit: u64,
    tx: Sender<Event>,
) -> Result<()> {
    let parent = id.split('/').next().unwrap();
    let data = client
        .api(
            Method::GET,
            &format!("/api/items/{parent}?expanded=1"),
            Value::Null,
        )
        .await?;
    let media = if let Some((_, episode)) = id.split_once('/') {
        let ep = data["media"]["episodes"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|e| e["id"] == episode)
            .ok_or("Missing episode")?;
        json!({"tracks":[ep["audioTrack"]],"chapters":ep["chapters"]})
    } else {
        data["media"].clone()
    };
    let tracks: Vec<Track> =
        serde_json::from_value(media["tracks"].clone()).map_err(|_| "No downloadable tracks")?;
    let chapters: Vec<Chapter> =
        serde_json::from_value(media["chapters"].clone()).unwrap_or_default();
    if tracks.is_empty() {
        return Err("No downloadable tracks".into());
    }
    let mut remaining = if limit == 0 {
        u64::MAX
    } else {
        limit.saturating_sub(
            std::fs::read_dir(&folder)
                .into_iter()
                .flatten()
                .flatten()
                .filter_map(|e| e.metadata().ok())
                .map(|m| m.len())
                .sum::<u64>(),
        )
    };
    for t in selected_tracks(&tracks, &chapters, time, scope) {
        let path = &t.content_url;
        client.source(path)?;
        if !path.starts_with(&format!("/api/items/{parent}/file/")) {
            return Err("Unexpected download location".into());
        }
        remaining -= fetch(
            &client,
            format!("{path}/download"),
            &folder.join(digest(path)),
            remaining,
        )
        .await?;
        let _ = tx.send(Event::Downloaded(
            id.clone(),
            tracks.clone(),
            chapters.clone(),
        ));
    }
    Ok(())
}
async fn work(
    tx: Sender<Event>,
    images_rx: UnboundedReceiver<String>,
    mut commands: UnboundedReceiver<Action>,
    credentials: Option<(String, String, String, bool)>,
) -> Result<()> {
    let client = match ClientHandle::connect(credentials).await {
        Ok(c) => c,
        Err(e) => {
            let _ = tx.send(Event::Login(e));
            return Ok(());
        }
    };
    let scope = client.account().await;
    // Only restore the remembered account. The refresh still owns permissions,
    // progress reconciliation, writes and download cleanup.
    let mut images_rx = Some(images_rx);
    let server = client.server().await;
    if scope.len() == 64 && scope.bytes().all(|b| b.is_ascii_hexdigit()) {
        let dir = root().join(&scope);
        if let Ok(bytes) = std::fs::read(dir.join("catalog.json"))
            && let Ok(cached) = serde_json::from_slice::<Catalog>(&bytes)
            && cached.account == scope
            && cached.server == server
        {
            tokio::spawn(images(
                client.clone(),
                tx.clone(),
                images_rx.take().unwrap(),
                dir.join("covers"),
                false,
            ));
            if tx.send(Event::Cached(cached)).is_err() {
                return Ok(());
            }
        }
    }
    let (catalog, offline) = match catalog(&client).await {
        Ok(c) => (c, false),
        Err(e) if e.contains("Session expired") || scope.is_empty() => {
            let _ = tx.send(Event::Login(e));
            return Ok(());
        }
        Err(e) => {
            let path = root().join(&scope).join("catalog.json");
            let Some(c) = std::fs::read(path)
                .ok()
                .and_then(|b| serde_json::from_slice::<Catalog>(&b).ok())
                .filter(|c| c.account == scope && c.server == server)
            else {
                return Err(e);
            };
            let _ = tx.send(Event::Offline);
            (c, true)
        }
    };
    let dir = root().join(&catalog.account);
    let covers = dir.join("covers");
    std::fs::create_dir_all(&covers).map_err(|e| e.to_string())?;
    let journal = dir.join("pending.json");
    let mut pending: HashMap<String, Value> = std::fs::read(&journal)
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default();
    let mut catalog = catalog;
    let outpath = dir.join("outbox.json");
    let mut outbox = sync::Outbox::load(&outpath);
    outbox.overlay(&mut catalog);
    let info = catalog
        .items
        .iter()
        .map(|b| (b.id.clone(), (b.title.clone(), b.author.clone())))
        .collect::<HashMap<_, _>>();
    for b in &mut catalog.items {
        if let Some(p) = pending.get(&b.id) {
            if b.last > p["updated"].as_u64().unwrap_or_default() {
                pending.remove(&b.id);
                continue;
            }
            b.progress = p["data"]["progress"].as_f64().unwrap_or_default() as f32;
            if !offline
                && client
                    .api(
                        Method::PATCH,
                        &format!("/api/me/progress/{}", b.id),
                        p["data"].clone(),
                    )
                    .await
                    .is_ok()
            {
                pending.remove(&b.id);
            }
        }
    }
    if journal.exists() {
        store(&journal, &pending)?
    }
    if !offline {
        store(&dir.join("catalog.json"), &catalog)?
    }
    let ebooks:HashMap<_,_>=catalog.items.iter().filter(|b|!b.format.is_empty()).map(|b|(b.id.clone(),json!({"account":catalog.account,"id":b.id,"title":b.title,"author":b.author,"progress":b.reading}))).collect();
    if !offline && !ebooks.is_empty() {
        let ids = ebooks.keys().cloned().collect::<Vec<_>>();
        let base = dir.join("books");
        let client = client.clone();
        tokio::spawn(async move {
            let mut sent = HashMap::<String, u64>::new();
            loop {
                if let Ok(mut files) = tokio::fs::read_dir(&base).await {
                    while let Ok(Some(entry)) = files.next_entry().await {
                        let name = entry.file_name().to_string_lossy().to_string();
                        let Some(id) = name.strip_suffix(".position.json") else {
                            continue;
                        };
                        if !ids.iter().any(|key| key == id) {
                            continue;
                        }
                        let Ok(bytes) = tokio::fs::read(entry.path()).await else {
                            continue;
                        };
                        let Ok(p) = serde_json::from_slice::<Value>(&bytes) else {
                            continue;
                        };
                        let at = p["at"].as_u64().unwrap_or_default();
                        let ack = base.join(format!("{id}.ack"));
                        let previous = *sent.entry(id.into()).or_insert_with(|| {
                            std::fs::read_to_string(&ack)
                                .ok()
                                .and_then(|v| v.parse().ok())
                                .unwrap_or_default()
                        });
                        if at <= previous {
                            continue;
                        }
                        if client.api(Method::PATCH,&format!("/api/me/progress/{id}"),json!({"ebookLocation":p["ebookLocation"],"ebookProgress":p["ebookProgress"]})).await.is_ok(){sent.insert(id.into(),at);let _=tokio::fs::write(ack,at.to_string()).await;}
                    }
                }
                tokio::time::sleep(Duration::from_secs(8)).await;
            }
        });
    }

    let can_download = catalog.download;
    if tx.send(Event::Ready(catalog)).is_err() {
        return Ok(());
    }
    if let Some(rx) = images_rx {
        tokio::spawn(images(client.clone(), tx.clone(), rx, covers, offline));
    }
    let _ = outbox.flush(&client, &outpath, offline).await;
    let mut transfers =
        std::collections::VecDeque::<(String, f64, DownloadScope, PathBuf, u64, u32)>::new();
    let mut paused = false;
    let mut job: Option<tokio::task::JoinHandle<Result<()>>> = None;
    loop {
        if !paused
            && job.is_none()
            && let Some((id, t, scope, folder, limit, retries)) = transfers.front().cloned()
        {
            let client = client.clone();
            let tx = tx.clone();
            job = Some(tokio::spawn(async move {
                let mut attempt = 0;
                loop {
                    let result = download(
                        client.clone(),
                        id.clone(),
                        t,
                        scope,
                        folder.clone(),
                        limit,
                        tx.clone(),
                    )
                    .await;
                    if result.is_ok() || attempt >= retries.min(5) {
                        break result;
                    }
                    tokio::time::sleep(Duration::from_secs(1 << attempt)).await;
                    attempt += 1;
                }
            }));
        }
        let action = tokio::select! {
            result=async {job.as_mut().unwrap().await}, if job.is_some()=>{
                job=None;
                transfers.pop_front();
                let _=tx.send(Event::Transfers(transfers.iter().map(|r| r.0.clone()).collect()));
                let _=tx.send(Event::Notice(match result{
                    Ok(Ok(()))=>"Download complete".into(),
                    Ok(Err(e))=>e,
                    Err(_)=>"Download interrupted".into()
                }));
                continue;
            }
            next=commands.recv()=>match next {Some(action)=>action,None=>break}
        };
        let result: Result<()> = async {
            match action {
                Action::Bookmark(id, t, title) => {
                    outbox.bookmark(id, t, title);
                    outbox
                        .flush(&client, &outpath, offline)
                        .await
                        .map_err(|_| "Bookmark saved locally. Refresh to retry.")?;
                }
                Action::Chapters(id) => {
                    let parent = id.split('/').next().unwrap();
                    let data = client
                        .api(
                            Method::GET,
                            &format!("/api/items/{parent}?expanded=1"),
                            Value::Null,
                        )
                        .await?;
                    let media = &data["media"];
                    let chapters = if let Some((_, episode)) = id.split_once('/') {
                        media["episodes"]
                            .as_array()
                            .into_iter()
                            .flatten()
                            .find(|e| e["id"] == episode)
                            .map(|e| e["chapters"].clone())
                            .unwrap_or_default()
                    } else {
                        media["chapters"].clone()
                    };
                    let _ = tx.send(Event::Chapters(
                        id,
                        serde_json::from_value(chapters).unwrap_or_default(),
                    ));
                }
                Action::Open(i, g, id, t, f) => {
                    let result = open(&client, &id, t, f).await;
                    let _ = tx.send(Event::Opened(i, g, result));
                }
                Action::Sync(session, id, t, d, listened, close) => {
                    let data = progress(t, d);
                    let endpoint = if close { "close" } else { "sync" };
                    let result = if offline {
                        Err("Offline".into())
                    } else if session.is_empty() {
                        client
                            .api(
                                Method::PATCH,
                                &format!("/api/me/progress/{id}"),
                                data.clone(),
                            )
                            .await
                    } else {
                        client
                            .api(
                                Method::POST,
                                &format!("/api/session/{session}/{endpoint}"),
                                json!({"timeListened":listened,"currentTime":t,"duration":d}),
                            )
                            .await
                    };
                    if (session.is_empty() || result.is_err())
                        && let Some((title, author)) = info.get(&id)
                    {
                        outbox.listen(&id, title, author, t, d, listened);
                        let _ = outbox.flush(&client, &outpath, offline).await;
                    }
                    if result.is_err() {
                        pending.insert(
                            id,
                            json!({"data":data,"updated":chrono::Utc::now().timestamp_millis()}),
                        );
                        store(&journal, &pending)?;
                        if !offline {
                            return Err("Progress saved locally. Refresh to retry.".into());
                        }
                    } else if pending.remove(&id).is_some() {
                        store(&journal, &pending)?
                    }
                }
                Action::Download(id, t, scope, folder, limit, retries) => {
                    if !can_download {
                        return Err("Downloads disabled for this account".into());
                    }
                    if offline {
                        return Err("Reconnect to download".into());
                    }
                    if !transfers.iter().any(|r| {
                        r.0 == id && (r.2 == DownloadScope::Full || (r.1 == t && r.2 == scope))
                    }) {
                        transfers.push_back((id, t, scope, folder, limit, retries));
                        let _ = tx.send(Event::Transfers(
                            transfers.iter().map(|r| r.0.clone()).collect(),
                        ));
                    }
                }
                Action::Check(manual) => {
                    let tx = tx.clone();
                    tokio::spawn(async move {
                        match crate::updates::check().await {
                            Ok(Some(v)) => {
                                let _ = tx.send(Event::Update(v));
                            }
                            Ok(None) if manual => {
                                let _ = tx.send(Event::Notice("Sonora is up to date".into()));
                            }
                            Err(e) if manual => {
                                let _ = tx.send(Event::Notice(e));
                            }
                            _ => {}
                        }
                    });
                }
                Action::Update(v) => {
                    let tx = tx.clone();
                    tokio::spawn(async move {
                        let _ = tx.send(
                            match crate::updates::install(&v, |percent| {
                                let _ = tx.send(Event::UpdateProgress(percent));
                            })
                            .await
                            {
                                Ok(()) => Event::Exit,
                                Err(e) => Event::UpdateFailed(e),
                            },
                        );
                    });
                }
                Action::AdminOverview => {
                    let me = client.api(Method::GET, "/api/me", Value::Null).await?;
                    if !matches!(me["type"].as_str(), Some("admin" | "root"))
                        || me["isActive"] == false
                    {
                        return Err("Admin rights required".into());
                    }
                    let (users, online, backups) = tokio::join!(
                        client.api(Method::GET, "/api/users", Value::Null),
                        client.api(Method::GET, "/api/users/online", Value::Null),
                        client.api(Method::GET, "/api/backups", Value::Null)
                    );
                    let online = online.unwrap_or_default();
                    let _ = tx.send(Event::AdminOverview(
                        users?["users"].as_array().map_or(0, Vec::len),
                        online["usersOnline"].as_array().map_or(0, Vec::len),
                        online["openSessions"].as_array().map_or(0, Vec::len),
                        backups.unwrap_or_default()["backups"]
                            .as_array()
                            .map_or(0, Vec::len),
                    ));
                }
                Action::Admin(id) => {
                    let me = client.api(Method::GET, "/api/me", Value::Null).await?;
                    if !matches!(me["type"].as_str(), Some("admin" | "root"))
                        || me["isActive"] == false
                    {
                        return Err("Admin rights required".into());
                    }
                    let path = if id.is_empty() {
                        "/api/backups".to_owned()
                    } else if safe(&id) {
                        format!("/api/libraries/{id}/scan")
                    } else {
                        return Err("Invalid library".into());
                    };
                    client.api(Method::POST, &path, json!({})).await?;
                    let _ = tx.send(Event::Notice("Request accepted".into()));
                }
                Action::PauseDownloads(value) => {
                    paused = value;
                    if paused && let Some(task) = job.take() {
                        task.abort();
                        let _ = task.await;
                    }
                }
                Action::Cancel => {
                    if let Some(task) = job.take() {
                        task.abort();
                        let _ = task.await;
                    }
                    transfers.pop_front();
                    if transfers.is_empty() {
                        paused = false
                    }
                    let _ = tx.send(Event::Transfers(
                        transfers.iter().map(|r| r.0.clone()).collect(),
                    ));
                }
                Action::Progress(i, id, t, d, hide, pid) => {
                    if hide && safe(&pid) {
                        client
                            .api(
                                Method::GET,
                                &format!("/api/me/progress/{pid}/remove-from-continue-listening"),
                                Value::Null,
                            )
                            .await?;
                    } else if t == 0. && safe(&pid) {
                        client
                            .api(
                                Method::DELETE,
                                &format!("/api/me/progress/{pid}"),
                                Value::Null,
                            )
                            .await?;
                    } else {
                        let mut p = progress(t, d);
                        p["hideFromContinueListening"] = json!(hide);
                        client
                            .api(Method::PATCH, &format!("/api/me/progress/{id}"), p)
                            .await?;
                    }
                    let _ = tx.send(Event::Updated(i, t, hide));
                }
                Action::SaveBook(id, ext) => {
                    if !safe(&ext) || !safe(&id) || !ebooks.contains_key(&id) || !can_download {
                        return Err("Cannot download this book".into());
                    }
                    let path = dir.join("books").join(format!("{id}.{ext}"));
                    let client = client.clone();
                    let tx = tx.clone();
                    tokio::spawn(async move {
                        let result = fetch(
                            &client,
                            format!("/api/items/{id}/ebook"),
                            &path,
                            512 * 1024 * 1024,
                        )
                        .await;
                        let _ = tx.send(Event::Notice(
                            result.err().unwrap_or_else(|| "Downloaded".into()),
                        ));
                    });
                }
                Action::Read(id, ext, german) => {
                    if !safe(&ext) {
                        return Err("Unsupported ebook".into());
                    }
                    let path = dir.join("books").join(format!("{id}.{ext}"));
                    fetch(
                        &client,
                        format!("/api/items/{id}/ebook"),
                        &path,
                        512 * 1024 * 1024,
                    )
                    .await?;
                    let mut meta = ebooks.get(&id).cloned().ok_or("Missing ebook metadata")?;
                    meta["german"] = json!(german);
                    store(&path.with_extension("meta.json"), &meta)?;
                    std::process::Command::new(crate::reader_path()?)
                        .arg("--book")
                        .arg(path)
                        .spawn()
                        .map_err(|e| e.to_string())?;
                }
                Action::Write(method, path, value) => {
                    let response = client.api(method, &path, value).await?;
                    if path == "/api/playlists" && safe(&text(&response["id"])) {
                        let _ = tx.send(Event::Playlist(
                            text(&response["libraryId"]),
                            text(&response["id"]),
                        ));
                    }
                }
                Action::Review(year) => {
                    let review = client
                        .api(
                            Method::GET,
                            &format!("/api/me/stats/year/{year}"),
                            Value::Null,
                        )
                        .await
                        .unwrap_or_default();
                    let _ = tx.send(Event::Review(review));
                }
                Action::Stats => {
                    let _ = tx.send(Event::Stats(
                        client
                            .api(Method::GET, "/api/me/listening-stats", Value::Null)
                            .await?,
                    ));
                }
            }
            Ok(())
        }
        .await;
        if let Err(e) = result {
            let _ = tx.send(Event::Notice(e));
        }
    }
    Ok(())
}
pub fn start(
    tx: Sender<Event>,
    rx: UnboundedReceiver<String>,
    credentials: Option<(String, String, String, bool)>,
) -> (crate::playback::Bus, std::thread::JoinHandle<()>) {
    let (bus, actions) = tokio::sync::mpsc::unbounded_channel();
    let thread = std::thread::spawn(move || {
        let result = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .map_err(|e| e.to_string())
            .and_then(|rt| rt.block_on(work(tx.clone(), rx, actions, credentials)));
        if let Err(e) = result {
            let _ = tx.send(Event::Failed(e));
        }
    });
    (bus, thread)
}
