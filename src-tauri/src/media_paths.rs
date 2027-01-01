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
