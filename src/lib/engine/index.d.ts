import type * as PIXI from 'pixi.js';

export class MultiRoomRenderer {
  constructor(options: { worldConfigs: any; resourceMap: Record<string, string>; logger?: any });
  static compileMetadata(metadata: any): void;
  static isWebGLSupported(): boolean;
  app: PIXI.Application;
  camera: PIXI.Container;
  mapRoot: PIXI.Container;
  roomsRoot: PIXI.Container;
  overlayRoot: PIXI.Container;
  layers: Record<string, any>;
  rooms: Map<string, any>;
  actionManager: any;
  init(element: HTMLElement, opts?: { backgroundColor?: number; maxFPS?: number; resolution?: number }): Promise<void>;
  onFrame(fn: (deltaMS: number) => void): () => void;
  createRoom(roomName: string, ox: number, oy: number, extraOptions?: Record<string, any>): Promise<any>;
  removeRoom(roomName: string): void;
  setDecorations(items: any[]): void;
  setRoomDecorations(roomName: string, items: any[]): void;
  readonly metrics: { fps: number; maxMs: number; rooms: number; objects: number; actions: number };
  resize(width: number, height: number): void;
  release(): void;
}

export class GameRenderer {
  static compileMetadata(metadata: any): void;
}

export function getRenderPath(
  worldOptions: { ROOM_SIZE: number },
  objectsArray: Array<Array<{ x: number; y: number; type?: string }>>,
  filter: (obj: any) => boolean,
  prevMd5?: string | null,
  diagonalConnect?: boolean,
): { md5: string; result: string | false | null };

export const PIXI: typeof import('pixi.js');
export default MultiRoomRenderer;
