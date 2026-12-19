import { Sprite, Container } from 'pixi.js';
import { AlphaTo, Spawn, Repeat, Sequence } from '../actions';
import { ANIMATIONS } from '../decorations';
import { colorBrightness } from '../utils/hsl';
import { proxify } from '../../../api/http';

function decoImgUrl(url) {
    return typeof url === 'string' && /^https?:\/\//i.test(url) ? proxify(url) : url;
}

export default (params) => {
    const {
        logger,
        stage: { actionManager },
        rootContainer,
        id: objectId = 'object',
        scope,
        state,
        payload: {
            parentId,
            id = objectId,
        } = {},
        world: {
            decorations = [],
            layers,
        },
    } = params;
    const parent = parentId ? scope[parentId] : rootContainer;
    if (!parent) {
        logger.warn('No parent available with id', parentId);
        return;
    }

    if (scope[id]) {
        scope[id].forEach((c) => {
            actionManager?.cancelActionsForObj?.(c);
            c.destroy({ children: true });
        });
        delete scope[id];
    }

    scope[id] = [];

    decorations.forEach((i) => {
        if (!i || !i.decoration || i.decoration.type !== 'creep' || state.user !== `${i.user}` || state.spawning) {
            return;
        }
        const filterStr = typeof i.nameFilter === 'string' ? i.nameFilter : '';
        const creepName = typeof state.name === 'string' ? state.name : '';
        const isNameFilter = filterStr === '' ? true : filterStr.split(/!SEP!/).some(str => creepName.includes(str));
        if ((!i.exclude && !isNameFilter) ||
            (i.exclude && isNameFilter)) {
            return;
        }

        const container = new Container();
        scope[id].push(container);
        if (i.syncRotate) {
            parent.addChild(container);
        } else {
            rootContainer.addChildAt(container, 0);
        }

        const graphics = Array.isArray(i.decoration.graphics) ? i.decoration.graphics : [];
        graphics.forEach((graphic) => {
            if (!graphic || !graphic.url) return;
            const sprite = Sprite.from(decoImgUrl(graphic.url));
            Object.assign(sprite, {
                // blendMode: i.lighting ? 1 : 0,
                width: i.width,
                height: i.height,
                anchor: { x: 0.5, y: 0.5 },
                ...(i.position !== 'below' && { parentLayer: layers.effects }),
                zIndex: 1,
            });
            if (i[graphic.alpha] !== undefined) {
                sprite.alpha = i[graphic.alpha];
            }
            if (graphic.color && typeof i[graphic.color] === 'string' && i[graphic.color].startsWith('#')) {
                sprite.tint = colorBrightness(parseInt(i[graphic.color].substring(1), 16),
                    i.brightness ?? 1);
            }
            if (i.flip) {
                sprite.scale.y *= -1;
            }
            container.addChild(sprite);
        });

        if (i.lighting) {
            graphics.forEach((graphic) => {
                if (!graphic || !graphic.url) return;
                const lighting = Sprite.from(decoImgUrl(graphic.url));
                Object.assign(lighting, {
                    width: i.width,
                    height: i.height,
                    anchor: { x: 0.5, y: 0.5 },
                    parentLayer: layers.lighting,
                });
                if (i[graphic.alpha] !== undefined) {
                    lighting.alpha = i[graphic.alpha];
                }
                if (i.flip) {
                    lighting.scale.y *= -1;
                }
                container.addChild(lighting);
            });
        }
        if (i.animation && ANIMATIONS[i.animation]) {
            const action = new Repeat(new Sequence(
                ANIMATIONS[i.animation].map(step => new Spawn([
                    new AlphaTo(step[0], step[1]),
                ]))));
            actionManager.runAction(container, action);
        }
    });
};
