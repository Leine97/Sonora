use super::{Result, Shared, browse};
use serde_json::Value;
use std::time::Duration;

const CURRENT: &str = env!("CARGO_PKG_VERSION");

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

fn asset(v: &str) -> String {
    if cfg!(target_os = "android") {
        format!("Sonora_{v}_android.apk")
    } else {
        format!("Sonora_{v}_x64-setup.exe")
    }
}

fn newer(v: &str) -> Result<bool> {
    Ok(version(v).ok_or("Invalid version")? > version(CURRENT).ok_or("Invalid build")?)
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
    let file = asset(v);
    if !release["assets"].as_array().is_some_and(|files| {
        files
            .iter()
            .any(|f| f["name"] == file && f["state"] == "uploaded")
    }) {
        return Err("Installer unavailable".into());
    }
    Ok(Some(v.to_owned()))
}

#[tauri::command]
pub async fn check_update(state: tauri::State<'_, Shared>) -> Result<Option<String>> {
    if state.fixture {
        return Ok(None);
    }
    // This client has no account credentials. Never use the Audiobookshelf request helper.
    let response = state
        .http
        .get("https://api.github.com/repos/Leine97/Sonora/releases/latest")
        .timeout(Duration::from_secs(8))
        .send()
        .await
        .map_err(|_| "Offline")?;
    if response.status().as_u16() == 404 {
        return Err("Unavailable".into());
    }
    if !response.status().is_success() {
        return Err("GitHub unavailable".into());
    }
    available(&response.json().await.map_err(|_| "Invalid release")?)
}

#[tauri::command]
pub fn download_update(version: String, portable: bool) -> Result<()> {
    if !newer(&version)? {
        return Err("Invalid update".into());
    }
    let file = if cfg!(windows) && portable {
        "sonora.exe".into()
    } else {
        asset(&version)
    };
    browse(&format!(
        "https://github.com/Leine97/Sonora/releases/download/v{version}/{file}"
    ))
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
        r["assets"] = json!([{"name":asset("99.0.0"),"state":"uploaded"}]);
        assert_eq!(available(&r).unwrap().as_deref(), Some("99.0.0"));
        r["prerelease"] = json!(true);
        assert!(available(&r).is_err());
    }
}
