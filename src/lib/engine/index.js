import './pixi-global';
import * as _PIXI from 'pixi.js';
import _GameRenderer from './lib/GameRenderer';
import _MultiRoomRenderer from './lib/MultiRoomRenderer';

export const GameRenderer = _GameRenderer;
export const MultiRoomRenderer = _MultiRoomRenderer;
export const PIXI = _PIXI;
export default MultiRoomRenderer;
