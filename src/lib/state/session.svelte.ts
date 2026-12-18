/**
 * Session: the connection to one Screeps server (REST + websocket) and the
 * global reactive game state shared by the UI.
 */
import { ScreepsApi, ApiError, type RateLimitEvent } from '../api/api';
import { ScreepsSocket } from '../api/socket';
import { terrainRepo } from '../game/terrain';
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
  socketState = $state('idle');

  user = $state<any>(null);
  worldStatus = $state<'normal' | 'lost' | 'empty' | ''>('');
  shards = $state<ShardInfo[]>([]);
  /** null on private servers without shards */
  shard = $state<string | null>(null);
  serverVersion = $state<any>(null);
  /** Incremented on every successful connect so per-session UI (e.g. welcome dialog) triggers once */
  connectionSeq = $state(0);

  gameTime = $state(0);
  tickRate = $state(0); // seconds per tick (measured)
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
  private rateLimitTimer: any = null;
  private rateLimitHeaderEndpoints = new Set<string>();
  private lastRateLimitConsoleAt: Record<string, number> = {};
  private authTokenUsed = '';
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
      this.user = me;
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

      // shards (official or sharded servers)
      if (server.kind === 'official' || this.serverVersion?.serverData?.shards) {
        try {
          const info = await api.shardsInfo();
          this.shards = (info.shards || [])
            .filter((s) => Boolean(s && typeof s.name === 'string' && s.name.trim()))
            .map((s) => ({ name: s.name, tick: s.tick, rooms: s.rooms, users: s.users }));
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

  private async connectSocket() {
    const api = this.api!;
    const wsUrl = api.baseUrl.replace(/^http/i, 'ws') + 'socket/websocket';
    const socket = new ScreepsSocket(wsUrl, () => api.token);
    this.socket = socket;
    socket.onStateChange = (s) => (this.socketState = s);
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

  setGameTime(t: number) {
    if (t > this.gameTime) {
      const now = performance.now();
      if (this.gameTime && this.lastTickAt) {
        const dt = (now - this.lastTickAt) / 1000 / Math.max(1, t - this.gameTime);
        this.tickRate = this.tickRate ? this.tickRate * 0.8 + dt * 0.2 : dt;
      }
      this.lastTickAt = now;
      this.gameTime = t;
    }
  }

  private startPolling() {
    const api = this.api!;
    const pollTime = async () => {
      try {
        const r = await api.time(this.shard ?? undefined);
        if (r?.time) this.setGameTime(r.time);
      } catch {
        /* ignore */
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
        this.user = await api.me();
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
        if (r?.tick) this.tickRate = Math.max(0.2, r.tick / 1000);
      } else {
        const r = await this.api.tick();
        const throttle = this.serverVersion?.serverData?.socketUpdateThrottle || 200;
        if (r?.tick !== undefined) this.tickRate = Math.max(r.tick, throttle) / 1000;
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

  disconnect() {
    this.timers.forEach((t) => clearInterval(t));
    this.timers = [];
    this.clearRateLimits();
    this.lastRateLimit = null;
    this.rateLimitHeaderEndpoints.clear();
    this.lastRateLimitConsoleAt = {};
    this.authTokenUsed = '';
    terrainRepo.clear();
    this.socket?.close();
    this.socket = null;
    this.api = null;
    this.serverVersion = null;
    this.user = null;
    this.status = 'idle';
    this.shards = [];
    this.shard = null;
    this.gameTime = 0;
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
