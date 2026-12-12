# Changelog

## v0.0.4

### Official Page Parity & Power Creeps Manager
- **Official Screeps visual parity across all full-screen pages**: Redesigned **Overview**, **Leaderboard**, **Account & Settings**, **Market**, and **Messages** to match official Screeps styling (`#1b1b1b` canvas, centered `.header-jumbotron` with floating `#3f51b5` back FAB, `#222` cards, and official GCL/GPL progress rings).
- **New Player Profile page**: Added [Profile.svelte](src/ui/pages/Profile.svelte) with badge portrait, GCL & GPL rings, 7-column 1h/24h/7d stats strip, account summary, and clickable controlled rooms; clicking any player name in Leaderboard or the map inspector opens their profile.
- **New Power Creeps (PC) Management page**: Added [PowerCreeps.svelte](src/ui/pages/PowerCreeps.svelte) supporting Operator creation, inline renaming, 24h deletion / cancellation, Power Experimentation mode, clickable spawned room jump, and a full 19-power interactive upgrade tree with official `powersAreValid` validation.
- **Official Screeps desktop & web icon**: Replaced all desktop (`PNG` / `ICO` / `ICNS` / Store logos) and favicon icons with the official Screeps `< ▪ >` icon design.

### Multi-Room Performance (Up to 5×5 = 25 Live Rooms)
- **4×4 (16) & 5×5 (25) live detailed rooms**: Raised simultaneous detailed room limit up to 25 with quick `1 / 9 / 16 / 25` zoom presets, adaptive detail zoom thresholds, and graceful fallback to simplified map tiles if a server enforces a lower subscription cap.
- **Center-out progressive loading & real-time center room priority**: Added high-priority center-room terrain fetching, center-first creation gating with outward ring-by-ring expansion (≤2 concurrent outer loads), and 0ms-throttle real-time updates for the viewport center room across spawn, state apply, and `RoomVisual` passes.

### Right Inspector & Controls
- **Official resource badges & `K`/`M` Hits formatting**: Rendered store/mineral/lab/market resources as official Screeps icons & colored pill tags (`ResourceBadge`), and shortened Rampart, Wall, Road, Creep, PowerCreep, and structure `Hits` using the official `K`/`M`/`B` `round` filter (with exact values on hover).
- **Manual Creep / PowerCreep movement D-pad**: Added an 8-directional keypad below owned Creep/PowerCreep details to queue a next-tick `.move(dir)` override, with terrain wall dimming and queued direction feedback.
- **Official PowerCreep skills list & single-row Flag colors**: Styled inspected PowerCreep powers with official crimson/gold SVG icons, 5-pip level bars, and live cooldowns; aligned all 10 Flag color swatches on a single non-wrapping row; removed the redundant World Map block from the right aside.

### Console Upgrades & Split-Screen Docking
- **Console autocomplete & deduplicated history list**: Added real-time Screeps API / member / live room-creep-flag-PC / history autocomplete (`Tab`, `↑/↓`, `Ctrl+Space`, `Esc`) plus automatic history deduplication (up to 100 entries) with a searchable History (`⏱`) popover (insert, immediate run, delete, clear).
- **Custom console command buttons**: Added configurable one-click command buttons directly below the left console toolbar icons, with full count (0–20), label, command, order, and accent color editing in Settings.
- **Bottom / Left / Right split docking**: Added dock position toggles on the console tab bar with free horizontal drag-to-resize split ratio (persisted across sessions). In right-dock mode, the room details aside stays cleanly positioned between the map and the right-docked console.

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
