//! Screeps Client native shell.
//!
//! Media assets (`<img>`, WebGL textures, SVGs) load through the `sproxy` custom
//! URI scheme implemented here (CORS-clean + disk cache), while API requests go
//! through the `proxy_request` IPC command using the same HTTP client and cache
//! (avoiding iOS WKWebView `WKURLSchemeHandler` POST-body bugs and Android scheme
//! quirks).
//!
//! URI scheme format (built by `src/lib/api/http.ts`):
//!   linux/macOS/iOS: sproxy://localhost/<scheme>/<host[:port]>/<path>?<query>
//!   windows/android: http://sproxy.localhost/<scheme>/<host[:port]>/<path>?<query>

#[cfg(target_os = "macos")]
mod private_socket;

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, OnceLock};
use std::time::{Duration, SystemTime};

use base64::Engine as _;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::http::{header, Request, Response, StatusCode};
use tauri::Manager;
use tauri_plugin_opener::OpenerExt;

struct ProxyState {
    client: reqwest::Client,
    cache_dir: Option<PathBuf>,
}

struct ManagedProxy(Arc<OnceLock<Arc<ProxyState>>>);

struct ProxyResult {
    status: u16,
    headers: HashMap<String, String>,
    body: Vec<u8>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProxyRequestInput {
    method: String,
    url: String,
    #[serde(default)]
    headers: HashMap<String, String>,
    body_text: Option<String>,
    body_base64: Option<String>,
    #[serde(default)]
    raw: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ProxyResponseOutput {
    status: u16,
    headers: HashMap<String, String>,
    body_text: Option<String>,
    body_base64: Option<String>,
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

async fn execute_proxy(
    state: Arc<ProxyState>,
    method_str: &str,
    url: &str,
    req_headers: Vec<(String, Vec<u8>)>,
    body_bytes: Option<Vec<u8>>,
) -> Result<ProxyResult, String> {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("invalid proxy url".into());
    }

    let is_get = method_str.eq_ignore_ascii_case("GET");
    let ttl = if is_get { cache_ttl(url) } else { None };
    let cache_key = hex::encode(Sha256::digest(url.as_bytes()));

    if let (Some(ttl), Some(dir)) = (ttl, state.cache_dir.as_ref()) {
        if let Some((body, ctype)) = read_cache(dir, &cache_key, ttl).await {
            let mut headers = HashMap::new();
            headers.insert("content-type".into(), ctype);
            headers.insert("x-proxy-cache".into(), "HIT".into());
            return Ok(ProxyResult {
                status: 200,
                headers,
                body,
            });
        }
    }

    let method = reqwest::Method::from_bytes(method_str.as_bytes()).unwrap_or(reqwest::Method::GET);
    let mut req = state.client.request(method, url);
    for (name, value) in req_headers {
        let n = name.to_ascii_lowercase();
        let forward = matches!(
            n.as_str(),
            "x-token" | "x-username" | "x-server-password" | "content-type" | "accept" | "authorization"
        );
        if forward {
            req = req.header(name, value);
        }
    }
    if !is_get {
        if let Some(body) = body_bytes {
            req = req.body(body);
        }
    }

    let resp = req
        .send()
        .await
        .map_err(|e| format!("proxy error: {}", e))?;

    let status = resp.status().as_u16();
    let mut headers = HashMap::new();
    let mut ctype = String::from("application/octet-stream");
    for (name, value) in resp.headers().iter() {
        let n = name.as_str().to_ascii_lowercase();
        if n == "content-type" {
            ctype = value.to_str().unwrap_or("application/octet-stream").to_string();
        }
        if matches!(
            n.as_str(),
            "content-type"
                | "x-token"
                | "x-ratelimit-limit"
                | "x-ratelimit-remaining"
                | "x-ratelimit-reset"
                | "retry-after"
        ) {
            if let Ok(val) = value.to_str() {
                headers.insert(n, val.to_string());
            }
        }
    }
    let body = resp
        .bytes()
        .await
        .map_err(|e| format!("proxy read error: {}", e))?
        .to_vec();

    if status == 200 {
        if let (Some(_), Some(dir)) = (ttl, state.cache_dir.as_ref()) {
            write_cache(dir, &cache_key, &body, &ctype).await;
        }
    }

    Ok(ProxyResult {
        status,
        headers,
        body,
    })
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

    let method = request.method().as_str().to_string();
    let req_headers: Vec<(String, Vec<u8>)> = request
        .headers()
        .iter()
        .map(|(k, v)| (k.as_str().to_string(), v.as_bytes().to_vec()))
        .collect();
    let body = if method.eq_ignore_ascii_case("GET") {
        None
    } else {
        Some(request.body().clone())
    };

    match execute_proxy(state, &method, &url, req_headers, body).await {
        Ok(res) => {
            let mut builder = cors(Response::builder()).status(res.status);
            for (k, v) in res.headers {
                builder = builder.header(k.as_str(), v.as_str());
            }
            builder.body(res.body).unwrap()
        }
        Err(msg) => error_response(StatusCode::BAD_GATEWAY, &msg),
    }
}

#[tauri::command]
async fn proxy_request(
    managed: tauri::State<'_, ManagedProxy>,
    input: ProxyRequestInput,
) -> Result<ProxyResponseOutput, String> {
    let state = managed
        .0
        .get()
        .cloned()
        .ok_or_else(|| "proxy state not initialized".to_string())?;

    let req_headers: Vec<(String, Vec<u8>)> = input
        .headers
        .into_iter()
        .map(|(k, v)| (k, v.into_bytes()))
        .collect();

    let body = if let Some(b64) = input.body_base64 {
        Some(
            base64::engine::general_purpose::STANDARD
                .decode(b64)
                .map_err(|e| format!("invalid base64 body: {}", e))?,
        )
    } else {
        input.body_text.map(|s| s.into_bytes())
    };

    let res = execute_proxy(state, &input.method, &input.url, req_headers, body).await?;
    let (body_text, body_base64) = if input.raw {
        (
            None,
            Some(base64::engine::general_purpose::STANDARD.encode(&res.body)),
        )
    } else {
        (Some(String::from_utf8_lossy(&res.body).into_owned()), None)
    };

    Ok(ProxyResponseOutput {
        status: res.status,
        headers: res.headers,
        body_text,
        body_base64,
    })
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
fn open_external_url(app: tauri::AppHandle, url: String) -> Result<(), String> {
    let trimmed = url.trim();
    if !(trimmed.starts_with("https://") || trimmed.starts_with("http://")) {
        return Err("Only http:// and https:// URLs are allowed".into());
    }
    if trimmed.len() > 2048 || trimmed.chars().any(|c| c.is_control()) {
        return Err("Invalid URL".into());
    }
    app.opener()
        .open_url(trimmed, None::<&str>)
        .map_err(|e| format!("failed to open url: {}", e))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let client = reqwest::Client::builder()
        .user_agent(concat!("screeps-client/", env!("CARGO_PKG_VERSION")))
        .pool_max_idle_per_host(16)
        .timeout(Duration::from_secs(60))
        .build()
        .expect("failed to build http client");

    let state: Arc<OnceLock<Arc<ProxyState>>> = Arc::new(OnceLock::new());
    let state_for_setup = state.clone();
    let state_for_managed = state.clone();
    let client_for_setup = client.clone();

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(ManagedProxy(state_for_managed))
        .invoke_handler(tauri::generate_handler![
            proxy_request,
            clear_proxy_cache,
            perf_enabled,
            perf_log,
            open_external_url,
            #[cfg(target_os = "macos")]
            private_socket::open_private_socket,
            #[cfg(target_os = "macos")]
            private_socket::send_private_socket,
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
                Arc::new(ProxyState {
                    client: client.clone(),
                    cache_dir: None,
                })
            });
            tauri::async_runtime::spawn(async move {
                let response = handle(state, request).await;
                responder.respond(response);
            });
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
