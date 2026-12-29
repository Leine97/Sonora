use super::*;
#[cfg(target_os = "android")]
use tauri::AppHandle;
#[cfg(windows)]
use tauri::{
    AppHandle, WebviewUrl, WebviewWindowBuilder,
    webview::{Cookie, NewWindowResponse},
};

fn admin_type(user: &Value) -> bool {
    matches!(user["type"].as_str(), Some("admin" | "root")) && user["isActive"] != false
}
#[cfg(windows)]
const CURRENT: &str = "management";
#[cfg(windows)]
const CLASSIC: &str = "management-classic";

#[cfg(windows)]
fn close_window(app: &AppHandle, label: &str) {
    if let Some(window) = app.get_webview_window(label) {
        let _ = window.destroy();
    }
}
#[cfg(target_os = "android")]
pub(super) fn close(_: &AppHandle) {}
#[cfg(windows)]
pub(super) fn close(app: &AppHandle) {
    close_window(app, CURRENT);
    close_window(app, CLASSIC);
}

fn classic_markup(html: &str) -> Option<bool> {
    if html.contains("__NUXT__") || html.contains("/_nuxt/") || html.contains("id=\"__nuxt\"") {
        Some(true)
    } else if html.contains("__NEXT_DATA__")
        || html.contains("/_next/")
        || html.contains("self.__next_f")
    {
        Some(false)
    } else {
        None
    }
}

async fn detect_classic(client: &Client, server: &str) -> Result<bool> {
    // Static Nuxt deployments commonly redirect /login to /login/. Never
    // classify a redirect body, follow an arbitrary Location, or send tokens.
    for path in ["/login", "/login/", "/config/", "/settings/general"] {
        let response = client
            .get(format!("{server}{path}"))
            .timeout(Duration::from_secs(8))
            .send()
            .await
            .map_err(error)?;
        if !response.status().is_success() {
            continue;
        }
        let html = response.text().await.map_err(error)?;
        if let Some(classic) = classic_markup(&html) {
            return Ok(classic);
        }
    }
    Err("Could not identify the Audiobookshelf web client. Select Classic or Current in Server console.".into())
}
#[tauri::command]
pub(super) async fn manage(
    app: AppHandle,
    state: tauri::State<'_, Shared>,
    action: String,
    id: String,
    legacy: Option<bool>,
) -> Result<Value> {
    let who = state.api(Method::GET, "/api/me", &Value::Null).await?;
    if !admin_type(&who) {
        close(&app);
        return Err("This account no longer has administrator access.".into());
    }
    match action.as_str() {
        "scan" if safe_id(&id) => {
            return state
                .api(
                    Method::POST,
                    &format!("/api/libraries/{id}/scan"),
                    &json!({}),
                )
                .await;
        }
        "backup" => return state.api(Method::POST, "/api/backups", &json!({})).await,
        "overview" => {
            let users = state.api(Method::GET, "/api/users", &Value::Null).await?;
            let online = state
                .api(Method::GET, "/api/users/online", &Value::Null)
                .await
                .unwrap_or_default();
            let backups = state
                .api(Method::GET, "/api/backups", &Value::Null)
                .await
                .unwrap_or_default();
            let accounts=users["users"].as_array().into_iter().flatten().map(|u|json!({"id":u["id"],"username":u["username"],"type":u["type"],"active":u["isActive"]})).collect::<Vec<_>>();
            return Ok(
                json!({"users":accounts,"online":online["usersOnline"].as_array().map(Vec::len),"sessions":online["openSessions"].as_array().map(Vec::len),"backups":backups["backups"].as_array().map(Vec::len)}),
            );
        }
        "open" => {}
        _ => return Err("Unsupported management action".into()),
    }
    let login = state.login.lock().await.clone();
    #[cfg(windows)]
    let base = Url::parse(&login.server).map_err(|e| e.to_string())?;
    let legacy = match legacy {
        Some(v) => v,
        None => detect_classic(&state.http, &login.server).await?,
    };
    let section = match (id.as_str(), legacy) {
        ("general", true) => "",
        ("logs", true) => "log",
        ("listening-sessions", true) => "sessions",
        (
            "general"
            | "libraries"
            | "users"
            | "api-keys"
            | "listening-sessions"
            | "backups"
            | "logs"
            | "notifications"
            | "email"
            | "item-metadata-utils"
            | "rss-feeds"
            | "authentication",
            _,
        ) => &id,
        _ => return Err("Invalid server page".into()),
    };
    let route = if legacy {
        if section.is_empty() {
            "/config/".to_owned()
        } else {
            format!("/config/{section}/")
        }
    } else {
        format!("/settings/{section}")
    };
    let url = Url::parse(&format!("{}{route}", login.server)).map_err(|e| e.to_string())?;
    #[cfg(target_os = "android")]
    return phone::call("browse", json!({"url":url.as_str()}));
    #[cfg(windows)]
    {
        let (label, other) = if legacy {
            (CLASSIC, CURRENT)
        } else {
            (CURRENT, CLASSIC)
        };
        close_window(&app, other);
        if let Some(win) = app.get_webview_window(label) {
            win.navigate(url).map_err(|e| e.to_string())?;
            let _ = win.unminimize();
            let _ = win.set_focus();
            return Ok(Value::Null);
        }
        // The remote web client has no Sonora IPC privileges. Only the access token
        // is shared, so the two clients cannot race to rotate a refresh token.
        let origin = base.origin();
        let path = base.path().trim_end_matches('/').to_owned();
        let scope = path.clone();
        let mut builder = WebviewWindowBuilder::new(
            &app,
            label,
            WebviewUrl::External("about:blank".parse().unwrap()),
        )
        .title(format!(
            "Audiobookshelf · {}",
            base.host_str().unwrap_or_default()
        ))
        .inner_size(1280., 850.)
        .min_inner_size(800., 560.)
        .incognito(true)
        .data_directory(state.file.with_file_name("admin-view"))
        .on_navigation(move |dest| {
            dest.as_str() == "about:blank"
                || (dest.origin() == origin
                    && (dest.path() == scope || dest.path().starts_with(&format!("{scope}/"))))
        })
        .on_new_window(|_, _| NewWindowResponse::Deny);
        if legacy {
            builder=builder.initialization_script(format!("if(location.origin==={} && location.pathname.startsWith({}) && !sessionStorage.getItem('sonora-initialized')){{localStorage.setItem('token',{});sessionStorage.setItem('sonora-initialized','yes')}}",json!(base.origin().ascii_serialization()),json!(format!("{path}/")),json!(login.access)));
        }
        if state.login.lock().await.access != login.access {
            return Err("Session changed. Reopen management.".into());
        }
        let win = builder.build().map_err(|e| e.to_string())?;
        if !legacy {
            let cookie = Cookie::build(("access_token", login.access))
                .domain(base.host_str().unwrap().to_string())
                .path(if path.is_empty() {
                    "/".to_owned()
                } else {
                    path
                })
                .http_only(true)
                .secure(base.scheme() == "https")
                .build();
            if let Err(e) = win.set_cookie(cookie) {
                close(&app);
                return Err(e.to_string());
            }
        }
        win.navigate(url).map_err(|e| e.to_string())?;
        Ok(Value::Null)
    }
}
#[test]
fn roles() {
    for role in ["user", "guest", "admin", "root", ""] {
        assert_eq!(
            admin_type(&json!({"type":role})),
            matches!(role, "admin" | "root")
        )
    }
}

#[test]
fn detect_web_clients() {
    assert_eq!(classic_markup("<title>Redirecting</title>"), None);
    assert_eq!(
        classic_markup("<script src='/audiobookshelf/_nuxt/chunk.js'></script>"),
        Some(true)
    );
    assert_eq!(
        classic_markup("<script src='/_next/static/main.js'></script>"),
        Some(false)
    );
    assert_eq!(classic_markup("Cannot GET /settings/general"), None);
}
