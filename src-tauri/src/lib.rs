//! Screeps Client native shell.
//!
//! The webview talks to Screeps servers (official or private) through the
//! `sproxy` custom URI scheme handled here. This removes CORS restrictions
//! (screeps.com and private servers don't send CORS headers, and WebGL needs
//! CORS-clean images for textures) and adds a small disk cache for immutable
//! resources such as map tiles and room terrain.
//!
//! URL format (built by `src/lib/api/http.ts`):
//!   linux/macOS: sproxy://localhost/<scheme>/<host[:port]>/<path>?<query>
//!   windows:     http://sproxy.localhost/<scheme>/<host[:port]>/<path>?<query>

use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, SystemTime};

use sha2::{Digest, Sha256};
use tauri::http::{header, Request, Response, StatusCode};
use tauri::Manager;

struct ProxyState {
    client: reqwest::Client,
    cache_dir: Option<PathBuf>,
}

fn cors(builder: tauri::http::response::Builder) -> tauri::http::response::Builder {
    builder
        .header("Access-Control-Allow-Origin", "*")
        .header("Access-Control-Allow-Headers", "*")
        .header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
        .header(
            "Access-Control-Expose-Headers",
            "X-Token, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, Retry-After, X-Proxy-Cache",
        )
        // sproxy manages its own controlled disk cache; disable the WebView's hidden HTTP cache
        // so clearing proxy-cache takes effect immediately without stale map/badge responses.
        .header(header::CACHE_CONTROL, "no-store, no-cache, must-revalidate")
        .header(header::PRAGMA, "no-cache")
}

fn error_response(status: StatusCode, msg: &str) -> Response<Vec<u8>> {
    cors(Response::builder())
        .status(status)
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .body(msg.as_bytes().to_vec())
        .unwrap()
}

/// Decide how long a GET response may be served from the disk cache.
fn cache_ttl(url: &str) -> Option<Duration> {
    let lower = url.to_ascii_lowercase();
    let path_only = lower.split('?').next().unwrap_or(&lower);
    if lower.contains("/map/") && path_only.ends_with(".png") {
        // world map tiles (terrain images)
        Some(Duration::from_secs(12 * 3600))
    } else if lower.contains("/api/game/room-terrain") {
        Some(Duration::from_secs(7 * 24 * 3600))
    } else if lower.contains("/api/user/badge-svg") {
        Some(Duration::from_secs(6 * 3600))
    } else if (lower.contains("screeps") || lower.contains("amazonaws.com") || lower.contains("/decorations/"))
        && (path_only.ends_with(".png")
            || path_only.ends_with(".webp")
            || path_only.ends_with(".jpg")
            || path_only.ends_with(".jpeg")
            || path_only.ends_with(".svg"))
    {
        // Immutable official decoration & skin sprites (creep skins, wall/floor landscapes, graffiti)
        Some(Duration::from_secs(7 * 24 * 3600))
    } else {
        None
    }
}

fn target_url(request: &Request<Vec<u8>>) -> Option<String> {
    let uri = request.uri();
    let path = uri.path().trim_start_matches('/');
    let mut parts = path.splitn(3, '/');
    let scheme = parts.next()?;
    if scheme != "http" && scheme != "https" && scheme != "ws" && scheme != "wss" {
        return None;
    }
    let host = parts.next()?;
    if host.is_empty() {
        return None;
    }
    let rest = parts.next().unwrap_or("");
    let mut url = format!("{}://{}/{}", scheme, host, rest);
    if let Some(q) = uri.query() {
        url.push('?');
        url.push_str(q);
    }
    Some(url)
}

async fn read_cache(dir: &PathBuf, key: &str, ttl: Duration) -> Option<(Vec<u8>, String)> {
    let body_path = dir.join(key);
    let meta = tokio::fs::metadata(&body_path).await.ok()?;
    let age = SystemTime::now()
        .duration_since(meta.modified().ok()?)
        .unwrap_or_default();
    if age > ttl {
        return None;
    }
    let body = tokio::fs::read(&body_path).await.ok()?;
    let ctype = tokio::fs::read_to_string(dir.join(format!("{}.type", key)))
        .await
        .unwrap_or_else(|_| "application/octet-stream".into());
    Some((body, ctype))
}

async fn write_cache(dir: &PathBuf, key: &str, body: &[u8], ctype: &str) {
    if tokio::fs::create_dir_all(dir).await.is_ok() {
        let _ = tokio::fs::write(dir.join(key), body).await;
        let _ = tokio::fs::write(dir.join(format!("{}.type", key)), ctype).await;
    }
}

async fn handle(state: Arc<ProxyState>, request: Request<Vec<u8>>) -> Response<Vec<u8>> {
    if request.method() == tauri::http::Method::OPTIONS {
        return cors(Response::builder())
            .status(StatusCode::NO_CONTENT)
            .body(Vec::new())
            .unwrap();
    }
    let Some(url) = target_url(&request) else {
        return error_response(StatusCode::BAD_REQUEST, "invalid proxy url");
    };

    let is_get = request.method() == tauri::http::Method::GET;
    let ttl = if is_get { cache_ttl(&url) } else { None };
    let cache_key = hex::encode(Sha256::digest(url.as_bytes()));

    if let (Some(ttl), Some(dir)) = (ttl, state.cache_dir.as_ref()) {
        if let Some((body, ctype)) = read_cache(dir, &cache_key, ttl).await {
            return cors(Response::builder())
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, ctype)
                .header("X-Proxy-Cache", "HIT")
                .body(body)
                .unwrap();
        }
    }

    let method = reqwest::Method::from_bytes(request.method().as_str().as_bytes())
        .unwrap_or(reqwest::Method::GET);
    let mut req = state.client.request(method, &url);
    for (name, value) in request.headers().iter() {
        let n = name.as_str().to_ascii_lowercase();
        let forward = matches!(
            n.as_str(),
            "x-token" | "x-username" | "x-server-password" | "content-type" | "accept" | "authorization"
        );
        if forward {
            req = req.header(name.as_str(), value.as_bytes());
        }
    }
    if !is_get {
        req = req.body(request.body().clone());
    }

    let resp = match req.send().await {
        Ok(r) => r,
        Err(e) => {
            return error_response(StatusCode::BAD_GATEWAY, &format!("proxy error: {}", e));
        }
    };

    let status = resp.status().as_u16();
    let mut builder = cors(Response::builder()).status(status);
    let mut ctype = String::from("application/octet-stream");
    for (name, value) in resp.headers().iter() {
        let n = name.as_str().to_ascii_lowercase();
        if n == "content-type" {
            ctype = value.to_str().unwrap_or("application/octet-stream").to_string();
        }
        if matches!(
            n.as_str(),
            "content-type" | "x-token" | "x-ratelimit-limit" | "x-ratelimit-remaining" | "x-ratelimit-reset" | "retry-after"
        ) {
            builder = builder.header(name.as_str(), value.as_bytes());
        }
    }
    let body = match resp.bytes().await {
        Ok(b) => b.to_vec(),
        Err(e) => return error_response(StatusCode::BAD_GATEWAY, &format!("proxy read error: {}", e)),
    };

    if status == 200 {
        if let (Some(_), Some(dir)) = (ttl, state.cache_dir.as_ref()) {
            write_cache(dir, &cache_key, &body, &ctype).await;
        }
    }

    builder.body(body).unwrap()
}

#[tauri::command]
async fn clear_proxy_cache(app: tauri::AppHandle) -> Result<(), String> {
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| format!("failed to locate app cache dir: {}", e))?
        .join("proxy-cache");
    match tokio::fs::remove_dir_all(&dir).await {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(remove_err) => {
            // Fallback (e.g. directory handle briefly held on Windows): remove individual files.
            let mut rd = tokio::fs::read_dir(&dir)
                .await
                .map_err(|_| format!("failed to remove proxy cache: {}", remove_err))?;
            let mut last_err: Option<String> = None;
            while let Ok(Some(entry)) = rd.next_entry().await {
                let path = entry.path();
                let res = if path.is_dir() {
                    tokio::fs::remove_dir_all(&path).await
                } else {
                    tokio::fs::remove_file(&path).await
                };
                if let Err(e) = res {
                    if e.kind() != std::io::ErrorKind::NotFound {
                        last_err = Some(e.to_string());
                    }
                }
            }
            let _ = tokio::fs::remove_dir(&dir).await;
            if let Some(err) = last_err {
                Err(format!("failed to clear some proxy cache files: {}", err))
            } else {
                Ok(())
            }
        }
    }
}

#[tauri::command]
fn perf_enabled() -> bool {
    std::env::var_os("SCREEPS_PERF").is_some()
}

#[tauri::command]
fn perf_log(line: String) {
    if std::env::var_os("SCREEPS_PERF").is_some() {
        eprintln!("[PERF] {}", line);
    }
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    if !(trimmed.starts_with("https://") || trimmed.starts_with("http://")) {
        return Err("Only http:// and https:// URLs are allowed".into());
    }
    if trimmed.len() > 2048 || trimmed.chars().any(|c| c.is_control()) {
        return Err("Invalid URL".into());
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| format!("failed to launch browser: {}", e))?;
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        std::process::Command::new("powershell")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-WindowStyle",
                "Hidden",
                "-Command",
                "Start-Process -FilePath $env:SCREEPS_OPEN_URL",
            ])
            .env("SCREEPS_OPEN_URL", trimmed)
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("failed to launch browser: {}", e))?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| format!("failed to launch browser: {}", e))?;
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let client = reqwest::Client::builder()
        .user_agent(concat!("screeps-client/", env!("CARGO_PKG_VERSION")))
        .pool_max_idle_per_host(16)
        .timeout(Duration::from_secs(60))
        .build()
        .expect("failed to build http client");

    let state: Arc<std::sync::OnceLock<Arc<ProxyState>>> = Arc::new(std::sync::OnceLock::new());
    let state_for_setup = state.clone();
    let client_for_setup = client.clone();

    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            clear_proxy_cache,
            perf_enabled,
            perf_log,
            open_external_url
        ])
        .setup(move |app| {
            let cache_dir = app.path().app_cache_dir().ok().map(|d| d.join("proxy-cache"));
            let _ = state_for_setup.set(Arc::new(ProxyState {
                client: client_for_setup.clone(),
                cache_dir,
            }));
            Ok(())
        })
        .register_asynchronous_uri_scheme_protocol("sproxy", move |_ctx, request, responder| {
            let state = state.get().cloned().unwrap_or_else(|| {
                Arc::new(ProxyState { client: client.clone(), cache_dir: None })
            });
            tauri::async_runtime::spawn(async move {
                let response = handle(state, request).await;
                responder.respond(response);
            });
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
