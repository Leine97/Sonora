//! Catalog and playback worker. Server credentials stay in the connection layer.
use crate::Result;
use reqwest::{Client, Method, Url};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{Arc, mpsc::Sender},
    time::{Duration, Instant},
};
use tokio::sync::Mutex;

#[allow(dead_code)]
mod connection {
    use super::*;
    mod vault {
        include!("../../src-tauri/src/vault.rs");
    }
    include!("../../src-tauri/src/connection.rs");

    include!("network.rs");
}
use crate::playback::{Chapter, Command as Action, DownloadScope, Source, Track};
use connection::ClientHandle;
#[path = "sync.rs"]
mod sync;
use serde_json::json;
#[derive(Default, Serialize, Deserialize, Clone)]
pub struct Item {
    pub library: String,
    pub progress_id: String,
    pub format: String,
    #[serde(default)]
    pub reading: Value,
    pub id: String,
    #[serde(default)]
    pub description: String,
    pub title: String,
    pub author: String,
    pub series: String,
    pub narrator: String,
    pub genres: Vec<String>,
    pub language: String,
    pub year: String,
    pub added: u64,
    pub last: u64,
    pub progress: f32,
    pub duration: f64,
    pub hidden: bool,
    pub cover: bool,
    pub ebook: bool,
}
pub type Groups = Vec<(String, Vec<usize>)>;
#[derive(Default, Serialize, Deserialize)]
pub struct Catalog {
    pub account: String,
    pub username: String,
    pub role: String,
    pub server: String,
    pub download: bool,
    pub playlists: HashMap<String, String>,
    pub names: Vec<(String, String)>,
    pub items: Vec<Item>,
    pub lists: HashMap<String, Groups>,
    pub libraries: usize,
    pub bookmarks: Vec<(usize, String, f64)>,
}
pub enum Event {
    Update(String),
    UpdateProgress(u32),
    UpdateFailed(String),
    Exit,
    Playlist(String, String),
    Notice(String),
    Opened(usize, u64, Result<Source>),
    Transfers(Vec<String>),
    Downloaded(String, Vec<Track>, Vec<Chapter>),
    Chapters(String, Vec<Chapter>),
    AdminOverview(usize, usize, usize, usize),
    Stats(Value),
    Review(Value),
    Offline,
    Updated(usize, f64, bool),
    Login(String),
    Cached(Catalog),
    Ready(Catalog),
    Cover(String, Option<image::RgbaImage>),
    Failed(String),
}
fn text(v: &Value) -> String {
    v.as_str().unwrap_or_default().into()
}
fn safe(s: &str) -> bool {
    !s.is_empty()
        && s.bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-_".contains(&c))
}
fn item_key(v: &Value) -> String {
    let id = v["libraryItemId"]
        .as_str()
        .or_else(|| v["id"].as_str())
        .unwrap_or_default();
    if let Some(ep) = v["episodeId"].as_str().filter(|s| safe(s)) {
        format!("{id}/{ep}")
    } else {
        id.into()
    }
}
fn episodes(row: &Value, library: &str, progress: &HashMap<String, &Value>) -> Vec<Item> {
    let id = text(&row["id"]);
    if !safe(&id) {
        return vec![];
    }
    let m = &row["media"];
    m["episodes"].as_array().into_iter().flatten().filter_map(|ep|{
 let episode=text(&ep["id"]); if !safe(&episode){return None}
 let key=format!("{id}/{episode}");
 let duration=ep["duration"].as_f64().or_else(||ep["audioFile"]["duration"].as_f64())?;
 let data=json!({"id":id,"libraryId":library,"addedAt":ep["pubDate"].as_u64().or_else(||ep["addedAt"].as_u64()),"media":{"duration":duration,"coverPath":m["coverPath"],"metadata":{"title":ep["title"],"authorName":m["metadata"]["title"],"seriesName":m["metadata"]["title"],"language":m["metadata"]["language"],"genres":m["metadata"]["genres"]}}});
 let mut item=parse(&data,progress.get(&key).copied().unwrap_or(&Value::Null))?;
 item.id=key; Some(item)
 }).collect()
}
fn parse(row: &Value, p: &Value) -> Option<Item> {
    let m = &row["media"];
    let d = &m["metadata"];
    let id = text(&row["id"]);
    if !safe(&id) || !d["title"].is_string() {
        return None;
    }
    let duration = m["duration"].as_f64().unwrap_or_default();
    let ebook = duration <= 0. && m["ebookFormat"].is_string();
    if duration <= 0. && !ebook {
        return None;
    }
    let progress = if p["isFinished"] == true {
        1.
    } else {
        p["progress"]
            .as_f64()
            .unwrap_or_else(|| p["currentTime"].as_f64().unwrap_or_default() / duration.max(1.))
            .clamp(0., 1.)
    };
    Some(Item {
        library: text(&row["libraryId"]),
        progress_id: text(&p["id"]),
        format: text(&m["ebookFormat"]),
        reading: json!({"ebookLocation":p["ebookLocation"],"ebookProgress":p["ebookProgress"],"lastUpdate":p["lastUpdate"]}),
        id,
        description: text(&d["description"]),
        title: text(&d["title"]),
        author: text(&d["authorName"]),
        series: text(&d["seriesName"]),
        narrator: text(&d["narratorName"]),
        language: text(&d["language"]),
        genres: d["genres"]
            .as_array()
            .into_iter()
            .flatten()
            .map(text)
            .collect(),
        year: d["publishedYear"]
            .as_i64()
            .map(|n| n.to_string())
            .unwrap_or_else(|| text(&d["publishedYear"])),
        added: row["addedAt"].as_u64().unwrap_or_default(),
        last: p["lastUpdate"].as_u64().unwrap_or_default(),
        duration,
        progress: progress as f32,
        hidden: p["hideFromContinueListening"] == true,
        cover: m["coverPath"].is_string(),
        ebook,
    })
}
async fn json_response(r: Result<reqwest::Response>) -> Result<Value> {
    let r = r?;
    if r.status() == 401 {
        return Err("Session expired. Refresh the installed Sonora, then retry.".into());
    }
    if !r.status().is_success() {
        return Err(format!("Audiobookshelf returned {}", r.status()));
    }
    r.json()
        .await
        .map_err(|_| "Invalid catalog response".into())
}
async fn catalog(client: &ClientHandle) -> Result<Catalog> {
    let before = Instant::now();

    let get = |p| client.clone().get(p);
    let (me, libs) = tokio::join!(get("/api/me".into()), get("/api/libraries".into()));
    let me = json_response(me).await?;
    let libs = json_response(libs).await?;
    let mut catalog = Catalog::default();
    catalog.username = text(&me["username"]);
    catalog.role = text(&me["type"]);
    catalog.server = client.server().await;
    catalog.account = client.scope(&me).await?;
    catalog.download = me["permissions"]["download"] == true;
    let progress: HashMap<_, _> = me["mediaProgress"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|p| (item_key(p), p))
        .collect();
    let mut ids = vec![];
    let mut lists = Vec::new();
    for lib in libs["libraries"].as_array().ok_or("No libraries")? {
        let id = text(&lib["id"]);
        if !safe(&id) {
            continue;
        }
        catalog.names.push((text(&lib["name"]), id.clone()));
        ids.push(id.clone());
        catalog.libraries += 1;
        let mut count = 0;
        for page in 0..1000 {
            let items = get(format!(
                "/api/libraries/{id}/items?limit=500&page={page}&sort=media.metadata.title&minified=1"
            ));
            let response = if page == 0 {
                // Overlap the two index requests with the first page. Keep
                // pagination ordered and cap concurrency at three per client.
                let fetch = |path: String| async move { json_response(get(path).await).await };
                let (items, playlists, collections) = tokio::join!(
                    items,
                    fetch(format!("/api/libraries/{id}/playlists")),
                    fetch(format!("/api/libraries/{id}/collections"))
                );
                lists.push((id.clone(), playlists, collections));
                items
            } else {
                items.await
            };
            let data = json_response(response).await?;
            let rows = data["results"].as_array().ok_or("Invalid library")?;
            for row in rows {
                if lib["mediaType"] == "podcast" || row["mediaType"] == "podcast" {
                    let key = text(&row["id"]);
                    if !safe(&key) {
                        continue;
                    }
                    if row["media"]["episodes"].is_array() {
                        catalog.items.extend(episodes(row, &id, &progress));
                    } else if let Ok(expanded) =
                        json_response(get(format!("/api/items/{key}?expanded=1")).await).await
                    {
                        catalog.items.extend(episodes(&expanded, &id, &progress));
                    }
                    continue;
                }
                if let Some(mut item) = parse(
                    row,
                    progress
                        .get(&text(&row["id"]))
                        .copied()
                        .unwrap_or(&Value::Null),
                ) {
                    item.library = id.clone();
                    catalog.items.push(item)
                }
            }
            count += rows.len();
            if rows.is_empty() || count >= data["total"].as_u64().unwrap_or_default() as usize {
                break;
            }
        }
    }
    let keys: Vec<_> = catalog.items.iter().map(|b| b.id.clone()).collect();
    let index: HashMap<_, _> = keys
        .iter()
        .enumerate()
        .map(|(i, k)| (k.clone(), i))
        .collect();
    for mark in me["bookmarks"].as_array().into_iter().flatten() {
        if let Some(&id) = index.get(&text(&mark["libraryItemId"])) {
            catalog.bookmarks.push((
                id,
                text(&mark["title"]),
                mark["time"].as_f64().unwrap_or_default(),
            ));
        }
    }
    for (id, playlists, collections) in lists {
        for (kind, response) in [("Playlists", playlists), ("Collections", collections)] {
            if let Ok(data) = response {
                for group in data["results"].as_array().into_iter().flatten() {
                    if kind == "Playlists" && group["name"] == "Fav" && safe(&text(&group["id"])) {
                        catalog.playlists.insert(id.clone(), text(&group["id"]));
                    }
                    let members = group[if kind == "Collections" {
                        "books"
                    } else {
                        "items"
                    }]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|b| index.get(&item_key(b)).copied())
                    .collect();
                    catalog
                        .lists
                        .entry(kind.into())
                        .or_default()
                        .push((text(&group["name"]), members));
                }
            }
        }
    }
    eprintln!(
        "Loaded {} books in {} libraries, {} in progress in {} ms",
        keys.len(),
        ids.len(),
        catalog
            .items
            .iter()
            .filter(|b| !b.hidden && b.progress > 0. && b.progress < 1.)
            .count(),
        before.elapsed().as_millis()
    );
    Ok(catalog)
}
include!("worker.rs");
async fn images(
    client: ClientHandle,
    tx: Sender<Event>,
    mut rx: tokio::sync::mpsc::UnboundedReceiver<String>,
    dir: PathBuf,
    offline: bool,
) -> Result<()> {
    let get = |p| client.clone().get(p);
    let permits = Arc::new(tokio::sync::Semaphore::new(4));
    while let Some(key) = rx.recv().await {
        let id = key.as_str();
        let permit = permits.clone().acquire_owned().await.unwrap();
        let id = id.split('/').next().unwrap();
        if !safe(id) {
            continue;
        }
        let path = dir.join(format!("{id}.jpg"));
        let req = get(format!("/api/items/{id}/cover?width=320"));
        let tx = tx.clone();
        tokio::spawn(async move {
            let _permit = permit;
            let pixels = async {
                let bytes = if let Ok(bytes) = tokio::fs::read(&path).await {
                    bytes
                } else {
                    if offline {
                        return None;
                    }
                    let mut r = req.await.ok()?;
                    if !r.status().is_success() {
                        eprintln!("Cover request failed {}", r.status());
                        return None;
                    }
                    let mut bytes = Vec::new();
                    while let Some(chunk) = r.chunk().await.ok()? {
                        if bytes.len() + chunk.len() > 4_000_000 {
                            return None;
                        }
                        bytes.extend_from_slice(&chunk)
                    }
                    let _ = tokio::fs::write(&path, &bytes).await;
                    bytes
                };
                tokio::task::spawn_blocking(move || {
                    let mut reader = image::ImageReader::new(std::io::Cursor::new(bytes))
                        .with_guessed_format()
                        .ok()?;
                    let mut limits = image::Limits::default();
                    limits.max_image_width = Some(4096);
                    limits.max_image_height = Some(4096);
                    limits.max_alloc = Some(32 * 1024 * 1024);
                    reader.limits(limits);
                    Some(
                        reader
                            .decode()
                            .map_err(|e| eprintln!("Cover decode failed {e}"))
                            .ok()?
                            .thumbnail(320, 320)
                            .into_rgba8(),
                    )
                })
                .await
                .ok()?
            }
            .await;
            let _ = tx.send(Event::Cover(key, pixels));
        });
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::playback::track_index;
    use axum::{Json, Router, extract::Request, http::StatusCode, response::IntoResponse};
    #[test]
    fn download_windows_follow_files_or_chapters() {
        let tracks: Vec<_> = (0..10)
            .map(|i| Track {
                start_offset: i as f64 * 10.,
                duration: 10.,
                ..Default::default()
            })
            .collect();
        let chapters: Vec<_> = (0..20)
            .map(|i| Chapter {
                start: i as f64 * 5.,
                end: i as f64 * 5. + 5.,
                ..Default::default()
            })
            .collect();
        use DownloadScope::*;
        let starts = |at, scope| {
            selected_tracks(&tracks, &chapters, at, scope)
                .iter()
                .map(|t| t.start_offset as i32)
                .collect::<Vec<_>>()
        };
        assert_eq!(starts(20., NextFile), [20, 30]);
        assert_eq!(starts(99., NextFile), [90]);
        assert_eq!(starts(22., FiveAhead), [20, 30, 40]);
        assert_eq!(selected_tracks(&tracks, &[], 22., FiveAhead).len(), 6);
        assert_eq!(starts(22., Full).len(), 10);
        assert_eq!(starts(22., Until(40.)), [20, 30]);
    }
    #[test]
    fn metadata_and_track_boundaries() {
        let data = json!({"id":"b","media":{"duration":90,"metadata":{"title":"B"}}});
        let item = parse(&data, &json!({"currentTime":45})).unwrap();
        assert_eq!(item.progress, 0.5);
        assert_eq!(
            parse(&data, &json!({"isFinished":true})).unwrap().progress,
            1.
        );
        let tracks = vec![
            Track {
                duration: 20.,
                ..Default::default()
            },
            Track {
                start_offset: 20.,
                duration: 10.,
                ..Default::default()
            },
        ];
        assert_eq!(track_index(&tracks, 0.), Some(0));
        assert_eq!(track_index(&tracks, 20.), Some(1));
        assert_eq!(track_index(&tracks, 30.), None);
        assert_eq!(track_index(&tracks[1..], 19.), None);
    }
    #[tokio::test(flavor = "current_thread")]
    async fn isolated_audiobookshelf() {
        let seen = Arc::new(std::sync::Mutex::new(Vec::new()));
        let events = seen.clone();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let hold = Arc::new(tokio::sync::Semaphore::new(0));
        let delay = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let gate = hold.clone();
        let slow = delay.clone();
        let router = Router::new().fallback(move |req: Request| {
 let gate=gate.clone();
 let slow=slow.clone();
 let log=events.clone();
 async move{
 let path=req.uri().path().to_owned();
 if path=="/api/me" && slow.load(std::sync::atomic::Ordering::SeqCst){
     gate.acquire().await.unwrap().forget();
 }
 let method=req.method().clone();
 log.lock().unwrap().push(format!("{method} {path}"));
 let track=json!({"contentUrl":"/api/items/book/file/1","startOffset":0,"duration":60});
 let data = match path.as_str() {
 "/api/session/local-all"=>{
 let body:Value=serde_json::from_slice(&axum::body::to_bytes(req.into_body(),65536).await.unwrap()).unwrap();
 json!({"results":[{"id":body["sessions"][0]["id"],"success":true}]})
 },
 "/login"=>json!({"user":{"accessToken":"fixture"}}),
 "/api/me"=>json!({"id":"account","username":"fixture","permissions":{"download":true},"mediaProgress":[{"libraryItemId":"book","progress":0.5}]}),
 "/api/libraries"=>json!({"libraries":[{"id":"one","name":"Audiobooks"}]}),
 "/api/libraries/one/items"=>json!({"total":1,"results":[{"id":"book","media":{"duration":60,"metadata":{"title":"A fixture"}}}]}),
 "/api/items/book/play"=>json!({"id":"session","audioTracks":[track],"chapters":[{"start":0,"end":60,"title":"Test"}]}),
 "/api/items/second"=>json!({"media":{"tracks":[{"contentUrl":"/api/items/second/file/1","startOffset":0,"duration":60}]}}),
 "/api/items/second/file/1/download"=>return "efgh".into_response(),
 "/api/items/book"=>json!({"media":{"tracks":[track]}}),
 "/api/items/book/file/1"=>{assert_eq!(req.headers()["range"],"bytes=1-");return (StatusCode::PARTIAL_CONTENT,[("content-range","bytes 1-3/4")], "bcd").into_response()},
 "/api/items/book/file/1/download"=>return "abcd".into_response(),
 "/api/libraries/one/playlists"|"/api/libraries/one/collections"=>json!({"results":[]}),
 "/api/session/session/close"|"/api/me/progress/book"|"/api/me/item/book/bookmark"=>json!({}),
 _=>return StatusCode::NOT_FOUND.into_response()
 };
 Json(data).into_response()
 }
 });
        let restart = router.clone();
        let task = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        let client = ClientHandle::connect(Some((
            format!("http://{address}"),
            "fixture".into(),
            "demo".into(),
            true,
        )))
        .await
        .unwrap();
        let c = catalog(&client).await.unwrap();
        assert_eq!(c.items.len(), 1);
        assert_eq!(c.items[0].progress, 0.5);
        // The catalog must reach the UI while /me is still blocked. A fresh
        // response must then replace stale progress before queued actions run.
        let mut cached: Catalog =
            serde_json::from_value(serde_json::to_value(&c).unwrap()).unwrap();
        cached.items[0].progress = 0.25;
        let dir = root().join(&c.account);
        std::fs::create_dir_all(&dir).unwrap();
        store(&dir.join("catalog.json"), &cached).unwrap();
        delay.store(true, std::sync::atomic::Ordering::SeqCst);
        let (tx, rx) = std::sync::mpsc::channel();
        let (_img, images) = tokio::sync::mpsc::unbounded_channel();
        let (bus, actions) = tokio::sync::mpsc::unbounded_channel();
        drop(bus);
        let refresh = work(tx, images, actions, None);
        tokio::pin!(refresh);
        assert!(
            tokio::time::timeout(Duration::from_millis(150), &mut refresh)
                .await
                .is_err()
        );
        let Event::Cached(early) = rx.try_recv().expect("expected cached home before /me") else {
            panic!("missing cached home")
        };
        assert_eq!(early.items[0].progress, 0.25);
        assert!(rx.try_recv().is_err());
        hold.add_permits(1);
        refresh.await.unwrap();
        delay.store(false, std::sync::atomic::Ordering::SeqCst);
        let Event::Ready(fresh) = rx.try_recv().unwrap() else {
            panic!("no refresh")
        };
        assert_eq!(fresh.items[0].progress, 0.5);
        assert!(!seen.lock().unwrap().iter().any(|e| e.ends_with("/play")));
        assert!(client.source("https://example.com/file/1").is_err());
        let s = open(&client, "book", 30., false).await.unwrap();
        assert_eq!(s.chapters[0].title, "Test");
        let response = Client::new()
            .get(&s.tracks[0].content_url)
            .header("Range", "bytes=1-")
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), 206);
        assert_eq!(response.text().await.unwrap(), "bcd");
        let (tx, rx) = std::sync::mpsc::channel();
        let folder = root().join("test-audio");
        download(
            client,
            "book".into(),
            0.,
            DownloadScope::Full,
            folder.clone(),
            1_000,
            tx,
        )
        .await
        .unwrap();
        assert!(matches!(rx.try_recv(), Ok(Event::Downloaded(_, _, _))));
        assert_eq!(
            std::fs::read(folder.join(digest("/api/items/book/file/1"))).unwrap(),
            b"abcd"
        );
        let (tx, transfers) = std::sync::mpsc::channel();
        let (_img, images) = tokio::sync::mpsc::unbounded_channel();
        let (bus, actions) = tokio::sync::mpsc::unbounded_channel();
        let queue_dir = root().join("queued");
        bus.send(Action::PauseDownloads(true)).unwrap();
        for key in ["book", "second"] {
            bus.send(Action::Download(
                key.into(),
                0.,
                DownloadScope::Full,
                queue_dir.clone(),
                1000,
                0,
            ))
            .unwrap();
        }
        bus.send(Action::PauseDownloads(false)).unwrap();
        let receipt = async move {
            let mut ids = Vec::new();
            while ids.len() < 2 {
                while let Ok(event) = transfers.try_recv() {
                    if let Event::Downloaded(id, _, _) = event {
                        ids.push(id)
                    }
                }
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
            drop(bus);
            ids
        };
        let (done, ids) = tokio::time::timeout(Duration::from_secs(8), async {
            tokio::join!(work(tx, images, actions, None), receipt)
        })
        .await
        .unwrap();
        done.unwrap();
        assert_eq!(ids, ["book", "second"]);
        assert_eq!(
            std::fs::read(queue_dir.join(digest("/api/items/second/file/1"))).unwrap(),
            b"efgh"
        );
        let (tx, _keep) = std::sync::mpsc::channel();
        let (_img, images) = tokio::sync::mpsc::unbounded_channel();
        let (bus, actions) = tokio::sync::mpsc::unbounded_channel();
        bus.send(Action::Sync(
            "session".into(),
            "book".into(),
            31.,
            60.,
            1.,
            true,
        ))
        .unwrap();
        bus.send(Action::Sync(
            String::new(),
            "book".into(),
            32.,
            60.,
            1.,
            false,
        ))
        .unwrap();
        for title in ["fixture", "renamed"] {
            bus.send(Action::Bookmark("book".into(), 32, Some(title.into())))
                .unwrap();
        }
        drop(bus);
        work(tx, images, actions, None).await.unwrap();
        for path in [
            "POST /api/session/session/close",
            "PATCH /api/me/progress/book",
            "POST /api/me/item/book/bookmark",
            "PATCH /api/me/item/book/bookmark",
        ] {
            assert!(seen.lock().unwrap().iter().any(|p| p == path), "{path}")
        }
        task.abort();
        let _ = task.await;
        let (tx, rx) = std::sync::mpsc::channel();
        let (_img, images) = tokio::sync::mpsc::unbounded_channel();
        let (bus, actions) = tokio::sync::mpsc::unbounded_channel();
        bus.send(Action::Sync(
            String::new(),
            "book".into(),
            40.,
            60.,
            8.,
            false,
        ))
        .unwrap();
        bus.send(Action::Bookmark(
            "book".into(),
            40,
            Some("Offline note".into()),
        ))
        .unwrap();
        drop(bus);
        work(tx, images, actions, None).await.unwrap();
        assert!(matches!(rx.try_recv(), Ok(Event::Cached(_))));
        assert!(matches!(rx.try_recv(), Ok(Event::Offline)));
        assert!(matches!(rx.try_recv(), Ok(Event::Ready(_))));
        let dir = root().join(&c.account);
        assert!(dir.join("pending.json").is_file());
        let listener = tokio::net::TcpListener::bind(address).await.unwrap();
        let task = tokio::spawn(async move { axum::serve(listener, restart).await.unwrap() });
        let (tx, rx) = std::sync::mpsc::channel();
        let (_img, images) = tokio::sync::mpsc::unbounded_channel();
        let (bus, actions) = tokio::sync::mpsc::unbounded_channel();
        drop(bus);
        work(tx, images, actions, None).await.unwrap();
        assert!(matches!(rx.try_recv(), Ok(Event::Cached(_))));
        let Event::Ready(resumed) = rx.try_recv().unwrap() else {
            panic!("No catalog on reconnect")
        };
        assert!((resumed.items[0].progress - 2. / 3.).abs() < 0.001);
        assert_eq!(resumed.bookmarks[0].1, "Offline note");
        let journal: Value =
            serde_json::from_slice(&std::fs::read(dir.join("outbox.json")).unwrap()).unwrap();
        assert_eq!(journal, json!({"marks":[],"sessions":[]}));
        assert_eq!(
            std::fs::read_to_string(dir.join("pending.json")).unwrap(),
            "{}"
        );
        task.abort();
    }
}
