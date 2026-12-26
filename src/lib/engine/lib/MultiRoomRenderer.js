/**
 * MultiRoomRenderer — fork of the official GameRenderer that renders an
 * arbitrary number of rooms into ONE PIXI application / WebGL context.
 *
 * Scene graph:
 *   app.stage (Stage from @pixi/layers)
 *     └ camera (Container: position/scale = view transform)
 *         ├ mapRoot      (world map tiles, simplified rooms)        zIndex 0
 *         ├ roomsRoot    (one root Container per detailed room)     zIndex 1
 *         ├ layer:terrain / wallGraffiti / objects / lighting / effects  zIndex 10..14
 *         └ overlayRoot  (room visuals, selection, labels, UI hints) zIndex 100
 *
 * All rooms share the same layers, so z-ordering is correct across room borders
 * and the expensive lighting filter (MULTIPLY blend) runs only once per frame
 * regardless of the number of rooms.
 */
import { Application, Container, Filter, BLEND_MODES, Renderer, Assets, MIPMAP_MODES, utils } from 'pixi.js';
import { Stage, Layer } from '@pixi/layers';

import { ActionManager } from './actions';
import World from './World';
import GameRenderer from './GameRenderer';
import * as decorations from './decorations';
import { prewarmTerrainShaders } from './processors/terrainGpu';

class PassThroughFilter extends Filter {
    constructor() {
        super(undefined, undefined, {});
    }
}

const silentLogger = new Proxy({}, { get: () => () => {} });

export default class MultiRoomRenderer {
    static compileMetadata(metadata) {
        GameRenderer.compileMetadata(metadata);
    }

    static isWebGLSupported() {
        return utils.isWebGLSupported();
    }

    /**
     * @param {Object} options
     * @param {Object} options.worldConfigs  CELL_SIZE, VIEW_BOX, RENDER_SIZE, metadata, gameData, lighting ...
     * @param {Object} options.resourceMap   alias -> url
     * @param {Object} [options.logger]
     */
    constructor(options) {
        this.options = options;
        this.rooms = new Map();
        this.released = true;
        this.decorationItems = [];
        this.logger = options.logger || silentLogger;
        this._onTick = this._onTick.bind(this);
        this.frameListeners = new Set();
        this._frameTimestamps = [];
        this._frameDeltas = [];
        this._lastTickAt = 0;
        this._perfHook = null;
        this._lastActMs = 0;
        this._lastListenersMs = 0;
        this._lastRenderMs = 0;
        this._lastGapMs = 0;
    }

    async init(element, { backgroundColor = 0x0f0f0f, maxFPS = 0, resolution } = {}) {
        const { worldConfigs, resourceMap } = this.options;
        GameRenderer.compileMetadata(worldConfigs.metadata);

        const app = new Application({
            width: Math.max(1, element.clientWidth),
            height: Math.max(1, element.clientHeight),
            antialias: true,
            autoDensity: true,
            resolution: resolution || window.devicePixelRatio || 1,
            backgroundColor,
            powerPreference: 'high-performance',
        });
        this.app = app;
        if (maxFPS > 0) {
            // Add small headroom (+3) because @pixi/ticker truncates delta with `| 0`,
            // which otherwise causes maxFPS=60 on a 60Hz VSync monitor to drop to 30fps.
            app.ticker.maxFPS = maxFPS + 3;
        } else {
            app.ticker.maxFPS = 0;
        }

        app.stage = new Stage();
        app.stage.sortableChildren = true;

        const camera = new Container();
        camera.sortableChildren = true;
        app.stage.addChild(camera);
        this.camera = camera;

        this.mapRoot = new Container();
        this.mapRoot.zIndex = 0;
        this.mapRoot.sortableChildren = true;
        camera.addChild(this.mapRoot);

        this.roomsRoot = new Container();
        this.roomsRoot.zIndex = 1;
        camera.addChild(this.roomsRoot);

        this.overlayRoot = new Container();
        this.overlayRoot.zIndex = 100;
        this.overlayRoot.sortableChildren = true;
        camera.addChild(this.overlayRoot);

        // Facade passed to every World instead of the real Application:
        // processors use `app.stage.scale` as the zoom level (texts, say bubbles).
        this.appFacade = {
            renderer: app.renderer,
            stage: camera,
            get screen() { return app.renderer.screen; },
            ticker: app.ticker,
        };

        // Shared resources
        const resKeys = Object.keys(resourceMap);
        resKeys.forEach((key) => {
            if (!Assets.cache.has(key)) {
                Assets.add({ alias: key, src: resourceMap[key] });
            }
        });
        await Assets.load(resKeys);

        // [multi-room fork] Pre-upload all shared textures to GPU VRAM & pre-compile terrain
        // GLSL shaders once at init so panning into dense RCL 8 rooms never causes a mid-drag
        // WebGL upload/compile stall on the reveal frame.
        if (app.renderer instanceof Renderer) {
            prewarmTerrainShaders(app.renderer);
            const isWebGL2 = app.renderer.context && app.renderer.context.webGLVersion >= 2;
            for (let i = 0; i < resKeys.length; i += 1) {
                const tex = Assets.get(resKeys[i]);
                if (tex && tex.baseTexture && tex.baseTexture.valid) {
                    try {
                        if (isWebGL2) {
                            tex.baseTexture.mipmap = MIPMAP_MODES.ON;
                            tex.baseTexture.anisotropicLevel = 4;
                        }
                        app.renderer.texture.bind(tex);
                    } catch {
                        /* ignore */
                    }
                }
            }
            app.renderer.texture.unbind();
        }

        // Pre-warm Canvas 2D font/CJK layout cache once at startup so the first RoomVisual
        // frame with Chinese/ASCII text never stalls ~30ms inside Fontconfig/Pango mid-drag.
        try {
            const c = document.createElement('canvas');
            c.width = 32;
            c.height = 32;
            const ctx = c.getContext('2d');
            if (ctx) {
                ctx.font = '14px sans-serif';
                ctx.fillText('A0房间测试', 0, 16);
                ctx.font = '14px monospace';
                ctx.fillText('W0N0 100%', 0, 28);
            }
        } catch {
            /* ignore */
        }

        // Shared layers
        const { lighting = 'normal' } = worldConfigs;
        this.layers = {};
        this.defaultLayerId = null;
        worldConfigs.metadata.layers.forEach(({ id, isDefault = false, isLighting = false }, index) => {
            const layer = new Layer();
            layer.__id = id;
            layer.group.enableSort = true;
            layer.group.on('sort', (sprite) => {
                sprite.zOrder = sprite.zIndex || 0;
            });
            layer.group.sortPriority = 1;
            layer.zIndex = 10 + index;
            camera.addChild(layer);
            this.layers[id] = layer;
            if (isDefault) {
                this.defaultLayerId = id;
            }
            if (isLighting) {
                this._setupLightingLayer(layer, lighting);
            }
        });

        element.appendChild(app.view);
        app.view.style.display = 'block';
        this.released = false;

        this.actionManager = new ActionManager();
        const origRendererRender = app.renderer.render.bind(app.renderer);
        app.renderer.render = (...args) => {
            const t0 = performance.now();
            const res = origRendererRender(...args);
            this._lastRenderMs = performance.now() - t0;
            if (this._perfHook) {
                this._perfHook({
                    gapMs: this._lastGapMs,
                    actMs: this._lastActMs,
                    listenersMs: this._lastListenersMs,
                    renderMs: this._lastRenderMs,
                });
            }
            return res;
        };
        app.ticker.add(this._onTick);
    }

    _computeLightingResolution(width, height) {
        const res = this.app ? this.app.renderer.resolution : 1;
        const area = Math.max(1, width * height);
        // On compact mobile viewports (~390x844 CSS px) keep lighting crisp up to 2x;
        // on large desktop 2K/4K viewports gently cap FBO budget (~1.6M px) for locked 60 FPS.
        const maxPixels = 1600000;
        const target = area < 500000 ? Math.min(res, 2) : Math.min(res, 1);
        if (area * target * target <= maxPixels) return target;
        return Math.max(0.55, Math.min(target, Math.sqrt(maxPixels / area)));
    }

    _setupLightingLayer(layer, lighting) {
        const { app } = this;
        if (lighting !== 'disabled' && app.renderer instanceof Renderer) {
            const filter = new PassThroughFilter();
            filter.blendMode = BLEND_MODES.MULTIPLY;
            filter.resolution = this._computeLightingResolution(app.renderer.screen.width, app.renderer.screen.height);
            layer.filters = [filter];
            layer.filterArea = app.renderer.screen;
            if (lighting === 'low') {
                layer.alpha = 0.5;
            }
            layer.on('display', (element) => {
                if (!element._overrideBlendMode) {
                    element.blendMode = BLEND_MODES.SCREEN;
                }
            });
        } else {
            layer.on('display', (element) => {
                element.visible = false;
            });
        }
    }

    _onTick() {
        const now = performance.now();
        const ts = this._frameTimestamps;
        const deltas = this._frameDeltas;
        if (this._lastTickAt > 0) {
            this._lastGapMs = now - this._lastTickAt;
            deltas.push(this._lastGapMs);
        }
        this._lastTickAt = now;
        ts.push(now);
        const cutoff = now - 1000;
        while (ts.length > 0 && ts[0] < cutoff) {
            ts.shift();
            if (deltas.length > ts.length) deltas.shift();
        }
        const tAct = performance.now();
        this.actionManager.update();
        const tLis = performance.now();
        this._lastActMs = tLis - tAct;
        this.frameListeners.forEach(fn => fn(this.app.ticker.deltaMS));
        this._lastListenersMs = performance.now() - tLis;
    }

    onFrame(fn) {
        this.frameListeners.add(fn);
        return () => this.frameListeners.delete(fn);
    }

    /**
     * Creates a detailed room rendered at world offset (ox, oy) in world units.
     * Returns the World instance.
     */
    async createRoom(roomName, ox, oy, extraOptions = {}) {
        if (this.rooms.has(roomName)) {
            return this.rooms.get(roomName);
        }
        const { worldConfigs, resourceMap } = this.options;
        const { CELL_SIZE } = worldConfigs;
        const root = new Container();
        root.position.set(ox + (CELL_SIZE / 2), oy + (CELL_SIZE / 2));
        this.roomsRoot.addChild(root);
        const world = new World({
            actionManager: this.actionManager,
            app: this.appFacade,
            root,
            layers: this.layers,
            defaultLayerId: this.defaultLayerId,
            logger: this.logger,
            resourceMap,
            size: { width: this.app.renderer.width, height: this.app.renderer.height },
            ...worldConfigs,
            ...extraOptions,
        });
        world.roomName = roomName;
        this.rooms.set(roomName, world);
        await world.init();
        if (this.decorationItems.length) {
            decorations.set(this.decorationItems, { world });
        }
        return world;
    }

    removeRoom(roomName) {
        const world = this.rooms.get(roomName);
        if (!world) {
            return;
        }
        this.rooms.delete(roomName);
        try {
            world.release();
        } catch (e) {
            this.logger.warn('release failed', e);
        }
        const root = world.stage;
        world.cancelActionsForObj(root);
        if (!root.destroyed) {
            root.destroy({ children: true });
        }
    }

    setDecorations(items) {
        this.decorationItems = items || [];
        this.rooms.forEach(world => decorations.set(this.decorationItems, { world }));
    }

    setRoomDecorations(roomName, items) {
        const world = this.rooms.get(roomName);
        if (!world) return;
        const nextItems = Array.isArray(items) ? items : [];
        const prevHasLandscape = Array.isArray(world.decorations) && world.decorations.some(
            (i) => i && i.decoration && ['landscape', 'wallLandscape', 'floorLandscape', 'wallGraffiti'].includes(i.decoration.type)
        );
        const nextHasLandscape = nextItems.some(
            (i) => i && i.decoration && ['landscape', 'wallLandscape', 'floorLandscape', 'wallGraffiti'].includes(i.decoration.type)
        );
        // Set world.decorations BEFORE running terrain preprocessor so `terrain.js` sees the
        // new landscape/graffiti items, tears down gpuTerrain, and initializes `wallMask` first!
        world.decorations = nextItems;
        if ((prevHasLandscape || nextHasLandscape) && world.stage?._baseTerrainObjects) {
            world.applyState({ objects: world.stage._baseTerrainObjects, setTerrain: true }, 0, false);
        }
        decorations.set(nextItems, { world });
    }

    get metrics() {
        let objects = 0;
        this.rooms.forEach((world) => {
            objects += Object.keys(world.gameObjects).length + (world._batchedObjectCount || 0);
        });
        const ts = this._frameTimestamps;
        const deltas = this._frameDeltas;
        const fps = ts.length >= 2
            ? Math.round(((ts.length - 1) * 1000) / Math.max(1, ts[ts.length - 1] - ts[0]))
            : Math.round(this.app ? this.app.ticker.FPS : 0);
        let maxMs = 0;
        for (let i = 0; i < deltas.length; i += 1) {
            if (deltas[i] > maxMs) maxMs = deltas[i];
        }
        return {
            fps,
            maxMs: Math.round(maxMs),
            rooms: this.rooms.size,
            objects,
            actions: this.actionManager ? this.actionManager.count : 0,
        };
    }

    resize(width, height) {
        if (!this.app || this.released) return;
        const w = Math.max(1, Math.floor(width));
        const h = Math.max(1, Math.floor(height));
        if (this.app.renderer.screen.width === w && this.app.renderer.screen.height === h) {
            return;
        }
        this.app.renderer.resize(w, h);
        const lighting = this.layers && this.layers.lighting;
        if (lighting && lighting.filters && lighting.filters.length) {
            lighting.filterArea = this.app.renderer.screen;
            lighting.filters[0].resolution = this._computeLightingResolution(w, h);
        }
    }

    release() {
        if (this.released) {
            return;
        }
        this.released = true;
        [...this.rooms.keys()].forEach(name => this.removeRoom(name));
        this.app.ticker.remove(this._onTick);
        this.app.destroy(true, { children: true });
    }
}
