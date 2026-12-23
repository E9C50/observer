/**
 * A room rendered in full detail with the official renderer engine.
 * Lifecycle: terrain -> engine World -> `room:` subscription -> frame-budgeted applyState & visuals.
 *
 * Cooperative frame-budget scheduling (driven by WorldView.frame):
 *  - Initial object spawning is time-sliced via `world.processSpawnQueue(budgetMs)`
 *  - Room state updates and RoomVisual canvas rasterization are spread across frames
 *    so loading new rooms or receiving 9 simultaneous room ticks never exceeds 16.6ms.
 */
import { Container } from 'pixi.js';
import type { MultiRoomRenderer } from '../engine';
import { RoomState } from '../game/RoomState';
import { terrainRepo, terrainToObjects } from '../game/terrain';
import { roomOrigin } from '../game/rooms';
import { session } from '../state/session.svelte';
import { RoomVisualLayer, type VisualViewport } from './RoomVisuals';

export type DetailStatus = 'loading' | 'live' | 'throttled' | 'error' | 'empty';

/** Permanent natural room features kept visible while "Hide existing structures & units" is active in Layout Preview. */
const PLANNER_NATURAL_OBJECT_TYPES = new Set([
  'source',
  'mineral',
  'deposit',
  'controller',
  'portal',
  'terminalNode',
  'keeperLair',
]);

export class DetailRoom {
  state: RoomState;
  world: any = null;
  status: DetailStatus = 'loading';
  error = '';
  visuals = new RoomVisualLayer();
  private unsub: (() => void) | null = null;
  private offErr: (() => void) | null = null;
  private offReconnect: (() => void) | null = null;
  private awaitingFullSnapshot = false;
  private destroyed = false;
  private lastApply = 0;
  private lastUpdateAt = 0;
  /** Smoothed real interval (seconds) between applied room packets for smooth animation on fast or throttled servers. */
  private measuredInterval = 0;
  lastEventAt = 0;
  terrain: string | null = null;
  private fadeStart = 0;
  private decorations: any[] = [];
  private seenUsers = new Set<string>();
  private historyOverride = false;
  /** When true (during Room Auto-Layout Preview), hides all existing structures and units, keeping only terrain & natural features. */
  private hideExistingObjects = false;
  /** true once initial spawn queue finishes and room has been revealed for fade-in */
  hasRevealed = false;
  /** timestamp when start() began, used for progressive center-out expansion fallback */
  startedAt = 0;
  /** center-room priority flag: bypasses terrain batching & update throttling */
  priority = false;
  private dirtyState = false;
  private dirtyImmediate = false;
  private pendingVisual: string | null = null;
  private hasPendingVisual = false;
  onChange: ((room: DetailRoom) => void) | null = null;

  originX = 0;
  originY = 0;

  constructor(
    public name: string,
    private renderer: MultiRoomRenderer,
    private visualsParent: Container,
    private getOptions: () => Record<string, any>,
    priority = false,
  ) {
    this.priority = priority;
    this.state = new RoomState(name);
    const [ox, oy] = roomOrigin(name);
    this.originX = ox;
    this.originY = oy;
    this.visuals.root.position.set(ox, oy);
    this.visuals.root.visible = session.settings.showRoomVisuals;
    visualsParent.addChild(this.visuals.root);
  }

  async start() {
    this.startedAt = performance.now();
    try {
      const terrain = this.priority
        ? await terrainRepo.loadPriority(this.name)
        : await terrainRepo.load(this.name);
      if (this.destroyed) return;
      this.terrain = terrain;
      if (!terrain) {
        this.status = 'empty';
        this.onChange?.(this);
        return;
      }
      const [ox, oy] = roomOrigin(this.name);
      const world = await this.renderer.createRoom(this.name, ox, oy, this.getOptions());
      if (this.destroyed) {
        this.renderer.removeRoom(this.name);
        return;
      }
      this.world = world;
      // keep hidden until first room packet arrives and initial objects finish time-sliced spawning
      world.stage.alpha = 0;
      world.stage.visible = false;
      world.applyState({ objects: terrainToObjects(terrain, this.name), setTerrain: true }, 0, false);

      // best-effort room decorations (official servers only; private servers lack this route)
      void this.loadDecorations();

      const socket = session.socket;
      if (socket) {
        const channel = session.roomChannel(this.name);
        this.offReconnect = socket.onReconnect(() => {
          // On WebSocket reconnect, the server treats resubscription as a brand-new subscription
          // and sends a full snapshot without `null` tombstones for objects that died offline.
          this.awaitingFullSnapshot = true;
          this.error = '';
        });
        this.unsub = socket.subscribe(channel, (data) => this.onEvent(data));
        this.offErr = socket.listen(new RegExp(`^err@${escapeRe(channel)}$`), (data) => {
          if (String(data).includes('limit')) this.status = 'throttled';
          else {
            this.status = 'error';
            this.error = String(data);
          }
          this.onChange?.(this);
        });
      }
    } catch (e: any) {
      console.error('[detail] start failed', this.name, e);
      this.status = 'error';
      this.error = String(e?.message || e);
      this.onChange?.(this);
    }
  }

  /** Fetches active decorations for this room (official servers) and re-applies terrain, walls, creeps, and objects. */
  async loadDecorations() {
    if (!session.isOfficial || !session.api || this.destroyed) return;
    try {
      const res = await session.api.roomDecorations(this.name, session.shard ?? undefined);
      if (this.destroyed || !this.world) return;
      const next = Array.isArray(res?.decorations)
        ? res.decorations.map((item: any) =>
            Object.assign({ user: item.user }, item.active || {}, { decoration: item.decoration }),
          )
        : [];
      const hadAny = this.decorations.length > 0;
      this.decorations = next;
      if (next.length > 0 || hadAny) {
        this.renderer.setRoomDecorations(this.name, next);
        // Re-run applyState immediately so already-spawned creeps, roads, and structures pick up/drop skins
        this.scheduleApply(true);
      }
    } catch {
      /* ignore on servers without room-decorations */
    }
  }

  get needsSpawn(): boolean {
    return !!this.world && !this.world.isSpawnComplete;
  }

  /** True while still loading terrain/first packet or finishing initial object spawning (bounded by timeout). */
  isLoadingInFlight(now: number, maxWaitMs = 900): boolean {
    if (this.destroyed) return false;
    if (this.hasRevealed) return false;
    if (this.status === 'empty' || this.status === 'throttled' || this.status === 'error') return false;
    if (this.startedAt > 0 && now - this.startedAt > maxWaitMs) return false;
    return true;
  }

  needsVisualUpdate(vp: VisualViewport, zoomSettled: boolean): boolean {
    if (!session.settings.showRoomVisuals || !this.visuals.root.visible) return false;
    if (this.hasPendingVisual) return true;
    return this.visuals.needsResample(vp, this.originX, this.originY, zoomSettled);
  }

  /**
   * Priority-aware update cadence:
   *  - Center room (rank 0): 0ms throttle — always updates immediately on the very next frame.
   *  - Inner ring (rank 1..8): low throttle (35ms) so sub-1s fast servers stay fluid across all nearby rooms.
   *  - Outer ring (rank 9..24): adaptive throttle (70..100ms) to keep 60 FPS with 16–25 rooms.
   */
  needsApply(now: number, priorityRank = 1): boolean {
    if (!this.dirtyState || !this.world || this.destroyed || this.historyOverride) return false;
    if (!this.world.isSpawnComplete) return false;
    if (!this.hasRevealed || this.dirtyImmediate || priorityRank === 0) return true;
    const maxRooms = session.settings.maxDetailRooms;
    const minGap = priorityRank <= 8 ? 35 : maxRooms > 16 ? 100 : 70;
    return now - this.lastApply >= minGap;
  }

  /** Step time-sliced initial object creation within `budgetMs`. */
  stepSpawn(now: number, budgetMs: number): boolean {
    if (!this.world || this.world.isSpawnComplete) return false;
    const done = this.world.processSpawnQueue(budgetMs);
    if (done) this.tryReveal(now);
    return true;
  }

  /** Apply pending room state diff within `budgetMs` (for initial spawn slice). */
  stepApply(now: number, budgetMs: number, priorityRank = 1): boolean {
    if (!this.needsApply(now, priorityRank)) return false;
    const immediate = this.dirtyImmediate || !this.hasRevealed;
    this.dirtyState = false;
    this.dirtyImmediate = false;
    this.apply(immediate, budgetMs);
    this.tryReveal(now);
    return true;
  }

  /** Rasterize pending RoomVisual payload or re-rasterize at sharp viewport resolution. */
  stepVisual(vp: VisualViewport): boolean {
    if (this.hasPendingVisual) {
      const raw = this.pendingVisual ?? '';
      this.hasPendingVisual = false;
      this.pendingVisual = null;
      this.visuals.updateRaw(raw);
      this.visuals.render(vp, this.originX, this.originY);
      return true;
    }
    if (this.visuals.hasVisuals) {
      this.visuals.render(vp, this.originX, this.originY);
      return true;
    }
    return false;
  }

  private tryReveal(now: number) {
    if (this.hasRevealed || !this.world || !this.state.initialized || !this.world.isSpawnComplete) return;
    this.hasRevealed = true;
    this.world.stage.visible = true;
    this.fadeStart = now;
  }

  /** per-frame lightweight fade animation */
  frame(now: number) {
    if (this.world && this.fadeStart) {
      const k = Math.min(1, (now - this.fadeStart) / 300);
      this.world.stage.alpha = k * k * (3 - 2 * k);
      if (k >= 1) this.fadeStart = 0;
    }
  }

  get fullyVisible() {
    return (
      !!this.world &&
      this.state.initialized &&
      this.hasRevealed &&
      this.world.isSpawnComplete &&
      this.world.stage.visible &&
      !this.fadeStart
    );
  }

  /** feed a historical snapshot (from RoomHistory) into this room's renderer */
  applyHistoryState(histState: RoomState, tickDuration = 0.25) {
    this.historyOverride = true;
    if (!this.world) return;
    this.hasRevealed = true;
    if (!this.world.stage.visible) {
      this.world.stage.visible = true;
      this.world.stage.alpha = 1;
      this.fadeStart = 0;
    }
    try {
      this.world.applyState(
        {
          objects: this.filterObjectsForRender(histState.rendererObjects()),
          users: histState.users,
          gameTime: histState.gameTime,
        },
        tickDuration,
      );
    } catch (e) {
      console.error('[detail] applyHistoryState failed', e);
    }
  }

  exitHistory() {
    if (!this.historyOverride) return;
    this.historyOverride = false;
    this.scheduleApply(true);
  }

  private onEvent(data: any) {
    if (this.destroyed) return;
    if (this.awaitingFullSnapshot && data?.objects) {
      this.awaitingFullSnapshot = false;
      this.state.resetObjectsForSnapshot();
      this.dirtyImmediate = true;
    }
    this.state.apply(data);
    if (session.isOfficial && data?.users && typeof data.users === 'object') {
      let hasNewUser = false;
      for (const uid in data.users) {
        if (uid && !this.seenUsers.has(uid)) {
          this.seenUsers.add(uid);
          hasNewUser = true;
        }
      }
      // If a new player enters this room after initial load, re-fetch room-decorations so their creep skins appear
      if (hasNewUser && this.hasRevealed) {
        void this.loadDecorations();
      }
    }
    if (data?.gameTime) session.setGameTime(data.gameTime, true);
    this.status = 'live';
    this.lastEventAt = performance.now();
    if (data?.visual !== undefined) {
      this.pendingVisual = this.state.visual;
      this.hasPendingVisual = true;
    }
    if (!this.historyOverride) this.dirtyState = true;
    this.onChange?.(this);
  }

  /** mark room state dirty for the cooperative frame scheduler */
  scheduleApply(immediate = false) {
    if (!this.world || this.destroyed) return;
    this.dirtyState = true;
    if (immediate) this.dirtyImmediate = true;
  }

  private apply(immediate: boolean, spawnBudgetMs = 3.5) {
    if (!this.world || this.destroyed || this.historyOverride) return;
    const now = performance.now();
    this.lastApply = now;
    // Measure the actual packet interval for this room so animation duration matches:
    //  - fast sub-1s servers pushing every tick (down to 0.08s, no 0.25s/0.5s lag clamp)
    //  - servers whose `socketUpdateThrottle` batches multiple ticks (e.g. 5 ticks / 1.0s),
    //    gliding smoothly across the full interval instead of snapping in 0.25s and freezing.
    const sinceLast = this.lastUpdateAt ? (now - this.lastUpdateAt) / 1000 : 0;
    this.lastUpdateAt = now;
    if (sinceLast > 0.02 && sinceLast < 5) {
      this.measuredInterval = this.measuredInterval
        ? this.measuredInterval * 0.7 + sinceLast * 0.3
        : sinceLast;
    }
    const base = this.measuredInterval || session.wsUpdateInterval || session.tickRate || 1;
    const tickDuration = Math.min(Math.max(base, 0.08), 3);
    const effectiveTick = immediate ? Math.min(Math.max(session.wsUpdateInterval || base, 0.08), 1) : tickDuration;
    const objects = this.filterObjectsForRender(this.state.rendererObjects());
    try {
      this.world.applyState(
        {
          objects,
          users: this.state.users,
          gameTime: this.state.gameTime,
        },
        effectiveTick,
        true,
        spawnBudgetMs,
      );
    } catch (e) {
      console.error('[detail] applyState failed', this.name, e);
    }
  }

  private filterObjectsForRender(objects: any[]): any[] {
    if (!this.hideExistingObjects) return objects;
    return objects.filter((o) => o && PLANNER_NATURAL_OBJECT_TYPES.has(o.type));
  }

  setHideExistingObjects(hide: boolean) {
    if (this.hideExistingObjects === hide) return;
    this.hideExistingObjects = hide;
    if (this.world && !this.destroyed && !this.historyOverride) {
      this.scheduleApply(true);
    }
  }

  /** Refreshes player badge textures on already-spawned room objects (spawns, creeps, controllers). */
  refreshBadges(badgeUrl: string) {
    if (!this.world || this.destroyed) return;
    this.world.options.BADGE_URL = badgeUrl;
    if (!this.historyOverride && this.state.initialized) {
      try {
        this.world.applyState({ objects: [], users: {}, gameTime: this.state.gameTime }, 0, true);
      } catch {
        /* ignore */
      }
      this.scheduleApply(true);
    }
  }

  setVisualsVisible(v: boolean) {
    this.visuals.root.visible = v;
  }

  destroy() {
    this.destroyed = true;
    this.unsub?.();
    this.offErr?.();
    this.offReconnect?.();
    this.visuals.destroy();
    if (this.world) this.renderer.removeRoom(this.name);
    this.world = null;
  }
}

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
}
