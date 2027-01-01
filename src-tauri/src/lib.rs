mod admin;
mod artwork;
mod downloads;
#[cfg(target_os = "android")]
mod phone;
mod storage;
#[cfg(windows)]
mod taskbar;
mod updates;
#[cfg(windows)]
mod vault;
#[cfg(windows)]
mod windows_audio;
use axum::{
    Router,
    body::Body,
    extract::State,
    http::{HeaderMap, StatusCode, Uri},
    response::{IntoResponse, Response},
    routing::get,
};
#[cfg(target_os = "android")]
use phone as vault;
use reqwest::{Client, Method, Url};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{path::PathBuf, sync::Arc, time::Duration};
use tauri::Manager;
use tokio::sync::Mutex;
use uuid::Uuid;

type Result<T> = std::result::Result<T, String>;
#[derive(Clone, Serialize, Deserialize, Default)]
struct Login {
    #[serde(skip)]
    folder: PathBuf,
    #[serde(default)]
    scope: String,
    #[serde(default)]
    username: String,
    #[serde(default)]
    download: bool,
    server: String,
    access: String,
    refresh: String,
    #[serde(skip)]
    remember: bool,
}
struct Backend {
    fixture: bool,
    proposal: Mutex<Option<(String, PathBuf)>>,
    transfer: Mutex<()>,
    http: Client,
    login: Mutex<Login>,
    file: PathBuf,
    media: String,
    secret: String,
}
type Shared = Arc<Backend>;

fn server_url(input: &str) -> Result<String> {
    let url =
        Url::parse(input.trim()).map_err(|_| "Enter the full server URL, including https://")?;
    if !matches!(url.scheme(), "http" | "https")
        || !url.has_host()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(
            "Use an HTTP or HTTPS server address without credentials or query parameters.".into(),
        );
    }
    Ok(url.as_str().trim_end_matches('/').to_owned())
}
fn error(e: reqwest::Error) -> String {
    e.without_url().to_string()
}
async fn decode(r: reqwest::Response) -> Result<Value> {
    let status = r.status();
    if status == 401 {
        return Err("Sign in again or check your credentials.".into());
    }
    if !status.is_success() {
        return Err(format!("Audiobookshelf returned {status}"));
    }
    let bytes = r.bytes().await.map_err(error)?;
    if bytes.is_empty() || bytes == "OK" {
        return Ok(Value::Null);
    }
    serde_json::from_slice(&bytes).map_err(|_| {
        "Expected Audiobookshelf data. Check your server address and reverse proxy.".into()
    })
}
impl Backend {
    async fn authenticate(&self, login: &mut Login, password: Option<Value>) -> Result<()> {
        let request = if let Some(body) = password {
            self.http
                .post(format!("{}/login", login.server))
                .header("x-return-tokens", "true")
                .json(&body)
        } else {
            self.http
                .post(format!("{}/auth/refresh", login.server))
                .header("x-refresh-token", &login.refresh)
        };
        let data = decode(
            request
                .timeout(Duration::from_secs(22))
                .send()
                .await
                .map_err(error)?,
        )
        .await?;
        let user = &data["user"];
        login.access = user["accessToken"]
            .as_str()
            .or_else(|| user["token"].as_str())
            .ok_or("Server did not return an access token.")?
            .into();
        login.refresh = user["refreshToken"].as_str().unwrap_or_default().into();
        if login.remember {
            vault::save(&self.file, login)?
        }
        Ok(())
    }
    async fn request(
        &self,
        method: Method,
        path: &str,
        body: &Value,
        range: Option<&str>,
        media: bool,
    ) -> Result<reqwest::Response> {
        let mut credentials = self.login.lock().await.clone();
        if credentials.access.is_empty() {
            return Err("Please sign in.".into());
        }
        for attempt in 0..2 {
            let mut req = self
                .http
                .request(method.clone(), format!("{}{path}", credentials.server))
                .bearer_auth(&credentials.access);
            if let Some(value) = range {
                req = req.header("range", value)
            }
            if !body.is_null() {
                req = req.json(body)
            }
            if !media {
                req = req.timeout(Duration::from_secs(60))
            }
            let response = req.send().await.map_err(error)?;
            if response.status() != 401 || attempt == 1 || credentials.refresh.is_empty() {
                return Ok(response);
            }
            // Only one request may rotate a refresh token at a time.
            let mut current = self.login.lock().await;
            if current.server != credentials.server || current.scope != credentials.scope {
                return Err("Account changed".into());
            }
            if current.access == credentials.access {
                self.authenticate(&mut current, None).await?
            }
            credentials = current.clone();
        }
        unreachable!()
    }
    async fn api(&self, method: Method, path: &str, body: &Value) -> Result<Value> {
        decode(self.request(method, path, body, None, false).await?).await
    }
}
#[tauri::command]
async fn connect(
    state: tauri::State<'_, Shared>,
    server: String,
    username: String,
    password: String,
    remember: bool,
    reconnect_scope: Option<String>,
) -> Result<Value> {
    let mut login = if server.is_empty() {
        if !state.file.exists() {
            return Ok(Value::Null);
        }
        vault::load(&state.file)?
    } else {
        let mut login = Login {
            server: server_url(&server)?,
            remember,
            ..Default::default()
        };
        state
            .authenticate(
                &mut login,
                Some(json!({"username":username,"password":password})),
            )
            .await?;
        if !remember && state.file.exists() {
            std::fs::remove_file(&state.file).map_err(|e| e.to_string())?
        }
        login
    };
    login.remember = remember;
    let url = login.server.clone();
    {
        let mut current = state.login.lock().await;
        if let Some(scope) = &reconnect_scope {
            if scope.is_empty()
                || current.scope != *scope
                || login.scope != *scope
                || !server.is_empty()
            {
                return Err("Account changed".into());
            }
            // The folder is runtime-only and is never serialized with credentials.
            // A failed reconnect must leave downloaded files readable.
            login.folder = current.folder.clone();
            login.download = false;
        }
        *current = login;
    }
    let client = state.inner().clone();
    let user_task = tauri::async_runtime::spawn(async move {
        client.api(Method::GET, "/api/me", &Value::Null).await
    });
    let libs = state.api(Method::GET, "/api/libraries", &Value::Null).await;
    let user = user_task.await.map_err(|e| e.to_string())??;
    let libs = libs?;
    let mut account = state.login.lock().await;
    let username = user["username"].as_str().ok_or("Missing username")?;
    let scope = downloads::digest(&format!(
        "{}|{}",
        url,
        user["id"].as_str().unwrap_or(username)
    ));
    if account.server != url || reconnect_scope.is_some_and(|s| s != scope || account.scope != s) {
        return Err("Account changed".into());
    }
    account.username = username.into();
    account.scope = scope;
    account.folder = storage::load(&state.file, &account.scope)?;
    account.download = user["permissions"]["download"] == true;
    if account.remember {
        vault::save(&state.file, &account)?
    }
    Ok(
        json!({"server":url,"media":state.media,"libraries":libs["libraries"],"initialUser":{"username":user["username"],"mediaProgress":user["mediaProgress"],"bookmarks":user["bookmarks"]},"username":account.username,"role":user["type"],"scope":account.scope,"download":account.download}),
    )
}
#[tauri::command]
async fn offline(state: tauri::State<'_, Shared>) -> Result<Value> {
    let mut login = vault::load(&state.file)?;
    if login.scope.is_empty() {
        return Err("Sign in online before using downloads.".into());
    }
    let data = json!({"server":login.server,"username":login.username,"scope":login.scope,"media":state.media,"offline":true,"libraries":[{"name":"On this PC","id":"offline","mediaType":"book"}]});
    login.folder = storage::load(&state.file, &login.scope)?;
    login.access.clear();
    login.refresh.clear();
    login.download = false;
    *state.login.lock().await = login;
    Ok(data)
}
#[tauri::command]
async fn disconnect(app: tauri::AppHandle, state: tauri::State<'_, Shared>) -> Result<()> {
    admin::close(&app);
    downloads::cancel_download();
    let login = std::mem::take(&mut *state.login.lock().await);
    if state.file.exists() {
        std::fs::remove_file(&state.file).map_err(|e| e.to_string())?
    }
    if !login.refresh.is_empty() {
        let _ = state
            .http
            .post(format!("{}/logout", login.server))
            .bearer_auth(login.access)
            .header("x-refresh-token", login.refresh)
            .timeout(Duration::from_secs(4))
            .send()
            .await;
    }
    Ok(())
}
#[tauri::command]
async fn api(
    state: tauri::State<'_, Shared>,
    method: String,
    path: String,
    body: Value,
) -> Result<Value> {
    if !path.starts_with("/api/") || path.contains("..") || path.contains(['\\', '#', '%']) {
        return Err("Invalid API path".into());
    }
    let verb = method.parse::<Method>().map_err(|e| e.to_string())?;
    let parts = path.split('/').collect::<Vec<_>>();
    let valid = match (method.as_str(), parts.as_slice()) {
        ("GET", ["", "api", "me", "stats", "year", year]) => {
            year.len() == 4 && year.bytes().all(|c| c.is_ascii_digit())
        }
        (
            "GET",
            ["", "api", "me"]
            | ["", "api", "me", "listening-stats"]
            | ["", "api", "me", "progress", _]
            | ["", "api", "me", "progress", _, _]
            | [
                "",
                "api",
                "libraries",
                _,
                "collections" | "playlists" | "filterdata",
            ],
        ) => true,
        (
            "POST",
            ["", "api", "playlists"]
            | ["", "api", "playlists", _, "batch", "add" | "remove"]
            | ["", "api", "session", "local-all"]
            | ["", "api", "items", _, "play"]
            | ["", "api", "items", _, "play", _]
            | ["", "api", "session", _, "sync" | "close"]
            | ["", "api", "me", "item", _, "bookmark"],
        ) => true,
        (
            "PATCH",
            ["", "api", "me", "item", _, "bookmark"]
            | ["", "api", "me", "progress", _]
            | ["", "api", "me", "progress", _, _],
        ) => true,
        (
            "DELETE",
            ["", "api", "me", "progress", _] | ["", "api", "me", "item", _, "bookmark", _],
        ) => true,
        _ => false,
    };
    if !valid || !parts[1..].iter().all(|s| safe_id(s)) {
        return Err("Unsupported player request".into());
    }
    let mut data = state.api(verb, &path, &body).await?;
    if path.ends_with("/collections") || path.ends_with("/playlists") {
        if let Some(groups) = data["results"].as_array_mut() {
            for g in groups {
                for field in ["books", "items"] {
                    if let Some(list) = g[field].as_array_mut() {
                        for row in list {
                            if let Some(obj) = row.as_object_mut() {
                                obj.retain(|k, _| {
                                    matches!(k.as_str(), "id" | "episodeId" | "libraryItemId")
                                })
                            }
                        }
                    }
                }
            }
        }
    }
    if let Some(map) = data.as_object_mut() {
        for k in ["token", "accessToken", "refreshToken"] {
            map.remove(k);
        }
    }
    Ok(data)
}
fn compact_item(row: &mut Value) {
    if let Some(m) = row.as_object_mut() {
        m.retain(|name, _| {
            matches!(
                name.as_str(),
                "media" | "id" | "addedAt" | "updatedAt" | "mediaType" | "libraryId"
            )
        })
    }
    if let Some(m) = row["media"].as_object_mut() {
        if let Some(Value::Array(files)) = m.remove("audioFiles") {
            let durations = files
                .iter()
                .filter(|f| f["exclude"] != true && f["isInvalid"] != true)
                .filter_map(|f| f["duration"].as_f64())
                .collect::<Vec<_>>();
            m.entry("duration")
                .or_insert(json!(durations.iter().sum::<f64>()));
            m.entry("numTracks").or_insert(json!(durations.len()));
        }
        m.retain(|name, _| {
            matches!(
                name.as_str(),
                "metadata"
                    | "duration"
                    | "numTracks"
                    | "numEpisodes"
                    | "tags"
                    | "coverPath"
                    | "ebookFormat"
                    | "ebookFile"
                    | "tracks"
                    | "chapters"
                    | "episodes"
            )
        })
    }

    let media = &mut row["media"];
    if let Some(file) = media["ebookFile"].as_object_mut() {
        file.retain(|k, _| k == "ebookFormat");
    }
    if let Some(tracks) = media["tracks"].as_array_mut() {
        for t in tracks {
            compact_track(t)
        }
    }
    if let Some(episodes) = media["episodes"].as_array_mut() {
        for ep in episodes {
            if let Some(obj) = ep.as_object_mut() {
                obj.retain(|k, _| {
                    matches!(
                        k.as_str(),
                        "id" | "title"
                            | "duration"
                            | "audioTrack"
                            | "description"
                            | "chapters"
                            | "addedAt"
                            | "pubDate"
                    )
                });
                if let Some(track) = obj.get_mut("audioTrack") {
                    compact_track(track)
                }
            }
        }
    }
}
fn compact_track(track: &mut Value) {
    if let Some(obj) = track.as_object_mut() {
        obj.retain(|k, _| {
            matches!(
                k.as_str(),
                "contentUrl" | "startOffset" | "duration" | "mimeType" | "title"
            )
        })
    }
}
async fn expanded(state: &Backend, ids: &[String]) -> Result<Vec<Value>> {
    let mut batch = state
        .api(
            Method::POST,
            "/api/items/batch/get",
            &json!({"libraryItemIds":ids}),
        )
        .await?;
    let rows = batch["libraryItems"]
        .as_array_mut()
        .ok_or("Invalid details response")?;
    for row in rows.iter_mut() {
        compact_item(row)
    }
    Ok(std::mem::take(rows))
}
#[tauri::command]
async fn item_details(state: tauri::State<'_, Shared>, id: String) -> Result<Value> {
    if !safe_id(&id) {
        return Err("Invalid title".into());
    }
    expanded(&state, &[id])
        .await?
        .pop()
        .ok_or("No details returned for this title.".into())
}
#[tauri::command]
async fn catalog(state: tauri::State<'_, Shared>, id: String, page: u32) -> Result<Value> {
    if !safe_id(&id) {
        return Err("Invalid library".into());
    }
    let path = format!(
        "/api/libraries/{id}/items?limit=500&page={page}&sort=media.metadata.title&minified=1"
    );
    let mut data = state.api(Method::GET, &path, &Value::Null).await?;
    let total = data["total"].as_u64().unwrap_or_default();
    let rows = data["results"]
        .as_array_mut()
        .ok_or("Unexpected library response")?;
    // Only podcasts need episodes to populate the library. Some old servers
    // also omit both duration and files for books in the compact response.
    let mut missing = Vec::new();
    for row in rows.iter_mut() {
        compact_item(row);
        let m = &row["media"];
        if (row["mediaType"] == "podcast" && m["episodes"].is_null())
            || (row["mediaType"] != "podcast" && m["duration"].is_null() && m["numTracks"] != 0)
        {
            if let Some(id) = row["id"].as_str() {
                missing.push(id.to_owned())
            }
        }
    }
    if !missing.is_empty() {
        let mut details = std::collections::HashMap::new();
        for chunk in missing.chunks(32) {
            for row in expanded(&state, chunk).await? {
                details.insert(row["id"].as_str().unwrap_or_default().to_owned(), row);
            }
        }
        for row in rows.iter_mut() {
            if let Some(item) = details.remove(row["id"].as_str().unwrap_or_default()) {
                *row = item
            }
        }
    }
    let mut result = json!({"total":total});
    result["results"] = data["results"].take();
    Ok(result)
}
fn safe_id(s: &str) -> bool {
    !s.is_empty()
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b))
}
fn allowed(path: &str) -> bool {
    match path.split('/').collect::<Vec<_>>().as_slice() {
        ["", "api", "items", id, "cover" | "ebook"] => safe_id(id),
        ["", "api", "items", id, "file", ino] => safe_id(id) && safe_id(ino),
        ["", "hls", id, file] => safe_id(id) && file.split('.').all(safe_id),
        _ => false,
    }
}
// WebView media elements need byte ranges. Keep ABS tokens out of URLs and the renderer.
async fn stream(State(state): State<Shared>, uri: Uri, headers: HeaderMap) -> Response {
    let Some(path) = uri.path().strip_prefix(&state.secret) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    #[cfg(windows)]
    if let Some(n) = path
        .strip_prefix("/sample/")
        .and_then(|s| s.parse::<usize>().ok())
    {
        return windows_audio::sample(n, &headers);
    }
    if !allowed(path) {
        return StatusCode::NOT_FOUND.into_response();
    }
    if path.contains("/file/") || path.ends_with("/cover") {
        if let Some(response) = downloads::local(&state, path, &headers).await {
            return response;
        }
    }
    let target = if path.ends_with("/cover") {
        if uri.query() == Some("raw=1") {
            format!("{path}?raw=1")
        } else {
            format!("{path}?width=600")
        }
    } else {
        path.to_owned()
    };
    let range = headers.get("range").and_then(|v| v.to_str().ok());
    let cover = if path.ends_with("/cover") && range.is_none() {
        let login = state.login.lock().await;
        (login.remember && !login.scope.is_empty() && !login.access.is_empty())
            .then(|| login.scope.clone())
    } else {
        None
    };
    let artwork = cover
        .as_ref()
        .map(|scope| artwork::Artwork::new(&state.file.with_file_name("artwork"), scope, &target));
    if let Some(cache) = &artwork {
        if let Some(hit) = cache.hit().await {
            return hit;
        }
    }
    let Ok(r) = state
        .request(Method::GET, &target, &Value::Null, range, true)
        .await
    else {
        return StatusCode::BAD_GATEWAY.into_response();
    };
    if let (Some(cache), Some(scope)) = (artwork, cover) {
        if state.login.lock().await.scope == scope {
            return cache.response(r).await;
        }
    }
    #[cfg(windows)]
    if path.ends_with(".m3u8") && r.status().is_success() {
        return windows_audio::playlist(r, path).await;
    }
    let mut builder = Response::builder()
        .status(r.status())
        .header("access-control-allow-origin", "*")
        .header("access-control-expose-headers", "content-range")
        .header("cache-control", "private, no-store")
        .header("content-security-policy", "default-src 'none'");
    for key in [
        "content-type",
        "content-length",
        "content-range",
        "accept-ranges",
    ] {
        if let Some(value) = r.headers().get(key) {
            builder = builder.header(key, value)
        }
    }
    builder.body(Body::from_stream(r.bytes_stream())).unwrap()
}
#[tauri::command]
fn reader_lookup(kind: String, text: String, german: bool) -> Result<()> {
    let lang = if german { "de" } else { "en" };
    let mut url = match kind.as_str() {
        "wiki" => Url::parse(&format!("https://{lang}.wikipedia.org/wiki/Special:Search")),
        "define" => Url::parse(&format!(
            "https://{lang}.wiktionary.org/wiki/Special:Search"
        )),
        "translate" => Url::parse("https://translate.google.com/"),
        _ => return Err("Unknown lookup".into()),
    }
    .map_err(|e| e.to_string())?;
    if text.len() > 4000 {
        return Err("Selection too long".into());
    }
    if kind == "translate" {
        url.query_pairs_mut()
            .append_pair("sl", "auto")
            .append_pair("tl", lang)
            .append_pair("text", &text);
    } else {
        url.query_pairs_mut().append_pair("search", &text);
    }
    browse(url.as_str())
}
#[tauri::command]
fn open_project(source: bool) -> Result<()> {
    let url = if source {
        concat!(
            "https://github.com/Leine97/Sonora/tree/v",
            env!("CARGO_PKG_VERSION")
        )
    } else {
        "https://github.com/Leine97/Sonora"
    };
    browse(url)
}
fn browse(url: &str) -> Result<()> {
    #[cfg(target_os = "android")]
    return phone::call("browse", json!({"url":url})).map(|_| ());
    #[cfg(windows)]
    std::process::Command::new("explorer.exe")
        .arg(url)
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}
#[tauri::command]
async fn download_conditions() -> Result<Value> {
    #[cfg(target_os = "android")]
    return phone::call("downloadConditions", json!({}));
    #[cfg(windows)]
    Ok(json!({}))
}
#[tauri::command]
async fn phone_audio(state: tauri::State<'_, Shared>, payload: Value) -> Result<Value> {
    #[cfg(target_os = "android")]
    {
        let mut payload = payload;
        // Never accept a filesystem path from the WebView. Only resolve a
        // Sonora track URL inside this account's selected download folder.
        if let Some(args) = payload.as_object_mut() {
            args.remove("localFile");
            if let Some(path) = args
                .get("url")
                .and_then(Value::as_str)
                .and_then(|url| url.strip_prefix(&state.media))
                .filter(|p| p.contains("/file/"))
            {
                let target = downloads::file(&*state.login.lock().await, path)?;
                if tokio::fs::metadata(&target)
                    .await
                    .is_ok_and(|f| f.is_file() && f.len() > 0)
                {
                    args.insert("localFile".into(), json!(target));
                }
            }
        }
        phone::call("audio", payload)
    }
    #[cfg(windows)]
    {
        let _ = (state, payload);
        Err("Android only".into())
    }
}
#[tauri::command]
async fn reader_speech(payload: Value) -> Result<Value> {
    #[cfg(target_os = "android")]
    return phone::call("readerSpeech", payload);
    #[cfg(not(target_os = "android"))]
    {
        let _ = payload;
        Err("Use system speech".into())
    }
}
#[cfg(target_os = "android")]
#[tauri::command]
async fn reader_screen(
    full: bool,
    awake: bool,
    reader: Option<bool>,
    volume_pages: Option<bool>,
    lock_rotation: Option<bool>,
    status: Option<bool>,
    brightness: Option<u8>,
    haptic: Option<bool>,
) -> Result<()> {
    phone::call(
        "screen",
        json!({"full":full,"awake":awake,"reader":reader.unwrap_or(false),"volumePages":volume_pages.unwrap_or(false),"lockRotation":lock_rotation.unwrap_or(false),"status":status.unwrap_or(false),"brightness":brightness.unwrap_or(0),"haptic":haptic.unwrap_or(false)}),
    )?;
    Ok(())
}

#[cfg(windows)]
fn reader_power(awake: bool) -> u32 {
    use windows_sys::Win32::System::Power::{
        ES_CONTINUOUS, ES_DISPLAY_REQUIRED, ES_SYSTEM_REQUIRED, SetThreadExecutionState,
    };
    let flags = if awake {
        ES_CONTINUOUS | ES_DISPLAY_REQUIRED | ES_SYSTEM_REQUIRED
    } else {
        ES_CONTINUOUS
    };
    unsafe { SetThreadExecutionState(flags) }
}

#[cfg(windows)]
#[tauri::command]
fn reader_screen(
    window: tauri::WebviewWindow,
    awake: bool,
    full: bool,
    reader: Option<bool>,
) -> Result<()> {
    static PRIOR: std::sync::Mutex<Option<bool>> = std::sync::Mutex::new(None);
    {
        let mut prior = PRIOR.lock().map_err(|e| e.to_string())?;
        let current = window.is_fullscreen().map_err(|e| e.to_string())?;
        let target = if reader.unwrap_or(false) {
            prior.get_or_insert(current);
            full
        } else {
            prior.take().unwrap_or(current)
        };
        if target != current {
            window.set_fullscreen(target).map_err(|e| e.to_string())?;
        }
    }
    // Execution state belongs to a thread. Set and clear it on the same
    // long-lived UI thread, never on an arbitrary async runtime worker.
    window
        .run_on_main_thread(move || {
            if reader_power(awake) == 0 {
                eprintln!("Windows could not update the reader power request");
            }
        })
        .map_err(|e| e.to_string())
}

fn commands() -> impl Fn(tauri::ipc::Invoke<tauri::Wry>) -> bool {
    tauri::generate_handler![
        open_project,
        reader_lookup,
        #[cfg(windows)]
        taskbar::thumbnail,
        updates::check_update,
        updates::download_update,
        updates::install_update,
        phone_audio,
        #[cfg(windows)]
        windows_audio::windows_audio,
        download_conditions,
        connect,
        disconnect,
        offline,
        api,
        catalog,
        reader_speech,
        reader_screen,
        item_details,
        admin::manage,
        storage::storage,
        downloads::download,
        downloads::cancel_download,
        downloads::cache_files
    ]
}
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    run_with_dir(None)
}
pub fn run_with_dir(test_dir: Option<PathBuf>) {
    let commands = commands();
    let builder = tauri::Builder::default();
    #[cfg(target_os = "android")]
    let builder = builder.plugin(phone::plugin());
    builder
        .on_window_event(|w, e| {
            if w.label() == "main" && matches!(e, tauri::WindowEvent::Destroyed) {
                #[cfg(windows)]
                windows_audio::stop();
                downloads::cancel_download();
                admin::close(w.app_handle())
            }
        })
        .setup(move |app| {
            let fixture = test_dir.is_some();
            let dir = test_dir.unwrap_or(app.path().app_local_data_dir()?);
            std::fs::create_dir_all(&dir)?;
            let socket = std::net::TcpListener::bind("127.0.0.1:0")?;
            socket.set_nonblocking(true)?;
            let secret = format!("/{}", Uuid::new_v4());
            let state = Arc::new(Backend {
                fixture,
                proposal: Mutex::default(),
                transfer: Mutex::new(()),
                http: Client::builder()
                    .user_agent(format!(
                        "Sonora/{} {}",
                        env!("CARGO_PKG_VERSION"),
                        std::env::consts::OS
                    ))
                    .redirect(reqwest::redirect::Policy::none())
                    .connect_timeout(Duration::from_secs(12))
                    .build()?,
                file: dir.join("session.bin"),
                login: Mutex::default(),
                media: format!("http://{}{secret}", socket.local_addr()?),
                secret,
            });
            app.manage(state.clone());
            #[cfg(windows)]
            if let Some(window) = app.get_webview_window("main") {
                taskbar::attach(window);
            }
            tauri::async_runtime::spawn(async move {
                let listener = tokio::net::TcpListener::from_std(socket).unwrap();
                let _ = axum::serve(
                    listener,
                    Router::new().fallback(get(stream)).with_state(state),
                )
                .await;
            });
            Ok(())
        })
        .invoke_handler(move |invoke| {
            if invoke.message.webview().label() != "main" {
                return false;
            }
            commands(invoke)
        })
        .run(tauri::generate_context!())
        .expect("Sonora failed to start");
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn paths() {
        assert_eq!(
            server_url("https://example.org/abs/").unwrap(),
            "https://example.org/abs"
        );
        assert!(server_url("https://user:pass@server").is_err());
        assert!(allowed("/api/items/li_123/file/123"));
        assert!(allowed("/hls/play-id/output-12.ts"));
        assert!(!allowed("/api/me"));
        assert!(!allowed("/api/items/../cover"));
    }
}
