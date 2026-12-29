use super::{Result, installed};
use std::{fs::File, path::Path, process::Command};

pub(super) fn apply(_verified: File, path: &Path) -> Result<()> {
    if installed() {
        Command::new(path)
            .args(["/P", "/UPDATE", "/R"])
            .spawn()
            .map_err(|_| "Installer failed")?;
    } else {
        let target = std::env::current_exe().map_err(|_| "Missing path")?;
        self_replace::self_replace(path).map_err(|_| "Cannot replace")?;
        Command::new(target).spawn().map_err(|_| "Restart failed")?;
    }
    Ok(())
}
