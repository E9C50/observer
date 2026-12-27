//! macOS WKWebView can reject ws:// before the handshake (ATS -1022).
//! Only handle the cleartext Screeps socket here. HTTPS servers stay on WebKit.

use futures_util::{SinkExt, StreamExt};
use serde::Serialize;
use std::time::Duration;
use tauri::{ipc::Channel, Manager, Resource, ResourceId, Webview};
use tokio::{sync::mpsc, time::timeout};
use tokio_tungstenite::{connect_async, tungstenite::Message};

const IO_TIMEOUT: Duration = Duration::from_secs(12);

struct Socket(mpsc::Sender<String>);
impl Resource for Socket {}

#[derive(Serialize)]
#[serde(tag = "event", content = "data", rename_all = "lowercase")]
pub enum Frame {
    Open,
    Text(String),
    Close,
}

fn endpoint(url: &str) -> Result<reqwest::Url, &'static str> {
    let url = reqwest::Url::parse(url).map_err(|_| "Invalid private server URL")?;
    if url.scheme() != "ws"
        || url.host().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || !url.path().ends_with("/socket/websocket")
    {
        return Err("Expected a private server WebSocket endpoint");
    }
    Ok(url)
}

#[tauri::command]
pub fn open_private_socket(
    webview: Webview,
    url: String,
    events: Channel<Frame>,
) -> Result<ResourceId, &'static str> {
    let url = endpoint(&url)?;
    let (sender, receiver) = mpsc::channel(128);
    let rid = webview.resources_table().add(Socket(sender));
    tauri::async_runtime::spawn(async move {
        relay(url, receiver, |event| events.send(event).is_ok()).await;
        let _ = webview.resources_table().take::<Socket>(rid);
        let _ = events.send(Frame::Close);
    });
    Ok(rid)
}

// Removing the webview resource drops its only sender, including during connect.
#[tauri::command]
pub fn send_private_socket(
    webview: Webview,
    rid: ResourceId,
    text: Option<String>,
) -> Result<(), &'static str> {
    let mut resources = webview.resources_table();
    if let Some(text) = text {
        let socket = resources.get::<Socket>(rid).map_err(|_| "Socket closed")?;
        socket.0.try_send(text).map_err(|_| "Cannot queue frame")?;
    } else {
        let _ = resources.take::<Socket>(rid);
    }
    Ok(())
}

async fn relay(
    url: reqwest::Url,
    mut outgoing: mpsc::Receiver<String>,
    mut emit: impl FnMut(Frame) -> bool,
) {
    let mut socket = tokio::select! {
        _ = outgoing.recv() => return,
        result = timeout(IO_TIMEOUT, connect_async(url.as_str())) => match result {
            Ok(Ok((socket, _))) => socket,
            _ => return,
        }
    };
    if !emit(Frame::Open) {
        return;
    }
    loop {
        let result = tokio::select! {
            incoming = socket.next() => match incoming {
                Some(Ok(Message::Text(text))) => {
                    if !emit(Frame::Text(text.to_string())) {
                        return;
                    }
                    continue;
                }
                Some(Ok(Message::Ping(_))) => timeout(IO_TIMEOUT, socket.flush()).await,
                Some(Ok(Message::Close(_))) => {
                    let _ = timeout(IO_TIMEOUT, socket.flush()).await;
                    return;
                }
                Some(Err(_)) | None => return,
                _ => continue,
            },
            text = outgoing.recv() => match text {
                Some(text) => timeout(IO_TIMEOUT, socket.send(Message::Text(text.into()))).await,
                None => {
                    let _ = timeout(IO_TIMEOUT, socket.close(None)).await;
                    return;
                }
            },
        };
        if !matches!(result, Ok(Ok(()))) {
            return;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::net::TcpListener;
    use tokio_tungstenite::accept_async;

    #[test]
    fn only_plain_screeps_endpoints() {
        for url in [
            "ws://127.0.0.1:21025/socket/websocket",
            "ws://[::1]:21025/world/socket/websocket",
            "ws://example.test/prefix/socket/websocket",
        ] {
            assert!(endpoint(url).is_ok());
        }
        for url in [
            "wss://example.test/socket/websocket",
            "http://example.test/socket/websocket",
            "ws://user:pass@example.test/socket/websocket",
            "ws://example.test/api/other",
            "ws://example.test/socket/websocket?key=value",
            "ws://example.test/socket/websocket#fragment",
        ] {
            assert!(endpoint(url).is_err());
        }
    }

    #[tokio::test]
    async fn forwards_text_in_order_until_remote_close() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = endpoint(&format!(
            "ws://{}/socket/websocket",
            listener.local_addr().unwrap()
        ))
        .unwrap();
        let (tx, rx) = mpsc::channel(4);
        let mut received = Vec::new();
        let client = relay(url, rx, |frame| {
            match frame {
                Frame::Open => {
                    tx.try_send("gzip on".to_owned()).unwrap();
                    tx.try_send("subscribe sample".to_owned()).unwrap();
                }
                Frame::Text(s) => received.push(s),
                Frame::Close => unreachable!(),
            }
            true
        });
        let server = async {
            let (stream, _) = listener.accept().await.unwrap();
            let mut ws = accept_async(stream).await.unwrap();
            for expected in ["gzip on", "subscribe sample"] {
                let message = ws.next().await.unwrap().unwrap();
                assert_eq!(message.to_text().unwrap(), expected);
                ws.send(message).await.unwrap();
            }
            ws.close(None).await.unwrap();
        };
        timeout(Duration::from_secs(5), async {
            tokio::join!(client, server);
        })
        .await
        .unwrap();
        assert_eq!(received, ["gzip on", "subscribe sample"]);
    }

    #[tokio::test]
    async fn dropping_the_sender_cancels_an_unfinished_handshake() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = endpoint(&format!(
            "ws://{}/socket/websocket",
            listener.local_addr().unwrap()
        ))
        .unwrap();
        let (tx, rx) = mpsc::channel(1);
        let client = relay(url, rx, |_| panic!("socket should never open"));
        let server = async {
            let (stream, _) = listener.accept().await.unwrap();
            drop(tx);
            stream
        };
        timeout(Duration::from_secs(5), async {
            tokio::join!(client, server)
        })
        .await
        .unwrap();
    }
}
