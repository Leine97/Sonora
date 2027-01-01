// Only allow segments belonging to the current Audiobookshelf session.
// Relative references keep the loopback route and its account checks.
pub async fn playlist(mut response: reqwest::Response, path: &str) -> axum::response::Response {
    use axum::{http::StatusCode, response::IntoResponse};
    let mut data = Vec::new();
    loop {
        let chunk = match response.chunk().await {
            Ok(Some(c)) => c,
            Ok(None) => break,
            Err(_) => return StatusCode::BAD_GATEWAY.into_response(),
        };
        if data.len() + chunk.len() > 8 * 1024 * 1024 {
            return StatusCode::BAD_GATEWAY.into_response();
        }
        data.extend_from_slice(&chunk);
    }
    let Ok(text) = std::str::from_utf8(&data) else {
        return StatusCode::BAD_GATEWAY.into_response();
    };
    let dir = path.rsplit_once('/').unwrap().0;
    let mut out = String::new();
    for line in text.lines().map(str::trim) {
        if line.starts_with('#') {
            if line.to_ascii_uppercase().contains("URI=") {
                return StatusCode::BAD_GATEWAY.into_response();
            }
            out.push_str(line);
        } else if !line.is_empty() {
            let segment = line.split('?').next().unwrap();
            let name = segment.strip_prefix(&format!("{dir}/")).unwrap_or(segment);
            if !allowed(&format!("{dir}/{name}")) {
                return StatusCode::BAD_GATEWAY.into_response();
            }
            out.push_str(name);
        }
        out.push('\n');
    }
    ([("content-type", "application/vnd.apple.mpegurl")], out).into_response()
}
