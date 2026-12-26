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
  /** Hide unused servers (e.g. PTR / Season) from the Login server list */
  hidden?: boolean;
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
    const raw = JSON.parse(localStorage.getItem(SERVERS_KEY) || '[]');
    if (Array.isArray(raw)) saved = raw;
  } catch {
    saved = [];
  }
  const builtinMap = new Map(BUILTIN_SERVERS.map((b) => [b.id, b]));
  const out: ServerConfig[] = [];
  const seen = new Set<string>();

  // Preserve the user's exact custom server order (including built-in & private servers mixed freely)
  for (const s of saved) {
    if (!s || typeof s.id !== 'string' || seen.has(s.id)) continue;
    seen.add(s.id);
    const b = builtinMap.get(s.id);
    if (b) {
      out.push({ ...b, ...s, url: b.url, kind: b.kind, builtin: true, name: b.name, hidden: Boolean(s.hidden) });
    } else if (!s.builtin) {
      out.push({ ...s, hidden: Boolean(s.hidden) });
    }
  }

  // Append any built-in servers not yet present in saved storage
  for (const b of BUILTIN_SERVERS) {
    if (!seen.has(b.id)) {
      out.push({ ...b });
    }
  }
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

export interface ConsoleButtonConfig {
  id: string;
  label: string;
  command: string;
  color?: string;
}

export type PanelDock = 'bottom' | 'left' | 'right';
export type Language = 'en' | 'zh-CN' | 'zh-TW';

export function detectDefaultLanguage(): Language {
  if (typeof navigator === 'undefined') return 'en';
  const raw = (navigator.language || '').toLowerCase();
  if (raw.startsWith('zh-tw') || raw.startsWith('zh-hk') || raw.startsWith('zh-mo') || raw.includes('hant')) {
    return 'zh-TW';
  }
  if (raw.startsWith('zh')) return 'zh-CN';
  return 'en';
}

export interface Settings {
  /** UI display language */
  language: Language;
  /** max number of rooms rendered in full detail at the same time (1..25) */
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
  /** User-configurable quick command buttons shown on the left of Console */
  consoleButtons: ConsoleButtonConfig[];
  /** Editor/Console panel docking position relative to map viewport */
  panelDock: PanelDock;
  /** Width fraction (0.18..0.75) of the center area when panelDock is 'left' or 'right' */
  panelSideRatio: number;
}

export const DEFAULT_CONSOLE_BUTTONS: ConsoleButtonConfig[] = [
  { id: 'btn-cpu', label: 'CPU', command: 'Game.cpu.bucket', color: '#3f51b5' },
  { id: 'btn-time', label: 'Tick', command: 'Game.time', color: '#4db6ac' },
];

export const DEFAULT_SETTINGS: Settings = {
  language: detectDefaultLanguage(),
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
  consoleButtons: DEFAULT_CONSOLE_BUTTONS.map((b) => ({ ...b })),
  panelDock: 'bottom',
  panelSideRatio: 0.36,
};

function isMobileInitialDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  if (/iPhone|iPod|Android.*Mobile|Mobile Safari/i.test(ua)) return true;
  const minDim = Math.min(window.innerWidth, window.innerHeight);
  return window.innerWidth <= 768 || (minDim <= 540 && Math.max(window.innerWidth, window.innerHeight) <= 980);
}

export function loadSettings(): Settings {
  const mobileDefaults: Partial<Settings> = isMobileInitialDevice()
    ? { maxDetailRooms: 9, terrainResolution: 1024, swampTexture: 'static' }
    : {};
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
    const merged: Settings = { ...DEFAULT_SETTINGS, ...mobileDefaults, ...raw };
    if (!Array.isArray(raw.consoleButtons)) {
      merged.consoleButtons = DEFAULT_CONSOLE_BUTTONS.map((b) => ({ ...b }));
    } else {
      merged.consoleButtons = raw.consoleButtons
        .filter((b: any) => b && typeof b === 'object')
        .map((b: any, i: number) => ({
          id: typeof b.id === 'string' && b.id ? b.id : `btn-${i}-${Date.now()}`,
          label: typeof b.label === 'string' ? b.label : `Btn ${i + 1}`,
          command: typeof b.command === 'string' ? b.command : '',
          color: typeof b.color === 'string' ? b.color : undefined,
        }));
    }
    if (merged.language !== 'en' && merged.language !== 'zh-CN' && merged.language !== 'zh-TW') {
      merged.language = detectDefaultLanguage();
    }
    if (merged.panelDock !== 'bottom' && merged.panelDock !== 'left' && merged.panelDock !== 'right') {
      merged.panelDock = 'bottom';
    }
    const ratio = Number(merged.panelSideRatio);
    merged.panelSideRatio = Number.isFinite(ratio) ? Math.min(0.75, Math.max(0.18, ratio)) : 0.36;
    return merged;
  } catch {
    return { ...DEFAULT_SETTINGS, consoleButtons: DEFAULT_CONSOLE_BUTTONS.map((b) => ({ ...b })) };
  }
}

export function saveSettings(s: Settings) {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...s, _v: 2 }));
}
