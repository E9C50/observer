/**
 * Persistent reactive store for user-authored Room Auto-Layout strategies
 * and live preview configuration.
 */
import type { PlannerRunResult, PlannerStrategy } from './types';

const STRATEGIES_KEY = 'screeps-client.plannerStrategies.v1';
const UI_KEY = 'screeps-client.plannerUi.v1';

export const DEFAULT_BUNKER_CODE = `/**
 * 示例策略：基于 Distance Transform 的核心 Bunker 自动布局
 *
 * 可用参数（既可作为顶层变量直接使用，也可写 function plan(ctx)）：
 *  - roomName   : 当前中心房间名 (如 'W9N9')
 *  - terrain    : 地形工具对象
 *      terrain.raw            -> 2500 字符原始地形串 ('0'=平地, '1'=墙, '2'=沼泽)
 *      terrain.grid[y][x]     -> 50×50 二维数组 (0=平地, 1=墙, 2=沼泽)
 *      terrain.buffer         -> Uint8Array(2500)
 *      terrain.get(x, y)      -> 0 | 1 | 2 (与官方 Room.Terrain.get 一致)
 *      terrain.isWall(x, y)   -> boolean
 *      terrain.isSwamp(x, y)  -> boolean
 *      terrain.isWalkable(x,y)-> boolean
 *  - controller   : { x, y } | null
 *  - sources      : [{ x, y, id }]
 *  - mineral      : { x, y, mineralType, density } | null
 *  - terminalNode : { x, y, id, active, hits, hitsMax } | null (以及数组 terminalNodes)
 *  - exits        : { top, right, bottom, left, all }
 *  - objects      : 当前房间已有对象快照
 *  - constants    : STRUCTURE_*, TERRAIN_MASK_*, CONTROLLER_STRUCTURES
 *
 * 返回值支持数组 [{ type: 'spawn', x: 25, y: 25, rcl?: 1 }, ...]
 * 或映射 { spawn: [{ x: 25, y: 25 }], road: [[24, 25], ...] }
 */
function plan({ roomName, terrain, controller, sources, mineral, terminalNode }) {
  // 1. Chebyshev Distance Transform 计算每个格子的最大正方形空地半径
  const dt = Array.from({ length: 50 }, () => new Uint8Array(50));
  for (let y = 1; y < 49; y++) {
    for (let x = 1; x < 49; x++) {
      if (terrain.isWall(x, y)) continue;
      const m = Math.min(dt[y - 1][x], dt[y][x - 1], dt[y - 1][x - 1]);
      dt[y][x] = m + 1;
    }
  }
  for (let y = 48; y >= 1; y--) {
    for (let x = 48; x >= 1; x--) {
      if (terrain.isWall(x, y)) continue;
      const m = Math.min(dt[y + 1][x], dt[y][x + 1], dt[y + 1][x + 1]);
      dt[y][x] = Math.min(dt[y][x], m + 1);
    }
  }

  // 2. 寻找最适合放置核心基地的中心点（优先大空地且靠近控制器和能量矿）
  const anchors = [];
  if (controller) anchors.push(controller);
  for (const s of sources) anchors.push(s);

  let best = { x: 25, y: 25, score: -1e9 };
  for (let y = 8; y <= 41; y++) {
    for (let x = 8; x <= 41; x++) {
      const r = dt[y][x];
      if (r < 4) continue;
      let distSum = 0;
      for (const a of anchors) {
        distSum += Math.hypot(x - a.x, y - a.y);
      }
      const avgDist = anchors.length ? distSum / anchors.length : Math.hypot(x - 25, y - 25);
      const score = Math.min(r, 7) * 18 - avgDist * 1.4;
      if (score > best.score) best = { x, y, score };
    }
  }

  const cx = best.x;
  const cy = best.y;
  const list = [];
  const used = new Set();

  const canBuild = (x, y) => x >= 2 && x <= 47 && y >= 2 && y <= 47 && !terrain.isWall(x, y);
  const add = (type, x, y, rcl) => {
    if (!canBuild(x, y)) return false;
    if (type !== 'road' && type !== 'rampart') {
      const k = x + ',' + y;
      if (used.has(k)) return false;
      used.add(k);
    }
    list.push({ type, x, y, rcl });
    return true;
  };

  // 3. 核心功能区模板（以 cx, cy 为中心）
  const coreStamp = [
    ['storage', -1, 0, 4],
    ['terminal', 1, 0, 6],
    ['link', 0, -1, 5],
    ['factory', 0, 1, 7],
    ['spawn', -1, -2, 1],
    ['spawn', 1, -2, 7],
    ['spawn', 0, 2, 8],
    ['powerSpawn', -2, 0, 8],
    ['nuker', 2, 0, 8],
    ['observer', 0, -3, 8],
    ['tower', -2, -1, 3],
    ['tower', 2, -1, 5],
    ['tower', -2, 1, 7],
    ['tower', 2, 1, 8],
    ['tower', -1, 2, 8],
    ['tower', 1, 2, 8],
  ];
  for (const [type, dx, dy, rcl] of coreStamp) {
    add(type, cx + dx, cy + dy, rcl);
  }

  // 4. 环形道路与外围 Rampart
  for (let d = -3; d <= 3; d++) {
    add('road', cx + d, cy - 3, 2);
    add('road', cx + d, cy + 3, 2);
    add('road', cx - 3, cy + d, 2);
    add('road', cx + 3, cy + d, 2);
  }
  for (let d = -4; d <= 4; d++) {
    add('rampart', cx + d, cy - 4, 4);
    add('rampart', cx + d, cy + 4, 4);
    add('rampart', cx - 4, cy + d, 4);
    add('rampart', cx + 4, cy + d, 4);
  }

  // 5. BFS 螺旋扩展布置 Lab（10个）与 Extension（最多60个）
  const labSpots = [
    [cx + 4, cy + 2], [cx + 5, cy + 2], [cx + 4, cy + 3], [cx + 5, cy + 3], [cx + 6, cy + 3],
    [cx + 3, cy + 4], [cx + 4, cy + 4], [cx + 5, cy + 4], [cx + 6, cy + 4], [cx + 5, cy + 5],
  ];
  let labIdx = 0;
  for (const [lx, ly] of labSpots) {
    const rcl = labIdx < 3 ? 6 : labIdx < 6 ? 7 : 8;
    if (add('lab', lx, ly, rcl)) labIdx++;
  }

  // 棋盘格 Extension 集群
  let extCount = 0;
  for (let ring = 4; ring <= 11 && extCount < 60; ring++) {
    for (let dy = -ring; dy <= ring && extCount < 60; dy++) {
      for (let dx = -ring; dx <= ring && extCount < 60; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
        const x = cx + dx;
        const y = cy + dy;
        if ((dx + dy) % 2 === 0) {
          const rcl = extCount < 5 ? 2 : extCount < 10 ? 3 : extCount < 20 ? 4 : extCount < 30 ? 5 : extCount < 40 ? 6 : extCount < 50 ? 7 : 8;
          if (add('extension', x, y, rcl)) extCount++;
        } else if (ring <= 7) {
          add('road', x, y, 3);
        }
      }
    }
  }

  // 6. Source 旁放置 Container + Link，Mineral 上放置 Extractor
  const nearestFree = (tx, ty) => {
    let bestP = null;
    let bestD = 1e9;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = tx + dx, ny = ty + dy;
        if (!canBuild(nx, ny) || used.has(nx + ',' + ny)) continue;
        const d = Math.hypot(nx - cx, ny - cy);
        if (d < bestD) { bestD = d; bestP = { x: nx, y: ny }; }
      }
    }
    return bestP;
  };

  for (const s of sources) {
    const cPos = nearestFree(s.x, s.y);
    if (cPos) {
      add('container', cPos.x, cPos.y, 2);
      const lPos = nearestFree(cPos.x, cPos.y);
      if (lPos) add('link', lPos.x, lPos.y, 6);
    }
  }
  if (controller) {
    const upgPos = nearestFree(controller.x, controller.y);
    if (upgPos) {
      add('container', upgPos.x, upgPos.y, 2);
      const lPos = nearestFree(upgPos.x, upgPos.y);
      if (lPos) add('link', lPos.x, lPos.y, 5);
    }
  }
  if (mineral) {
    list.push({ type: 'extractor', x: mineral.x, y: mineral.y, rcl: 6 });
  }

  // 7. 简单寻路连线道路（中心 -> Source / Controller / Mineral）
  const connectRoad = (tx, ty) => {
    const q = [[cx, cy]];
    const prev = new Int16Array(2500).fill(-1);
    const startIdx = cy * 50 + cx;
    const goalIdx = ty * 50 + tx;
    prev[startIdx] = startIdx;
    let head = 0;
    let hit = -1;
    while (head < q.length) {
      const [x, y] = q[head++];
      const curIdx = y * 50 + x;
      if (Math.max(Math.abs(x - tx), Math.abs(y - ty)) <= 1) { hit = curIdx; break; }
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx, ny = y + dy;
          if (nx < 1 || nx > 48 || ny < 1 || ny > 48) continue;
          const ni = ny * 50 + nx;
          if (prev[ni] !== -1 || terrain.isWall(nx, ny)) continue;
          prev[ni] = curIdx;
          q.push([nx, ny]);
        }
      }
    }
    if (hit !== -1) {
      let cur = hit;
      while (cur !== startIdx && cur !== -1) {
        const rx = cur % 50, ry = (cur / 50) | 0;
        if (!used.has(rx + ',' + ry)) add('road', rx, ry, 3);
        cur = prev[cur];
      }
    }
    void goalIdx;
  };
  for (const s of sources) connectRoad(s.x, s.y);
  if (controller) connectRoad(controller.x, controller.y);
  if (mineral) connectRoad(mineral.x, mineral.y);

  console.log(
    roomName,
    '核心中心:', cx, cy,
    '空地半径:', dt[cy][cx],
    terminalNode ? 'TerminalNode: (' + terminalNode.x + ',' + terminalNode.y + ')' : '',
    '总建筑数:', list.length,
  );
  return list;
}
`;

export const MINIMAL_TEMPLATE_CODE = `/**
 * 自定义房间自动布局策略模板
 *
 * 可直接访问 ctx.terrain / terrain、sources、controller、mineral、terminalNode、terminalNodes、exits、roomName、constants。
 * 返回目标建筑列表：[{ type: 'spawn', x: 25, y: 25, rcl?: 1 }, ...]
 *
 * 支持的建筑 type：
 *   'spawn' | 'extension' | 'road' | 'constructedWall' | 'rampart' | 'link'
 *   'storage' | 'tower' | 'observer' | 'powerSpawn' | 'extractor'
 *   'lab' | 'terminal' | 'container' | 'nuker' | 'factory'
 */
function plan({ roomName, terrain, sources, controller, mineral, terminalNode, exits }) {
  const result = [];

  // 示例：在房间中央附近找一个可通行的平地放 Spawn 和 Storage
  for (let y = 20; y <= 30; y++) {
    for (let x = 20; x <= 30; x++) {
      if (terrain.isWalkable(x, y) && terrain.isWalkable(x + 2, y)) {
        result.push({ type: 'spawn', x, y, rcl: 1 });
        result.push({ type: 'storage', x: x + 2, y, rcl: 4 });
        result.push({ type: 'road', x: x + 1, y, rcl: 2 });
        result.push({ type: 'rampart', x, y, rcl: 2 });
        console.log('已为房间', roomName, '生成基础示例点位:', x, y);
        return result;
      }
    }
  }

  return result;
}
`;

function defaultStrategies(): PlannerStrategy[] {
  const now = Date.now();
  return [
    {
      id: 'builtin-bunker',
      name: '示例：核心 Bunker 布局',
      description: '基于 Distance Transform 自动选址并布置核心区、Lab、Extension、道路与 Rampart',
      code: DEFAULT_BUNKER_CODE,
      updatedAt: now,
    },
    {
      id: 'builtin-minimal',
      name: '示例：空白策略模板',
      description: '包含完整地形 API 与返回值格式注释，方便快速编写自定义布局策略',
      code: MINIMAL_TEMPLATE_CODE,
      updatedAt: now,
    },
  ];
}

function loadStrategies(): PlannerStrategy[] {
  try {
    const raw = localStorage.getItem(STRATEGIES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.filter((s) => s && typeof s.id === 'string' && typeof s.code === 'string');
      }
    }
  } catch {
    /* ignore */
  }
  return defaultStrategies();
}

function loadUiPrefs(): { activeId?: string; opacity?: number; rclFilter?: number; hideExisting?: boolean } {
  try {
    const raw = localStorage.getItem(UI_KEY);
    if (raw) return JSON.parse(raw) || {};
  } catch {
    /* ignore */
  }
  return {};
}

class PlannerState {
  strategies = $state<PlannerStrategy[]>(loadStrategies());
  activeId = $state<string>('');
  previewEnabled = $state<boolean>(false);
  editorOpen = $state<boolean>(false);
  opacity = $state<number>(0.62);
  rclFilter = $state<number>(8);
  /** Hide existing structures and units in the currently previewed center room. */
  hideExisting = $state<boolean>(false);
  running = $state<boolean>(false);
  lastResult = $state<PlannerRunResult | null>(null);
  /** Bumped on any strategy code/selection/filter change to trigger live re-evaluation. */
  revision = $state<number>(0);

  constructor() {
    const prefs = loadUiPrefs();
    const validActive =
      prefs.activeId && this.strategies.some((s) => s.id === prefs.activeId)
        ? prefs.activeId
        : this.strategies[0]?.id || '';
    this.activeId = validActive;
    if (typeof prefs.opacity === 'number' && prefs.opacity >= 0.15 && prefs.opacity <= 0.95) {
      this.opacity = prefs.opacity;
    }
    if (typeof prefs.rclFilter === 'number' && prefs.rclFilter >= 1 && prefs.rclFilter <= 8) {
      this.rclFilter = Math.round(prefs.rclFilter);
    }
    if (typeof prefs.hideExisting === 'boolean') {
      this.hideExisting = prefs.hideExisting;
    }
  }

  get activeStrategy(): PlannerStrategy | null {
    return this.strategies.find((s) => s.id === this.activeId) ?? this.strategies[0] ?? null;
  }

  private persistStrategies() {
    try {
      localStorage.setItem(STRATEGIES_KEY, JSON.stringify($state.snapshot(this.strategies)));
    } catch {
      /* ignore */
    }
  }

  private persistUi() {
    try {
      localStorage.setItem(
        UI_KEY,
        JSON.stringify({
          activeId: this.activeId,
          opacity: this.opacity,
          rclFilter: this.rclFilter,
          hideExisting: this.hideExisting,
        }),
      );
    } catch {
      /* ignore */
    }
  }

  selectStrategy(id: string) {
    if (!this.strategies.some((s) => s.id === id)) return;
    this.activeId = id;
    this.persistUi();
    this.revision++;
  }

  setPreviewEnabled(on: boolean) {
    this.previewEnabled = on;
    if (on) this.revision++;
  }

  togglePreview() {
    this.setPreviewEnabled(!this.previewEnabled);
  }

  setOpacity(v: number) {
    this.opacity = Math.max(0.2, Math.min(0.95, Number(v) || 0.62));
    this.persistUi();
  }

  setRclFilter(rcl: number) {
    this.rclFilter = Math.max(1, Math.min(8, Math.round(rcl)));
    this.persistUi();
  }

  setHideExisting(on: boolean) {
    this.hideExisting = Boolean(on);
    this.persistUi();
  }

  toggleHideExisting() {
    this.setHideExisting(!this.hideExisting);
  }

  createStrategy(name?: string, code?: string): PlannerStrategy {
    const idx = this.strategies.length + 1;
    const item: PlannerStrategy = {
      id: `strat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      name: (name || `自定义策略 ${idx}`).trim(),
      code: code ?? MINIMAL_TEMPLATE_CODE,
      updatedAt: Date.now(),
    };
    this.strategies = [...this.strategies, item];
    this.activeId = item.id;
    this.persistStrategies();
    this.persistUi();
    this.revision++;
    return item;
  }

  duplicateStrategy(id: string): PlannerStrategy | null {
    const src = this.strategies.find((s) => s.id === id);
    if (!src) return null;
    return this.createStrategy(`${src.name} (副本)`, src.code);
  }

  updateStrategy(id: string, patch: Partial<Pick<PlannerStrategy, 'name' | 'description' | 'code'>>) {
    const idx = this.strategies.findIndex((s) => s.id === id);
    if (idx < 0) return;
    const next = [...this.strategies];
    next[idx] = { ...next[idx], ...patch, updatedAt: Date.now() };
    this.strategies = next;
    this.persistStrategies();
    if (id === this.activeId) this.revision++;
  }

  deleteStrategy(id: string) {
    if (this.strategies.length <= 1) return;
    const next = this.strategies.filter((s) => s.id !== id);
    this.strategies = next;
    if (this.activeId === id) {
      this.activeId = next[0]?.id || '';
      this.persistUi();
    }
    this.persistStrategies();
    this.revision++;
  }

  triggerRun() {
    this.revision++;
  }
}

export const planner = new PlannerState();
