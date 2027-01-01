use super::*;
use futures_util::StreamExt;

use std::{
    path::Path,
    sync::atomic::{AtomicU64, Ordering},
    time::SystemTime,
};
use tokio::fs;

const TYPES: [&str; 6] = [
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/gif",
    "image/avif",
    "image/bmp",
];
const MAX_IMAGE: usize = 4 * 1024 * 1024;
const BUDGET: u64 = 256 * 1024 * 1024;
const SWEEP: u64 = 8 * 1024 * 1024;
static WRITTEN: AtomicU64 = AtomicU64::new(SWEEP);

pub(super) struct Artwork {
    file: PathBuf,
    ttl: u64,
}
impl Artwork {
    pub fn new(dir: &Path, scope: &str, target: &str) -> Self {
        // Scope already includes the server and user. Never persist the loopback secret.
        let key = downloads::digest(&format!("{scope}\n{target}"));
        Self {
            file: dir.join(format!("{key}.img")),
            ttl: 6 * 3600,
        }
    }
    pub async fn hit(&self) -> Option<Response> {
        let meta = fs::metadata(&self.file).await.ok()?;
        if meta.len() < 2
            || meta.len() > MAX_IMAGE as u64 + 1
            || meta.modified().ok()?.elapsed().ok()?.as_secs() >= self.ttl
        {
            return None;
        }
        let bytes = fs::read(&self.file).await.ok()?;
        let mime = TYPES.get(usize::from(*bytes.first()?))?;
        Response::builder()
            .header("access-control-allow-origin", "*")
            .header("cache-control", "private, no-store")
            .header("content-security-policy", "default-src 'none'")
            .header("x-content-type-options", "nosniff")
            .header("content-type", *mime)
            .body(Body::from(axum::body::Bytes::from(bytes).slice(1..)))
            .ok()
    }
    async fn save(&self, data: Vec<u8>) {
        let Some(parent) = self.file.parent() else {
            return;
        };
        if fs::create_dir_all(parent).await.is_err() {
            return;
        }
        let size = data.len() as u64;
        let tmp = self.file.with_extension(format!("{}.part", Uuid::new_v4()));
        if fs::write(&tmp, data).await.is_err() || fs::rename(&tmp, &self.file).await.is_err() {
            let _ = fs::remove_file(tmp).await;
            return;
        }
        if WRITTEN.fetch_add(size, Ordering::Relaxed) + size >= SWEEP
            && WRITTEN.swap(0, Ordering::Relaxed) >= SWEEP
        {
            let dir = parent.to_owned();
            let _ = tokio::task::spawn_blocking(move || trim(&dir, BUDGET - SWEEP)).await;
        }
    }
    pub async fn response(self, mut r: reqwest::Response) -> Response {
        let mime = r
            .headers()
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .split(';')
            .next()
            .unwrap_or("")
            .trim();
        let kind = TYPES.iter().position(|v| *v == mime);
        let mut out = Response::builder()
            .status(r.status())
            .header("access-control-allow-origin", "*")
            .header("content-security-policy", "default-src 'none'")
            .header("x-content-type-options", "nosniff");
        for name in [
            "content-type",
            "content-length",
            "content-range",
            "accept-ranges",
        ] {
            if let Some(value) = r.headers().get(name) {
                out = out.header(name, value)
            }
        }
        if r.status() != StatusCode::OK
            || kind.is_none()
            || r.content_length().unwrap_or(0) > MAX_IMAGE as u64
        {
            return out
                .header("cache-control", "private, no-store")
                .body(Body::from_stream(r.bytes_stream()))
                .unwrap();
        }
        let mut data = vec![kind.unwrap() as u8];
        loop {
            match r.chunk().await {
                Ok(None) => break,
                Err(_) => return StatusCode::BAD_GATEWAY.into_response(),
                Ok(Some(chunk)) => {
                    data.extend_from_slice(&chunk);
                    if data.len() > MAX_IMAGE + 1 {
                        let first = axum::body::Bytes::from(data).slice(1..);
                        let stream = futures_util::stream::once(async move { Ok(first) })
                            .chain(r.bytes_stream());
                        return out
                            .header("cache-control", "private, no-store")
                            .body(Body::from_stream(stream))
                            .unwrap();
                    }
                }
            }
        }
        let image = data[1..].to_vec();
        if !image.is_empty() {
            tokio::spawn(async move { self.save(data).await });
        }
        out.header("cache-control", "private, no-store")
            .body(Body::from(image))
            .unwrap()
    }
}
fn trim(dir: &Path, limit: u64) {
    let Ok(files) = std::fs::read_dir(dir) else {
        return;
    };
    let mut rows = Vec::new();
    let mut total = 0;
    for entry in files.flatten() {
        let path = entry.path();
        let Ok(meta) = entry.metadata() else { continue };
        let modified = meta.modified().unwrap_or(SystemTime::UNIX_EPOCH);
        if path.extension().is_some_and(|s| s == "part")
            && modified.elapsed().is_ok_and(|age| age.as_secs() > 3600)
        {
            let _ = std::fs::remove_file(path);
            continue;
        }
        if !meta.is_file() || !path.extension().is_some_and(|s| s == "img") {
            continue;
        }
        total += meta.len();
        rows.push((modified, meta.len(), path))
    }
    if total <= limit {
        return;
    }
    rows.sort_unstable_by_key(|r| r.0);
    for (_, size, path) in rows {
        if total <= limit {
            break;
        }
        if std::fs::remove_file(path).is_ok() {
            total -= size
        }
    }
}

#[tokio::test]
async fn covers_are_scoped_sized_and_expire() {
    let dir = tempfile::tempdir().unwrap();
    let make = |scope, target| Artwork::new(dir.path(), scope, target);
    let path = "/api/items/a/cover?width=600";
    let mut entry = make("A", path);
    entry.save(vec![1, 42, 43]).await;
    let hit = make("A", path).hit().await.unwrap();
    assert_eq!(hit.headers()["content-type"], "image/png");
    assert_eq!(
        &axum::body::to_bytes(hit.into_body(), 100).await.unwrap()[..],
        &[42, 43]
    );
    assert!(make("B", path).hit().await.is_none());
    assert!(make("A", "/api/items/a/cover?raw=1").hit().await.is_none());
    entry.ttl = 0;
    assert!(entry.hit().await.is_none());
    trim(dir.path(), 0);
    assert!(!entry.file.exists());
}
