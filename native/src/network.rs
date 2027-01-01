use crate::playback::{digest, root};
use axum::{
    Router,
    body::Body,
    extract::State,
    http::{HeaderMap, StatusCode, Uri},
    response::{IntoResponse, Response},
};
include!("../../src-tauri/src/media_paths.rs");
include!("../../src-tauri/src/playlist.rs");
#[derive(Clone)]
pub(super) struct ClientHandle(Arc<Backend>);
impl ClientHandle {
    pub async fn get(self, path: String) -> Result<reqwest::Response> {
        self.0
            .request(Method::GET, &path, &Value::Null, None, false)
            .await
    }
    pub async fn api(&self, method: Method, path: &str, data: Value) -> Result<Value> {
        self.0.api(method, path, &data).await
    }
    pub async fn server(&self) -> String {
        self.0.login.lock().await.server.clone()
    }
    pub async fn account(&self) -> String {
        self.0.login.lock().await.scope.clone()
    }
    pub async fn scope(&self, user: &Value) -> Result<String> {
        let mut login = self.0.login.lock().await;
        let scope = digest(&format!(
            "{}|{}",
            login.server,
            user["id"].as_str().ok_or("Missing user")?
        ));
        login.scope = scope.clone();
        login.username = text(&user["username"]);
        login.download = user["permissions"]["download"] == true;
        if login.remember {
            vault::save(&self.0.file, &login)?
        }
        Ok(scope)
    }
    pub fn source(&self, path: &str) -> Result<String> {
        if allowed(path) && (path.contains("/file/") || path.starts_with("/hls/")) {
            Ok(format!("{}{path}", self.0.media))
        } else {
            Err("Unsupported audio path".into())
        }
    }
    pub async fn connect(credentials: Option<(String, String, String, bool)>) -> Result<Self> {
        let dir = root();
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .map_err(|e| e.to_string())?;
        let secret = format!("/{}", uuid::Uuid::new_v4());
        let base = format!(
            "http://{}{secret}",
            listener.local_addr().map_err(|e| e.to_string())?
        );
        let backend = Arc::new(Backend::new(dir, false, base, secret).map_err(error)?);
        let mut login = if let Some((server, user, password, remember)) = credentials {
            let mut login = Login {
                server: server_url(server.trim())?,
                ..Default::default()
            };
            backend
                .authenticate(
                    &mut login,
                    Some(json!({"username":user.trim(),"password":password})),
                )
                .await?;
            login.remember = remember;
            if !remember && backend.file.exists() {
                std::fs::remove_file(&backend.file).map_err(|e| e.to_string())?;
            }
            login
        } else if backend.file.exists() {
            let mut l = backend.remembered()?;
            l.remember = true;
            l
        } else if std::env::args().any(|a| a == "--library") {
            // A transitional launch option for existing Windows installations. Never rotate another instance's session.
            let mut l = vault::load(&root().parent().unwrap().join("app.sonora.abs/session.bin"))?;
            l.refresh.clear();
            l.remember = false;
            l
        } else {
            return Err("".into());
        };
        login.server = server_url(&login.server)?;
        *backend.login.lock().await = login;
        let router = Router::new().fallback(stream).with_state(backend.clone());
        tokio::spawn(async move {
            let _ = axum::serve(listener, router).await;
        });
        Ok(Self(backend))
    }
}
async fn stream(State(state): State<Shared>, uri: Uri, headers: HeaderMap) -> Response {
    let Some(path) = uri.path().strip_prefix(&state.secret) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    if !allowed(path) || !(path.contains("/file/") || path.starts_with("/hls/")) {
        return StatusCode::NOT_FOUND.into_response();
    }
    let range = headers.get("range").and_then(|v| v.to_str().ok());
    let Ok(r) = state
        .request(Method::GET, path, &Value::Null, range, true)
        .await
    else {
        return StatusCode::BAD_GATEWAY.into_response();
    };
    if path.ends_with(".m3u8") && r.status().is_success() {
        return playlist(r, path).await;
    }
    let mut builder = Response::builder().status(r.status());
    for key in [
        "content-type",
        "content-length",
        "content-range",
        "accept-ranges",
    ] {
        if let Some(value) = r.headers().get(key) {
            builder = builder.header(key, value)
        }
    }
    builder.body(Body::from_stream(r.bytes_stream())).unwrap()
}
