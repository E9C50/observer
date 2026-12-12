/** Persisted server list + settings. */

export type ServerKind = 'official' | 'private';

export interface ServerConfig {
  id: string;
  name: string;
  /** Base url ending with '/', e.g. https://screeps.com/ , https://screeps.com/season/ , http://host:21025/ */
  url: string;
  kind: ServerKind;
  /** saved credentials */
  token?: string;
  email?: string;
  username?: string;
  password?: string;
  serverPassword?: string;
  savePassword?: boolean;
  /** last used shard / room */
  lastShard?: string;
  lastRoom?: string;
  builtin?: boolean;
}

export const BUILTIN_SERVERS: ServerConfig[] = [
  { id: 'official', name: 'Official — screeps.com', url: 'https://screeps.com/', kind: 'official', builtin: true },
  { id: 'season', name: 'Official — Season', url: 'https://screeps.com/season/', kind: 'official', builtin: true },
  { id: 'ptr', name: 'Official — PTR', url: 'https://screeps.com/ptr/', kind: 'official', builtin: true },
];

const SERVERS_KEY = 'screeps-client.servers.v1';
const SETTINGS_KEY = 'screeps-client.settings.v1';
const LAST_SERVER_KEY = 'screeps-client.lastServer';

export function loadServers(): ServerConfig[] {
  let saved: ServerConfig[] = [];
  try {
    saved = JSON.parse(localStorage.getItem(SERVERS_KEY) || '[]');
  } catch {
    saved = [];
  }
  const out: ServerConfig[] = [];
  for (const b of BUILTIN_SERVERS) {
    const s = saved.find((x) => x.id === b.id);
    out.push({ ...b, ...(s || {}), url: b.url, kind: b.kind, builtin: true, name: b.name });
  }
  for (const s of saved) if (!s.builtin && !BUILTIN_SERVERS.some((b) => b.id === s.id)) out.push(s);
  return out;
}

export function saveServers(list: ServerConfig[]) {
  const clean = list.map((s) => {
    const c = { ...s };
    if (!c.savePassword) delete c.password;
    return c;
  });
  localStorage.setItem(SERVERS_KEY, JSON.stringify(clean));
}

export function getLastServerId(): string | null {
  return localStorage.getItem(LAST_SERVER_KEY);
}
export function setLastServerId(id: string) {
  localStorage.setItem(LAST_SERVER_KEY, id);
}

export function normalizeServerUrl(input: string): string {
  let url = input.trim();
  if (!/^https?:\/\//i.test(url)) url = 'http://' + url;
  if (!url.endsWith('/')) url += '/';
  return url;
}

export interface Settings {
  /** max number of rooms rendered in full detail at the same time (1..9) */
  maxDetailRooms: number;
  /** minimum on-screen size (px) of a room before it is rendered in detail */
  detailMinRoomPx: number;
  lighting: 'normal' | 'low' | 'disabled';
  swampTexture: 'animated' | 'static' | 'disabled';
  terrainResolution: number;
  showMyNames: boolean;
  showEnemyNames: boolean;
  showFlagsNames: boolean;
  showCreepSpeech: boolean;
  showRoomVisuals: boolean;
  showMapVisuals: boolean;
  showRoomNames: boolean;
  mapOverlay: 'owner' | 'none' | 'minerals';
  maxFPS: number;
  resolutionScale: number;
  consoleMaxLines: number;
  uiScale: number;
}

export const DEFAULT_SETTINGS: Settings = {
  maxDetailRooms: 9,
  detailMinRoomPx: 220,
  lighting: 'normal',
  swampTexture: 'animated',
  terrainResolution: 1024,
  showMyNames: false,
  showEnemyNames: false,
  showFlagsNames: true,
  showCreepSpeech: true,
  showRoomVisuals: true,
  showMapVisuals: true,
  showRoomNames: true,
  mapOverlay: 'owner',
  maxFPS: 0,
  resolutionScale: 1,
  consoleMaxLines: 500,
  uiScale: 1,
};

export function loadSettings(): Settings {
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
    // One-time migration: old default maxFPS=60 suffered from @pixi/ticker integer truncation
    // frame skips; upgrade legacy default to 0 (Native VSync).
    if (!raw._v || raw._v < 2) {
      if (raw.maxFPS === 60) raw.maxFPS = 0;
      raw._v = 2;
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(raw));
      } catch {}
    }
    return { ...DEFAULT_SETTINGS, ...raw };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(s: Settings) {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...s, _v: 2 }));
}
