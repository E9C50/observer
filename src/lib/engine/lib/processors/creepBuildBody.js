/**
 * Created by vedi on 19/03/2017.
 */

import { Graphics, Sprite, Assets } from 'pixi.js';

const maxParts = 50;
const ANGLE_SHIFT = -Math.PI / 2;
const PART_ANGLE = (2 * Math.PI) / maxParts / 2;
const MAX_PART_HITS = 100.0;
const RADIUS = 50;
const LINE_WIDTH = 18;
const BODY_PARTS = {
    move: {
        color: 0xaab7c5,
        order: 0,
        backSide: true,
    },
    work: {
        color: 0xfde574,
        order: 1,
    },
    carry: {
        color: 0x666666,
        order: 6,
    },
    attack: {
        color: 0xf72e41,
        order: 2,
    },
    ranged_attack: {
        color: 0x7fa7e5,
        order: 3,
    },
    heal: {
        color: 0x56cf5e,
        order: 4,
    },
    claim: {
        color: 0xb99cfb,
        order: 5,
    },
};

function mulSelfColor(c) {
    const r = (c >> 16) & 255;
    const g = (c >> 8) & 255;
    const b = c & 255;
    return (Math.round((r * r) / 255) << 16) | (Math.round((g * g) / 255) << 8) | Math.round((b * b) / 255);
}

function createToughSprite(parent, bodySprites) {
    const toughSprite = new Sprite(Assets.get('tough'));
    toughSprite.width = 120;
    toughSprite.height = 120;
    toughSprite.anchor.x = 0.5;
    toughSprite.anchor.y = 0.5;
    parent.addChild(toughSprite);
    bodySprites.push(toughSprite);
    return toughSprite;
}

/**
 * Allow supporting body: { "0": { ... } }
 */
function safeBody(body) {
    if (Array.isArray(body)) {
        return body;
    }

    return Object.keys(body).sort().map(idx => body[idx]);
}

export default ({
    logger,
    rootContainer,
    scope,
    stage,
    state,
    payload: {
        parentId,
    } = {},
}) => {
    const parent = parentId ? scope[parentId] : rootContainer;
    if (!parent) {
        logger.warn('No parent available with id', parentId);
        return;
    }

    if (scope.bodySprites) {
        scope.bodySprites.forEach((bodySprite) => {
            parent.removeChild(bodySprite);
            if (!bodySprite.destroyed) bodySprite.destroy();
        });
        scope.bodySprites.length = 0;
    } else {
        scope.bodySprites = [];
    }

    const { body } = state;
    const parts = safeBody(body);

    const filteredBody = parts.filter(({ type, hits }) =>
        type !== 'tough' && type !== 'carry' && hits > 0);

    const bodyTransformed = Object.values(filteredBody.reduce((result, { type, hits }) => {
        const bodyPart = result[type];
        if (bodyPart) {
            bodyPart.hits += hits;
        } else {
            result[type] = { type, hits };
        }
        return result;
    }, {}));

    bodyTransformed.sort((a, b) => a.hits - b.hits);

    let frontAngle = 0;
    let backAngle = Math.PI;

    // [multi-room fork] Batch all creep body-part arcs into ONE single Graphics
    // instead of 6-10 separate Graphics per creep (~8x fewer display objects in combat).
    if (bodyTransformed.length > 0) {
        const g = new Graphics();
        const arcR = RADIUS - (LINE_WIDTH / 2);
        bodyTransformed.forEach((bodyItem) => {
            const bodyPart = BODY_PARTS[bodyItem.type];
            if (bodyPart) {
                const { backSide, color } = bodyPart;
                const startAngle = backSide ? backAngle : frontAngle;
                const angle = PART_ANGLE * (bodyItem.hits / MAX_PART_HITS);
                const strokeColor = mulSelfColor(color);
                g.lineStyle(LINE_WIDTH, strokeColor, 1);
                g.moveTo(Math.cos(ANGLE_SHIFT + startAngle) * arcR, Math.sin(ANGLE_SHIFT + startAngle) * arcR);
                g.arc(0, 0, arcR, ANGLE_SHIFT + startAngle, ANGLE_SHIFT + startAngle + angle, false);
                g.moveTo(Math.cos(ANGLE_SHIFT - startAngle) * arcR, Math.sin(ANGLE_SHIFT - startAngle) * arcR);
                g.arc(0, 0, arcR, ANGLE_SHIFT - startAngle, ANGLE_SHIFT - (startAngle + angle), true);
                if (backSide) {
                    backAngle += angle;
                } else {
                    frontAngle += angle;
                }
            } else {
                logger.warn(`Unsupported type ${bodyItem.type}`);
            }
        });
        parent.addChild(g);
        scope.bodySprites.push(g);
    }

    if (parts.some(({ type, hits }) => type === 'tough' && hits > 0)) {
        createToughSprite(parent, scope.bodySprites);
    }
};
