/**
 * Screeps HTTP API client. Works with the official server (screeps.com, season, ptr)
 * and private servers (@screeps/backend + screepsmod-auth).
 */
import { httpRequest } from './http';
import type { BadgeData } from '../game/badgeSvg';

export class ApiError extends Error {
  constructor(message: string, public status = 0, public data: any = null) {
    super(message);
  }
}

export interface RateLimitInfo {
  limit?: number;
  remaining?: number;
  reset?: number;
}

export interface RateLimitEvent {
  endpoint: string;
  status: number;
  limit: number | null;
  remaining: number | null;
  /** Window reset time in epoch milliseconds, if provided */
  resetAt: number | null;
  /** Retry delay in milliseconds (from Retry-After header or 429 body), if provided */
  retryAfterMs: number | null;
  hasHeaders: boolean;
  cached: boolean;
  authenticated: boolean;
  message?: string;
}

function parseFiniteInt(v: string | null): number | null {
  if (v === null || v.trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function parseRetryAfterMs(headerVal: string | null, data: any): number | null {
  if (headerVal) {
    const trimmed = headerVal.trim();
    if (/^\d+(\.\d+)?$/.test(trimmed)) {
      const sec = Number(trimmed);
      if (Number.isFinite(sec) && sec > 0) return Math.round(sec * 1000);
    } else {
      const ts = Date.parse(trimmed);
      if (Number.isFinite(ts) && ts > Date.now()) return ts - Date.now();
    }
  }
  const text = typeof data === 'string' ? data : typeof data?.error === 'string' ? data.error : '';
  if (text) {
    const msMatch = /retry after\s+(\d+)\s*ms/i.exec(text);
    if (msMatch) return Number(msMatch[1]);
    const sMatch = /retry after\s+(\d+)\s*s\b/i.exec(text);
    if (sMatch) return Number(sMatch[1]) * 1000;
  }
  return null;
}

export class ScreepsApi {
  token: string | null = null;
  username: string | null = null;
  serverPassword: string | null = null;
  onTokenChange: ((token: string) => void) | null = null;
  onUnauthorized: (() => void) | null = null;
  /** Called on HTTP 401 to obtain a fresh session token and transparently retry once. */
  onRefreshAuth: (() => Promise<string | null>) | null = null;
  onRateLimit: ((ev: RateLimitEvent) => void) | null = null;
  rateLimit: RateLimitInfo = {};

  /** @param baseUrl server base url ending with '/', e.g. https://screeps.com/ or http://localhost:21025/ */
  constructor(public baseUrl: string) {
    if (!this.baseUrl.endsWith('/')) this.baseUrl += '/';
  }

  get apiUrl() {
    return this.baseUrl + 'api/';
  }

  url(path: string, query?: Record<string, any>) {
    let u = this.apiUrl + path.replace(/^\//, '');
    if (query) {
      const qs = Object.entries(query)
        .filter(([, v]) => v !== undefined && v !== null && v !== '')
        .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
        .join('&');
      if (qs) u += (u.includes('?') ? '&' : '?') + qs;
    }
    return u;
  }

  async req<T = any>(
    method: 'GET' | 'POST',
    path: string,
    params?: Record<string, any>,
    isRetry = false,
  ): Promise<T> {
    const usedToken = this.token;
    const headers: Record<string, string> = {};
    if (usedToken) {
      headers['X-Token'] = usedToken;
      headers['X-Username'] = usedToken;
    }
    if (this.serverPassword) {
      headers['X-Server-Password'] = this.serverPassword;
    }
    const url = method === 'GET' ? this.url(path, params) : this.url(path);
    const res = await httpRequest(method, url, { headers, body: method === 'POST' ? params || {} : undefined });
    const newToken = res.headers.get('x-token');
    if (newToken && newToken !== this.token) {
      this.token = newToken;
      this.onTokenChange?.(newToken);
    }
    const cached = res.headers.get('x-proxy-cache') === 'HIT';
    const limit = parseFiniteInt(res.headers.get('x-ratelimit-limit'));
    const remaining = parseFiniteInt(res.headers.get('x-ratelimit-remaining'));
    const resetRaw = parseFiniteInt(res.headers.get('x-ratelimit-reset'));
    const resetAt = resetRaw !== null && resetRaw > 0 ? (resetRaw < 1e12 ? resetRaw * 1000 : resetRaw) : null;
    const hasHeaders = limit !== null || remaining !== null || resetRaw !== null;
    if (hasHeaders) {
      this.rateLimit = {
        limit: limit ?? undefined,
        remaining: remaining ?? undefined,
        reset: resetRaw ?? undefined,
      };
    }
    const cleanPath = path.replace(/^\//, '').split('?')[0];
    const retryAfterMs = res.status === 429 ? parseRetryAfterMs(res.headers.get('retry-after'), res.data) : null;
    const message =
      res.status === 429
        ? typeof res.data === 'string'
          ? res.data.trim()
          : res.data?.error
            ? String(res.data.error)
            : 'Rate limit exceeded'
        : undefined;
    this.onRateLimit?.({
      endpoint: `${method} ${cleanPath}`,
      status: res.status,
      limit,
      remaining,
      resetAt,
      retryAfterMs,
      hasHeaders,
      cached,
      authenticated: Boolean(this.token),
      message,
    });
    if (res.status === 401) {
      const isAuthEndpoint = cleanPath === 'auth/signin' || cleanPath === 'register/submit';
      if (!isRetry && !isAuthEndpoint) {
        // Another concurrent request or WS auth may have already rotated this.token.
        if (this.token && this.token !== usedToken) {
          return this.req<T>(method, path, params, true);
        }
        if (this.onRefreshAuth) {
          try {
            const fresh = await this.onRefreshAuth();
            if (fresh) {
              this.token = fresh;
              return this.req<T>(method, path, params, true);
            }
          } catch {
            /* fall through to onUnauthorized */
          }
        }
      }
      this.onUnauthorized?.();
      throw new ApiError('Unauthorized', 401, res.data);
    }
    if (res.status === 429) {
      throw new ApiError(message || 'Rate limit exceeded', 429, res.data);
    }
    if (res.status >= 400) {
      const msg = typeof res.data === 'string' ? res.data : res.data?.error || `HTTP ${res.status}`;
      throw new ApiError(msg, res.status, res.data);
    }
    const data = res.data;
    if (data && typeof data === 'object' && data.error) {
      throw new ApiError(String(data.error), res.status, data);
    }
    return data as T;
  }

  get<T = any>(path: string, query?: Record<string, any>) {
    return this.req<T>('GET', path, query);
  }
  post<T = any>(path: string, body?: Record<string, any>) {
    return this.req<T>('POST', path, body);
  }

  // ---------------------------------------------------------------- server
  version() {
    return this.get('version');
  }
  shardsInfo() {
    return this.get<{ shards: { name: string; tick: number; rooms: number; users: number; lastTicks?: number[] }[] }>(
      'game/shards/info',
    );
  }
  time(shard?: string) {
    return this.get<{ time: number }>('game/time', { shard });
  }
  shardsTick(shard?: string) {
    return this.get<{ tick: number }>('game/shards/tick', { shard });
  }
  tick() {
    return this.get<{ tick: number }>('game/tick');
  }
  worldSize(shard?: string) {
    return this.get<{ width: number; height: number }>('game/world-size', { shard });
  }

  // ---------------------------------------------------------------- auth
  signin(email: string, password: string) {
    return this.post<{ token: string }>('auth/signin', { email, password });
  }
  me() {
    return this.get('auth/me');
  }
  queryToken(token: string) {
    return this.get<{
      ok?: number;
      token?: {
        _id?: string;
        full?: boolean;
        noRatelimitUntil?: number;
        nolimitExpires?: number;
        noRateLimitUntil?: number;
      };
      noRatelimitUntil?: number;
      nolimitExpires?: number;
      noRateLimitUntil?: number;
    }>('auth/query-token', { token });
  }
  register(username: string, password: string, email?: string) {
    return this.post('register/submit', { username, password, email });
  }
  checkUsername(username: string) {
    return this.get('register/check-username', { username });
  }
  checkEmail(email: string) {
    return this.get('register/check-email', { email });
  }

  // ---------------------------------------------------------------- user
  worldStatus() {
    return this.get<{ status: 'normal' | 'lost' | 'empty' }>('user/world-status');
  }
  worldStartRoom(shard?: string) {
    return this.get<{ room: string[] }>('user/world-start-room', { shard });
  }
  userFind(params: { username?: string; id?: string }) {
    return this.get('user/find', params);
  }
  userRooms(id: string) {
    return this.get('user/rooms', { id });
  }
  userOverview(interval = 8, statName = 'energyHarvested') {
    return this.get('user/overview', { interval, statName });
  }
  userStats(id: string, interval = 8) {
    return this.get('user/stats', { id, interval });
  }
  branches() {
    return this.get<{ list: { branch: string; activeWorld?: boolean; activeSim?: boolean; modules?: any }[] }>(
      'user/branches',
    );
  }
  code(branch?: string) {
    return this.get<{ branch: string; modules: Record<string, string> }>('user/code', { branch });
  }
  setCode(branch: string, modules: Record<string, string>) {
    return this.post('user/code', { branch, modules });
  }
  setActiveBranch(branch: string, activeName = 'activeWorld') {
    return this.post('user/set-active-branch', { branch, activeName });
  }
  cloneBranch(branch: string, newName: string, defaultModules?: Record<string, string>) {
    return this.post('user/clone-branch', { branch, newName, defaultModules });
  }
  deleteBranch(branch: string) {
    return this.post('user/delete-branch', { branch });
  }
  memory(path = '', shard?: string) {
    return this.get<{ data: string }>('user/memory', { path, shard });
  }
  setMemory(path: string, value: any, shard?: string) {
    return this.post('user/memory', { path, value, shard });
  }
  memorySegment(segment: number, shard?: string) {
    return this.get<{ data: string }>('user/memory-segment', { segment, shard });
  }
  setMemorySegment(segment: number, data: string, shard?: string) {
    return this.post('user/memory-segment', { segment, data, shard });
  }
  console(expression: string, shard?: string) {
    return this.post('user/console', { expression, shard });
  }
  respawnProhibitedRooms() {
    return this.get('user/respawn-prohibited-rooms');
  }
  respawn() {
    return this.post('user/respawn');
  }
  setBadge(badge: BadgeData) {
    return this.post('user/badge', { badge });
  }
  notifyPrefs(prefs: Record<string, any>) {
    return this.post('user/notify-prefs', prefs);
  }
  decorationsInventory() {
    return this.get<{ list: any[] }>('user/decorations/inventory');
  }
  decorationsThemes() {
    return this.get<{ list: any[] }>('user/decorations/themes');
  }
  activateDecoration(id: string, active: Record<string, any>) {
    return this.post('user/decorations/activate', { _id: id, active });
  }
  deactivateDecorations(ids: string[]) {
    return this.post('user/decorations/deactivate', { decorations: ids });
  }

  // ---------------------------------------------------------------- game / rooms
  roomTerrain(room: string, shard?: string) {
    return this.get<{ terrain: { room: string; terrain: string; type: string }[] }>('game/room-terrain', {
      room,
      shard,
      encoded: 1,
    });
  }
  roomStatus(room: string, shard?: string) {
    return this.get<{ room: { status: string; novice?: number; respawnArea?: number; openTime?: number } }>(
      'game/room-status',
      { room, shard },
    );
  }
  roomOverview(room: string, interval = 8, shard?: string) {
    return this.get('game/room-overview', { room, interval, shard });
  }
  roomObjects(room: string, shard?: string) {
    return this.get('game/room-objects', { room, shard });
  }
  roomDecorations(room: string, shard?: string) {
    return this.get<{ decorations?: any[] }>('game/room-decorations', { room, shard });
  }
  mapStats(rooms: string[], statName = 'owner0', shard?: string) {
    return this.post<{
      gameTime: number;
      stats: Record<string, any>;
      users: Record<string, any>;
      decorations?: Record<string, any>;
    }>('game/map-stats', {
      rooms,
      statName,
      shard,
    });
  }
  placeSpawn(room: string, x: number, y: number, name: string, shard?: string) {
    return this.post('game/place-spawn', { room, x, y, name, shard });
  }
  createFlag(room: string, x: number, y: number, name: string, color: number, secondaryColor: number, shard?: string) {
    return this.post('game/create-flag', { room, x, y, name, color, secondaryColor, shard });
  }
  genUniqueFlagName(shard?: string) {
    return this.post<{ name: string }>('game/gen-unique-flag-name', { shard });
  }
  checkUniqueFlagName(name: string, shard?: string) {
    return this.post('game/check-unique-flag-name', { name, shard });
  }
  changeFlagColor(room: string, name: string, color: number, secondaryColor: number, shard?: string) {
    return this.post('game/change-flag-color', { room, name, color, secondaryColor, shard });
  }
  removeFlag(room: string, name: string, shard?: string) {
    return this.post('game/remove-flag', { room, name, shard });
  }
  genUniqueObjectName(type: string, shard?: string) {
    return this.post<{ name: string }>('game/gen-unique-object-name', { type, shard });
  }
  createConstruction(room: string, x: number, y: number, structureType: string, name?: string, shard?: string) {
    return this.post('game/create-construction', { room, x, y, structureType, name, shard });
  }
  addObjectIntent(room: string, _id: string, name: string, intent: any, shard?: string) {
    return this.post('game/add-object-intent', { room, _id, name, intent, shard });
  }
  setNotifyWhenAttacked(_id: string, enabled: boolean, shard?: string) {
    return this.post('game/set-notify-when-attacked', { _id, enabled, shard });
  }
  addGlobalIntent(name: string, intent: any, shard?: string) {
    return this.post('game/add-global-intent', { name, intent, shard });
  }

  // ---------------------------------------------------------------- market
  marketOrdersIndex(shard?: string) {
    return this.get('game/market/orders-index', { shard });
  }
  marketOrders(resourceType: string, shard?: string) {
    return this.get('game/market/orders', { resourceType, shard });
  }
  marketMyOrders() {
    return this.get('game/market/my-orders');
  }
  marketStats(resourceType: string, shard?: string) {
    return this.get('game/market/stats', { resourceType, shard });
  }
  moneyHistory(page = 0) {
    return this.get('user/money-history', { page });
  }

  // ---------------------------------------------------------------- leaderboard
  leaderboardSeasons() {
    return this.get('leaderboard/seasons');
  }
  leaderboardList(mode: 'world' | 'power', season?: string, offset = 0, limit = 20) {
    return this.get('leaderboard/list', { mode, season, offset, limit });
  }
  leaderboardFind(username: string, mode: 'world' | 'power', season?: string) {
    return this.get('leaderboard/find', { username, mode, season });
  }

  // ---------------------------------------------------------------- messages
  messagesIndex() {
    return this.get('user/messages/index');
  }
  messagesList(respondent: string) {
    return this.get('user/messages/list', { respondent });
  }
  messagesSend(respondent: string, text: string) {
    return this.post('user/messages/send', { respondent, text });
  }
  messagesMarkRead(id: string) {
    return this.post('user/messages/mark-read', { id });
  }
  messagesUnreadCount() {
    return this.get<{ count: number }>('user/messages/unread-count');
  }

  // ---------------------------------------------------------------- power creeps
  powerCreepsList() {
    return this.get<{ list: any[] }>('game/power-creeps/list');
  }
  powerCreepsCreate(name: string, className = 'operator') {
    return this.post('game/power-creeps/create', { name, className });
  }
  powerCreepsUpgrade(id: string, powers: Record<string | number, number>) {
    return this.post('game/power-creeps/upgrade', { id, powers });
  }
  powerCreepsRename(id: string, name: string) {
    return this.post('game/power-creeps/rename', { id, name });
  }
  powerCreepsDelete(id: string) {
    return this.post('game/power-creeps/delete', { id });
  }
  powerCreepsCancelDelete(id: string) {
    return this.post('game/power-creeps/cancel-delete', { id });
  }
  powerCreepsExperimentation() {
    return this.post('game/power-creeps/experimentation', {});
  }

  // ---------------------------------------------------------------- history
  roomHistoryUrl(room: string, tick: number, shard?: string) {
    // official: /room-history/<shard>/<room>/<tick>.json ; private: /room-history?room=&time=
    return shard
      ? `${this.baseUrl}room-history/${shard}/${room}/${tick}.json`
      : this.url('game/room-history', { room, time: tick });
  }
}
