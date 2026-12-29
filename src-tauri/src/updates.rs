use super::{Result, Shared};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{path::PathBuf, time::Duration};
use tauri::{Manager, ipc::Channel};
use tokio::{io::AsyncWriteExt, sync::Mutex};

const CURRENT: &str = env!("CARGO_PKG_VERSION");
const BAD: &str = "Verification failed";
const IO: &str = "Update storage unavailable";
const NET: &str = "Download failed";

#[cfg(windows)]
fn installed() -> bool {
    matches!(
        tauri::utils::platform::bundle_type(),
        Some(tauri::utils::config::BundleType::Nsis)
    )
}

fn asset(v: &str) -> String {
    #[cfg(windows)]
    if installed() {
        format!("Sonora_{v}_x64-setup.exe")
    } else {
        "sonora.exe".into()
    }
    #[cfg(target_os = "android")]
    format!("Sonora_{v}_android.apk")
}

fn file_info<'a>(release: &'a Value, name: &str) -> Result<&'a Value> {
    release["assets"]
        .as_array()
        .and_then(|files| {
            files
                .iter()
                .find(|f| f["name"] == name && f["state"] == "uploaded")
        })
        .ok_or_else(|| "Installer unavailable".into())
}

fn available(release: &Value) -> Result<Option<String>> {
    if release["draft"] != false || release["prerelease"] != false {
        return Err("Not a stable release".into());
    }
    let v = release["tag_name"]
        .as_str()
        .and_then(|s| s.strip_prefix('v'))
        .ok_or("Invalid tag")?;
    if !newer(v)? {
        return Ok(None);
    }
    asset_hash(file_info(release, &asset(v))?)?;
    Ok(Some(v.to_owned()))
}

async fn latest(state: &Shared) -> Result<Value> {
    let response = state
        .http
        .get("https://api.github.com/repos/Leine97/Sonora/releases/latest")
        .timeout(Duration::from_secs(8))
        .send()
        .await
        .map_err(|_| NET)?;
    if response.status().as_u16() == 404 {
        return Err("Unavailable".into());
    }
    if !response.status().is_success() {
        return Err(NET.into());
    }
    response.json().await.map_err(|_| "Invalid release".into())
}

#[tauri::command]
pub async fn check_update(state: tauri::State<'_, Shared>) -> Result<Option<String>> {
    if state.fixture {
        return Ok(None);
    }
    available(&latest(&state).await?)
}

fn asset_hash(info: &Value) -> Result<String> {
    let hash = info["digest"]
        .as_str()
        .and_then(|d| d.strip_prefix("sha256:"))
        .ok_or(BAD)?;
    if hash.len() != 64 || !hash.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(BAD.into());
    }
    Ok(hash.to_ascii_lowercase())
}

async fn fetch(
    client: &reqwest::Client,
    v: &str,
    name: &str,
    size: u64,
) -> Result<reqwest::Response> {
    let response = client
        .get(format!(
            "https://github.com/Leine97/Sonora/releases/download/v{v}/{name}"
        ))
        .send()
        .await
        .map_err(|_| NET)?;
    if response.status() != reqwest::StatusCode::OK
        || response.content_length().is_some_and(|n| n != size)
    {
        return Err(NET.into());
    }
    Ok(response)
}

struct Pending {
    _directory: tempfile::TempDir,
    path: PathBuf,
    hash: String,
    version: String,
}
static PENDING: Mutex<Option<Pending>> = Mutex::const_new(None);

async fn prepare(
    parent: PathBuf,
    release: &Value,
    v: &str,
    progress: impl Fn(u32),
) -> Result<Pending> {
    if available(release)?.as_deref() != Some(v) {
        return Err("Release changed".into());
    }
    let name = asset(v);
    let info = file_info(release, &name)?;
    let hash = asset_hash(info)?;
    let size = info["size"]
        .as_u64()
        .filter(|n| *n > 0 && *n <= 512 * 1024 * 1024)
        .ok_or(BAD)?;
    // Dedicated anonymous client. Never forward Audiobookshelf credentials.
    let client = reqwest::Client::builder()
        .user_agent(format!("Sonora/{CURRENT}"))
        .https_only(true)
        .redirect(reqwest::redirect::Policy::custom(|a| {
            if a.previous().len() <= 4
                && matches!(
                    a.url().host_str(),
                    Some(
                        "release-assets.githubusercontent.com"
                            | "objects.githubusercontent.com"
                            | "github.com"
                    )
                )
            {
                a.follow()
            } else {
                a.stop()
            }
        }))
        .connect_timeout(Duration::from_secs(12))
        .read_timeout(Duration::from_secs(30))
        .timeout(Duration::from_secs(900))
        .build()
        .map_err(|_| NET)?;
    let dir = tempfile::Builder::new()
        .prefix("sonora-update-")
        .tempdir_in(parent)
        .map_err(|_| IO)?;
    let path = dir.path().join(&name);
    let mut stream = fetch(&client, v, &name, size).await?;
    let mut file = tokio::fs::File::create_new(&path).await.map_err(|_| IO)?;
    let mut digest = Sha256::new();
    let mut received = 0u64;
    let mut last = 0;
    while let Some(bytes) = stream.chunk().await.map_err(|_| NET)? {
        received += bytes.len() as u64;
        if received > size {
            return Err(BAD.into());
        }
        digest.update(&bytes);
        file.write_all(&bytes).await.map_err(|_| IO)?;
        let percent = (received * 100 / size) as u32;
        if percent != last {
            progress(percent);
            last = percent;
        }
    }
    file.flush().await.map_err(|_| IO)?;
    file.sync_all().await.map_err(|_| IO)?;
    if received != size || format!("{:x}", digest.finalize()) != hash {
        return Err(BAD.into());
    }
    Ok(Pending {
        _directory: dir,
        path,
        hash,
        version: v.to_owned(),
    })
}
// Accept only canonical stable tags. No URLs or commands from the response are executed.
fn version(text: &str) -> Option<[u32; 3]> {
    let mut parts = text.split('.');
    let mut numbers = [0; 3];
    for number in &mut numbers {
        let part = parts.next()?;
        *number = part.parse().ok()?;
        if number.to_string() != part {
            return None;
        }
    }
    parts.next().is_none().then_some(numbers)
}

fn newer(v: &str) -> Result<bool> {
    Ok(version(v).ok_or("Invalid version")? > version(CURRENT).ok_or("Invalid build")?)
}

#[tauri::command]
pub async fn download_update(
    app: tauri::AppHandle,
    state: tauri::State<'_, Shared>,
    version: String,
    progress: Channel<u32>,
) -> Result<()> {
    if state.fixture || !newer(&version)? {
        return Err(BAD.into());
    }
    let mut pending = PENDING.try_lock().map_err(|_| "Busy")?;
    if pending
        .as_ref()
        .is_some_and(|p| p.version == version && p.path.is_file())
    {
        return Ok(());
    }
    let parent = app.path().app_cache_dir().map_err(|_| IO)?.join("updates");
    tokio::fs::create_dir_all(&parent).await.map_err(|_| IO)?;
    let release = latest(&state).await?;
    *pending = Some(
        prepare(parent, &release, &version, |percent| {
            let _ = progress.send(percent);
        })
        .await?,
    );
    Ok(())
}

#[cfg(windows)]
mod windows;

#[tauri::command]
pub async fn install_update(app: tauri::AppHandle, version: String) -> Result<()> {
    let mut lock = PENDING.try_lock().map_err(|_| "Busy")?;
    let package = lock.take().ok_or(BAD)?;
    if package.version != version {
        return Err(BAD.into());
    }
    let mut options = std::fs::OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        use windows_sys::Win32::Storage::FileSystem::FILE_SHARE_READ;
        options.share_mode(FILE_SHARE_READ);
    }
    let mut file = options.open(&package.path).map_err(|_| IO)?;
    let mut digest = Sha256::new();
    std::io::copy(&mut file, &mut digest).map_err(|_| IO)?;
    if format!("{:x}", digest.finalize()) != package.hash {
        return Err(BAD.into());
    }
    #[cfg(windows)]
    {
        windows::apply(file, &package.path)?;
        drop(package);
        app.exit(0);
    }
    #[cfg(target_os = "android")]
    {
        let _ = app;
        let result = super::phone::call("installUpdate", serde_json::json!({"path":package.path}));
        *lock = Some(package);
        result?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn stable_platform_updates_only() {
        assert!(version("0.10.0") > version("0.9.9"));
        for bad in [
            "1.0",
            "1.0.0-rc",
            "1.0.0/other",
            "01.0.0",
            "+1.0.0",
            "1.0.0.0",
        ] {
            assert!(version(bad).is_none());
        }
        let mut r =
            json!({"tag_name":format!("v{CURRENT}"),"draft":false,"prerelease":false,"assets":[]});
        assert_eq!(available(&r).unwrap(), None);
        r["tag_name"] = json!("v99.0.0");
        assert!(available(&r).is_err());
        r["assets"] = json!([{"name":asset("99.0.0"),"state":"uploaded","digest":format!("sha256:{}","a".repeat(64))}]);
        assert_eq!(available(&r).unwrap().as_deref(), Some("99.0.0"));
        r["prerelease"] = json!(true);
        assert!(available(&r).is_err());
    }
}
