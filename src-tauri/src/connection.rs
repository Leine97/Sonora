#[derive(Clone, Serialize, Deserialize, Default)]
struct Login {
    #[serde(skip)]
    folder: PathBuf,
    #[serde(default)]
    scope: String,
    #[serde(default)]
    username: String,
    #[serde(default)]
    download: bool,
    server: String,
    access: String,
    refresh: String,
    #[serde(skip)]
    remember: bool,
}
struct Backend {
    fixture: bool,
    proposal: Mutex<Option<(String, PathBuf)>>,
    transfer: Mutex<()>,
    http: Client,
    login: Mutex<Login>,
    file: PathBuf,
    media: String,
    secret: String,
}
type Shared = Arc<Backend>;

fn server_url(input: &str) -> Result<String> {
    let url =
        Url::parse(input.trim()).map_err(|_| "Enter the full server URL, including https://")?;
    if !matches!(url.scheme(), "http" | "https")
        || !url.has_host()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(
            "Use an HTTP or HTTPS server address without credentials or query parameters.".into(),
        );
    }
    Ok(url.as_str().trim_end_matches('/').to_owned())
}
fn error(e: reqwest::Error) -> String {
    e.without_url().to_string()
}
async fn decode(r: reqwest::Response) -> Result<Value> {
    let status = r.status();
    if status == 401 {
        return Err("Sign in again or check your credentials.".into());
    }
    if !status.is_success() {
        return Err(format!("Audiobookshelf returned {status}"));
    }
    let bytes = r.bytes().await.map_err(error)?;
    if bytes.is_empty() || bytes == "OK" {
        return Ok(Value::Null);
    }
    serde_json::from_slice(&bytes).map_err(|_| {
        "Expected Audiobookshelf data. Check your server address and reverse proxy.".into()
    })
}
impl Backend {
    async fn authenticate(&self, login: &mut Login, password: Option<Value>) -> Result<()> {
        let request = if let Some(body) = password {
            self.http
                .post(format!("{}/login", login.server))
                .header("x-return-tokens", "true")
                .json(&body)
        } else {
            self.http
                .post(format!("{}/auth/refresh", login.server))
                .header("x-refresh-token", &login.refresh)
        };
        let data = decode(
            request
                .timeout(Duration::from_secs(22))
                .send()
                .await
                .map_err(error)?,
        )
        .await?;
        let user = &data["user"];
        login.access = user["accessToken"]
            .as_str()
            .or_else(|| user["token"].as_str())
            .ok_or("Server did not return an access token.")?
            .into();
        login.refresh = user["refreshToken"].as_str().unwrap_or_default().into();
        if login.remember {
            vault::save(&self.file, login)?
        }
        Ok(())
    }
    async fn request(
        &self,
        method: Method,
        path: &str,
        body: &Value,
        range: Option<&str>,
        media: bool,
    ) -> Result<reqwest::Response> {
        let mut credentials = self.login.lock().await.clone();
        if credentials.access.is_empty() {
            return Err("Please sign in.".into());
        }
        for attempt in 0..2 {
            let mut req = self
                .http
                .request(method.clone(), format!("{}{path}", credentials.server))
                .bearer_auth(&credentials.access);
            if let Some(value) = range {
                req = req.header("range", value)
            }
            if !body.is_null() {
                req = req.json(body)
            }
            if !media {
                req = req.timeout(Duration::from_secs(60))
            }
            let response = req.send().await.map_err(error)?;
            if response.status() != 401 || attempt == 1 || credentials.refresh.is_empty() {
                return Ok(response);
            }
            // Only one request may rotate a refresh token at a time.
            let mut current = self.login.lock().await;
            if current.server != credentials.server || current.scope != credentials.scope {
                return Err("Account changed".into());
            }
            if current.access == credentials.access {
                self.authenticate(&mut current, None).await?
            }
            credentials = current.clone();
        }
        unreachable!()
    }
    async fn api(&self, method: Method, path: &str, body: &Value) -> Result<Value> {
        decode(self.request(method, path, body, None, false).await?).await
    }
}
impl Backend {
    fn new(
        dir: PathBuf,
        fixture: bool,
        media: String,
        secret: String,
    ) -> std::result::Result<Self, reqwest::Error> {
        Ok(Backend {
            fixture,
            proposal: Mutex::default(),
            transfer: Mutex::new(()),
            http: Client::builder()
                .user_agent(format!(
                    "Sonora/{} {}",
                    env!("CARGO_PKG_VERSION"),
                    std::env::consts::OS
                ))
                .redirect(reqwest::redirect::Policy::none())
                .connect_timeout(Duration::from_secs(12))
                .build()?,
            file: dir.join("session.bin"),
            login: Mutex::default(),
            media,
            secret,
        })
    }
    fn remembered(&self) -> Result<Login> {
        vault::load(&self.file)
    }
}
