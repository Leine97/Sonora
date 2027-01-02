use crate::Result;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{path::PathBuf, time::Duration};
use tokio::io::AsyncWriteExt;
#[cfg(not(test))]
const CURRENT: &str = env!("CARGO_PKG_VERSION");
#[cfg(test)]
const CURRENT: &str = "0.6.9";
const BAD: &str = "Verification failed";
const IO: &str = "Update storage unavailable";
const NET: &str = "Download failed";
fn installed() -> bool {
    std::env::current_exe().is_ok_and(|exe| exe.with_file_name("sonora-installed.flag").is_file())
}
fn asset(v: &str) -> String {
    if installed() {
        format!("Sonora_{v}_x64-setup.exe")
    } else {
        "sonora.exe".into()
    }
}
#[path = "../../src-tauri/src/updates/windows.rs"]
mod windows;
include!("../../src-tauri/src/update_package.rs");
async fn latest() -> Result<Value> {
    reqwest::Client::builder()
        .user_agent(format!("Sonora/{CURRENT}"))
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| NET)?
        .get("https://api.github.com/repos/Leine97/Sonora/releases/latest")
        .timeout(Duration::from_secs(8))
        .send()
        .await
        .map_err(|_| NET)?
        .error_for_status()
        .map_err(|_| NET)?
        .json()
        .await
        .map_err(|_| NET.into())
}
pub async fn check() -> Result<Option<String>> {
    available(&latest().await?)
}
pub async fn install(v: &str, progress: impl Fn(u32)) -> Result<()> {
    let package = prepare(crate::playback::root(), &latest().await?, v, progress).await?;
    use std::os::windows::fs::OpenOptionsExt;
    let mut file = std::fs::OpenOptions::new()
        .read(true)
        .share_mode(1)
        .open(&package.path)
        .map_err(|_| IO)?;
    let mut hash = Sha256::new();
    std::io::copy(&mut file, &mut hash).map_err(|_| IO)?;
    if package.version != v || format!("{:x}", hash.finalize()) != package.hash {
        return Err(BAD.into());
    }
    windows::apply(file, &package.path)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn stable_update_requires_portable_executable_and_digest() {
        let mut release = serde_json::json!({"tag_name":"v0.8.0","draft":false,"prerelease":false,
          "assets":[{"name":"sonora.exe","state":"uploaded","digest":format!("sha256:{}","a".repeat(64))}]});
        assert_eq!(available(&release).unwrap().as_deref(), Some("0.8.0"));
        release["assets"][0]["name"] = "sonora-native.exe".into();
        assert!(available(&release).is_err());
    }
    #[tokio::test]
    #[ignore = "Downloads the public Windows release without executing it"]
    async fn download_public_update() {
        let release = latest().await.unwrap();
        let v = available(&release).unwrap().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let last = std::cell::Cell::new(0);
        let package = prepare(dir.path().into(), &release, &v, |p| last.set(p))
            .await
            .unwrap();
        assert_eq!(last.get(), 100);
        assert_eq!(package.version, v);
        assert_eq!(
            package.path.file_name().unwrap().to_str().unwrap(),
            asset(&v)
        );
        println!("Verified {v} {}", package.hash);
    }
}
