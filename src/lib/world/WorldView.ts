/**
 * WorldView — the unified world map + multi-room live view.
 *
 * There is no separate "room view": the camera moves freely over the world map,
 * and up to `settings.maxDetailRooms` (≤25) rooms nearest to the viewport center
 * are rendered with the official renderer in full detail. All other visible
 * rooms are drawn in simplified form (terrain + roomMap2 + ownership overlay).
 */
import { invoke } from '@tauri-apps/api/core';
import { Container, Graphics } from 'pixi.js';
import { MultiRoomRenderer } from '../engine';
import metadata from '../metadata';
import { resourceMap } from './resources';
import { Camera } from './Camera';
import { MapLayer, type VisibleRange } from './MapLayer';
import { MapVisualLayer } from './MapVisuals';
import { LayoutPreviewLayer } from './LayoutPreviewLayer';
import { DetailRoom } from './DetailRoom';
import type { VisualViewport } from './RoomVisuals';
import type { PlannedBuilding } from '../planner/types';
import { ROOM_SIZE, CELL_SIZE, roomOrigin, roomToXY, xyToRoom, worldToRoomPos, terrainAt } from '../game/rooms';
import { terrainRepo } from '../game/terrain';
import { session } from '../state/session.svelte';
import { ui } from '../state/ui.svelte';
import { isTauri, proxify } from '../api/http';

export interface HoverInfo {
  room: string;
  x: number;
  y: number;
  terrain: string;
  detailed: boolean;
  screenX: number;
  screenY: number;
}

export interface CellClick {
  room: string;
  x: number;
  y: number;
  button: number;
  shift: boolean;
  ctrl: boolean;
  screenX: number;
  screenY: number;
}

export interface CursorGhost {
  kind: 'construct' | 'flag' | 'spawn' | null;
  color?: number;
  label?: string;
}

const FRAME_BUDGET_MS = 3.5;

export class WorldView {
  renderer: MultiRoomRenderer;
  camera = new Camera();
  map = new MapLayer();
  mapVisuals = new MapVisualLayer();
  layoutPreview = new LayoutPreviewLayer();
  details = new Map<string, DetailRoom>();
  private detailArr: DetailRoom[] = [];
  private el: HTMLElement | null = null;
  private grid = new Graphics();
  private overlay = new Graphics();
  private visualsRoot = new Container();
  private lastCameraVersion = -1;
  private lastDetailCheck = 0;
  private lastCenterRoom = '';
  private lastDetailedMode = false;
  private lastOuterCreateAt = 0;
  private lastMapKey = '';
  private lastGridKey = '';
  private lastCameraEmitAt = 0;
  private lastCameraEmitRoom = '';
  private lastCameraEmitPx = 0;
  private overlayDirty = true;
  private cachedRect: DOMRect | null = null;
  private creationQueue: string[] = [];
  private pendingRemoval = new Map<string, number>();
  private applyCursor = 0;
  private visualCursor = 0;
  private lastCamChangeAt = 0;
  private visualViewport: VisualViewport = { minX: 0, maxX: 0, minY: 0, maxY: 0, pxPerTile: 20 };
  private perfEnabled = false;
  private perfPhase = { cam: 0, spn: 0, crt: 0, app: 0, vis: 0, del: 0, ovl: 0, visRoom: '', delRoom: '', appRoom: '' };
  private perfSummaryAt = 0;
  private perfFrameCount = 0;
  private perfSpikeCount = 0;
  private perfMaxGap = 0;
  private perfSumRender = 0;
  private perfSumAct = 0;
  private perfSumLis = 0;
  private hover: HoverInfo | null = null;
  private resizeObs: ResizeObserver | null = null;
  private panelResizing = false;
  private destroyed = false;
  private pointers = new Map<number, { x: number; y: number }>();
  private drag: { x: number; y: number; sx: number; sy: number; moved: boolean; t: number; button: number } | null = null;
  private pinchDist = 0;
  private pinchMid: { x: number; y: number } | null = null;
  private velSamples: { dx: number; dy: number; t: number }[] = [];
  selectedId: string | null = null;
  selectedRoom: string | null = null;
  private layoutHiddenRoom: string | null = null;
  ghost: CursorGhost = { kind: null };
  private disposers: (() => void)[] = [];

  onHover: ((h: HoverInfo | null) => void) | null = null;
  onCellClick: ((c: CellClick) => void) | null = null;
  onCamera: ((info: { room: string; roomPx: number; zoom: number }) => void) | null = null;
  onDetailsChanged: (() => void) | null = null;
  onRoomUpdate: ((room: DetailRoom) => void) | null = null;

  constructor() {
    const s = session.settings;
    const res = s.terrainResolution || 1024;
    const worldConfigs = {
      CELL_SIZE: 100,
      ATTACK_PENETRATION: 10,
      VIEW_BOX: 5000,
      ROOM_SIZE: 50,
      RENDER_SIZE: { width: res, height: res },
      userOwnerColor: true,
      userFlagColor: true,
      metadata,
      BADGE_URL: this.currentBadgeUrl(),
      lighting: s.lighting,
      gameData: this.gameData(),
    };
    this.renderer = new MultiRoomRenderer({ worldConfigs, resourceMap });
  }

  private currentBadgeUrl(): string {
    const v = session.badgeVersion;
    const bust = v > 0 ? `&_v=${v}` : '';
    return proxify(`${session.server!.url}api/user/badge-svg?username=%1${bust}`);
  }

  gameData() {
    const s = session.settings;
    return {
      player: session.userId,
      showFlags: true,
      showFlagsNames: s.showFlagsNames,
      showCreepSpeech: s.showCreepSpeech,
      showMyNames: { spawns: true, creeps: s.showMyNames },
      showEnemyNames: { spawns: true, creeps: s.showEnemyNames },
      swampTexture: s.swampTexture,
    };
  }

  async init(el: HTMLElement) {
    this.el = el;
    const dpr = window.devicePixelRatio || 1;
    const userScale = session.settings.resolutionScale || 1;
    const isPhone =
      typeof window !== 'undefined' &&
      (window.innerWidth <= 768 || Math.min(window.innerWidth, window.innerHeight) <= 540);
    // Cap default backing resolution at 1x CSS pixel on desktop (matching official hd:'upscaling')
    // and full native Retina DPR (up to 3x) on compact phone screens so zoomed-out rooms & flag text stay razor sharp.
    const effectiveDpr =
      userScale === 1
        ? isPhone
          ? Math.min(dpr, 3)
          : Math.min(dpr, 1)
        : Math.min(dpr * userScale, isPhone ? 3 : 4);
    await this.renderer.init(el, {
      backgroundColor: 0x0b0b0c,
      maxFPS: session.settings.maxFPS || 0,
      resolution: Math.max(0.5, effectiveDpr),
    });
    if (this.destroyed) {
      this.renderer.release();
      return;
    }
    this.renderer.mapRoot.addChild(this.map.root);
    this.renderer.overlayRoot.addChild(
      this.grid,
      this.map.labelRoot,
      this.mapVisuals.root,
      this.visualsRoot,
      this.layoutPreview.root,
      this.overlay,
    );
    this.mapVisuals.setVisible(session.settings.showMapVisuals);
    this.mapVisuals.subscribe();
    this.camera.resize(el.clientWidth, el.clientHeight);
    this.cachedRect = el.getBoundingClientRect();
    this.resizeObs = new ResizeObserver(() => {
      if (!this.el || this.destroyed) return;
      const w = this.el.clientWidth;
      const h = this.el.clientHeight;
      if (w <= 0 || h <= 0) return;
      this.renderer.resize(w, h);
      this.camera.resize(w, h);
      // Sync stage transform & render immediately so resizing the console/aside never flashes black
      const stage = this.renderer.camera;
      stage.scale.set(this.camera.zoom);
      stage.position.set(w / 2 - this.camera.x * this.camera.zoom, h / 2 - this.camera.y * this.camera.zoom);
      if (!this.panelResizing) {
        this.cachedRect = this.el.getBoundingClientRect();
        this.lastMapKey = '';
        this.lastGridKey = '';
        this.updateVisible(performance.now(), false);
        if (this.overlayDirty || this.selectedId) {
          this.drawOverlay();
          this.overlayDirty = false;
        }
      }
      this.renderer.app.render();
    });
    this.resizeObs.observe(el);
    this.disposers.push(this.renderer.onFrame((dt) => this.frame(dt)));
    this.bindInput(el);
    this.map.onStatsUpdated = () => {
      this.lastGridKey = '';
      this.lastCameraVersion = -1;
      this.onDetailsChanged?.();
    };

    if (isTauri) {
      invoke<boolean>('perf_enabled')
        .then((on) => {
          if (!on || this.destroyed) return;
          this.perfEnabled = true;
          this.perfSummaryAt = performance.now();
          const gl = (this.renderer.app.renderer as any).gl as WebGLRenderingContext | undefined;
          const dbg = gl?.getExtension('WEBGL_debug_renderer_info');
          const gpu = dbg && gl ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : 'unknown';
          invoke('perf_log', { line: `INIT gpu="${gpu}" screen=${this.renderer.app.renderer.screen.width}x${this.renderer.app.renderer.screen.height} res=${this.renderer.app.renderer.resolution}` }).catch(() => {});
          (this.renderer as any)._perfHook = (m: { gapMs: number; actMs: number; listenersMs: number; renderMs: number }) => {
            this.perfFrameCount++;
            this.perfSumAct += m.actMs;
            this.perfSumLis += m.listenersMs;
            this.perfSumRender += m.renderMs;
            if (m.gapMs > this.perfMaxGap) this.perfMaxGap = m.gapMs;
            const sock = session.socket;
            const wsTotal = sock ? sock.perfTotalMsgMs : 0;
            const wsMax = sock ? sock.perfMaxMsgMs : 0;
            const wsCnt = sock ? sock.perfMsgCount : 0;
            const wsCh = sock ? sock.perfMaxMsgChannel : '';
            if (sock) {
              sock.perfTotalMsgMs = 0;
              sock.perfMaxMsgMs = 0;
              sock.perfMsgCount = 0;
              sock.perfMaxMsgChannel = '';
            }
            if (m.gapMs > 19.5) {
              this.perfSpikeCount++;
              const p = this.perfPhase;
              invoke('perf_log', {
                line: `SPIKE gap=${m.gapMs.toFixed(1)}ms | act=${m.actMs.toFixed(1)} lis=${m.listenersMs.toFixed(1)} (cam=${p.cam.toFixed(1)} spn=${p.spn.toFixed(1)} crt=${p.crt.toFixed(1)} app=${p.app.toFixed(1)}[${p.appRoom}] vis=${p.vis.toFixed(1)}[${p.visRoom}] del=${p.del.toFixed(1)}[${p.delRoom}] ovl=${p.ovl.toFixed(1)}) ren=${m.renderMs.toFixed(1)} | ws=${wsTotal.toFixed(1)}(n=${wsCnt},max=${wsMax.toFixed(1)}[${wsCh}]) rooms=${this.details.size} actions=${this.renderer.actionManager?.count || 0}`,
              }).catch(() => {});
            }
            const now = performance.now();
            if (now - this.perfSummaryAt >= 2000 && this.perfFrameCount > 0) {
              const sec = (now - this.perfSummaryAt) / 1000;
              const n = this.perfFrameCount;
              invoke('perf_log', {
                line: `SUMMARY fps=${(n / sec).toFixed(1)} maxGap=${this.perfMaxGap.toFixed(1)}ms spikes(>19.5ms)=${this.perfSpikeCount}/${n} avg(act=${(this.perfSumAct / n).toFixed(2)} lis=${(this.perfSumLis / n).toFixed(2)} ren=${(this.perfSumRender / n).toFixed(2)}) rooms=${this.details.size} obj=${this.renderer.metrics.objects} actCnt=${this.renderer.actionManager?.count || 0}`,
              }).catch(() => {});
              this.perfSummaryAt = now;
              this.perfFrameCount = 0;
              this.perfSpikeCount = 0;
              this.perfMaxGap = 0;
              this.perfSumAct = 0;
              this.perfSumLis = 0;
              this.perfSumRender = 0;
            }
          };
        })
        .catch(() => {});
    }
  }

  // ------------------------------------------------------------- camera API
  /** center on a room (optionally a tile), zoom so that the room is ~roomPx wide */
  goToRoom(room: string, opts: { x?: number; y?: number; roomPx?: number; animate?: boolean } = {}) {
    const [ox, oy] = roomOrigin(room);
    const x = opts.x !== undefined ? ox + (opts.x + 0.5) * CELL_SIZE : ox + ROOM_SIZE / 2;
    const y = opts.y !== undefined ? oy + (opts.y + 0.5) * CELL_SIZE : oy + ROOM_SIZE / 2;
    const zoom = opts.roomPx ? opts.roomPx / ROOM_SIZE : undefined;
    this.camera.flyTo(x, y, zoom, opts.animate !== false);
  }

  /**
   * Frame a `side × side` room grid (e.g. 1×1, 2×2, 3×3) cleanly inside the viewport.
   * On mobile, always preserves the 9-room (3×3) live detail ring regardless of
   * whether the camera is framed to 1R, 4R, or 9R.
   */
  focusRoomGrid(side: number, animate = true) {
    const s = Math.max(1, Math.min(5, Math.round(side)));
    const count = s * s;
    const minCap = ui.isMobile ? 9 : count;
    if (session.settings.maxDetailRooms < minCap) {
      session.settings.maxDetailRooms = minCap;
      session.saveSettings();
    }
    const w = Math.max(1, this.camera.width);
    const h = Math.max(1, this.camera.height);
    const minDim = Math.min(w, h);
    const fitRoomPx = minDim / (s + 0.06);
    const minPxFor5x5 = Math.sqrt((w * h) / 24.5);
    const roomPx = Math.max(fitRoomPx, minPxFor5x5);
    const [ox, oy] = roomOrigin(this.centerRoom);
    let tx = ox + ROOM_SIZE / 2;
    let ty = oy + ROOM_SIZE / 2;
    // For even grids (2×2, 4×4), center on the nearest room corner so all rooms fit completely
    if (s % 2 === 0) {
      tx = this.camera.x >= ox + ROOM_SIZE / 2 ? ox + ROOM_SIZE : ox;
      ty = this.camera.y >= oy + ROOM_SIZE / 2 ? oy + ROOM_SIZE : oy;
    }
    this.camera.flyTo(tx, ty, roomPx / ROOM_SIZE, animate);
    this.lastDetailCheck = 0;
    this.lastCameraVersion = -1;
  }

  /**
   * Smoothly nudges the camera on mobile so a tapped tile stays clearly visible
   * above the portrait Inspector bottom sheet or left of the landscape side drawer.
   */
  focusTileForMobileSheet(room: string, x: number, y: number, isLandscape: boolean) {
    if (x < 0 || y < 0) return;
    const [ox, oy] = roomOrigin(room);
    const wx = ox + (x + 0.5) * CELL_SIZE;
    const wy = oy + (y + 0.5) * CELL_SIZE;
    const [sx, sy] = this.camera.worldToScreen(wx, wy);
    const w = this.camera.width;
    const h = this.camera.height;
    if (isLandscape) {
      const safeRight = Math.max(140, w - 336);
      if (sx > safeRight - 36 || sx < 48 || sy < 56 || sy > h - 48) {
        // Place the tile near center of the unobstructed left area
        const desiredSx = safeRight * 0.5;
        const targetCamX = wx - (desiredSx - w / 2) / this.camera.zoom;
        const targetCamY = wy;
        this.camera.flyTo(targetCamX, targetCamY, undefined, true);
      }
    } else {
      const safeBottom = Math.max(180, h * 0.52);
      if (sy > safeBottom - 28 || sy < 68 || sx < 36 || sx > w - 36) {
        // Place the tile centered in the unobstructed top area above the bottom sheet
        const desiredSy = 54 + (safeBottom - 54) * 0.52;
        const targetCamX = wx;
        const targetCamY = wy - (desiredSy - h / 2) / this.camera.zoom;
        this.camera.flyTo(targetCamX, targetCamY, undefined, true);
      }
    }
  }

  zoomBy(factor: number) {
    this.camera.zoomAt(factor, this.camera.width / 2, this.camera.height / 2);
  }

  get roomPx() {
    return this.camera.zoom * ROOM_SIZE;
  }

  get centerRoom(): string {
    return worldToRoomPos(this.camera.x, this.camera.y).room;
  }

  // ------------------------------------------------------------- frame loop
  private frame(dt: number) {
    this.camera.update(dt);
    const cam = this.camera;
    const stage = this.renderer.camera;
    stage.scale.set(cam.zoom);
    stage.position.set(cam.width / 2 - cam.x * cam.zoom, cam.height / 2 - cam.y * cam.zoom);

    const now = performance.now();
    const p = this.perfPhase;
    p.cam = p.spn = p.crt = p.app = p.vis = p.del = p.ovl = 0;
    p.visRoom = p.delRoom = p.appRoom = '';

    const tCam0 = now;
    if (!this.panelResizing) {
      if (cam.version !== this.lastCameraVersion) {
        this.lastCameraVersion = cam.version;
        this.lastCamChangeAt = now;
        this.updateVisible(now, false);
        const room = this.centerRoom;
        const rpx = Math.round(this.roomPx);
        if (room !== this.lastCameraEmitRoom || (rpx !== this.lastCameraEmitPx && now - this.lastCameraEmitAt > 80)) {
          this.lastCameraEmitRoom = room;
          this.lastCameraEmitPx = rpx;
          this.lastCameraEmitAt = now;
          this.onCamera?.({ room, roomPx: this.roomPx, zoom: cam.zoom });
        }
        if (this.hover || this.selectedId) this.overlayDirty = true;
      } else if (now - this.lastDetailCheck > 500) {
        this.updateVisible(now, true);
      }
    }
    p.cam = performance.now() - tCam0;

    // Cooperative per-frame work scheduler (hard-capped to FRAME_BUDGET_MS):
    // keeps frame time well below 16.6ms even while dragging rapidly and loading 9 rooms.
    const workStart = performance.now();
    let detailSetChanged = false;
    const detailArr = this.detailArr;
    const count = detailArr.length;

    // 1. Cheap fade-in animations (skip rooms queued for teardown so zoomed-out map stays clean)
    for (let i = 0; i < count; i++) {
      const d = detailArr[i];
      if (this.pendingRemoval.has(d.name)) continue;
      const wasVisible = d.fullyVisible;
      d.frame(now);
      if (!wasVisible && d.fullyVisible) detailSetChanged = true;
    }

    // 2. Time-sliced initial object spawning for newly arrived rooms (detailArr is sorted center-out!)
    const tSpn0 = performance.now();
    for (let i = 0; i < count; i++) {
      const rem = FRAME_BUDGET_MS - (performance.now() - workStart);
      if (rem <= 0.4) break;
      const d = detailArr[i];
      if (this.pendingRemoval.has(d.name)) continue;
      if (d.needsSpawn) {
        const wasVisible = d.fullyVisible;
        // Give the center room priority slice so it finishes spawning first
        d.stepSpawn(now, i === 0 ? Math.max(rem, 4.5) : rem);
        if (!wasVisible && d.fullyVisible) detailSetChanged = true;
      }
    }
    p.spn = performance.now() - tSpn0;

    // 3. Progressive center-out room creation:
    //    - Always create the viewport center room immediately with priority=true.
    //    - Wait until the center room is revealed (or 900ms timeout) before starting outer rings,
    //      then expand outward ring-by-ring with <= 2 rooms loading concurrently so the center room
    //      never competes for terrain, socket bandwidth, or spawn budget.
    const tCrt0 = performance.now();
    if (
      this.creationQueue.length &&
      (performance.now() - workStart < FRAME_BUDGET_MS || now - this.lastOuterCreateAt >= 180)
    ) {
      const nextName = this.creationQueue[0];
      const centerName = this.centerRoom;
      const isCenterNext = nextName === centerName;
      if (isCenterNext) {
        this.creationQueue.shift();
        if (!this.details.has(nextName)) this.createDetail(nextName, true);
      } else {
        const centerDetail = this.details.get(centerName);
        const centerStillLoading = !!centerDetail && centerDetail.isLoadingInFlight(now, 900);
        if (!centerStillLoading) {
          let loadingCount = 0;
          for (let i = 0; i < detailArr.length; i++) {
            if (detailArr[i].isLoadingInFlight(now, 1500)) loadingCount++;
          }
          // Expand smoothly outward: max 2 concurrent outer loads + gentle 40ms stagger
          if (loadingCount < 2 && now - this.lastOuterCreateAt >= 40) {
            this.creationQueue.shift();
            if (!this.details.has(nextName)) {
              this.lastOuterCreateAt = now;
              this.createDetail(nextName, false);
            }
          }
        }
      }
    }
    p.crt = performance.now() - tCrt0;

    // 4. Priority-first live room state updates:
    //    Always apply the center room (index 0) FIRST with 0ms throttle for instant real-time updates,
    //    then cooperatively round-robin inner and outer rings within remaining frame budget.
    const tApp0 = performance.now();
    if (count > 0) {
      const centerD = detailArr[0];
      if (!this.pendingRemoval.has(centerD.name) && centerD.needsApply(now, 0)) {
        const wasVisible = centerD.fullyVisible;
        p.appRoom = centerD.name;
        const rem = Math.max(2.0, FRAME_BUDGET_MS - (performance.now() - workStart));
        centerD.stepApply(now, rem, 0);
        if (!wasVisible && centerD.fullyVisible) detailSetChanged = true;
      }
      const restCount = count - 1;
      if (restCount > 0) {
        let checked = 0;
        while (checked < restCount) {
          const rem = FRAME_BUDGET_MS - (performance.now() - workStart);
          if (rem <= 0.4) break;
          const idx = 1 + (this.applyCursor % restCount);
          this.applyCursor = (this.applyCursor + 1) % restCount;
          checked++;
          const d = detailArr[idx];
          if (this.pendingRemoval.has(d.name)) continue;
          if (d.needsApply(now, idx)) {
            const wasVisible = d.fullyVisible;
            p.appRoom = d.name;
            d.stepApply(now, rem, idx);
            if (!wasVisible && d.fullyVisible) detailSetChanged = true;
          }
        }
      }
    }
    p.app = performance.now() - tApp0;

    // 5. Priority-first RoomVisual Canvas2D upload (center room first, then round-robin outer rooms)
    const tVis0 = performance.now();
    if (count > 0 && performance.now() - workStart < FRAME_BUDGET_MS) {
      const vp = this.visualViewport;
      const halfW = cam.width / (2 * cam.zoom);
      const halfH = cam.height / (2 * cam.zoom);
      vp.minX = cam.x - halfW;
      vp.maxX = cam.x + halfW;
      vp.minY = cam.y - halfH;
      vp.maxY = cam.y + halfH;
      const dpr = Math.min(3, this.renderer.app?.renderer?.resolution || window.devicePixelRatio || 1);
      vp.pxPerTile = cam.zoom * CELL_SIZE * dpr;
      const zoomSettled = now - this.lastCamChangeAt > 90;

      const centerD = detailArr[0];
      if (!this.pendingRemoval.has(centerD.name) && centerD.needsVisualUpdate(vp, zoomSettled)) {
        p.visRoom = centerD.name;
        centerD.stepVisual(vp);
      } else if (count > 1) {
        const restCount = count - 1;
        for (let i = 0; i < restCount; i++) {
          const idx = 1 + ((this.visualCursor + i) % restCount);
          const d = detailArr[idx];
          if (this.pendingRemoval.has(d.name)) continue;
          if (d.needsVisualUpdate(vp, zoomSettled)) {
            p.visRoom = d.name;
            d.stepVisual(vp);
            this.visualCursor = (idx) % restCount;
            break;
          }
        }
      }
    }
    p.vis = performance.now() - tVis0;

    // 5.5 Cooperative MapLayer terrain painting & roomMap2 sprite uploads (always reserve >= 1.5ms so map never starves)
    if (this.map.hasPendingWork()) {
      const mapRem = Math.max(1.5, FRAME_BUDGET_MS - (performance.now() - workStart));
      this.map.stepWork(mapRem);
    }

    // 6. At most 1 room teardown per frame after grace period
    const tDel0 = performance.now();
    for (const [name, t] of this.pendingRemoval) {
      if (now > t) {
        this.pendingRemoval.delete(name);
        p.delRoom = name;
        this.destroyDetail(name);
        detailSetChanged = true;
        break;
      }
    }
    p.del = performance.now() - tDel0;

    const tOvl0 = performance.now();
    if (detailSetChanged) this.syncMapDetailSet();
    if (this.overlayDirty || this.selectedId) {
      this.drawOverlay();
      this.overlayDirty = false;
    }
    p.ovl = performance.now() - tOvl0;
  }

  private visibleRange(): VisibleRange {
    const b = this.camera.bounds();
    return {
      rx0: Math.floor(b.x0 / ROOM_SIZE),
      ry0: Math.floor(b.y0 / ROOM_SIZE),
      rx1: Math.floor(b.x1 / ROOM_SIZE),
      ry1: Math.floor(b.y1 / ROOM_SIZE),
      roomPx: this.roomPx,
      centerWX: this.camera.x,
      centerWY: this.camera.y,
    };
  }

  private updateVisible(now: number, periodic: boolean) {
    const range = this.visibleRange();
    // Zoom quantized to ~5% buckets so panning within the same rooms avoids rebuilding map/grid every frame
    const zoomBucket = Math.round(Math.log(Math.max(1, range.roomPx)) * 20);
    const mapKey = `${range.rx0},${range.ry0},${range.rx1},${range.ry1},${zoomBucket},${this.map.detailRooms.size}`;
    if (periodic || mapKey !== this.lastMapKey) {
      this.lastMapKey = mapKey;
      this.map.update(range);
      // Frustum-cull off-screen detailed rooms so @pixi/layers skips them completely
      this.details.forEach((d, name) => {
        if (!d.world || !d.hasRevealed || this.pendingRemoval.has(name)) return;
        const vis = this.isRoomVisible(name, range);
        d.world.stage.visible = vis;
        d.setVisualsVisible(vis && session.settings.showRoomVisuals);
      });
    }
    const safeModeRooms = this.collectVisibleSafeModeRooms(range);
    const gridKey = `${range.rx0},${range.ry0},${range.rx1},${range.ry1},${Math.round(Math.log(Math.max(1, range.roomPx)) * 30)}|${safeModeRooms.join(',')}`;
    if (gridKey !== this.lastGridKey) {
      this.lastGridKey = gridKey;
      this.drawRoomGrid(range, safeModeRooms);
    }
    const centerNow = this.centerRoom;
    const centerChanged = centerNow !== this.lastCenterRoom;
    if (centerChanged) this.lastCenterRoom = centerNow;
    const detailedNow = range.roomPx >= this.effectiveMinRoomPx();
    const detailModeChanged = detailedNow !== this.lastDetailedMode;
    if (detailModeChanged) this.lastDetailedMode = detailedNow;
    // Immediately re-evaluate detail rooms when crossing the 5×5 zoom threshold or entering a new center room (0ms lag)
    if (detailModeChanged || centerChanged || now - this.lastDetailCheck > 160) {
      this.lastDetailCheck = now;
      this.updateDetailSet(range);
    }
  }

  /**
   * Minimum on-screen room size (px) required for live detailed room rendering.
   * Enforces the standard 5×5 (25-room) viewport ceiling: whenever the viewport
   * shows more than 25 rooms in area, detail rendering turns OFF completely and
   * all rooms fall back to simplified world-map rendering.
   */
  private effectiveMinRoomPx(): number {
    const s = session.settings;
    const max = ui.isMobile ? 9 : Math.max(0, Math.min(25, s.maxDetailRooms | 0));
    let base = s.detailMinRoomPx;
    if (max >= 25) base = Math.min(s.detailMinRoomPx, 105);
    else if (max >= 16) base = Math.min(s.detailMinRoomPx, 145);
    else if (max >= 4) {
      // On narrow mobile screens, allow 2×2 (4R) and 3×3 (9R) grid presets to render full detail
      const minDim = Math.min(this.camera.width, this.camera.height);
      const side = Math.ceil(Math.sqrt(max));
      const fitForMax = minDim / (side + 0.25);
      base = Math.min(base, Math.max(96, fitForMax));
    }
    const area = Math.max(1, this.camera.width * this.camera.height);
    // Visible room count = (width / roomPx) * (height / roomPx) = area / roomPx^2
    // Beyond 5×5 (25 rooms), disable detail rendering and render simplified map only.
    const minPxFor5x5 = Math.sqrt(area / 25.5);
    return Math.max(base, minPxFor5x5);
  }

  /** Returns true if a room is currently in Safe Mode (checking live controller state first, then map-stats). */
  private isRoomInSafeMode(name: string): boolean {
    const d = this.details.get(name);
    if (d && d.state.initialized) {
      const ctrl = d.state.controller();
      const gt = d.state.gameTime || session.gameTime || 0;
      if (ctrl) {
        return typeof ctrl.safeMode === 'number' && ctrl.safeMode > gt;
      }
      return false;
    }
    const st = this.map.getRoomStats(name);
    if (!st?.safeMode) return false;
    if (typeof st.safeMode === 'number') {
      const gt = session.gameTime || 0;
      return !gt || st.safeMode > gt;
    }
    return Boolean(st.safeMode);
  }

  private collectVisibleSafeModeRooms(range: VisibleRange): string[] {
    const out: string[] = [];
    // Cap scan when zoomed extremely far out to keep frame time negligible
    if ((range.rx1 - range.rx0 + 1) * (range.ry1 - range.ry0 + 1) > 900) return out;
    for (let x = range.rx0; x <= range.rx1; x++) {
      for (let y = range.ry0; y <= range.ry1; y++) {
        const name = xyToRoom(x, y);
        if (this.isRoomInSafeMode(name)) out.push(name);
      }
    }
    return out;
  }

  /** Crisp room-boundary divider lines + yellow Safe Mode room borders across both map & detailed views. */
  private drawRoomGrid(range: VisibleRange, safeModeRooms: string[] = []) {
    const g = this.grid;
    g.clear();
    const px = 1 / this.camera.zoom;
    const xMin = range.rx0 * ROOM_SIZE;
    const xMax = (range.rx1 + 1) * ROOM_SIZE;
    const yMin = range.ry0 * ROOM_SIZE;
    const yMax = (range.ry1 + 1) * ROOM_SIZE;
    const detailed = range.roomPx >= this.effectiveMinRoomPx();

    if (range.roomPx >= 16) {
      const strokeAll = (width: number, color: number, alpha: number) => {
        g.lineStyle(width, color, alpha);
        for (let x = range.rx0; x <= range.rx1 + 1; x++) {
          const wx = x * ROOM_SIZE;
          g.moveTo(wx, yMin);
          g.lineTo(wx, yMax);
        }
        for (let y = range.ry0; y <= range.ry1 + 1; y++) {
          const wy = y * ROOM_SIZE;
          g.moveTo(xMin, wy);
          g.lineTo(xMax, wy);
        }
      };

      if (detailed) {
        // Soft dark backing + crisp hairline so boundaries stay visible over both dark walls and light floors
        strokeAll(3 * px, 0x000000, 0.45);
        strokeAll(1 * px, 0xc8d2f0, 0.28);
      } else {
        strokeAll(1 * px, 0xffffff, range.roomPx < 60 ? 0.09 : 0.16);
      }
      // Subtle accent along the world W/E and N/S origin axes (x=0, y=0)
      if (range.rx0 <= 0 && range.rx1 + 1 >= 0) {
        g.lineStyle(1.5 * px, 0x5973ff, 0.35);
        g.moveTo(0, yMin);
        g.lineTo(0, yMax);
      }
      if (range.ry0 <= 0 && range.ry1 + 1 >= 0) {
        g.lineStyle(1.5 * px, 0x5973ff, 0.35);
        g.moveTo(xMin, 0);
        g.lineTo(xMax, 0);
      }
    }

    // Yellow Safe Mode borders — always rendered on top of BOTH simplified map tiles and live detailed rooms.
    // Thickness is bounded in screen pixels (1..2px core, 2..4px soft glow) so it stays crisp at all zooms
    // without ballooning or overlapping the 4 corner room name labels.
    if (safeModeRooms.length > 0 && range.roomPx >= 6) {
      const corePx = Math.max(1, Math.min(2, range.roomPx * 0.04));
      const glowPx = Math.max(2, Math.min(4, range.roomPx * 0.08));
      const coreW = corePx * px;
      const glowW = glowPx * px;
      const inset = (corePx * 0.5 + 0.5) * px;
      const glowInset = (glowPx * 0.5 + 0.5) * px;
      for (const name of safeModeRooms) {
        const [ox, oy] = roomOrigin(name);
        g.lineStyle(glowW, 0xffd500, 0.18);
        g.drawRect(ox + glowInset, oy + glowInset, ROOM_SIZE - glowInset * 2, ROOM_SIZE - glowInset * 2);
        g.lineStyle(coreW, 0xffe838, 0.9);
        g.drawRect(ox + inset, oy + inset, ROOM_SIZE - inset * 2, ROOM_SIZE - inset * 2);
      }
    }
    g.lineStyle(0);
  }

  private updateDetailSet(range: VisibleRange) {
    const s = session.settings;
    const max = ui.isMobile ? 9 : Math.max(0, Math.min(25, s.maxDetailRooms | 0));
    const minRoomPx = this.effectiveMinRoomPx();
    const wanted = new Set<string>();
    const distByRoom = new Map<string, number>();
    if (range.roomPx >= minRoomPx && max > 0 && session.socket) {
      const cands: { name: string; d: number }[] = [];
      let rx0 = range.rx0;
      let rx1 = range.rx1;
      let ry0 = range.ry0;
      let ry1 = range.ry1;
      if (ui.isMobile) {
        // Always include the full 3×3 ring (9 rooms) around centerRoom on mobile
        // regardless of whether the camera is zoomed to 1R, 4R, or 9R.
        const [cx, cy] = roomToXY(this.centerRoom);
        rx0 = Math.min(rx0, cx - 1);
        rx1 = Math.max(rx1, cx + 1);
        ry0 = Math.min(ry0, cy - 1);
        ry1 = Math.max(ry1, cy + 1);
      }
      for (let x = rx0; x <= rx1; x++) {
        for (let y = ry0; y <= ry1; y++) {
          const name = xyToRoom(x, y);
          if (terrainRepo.has(name) && terrainRepo.get(name) === null) continue; // room doesn't exist
          const cx = (x + 0.5) * ROOM_SIZE - range.centerWX;
          const cy = (y + 0.5) * ROOM_SIZE - range.centerWY;
          const d = Math.hypot(cx, cy);
          cands.push({ name, d });
          distByRoom.set(name, d);
        }
      }
      cands.sort((a, b) => a.d - b.d);
      // Always guarantee the viewport center room (cands[0]) is wanted first
      if (cands.length > 0) wanted.add(cands[0].name);
      // hysteresis: keep existing detail rooms that are still among the candidates
      const keepLimit = cands.slice(0, max + Math.min(6, Math.max(3, Math.ceil(max * 0.25)))).map((c) => c.name);
      for (const c of cands) {
        if (wanted.size >= max) break;
        if (this.details.has(c.name) && keepLimit.includes(c.name) && !this.pendingRemoval.has(c.name)) wanted.add(c.name);
      }
      for (const c of cands) {
        if (wanted.size >= max) break;
        wanted.add(c.name);
      }
      // a much closer room may replace the farthest kept one
      const top = cands.slice(0, max).map((c) => c.name);
      for (const name of top) {
        if (wanted.has(name)) continue;
        let farthest: string | null = null;
        let fd = -1;
        for (const w of wanted) {
          const cd = distByRoom.get(w) ?? Infinity;
          if (cd > fd) {
            fd = cd;
            farthest = w;
          }
        }
        const nd = distByRoom.get(name) ?? 0;
        if (farthest && nd < fd * 0.75) {
          wanted.delete(farthest);
          wanted.add(name);
        }
      }
    }
    // schedule
    let changed = false;
    for (const name of wanted) {
      if (this.pendingRemoval.has(name)) {
        this.pendingRemoval.delete(name);
        const d = this.details.get(name);
        if (d?.world && d.hasRevealed) d.world.stage.visible = true;
        d?.setVisualsVisible(session.settings.showRoomVisuals);
        changed = true;
      }
      if (!this.details.has(name) && !this.creationQueue.includes(name)) {
        this.creationQueue.push(name);
      }
    }
    // Strictly order creationQueue center-out (closest room to viewport center ALWAYS first)
    const distOf = (name: string) => {
      const hit = distByRoom.get(name);
      if (hit !== undefined) return hit;
      const [ox, oy] = roomOrigin(name);
      return Math.hypot(ox + ROOM_SIZE * 0.5 - range.centerWX, oy + ROOM_SIZE * 0.5 - range.centerWY);
    };
    this.creationQueue = this.creationQueue.filter((n) => wanted.has(n)).sort((a, b) => distOf(a) - distOf(b));
    // Re-sort active detailArr center-out so center room always leads spawn, applyState, and RoomVisuals
    this.sortDetailsByCenter(range.centerWX, range.centerWY);
    const zoomedOut = range.roomPx < minRoomPx;
    for (const [name, d] of this.details) {
      if (!wanted.has(name)) {
        if (!this.pendingRemoval.has(name)) {
          // Seed simplified MapLayer from live RoomState before hiding/removing detail view (zero blank gap)
          this.map.seedFromRoomState(name, d.state);
          // when zoomed out keep briefly (fast zoom back), when panned away remove sooner
          const grace = zoomedOut ? 2500 : 600;
          this.pendingRemoval.set(name, performance.now() + grace);
          changed = true;
        }
        if (zoomedOut || !this.isRoomVisible(name, range)) {
          if (d.world && d.world.stage.visible) {
            d.world.stage.visible = false;
            changed = true;
          }
          d.setVisualsVisible(false);
        }
      }
    }
    if (changed) this.syncMapDetailSet();
  }

  private sortDetailsByCenter(cx = this.camera.x, cy = this.camera.y) {
    const arr = [...this.details.values()];
    arr.sort((a, b) => {
      const pa = this.pendingRemoval.has(a.name) ? 1 : 0;
      const pb = this.pendingRemoval.has(b.name) ? 1 : 0;
      if (pa !== pb) return pa - pb;
      const da = Math.hypot(a.originX + ROOM_SIZE * 0.5 - cx, a.originY + ROOM_SIZE * 0.5 - cy);
      const db = Math.hypot(b.originX + ROOM_SIZE * 0.5 - cx, b.originY + ROOM_SIZE * 0.5 - cy);
      return da - db;
    });
    this.detailArr = arr;
  }

  private isRoomVisible(name: string, r: VisibleRange) {
    const [x, y] = roomToXY(name);
    return x >= r.rx0 && x <= r.rx1 && y >= r.ry0 && y <= r.ry1;
  }

  private createDetail(name: string, priority = false) {
    const d = new DetailRoom(
      name,
      this.renderer,
      this.visualsRoot,
      () => ({ gameData: this.gameData(), BADGE_URL: this.currentBadgeUrl() }),
      priority,
    );
    if (this.layoutHiddenRoom === name) {
      d.setHideExistingObjects(true);
    }
    d.onChange = (room) => {
      this.map.syncStatsFromRoomState(room.name, room.state);
      this.onRoomUpdate?.(room);
    };
    this.details.set(name, d);
    this.sortDetailsByCenter();
    d.start();
    this.onDetailsChanged?.();
  }

  private destroyDetail(name: string) {
    const d = this.details.get(name);
    if (!d) return;
    // Refresh simplified map snapshot right before tearing down detail room
    this.map.seedFromRoomState(name, d.state);
    this.details.delete(name);
    this.sortDetailsByCenter();
    d.destroy();
    this.onDetailsChanged?.();
  }

  private syncMapDetailSet() {
    const set = new Set<string>();
    this.details.forEach((d, name) => {
      if (d.fullyVisible && !this.pendingRemoval.has(name)) set.add(name);
      else if (d.fullyVisible && d.world?.stage.visible) set.add(name);
    });
    this.map.detailRooms = set;
    this.map.syncDetailVisibility();
    this.lastMapKey = '';
    this.lastCameraVersion = -1; // force map refresh
    this.onDetailsChanged?.();
  }

  /** rooms rendered in detail, closest first */
  detailList(): DetailRoom[] {
    return this.detailArr.filter((d) => !this.pendingRemoval.has(d.name));
  }

  getRoomState(room: string) {
    return this.details.get(room)?.state ?? null;
  }

  /**
   * Look up a live object (or flag) by ID, checking `preferredRoom` first and falling back
   * across all live detailed rooms so moving creeps remain tracked even across room borders.
   */
  findObjectById(id: string, preferredRoom?: string | null) {
    const check = (d: DetailRoom | undefined) => {
      if (!d) return null;
      const obj = d.state.objects.get(id) || d.state.flags.find((f) => f._id === id);
      return obj ? { room: d.name, state: d.state, obj, detail: d } : null;
    };
    if (preferredRoom) {
      const hit = check(this.details.get(preferredRoom));
      if (hit) return hit;
    }
    for (const d of this.details.values()) {
      if (d.name === preferredRoom) continue;
      const hit = check(d);
      if (hit) return hit;
    }
    return null;
  }

  getRoomStats(room: string) {
    return this.map.getRoomStats(room);
  }

  getMapUser(id: string) {
    return this.map.getUser(id);
  }

  // ------------------------------------------------------------- overlay
  private drawOverlay() {
    const g = this.overlay;
    g.clear();
    const z = this.camera.zoom;
    const px = 1 / z; // one screen pixel in world units
    // hovered tile (official: white square at opacity .1) / hovered room when zoomed out
    if (this.hover) {
      const [ox, oy] = roomOrigin(this.hover.room);
      if (this.hover.detailed || this.roomPx >= 600) {
        const x = ox + this.hover.x * CELL_SIZE;
        const y = oy + this.hover.y * CELL_SIZE;
        if (this.ghost.kind) {
          const color = this.ghost.color ?? 0x3f51b5;
          g.beginFill(color, 0.25).lineStyle(2 * px, color, 0.9).drawRect(x, y, CELL_SIZE, CELL_SIZE).endFill();
          if (this.ghost.kind === 'flag') {
            // Crisp flag pole + pennant silhouette inside hovered tile
            const fx = x + CELL_SIZE * 0.34;
            const fyTop = y + CELL_SIZE * 0.16;
            const fyBot = y + CELL_SIZE * 0.84;
            g.lineStyle(Math.max(2 * px, 6), 0xffffff, 0.95);
            g.moveTo(fx, fyBot);
            g.lineTo(fx, fyTop);
            g.lineStyle(0);
            g.beginFill(color, 0.9);
            g.moveTo(fx, fyTop);
            g.lineTo(x + CELL_SIZE * 0.82, y + CELL_SIZE * 0.33);
            g.lineTo(fx, y + CELL_SIZE * 0.50);
            g.closePath();
            g.endFill();
          }
          g.lineStyle(0);
        } else {
          g.beginFill(0xffffff, 0.1).drawRect(x, y, CELL_SIZE, CELL_SIZE).endFill();
        }
      } else {
        g.lineStyle(1.5 * px, 0xffffff, 0.35).drawRect(ox, oy, ROOM_SIZE, ROOM_SIZE).lineStyle(0);
      }
    }
    // selected object follows its rendered (animated) position, even across live room borders
    if (this.selectedId) {
      const found = this.findObjectById(this.selectedId, this.selectedRoom);
      if (found) {
        if (found.room !== this.selectedRoom) this.selectedRoom = found.room;
        const d = found.detail;
        const go = d.world?.gameObjects?.[this.selectedId];
        const st = found.obj;
        if (d.world) {
          const root = d.world.stage;
          let x: number, y: number;
          if (go && go.rootContainer && !go.rootContainer.destroyed) {
            x = root.x + go.rootContainer.x;
            y = root.y + go.rootContainer.y;
          } else {
            const [ox, oy] = roomOrigin(found.room);
            x = ox + (st.x + 0.5) * CELL_SIZE;
            y = oy + (st.y + 0.5) * CELL_SIZE;
          }
          const r = CELL_SIZE * 0.75;
          const t = performance.now() / 1000;
          g.lineStyle(Math.max(2 * px, 6), 0xffffff, 0.55 + 0.25 * Math.sin(t * 4));
          g.drawCircle(x, y, r);
          g.lineStyle(0);
        }
      }
    }
  }

  select(room: string | null, id: string | null) {
    this.selectedRoom = room;
    this.selectedId = id;
    this.overlayDirty = true;
  }

  // ------------------------------------------------------------- input
  private bindInput(el: HTMLElement) {
    const canvas = this.renderer.app.view as HTMLCanvasElement;
    canvas.style.touchAction = 'none';
    const rect = () => this.cachedRect || (this.cachedRect = el.getBoundingClientRect());

    const resetPointers = () => {
      this.pointers.clear();
      this.pinchDist = 0;
      this.pinchMid = null;
      this.drag = null;
      canvas.style.cursor = '';
    };

    const onDown = (e: PointerEvent) => {
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        /* ignore synthetic / unsupported pointer capture */
      }
      const r = (this.cachedRect = el.getBoundingClientRect());
      if (e.pointerType === 'touch') {
        this.pointers.set(e.pointerId, { x: e.clientX - r.left, y: e.clientY - r.top });
        if (this.pointers.size >= 2) {
          const [a, b] = [...this.pointers.values()];
          this.pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
          this.pinchMid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
          this.drag = null;
          return;
        }
      } else {
        // Mouse / pen: never let stale pointer IDs trigger pinch-zoom lock
        this.pointers.clear();
        this.pinchDist = 0;
        this.pinchMid = null;
      }
      this.camera.vx = this.camera.vy = 0;
      this.drag = { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: false, t: performance.now(), button: e.button };
      this.velSamples = [];
    };
    const onMove = (e: PointerEvent) => {
      const r = rect();
      const sx = e.clientX - r.left;
      const sy = e.clientY - r.top;
      if (e.pointerType === 'touch' && this.pointers.has(e.pointerId)) {
        this.pointers.set(e.pointerId, { x: sx, y: sy });
        if (this.pointers.size >= 2) {
          const [a, b] = [...this.pointers.values()];
          const dist = Math.hypot(a.x - b.x, a.y - b.y);
          const midX = (a.x + b.x) / 2;
          const midY = (a.y + b.y) / 2;
          if (this.pinchMid) {
            this.camera.panBy(midX - this.pinchMid.x, midY - this.pinchMid.y);
          }
          if (this.pinchDist > 8 && dist > 8) {
            this.camera.zoomAt(dist / this.pinchDist, midX, midY, false);
          }
          this.pinchDist = dist;
          this.pinchMid = { x: midX, y: midY };
          return;
        }
      }
      if (this.drag) {
        // Recover automatically if a mouseup/pointerup was lost outside the window
        if (e.pointerType === 'mouse' && e.buttons === 0) {
          this.drag = null;
          canvas.style.cursor = '';
          this.updateHover(sx, sy);
          return;
        }
        const dx = e.clientX - this.drag.x;
        const dy = e.clientY - this.drag.y;
        const slop = e.pointerType === 'touch' ? 10 : 4;
        if (!this.drag.moved && Math.hypot(e.clientX - this.drag.sx, e.clientY - this.drag.sy) > slop) {
          this.drag.moved = true;
          canvas.style.cursor = 'grabbing';
          if (this.hover) {
            this.hover = null;
            this.overlayDirty = true;
            this.onHover?.(null);
          }
        }
        if (this.drag.moved) {
          this.camera.panBy(dx, dy);
          const t = performance.now();
          this.velSamples.push({ dx, dy, t });
          while (this.velSamples.length && t - this.velSamples[0].t > 100) this.velSamples.shift();
          this.drag.x = e.clientX;
          this.drag.y = e.clientY;
          return; // skip hover / DOM updates while dragging
        }
        this.drag.x = e.clientX;
        this.drag.y = e.clientY;
      }
      if (e.pointerType !== 'touch') {
        this.updateHover(sx, sy);
      }
    };
    const onUp = (e: PointerEvent) => {
      try {
        if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
      this.pointers.delete(e.pointerId);
      if (this.pointers.size < 2) {
        this.pinchDist = 0;
        this.pinchMid = null;
      }
      const d = this.drag;
      this.drag = null;
      canvas.style.cursor = '';
      if (!d) return;
      if (d.moved) {
        // inertia
        const t = performance.now();
        const samples = this.velSamples.filter((s) => t - s.t < 80);
        if (samples.length >= 2) {
          const dtS = (samples[samples.length - 1].t - samples[0].t) / 1000 || 0.016;
          const sdx = samples.reduce((a, s) => a + s.dx, 0);
          const sdy = samples.reduce((a, s) => a + s.dy, 0);
          this.camera.vx = -sdx / dtS / this.camera.zoom;
          this.camera.vy = -sdy / dtS / this.camera.zoom;
        }
        return;
      }
      const r = rect();
      const sx = e.clientX - r.left;
      const sy = e.clientY - r.top;
      const [wx, wy] = this.camera.screenToWorld(sx, sy);
      const p = worldToRoomPos(wx, wy);
      this.onCellClick?.({
        room: p.room,
        x: p.x,
        y: p.y,
        button: d.button,
        shift: e.shiftKey,
        ctrl: e.ctrlKey || e.metaKey,
        screenX: e.clientX,
        screenY: e.clientY,
      });
    };
    const onLostCapture = (e: PointerEvent) => {
      this.pointers.delete(e.pointerId);
      if (this.pointers.size < 2) {
        this.pinchDist = 0;
        this.pinchMid = null;
      }
      if (this.drag) {
        this.drag = null;
        canvas.style.cursor = '';
      }
    };
    const onContextLost = (e: Event) => {
      e.preventDefault();
      try {
        this.renderer.app.ticker.stop();
      } catch {
        /* ignore */
      }
    };
    const onContextRestored = () => {
      if (this.destroyed) return;
      try {
        this.renderer.app.ticker.start();
      } catch {
        /* ignore */
      }
      this.lastMapKey = '';
      this.lastGridKey = '';
      this.lastCameraVersion = -1;
      this.overlayDirty = true;
    };
    const onVisibilityChange = () => {
      if (this.destroyed) return;
      try {
        if (document.visibilityState === 'hidden') {
          this.renderer.app.ticker.stop();
        } else {
          this.renderer.app.ticker.start();
          this.lastCameraVersion = -1;
          this.overlayDirty = true;
        }
      } catch {
        /* ignore */
      }
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = rect();
      let delta = e.deltaY;
      if (e.deltaMode === 1) delta *= 33;
      else if (e.deltaMode === 2) delta *= 400;
      const k = e.ctrlKey ? 0.01 : 0.0018;
      const factor = Math.exp(-delta * k);
      this.camera.zoomAt(Math.min(2.5, Math.max(0.4, factor)), e.clientX - r.left, e.clientY - r.top);
    };
    const onLeave = () => {
      this.hover = null;
      this.overlayDirty = true;
      this.onHover?.(null);
    };
    const onDbl = (e: MouseEvent) => {
      const r = rect();
      const [wx, wy] = this.camera.screenToWorld(e.clientX - r.left, e.clientY - r.top);
      const p = worldToRoomPos(wx, wy);
      if (this.roomPx < this.effectiveMinRoomPx() * 1.5) {
        const target = Math.min(this.camera.height, this.camera.width) * 0.9;
        this.goToRoom(p.room, { roomPx: target });
      } else {
        this.camera.zoomAt(1.8, e.clientX - r.left, e.clientY - r.top);
      }
    };
    const onCtx = (e: MouseEvent) => e.preventDefault();
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    canvas.addEventListener('lostpointercapture', onLostCapture);
    canvas.addEventListener('pointerleave', onLeave);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('dblclick', onDbl);
    canvas.addEventListener('contextmenu', onCtx);
    canvas.addEventListener('webglcontextlost', onContextLost);
    canvas.addEventListener('webglcontextrestored', onContextRestored);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('blur', resetPointers);
    this.disposers.push(() => {
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('lostpointercapture', onLostCapture);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('dblclick', onDbl);
      canvas.removeEventListener('contextmenu', onCtx);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('blur', resetPointers);
    });
  }

  private updateHover(sx: number, sy: number) {
    const [wx, wy] = this.camera.screenToWorld(sx, sy);
    const p = worldToRoomPos(wx, wy);
    const t = terrainRepo.get(p.room);
    const d = this.details.get(p.room);
    const info: HoverInfo = {
      room: p.room,
      x: p.x,
      y: p.y,
      terrain: t ? terrainAt(t, p.x, p.y) : '',
      detailed: !!d?.world?.stage.visible && !this.pendingRemoval.has(p.room),
      screenX: sx,
      screenY: sy,
    };
    const prev = this.hover;
    this.hover = info;
    if (!prev || prev.room !== info.room || prev.x !== info.x || prev.y !== info.y) {
      this.overlayDirty = true;
      this.onHover?.(info);
    }
  }

  setPanelResizing(active: boolean) {
    if (this.panelResizing === active) return;
    this.panelResizing = active;
    if (!active && this.el && !this.destroyed) {
      this.cachedRect = this.el.getBoundingClientRect();
      this.lastMapKey = '';
      this.lastGridKey = '';
      this.lastCameraVersion = -1;
      this.updateVisible(performance.now(), false);
      if (this.overlayDirty || this.selectedId) {
        this.drawOverlay();
        this.overlayDirty = false;
      }
    }
  }

  /** applies changed display settings without a full rebuild where possible */
  applySettings() {
    const gd = this.gameData();
    this.details.forEach((d) => {
      if (d.world) {
        d.world.options.gameData = gd;
        d.scheduleApply(true);
      }
      d.setVisualsVisible(session.settings.showRoomVisuals);
    });
    this.mapVisuals.setVisible(session.settings.showMapVisuals);
    this.map.refreshOverlay();
    this.lastMapKey = '';
    this.lastGridKey = '';
    this.lastCameraVersion = -1;
  }

  /** resets everything that depends on the shard */
  resetForShard() {
    [...this.details.keys()].forEach((n) => this.destroyDetail(n));
    this.creationQueue = [];
    this.pendingRemoval.clear();
    this.map.reset();
    this.mapVisuals.clear();
    this.mapVisuals.subscribe();
    this.layoutPreview.clear();
    terrainRepo.resetScope();
    this.lastMapKey = '';
    this.lastGridKey = '';
    this.lastCameraVersion = -1;
    this.overlayDirty = true;
    this.onDetailsChanged?.();
  }

  /** Destroys all cached room/map graphics so the map reloads cleanly from the server. */
  reloadAfterCacheClear() {
    [...this.details.keys()].forEach((n) => this.destroyDetail(n));
    this.creationQueue = [];
    this.pendingRemoval.clear();
    this.map.reset();
    this.mapVisuals.clear();
    this.mapVisuals.subscribe();
    this.lastMapKey = '';
    this.lastGridKey = '';
    this.lastCameraVersion = -1;
    this.overlayDirty = true;
    this.onDetailsChanged?.();
  }

  /** Redraws player badges on the world map and live rooms after badge/skin changes. */
  refreshUserBadges() {
    const url = this.currentBadgeUrl();
    this.map.refreshBadges();
    this.details.forEach((d) => d.refreshBadges(url));
  }

  /** Reloads decorations for all active detailed rooms and refreshes world-map skin overlays. */
  refreshDecorations() {
    this.details.forEach((d) => {
      void d.loadDecorations();
    });
    this.map.invalidateStats();
    this.lastMapKey = '';
    this.lastCameraVersion = -1;
  }

  /** Renders or clears the room auto-layout blueprint preview over `roomName`. */
  setLayoutPreview(roomName: string | null, buildings: PlannedBuilding[], maxRcl = 8, opacity = 0.62) {
    if (!roomName || !buildings.length) {
      this.layoutPreview.clear();
      return;
    }
    this.layoutPreview.render(roomName, buildings, maxRcl, opacity);
  }

  /** Hides existing structures & units in `roomName` (and restores the previous room) during Layout Preview. */
  setLayoutHideRoom(roomName: string | null) {
    if (this.layoutHiddenRoom === roomName) return;
    const prev = this.layoutHiddenRoom;
    this.layoutHiddenRoom = roomName;
    if (prev) this.details.get(prev)?.setHideExistingObjects(false);
    if (roomName) this.details.get(roomName)?.setHideExistingObjects(true);
  }

  /** Adjusts the blueprint preview transparency without re-rasterizing. */
  setLayoutPreviewOpacity(opacity: number) {
    this.layoutPreview.setOpacity(opacity);
  }

  metrics() {
    return this.renderer.metrics;
  }

  destroy() {
    this.destroyed = true;
    this.disposers.forEach((d) => d());
    this.resizeObs?.disconnect();
    [...this.details.keys()].forEach((n) => this.destroyDetail(n));
    this.layoutPreview.destroy();
    this.mapVisuals.destroy();
    this.map.destroy();
    try {
      this.renderer.release();
    } catch (e) {
      console.warn(e);
    }
  }
}
