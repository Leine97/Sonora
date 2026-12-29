use super::*;
use std::{fs, io, path::Path};
#[cfg(windows)]
use std::{os::windows::ffi::OsStrExt, ptr::null_mut};
#[cfg(windows)]
use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;

fn config(session: &Path, scope: &str) -> PathBuf {
    session.with_file_name(format!("folder-{}.json", downloads::digest(scope)))
}
fn default_folder(session: &Path, scope: &str) -> PathBuf {
    session
        .with_file_name("downloads")
        .join(downloads::digest(scope))
}
pub(super) fn load(session: &Path, scope: &str) -> Result<PathBuf> {
    let file = config(session, scope);
    if !file.try_exists().map_err(|e| e.to_string())? {
        return Ok(default_folder(session, scope));
    }
    let path: PathBuf = serde_json::from_slice(&fs::read(file).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    if !path.is_absolute()
        || path.file_name() != Some(std::ffi::OsStr::new(&downloads::digest(scope)))
    {
        return Err("Invalid download folder configuration".into());
    }
    Ok(path)
}
#[cfg(target_os = "android")]
pub(super) fn free(path: &Path) -> Option<u64> {
    let existing = path.ancestors().find(|p| p.is_dir())?;
    let name = std::ffi::CString::new(existing.as_os_str().as_encoded_bytes()).ok()?;
    let mut stat = std::mem::MaybeUninit::<libc::statvfs>::uninit();
    // statvfs initializes the output on success and never retains these pointers.
    unsafe {
        if libc::statvfs(name.as_ptr(), stat.as_mut_ptr()) != 0 {
            return None;
        }
        let stat = stat.assume_init();
        Some(stat.f_bavail as u64 * stat.f_frsize as u64)
    }
}
#[cfg(windows)]
pub(super) fn free(path: &Path) -> Option<u64> {
    let existing = path.ancestors().find(|p| p.is_dir())?;
    let wide = existing
        .as_os_str()
        .encode_wide()
        .chain([0])
        .collect::<Vec<_>>();
    let mut available = 0;
    // The null-terminated directory buffer and result live for the duration of this call.
    let ok = unsafe { GetDiskFreeSpaceExW(wide.as_ptr(), &mut available, null_mut(), null_mut()) };
    (ok != 0).then_some(available)
}
fn info(folder: &Path, default: &Path) -> Value {
    json!({"path":folder,"free":free(folder),"custom":folder!=default})
}

// Only migrate matching audio/metadata pairs. Never overwrite destination files.
// Publish the config after all copies finish, then remove the originals.
fn relocate(session: &Path, scope: &str, old: &Path, new: &Path) -> io::Result<usize> {
    if old == new {
        return Ok(0);
    }
    if new.starts_with(old) || old.starts_with(new) {
        return Err(io::Error::other(
            "Choose a folder outside the current download folder.",
        ));
    }
    let mut files = vec![];
    if old.try_exists()? {
        for item in fs::read_dir(old)? {
            let item = item?;
            let name = item.file_name();
            let Some(key) = name.to_str() else { continue };
            if key.len() != 64
                || !key.bytes().all(|b| b.is_ascii_hexdigit())
                || !item.file_type()?.is_file()
            {
                continue;
            }
            let mime = item.path().with_extension("mime");
            if !mime.try_exists()? || !fs::symlink_metadata(&mime)?.is_file() {
                continue;
            }
            files.push(item.path());
            files.push(mime)
        }
    } else if free(old).is_none() {
        return Err(io::Error::other(
            "Reconnect the old drive before moving downloads.",
        ));
    }
    fs::create_dir_all(new)?;
    let required = files
        .iter()
        .try_fold(0u64, |sum, f| fs::metadata(f).map(|m| sum + m.len()))?;
    if free(new).is_some_and(|available| available < required) {
        return Err(io::Error::other(
            "Insufficient space on the selected drive.",
        ));
    }
    let mut created = Vec::new();
    let settings = config(session, scope);
    let temp = settings.with_extension(Uuid::new_v4().to_string());
    let result = (|| -> io::Result<()> {
        for file in &files {
            let dest = new.join(file.file_name().unwrap());
            let mut src = fs::File::open(file)?;
            let mut output = fs::File::create_new(&dest)?;
            created.push(dest);
            let copied = io::copy(&mut src, &mut output)?;
            output.sync_all()?;
            if copied != src.metadata()?.len() {
                return Err(io::Error::other("Incomplete file transfer."));
            }
        }
        fs::write(&temp, serde_json::to_vec(new)?)?;
        fs::rename(&temp, &settings)
    })();
    if let Err(e) = result {
        for file in created {
            let _ = fs::remove_file(file);
        }
        let _ = fs::remove_file(temp);
        return Err(e);
    }
    let mut leftovers = 0;
    for file in files {
        if fs::remove_file(file).is_err() {
            leftovers += 1
        }
    }
    let _ = fs::remove_dir(old);
    Ok(leftovers)
}

#[tauri::command]
pub(super) async fn storage(state: tauri::State<'_, Shared>, action: String) -> Result<Value> {
    let user = state.login.lock().await.clone();
    if user.scope.is_empty() {
        return Err("Sign in to manage downloads.".into());
    }
    let default = default_folder(&state.file, &user.scope);
    match action.as_str() {
        "status" => Ok(info(&user.folder, &default)),
        "choose" | "default" => {
            let folder = if action == "default" {
                default.clone()
            } else {
                #[cfg(target_os = "android")]
                let parent = {
                    let result = phone::call("storageVolume", json!({}))?;
                    let Some(path) = result["path"].as_str() else {
                        return Ok(Value::Null);
                    };
                    PathBuf::from(path)
                };
                #[cfg(windows)]
                let parent = if state.fixture {
                    state.file.with_file_name("fixture-library")
                } else {
                    let Some(selected) = rfd::AsyncFileDialog::new()
                        .set_title("Choose a location for Sonora downloads")
                        .pick_folder()
                        .await
                    else {
                        return Ok(Value::Null);
                    };
                    selected.path().to_owned()
                };
                parent
                    .join("Sonora Downloads")
                    .join(downloads::digest(&user.scope))
            };
            if folder == user.folder {
                return Ok(Value::Null);
            }
            *state.proposal.lock().await = Some((user.scope, folder.clone()));
            Ok(info(&folder, &default))
        }
        "apply" => {
            let _lock = state
                .transfer
                .try_lock()
                .map_err(|_| "Wait for active downloads to finish or cancel them first.")?;
            let (scope, new) = state
                .proposal
                .lock()
                .await
                .take()
                .ok_or("Select a folder first.")?;
            if scope != user.scope {
                return Err("Account changed".into());
            }
            let session = state.file.clone();
            let dest = new.clone();
            let mut account = state.login.lock().await;
            if account.scope != scope {
                return Err("Account changed".into());
            }
            let leftovers = tauri::async_runtime::spawn_blocking(move || {
                relocate(&session, &scope, &user.folder, &dest)
            })
            .await
            .map_err(|e| e.to_string())?
            .map_err(|e| e.to_string())?;
            account.folder = new;
            let mut result = info(&account.folder, &default);
            result["leftovers"] = json!(leftovers);
            Ok(result)
        }
        _ => Err("Unknown storage action".into()),
    }
}

#[test]
fn move_preserves_unrelated_files_and_rejects_collisions() {
    let root = std::env::temp_dir().join(format!("sonora-storage-{}", Uuid::new_v4()));
    let session = root.join("session.bin");
    let old = default_folder(&session, "a");
    let new = root.join("other").join(downloads::digest("a"));
    let key = downloads::digest("track");
    fs::create_dir_all(&old).unwrap();
    fs::create_dir_all(&new).unwrap();
    fs::write(old.join(&key), b"audio").unwrap();
    fs::write(old.join(&key).with_extension("mime"), b"audio/mpeg").unwrap();
    fs::write(old.join("unrelated"), b"leave").unwrap();
    fs::write(new.join(&key), b"existing").unwrap();
    assert!(relocate(&session, "a", &old, &new).is_err());
    assert_eq!(fs::read(new.join(&key)).unwrap(), b"existing");
    fs::remove_file(new.join(&key)).unwrap();
    assert_eq!(relocate(&session, "a", &old, &new).unwrap(), 0);
    assert_eq!(load(&session, "a").unwrap(), new);
    assert_eq!(fs::read(new.join(&key)).unwrap(), b"audio");
    assert_eq!(fs::read(old.join("unrelated")).unwrap(), b"leave");
    assert!(!old.join(&key).exists());
    assert_eq!(relocate(&session, "a", &new, &old).unwrap(), 0);
    assert_eq!(load(&session, "a").unwrap(), old);
    assert_eq!(fs::read(old.join(&key)).unwrap(), b"audio");
}
