# Changelog

## v0.0.3

### Inspector & Selection
- **Persistent tracking for moving creeps & power creeps**: Selected objects are now tracked by `_id` rather than fixed tile coordinates, so inspected creeps and power creeps remain visible and live-updating in the right inspector even after stepping off roads, ramparts, containers, or other overlapping structures.
- **Cross-room live tracking**: Both the right inspector cards and the animated selection highlight ring seamlessly follow inspected creeps across room boundaries into neighboring live detailed rooms.

## v0.0.2

### Rendering & Map
- **Zoom-sharp RoomVisual & MapVisual**: Rewrote `RoomVisual` rasterization with viewport-clipped, zoom-adaptive 1:1 physical pixel rendering (and 128px canvas quantization) plus HiDPI-compensated `MapVisual` text rendering so overlays stay crisp at high zoom.
- **Smooth road corners**: Fixed shared-polygon reuse in batched road rendering (`terrainGpu.js`) so every road bend, intersection, and dead-end cap renders with smooth circular arcs.
- **PowerBank animation pacing**: Fixed initial `tickDuration = 0` spawn lock causing 60Hz PowerBank strobe flashing; restored smooth breathing pulse timing across both official MMO and fast private servers.
- **Reliable world map simplified tiles**: Rebuilt `MapLayer` `roomMap2` rendering with official-parity 50×50 RGBA pixel textures, lowered simplified content/label zoom thresholds, increased subscription capacity while skipping out-of-world rooms, added zero-gap `DetailRoom → MapLayer` state seeding + LRU caching, fixed short user ID filtering, and prevented `map-stats` panning starvation / error blackouts.
- **Camera drag & 2.5K/4K FPS stability**: Fixed stale mouse pointer tracking that could lock camera panning, and added adaptive lighting FBO resolution scaling to sustain 60 FPS on high-resolution maximized windows.

### UI & Controls
- **Interactive console HTML dashboards**: Preserved inline `<script>`, `<img onerror>`, `<svg onload>`, `<style onload>`, and full interactive `on*` event handlers in console HTML with official DOM classes (`.console-message`, `.ace_editor`, etc.) and global `angular` / `$` / `jQuery` / `ace` / `fetch` / `XHR` console bridges.
- **Full title-bar dragging for bottom panel**: Drag vertically anywhere along the Script / Console / Memory tab bar to resize (or pull open from collapsed state) without affecting normal tab clicks.
- **All stacked tile objects expanded in blue**: Clicking a tile with overlapping objects now displays all object detail blocks expanded by default with uniform blue headers.
- **Flag repositioning**: Added `CHANGE POSITION` map placement (with colored flag ghost preview) and inline `Room / X / Y` coordinate editing for existing flags.
- **T3 → T2 → T1 & grouped resource sorting**: Sorted store and Market resource lists by T3 / T2 / T1 boost tiers (with tier badges & Market filter support) followed by base minerals, bars, and commodity chains.

## v0.0.1

- Initial release of Screeps Observer (Windows / macOS / Linux).
- Unified world/room WebGL viewport rendering up to 9 live detailed rooms simultaneously at 60 FPS.
- Analytical GPU terrain & official 3-stage lighting pipeline, official top/left/right/bottom UI parity, and official/private server switching via built-in `sproxy://` proxy.
