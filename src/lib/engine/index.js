import './pixi-global';
import * as _PIXI from 'pixi.js';
import _GameRenderer from './lib/GameRenderer';
import _MultiRoomRenderer from './lib/MultiRoomRenderer';
import { getRenderPath as _getRenderPath } from './lib/pathHelper';

export const GameRenderer = _GameRenderer;
export const MultiRoomRenderer = _MultiRoomRenderer;
export const getRenderPath = _getRenderPath;
export const PIXI = _PIXI;
export default MultiRoomRenderer;
