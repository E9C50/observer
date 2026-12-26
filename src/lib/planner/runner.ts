/**
 * Sandboxed Web Worker runner for user-authored Room Auto-Layout JS strategies.
 *
 * Supplies full room terrain data (`terrain.raw`, `terrain.grid`, `terrain.buffer`,
 * `terrain.get(x,y)`, `isWall`, `isSwamp`, `isWalkable`, `getRawBuffer`) along with
 * natural room features (`sources`, `mineral`, `controller`, `exits`, `objects`, `constants`).
 *
 * Enforces a hard execution timeout (default 1500ms) so infinite loops in user code
 * never stall the 60 FPS desktop renderer.
 */
import { CONTROLLER_STRUCTURES } from '../game/format';
import {
  normalizeStructureType,
  type PlannedBuilding,
  type PlannerRoomSnapshot,
  type PlannerRunResult,
} from './types';

const SCREEPS_PLANNER_CONSTANTS = {
  TERRAIN_MASK_WALL: 1,
  TERRAIN_MASK_SWAMP: 2,
  STRUCTURE_SPAWN: 'spawn',
  STRUCTURE_EXTENSION: 'extension',
  STRUCTURE_ROAD: 'road',
  STRUCTURE_WALL: 'constructedWall',
  STRUCTURE_RAMPART: 'rampart',
  STRUCTURE_LINK: 'link',
  STRUCTURE_STORAGE: 'storage',
  STRUCTURE_TOWER: 'tower',
  STRUCTURE_OBSERVER: 'observer',
  STRUCTURE_POWER_SPAWN: 'powerSpawn',
  STRUCTURE_EXTRACTOR: 'extractor',
  STRUCTURE_LAB: 'lab',
  STRUCTURE_TERMINAL: 'terminal',
  STRUCTURE_TERMINAL_NODE: 'terminalNode',
  STRUCTURE_CONTAINER: 'container',
  STRUCTURE_NUKER: 'nuker',
  STRUCTURE_FACTORY: 'factory',
  CONTROLLER_STRUCTURES,
};

/** Self-contained worker source compiled into a Blob URL (zero bundler config required). */
const WORKER_SOURCE = `
"use strict";

function buildTerrainApi(raw) {
  const buf = new Uint8Array(2500);
  const grid = new Array(50);
  for (let y = 0; y < 50; y++) {
    const row = new Array(50);
    const off = y * 50;
    for (let x = 0; x < 50; x++) {
      const code = raw.charCodeAt(off + x) - 48;
      // Normalize Screeps encoded terrain: bit 0 = wall (1), bit 1 = swamp (2)
      const val = (code & 1) ? 1 : (code & 2) ? 2 : 0;
      buf[off + x] = val;
      row[x] = val;
    }
    grid[y] = row;
  }
  return {
    raw,
    grid,
    buffer: buf,
    get(x, y) {
      if (x < 0 || x > 49 || y < 0 || y > 49) return 1;
      return buf[(y | 0) * 50 + (x | 0)];
    },
    isWall(x, y) {
      if (x < 0 || x > 49 || y < 0 || y > 49) return true;
      return buf[(y | 0) * 50 + (x | 0)] === 1;
    },
    isSwamp(x, y) {
      if (x < 0 || x > 49 || y < 0 || y > 49) return false;
      return buf[(y | 0) * 50 + (x | 0)] === 2;
    },
    isWalkable(x, y) {
      if (x < 0 || x > 49 || y < 0 || y > 49) return false;
      return buf[(y | 0) * 50 + (x | 0)] !== 1;
    },
    getRawBuffer() {
      return new Uint8Array(buf);
    },
  };
}

function buildExits(terrain) {
  const top = [], right = [], bottom = [], left = [], all = [];
  for (let i = 0; i < 50; i++) {
    if (terrain.get(i, 0) !== 1) { const p = { x: i, y: 0 }; top.push(p); all.push(p); }
    if (terrain.get(49, i) !== 1) { const p = { x: 49, y: i }; right.push(p); all.push(p); }
    if (terrain.get(i, 49) !== 1) { const p = { x: i, y: 49 }; bottom.push(p); all.push(p); }
    if (terrain.get(0, i) !== 1) { const p = { x: 0, y: i }; left.push(p); all.push(p); }
  }
  return { top, right, bottom, left, all };
}

function formatArg(v) {
  if (typeof v === 'string') return v;
  if (v === undefined) return 'undefined';
  if (v === null) return 'null';
  try { return JSON.stringify(v); } catch { return String(v); }
}

self.onmessage = function(ev) {
  const { code, snapshot, constants } = ev.data;
  const logs = [];
  const t0 = performance.now();
  const log = (...args) => {
    if (logs.length < 120) logs.push(args.map(formatArg).join(' '));
  };
  const customConsole = { log, info: log, warn: (...a) => log('[warn]', ...a), error: (...a) => log('[err]', ...a) };

  try {
    const terrain = buildTerrainApi(snapshot.terrain || '');
    const exits = buildExits(terrain);
    const ctx = {
      roomName: snapshot.roomName,
      terrain,
      controller: snapshot.controller || null,
      sources: snapshot.sources || [],
      mineral: snapshot.mineral || null,
      terminalNode: snapshot.terminalNode || null,
      terminalNodes: snapshot.terminalNodes || [],
      exits,
      objects: snapshot.objects || [],
      constants,
      log,
    };

    const moduleObj = { exports: undefined };
    const wrapped = [
      code,
      ';',
      'if (typeof module !== "undefined" && typeof module.exports === "function") return module.exports(ctx);',
      'if (typeof module !== "undefined" && module.exports && typeof module.exports === "object") return module.exports;',
      'if (typeof plan === "function") return plan(ctx);',
      'if (typeof layout === "function") return layout(ctx);',
      'if (typeof run === "function") return run(ctx);',
      'return undefined;',
    ].join('\\n');

    const fn = new Function(
      'ctx',
      'roomName',
      'terrain',
      'controller',
      'sources',
      'mineral',
      'terminalNode',
      'terminalNodes',
      'exits',
      'objects',
      'constants',
      'console',
      'module',
      'exports',
      wrapped
    );

    const rawOut = fn(
      ctx,
      ctx.roomName,
      ctx.terrain,
      ctx.controller,
      ctx.sources,
      ctx.mineral,
      ctx.terminalNode,
      ctx.terminalNodes,
      ctx.exits,
      ctx.objects,
      ctx.constants,
      customConsole,
      moduleObj,
      moduleObj.exports
    );

    const durationMs = performance.now() - t0;
    self.postMessage({ ok: true, output: rawOut, logs, durationMs });
  } catch (err) {
    const durationMs = performance.now() - t0;
    const msg = err && err.stack ? String(err.stack).split('\\n').slice(0, 4).join('\\n') : String(err && err.message || err);
    self.postMessage({ ok: false, error: msg, logs, durationMs });
  }
};
`;

let workerBlobUrl: string | null = null;

function getWorkerUrl(): string {
  if (!workerBlobUrl) {
    workerBlobUrl = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: 'text/javascript' }));
  }
  return workerBlobUrl;
}

/** Extracts normalized `PlannedBuilding[]` from any supported user script output shape. */
function normalizePlannerOutput(rawOutput: unknown, terrainRaw: string): {
  buildings: PlannedBuilding[];
  counts: Record<string, number>;
  wallConflicts: number;
} {
  const list: PlannedBuilding[] = [];
  const seen = new Set<string>();

  const pushOne = (rawType: unknown, rawX: unknown, rawY: unknown, rawRcl?: unknown, rawLabel?: unknown) => {
    const type = normalizeStructureType(rawType);
    if (!type) return;
    const x = Math.floor(Number(rawX));
    const y = Math.floor(Number(rawY));
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 49 || y < 0 || y > 49) return;
    const key = `${type}:${x}:${y}`;
    if (seen.has(key)) return;
    seen.add(key);

    let rcl: number | undefined;
    if (rawRcl !== undefined && rawRcl !== null) {
      const n = Math.floor(Number(rawRcl));
      if (Number.isFinite(n) && n >= 1 && n <= 8) rcl = n;
    }
    const label = typeof rawLabel === 'string' && rawLabel.trim() ? rawLabel.trim().slice(0, 24) : undefined;
    const code = terrainRaw.length >= 2500 ? terrainRaw.charCodeAt(y * 50 + x) - 48 : 0;
    const onWall = (code & 1) !== 0;

    list.push({ type, x, y, rcl, label, onWall });
  };

  const ingestArray = (arr: any[]) => {
    for (const item of arr) {
      if (!item || typeof item !== 'object') continue;
      const t = item.type ?? item.structureType ?? item.structure;
      const x = item.x ?? item.pos?.x;
      const y = item.y ?? item.pos?.y;
      pushOne(t, x, y, item.rcl ?? item.level, item.label ?? item.name);
    }
  };

  const ingestBuildingMap = (mapObj: Record<string, any>) => {
    for (const [k, val] of Object.entries(mapObj)) {
      const type = normalizeStructureType(k);
      if (!type || !val) continue;
      const coords = Array.isArray(val) ? val : Array.isArray(val.pos) ? val.pos : null;
      if (!coords) continue;
      for (const p of coords) {
        if (Array.isArray(p) && p.length >= 2) {
          pushOne(type, p[0], p[1], p[2]);
        } else if (p && typeof p === 'object') {
          pushOne(type, p.x, p.y, p.rcl ?? p.level, p.label);
        }
      }
    }
  };

  if (Array.isArray(rawOutput)) {
    ingestArray(rawOutput);
  } else if (rawOutput && typeof rawOutput === 'object') {
    const obj = rawOutput as Record<string, any>;
    if (Array.isArray(obj.buildings)) ingestArray(obj.buildings);
    else if (obj.buildings && typeof obj.buildings === 'object') ingestBuildingMap(obj.buildings);
    else if (Array.isArray(obj.structures)) ingestArray(obj.structures);
    else if (Array.isArray(obj.list)) ingestArray(obj.list);
    else ingestBuildingMap(obj);
  }

  const counts: Record<string, number> = {};
  let wallConflicts = 0;
  for (const b of list) {
    counts[b.type] = (counts[b.type] || 0) + 1;
    if (b.onWall) wallConflicts++;
  }
  return { buildings: list, counts, wallConflicts };
}

function runPlannerInline(
  strategyId: string,
  strategyName: string,
  code: string,
  snapshot: PlannerRoomSnapshot,
): PlannerRunResult {
  const logs: string[] = [];
  const t0 = performance.now();
  const formatArg = (v: unknown) => {
    if (typeof v === 'string') return v;
    if (v === undefined) return 'undefined';
    if (v === null) return 'null';
    try {
      return JSON.stringify(v);
    } catch {
      return String(v);
    }
  };
  const log = (...args: unknown[]) => {
    if (logs.length < 120) logs.push(args.map(formatArg).join(' '));
  };
  const customConsole = { log, info: log, warn: (...a: unknown[]) => log('[warn]', ...a), error: (...a: unknown[]) => log('[err]', ...a) };
  try {
    const raw = snapshot.terrain || '';
    const buf = new Uint8Array(2500);
    const grid: number[][] = new Array(50);
    for (let y = 0; y < 50; y++) {
      const row: number[] = new Array(50);
      const off = y * 50;
      for (let x = 0; x < 50; x++) {
        const c = raw.charCodeAt(off + x) - 48;
        const val = c & 1 ? 1 : c & 2 ? 2 : 0;
        buf[off + x] = val;
        row[x] = val;
      }
      grid[y] = row;
    }
    const terrain = {
      raw,
      grid,
      buffer: buf,
      get: (x: number, y: number) => (x < 0 || x > 49 || y < 0 || y > 49 ? 1 : buf[(y | 0) * 50 + (x | 0)]),
      isWall: (x: number, y: number) => x < 0 || x > 49 || y < 0 || y > 49 || buf[(y | 0) * 50 + (x | 0)] === 1,
      isSwamp: (x: number, y: number) => x >= 0 && x <= 49 && y >= 0 && y <= 49 && buf[(y | 0) * 50 + (x | 0)] === 2,
      isWalkable: (x: number, y: number) => x >= 0 && x <= 49 && y >= 0 && y <= 49 && buf[(y | 0) * 50 + (x | 0)] !== 1,
      getRawBuffer: () => new Uint8Array(buf),
    };
    const top: { x: number; y: number }[] = [];
    const right: { x: number; y: number }[] = [];
    const bottom: { x: number; y: number }[] = [];
    const left: { x: number; y: number }[] = [];
    const all: { x: number; y: number }[] = [];
    for (let i = 0; i < 50; i++) {
      if (terrain.get(i, 0) !== 1) { const p = { x: i, y: 0 }; top.push(p); all.push(p); }
      if (terrain.get(49, i) !== 1) { const p = { x: 49, y: i }; right.push(p); all.push(p); }
      if (terrain.get(i, 49) !== 1) { const p = { x: i, y: 49 }; bottom.push(p); all.push(p); }
      if (terrain.get(0, i) !== 1) { const p = { x: 0, y: i }; left.push(p); all.push(p); }
    }
    const ctx = {
      roomName: snapshot.roomName,
      terrain,
      controller: snapshot.controller || null,
      sources: snapshot.sources || [],
      mineral: snapshot.mineral || null,
      terminalNode: snapshot.terminalNode || null,
      terminalNodes: snapshot.terminalNodes || [],
      exits: { top, right, bottom, left, all },
      objects: snapshot.objects || [],
      constants: SCREEPS_PLANNER_CONSTANTS,
      log,
    };
    const moduleObj: { exports: any } = { exports: undefined };
    const wrapped = [
      code,
      ';',
      'if (typeof module !== "undefined" && typeof module.exports === "function") return module.exports(ctx);',
      'if (typeof module !== "undefined" && module.exports && typeof module.exports === "object") return module.exports;',
      'if (typeof plan === "function") return plan(ctx);',
      'if (typeof layout === "function") return layout(ctx);',
      'if (typeof run === "function") return run(ctx);',
      'return undefined;',
    ].join('\n');
    const fn = new Function(
      'ctx', 'roomName', 'terrain', 'controller', 'sources', 'mineral', 'terminalNode', 'terminalNodes',
      'exits', 'objects', 'constants', 'console', 'module', 'exports', wrapped,
    );
    const rawOut = fn(
      ctx, ctx.roomName, ctx.terrain, ctx.controller, ctx.sources, ctx.mineral, ctx.terminalNode, ctx.terminalNodes,
      ctx.exits, ctx.objects, ctx.constants, customConsole, moduleObj, moduleObj.exports,
    );
    const durationMs = performance.now() - t0;
    if (rawOut === undefined || rawOut === null) {
      return {
        roomName: snapshot.roomName, strategyId, strategyName, buildings: [], counts: {}, wallConflicts: 0,
        durationMs, logs, error: '策略未返回任何布局列表（请 return [{ type, x, y }, ...] 或定义 function plan(ctx)）',
      };
    }
    const { buildings, counts, wallConflicts } = normalizePlannerOutput(rawOut, snapshot.terrain);
    return { roomName: snapshot.roomName, strategyId, strategyName, buildings, counts, wallConflicts, durationMs, logs, error: null };
  } catch (err: any) {
    const durationMs = performance.now() - t0;
    const msg = err && err.stack ? String(err.stack).split('\n').slice(0, 4).join('\n') : String(err?.message || err);
    return { roomName: snapshot.roomName, strategyId, strategyName, buildings: [], counts: {}, wallConflicts: 0, durationMs, logs, error: msg };
  }
}

/** Executes a strategy script in an isolated Web Worker with hard timeout protection (falls back inline if Blob Worker is blocked). */
export async function runPlannerStrategy(
  strategyId: string,
  strategyName: string,
  code: string,
  snapshot: PlannerRoomSnapshot,
  timeoutMs = 1500,
): Promise<PlannerRunResult> {
  if (!snapshot.terrain || snapshot.terrain.length < 2500) {
    return {
      roomName: snapshot.roomName,
      strategyId,
      strategyName,
      buildings: [],
      counts: {},
      wallConflicts: 0,
      durationMs: 0,
      logs: [],
      error: `房间 ${snapshot.roomName} 地形数据不可用`,
    };
  }

  return new Promise<PlannerRunResult>((resolve) => {
    let worker: Worker | null = null;
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const done = (res: PlannerRunResult) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (worker) {
        try {
          worker.terminate();
        } catch {
          /* ignore */
        }
      }
      resolve(res);
    };

    try {
      worker = new Worker(getWorkerUrl());
    } catch {
      // Some mobile WebViews (e.g. iOS WKWebView under custom schemes) block Blob Workers; fall back inline.
      done(runPlannerInline(strategyId, strategyName, code, snapshot));
      return;
    }

    timer = setTimeout(() => {
      done({
        roomName: snapshot.roomName,
        strategyId,
        strategyName,
        buildings: [],
        counts: {},
        wallConflicts: 0,
        durationMs: timeoutMs,
        logs: [],
        error: `策略执行超时（超过 ${timeoutMs}ms，可能存在死循环）`,
      });
    }, timeoutMs);

    worker.onmessage = (ev: MessageEvent) => {
      const data = ev.data || {};
      if (!data.ok) {
        done({
          roomName: snapshot.roomName,
          strategyId,
          strategyName,
          buildings: [],
          counts: {},
          wallConflicts: 0,
          durationMs: Number(data.durationMs) || 0,
          logs: Array.isArray(data.logs) ? data.logs : [],
          error: String(data.error || '策略执行失败'),
        });
        return;
      }

      if (data.output === undefined || data.output === null) {
        done({
          roomName: snapshot.roomName,
          strategyId,
          strategyName,
          buildings: [],
          counts: {},
          wallConflicts: 0,
          durationMs: Number(data.durationMs) || 0,
          logs: Array.isArray(data.logs) ? data.logs : [],
          error: '策略未返回任何布局列表（请 return [{ type, x, y }, ...] 或定义 function plan(ctx)）',
        });
        return;
      }

      const { buildings, counts, wallConflicts } = normalizePlannerOutput(data.output, snapshot.terrain);
      done({
        roomName: snapshot.roomName,
        strategyId,
        strategyName,
        buildings,
        counts,
        wallConflicts,
        durationMs: Number(data.durationMs) || 0,
        logs: Array.isArray(data.logs) ? data.logs : [],
        error: null,
      });
    };

    worker.onerror = (err) => {
      done({
        roomName: snapshot.roomName,
        strategyId,
        strategyName,
        buildings: [],
        counts: {},
        wallConflicts: 0,
        durationMs: 0,
        logs: [],
        error: err?.message || '策略语法错误或运行异常',
      });
    };

    worker.postMessage({
      code,
      snapshot,
      constants: SCREEPS_PLANNER_CONSTANTS,
    });
  });
}
