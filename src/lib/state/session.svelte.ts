/**
 * Session: the connection to one Screeps server (REST + websocket) and the
 * global reactive game state shared by the UI.
 */
import { ScreepsApi, ApiError, type RateLimitEvent } from '../api/api';
import { ScreepsSocket, type SocketState } from '../api/socket';
import { terrainRepo } from '../game/terrain';
import { normalizeBadge, type BadgeData, type CustomBadgeShape } from '../game/badgeSvg';
import { setLocalBadgeOverride, invalidateUserBadge, clearBadgeCache } from '../world/badges';
import {
  type ServerConfig,
  type Settings,
  loadServers,
  saveServers,
  loadSettings,
  saveSettings,
  setLastServerId,
} from './config';

export interface ConsoleLine {
  id: number;
  kind: 'log' | 'result' | 'error' | 'input' | 'system' | 'highlight';
  text: string;
  shard?: string | null;
  tick?: number;
  time: number;
}

export interface ShardInfo {
  name: string;
  tick?: number;
  rooms?: number;
  users?: number;
}

export interface Credentials {
  token?: string;
  email?: string;
  password?: string;
  initialBadge?: BadgeData;
}

export interface BadgeDecorationSkin {
  id: string;
  name: string;
  rarity: number;
  shape: CustomBadgeShape;
  active: boolean;
  preview?: string;
}

export interface RateLimitBucket {
  endpoint: string;
  limit: number | null;
  remaining: number | null;
  resetAt: number | null;
  status429: boolean;
  message?: string;
  updatedAt: number;
}

let lineId = 1;

class SessionState {
  servers = $state<ServerConfig[]>(loadServers());
  settings = $state<Settings>(loadSettings());

  server = $state<ServerConfig | null>(null);
  status = $state<'idle' | 'connecting' | 'online' | 'error'>('idle');
  error = $state('');
  socketState = $state<SocketState>('idle');
  reconnectAttempt = $state(0);
  nextReconnectAt = $state(0);
  authExpired = $state(false);
  /** Incremented on every successful WebSocket reconnect (not initial connect) */
  reconnectSeq = $state(0);
  /** Incremented whenever the signed-in user updates their badge */
  badgeVersion = $state(0);
  /**
   * Authoritative badge hydrated from `GET /api/user/find` (or saved via `updateBadge`)
   * on official servers. On `screeps.com`, `GET /api/auth/me` can return the legacy base
   * color-block `users.badge` without applying an active Inventory Badge Decoration skin,
   * whereas `/api/user/find` and `/api/user/badge-svg` return the real equipped skin.
   */
  resolvedOfficialBadge = $state<BadgeData | null>(null);
  /** Incremented whenever the user activates or deactivates a decoration/skin */
  decorationsVersion = $state(0);
  /** Owned official custom badge skins from `GET /api/user/decorations/inventory` */
  badgeDecorations = $state<BadgeDecorationSkin[]>([]);

  user = $state<any>(null);
  worldStatus = $state<'normal' | 'lost' | 'empty' | ''>('');
  shards = $state<ShardInfo[]>([]);
  /** null on private servers without shards */
  shard = $state<string | null>(null);
  serverVersion = $state<any>(null);
  /** Incremented on every successful connect so per-session UI (e.g. welcome dialog) triggers once */
  connectionSeq = $state(0);

  gameTime = $state(0);
  tickRate = $state(0); // seconds per single game tick (measured)
  /** Actual seconds between consecutive live WebSocket room pushes (reflects server socketUpdateThrottle) */
  wsUpdateInterval = $state(0);
  /** Average number of game ticks elapsed per live WebSocket room push */
  wsTicksPerPush = $state(1);
  cpu = $state<{ cpu: number; memory: number }>({ cpu: 0, memory: 0 });
  unreadMessages = $state(0);
  consoleLines = $state<ConsoleLine[]>([]);
  /** room the camera is centered on */
  currentRoom = $state('');

  /** Active rate-limited API endpoints (HTTP 429 or remaining === 0) */
  rateLimitedBuckets = $state<Record<string, RateLimitBucket>>({});
  /** Latest observed rate-limit header snapshot */
  lastRateLimit = $state<{
    endpoint: string;
    limit: number | null;
    remaining: number | null;
    resetAt: number | null;
    updatedAt: number;
  } | null>(null);
  /** Reactive clock ticked every 1s only while at least one rate limit is active */
  rateLimitNow = $state(Date.now());

  api: ScreepsApi | null = null;
  socket: ScreepsSocket | null = null;
  private timers: any[] = [];
  private lastTickAt = 0;
  private lastWsTickAt = 0;
  private lastWsGameTime = 0;
  private rateLimitTimer: any = null;
  private rateLimitHeaderEndpoints = new Set<string>();
  private lastRateLimitConsoleAt: Record<string, number> = {};
  private authTokenUsed = '';
  private activeCreds: Credentials | null = null;
  private reauthPromise: Promise<string | null> | null = null;
  private livenessCheckInFlight = false;
  private windowDisposers: (() => void)[] = [];
  private rateLimitUnlockOpenedAt = 0;
  private rateLimitCheckInFlight = false;

  get isOfficial() {
    return this.server?.kind === 'official';
  }

  get userId(): string | null {
    return this.user?._id ?? null;
  }

  /** Private/custom server welcome announcement HTML from `GET /api/version` (`serverData.welcomeText`). */
  get welcomeText(): string {
    const raw = this.serverVersion?.serverData?.welcomeText;
    return typeof raw === 'string' ? raw.trim() : '';
  }

  /** Server-reported WebSocket update throttle interval in milliseconds, if provided. */
  get socketUpdateThrottleMs(): number | null {
    const v = Number(this.serverVersion?.serverData?.socketUpdateThrottle);
    return Number.isFinite(v) && v > 0 ? v : null;
  }

  get activeRateLimits(): RateLimitBucket[] {
    const now = this.rateLimitNow;
    const list: RateLimitBucket[] = [];
    for (const b of Object.values(this.rateLimitedBuckets)) {
      if (b.resetAt !== null && now >= b.resetAt) continue;
      list.push(b);
    }
    list.sort((a, b) => {
      if (a.status429 !== b.status429) return a.status429 ? -1 : 1;
      return (b.resetAt ?? 0) - (a.resetAt ?? 0);
    });
    return list;
  }

  get isRateLimited(): boolean {
    return this.activeRateLimits.length > 0;
  }

  get primaryRateLimit(): RateLimitBucket | null {
    return this.activeRateLimits[0] ?? null;
  }

  get rateLimitResetInSec(): number | null {
    const primary = this.primaryRateLimit;
    if (!primary || primary.resetAt === null) return null;
    const diff = Math.ceil((primary.resetAt - this.rateLimitNow) / 1000);
    return diff > 0 ? diff : 0;
  }

  get hasRecentlyOpenedRateLimitUnlock(): boolean {
    return this.rateLimitUnlockOpenedAt > 0 && Date.now() - this.rateLimitUnlockOpenedAt < 10 * 60 * 1000;
  }

  rateLimitUnlockUrl(): string | null {
    const url = this.server?.url || '';
    const isOfficialUrl = this.isOfficial || /^https?:\/\/(?:www\.)?screeps\.com(?:\/|$)/i.test(url);
    if (!isOfficialUrl) return null;
    let webBase = 'https://screeps.com/a/';
    try {
      const parsed = new URL(url || 'https://screeps.com/');
      const p = parsed.pathname.replace(/\/+$/, '');
      if (p === '/season' || p === '/ptr') {
        webBase = `${parsed.origin}${p}/`;
      } else {
        webBase = `${parsed.origin}/a/`;
      }
    } catch {
      webBase = 'https://screeps.com/a/';
    }
    const tok = (this.authTokenUsed || this.server?.token || this.api?.token || '').trim();
    if (tok.length >= 8) {
      return `${webBase}#!/account/auth-tokens/noratelimit?token=${encodeURIComponent(tok.slice(0, 8))}`;
    }
    return `${webBase}#!/account/auth-tokens`;
  }

  markRateLimitUnlockOpened() {
    this.rateLimitUnlockOpenedAt = Date.now();
  }

  private ensureRateLimitTimer() {
    if (this.rateLimitTimer) return;
    this.rateLimitNow = Date.now();
    this.rateLimitTimer = setInterval(() => {
      const now = Date.now();
      this.rateLimitNow = now;
      let changed = false;
      const next: Record<string, RateLimitBucket> = {};
      for (const [k, b] of Object.entries(this.rateLimitedBuckets)) {
        if (b.resetAt !== null && now >= b.resetAt) {
          changed = true;
          continue;
        }
        next[k] = b;
      }
      if (changed) this.rateLimitedBuckets = next;
      if (Object.keys(next).length === 0) {
        clearInterval(this.rateLimitTimer);
        this.rateLimitTimer = null;
      }
    }, 1000);
  }

  clearRateLimits() {
    if (this.rateLimitTimer) {
      clearInterval(this.rateLimitTimer);
      this.rateLimitTimer = null;
    }
    this.rateLimitedBuckets = {};
    this.rateLimitUnlockOpenedAt = 0;
  }

  handleRateLimitEvent(ev: RateLimitEvent) {
    if (ev.cached) return;
    const now = Date.now();
    if (ev.hasHeaders) {
      this.rateLimitHeaderEndpoints.add(ev.endpoint);
      this.lastRateLimit = {
        endpoint: ev.endpoint,
        limit: ev.limit,
        remaining: ev.remaining,
        resetAt: ev.resetAt,
        updatedAt: now,
      };
    }

    const exhausted = ev.limit !== null && ev.limit > 0 && ev.remaining !== null && ev.remaining <= 0;
    if (ev.status === 429 || exhausted) {
      const resetAt =
        ev.resetAt !== null && ev.resetAt > now
          ? ev.resetAt
          : ev.retryAfterMs !== null && ev.retryAfterMs > 0
            ? now + ev.retryAfterMs
            : now + 60_000;
      const prev = this.rateLimitedBuckets[ev.endpoint];
      const bucket: RateLimitBucket = {
        endpoint: ev.endpoint,
        limit: ev.limit ?? prev?.limit ?? null,
        remaining: ev.remaining ?? 0,
        resetAt,
        status429: ev.status === 429 || Boolean(prev?.status429),
        message: ev.message || prev?.message,
        updatedAt: now,
      };
      this.rateLimitNow = now;
      this.rateLimitedBuckets = { ...this.rateLimitedBuckets, [ev.endpoint]: bucket };
      this.ensureRateLimitTimer();

      if (ev.status === 429) {
        const lastLog = this.lastRateLimitConsoleAt[ev.endpoint] || 0;
        if (now - lastLog > 30_000) {
          this.lastRateLimitConsoleAt[ev.endpoint] = now;
          const waitSec = Math.max(1, Math.ceil((resetAt - now) / 1000));
          this.pushConsole(
            'error',
            `[Rate Limit] ${ev.endpoint} 已触发限流 (${bucket.remaining ?? 0}/${bucket.limit ?? '?'})，约 ${waitSec}s 后重置`,
          );
        }
      }
      return;
    }

    if (ev.status >= 200 && ev.status < 400) {
      if (ev.hasHeaders && ev.remaining !== null && ev.remaining > 0) {
        if (this.rateLimitedBuckets[ev.endpoint]) {
          const next = { ...this.rateLimitedBuckets };
          delete next[ev.endpoint];
          this.rateLimitedBuckets = next;
          if (Object.keys(next).length === 0) this.clearRateLimits();
        }
      } else if (
        !ev.hasHeaders &&
        ev.authenticated &&
        this.isOfficial &&
        this.rateLimitHeaderEndpoints.has(ev.endpoint) &&
        Object.keys(this.rateLimitedBuckets).length > 0
      ) {
        // An authenticated endpoint that previously carried X-RateLimit-* headers now omits them:
        // official temporary rate-limit bypass (noratelimit) is active.
        this.clearRateLimits();
      }
    }
  }

  async checkRateLimitRecovered(): Promise<boolean> {
    if (!this.isRateLimited || !this.api || !this.isOfficial || this.rateLimitCheckInFlight) return false;
    this.rateLimitCheckInFlight = true;
    try {
      const tok = (this.authTokenUsed || this.server?.token || this.api.token || '').trim();
      if (tok) {
        try {
          const info = await this.api.queryToken(tok);
          const rawUntil =
            info?.token?.noRatelimitUntil ??
            info?.token?.nolimitExpires ??
            info?.token?.noRateLimitUntil ??
            info?.noRatelimitUntil ??
            info?.nolimitExpires ??
            info?.noRateLimitUntil ??
            0;
          const untilMs = typeof rawUntil === 'number' && rawUntil > 0 ? (rawUntil < 1e12 ? rawUntil * 1000 : rawUntil) : 0;
          if (untilMs > Date.now()) {
            this.clearRateLimits();
            return true;
          }
        } catch {
          /* ignore and fall through to api.me() header check */
        }
      }
      try {
        await this.api.me();
      } catch {
        /* ignore */
      }
      return !this.isRateLimited;
    } finally {
      this.rateLimitCheckInFlight = false;
    }
  }

  saveSettings() {
    saveSettings($state.snapshot(this.settings) as Settings);
  }

  saveServers() {
    saveServers($state.snapshot(this.servers) as ServerConfig[]);
  }

  // ------------------------------------------------------------- channels
  roomChannel(room: string) {
    return this.shard ? `room:${this.shard}/${room}` : `room:${room}`;
  }
  roomMapChannel(room: string) {
    return this.shard ? `roomMap2:${this.shard}/${room}` : `roomMap2:${room}`;
  }

  // ------------------------------------------------------------- connect
  async connect(server: ServerConfig, creds: Credentials): Promise<boolean> {
    this.disconnect();
    this.server = server;
    this.status = 'connecting';
    this.error = '';
    const api = new ScreepsApi(server.url);
    if (server.serverPassword) api.serverPassword = server.serverPassword;
    this.authTokenUsed = creds.token?.trim() || '';
    api.onRateLimit = (ev) => this.handleRateLimitEvent(ev);
    this.api = api;
    try {
      try {
        this.serverVersion = await api.version();
      } catch {
        this.serverVersion = null;
      }
      if (creds.token) {
        api.token = creds.token;
      } else if (creds.email && creds.password) {
        const res = await api.signin(creds.email, creds.password);
        api.token = res.token;
      } else {
        throw new Error('No credentials');
      }
      const me = await api.me();
      this.resolvedOfficialBadge = null;
      this.user = me;
      if (creds.initialBadge) {
        try {
          await this.updateBadge(creds.initialBadge);
        } catch (err) {
          console.warn('[session] failed to apply initial badge', err);
          setLocalBadgeOverride(null, null);
        }
      } else {
        // Never override world/room `/api/user/badge-svg` with raw `auth/me` badge on login:
        // official servers apply active badge decoration skins inside `/api/user/badge-svg` & `/api/user/find`.
        setLocalBadgeOverride(null, null);
        if (this.isOfficial && me?.username) {
          await this.syncOfficialBadge(false);
        }
      }
      this.activeCreds = { token: creds.token, email: creds.email, password: creds.password };
      this.authExpired = false;
      api.onRefreshAuth = () => this.refreshAuth();
      // remember credentials
      const idx = this.servers.findIndex((s) => s.id === server.id);
      if (idx >= 0) {
        const s = this.servers[idx];
        if (creds.token) s.token = creds.token;
        if (creds.email) s.email = creds.email;
        if (creds.password && s.savePassword) s.password = creds.password;
        s.username = me.username;
        this.saveServers();
      }
      setLastServerId(server.id);

      // Official servers (screeps.com, season, ptr) always use shard-prefixed WS channels/routes.
      // Private @screeps/backend servers (e.g. with screepsmod-admin-utils) often advertise a single
      // custom shard name in `serverData.shards` (like `["e9c50"]`) for `Game.shard.name`, while
      // their WebSocket (`room:`, `roomMap2:`, `mapVisual:`) and HTTP endpoints remain unsharded!
      // Only enable sharded channels on official servers or genuine multi-shard (> 1) private servers.
      const advertisedShards = this.serverVersion?.serverData?.shards;
      if (server.kind === 'official') {
        try {
          const info = await api.shardsInfo();
          this.shards = (info.shards || [])
            .filter((s) => Boolean(s && typeof s.name === 'string' && s.name.trim()))
            .map((s) => ({ name: s.name, tick: s.tick, rooms: s.rooms, users: s.users }));
        } catch {
          this.shards = [];
        }
      } else if (Array.isArray(advertisedShards) && advertisedShards.length > 1) {
        try {
          const info = await api.shardsInfo();
          const list = (info.shards || [])
            .filter((s) => Boolean(s && typeof s.name === 'string' && s.name.trim()))
            .map((s) => ({ name: s.name, tick: s.tick, rooms: s.rooms, users: s.users }));
          this.shards = list.length > 1 ? list : [];
        } catch {
          this.shards = [];
        }
      } else {
        this.shards = [];
      }
      const preferred = server.lastShard && this.shards.find((s) => s.name === server.lastShard);
      this.shard = this.shards.length ? (preferred ? preferred.name : this.shards[0].name) : null;

      try {
        const ws = await api.worldStatus();
        this.worldStatus = ws.status;
      } catch {
        this.worldStatus = '';
      }

      await this.connectSocket();
      this.bindNetworkListeners();
      this.fetchTickRate();
      this.startPolling();
      this.connectionSeq++;
      this.status = 'online';
      this.pushConsole('system', `Connected to ${server.name} as ${me.username}`);
      return true;
    } catch (e: any) {
      console.error(e);
      this.status = 'error';
      this.error = e instanceof ApiError ? e.message : String(e?.message || e);
      return false;
    }
  }

  /** Single-flight credential re-authentication for HTTP 401 and WS `auth failed`. */
  async refreshAuth(): Promise<string | null> {
    if (!this.api || !this.activeCreds) return null;
    if (this.reauthPromise) return this.reauthPromise;
    const api = this.api;
    const creds = this.activeCreds;
    this.reauthPromise = (async () => {
      try {
        if (creds.email && creds.password) {
          const res = await api.signin(creds.email, creds.password);
          if (this.api !== api) return null;
          if (res?.token) {
            api.token = res.token;
            this.authExpired = false;
            return res.token;
          }
          return null;
        }
        if (creds.token) {
          api.token = creds.token;
          await api.me();
          if (this.api !== api) return null;
          this.authExpired = false;
          return creds.token;
        }
        return null;
      } catch (e: any) {
        if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
          this.authExpired = true;
        }
        console.warn('[session] refreshAuth failed:', e?.message || e);
        return null;
      } finally {
        this.reauthPromise = null;
      }
    })();
    return this.reauthPromise;
  }

  /** Probes HTTP when a socket appears silent or after OS sleep to heal half-open sockets. */
  async verifyConnectionLiveness(reason: 'sleep' | 'stale' | 'focus') {
    if (this.livenessCheckInFlight || !this.api || !this.socket || this.status !== 'online') return;
    if (this.socket.state !== 'authed') return;
    this.livenessCheckInFlight = true;
    const api = this.api;
    const socket = this.socket;
    const prevActivity = socket.lastActivityAt;
    const prevTime = this.gameTime;
    try {
      const r = await api.time(this.shard ?? undefined);
      if (this.api !== api || this.socket !== socket || socket.state !== 'authed') return;
      if (r?.time) this.setGameTime(r.time);
      const silenceMs = Date.now() - socket.lastActivityAt;
      const unchanged = socket.lastActivityAt === prevActivity;
      if (reason === 'sleep' && unchanged && silenceMs > 12_000) {
        socket.forceReconnect('sleep resume');
      } else if (unchanged && r?.time && prevTime > 0 && r.time > prevTime && silenceMs > 18_000 && socket.subscribedCount > 0) {
        socket.forceReconnect('stale socket while server ticking');
      }
    } catch (e: any) {
      if (this.api !== api || this.socket !== socket || socket.state !== 'authed') return;
      // Network/transport error (not HTTP API error) + silent WS => connection dropped.
      if (!(e instanceof ApiError) && Date.now() - socket.lastActivityAt > 12_000) {
        socket.forceReconnect(`liveness network error (${reason})`);
      }
    } finally {
      this.livenessCheckInFlight = false;
    }
  }

  /** Immediately trigger a reconnect (refreshing session token first for password logins). */
  async reconnectNow() {
    if (!this.api || !this.socket || this.status !== 'online') return;
    this.authExpired = false;
    if (this.activeCreds?.email && this.activeCreds?.password) {
      await this.refreshAuth();
    } else if (this.activeCreds?.token) {
      this.api.token = this.activeCreds.token;
    }
    this.socket?.reconnectNow();
  }

  private bindNetworkListeners() {
    this.unbindNetworkListeners();
    if (typeof window === 'undefined') return;
    const onOnline = () => {
      if (this.status !== 'online' || !this.socket) return;
      if (this.socket.state !== 'authed') {
        void this.reconnectNow();
      } else {
        void this.verifyConnectionLiveness('focus');
      }
    };
    const onOffline = () => {
      if (this.status !== 'online' || !this.socket) return;
      this.socket.handleOffline();
    };
    const onResume = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (this.status !== 'online' || !this.socket) return;
      if (this.socket.state === 'closed') {
        void this.reconnectNow();
      } else if (this.socket.state === 'authed' && Date.now() - this.socket.lastActivityAt > 25_000) {
        void this.verifyConnectionLiveness('focus');
      }
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('focus', onResume);
    document.addEventListener('visibilitychange', onResume);
    this.windowDisposers.push(
      () => window.removeEventListener('online', onOnline),
      () => window.removeEventListener('offline', onOffline),
      () => window.removeEventListener('focus', onResume),
      () => document.removeEventListener('visibilitychange', onResume),
    );
  }

  private unbindNetworkListeners() {
    this.windowDisposers.forEach((fn) => fn());
    this.windowDisposers = [];
  }

  private async connectSocket() {
    const api = this.api!;
    const wsUrl = api.baseUrl.replace(/^http/i, 'ws') + 'socket/websocket';
    const socket = new ScreepsSocket(wsUrl, () => api.token, this.server?.kind === 'private');
    this.socket = socket;
    socket.onStateChange = (s) => {
      this.socketState = s;
      this.reconnectAttempt = socket.reconnectAttempt;
      this.nextReconnectAt = socket.nextRetryAt;
      if (s === 'authed') this.authExpired = false;
    };
    // Keep HTTP API token synced with server-rotated WS session tokens (private servers).
    socket.onToken = (t) => {
      if (t && !this.authTokenUsed && this.api === api) {
        api.token = t;
      }
    };
    socket.onAuthFailed = () => this.refreshAuth();
    socket.onLivenessCheck = (reason) => {
      void this.verifyConnectionLiveness(reason);
    };
    socket.onReconnect(() => {
      if (this.socket !== socket) return;
      this.authExpired = false;
      this.reconnectSeq++;
      this.pushConsole('system', `Reconnected to ${this.server?.name || 'server'}`);
      this.fetchTickRate();
      api.time(this.shard ?? undefined).then((r) => r?.time && this.setGameTime(r.time)).catch(() => {});
      api.me().then((me) => {
        if (this.api === api && me) this.applyMe(me);
      }).catch(() => {});
      api.messagesUnreadCount().then((r) => {
        if (this.api === api) this.unreadMessages = r.count || 0;
      }).catch(() => {});
    });

    const ok = await socket.connect();
    if (!ok) console.warn('[session] socket auth failed');
    const uid = this.userId;
    if (!uid) return;
    socket.subscribe(`user:${uid}/cpu`, (data) => {
      if (data) this.cpu = { cpu: data.cpu ?? 0, memory: data.memory ?? 0 };
    });
    socket.subscribe(`user:${uid}/console`, (data) => this.onConsole(data));
    socket.subscribe(`user:${uid}/newMessage`, () => {
      this.unreadMessages++;
    });
    socket.listen(/^err@/, (data, channel) => {
      if (!/room:/.test(channel)) this.pushConsole('error', `${channel}: ${data}`);
    });
  }

  private onConsole(data: any) {
    if (!data) return;
    const shard = data.shard ?? null;
    if (data.messages) {
      for (const l of data.messages.log || []) this.pushConsole('log', String(l), shard);
      for (const r of data.messages.results || []) this.pushConsole('result', String(r), shard);
    }
    if (data.error) this.pushConsole('error', String(data.error), shard);
  }

  pushConsole(kind: ConsoleLine['kind'], text: string, shard: string | null = this.shard) {
    const line: ConsoleLine = { id: lineId++, kind, text, shard, tick: this.gameTime, time: Date.now() };
    const max = this.settings.consoleMaxLines || 500;
    const lines = this.consoleLines;
    lines.push(line);
    if (lines.length > max) lines.splice(0, lines.length - max);
  }

  clearConsole() {
    this.consoleLines = [];
  }

  async execConsole(expression: string, shard?: string) {
    if (!this.api) return;
    const targetShard = shard ?? this.shard ?? undefined;
    this.pushConsole('input', expression, targetShard ?? this.shard);
    try {
      await this.api.console(expression, targetShard);
    } catch (e: any) {
      this.pushConsole('error', String(e?.message || e));
    }
  }

  setGameTime(t: number, fromSocket = false) {
    if (t > this.gameTime) {
      const now = performance.now();
      if (this.gameTime && this.lastTickAt) {
        const elapsed = (now - this.lastTickAt) / 1000;
        const deltaTicks = Math.max(1, t - this.gameTime);
        if (elapsed > 0.01 && elapsed < 30) {
          const dt = elapsed / deltaTicks;
          this.tickRate = this.tickRate ? this.tickRate * 0.75 + dt * 0.25 : dt;
        }
      }
      if (fromSocket) {
        if (this.lastWsGameTime && this.lastWsTickAt && t > this.lastWsGameTime) {
          const wsElapsed = (now - this.lastWsTickAt) / 1000;
          const wsDelta = t - this.lastWsGameTime;
          if (wsElapsed > 0.02 && wsElapsed < 10) {
            this.wsUpdateInterval = this.wsUpdateInterval
              ? this.wsUpdateInterval * 0.7 + wsElapsed * 0.3
              : wsElapsed;
            this.wsTicksPerPush = this.wsTicksPerPush * 0.7 + wsDelta * 0.3;
          }
        }
        this.lastWsTickAt = now;
        this.lastWsGameTime = t;
      }
      this.lastTickAt = now;
      this.gameTime = t;
    }
  }

  private startPolling() {
    const api = this.api!;
    const pollTime = async () => {
      try {
        const prevTime = this.gameTime;
        const r = await api.time(this.shard ?? undefined);
        if (this.api !== api) return;
        const advanced = Boolean(r?.time && prevTime > 0 && r.time > prevTime);
        if (r?.time) this.setGameTime(r.time);
        const sock = this.socket;
        if (sock) {
          if (sock.state === 'closed') {
            // HTTP just succeeded while WS is waiting in backoff: server is back, reconnect now!
            void this.reconnectNow();
          } else if (
            sock.state === 'authed' &&
            advanced &&
            sock.subscribedCount > 0 &&
            sock.lastActivityAt > 0 &&
            Date.now() - sock.lastActivityAt > 20_000
          ) {
            // Server is ticking over HTTP, yet WS has been totally silent: zombie socket.
            sock.forceReconnect('server ticking without ws messages');
          }
        }
      } catch (e: any) {
        if (this.api !== api) return;
        const sock = this.socket;
        if (
          !(e instanceof ApiError) &&
          sock?.state === 'authed' &&
          sock.lastActivityAt > 0 &&
          Date.now() - sock.lastActivityAt > 18_000
        ) {
          sock.forceReconnect('http poll network unreachable');
        }
      }
    };
    pollTime();
    this.timers.push(setInterval(pollTime, 10000));
    const pollMsgs = async () => {
      try {
        const r = await api.messagesUnreadCount();
        this.unreadMessages = r.count || 0;
      } catch {
        /* ignore */
      }
    };
    pollMsgs();
    this.timers.push(setInterval(pollMsgs, 120000));
    const pollMe = async () => {
      try {
        const me = await api.me();
        if (this.api === api && me) this.applyMe(me);
      } catch {
        /* ignore */
      }
    };
    this.timers.push(setInterval(pollMe, 60000));
  }

  async fetchTickRate() {
    if (!this.api) return;
    try {
      if (this.isOfficial && this.shard) {
        const r = await this.api.shardsTick(this.shard);
        if (r?.tick) {
          this.tickRate = Math.max(0.05, r.tick / 1000);
          if (!this.wsUpdateInterval) this.wsUpdateInterval = this.tickRate;
        }
      } else {
        const r = await this.api.tick();
        const throttle = this.socketUpdateThrottleMs ?? 200;
        if (r?.tick !== undefined) {
          this.tickRate = Math.max(0.05, r.tick / 1000);
          this.wsUpdateInterval = Math.max(r.tick, throttle) / 1000;
        }
      }
    } catch {
      /* ignore */
    }
  }

  setShard(name: string) {
    if (this.shard === name) return;
    this.shard = name;
    const s = this.servers.find((x) => x.id === this.server?.id);
    if (s) {
      s.lastShard = name;
      this.saveServers();
    }
    this.gameTime = 0;
    this.tickRate = 0;
    this.wsUpdateInterval = 0;
    this.wsTicksPerPush = 1;
    this.lastTickAt = 0;
    this.lastWsTickAt = 0;
    this.lastWsGameTime = 0;
    this.fetchTickRate();
    this.api?.time(name).then((r) => r?.time && this.setGameTime(r.time)).catch(() => {});
  }

  rememberRoom(room: string) {
    this.currentRoom = room;
    const s = this.servers.find((x) => x.id === this.server?.id);
    if (s && s.lastRoom !== room) {
      s.lastRoom = room;
      this.saveServers();
    }
  }

  /**
   * Applies a fresh `GET /api/auth/me` payload to `this.user` while preserving the
   * official server's active decorated badge (since `auth/me` omits badge decoration skins).
   */
  applyMe(me: any) {
    if (!me) return;
    if (this.isOfficial && this.resolvedOfficialBadge) {
      this.user = { ...me, badge: this.resolvedOfficialBadge };
    } else {
      this.user = me;
    }
  }

  /**
   * Fetches the authoritative badge (with any equipped official Badge Decoration skin applied)
   * from `GET /api/user/find?username=...`.
   */
  async syncOfficialBadge(bumpVersion = false): Promise<BadgeData | null> {
    const api = this.api;
    const uname = this.user?.username;
    if (!api || !this.isOfficial || !uname) return null;
    try {
      const res = await api.userFind({ username: uname });
      if (this.api !== api) return null;
      const foundBadge = res?.user?.badge;
      if (foundBadge && typeof foundBadge === 'object') {
        const clean = normalizeBadge(foundBadge);
        this.resolvedOfficialBadge = clean;
        if (this.user) {
          this.user = { ...this.user, badge: clean };
        }
        setLocalBadgeOverride(null, null);
        if (bumpVersion) {
          invalidateUserBadge(uname);
          this.badgeVersion++;
        }
        return clean;
      }
    } catch {
      /* ignore transient errors; UI will fall back to /api/user/badge-svg */
    }
    return this.resolvedOfficialBadge;
  }

  /** Saves a new badge via `POST /api/user/badge` and refreshes local caches immediately. */
  async updateBadge(badge: BadgeData): Promise<BadgeData> {
    if (!this.api) throw new Error('Not connected');
    const clean = normalizeBadge(badge);
    await this.api.setBadge(clean);
    if (this.isOfficial) {
      this.resolvedOfficialBadge = clean;
    }
    if (this.user) {
      this.user = { ...this.user, badge: clean };
    }
    setLocalBadgeOverride(this.user?.username, clean);
    invalidateUserBadge(this.user?.username);
    this.badgeVersion++;
    return clean;
  }

  /** Fetches owned custom badge skins from the official Inventory API. */
  async loadBadgeDecorations(): Promise<BadgeDecorationSkin[]> {
    const api = this.api;
    if (!api || !this.isOfficial) {
      this.badgeDecorations = [];
      return [];
    }
    try {
      const res = await api.decorationsInventory();
      if (this.api !== api) return [];
      const list = Array.isArray(res?.list) ? res.list : [];
      const skins: BadgeDecorationSkin[] = [];
      for (const item of list) {
        const deco = item?.decoration;
        if (!deco || deco.type !== 'badge' || !deco.badge || typeof deco.badge !== 'object') continue;
        skins.push({
          id: String(item._id),
          name: String(deco.name || 'Badge Skin'),
          rarity: Number(deco.rarity) || 1,
          shape: { ...deco.badge },
          active: Boolean(item.active),
          preview: deco.preview?.['128x128'] || deco.preview?.['256x256'],
        });
      }
      // Show active skins first, then higher rarity first
      skins.sort((a, b) => {
        if (a.active !== b.active) return a.active ? -1 : 1;
        if (b.rarity !== a.rarity) return b.rarity - a.rarity;
        return a.name.localeCompare(b.name);
      });
      this.badgeDecorations = skins;
      return skins;
    } catch {
      return this.badgeDecorations;
    }
  }

  /** Signals live rooms, world map, and badge editor that active decorations changed. */
  notifyDecorationsChanged() {
    this.decorationsVersion++;
    if (this.isOfficial) {
      void this.loadBadgeDecorations();
      void this.syncOfficialBadge(true);
    }
  }

  disconnect() {
    this.timers.forEach((t) => clearInterval(t));
    this.timers = [];
    this.unbindNetworkListeners();
    this.clearRateLimits();
    this.lastRateLimit = null;
    this.rateLimitHeaderEndpoints.clear();
    this.lastRateLimitConsoleAt = {};
    this.authTokenUsed = '';
    this.resolvedOfficialBadge = null;
    setLocalBadgeOverride(null, null);
    clearBadgeCache();
    this.activeCreds = null;
    this.reauthPromise = null;
    this.livenessCheckInFlight = false;
    this.authExpired = false;
    this.reconnectAttempt = 0;
    this.nextReconnectAt = 0;
    this.reconnectSeq = 0;
    this.decorationsVersion = 0;
    this.badgeDecorations = [];
    terrainRepo.clear();
    this.socket?.close();
    this.socket = null;
    this.api = null;
    this.serverVersion = null;
    this.user = null;
    this.status = 'idle';
    this.socketState = 'idle';
    this.shards = [];
    this.shard = null;
    this.gameTime = 0;
    this.tickRate = 0;
    this.wsUpdateInterval = 0;
    this.wsTicksPerPush = 1;
    this.lastTickAt = 0;
    this.lastWsTickAt = 0;
    this.lastWsGameTime = 0;
    this.consoleLines = [];
    this.worldStatus = '';
  }

  logout() {
    const s = this.servers.find((x) => x.id === this.server?.id);
    if (s) {
      delete s.token;
      delete s.password;
      this.saveServers();
    }
    this.disconnect();
    this.server = null;
  }
}

export const session = new SessionState();
