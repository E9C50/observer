/**
 * Screeps websocket client (raw SockJS websocket endpoint `/socket/websocket`).
 *
 * Protocol (see @screeps/backend socket/server.js):
 *  server -> "time <ms>", "protocol <n>", "package <n>", "auth ok <token>", "auth failed",
 *            JSON `[channel, data]`, or "gz:<base64 zlib deflate of the JSON>"
 *  client -> "auth <token>", "subscribe <channel>", "unsubscribe <channel>", "gzip on|off"
 */
import { inflate } from 'pako';
import { createSocket, type SocketTransport } from './socketTransport';

export type ChannelHandler = (data: any, channel: string) => void;
export type SocketState = 'idle' | 'connecting' | 'open' | 'reauthing' | 'authed' | 'closed';

const INITIAL_RECONNECT_MS = 1000;
const MAX_RECONNECT_MS = 20000;
const CONNECT_TIMEOUT_MS = 12000;
const AUTH_TIMEOUT_MS = 10000;
const WATCHDOG_INTERVAL_MS = 5000;
const SLEEP_GAP_MS = 15000;
const SILENCE_PROBE_MS = 35000;

export class ScreepsSocket {
  private ws: SocketTransport | null = null;
  private handlers = new Map<string, Set<ChannelHandler>>();
  private patternHandlers: { re: RegExp; fn: ChannelHandler }[] = [];
  private reconnectListeners = new Set<() => void>();
  private subscribed = new Set<string>();
  private reconnectTimer: any = null;
  private connectTimeout: any = null;
  private authTimeout: any = null;
  private watchdogTimer: any = null;
  private lastWatchdogAt = 0;
  private reconnectDelay = INITIAL_RECONNECT_MS;
  private manualClose = false;
  private authResolve: ((ok: boolean) => void) | null = null;
  private authRetryCount = 0;
  private hasAuthedOnce = false;

  state: SocketState = 'idle';
  token: string | null = null;
  lastActivityAt = 0;
  reconnectAttempt = 0;
  nextRetryAt = 0;

  onStateChange: ((s: SocketState) => void) | null = null;
  onToken: ((t: string) => void) | null = null;
  onTime: ((t: number) => void) | null = null;
  /** Called when the server replies `auth failed` so the session can refresh credentials/token. */
  onAuthFailed: (() => Promise<string | null>) | null = null;
  /** Called when the watchdog detects OS sleep/wake or prolonged silence on an authed socket. */
  onLivenessCheck: ((reason: 'sleep' | 'stale') => void) | null = null;

  bytesReceived = 0;
  messagesReceived = 0;
  /** max single onMessage processing ms since last reset (for perf diagnostics) */
  perfMaxMsgMs = 0;
  perfTotalMsgMs = 0;
  perfMsgCount = 0;
  perfMaxMsgChannel = '';

  constructor(private url: string, private getToken: () => string | null, private isPrivateServer = false) {}

  get subscribedCount(): number {
    return this.subscribed.size;
  }

  private setState(s: SocketState) {
    this.state = s;
    this.onStateChange?.(s);
  }

  private clearHandshakeTimers() {
    clearTimeout(this.connectTimeout);
    this.connectTimeout = null;
    clearTimeout(this.authTimeout);
    this.authTimeout = null;
  }

  private detachSocket(ws: SocketTransport | null, closeCode = 1000) {
    if (!ws) return;
    ws.onopen = null;
    ws.onmessage = null;
    ws.onerror = null;
    ws.onclose = null;
    try {
      if (ws.readyState === WebSocket.CONNECTING || ws.readyState === WebSocket.OPEN) {
        ws.close(closeCode);
      }
    } catch {
      /* ignore */
    }
  }

  private startWatchdog() {
    if (this.watchdogTimer) return;
    this.lastWatchdogAt = Date.now();
    this.watchdogTimer = setInterval(() => {
      const now = Date.now();
      const gap = now - this.lastWatchdogAt;
      this.lastWatchdogAt = now;
      if (this.manualClose) return;

      // OS suspend/resume detected: verify connection liveness immediately.
      if (gap > SLEEP_GAP_MS) {
        if (this.state === 'closed') {
          this.reconnectNow();
        } else if (this.state === 'authed') {
          this.onLivenessCheck?.('sleep');
        }
        return;
      }

      if (this.state === 'authed' && this.lastActivityAt > 0 && now - this.lastActivityAt > SILENCE_PROBE_MS) {
        this.onLivenessCheck?.('stale');
      }
    }, WATCHDOG_INTERVAL_MS);
  }

  private stopWatchdog() {
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  connect(): Promise<boolean> {
    this.manualClose = false;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.nextRetryAt = 0;
    this.clearHandshakeTimers();
    this.startWatchdog();

    // Detach any stale WebSocket before opening a fresh one so its onclose can't clobber this one.
    if (this.ws) {
      this.detachSocket(this.ws);
      this.ws = null;
    }
    if (this.authResolve) {
      this.authResolve(false);
      this.authResolve = null;
    }

    return new Promise((resolve) => {
      let settled = false;
      const finish = (ok: boolean) => {
        if (!settled) {
          settled = true;
          resolve(ok);
        }
      };
      this.authResolve = finish;
      this.authRetryCount = 0;
      if (this.hasAuthedOnce) this.reconnectAttempt++;
      this.setState('connecting');

      let ws: SocketTransport;
      try {
        ws = createSocket(this.url, this.isPrivateServer);
      } catch (e) {
        console.error('[socket] failed to create', e);
        this.setState('closed');
        this.authResolve = null;
        this.scheduleReconnect();
        finish(false);
        return;
      }
      this.ws = ws;

      this.connectTimeout = setTimeout(() => {
        if (this.ws !== ws || ws.readyState === WebSocket.OPEN) return;
        console.warn('[socket] connect timeout, retrying');
        this.detachSocket(ws);
        this.ws = null;
        this.setState('closed');
        if (this.authResolve === finish) this.authResolve = null;
        finish(false);
        if (!this.manualClose) this.scheduleReconnect();
      }, CONNECT_TIMEOUT_MS);

      ws.onopen = () => {
        if (this.ws !== ws) return;
        clearTimeout(this.connectTimeout);
        this.connectTimeout = null;
        this.lastActivityAt = Date.now();
        this.setState('open');
        try {
          ws.send('gzip on');
        } catch {
          /* handled by onclose */
        }
        const token = this.getToken();
        if (token) {
          this.sendAuth(ws, token);
        } else {
          this.finishAuthSuccess(ws);
          if (this.authResolve === finish) this.authResolve = null;
          finish(true);
        }
      };

      ws.onmessage = (ev: MessageEvent) => {
        if (this.ws !== ws) return;
        this.onMessage(ws, ev.data);
      };

      ws.onerror = () => {
        /* handled by onclose */
      };

      ws.onclose = () => {
        if (this.ws !== ws) return;
        this.clearHandshakeTimers();
        this.ws = null;
        this.setState('closed');
        if (this.authResolve === finish) this.authResolve = null;
        finish(false);
        if (!this.manualClose) this.scheduleReconnect();
      };
    });
  }

  private sendAuth(ws: SocketTransport, token: string) {
    clearTimeout(this.authTimeout);
    this.authTimeout = setTimeout(() => {
      if (this.ws !== ws || this.state === 'authed') return;
      console.warn('[socket] auth handshake timeout, reconnecting');
      this.forceReconnect('auth timeout');
    }, AUTH_TIMEOUT_MS);
    try {
      ws.send(`auth ${token}`);
    } catch {
      this.forceReconnect('auth send failed');
    }
  }

  private finishAuthSuccess(ws: SocketTransport) {
    clearTimeout(this.authTimeout);
    this.authTimeout = null;
    this.reconnectDelay = INITIAL_RECONNECT_MS;
    this.reconnectAttempt = 0;
    this.nextRetryAt = 0;
    this.authRetryCount = 0;
    const isReconnect = this.hasAuthedOnce;
    this.hasAuthedOnce = true;
    this.setState('authed');
    if (isReconnect) {
      // Notify subscribers synchronously BEFORE sending subscribe commands so live rooms
      // clear stale objects and treat the next room packet as a clean full snapshot.
      for (const fn of this.reconnectListeners) {
        try {
          fn();
        } catch (e) {
          console.error('[socket] reconnect listener error', e);
        }
      }
    }
    // Re-subscribe all active channels on this fresh socket.
    for (const ch of this.subscribed) {
      try {
        ws.send(`subscribe ${ch}`);
      } catch {
        break;
      }
    }
  }

  private async handleAuthFailed(ws: SocketTransport) {
    clearTimeout(this.authTimeout);
    this.authTimeout = null;
    if (this.ws !== ws || this.manualClose) return;

    if (this.onAuthFailed && this.authRetryCount < 1) {
      this.authRetryCount++;
      this.setState('reauthing');
      let freshToken: string | null = null;
      try {
        freshToken = await this.onAuthFailed();
      } catch (e) {
        console.warn('[socket] onAuthFailed refresh threw', e);
      }
      if (this.manualClose) return;
      if (freshToken && this.ws === ws && ws.readyState === WebSocket.OPEN) {
        this.sendAuth(ws, freshToken);
        return;
      }
    }

    // Auth still failed or socket closed meanwhile: tear down & schedule backoff reconnect
    // (never leave the socket silently stuck in `open` without subscriptions).
    if (this.authResolve) {
      this.authResolve(false);
      this.authResolve = null;
    }
    if (this.ws === ws) {
      this.detachSocket(ws);
      this.ws = null;
      this.setState('closed');
      if (!this.manualClose) this.scheduleReconnect();
    }
  }

  private scheduleReconnect() {
    if (this.manualClose || this.reconnectTimer) return;
    const delay = this.reconnectDelay;
    this.nextRetryAt = Date.now() + delay;
    this.onStateChange?.(this.state);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.nextRetryAt = 0;
      if (!this.manualClose) this.connect();
    }, delay);
    this.reconnectDelay = Math.min(Math.round(this.reconnectDelay * 1.8), MAX_RECONNECT_MS);
  }

  /** Immediately cancel any backoff wait and reconnect (resets backoff delay). */
  reconnectNow() {
    if (this.manualClose) return;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.nextRetryAt = 0;
    this.reconnectDelay = INITIAL_RECONNECT_MS;
    this.connect();
  }

  /** Tears down a suspected zombie/stale socket and reconnects immediately. */
  forceReconnect(reason = 'manual') {
    if (this.manualClose) return;
    console.warn('[socket] forcing reconnect:', reason);
    this.clearHandshakeTimers();
    this.detachSocket(this.ws);
    this.ws = null;
    this.setState('closed');
    this.reconnectNow();
  }

  /** Marks connection offline without permanent manualClose (will resume on `online` / backoff). */
  handleOffline() {
    if (this.manualClose) return;
    this.clearHandshakeTimers();
    this.detachSocket(this.ws);
    this.ws = null;
    this.setState('closed');
    this.scheduleReconnect();
  }

  close() {
    this.manualClose = true;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.nextRetryAt = 0;
    this.clearHandshakeTimers();
    this.stopWatchdog();
    this.detachSocket(this.ws);
    this.ws = null;
    if (this.authResolve) {
      this.authResolve(false);
      this.authResolve = null;
    }
    this.subscribed.clear();
    this.handlers.clear();
    this.patternHandlers = [];
    this.reconnectListeners.clear();
    this.hasAuthedOnce = false;
    this.reconnectAttempt = 0;
    this.setState('idle');
  }

  /** Register a listener invoked synchronously right before resubscribing on reconnect. */
  onReconnect(fn: () => void): () => void {
    this.reconnectListeners.add(fn);
    return () => this.reconnectListeners.delete(fn);
  }

  private onMessage(ws: SocketTransport, raw: any) {
    if (typeof raw !== 'string') return;
    this.lastActivityAt = Date.now();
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
      this.finishAuthSuccess(ws);
      this.authResolve?.(true);
      this.authResolve = null;
      return;
    }
    if (msg.startsWith('auth failed')) {
      void this.handleAuthFailed(ws);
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
        try {
          this.ws?.send(`subscribe ${channel}`);
        } catch {
          /* will resubscribe on reconnect */
        }
      }
    }
    return () => {
      const s = this.handlers.get(channel);
      if (!s) return;
      s.delete(fn);
      if (!s.size) {
        this.handlers.delete(channel);
        this.subscribed.delete(channel);
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
          try {
            this.ws.send(`unsubscribe ${channel}`);
          } catch {
            /* ignore */
          }
        }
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
