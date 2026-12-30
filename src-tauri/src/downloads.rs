use super::*;
use sha2::{Digest, Sha256};
use std::sync::atomic::{AtomicU64, Ordering};
use tokio::{fs, io::AsyncWriteExt};
use tower_http::services::ServeFile;

static CANCEL: AtomicU64 = AtomicU64::new(0);
pub(super) fn digest(key: &str) -> String {
    format!("{:x}", Sha256::digest(key))
}
pub(super) fn file(login: &Login, path: &str) -> Result<PathBuf> {
    if login.scope.is_empty()
        || login.folder.as_os_str().is_empty()
        || !allowed(path)
        || !(path.contains("/file/") || path.ends_with("/cover"))
    {
        return Err("Invalid download".into());
    }
    Ok(login.folder.join(digest(path)))
}
pub(super) async fn local(state: &Backend, path: &str, headers: &HeaderMap) -> Option<Response> {
    let login = state.login.lock().await;
    let target = file(&login, path).ok()?;
    drop(login);
    if !fs::try_exists(&target).await.ok()? {
        return None;
    }
    let mut req = axum::http::Request::new(());
    *req.headers_mut() = headers.clone();
    let mut r = ServeFile::new(&target)
        .try_call(req)
        .await
        .ok()?
        .map(Body::new);
    let mime = fs::read_to_string(target.with_extension("mime"))
        .await
        .ok()?;
    r.headers_mut()
        .insert("access-control-allow-origin", "*".parse().ok()?);
    r.headers_mut().insert("content-type", mime.parse().ok()?);
    r.headers_mut()
        .insert("cache-control", "private, no-store".parse().ok()?);
    r.headers_mut().insert(
        "content-security-policy",
        "default-src 'none'".parse().ok()?,
    );
    Some(r)
}
#[tauri::command]
pub(super) fn cancel_download() {
    CANCEL.fetch_add(1, Ordering::SeqCst);
}
#[tauri::command]
pub(super) async fn cache_files(
    state: tauri::State<'_, Shared>,
    scope: String,
    paths: Vec<String>,
    remove: bool,
) -> Result<Vec<u64>> {
    let _guard = if remove {
        Some(state.transfer.lock().await)
    } else {
        None
    };
    let login = state.login.lock().await.clone();
    if login.scope != scope {
        return Err("Account changed".into());
    }
    let mut sizes = vec![];
    for path in paths {
        let target = file(&login, &path)?;
        if remove {
            for f in [&target, &target.with_extension("mime")] {
                if let Err(e) = fs::remove_file(f).await {
                    if e.kind() != std::io::ErrorKind::NotFound {
                        return Err(e.to_string());
                    }
                }
            }
        }
        sizes.push(
            fs::metadata(target)
                .await
                .map(|m| m.len())
                .unwrap_or_default(),
        )
    }
    Ok(sizes)
}
#[tauri::command]
pub(super) async fn download(
    state: tauri::State<'_, Shared>,
    scope: String,
    path: String,
    progress: tauri::ipc::Channel<Value>,
    budget: Option<u64>,
) -> Result<u64> {
    let generation = CANCEL.load(Ordering::SeqCst);
    let _guard = state.transfer.lock().await;
    let login = state.login.lock().await;
    if login.scope != scope || !login.download {
        return Err("Downloads are disabled for this account.".into());
    }
    let target = file(&login, &path)?;
    drop(login);
    if let Ok(m) = fs::metadata(&target).await {
        return Ok(m.len());
    }
    let cover = path.ends_with("/cover");
    let url = if cover {
        format!("{path}?width=600")
    } else {
        format!("{path}/download")
    };
    let request = state.request(Method::GET, &url, &Value::Null, None, true);
    let mut response = if cover {
        tokio::time::timeout(Duration::from_secs(8), request)
            .await
            .map_err(|_| "Cover request timed out")??
    } else {
        request.await?
    };
    if response.status() != StatusCode::OK {
        return Err(format!("Download refused ({})", response.status()));
    }
    let total = response.content_length();
    if budget.zip(total).is_some_and(|(limit, n)| n > limit) {
        return Err("Download limit reached".into());
    }
    let mime = response
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("application/octet-stream")
        .to_owned();
    if cover {
        if !matches!(
            mime.split(';').next(),
            Some("image/png" | "image/jpeg" | "image/webp" | "image/avif" | "image/gif")
        ) {
            return Err("Unsupported cover image".into());
        }
    } else if !(mime.starts_with("audio/")
        || mime.starts_with("video/")
        || mime.starts_with("application/octet-stream"))
    {
        return Err("The server did not return an audio file.".into());
    }
    let partial = target.with_extension("part");
    fs::create_dir_all(target.parent().unwrap())
        .await
        .map_err(|e| e.to_string())?;
    if let Some(size) = total {
        if storage::free(target.parent().unwrap())
            .is_some_and(|available| available < size + 16 * 1024 * 1024)
        {
            return Err(
                "Not enough disk space. Choose a different download folder in Settings.".into(),
            );
        }
    }
    let result = async {
        let mut output = fs::File::create(&partial)
            .await
            .map_err(|e| e.to_string())?;
        let mut received = 0u64;
        let mut last = std::time::Instant::now();
        loop {
            if generation != CANCEL.load(Ordering::SeqCst) {
                return Err("Cancelled".into());
            }
            let chunk = tokio::time::timeout(Duration::from_secs(30), response.chunk())
                .await
                .map_err(|_| "Download timed out")?
                .map_err(error)?;
            let Some(bytes) = chunk else { break };
            if cover && received + bytes.len() as u64 > 12 * 1024 * 1024 {
                return Err("Cover image too large".into());
            }
            if budget.is_some_and(|limit| received + bytes.len() as u64 > limit) {
                return Err("Download limit reached".into());
            }
            output.write_all(&bytes).await.map_err(|e| e.to_string())?;
            received += bytes.len() as u64;
            if last.elapsed().as_millis() > 180 {
                let _ = progress.send(json!({"received":received,"total":total}));
                last = std::time::Instant::now();
            }
        }
        if received == 0 || total.is_some_and(|n| n != received) {
            return Err("Incomplete download".into());
        }
        output.flush().await.map_err(|e| e.to_string())?;
        drop(output);
        if generation != CANCEL.load(Ordering::SeqCst) || state.login.lock().await.scope != scope {
            return Err("Cancelled".into());
        }
        fs::write(target.with_extension("mime"), mime)
            .await
            .map_err(|e| e.to_string())?;
        fs::rename(&partial, &target)
            .await
            .map_err(|e| e.to_string())?;
        Ok(received)
    }
    .await;
    if result.is_err() {
        let _ = fs::remove_file(partial).await;
    }
    result
}
