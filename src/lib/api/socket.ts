/**
 * Screeps websocket client (raw SockJS websocket endpoint `/socket/websocket`).
 *
 * Protocol (see @screeps/backend socket/server.js):
 *  server -> "time <ms>", "protocol <n>", "package <n>", "auth ok <token>", "auth failed",
 *            JSON `[channel, data]`, or "gz:<base64 zlib deflate of the JSON>"
 *  client -> "auth <token>", "subscribe <channel>", "unsubscribe <channel>", "gzip on|off"
 */
import { inflate } from 'pako';

export type ChannelHandler = (data: any, channel: string) => void;

type State = 'idle' | 'connecting' | 'open' | 'authed' | 'closed';

export class ScreepsSocket {
  private ws: WebSocket | null = null;
  private handlers = new Map<string, Set<ChannelHandler>>();
  private patternHandlers: { re: RegExp; fn: ChannelHandler }[] = [];
  private subscribed = new Set<string>();
  private reconnectTimer: any = null;
  private reconnectDelay = 1000;
  private manualClose = false;
  private authResolve: ((ok: boolean) => void) | null = null;
  state: State = 'idle';
  token: string | null = null;
  onStateChange: ((s: State) => void) | null = null;
  onToken: ((t: string) => void) | null = null;
  onTime: ((t: number) => void) | null = null;
  bytesReceived = 0;
  messagesReceived = 0;
  /** max single onMessage processing ms since last reset (for perf diagnostics) */
  perfMaxMsgMs = 0;
  perfTotalMsgMs = 0;
  perfMsgCount = 0;
  perfMaxMsgChannel = '';

  constructor(private url: string, private getToken: () => string | null) {}

  private setState(s: State) {
    this.state = s;
    this.onStateChange?.(s);
  }

  connect(): Promise<boolean> {
    this.manualClose = false;
    return new Promise((resolve) => {
      this.setState('connecting');
      let ws: WebSocket;
      try {
        ws = new WebSocket(this.url);
      } catch (e) {
        console.error('[socket] failed to create', e);
        this.scheduleReconnect();
        resolve(false);
        return;
      }
      this.ws = ws;
      ws.onopen = () => {
        this.reconnectDelay = 1000;
        this.setState('open');
        ws.send('gzip on');
        const token = this.getToken();
        if (token) {
          this.authResolve = (ok) => {
            resolve(ok);
          };
          ws.send(`auth ${token}`);
        } else {
          resolve(true);
        }
      };
      ws.onmessage = (ev) => this.onMessage(ev.data);
      ws.onerror = () => {
        /* handled by onclose */
      };
      ws.onclose = () => {
        this.ws = null;
        this.setState('closed');
        if (this.authResolve) {
          this.authResolve(false);
          this.authResolve = null;
        }
        if (!this.manualClose) this.scheduleReconnect();
      };
    });
  }

  private scheduleReconnect() {
    if (this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, this.reconnectDelay);
    this.reconnectDelay = Math.min(this.reconnectDelay * 2, 30000);
  }

  close() {
    this.manualClose = true;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.ws?.close();
    this.ws = null;
    this.subscribed.clear();
    this.handlers.clear();
    this.patternHandlers = [];
    this.setState('idle');
  }

  private onMessage(raw: any) {
    if (typeof raw !== 'string') return;
    const t0 = performance.now();
    this.bytesReceived += raw.length;
    this.messagesReceived++;
    let msg = raw;
    let chLabel = '';
    if (msg.startsWith('gz:')) {
      try {
        const bin = atob(msg.slice(3));
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        msg = inflate(bytes, { to: 'string' });
      } catch (e) {
        console.error('[socket] gzip decode failed', e);
        return;
      }
    }
    if (msg.startsWith('[')) {
      let parsed: any;
      try {
        parsed = JSON.parse(msg);
      } catch (e) {
        console.error('[socket] bad json', e);
        return;
      }
      const [channel, data] = parsed;
      chLabel = String(channel || '');
      this.dispatch(channel, data);
      const dt = performance.now() - t0;
      this.perfTotalMsgMs += dt;
      this.perfMsgCount++;
      if (dt > this.perfMaxMsgMs) {
        this.perfMaxMsgMs = dt;
        this.perfMaxMsgChannel = chLabel;
      }
      return;
    }
    if (msg.startsWith('auth ok')) {
      const token = msg.slice('auth ok '.length).trim();
      if (token) {
        this.token = token;
        this.onToken?.(token);
      }
      this.setState('authed');
      // re-subscribe everything after (re)auth
      for (const ch of this.subscribed) this.ws?.send(`subscribe ${ch}`);
      this.authResolve?.(true);
      this.authResolve = null;
      return;
    }
    if (msg.startsWith('auth failed')) {
      this.authResolve?.(false);
      this.authResolve = null;
      return;
    }
    if (msg.startsWith('time ')) {
      this.onTime?.(Number(msg.slice(5)));
      return;
    }
  }

  private dispatch(channel: string, data: any) {
    const hs = this.handlers.get(channel);
    if (hs) hs.forEach((fn) => fn(data, channel));
    // error channels: "err@room:W1N1"
    for (const p of this.patternHandlers) {
      if (p.re.test(channel)) p.fn(data, channel);
    }
  }

  /** Subscribe to a channel. Returns an unsubscribe function (ref-counted). */
  subscribe(channel: string, fn: ChannelHandler): () => void {
    let set = this.handlers.get(channel);
    if (!set) {
      set = new Set();
      this.handlers.set(channel, set);
    }
    set.add(fn);
    if (!this.subscribed.has(channel)) {
      this.subscribed.add(channel);
      if (this.state === 'authed' || (this.state === 'open' && !this.getToken())) {
        this.ws?.send(`subscribe ${channel}`);
      }
    }
    return () => {
      const s = this.handlers.get(channel);
      if (!s) return;
      s.delete(fn);
      if (!s.size) {
        this.handlers.delete(channel);
        this.subscribed.delete(channel);
        if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(`unsubscribe ${channel}`);
      }
    };
  }

  /** Listen to every channel matching a RegExp without subscribing (e.g. err@ channels). */
  listen(re: RegExp, fn: ChannelHandler): () => void {
    const entry = { re, fn };
    this.patternHandlers.push(entry);
    return () => {
      this.patternHandlers = this.patternHandlers.filter((e) => e !== entry);
    };
  }
}
