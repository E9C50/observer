/** Official Screeps Power Creep power definitions, icons, and validation helpers. */
import { fmtRound } from './format';

export interface PowerMeta {
  id: number;
  constName: string;
  name: string;
  /** Path under /renderer/*.svg, or null for PWR_OPERATE_FACTORY (rendered via matching inline SVG). */
  icon: string | null;
  tier: 0 | 10 | 20;
  levels: [number, number, number, number, number];
  cooldown: number;
  range?: number;
  duration?: number | number[];
  ops?: number | number[];
  energy?: number;
  period?: number;
  effect?: number[];
  effectLabel: string;
  desc: string;
}

export const OPERATOR_POWERS: PowerMeta[] = [
  {
    id: 1,
    constName: 'PWR_GENERATE_OPS',
    name: 'Generate Ops',
    icon: '/renderer/generate-ops.svg',
    tier: 0,
    levels: [0, 2, 7, 14, 22],
    cooldown: 50,
    effect: [1, 2, 4, 6, 8],
    effectLabel: '+ops',
    desc: 'Generate ops resource directly into carry.',
  },
  {
    id: 2,
    constName: 'PWR_OPERATE_SPAWN',
    name: 'Operate Spawn',
    icon: '/renderer/operate-spawn.svg',
    tier: 0,
    levels: [0, 2, 7, 14, 22],
    cooldown: 300,
    range: 3,
    duration: 1000,
    ops: 100,
    effect: [0.9, 0.7, 0.5, 0.35, 0.2],
    effectLabel: '× spawn time',
    desc: 'Reduce creep spawn time on a Spawn.',
  },
  {
    id: 3,
    constName: 'PWR_OPERATE_TOWER',
    name: 'Operate Tower',
    icon: '/renderer/operate-tower.svg',
    tier: 0,
    levels: [0, 2, 7, 14, 22],
    cooldown: 10,
    range: 3,
    duration: 100,
    ops: 10,
    effect: [1.1, 1.2, 1.3, 1.4, 1.5],
    effectLabel: '× effect',
    desc: 'Increase Tower attack, heal and repair power.',
  },
  {
    id: 4,
    constName: 'PWR_OPERATE_STORAGE',
    name: 'Operate Storage',
    icon: '/renderer/operate-storage.svg',
    tier: 0,
    levels: [0, 2, 7, 14, 22],
    cooldown: 800,
    range: 3,
    duration: 1000,
    ops: 100,
    effect: [500_000, 1_000_000, 2_000_000, 4_000_000, 7_000_000],
    effectLabel: '+capacity',
    desc: 'Increase Storage capacity.',
  },
  {
    id: 5,
    constName: 'PWR_OPERATE_LAB',
    name: 'Operate Lab',
    icon: '/renderer/operate-lab.svg',
    tier: 0,
    levels: [0, 2, 7, 14, 22],
    cooldown: 50,
    range: 3,
    duration: 1000,
    ops: 10,
    effect: [2, 4, 6, 8, 10],
    effectLabel: '+reaction',
    desc: 'Increase reaction amount per cycle on a Lab.',
  },
  {
    id: 6,
    constName: 'PWR_OPERATE_EXTENSION',
    name: 'Operate Extension',
    icon: '/renderer/operate-extension.svg',
    tier: 0,
    levels: [0, 2, 7, 14, 22],
    cooldown: 50,
    range: 3,
    ops: 2,
    effect: [0.2, 0.4, 0.6, 0.8, 1.0],
    effectLabel: 'fill %',
    desc: 'Instantly fill extensions from Storage/Terminal/Container.',
  },
  {
    id: 7,
    constName: 'PWR_OPERATE_OBSERVER',
    name: 'Operate Observer',
    icon: '/renderer/operate-observer.svg',
    tier: 0,
    levels: [0, 2, 7, 14, 22],
    cooldown: 400,
    range: 3,
    duration: [200, 400, 600, 800, 1000],
    ops: 10,
    effectLabel: 'ticks',
    desc: 'Grant unlimited range to an Observer.',
  },
  {
    id: 8,
    constName: 'PWR_OPERATE_TERMINAL',
    name: 'Operate Terminal',
    icon: '/renderer/operate-terminal.svg',
    tier: 0,
    levels: [0, 2, 7, 14, 22],
    cooldown: 500,
    range: 3,
    duration: 1000,
    ops: 100,
    effect: [0.9, 0.8, 0.7, 0.6, 0.5],
    effectLabel: '× cost',
    desc: 'Decrease Terminal transfer energy cost & cooldown.',
  },
  {
    id: 19,
    constName: 'PWR_OPERATE_FACTORY',
    name: 'Operate Factory',
    icon: null,
    tier: 0,
    levels: [0, 2, 7, 14, 22],
    cooldown: 800,
    range: 3,
    duration: 1000,
    ops: 100,
    effect: [1, 2, 3, 4, 5],
    effectLabel: 'factory lv',
    desc: 'Set Factory level for producing higher-tier commodities.',
  },
  {
    id: 12,
    constName: 'PWR_SHIELD',
    name: 'Shield',
    icon: '/renderer/shield.svg',
    tier: 0,
    levels: [0, 2, 7, 14, 22],
    cooldown: 20,
    duration: 50,
    energy: 100,
    effect: [5000, 10000, 15000, 20000, 25000],
    effectLabel: 'hits',
    desc: 'Create a temporary Rampart on the current tile.',
  },
  {
    id: 17,
    constName: 'PWR_FORTIFY',
    name: 'Fortify',
    icon: '/renderer/fortify.svg',
    tier: 0,
    levels: [0, 2, 7, 14, 22],
    cooldown: 5,
    range: 3,
    ops: 5,
    duration: [1, 2, 3, 4, 5],
    effectLabel: 'ticks',
    desc: 'Make a Wall or Rampart invulnerable to attacks & powers.',
  },
  {
    id: 9,
    constName: 'PWR_DISRUPT_SPAWN',
    name: 'Disrupt Spawn',
    icon: '/renderer/disrupt-spawn.svg',
    tier: 0,
    levels: [0, 2, 7, 14, 22],
    cooldown: 5,
    range: 20,
    ops: 10,
    duration: [1, 2, 3, 4, 5],
    effectLabel: 'ticks',
    desc: 'Pause spawning process of a hostile Spawn.',
  },
  {
    id: 10,
    constName: 'PWR_DISRUPT_TOWER',
    name: 'Disrupt Tower',
    icon: '/renderer/disrupt-tower.svg',
    tier: 0,
    levels: [0, 2, 7, 14, 22],
    cooldown: 0,
    range: 50,
    duration: 5,
    ops: 10,
    effect: [0.9, 0.8, 0.7, 0.6, 0.5],
    effectLabel: '× effect',
    desc: 'Reduce hostile Tower effectiveness.',
  },
  {
    id: 11,
    constName: 'PWR_DISRUPT_SOURCE',
    name: 'Disrupt Source',
    icon: '/renderer/disrupt-source.svg',
    tier: 0,
    levels: [0, 2, 7, 14, 22],
    cooldown: 100,
    range: 3,
    ops: 100,
    duration: [100, 200, 300, 400, 500],
    effectLabel: 'ticks',
    desc: 'Pause energy regeneration on a Source.',
  },
  {
    id: 13,
    constName: 'PWR_REGEN_SOURCE',
    name: 'Regen Source',
    icon: '/renderer/regen-source.svg',
    tier: 10,
    levels: [10, 11, 12, 14, 22],
    cooldown: 100,
    range: 3,
    duration: 300,
    period: 15,
    effect: [50, 100, 150, 200, 250],
    effectLabel: '/15t',
    desc: 'Regenerate energy in a Source every 15 ticks.',
  },
  {
    id: 14,
    constName: 'PWR_REGEN_MINERAL',
    name: 'Regen Mineral',
    icon: '/renderer/regen-mineral.svg',
    tier: 10,
    levels: [10, 11, 12, 14, 22],
    cooldown: 100,
    range: 3,
    duration: 100,
    period: 10,
    effect: [2, 4, 6, 8, 10],
    effectLabel: '/10t',
    desc: 'Regenerate mineral amount in a deposit every 10 ticks.',
  },
  {
    id: 16,
    constName: 'PWR_OPERATE_POWER',
    name: 'Operate Power',
    icon: '/renderer/operate-power.svg',
    tier: 10,
    levels: [10, 11, 12, 14, 22],
    cooldown: 800,
    range: 3,
    duration: 1000,
    ops: 200,
    effect: [1, 2, 3, 4, 5],
    effectLabel: '+power/t',
    desc: 'Increase Power Spawn processing speed.',
  },
  {
    id: 18,
    constName: 'PWR_OPERATE_CONTROLLER',
    name: 'Operate Controller',
    icon: '/renderer/operate-controller.svg',
    tier: 20,
    levels: [20, 21, 22, 23, 24],
    cooldown: 800,
    range: 3,
    duration: 1000,
    ops: 200,
    effect: [10, 20, 30, 40, 50],
    effectLabel: '+e/t cap',
    desc: 'Increase RCL 8 Controller upgrade energy cap per tick.',
  },
  {
    id: 15,
    constName: 'PWR_DISRUPT_TERMINAL',
    name: 'Disrupt Terminal',
    icon: '/renderer/disrupt-terminal.svg',
    tier: 20,
    levels: [20, 21, 22, 23, 24],
    cooldown: 8,
    range: 50,
    duration: 10,
    ops: [50, 40, 30, 20, 10],
    effectLabel: 'ops cost',
    desc: 'Block resource withdrawals from a hostile Terminal.',
  },
];

export const POWER_MAP = new Map<number, PowerMeta>(OPERATOR_POWERS.map((p) => [p.id, p]));

export const EXTRA_EFFECT_NAMES: Record<string, string> = {
  '1001': 'Invulnerability',
  '1002': 'Collapse Timer',
};

export function powerOrEffectName(id: string | number): string {
  const meta = POWER_MAP.get(Number(id));
  if (meta) return meta.name;
  return EXTRA_EFFECT_NAMES[String(id)] ?? `#${id}`;
}

export function fmtPowerEffect(p: PowerMeta, levelIdx: number): string {
  const idx = Math.max(0, Math.min(4, levelIdx));
  if (p.effect) {
    const v = p.effect[idx];
    if (p.id === 6) return `${Math.round(v * 100)}%`;
    if (v >= 1000) return fmtRound(v);
    return String(v);
  }
  if (Array.isArray(p.duration)) return `${p.duration[idx]}t`;
  if (Array.isArray(p.ops)) return `${p.ops[idx]}`;
  return `Lv${idx + 1}`;
}

export function powerSpecsLine(p: PowerMeta): string {
  const parts: string[] = [];
  if (p.ops !== undefined) parts.push(`Ops: ${Array.isArray(p.ops) ? p.ops.join('/') : p.ops}`);
  if (p.energy !== undefined) parts.push(`Energy: ${p.energy}`);
  if (p.cooldown > 0) parts.push(`CD: ${p.cooldown}t`);
  if (p.range !== undefined) parts.push(`Range: ${p.range}`);
  if (p.duration !== undefined) {
    parts.push(`Dur: ${Array.isArray(p.duration) ? p.duration.join('/') : p.duration}t`);
  }
  return parts.join(' · ');
}

/** Exact port of @screeps/backend power-creeps.js powersAreValid(). */
export function powersAreValid(powers: Record<number, number>): boolean {
  let finalLevel = 0;
  for (const v of Object.values(powers)) finalLevel += v;
  if (finalLevel > 25) return false;

  const recreated: Record<number, number> = {};
  for (const p of OPERATOR_POWERS) recreated[p.id] = 0;

  let level = 0;
  while (level < finalLevel) {
    let picked: PowerMeta | null = null;
    for (const p of OPERATOR_POWERS) {
      const cur = recreated[p.id];
      const target = powers[p.id] || 0;
      if (cur < 5 && cur < target && p.levels[cur] <= level) {
        picked = p;
        break;
      }
    }
    if (!picked) return false;
    recreated[picked.id]++;
    level++;
  }
  return true;
}
