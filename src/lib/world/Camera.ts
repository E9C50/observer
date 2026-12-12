/**
 * Camera with smooth (exponential) zoom/pan animation.
 * World units: 1 room = 5000. `zoom` = CSS pixels per world unit.
 */
export class Camera {
  x = 0;
  y = 0;
  zoom = 0.04;
  tx = 0;
  ty = 0;
  tzoom = 0.04;
  width = 1;
  height = 1;
  minZoom = 0.0016; // room = 8px
  maxZoom = 2.4; // cell = 240px
  private anchor: { wx: number; wy: number; sx: number; sy: number } | null = null;
  /** velocity for inertial panning, world units per second */
  vx = 0;
  vy = 0;
  version = 0;

  resize(w: number, h: number) {
    this.width = Math.max(1, w);
    this.height = Math.max(1, h);
    this.version++;
  }

  screenToWorld(sx: number, sy: number): [number, number] {
    return [this.x + (sx - this.width / 2) / this.zoom, this.y + (sy - this.height / 2) / this.zoom];
  }

  worldToScreen(wx: number, wy: number): [number, number] {
    return [(wx - this.x) * this.zoom + this.width / 2, (wy - this.y) * this.zoom + this.height / 2];
  }

  clampZoom(z: number) {
    return Math.min(this.maxZoom, Math.max(this.minZoom, z));
  }

  /** zoom by factor keeping the world point under (sx, sy) fixed */
  zoomAt(factor: number, sx: number, sy: number, animate = true) {
    const [wx, wy] = this.screenToWorld(sx, sy);
    this.anchor = { wx, wy, sx, sy };
    this.tzoom = this.clampZoom(this.tzoom * factor);
    this.vx = this.vy = 0;
    if (!animate) {
      this.zoom = this.tzoom;
      this.applyAnchor();
      this.tx = this.x;
      this.ty = this.y;
    }
    this.version++;
  }

  private applyAnchor() {
    if (!this.anchor) return;
    const { wx, wy, sx, sy } = this.anchor;
    this.x = wx - (sx - this.width / 2) / this.zoom;
    this.y = wy - (sy - this.height / 2) / this.zoom;
  }

  /** pan by screen pixels (immediate) */
  panBy(dx: number, dy: number) {
    this.anchor = null;
    this.x -= dx / this.zoom;
    this.y -= dy / this.zoom;
    this.tx = this.x;
    this.ty = this.y;
    this.tzoom = this.zoom;
    this.version++;
  }

  flyTo(wx: number, wy: number, zoom?: number, animate = true) {
    this.anchor = null;
    this.vx = this.vy = 0;
    this.tx = wx;
    this.ty = wy;
    if (zoom !== undefined) this.tzoom = this.clampZoom(zoom);
    if (!animate) {
      this.x = wx;
      this.y = wy;
      this.zoom = this.tzoom;
    }
    this.version++;
  }

  /** advances animation; returns true if the camera moved */
  update(dtMs: number): boolean {
    const dt = Math.min(dtMs, 100) / 1000;
    let moved = false;
    if (this.vx || this.vy) {
      this.x += this.vx * dt;
      this.y += this.vy * dt;
      this.tx = this.x;
      this.ty = this.y;
      const decay = Math.exp(-dt * 5);
      this.vx *= decay;
      this.vy *= decay;
      if (Math.abs(this.vx * this.zoom) < 5 && Math.abs(this.vy * this.zoom) < 5) this.vx = this.vy = 0;
      moved = true;
    }
    const k = 1 - Math.exp(-dt * 14);
    if (Math.abs(this.zoom - this.tzoom) > this.tzoom * 1e-4) {
      // interpolate in log space for perceptually uniform zoom
      const lz = Math.log(this.zoom);
      const ltz = Math.log(this.tzoom);
      this.zoom = Math.exp(lz + (ltz - lz) * k);
      moved = true;
      if (this.anchor) this.applyAnchor();
    } else if (this.zoom !== this.tzoom) {
      this.zoom = this.tzoom;
      if (this.anchor) this.applyAnchor();
      moved = true;
    }
    if (this.anchor) {
      this.tx = this.x;
      this.ty = this.y;
      if (this.zoom === this.tzoom) this.anchor = null;
    } else {
      const ex = this.tx - this.x;
      const ey = this.ty - this.y;
      if (Math.abs(ex) * this.zoom > 0.25 || Math.abs(ey) * this.zoom > 0.25) {
        this.x += ex * k;
        this.y += ey * k;
        moved = true;
      } else if (ex || ey) {
        this.x = this.tx;
        this.y = this.ty;
        moved = true;
      }
    }
    if (moved) this.version++;
    return moved;
  }

  /** visible world rectangle */
  bounds(margin = 0): { x0: number; y0: number; x1: number; y1: number } {
    const hw = this.width / 2 / this.zoom + margin;
    const hh = this.height / 2 / this.zoom + margin;
    return { x0: this.x - hw, y0: this.y - hh, x1: this.x + hw, y1: this.y + hh };
  }
}
