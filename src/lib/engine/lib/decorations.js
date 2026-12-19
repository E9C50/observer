import { Container, Sprite, TilingSprite, Renderer } from 'pixi.js';
import { AlphaTo, Repeat, Sequence, Spawn } from './actions';
import { colorBrightness, multiply } from './utils/hsl';
import { proxify } from '../../api/http';

function decoImgUrl(url) {
    return typeof url === 'string' && /^https?:\/\//i.test(url) ? proxify(url) : url;
}

export const ANIMATIONS = {
    slow: [
        [0.3, 5.0],
        [1.0, 5.0],
    ],
    fast: [
        [0.3, 1.0],
        [1.0, 1.0],
    ],
    blink: [
        [0.8, 2.0],
        [1.0, 0.1],
        [0.6, 4.0],
        [1.0, 0.1],
        [0.7, 1.0],
        [1.0, 0.1],
    ],
    neon: [
        [1.0, 1.0],
        [0.95, 0.07],
        [1.0, 0.07],
        [1.0, 0.07],
        [0.9, 0.07],
        [1.0, 0.07],
        [0.7, 0.07],
        [1.0, 0.07],
        [1.0, 0.1],
        [0.9, 0.07],
        [1.0, 0.07],

        [1.0, 1.0],
        [0.95, 0.07],
        [1.0, 0.07],
        [1.0, 0.07],
        [0.9, 0.07],
        [1.0, 0.07],
    ],
    flash: [
        [1.0, 0.1],
        [0.0, 1.5],
        [0.0, 2],
    ],
};

// eslint-disable-next-line import/prefer-default-export
export function set(decorations, params) {
    const {
        world,
        world: {
            options: { CELL_SIZE, VIEW_BOX, lighting = 'normal' },
            stage: { actionManager },
        },
    } = params;

    if (!(world.app.renderer instanceof Renderer)) {
        return;
    }

    world.decorations = decorations;
    if (world.decorationsContainer) {
        const cancelTree = (node) => {
            if (!node) return;
            actionManager?.cancelActionsForObj?.(node);
            if (Array.isArray(node.children)) {
                node.children.forEach(cancelTree);
            }
        };
        cancelTree(world.decorationsContainer);
        world.decorationsContainer.destroy({
            children: true,
            texture: true,
            baseTexture: false,
        });
    }
    world.decorationsContainer = new Container();
    world.stage.addChild(world.decorationsContainer);

    decorations.forEach((decorationItem) => {
        if (!decorationItem || !decorationItem.decoration) return;
        const wallMask = world.stage.terrainObjects ? world.stage.terrainObjects.wallMask : null;

        if (decorationItem.decoration.type === 'wallGraffiti' && Array.isArray(decorationItem.decoration.graphics)) {
            decorationItem.decoration.graphics.forEach((graphic) => {
                if (!graphic || !graphic.url) return;
                if (graphic.visible && !decorationItem[graphic.visible]) {
                    return;
                }
                const imgUrl = decoImgUrl(graphic.url);

                function _createSprite() {
                    let sprite;
                    if (decorationItem.decoration.tiling) {
                        sprite = TilingSprite.from(imgUrl, {
                            width: decorationItem.width * CELL_SIZE,
                            height: decorationItem.height * CELL_SIZE
                        });
                        sprite.texture.baseTexture.mipmap = false;
                        sprite.tileScale.x = decorationItem.tileScale || 1;
                        sprite.tileScale.y = decorationItem.tileScale || 1;
                    } else {
                        sprite = Sprite.from(imgUrl);
                    }
                    Object.assign(sprite, {
                        anchor: {
                            x: 0.5,
                            y: 0.5,
                        },
                        x: Math.floor((decorationItem.x + (-0.5) + (decorationItem.width / 2))
                            * CELL_SIZE),
                        y: Math.floor((decorationItem.y + (-0.5) + (decorationItem.height / 2))
                            * CELL_SIZE),
                        width: decorationItem.width * CELL_SIZE,
                        height: decorationItem.height * CELL_SIZE,
                        ...(wallMask ? { mask: wallMask } : {}),
                        zIndex: 2,
                    });
                    if (decorationItem.flip) {
                        sprite.scale.x *= -1;
                    }
                    if (decorationItem.rotation) {
                        sprite.rotation = decorationItem.rotation;
                    }
                    if (decorationItem.animation && ANIMATIONS[decorationItem.animation]) {
                        const action = new Repeat(new Sequence(
                            ANIMATIONS[decorationItem.animation].map(step => new Spawn([
                                new AlphaTo(step[0], step[1]),
                            ]))));
                        actionManager.runAction(sprite, action);
                    }
                    return sprite;
                }

                const container = new Container();
                world.decorationsContainer.addChild(container);
                container.alpha = decorationItem.alpha ?? 1;

                const mainSprite = _createSprite();
                mainSprite.parentLayer = world.layers.wallGraffiti;
                if (graphic.color && typeof decorationItem[graphic.color] === 'string' && decorationItem[graphic.color].startsWith('#')) {
                    mainSprite.tint = colorBrightness(
                        parseInt(decorationItem[graphic.color].substr(1), 16),
                        decorationItem.brightness ?? 1);
                }
                container.addChild(mainSprite);

                if (decorationItem.lighting) {
                    const lightingSprite = _createSprite();
                    lightingSprite.parentLayer = world.layers.lighting;
                    container.addChild(lightingSprite);
                }
            });
        }

        if (['landscape', 'wallLandscape'].includes(decorationItem.decoration.type) && decorationItem.decoration.foregroundUrl) {
            let tint = typeof decorationItem.foregroundColor === 'string' && decorationItem.foregroundColor.startsWith('#')
                ? colorBrightness(
                    parseInt(decorationItem.foregroundColor.substr(1), 16),
                    decorationItem.foregroundBrightness ?? 1)
                : 0xffffff;
            if (lighting === 'disabled') {
                tint = multiply(tint, 0.6);
            }
            const sprite = Sprite.from(decoImgUrl(decorationItem.decoration.foregroundUrl));
            Object.assign(sprite, {
                x: -0.5 * CELL_SIZE,
                y: -0.5 * CELL_SIZE,
                width: VIEW_BOX,
                height: VIEW_BOX,
                parentLayer: world.layers.wallGraffiti,
                alpha: decorationItem.foregroundAlpha ?? 1,
                tint,
                ...(wallMask ? { mask: wallMask } : {}),
                zIndex: 1,
            });
            world.decorationsContainer.addChild(sprite);
        }
    });
}
