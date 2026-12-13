/**
 * Session: the connection to one Screeps server (REST + websocket) and the
 * global reactive game state shared by the UI.
 */
import { ScreepsApi, ApiError } from '../api/api';
import { ScreepsSocket } from '../api/socket';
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

  gameTime = $state(0);
  tickRate = $state(0); // seconds per tick (measured)
  cpu = $state<{ cpu: number; memory: number }>({ cpu: 0, memory: 0 });
  unreadMessages = $state(0);
  consoleLines = $state<ConsoleLine[]>([]);
  /** room the camera is centered on */
  currentRoom = $state('');

  api: ScreepsApi | null = null;
  socket: ScreepsSocket | null = null;
  private timers: any[] = [];
  private lastTickAt = 0;

  get isOfficial() {
    return this.server?.kind === 'official';
  }

  get userId(): string | null {
    return this.user?._id ?? null;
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
    this.socket?.close();
    this.socket = null;
    this.api = null;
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
