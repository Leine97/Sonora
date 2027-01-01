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

include!("update_package.rs");
static PENDING: Mutex<Option<Pending>> = Mutex::const_new(None);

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
