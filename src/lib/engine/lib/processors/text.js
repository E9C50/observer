/**
 * Created by vedi on 22/08/2017.
 */

import { Text } from 'pixi.js';

import object from './object';
import actionHelper from '../utils/actionHelper';

export default (params) => {
    const {
        world,
        logger,
        payload: { text: textPayload = '?', style: stylePayload, ...payload } = {},
        ...otherParams
    } = params;
    const parsedText = actionHelper.parseExpression(textPayload, params);
    const parsedStyle = actionHelper.parseExpression(stylePayload, params) || {};
    
    // Ensure style has safe default values for PixiJS v7
    const safeStyle = {
        fill: '#ffffff', // Default text color
        fontSize: 12,
        ...parsedStyle
    };
    
    // Validate color properties in the style
    if (safeStyle.fill !== undefined && typeof safeStyle.fill === 'number') {
        safeStyle.fill = Math.min(0xFFFFFF, Math.max(0, Math.floor(safeStyle.fill)));
    }
    if (safeStyle.stroke !== undefined && typeof safeStyle.stroke === 'number') {
        safeStyle.stroke = Math.min(0xFFFFFF, Math.max(0, Math.floor(safeStyle.stroke)));
    }
    
    const { app: { stage } } = world;

    const text = object(
        { world, logger, payload, ...otherParams },
        Text,
        [parsedText, safeStyle]
    );

    // [multi-room fork] Keep text crisp at current zoom without re-rasterizing on reveal
    // or on every single frame during smooth camera zoom animations.
    let rasterScale = stage.scale.x || 1;
    const initSize = Math.max(6, Math.min(96, safeStyle.fontSize * rasterScale));
    text.style.fontSize = initSize;
    text.style.strokeThickness = (safeStyle.strokeThickness || 0) * (initSize / safeStyle.fontSize);
    text.scale.set(1 / rasterScale);

    actionHelper.addTickerHandler(text, () => {
        if (!text.worldVisible) return;
        const s = stage.scale.x || 1;
        // Re-rasterize only when zoom diverges >18% from last rasterized size
        if (!rasterScale || Math.abs(s - rasterScale) / rasterScale > 0.18) {
            rasterScale = s;
            const targetSize = Math.max(6, Math.min(96, safeStyle.fontSize * s));
            text.style.fontSize = targetSize;
            text.style.strokeThickness = (safeStyle.strokeThickness || 0) * (targetSize / safeStyle.fontSize);
            const inv = 1 / rasterScale;
            text.scale.x = inv;
            text.scale.y = inv;
        }
    }, world.app.ticker);

    return text;
};
