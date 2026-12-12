/**
 * Created by vedi on 18/03/2017.
 */

import {
    Container, Renderer, RenderTexture, Graphics, Assets, TilingSprite, BLEND_MODES, Text, Sprite,
} from 'pixi.js';

import PROCESSORS from './processors';
import { applyBatchedRoads, destroyGpuTerrain } from './processors/terrainGpu';
import { isBadgeUrl, loadBadgeTexture, registerBadgeInAssets } from '../../world/badges';
import actionHelper from './utils/actionHelper';
import GameObject from './GameObject';

// window.PIXI.display.Group.compareZIndex = function (a, b) {
//    if (a.zIndex !== b.zIndex) {
//        return a.zIndex - b.zIndex;
//    }
//    if (a.zOrder > b.zOrder) {
//        return -1;
//    }
//    if (a.zOrder < b.zOrder) {
//        return 1;
//    }
//    return a.updateOrder - b.updateOrder;
// }

export default class World {
    constructor(options) {
        this.released = false;
        this.gameObjects = {};
        this.decorations = [];
        this._spawnQueue = null;
        this._spawnState = null;
        this._batchedObjectCount = 0;
        this.options = options;
        const { app, actionManager, logger, metadata = {}, resourceMap,
            CELL_SIZE, VIEW_BOX } = this.options;
        this.metadata = metadata;

        const { objects: metadataObjects = {} } = this.metadata;
        const {
            _all: {
                actions: allActions = [],
                calculations: allCalculations = [],
                processors: allProcessors = [],
                data: allData = {},
            } = {},
            ...otherObjectMetadata
        } = metadataObjects;
        Object.entries(otherObjectMetadata).forEach(([, objectMetadata]) => {
            if (objectMetadata) {
                if (!objectMetadata._initialized) {
                    const {
                        actions = [],
                        calculations = [],
                        data = [],
                        processors = [],
                    } = objectMetadata;
                    objectMetadata.actions = [...allActions, ...actions];
                    objectMetadata.data = { ...allData, ...data };
                    objectMetadata.calculations = [...allCalculations, ...calculations];
                    objectMetadata.processors = [...allProcessors, ...processors];
                    objectMetadata._initialized = true;
                }
            }
        });

        // [multi-room fork] A World no longer owns the PIXI application stage.
        // It renders into a per-room `root` container, while display objects are
        // routed into layers shared by every room (see MultiRoomRenderer).
        // `app` is a facade: { renderer, stage: <camera container>, screen }.
        const { root, layers, defaultLayerId } = this.options;
        this.app = app;
        this.stage = root;
        this.stage.actionManager = actionManager;
        this.resourceMap = resourceMap;
        this.layers = layers || {};
        this.defaultLayerId = defaultLayerId || null;
        this.unmaskedRendererInfo = null;

        if (this.app.renderer instanceof Renderer) {
            const { gl } = this.app.renderer.state;
            const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
            this.unmaskedRendererInfo = debugInfo &&
                gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL);
        }

        /*const mask = new Graphics();
        mask.drawRect(-CELL_SIZE / 2, -CELL_SIZE / 2, VIEW_BOX, VIEW_BOX);
        app.stage.addChild(mask);
        app.stage.mask = mask;*/
    }    
    async init() {
        // [multi-room fork] resources and layers are created once by MultiRoomRenderer.
        const { CELL_SIZE, VIEW_BOX, lighting = 'normal' } = this.options;
        const HALF = CELL_SIZE / 2;
        const { terrain: terrainLayer, lighting: lightingLayer } = this.layers;

        // Room exits glow (was the `terrain` layer afterCreate hook of the metadata).
        const setupExits = (textureName, tileX, tileY, flipX, flipY) => {
            const texture = Assets.get(textureName);
            if (!texture) {
                return;
            }
            const sprite = new TilingSprite(texture,
                tileX ? VIEW_BOX : CELL_SIZE,
                tileY ? VIEW_BOX : CELL_SIZE);
            sprite.x = -HALF + (flipX ? VIEW_BOX - CELL_SIZE : 0);
            sprite.y = -HALF + (flipY ? VIEW_BOX - CELL_SIZE : 0);
            sprite.tileScale.x = CELL_SIZE / texture.width;
            sprite.tileScale.y = CELL_SIZE / texture.height;
            if (lighting === 'disabled') {
                sprite.tint = 0xa0a0a0;
            } else if (lighting === 'low') {
                sprite.tint = 0xc0c0c0;
            }
            sprite.blendMode = BLEND_MODES.ADD;
            sprite.alpha = 0.5;
            sprite.zIndex = 1;
            this.stage.addChild(sprite);
            sprite.parentLayer = terrainLayer;
        };
        if (this.options.showExits !== false) {
            setupExits('exit-left', false, true, false, false);
            setupExits('exit-bottom', true, false, false, true);
            setupExits('exit-top', true, false, false, false);
            setupExits('exit-right', false, true, true, false);
        }

        // Ambient light of the room (was the `lighting` layer afterCreate hook).
        if (lighting !== 'disabled' && lightingLayer && lightingLayer.filters) {
            const ambient = new Graphics();
            ambient.beginFill(0x808080, 1.0);
            ambient.drawRect(-HALF, -HALF, VIEW_BOX, VIEW_BOX);
            ambient.endFill();
            ambient._overrideBlendMode = true;
            ambient.zIndex = -1000;
            this.stage.addChild(ambient);
            ambient.parentLayer = lightingLayer;
            this.ambient = ambient;
        }
    }

    applyState(state, tickDuration = 0, globalOnly = true, spawnBudgetMs = 3.5) {
        const {
            gameObjects,
            metadata: { objects: metadataObjects, preprocessors },
            options: { gameData = {}, logger, objectFilter },
        } = this;
        const { objects } = state;
        state.gameData = gameData;
        this.runStatePreprocessor(
            preprocessors.map(preprocessorName => PROCESSORS[preprocessorName]),
            { state, world: this }
        );
        if (!globalOnly) {
            return;
        }
        const filteredObjects = objectFilter ? objectFilter(objects) : objects;

        // [multi-room fork] Batch all roads into 1 Graphics + skip private ramparts (drawn by terrainGpu).
        const roadCount = applyBatchedRoads(this, filteredObjects);
        let privateRampartCount = 0;
        const entityObjects = [];
        for (let i = 0; i < filteredObjects.length; i += 1) {
            const o = filteredObjects[i];
            if (!o) continue;
            if (o.type === 'road') continue;
            if (o.type === 'rampart' && !o.isPublic) {
                privateRampartCount += 1;
                continue;
            }
            entityObjects.push(o);
        }
        this._batchedObjectCount = roadCount + privateRampartCount;

        // [multi-room fork] Time-sliced initial room population: prevents frame spikes
        // when dragging into dense RCL 8 rooms (also pre-tessellates Graphics & uploads Text
        // inside the budget so the reveal frame never stalls in app.renderer.render()).
        const isInitialPopulate = Object.keys(gameObjects).length === 0 && !this._spawnQueue;
        if (isInitialPopulate && entityObjects.length > 2) {
            this._spawnQueue = entityObjects.slice();
            this._spawnState = state;
            this._spawnTickDuration = tickDuration > 0 ? tickDuration : 1;
            this.processSpawnQueue(Math.max(0.5, spawnBudgetMs));
            return;
        }

        const statesMap = {};
        const unspawned = this._spawnQueue ? [] : null;
        for (let i = 0; i < entityObjects.length; i += 1) {
            const objectState = entityObjects[i];
            const {
                type, room, x, y, _id: id = `${room}:${type}:${x}:${y}`,
            } = objectState;
            let gameObject = gameObjects[id];
            if (!gameObject) {
                if (unspawned) {
                    unspawned.push(objectState);
                    continue;
                }
                const objectMetadata = metadataObjects[type];
                if (objectMetadata) {
                    gameObject = new GameObject(id, objectMetadata, this);
                    gameObjects[id] = gameObject;
                    logger.debug(`Created new game object with ID ${id}`);
                } else if (objectMetadata === undefined) {
                    logger.warn(`Unsupported object type: ${type}`);
                }
            }
            statesMap[id] = objectState;
        }
        if (unspawned) {
            this._spawnQueue = unspawned.length ? unspawned : null;
            this._spawnState = unspawned.length ? state : null;
        }

        Object.values(gameObjects).forEach((gameObject) => {
            const { id } = gameObject;
            const objectState = statesMap[id];
            // delete object if it did not come
            if (objectState) {
                logger.debug(`Applying state to game object ${objectState.type} with ID ${id}`);
                return gameObject.applyState(objectState, tickDuration, state);
            } else if (globalOnly) {
                gameObject.remove(tickDuration);
                delete gameObjects[id];
                logger.debug(`Remove game object with ID ${id}`);
            }
        });
    }

    get isSpawnComplete() {
        return !this._spawnQueue || this._spawnQueue.length === 0;
    }

    /** Spawns queued initial GameObjects within `budgetMs` to keep frame time < 16ms. */
    processSpawnQueue(budgetMs = 3.5) {
        if (!this._spawnQueue || this._spawnQueue.length === 0) {
            this._spawnQueue = null;
            this._spawnState = null;
            return true;
        }
        const {
            gameObjects,
            app: { renderer },
            metadata: { objects: metadataObjects },
            options: { logger },
        } = this;
        const state = this._spawnState;
        const spawnTick = this._spawnTickDuration > 0 ? this._spawnTickDuration : 1;
        const queue = this._spawnQueue;
        const t0 = performance.now();
        while (queue.length > 0) {
            const objectState = queue.pop();
            const {
                type, room, x, y, _id: id = `${room}:${type}:${x}:${y}`,
            } = objectState;
            let gameObject = gameObjects[id];
            if (!gameObject) {
                const objectMetadata = metadataObjects[type];
                if (objectMetadata) {
                    gameObject = new GameObject(id, objectMetadata, this);
                    gameObjects[id] = gameObject;
                    gameObject.applyState(objectState, spawnTick, state);
                    this._prewarmNode(gameObject.rootContainer, renderer);
                } else if (objectMetadata === undefined) {
                    logger.warn(`Unsupported object type: ${type}`);
                }
            } else {
                gameObject.applyState(objectState, spawnTick, state);
            }
            if (performance.now() - t0 >= budgetMs) {
                break;
            }
        }
        if (queue.length === 0) {
            this._spawnQueue = null;
            this._spawnState = null;
            return true;
        }
        return false;
    }

    /**
     * Forces lazy PIXI.Graphics triangulation, PIXI.Text Canvas2D rasterization, and
     * WebGL texture upload NOW inside the per-frame spawn budget so flipping
     * `stage.visible = true` never causes a 40-50ms render() spike.
     */
    _prewarmNode(node, renderer) {
        if (!node || node.destroyed) return;
        if (node instanceof Graphics) {
            if (node.geometry && node.geometry.updateBatches) {
                node.geometry.updateBatches();
            }
        } else if (node instanceof Text) {
            try {
                node.updateText(true);
                if (renderer instanceof Renderer && node.texture && node.texture.baseTexture && node.texture.baseTexture.valid) {
                    renderer.texture.bind(node.texture);
                }
            } catch {
                /* ignore */
            }
        } else if (node instanceof Sprite) {
            if (renderer instanceof Renderer && node.texture && node.texture.baseTexture && node.texture.baseTexture.valid && !node.texture.baseTexture._glTextures[renderer.CONTEXT_UID]) {
                try {
                    renderer.texture.bind(node.texture);
                } catch {
                    /* ignore */
                }
            }
        }
        const children = node.children;
        if (children && children.length) {
            for (let i = 0; i < children.length; i += 1) {
                this._prewarmNode(children[i], renderer);
            }
        }
    }

    removeAllObjects() {
        this._spawnQueue = null;
        this._spawnState = null;
        this._batchedObjectCount = 0;
        Object.values(this.gameObjects).forEach((gameObject) => {
            gameObject.remove(0);
            delete this.gameObjects[gameObject.id];
        });
    }

    runStatePreprocessor(preprocessors = [], preprocessorParams) {
        preprocessors.forEach(preprocessor => preprocessor(preprocessorParams));
    }    
    
    release() {
        this.released = true;
        // Assets are shared between worlds, including ones still loading.
        this.removeAllObjects();
        destroyGpuTerrain(this.stage);
        const textures = new Set();
        this.stage.children.forEach(child => {
            if (child._generatedSvgTexture || child.texture instanceof RenderTexture) {
                textures.add(child.texture);
            }
        });
        // Render targets may not yet be attached while their SVGs are loading.
        const { wallObjects = [] } = this.stage.terrainObjects || {};
        wallObjects.forEach(object => {
            if (object instanceof RenderTexture) {
                textures.add(object);
            }
        });
        textures.forEach(texture => {
            if (texture && texture.baseTexture) {
                texture.destroy(true);
            }
        });
    }    

    async getResource(name, url = name) {
        const { options: { logger } } = this;

        // Check if already cached
        const cached = Assets.cache.has(name) ? Assets.cache.get(name) : undefined;
        if (cached) {
            logger.debug(`Getting cached resource ${name}`);
            return cached;
        }
        // [multi-room fork] user badges: extension-less SVG urls
        if (isBadgeUrl(url)) {
            const tex = await loadBadgeTexture(url);
            registerBadgeInAssets(name, tex);
            return tex;
        }

        // Load new resource
        try {
            logger.debug(`Loading resource ${name}`);
            Assets.add({ alias: name, src: url });
            const resource = await Assets.load(name);
            return resource;
        } catch (err) {
            logger.warn(`Failed to load resource ${name}:`, err);
            throw err;
        }
    }

    get metrics() {
        let gameObjectCounter = 0;
        let rendererCounter = 0;
        Object.values(this.gameObjects).forEach((gameObject) => {
            gameObjectCounter += 1;
            rendererCounter += gameObject.rendererCounter;
        });        const rendererMetrics = {
            size: this.app.renderer.width,
        };
        if (this.app.renderer instanceof Renderer) {
            Object.assign(rendererMetrics, {
                WebGL: 'enabled',
                GPU: this.unmaskedRendererInfo,
            });
        } else {
            Object.assign(rendererMetrics, { WebGL: 'disabled' });
        }

        return {
            gameObjectCounter,
            rendererCounter,
            // eslint-disable-next-line no-undef
            devicePixelRatio: window.devicePixelRatio,
            stageSize: this.app.stage.scale.x * this.options.VIEW_BOX,
            renderer: rendererMetrics,
        };
    }

    getWorldPosition() {
        const { gameObjects } = this;
        const gameObjectValues = Object.values(gameObjects);
        if (gameObjectValues.length === 0) {
            return { x: 0, y: 0 };
        }
        const { x, y } = gameObjectValues[0].state;
        return { x, y };
    }

    createData({ layer: layerId = this.defaultLayerId }) {
        const container = new Container();
        container.parentLayer = this.layers[layerId];
        this.stage.addChild(container);
        return container;
    }

    destroyData(container) {
        container.destroy();
    }

    runProcessor(processorMetadata, processorParams) {
        const { name, type = name } = processorMetadata;
        const runProcessorFn = PROCESSORS[type].run || PROCESSORS[type];
        if (!runProcessorFn) {
            throw new Error(`No processor found for ${type}`);
        }
        const { logger } = this.options;
        logger.debug('run processor', type);
        return runProcessorFn({ stage: this.stage, logger, ...processorParams });
    }

    destructProcessor(processorMetadata, processorParams, obj) {
        const { name, type = name } = processorMetadata;
        const {
            destruct: destructProcessorFn,
            config: { isOwner = true } = {},
        } = PROCESSORS[type];
        if (destructProcessorFn) {
            const { logger } = this.options;
            logger.debug('run destruct', type);
            return destructProcessorFn({ stage: this.stage, logger, ...processorParams });
        }
        if (obj && isOwner) {
            this.cancelActionsForObj(obj);
            obj.destroy();
        }
    }

    runActions(actionsMeta = [], params, target = params.rootContainer) {
        const { stage: { actionManager } } = this;
        const actions = actionsMeta.map(actionMeta =>
            actionHelper.createAction(actionMeta, { ...params, target }));
        return actions.map(action => actionManager.runAction(target, action));
    }

    cancelActions(actions) {
        const { stage: { actionManager } } = this;
        actions.forEach((action) => {
            actionManager.cancelAction(action);
        });
    }

    cancelActionsForObj(obj) {
        const { stage: { actionManager } } = this;
        actionManager.cancelActionForContainer(obj);
        const { children } = obj;
        if (children && Array.isArray(children)) {
            children.forEach(child => this.cancelActionsForObj(child));
        }
    }

    finishActions(actions) {
        const { stage: { actionManager } } = this;
        actions.forEach((action) => {
            actionManager.finishAction(action);
        });
    }

    countObjects(data) {
        let childrenCounter = 1;
        data.children.forEach((child) => {
            childrenCounter += this.countObjects(child);
        });
        return childrenCounter;
    }
}
