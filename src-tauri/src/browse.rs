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
