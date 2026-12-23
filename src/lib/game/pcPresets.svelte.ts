/**
 * Persistent reactive store and pure planning helpers for Power Creep skill presets.
 *
 * Presets record an ordered upgrade sequence (`steps: number[]`, length 0..25)
 * that is strictly valid under official Screeps creep-level unlock rules while
 * ignoring the account's current Global Power Level (GPL). Existing Power Creeps
 * can bind a preset and perform step-by-step (+1) or batch quick upgrades toward it.
 */
import { OPERATOR_POWERS, POWER_MAP, powersAreValid } from './powers';

const PRESETS_KEY = 'screeps-client.pcPresets.v1';
const BINDINGS_KEY = 'screeps-client.pcPresetBindings.v1';

export interface PowerCreepPreset {
  id: string;
  name: string;
  className: 'operator';
  description?: string;
  /** Ordered upgrade sequence of power IDs (length = total preset level, 0..25). */
  steps: number[];
  /** Aggregated target power levels derived from `steps` (powerId -> 1..5). */
  powers: Record<number, number>;
  updatedAt: number;
}

export interface PresetExcessPower {
  powerId: number;
  current: number;
  target: number;
}

export interface PresetUpgradePlan {
  currentLevel: number;
  presetLevel: number;
  matchedLevels: number;
  missingLevels: number;
  excessPowers: PresetExcessPower[];
  excessLevels: number;
  /** Legal upgrade steps achievable right now given `availableGpl`. */
  availableSteps: number[];
  /** All remaining legal upgrade steps achievable with unlimited GPL (up to Lv 25). */
  fullRemainingSteps: number[];
  /** Next single legal power ID to upgrade (even if availableGpl is 0, for roadmap preview). */
  nextStepId: number | null;
  /** True when every power in the preset is already met or exceeded. */
  isComplete: boolean;
  /** True when divergent excess levels prevent fitting all missing preset levels under Lv 25. */
  cappedByMaxLevel: boolean;
}

/** Convert an ordered step sequence into a powerId -> level map. */
export function stepsToPowers(steps: readonly number[]): Record<number, number> {
  const out: Record<number, number> = {};
  for (const id of steps) {
    if (!POWER_MAP.has(id)) continue;
    const cur = out[id] || 0;
    if (cur < 5) out[id] = cur + 1;
  }
  return out;
}

/** Sum all levels in a power map. */
export function sumPowerLevels(powers: Record<number, number>): number {
  let sum = 0;
  for (const v of Object.values(powers)) sum += Number(v) || 0;
  return sum;
}

/**
 * Verify and canonicalize a step order so every step `steps[i]` satisfies
 * `POWER_MAP.get(id).levels[prevCount] <= i` while preserving original order
 * as closely as possible. Returns `null` if the target power set is invalid.
 */
export function repairStepOrder(steps: readonly number[]): number[] | null {
  const filtered = steps.filter((id) => POWER_MAP.has(id));
  if (filtered.length > 25) return null;
  const target = stepsToPowers(filtered);
  if (sumPowerLevels(target) !== filtered.length) return null;
  if (!powersAreValid(target)) return null;

  const pool = [...filtered];
  const cur: Record<number, number> = {};
  const out: number[] = [];
  let level = 0;

  while (pool.length > 0) {
    let pickedIdx = -1;
    for (let i = 0; i < pool.length; i++) {
      const id = pool[i];
      const meta = POWER_MAP.get(id)!;
      const c = cur[id] || 0;
      if (c < 5 && meta.levels[c] <= level) {
        pickedIdx = i;
        break;
      }
    }
    if (pickedIdx === -1) return null;
    const [id] = pool.splice(pickedIdx, 1);
    cur[id] = (cur[id] || 0) + 1;
    out.push(id);
    level++;
  }
  return out;
}

/**
 * Build a valid ordered step sequence from an arbitrary valid power map
 * (e.g. when importing an existing Power Creep's current powers).
 * Optional `preferredTail` (e.g. user's undoStack) is appended at the end when possible.
 */
export function powersToSteps(
  powers: Record<number, number>,
  preferredTail: readonly number[] = [],
): number[] {
  const target: Record<number, number> = {};
  let total = 0;
  for (const p of OPERATOR_POWERS) {
    const lvl = Math.max(0, Math.min(5, Math.floor(Number(powers[p.id]) || 0)));
    if (lvl > 0) {
      target[p.id] = lvl;
      total += lvl;
    }
  }
  if (total === 0 || total > 25 || !powersAreValid(target)) return [];

  // Count preferredTail occurrences so base steps come first and recent clicks stay near the tail.
  const tailCounts: Record<number, number> = {};
  const validTail: number[] = [];
  for (const id of preferredTail) {
    const curTail = tailCounts[id] || 0;
    if (curTail < (target[id] || 0)) {
      tailCounts[id] = curTail + 1;
      validTail.push(id);
    }
  }

  const baseRaw: number[] = [];
  // Interleave by power level (Lv 1s, then Lv 2s, ...) so base order feels natural.
  for (let rank = 1; rank <= 5; rank++) {
    for (const p of OPERATOR_POWERS) {
      const baseTarget = (target[p.id] || 0) - (tailCounts[p.id] || 0);
      if (rank <= baseTarget) baseRaw.push(p.id);
    }
  }

  const combined = [...baseRaw, ...validTail];
  return repairStepOrder(combined) ?? [];
}

/** Check if upgrading `powerId` by +1 is legally available in GPL-unlimited simulation mode. */
export function isPowerAvailableInSim(powers: Record<number, number>, powerId: number): boolean {
  const meta = POWER_MAP.get(powerId);
  if (!meta) return false;
  const cur = powers[powerId] || 0;
  if (cur >= 5) return false;
  const total = sumPowerLevels(powers);
  if (total >= 25) return false;
  if (total < meta.levels[cur]) return false;
  const next = { ...powers, [powerId]: cur + 1 };
  return powersAreValid(next);
}

/**
 * Remove the last occurrence of `powerId` from `steps` and re-validate/repair step ordering.
 * Returns `null` if removing that skill level would violate higher-tier prerequisites.
 */
export function removePowerFromSteps(steps: readonly number[], powerId: number): number[] | null {
  let lastIdx = -1;
  for (let i = steps.length - 1; i >= 0; i--) {
    if (steps[i] === powerId) {
      lastIdx = i;
      break;
    }
  }
  if (lastIdx === -1) return null;
  const next = [...steps.slice(0, lastIdx), ...steps.slice(lastIdx + 1)];
  return repairStepOrder(next);
}

/**
 * Compute how an existing (or newly drafted) Power Creep progresses toward a preset
 * and which exact legal upgrade steps can be applied next.
 */
export function computePresetPlan(
  currentPowers: Record<number, number>,
  preset: PowerCreepPreset,
  availableGpl: number,
): PresetUpgradePlan {
  const cur: Record<number, number> = {};
  for (const p of OPERATOR_POWERS) {
    const v = Math.max(0, Math.min(5, Math.floor(Number(currentPowers[p.id]) || 0)));
    if (v > 0) cur[p.id] = v;
  }

  const target = preset.powers;
  const currentLevel = sumPowerLevels(cur);
  const presetLevel = preset.steps.length;

  let matchedLevels = 0;
  let missingLevels = 0;
  let excessLevels = 0;
  const excessPowers: PresetExcessPower[] = [];

  for (const p of OPERATOR_POWERS) {
    const c = cur[p.id] || 0;
    const tgt = target[p.id] || 0;
    matchedLevels += Math.min(c, tgt);
    if (tgt > c) missingLevels += tgt - c;
    if (c > tgt) {
      excessLevels += c - tgt;
      excessPowers.push({ powerId: p.id, current: c, target: tgt });
    }
  }

  // Extract unfulfilled steps preserving preset.steps priority order
  const seen: Record<number, number> = {};
  const needed: number[] = [];
  for (const id of preset.steps) {
    const occ = (seen[id] || 0) + 1;
    seen[id] = occ;
    if (occ > (cur[id] || 0)) {
      needed.push(id);
    }
  }

  // Greedily simulate applying the earliest currently legal step in `needed`
  const sim: Record<number, number> = { ...cur };
  let simLevel = currentLevel;
  const remaining = [...needed];
  const fullRemainingSteps: number[] = [];

  while (remaining.length > 0 && simLevel < 25) {
    let pickedIdx = -1;
    for (let i = 0; i < remaining.length; i++) {
      const id = remaining[i];
      const meta = POWER_MAP.get(id);
      const c = sim[id] || 0;
      if (!meta || c >= 5 || meta.levels[c] > simLevel) continue;
      const candidate = { ...sim, [id]: c + 1 };
      if (powersAreValid(candidate)) {
        pickedIdx = i;
        break;
      }
    }
    if (pickedIdx === -1) break;
    const [id] = remaining.splice(pickedIdx, 1);
    sim[id] = (sim[id] || 0) + 1;
    simLevel++;
    fullRemainingSteps.push(id);
  }

  const budget = Math.max(0, Math.floor(availableGpl));
  const availableSteps = fullRemainingSteps.slice(0, budget);
  const nextStepId = fullRemainingSteps[0] ?? null;

  return {
    currentLevel,
    presetLevel,
    matchedLevels,
    missingLevels,
    excessPowers,
    excessLevels,
    availableSteps,
    fullRemainingSteps,
    nextStepId,
    isComplete: missingLevels === 0,
    cappedByMaxLevel: missingLevels > fullRemainingSteps.length,
  };
}

/** Aggregate a step list into a readable summary of power additions (e.g. for confirmation dialogs). */
export function summarizeUpgradeSteps(
  basePowers: Record<number, number>,
  steps: readonly number[],
): { powerId: number; from: number; to: number; delta: number }[] {
  const added: Record<number, number> = {};
  const order: number[] = [];
  for (const id of steps) {
    if (!added[id]) order.push(id);
    added[id] = (added[id] || 0) + 1;
  }
  return order.map((id) => {
    const from = basePowers[id] || 0;
    const delta = added[id];
    return { powerId: id, from, to: from + delta, delta };
  });
}

function makePreset(
  id: string,
  name: string,
  description: string,
  rawSteps: number[],
  updatedAt: number,
): PowerCreepPreset {
  const steps = repairStepOrder(rawSteps) ?? [];
  return {
    id,
    name,
    className: 'operator',
    description,
    steps,
    powers: stepsToPowers(steps),
    updatedAt,
  };
}

/** 3 verified Lv 25 classic Operator starter builds. */
function defaultPresets(): PowerCreepPreset[] {
  const now = Date.now();
  return [
    // 1. Economy / Base Operator (Lv 25):
    // GENERATE_OPS 5, REGEN_SOURCE 5, OPERATE_SPAWN 5, OPERATE_EXTENSION 4, OPERATE_STORAGE 3, OPERATE_LAB 3
    makePreset(
      'builtin-econ-op',
      'Base Economy (Lv 25)',
      'GENERATE_OPS 5 · REGEN_SOURCE 5 · OPERATE_SPAWN 5 · OPERATE_EXTENSION 4 · OPERATE_STORAGE 3 · OPERATE_LAB 3',
      [
        1, 6, 1, 2, 4, 6, 2, 1, 6, 5, // Lv 0..9 (10 pts)
        13, 13, 13, 2, 1, 13, 6, 2, 4, 4, // Lv 10..19 (10 pts)
        5, 5, 1, 13, 2, // Lv 20..24 (5 pts, 3x Lv 5 at 22/23/24)
      ],
      now,
    ),
    // 2. Factory & Lab Operator (Lv 25):
    // GENERATE_OPS 5, OPERATE_FACTORY 5, OPERATE_LAB 5, OPERATE_TERMINAL 4, OPERATE_STORAGE 3, OPERATE_EXTENSION 3
    makePreset(
      'builtin-factory-op',
      'Factory & Lab (Lv 25)',
      'GENERATE_OPS 5 · OPERATE_FACTORY 5 · OPERATE_LAB 5 · OPERATE_TERMINAL 4 · OPERATE_STORAGE 3 · OPERATE_EXTENSION 3',
      [
        1, 19, 1, 5, 19, 8, 5, 1, 19, 5, // Lv 0..9
        4, 6, 8, 4, 1, 19, 5, 8, 6, 4, // Lv 10..19
        6, 8, 1, 19, 5, // Lv 20..24
      ],
      now,
    ),
    // 3. Combat / Defense Operator (Lv 25):
    // GENERATE_OPS 5, DISRUPT_TOWER 5, DISRUPT_SPAWN 5, OPERATE_TOWER 4, FORTIFY 3, SHIELD 3
    makePreset(
      'builtin-combat-op',
      'Combat & Siege (Lv 25)',
      'GENERATE_OPS 5 · DISRUPT_TOWER 5 · DISRUPT_SPAWN 5 · OPERATE_TOWER 4 · FORTIFY 3 · SHIELD 3',
      [
        1, 10, 1, 9, 10, 3, 9, 1, 10, 9, // Lv 0..9
        17, 3, 12, 17, 1, 10, 9, 3, 12, 17, // Lv 10..19
        12, 3, 1, 10, 9, // Lv 20..24
      ],
      now,
    ),
  ];
}

function sanitizePreset(raw: any): PowerCreepPreset | null {
  if (!raw || typeof raw.id !== 'string' || typeof raw.name !== 'string') return null;
  let steps: number[] = [];
  if (Array.isArray(raw.steps)) {
    steps = repairStepOrder(raw.steps.map(Number)) ?? [];
  } else if (raw.powers && typeof raw.powers === 'object') {
    steps = powersToSteps(raw.powers);
  }
  return {
    id: raw.id,
    name: raw.name.trim() || 'Preset',
    className: 'operator',
    description: typeof raw.description === 'string' ? raw.description : '',
    steps,
    powers: stepsToPowers(steps),
    updatedAt: Number(raw.updatedAt) || Date.now(),
  };
}

function loadPresets(): PowerCreepPreset[] {
  try {
    const raw = localStorage.getItem(PRESETS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map(sanitizePreset).filter((p): p is PowerCreepPreset => p !== null);
      }
    }
  } catch {
    /* ignore */
  }
  return defaultPresets();
}

function loadBindings(): Record<string, string> {
  try {
    const raw = localStorage.getItem(BINDINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const out: Record<string, string> = {};
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof k === 'string' && typeof v === 'string' && v) out[k] = v;
        }
        return out;
      }
    }
  } catch {
    /* ignore */
  }
  return {};
}

class PcPresetsState {
  presets = $state<PowerCreepPreset[]>(loadPresets());
  /** Maps Power Creep `_id` -> preset `id`. */
  bindings = $state<Record<string, string>>(loadBindings());

  private persistPresets() {
    try {
      localStorage.setItem(PRESETS_KEY, JSON.stringify($state.snapshot(this.presets)));
    } catch {
      /* ignore */
    }
  }

  private persistBindings() {
    try {
      localStorage.setItem(BINDINGS_KEY, JSON.stringify($state.snapshot(this.bindings)));
    } catch {
      /* ignore */
    }
  }

  getPreset(id: string | null | undefined): PowerCreepPreset | null {
    if (!id) return null;
    return this.presets.find((p) => p.id === id) ?? null;
  }

  getBoundPresetId(creepId: string | null | undefined): string {
    if (!creepId) return '';
    const pid = this.bindings[creepId];
    if (!pid) return '';
    return this.presets.some((p) => p.id === pid) ? pid : '';
  }

  getBoundPreset(creepId: string | null | undefined): PowerCreepPreset | null {
    const pid = this.getBoundPresetId(creepId);
    return pid ? this.getPreset(pid) : null;
  }

  bindCreep(creepId: string, presetId: string | null) {
    if (!creepId || creepId === '__new__') return;
    const next = { ...this.bindings };
    if (!presetId || !this.presets.some((p) => p.id === presetId)) {
      delete next[creepId];
    } else {
      next[creepId] = presetId;
    }
    this.bindings = next;
    this.persistBindings();
  }

  createPreset(data: { name: string; description?: string; steps: number[] }): PowerCreepPreset {
    const cleanSteps = repairStepOrder(data.steps) ?? [];
    const item: PowerCreepPreset = {
      id: `pc-preset-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      name: data.name.trim() || `Preset ${this.presets.length + 1}`,
      className: 'operator',
      description: (data.description || '').trim(),
      steps: cleanSteps,
      powers: stepsToPowers(cleanSteps),
      updatedAt: Date.now(),
    };
    this.presets = [...this.presets, item];
    this.persistPresets();
    return item;
  }

  updatePreset(
    id: string,
    patch: { name?: string; description?: string; steps?: number[] },
  ): PowerCreepPreset | null {
    const idx = this.presets.findIndex((p) => p.id === id);
    if (idx < 0) return null;
    const cur = this.presets[idx];
    const cleanSteps = patch.steps !== undefined ? (repairStepOrder(patch.steps) ?? cur.steps) : cur.steps;
    const updated: PowerCreepPreset = {
      ...cur,
      name: patch.name !== undefined ? (patch.name.trim() || cur.name) : cur.name,
      description: patch.description !== undefined ? patch.description.trim() : cur.description,
      steps: cleanSteps,
      powers: stepsToPowers(cleanSteps),
      updatedAt: Date.now(),
    };
    const next = [...this.presets];
    next[idx] = updated;
    this.presets = next;
    this.persistPresets();
    return updated;
  }

  duplicatePreset(id: string, suffix = 'Copy'): PowerCreepPreset | null {
    const src = this.getPreset(id);
    if (!src) return null;
    return this.createPreset({
      name: `${src.name} (${suffix})`,
      description: src.description,
      steps: [...src.steps],
    });
  }

  deletePreset(id: string) {
    this.presets = this.presets.filter((p) => p.id !== id);
    this.persistPresets();
    let changed = false;
    const nextBindings: Record<string, string> = {};
    for (const [cid, pid] of Object.entries(this.bindings)) {
      if (pid === id) {
        changed = true;
      } else {
        nextBindings[cid] = pid;
      }
    }
    if (changed) {
      this.bindings = nextBindings;
      this.persistBindings();
    }
  }

  /** Count how many PCs are currently bound to a given preset ID. */
  boundCreepsFor(presetId: string, creepIds?: Set<string>): number {
    let n = 0;
    for (const [cid, pid] of Object.entries(this.bindings)) {
      if (pid === presetId && (!creepIds || creepIds.has(cid))) n++;
    }
    return n;
  }
}

export const pcPresets = new PcPresetsState();
