import { Channel, invoke, isTauri } from '@tauri-apps/api/core';

type Frame = { event: 'open' } | { event: 'text'; data: string } | { event: 'close' };
export type SocketTransport = WebSocket | PrivateSocket;

export function createSocket(url: string, privateServer: boolean): SocketTransport {
  if (import.meta.env.TAURI_ENV_PLATFORM === 'darwin' && privateServer && /^ws:\/\//i.test(url) && isTauri()) {
    return new PrivateSocket(url);
  }
  return new WebSocket(url);
}

// Keep auth, GZIP, reconnect/backoff and subscriptions in ScreepsSocket. The
// macOS transport only replaces WKWebView for an explicitly selected ws:// URL.
class PrivateSocket {
  readyState: number = WebSocket.CONNECTING;
  onopen: (() => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;

  private readonly id: Promise<number>;
  private sends = Promise.resolve();

  constructor(url: string) {
    const events = new Channel<Frame>();
    events.onmessage = (frame) => {
      if (this.readyState === WebSocket.CLOSED) return;
      if (frame.event === 'open') {
        this.readyState = WebSocket.OPEN;
        this.onopen?.();
      } else if (frame.event === 'text') {
        this.onmessage?.(new MessageEvent('message', { data: frame.data }));
      } else {
        this.finish();
      }
    };
    this.id = invoke<number>('open_private_socket', { url, events });
    this.id.catch(() => this.finish());
  }

  // Serialize IPC calls so gzip and auth precede subscriptions even when
  // the channel's open event arrives before the command resolves.
  send(text: string) {
    if (this.readyState !== WebSocket.OPEN) throw new Error('Socket is not open');
    this.sends = this.sends.then(async () => {
      const rid = await this.id;
      if (this.readyState === WebSocket.OPEN) await invoke('send_private_socket', { rid, text });
    }).catch(() => this.close());
  }

  close() {
    if (this.readyState === WebSocket.CLOSED) return;
    this.finish();
    this.id.then((rid) => invoke('send_private_socket', { rid, text: null })).catch(() => {});
  }

  private finish() {
    if (this.readyState === WebSocket.CLOSED) return;
    this.readyState = WebSocket.CLOSED;
    this.onclose?.();
  }
}
