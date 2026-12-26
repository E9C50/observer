/**
 * Created by vedi on 22/08/2017.
 */

import { Text, MIPMAP_MODES } from 'pixi.js';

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

    const { app: { stage, renderer } } = world;
    const baseFontSize = Math.max(1, Number(safeStyle.fontSize) || 12);
    const baseStroke = Number(safeStyle.strokeThickness) || 0;
    const textResolution = Math.min(3, Math.max(2, (renderer && renderer.resolution) || window.devicePixelRatio || 2));

    const text = object(
        { world, logger, payload, ...otherParams },
        Text,
        [parsedText, safeStyle]
    );
    text.resolution = textResolution;

    // [multi-room fork] Keep text razor-sharp across all zoom levels (especially zoomed-out
    // mobile retina views) by rasterizing at high resolution and preserving exact world-unit scale.
    const applyRaster = (s) => {
        const clampedS = Math.max(0.01, s || 0.08);
        const targetSize = Math.max(14, Math.min(96, baseFontSize * clampedS));
        text.style.fontSize = targetSize;
        text.style.strokeThickness = baseStroke * (targetSize / baseFontSize);
        const worldScale = baseFontSize / targetSize;
        text.scale.set(worldScale);
        if (text.texture && text.texture.baseTexture) {
            text.texture.baseTexture.mipmap = MIPMAP_MODES.ON;
        }
        return clampedS;
    };

    let rasterScale = applyRaster(stage.scale.x || 1);

    actionHelper.addTickerHandler(text, () => {
        if (!text.worldVisible) return;
        const s = stage.scale.x || 1;
        // Re-rasterize only when zoom diverges >18% from last rasterized size
        if (!rasterScale || Math.abs(s - rasterScale) / rasterScale > 0.18) {
            rasterScale = applyRaster(s);
        }
    }, world.app.ticker);

    return text;
};
