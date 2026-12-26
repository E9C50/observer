# Screeps Observer

**English** | [简体中文](README_ZH.md)

A high-performance, cross-platform client for **Screeps** built with **Tauri 2 + Svelte 5 + TypeScript + PixiJS 7 (WebGL)** for **Windows, macOS, Linux, Android, and iOS**.

While faithfully reproducing the **1:1 visual aesthetic, lighting shaders, and full game pages** of the official Screeps client, Screeps Observer eliminates the split between World Map and Room views—delivering **up to 5×5 (25 rooms) live detailed rendering at 60 FPS**, an **in-client Auto-Layout Planner**, a **Memory Treemap analyzer**, **24-hour Room History Replay**, **dockable split-screen Console & custom shortcut buttons**, **Market Quick Buy / Sell**, **automatic reconnection**, and native **English / 简体中文 / 繁體中文** localization.

---

## Screenshots

> Captured live on the official `screeps.com` (`shard3`) server.

### 1. Unified 5×5 Multi-Room World Viewport (60 FPS) & Enhanced Tile Inspector
No more jumping back and forth between the World Map and individual rooms—pan and zoom seamlessly across a single continuous WebGL canvas rendering up to **5×5 (25 rooms)** in full official detail at a locked **60 FPS** (`1,359 obj`), complete with four-corner room labels and subtle room dividers. Selecting an overlapping tile expands all stacked objects in priority order (`Rampart` + `Storage`), with abbreviated `K / M` hits, one-click `DESTROY THIS STRUCTURE`, and official resource badges grouped from **T3 → T2 → T1**:

![Unified 5x5 multi-room viewport at 60 FPS with enhanced Rampart and Storage inspector](docs/screenshots/01-multiroom-unified.jpg)

### 2. Auto-Layout 1:1 Preview, 24h History Replay & Right-Docked Memory Treemap
Multiple power-user workflows combined cleanly in one viewport:
- **Auto-Layout Preview**: Execute custom JS layout strategies in an isolated sandbox and overlay translucent **1:1 official structure icons** directly on the center room (with RCL 1–8 filter and opacity slider);
- **24-Hour Room History Replay Bar**: Docked along the bottom of the map (moves smoothly with the bottom panel) with scrubbable timeline, distinct step/play controls, and multi-speed playback;
- **Adaptive Inspector Placement**: Automatically docks between the map and the right-side panel when the Console/Memory panel is docked to the right;
- **Memory Treemap (`MAP`)**: Interactive dark-themed ECharts treemap with 2 MB quota bar, top-bar clickable `Memory` breadcrumb navigation, and screen-area-adaptive multi-level block subdivision:

![Auto-Layout 1:1 preview, 24h history replay bar, inspector, and right-docked Memory Treemap](docs/screenshots/02-planner-treemap-replay.jpg)

### 3. 1:1 Official Market Orders, Quick Buy / Sell & Market History
Pixel-faithful recreation of the official Market views—enter a `Target room` to compute live transfer distances and execute one-click **Quick Buy / Sell** orders right from the order book (`10% / 25% / 50% / Max` presets, live credit & energy transfer cost breakdown, and copyable `Game.market.deal(...)` command preview), alongside the complete **Market History** ledger with clickable room links:

![Official Market Resource Orders with Quick Buy dialog and Market History](docs/screenshots/03-market-quick-deal.jpg)

### 4. Mobile Edition (Android & iOS) — Map-First Floating HUD, Draggable Drawers & Touch Controls
Built on the same WebGL engine with full **3× Retina sharpness**, **pinch-zoom & pan**, and a phone-first floating UI:
- **Unified Bottom Floating Dock**: Quick access to **Console (`>_`)**, **Flag**, **Construct**, **24h History Replay** (pure SVG controls), **Auto-Layout Preview**, **1R / 4R / 9R** auto-framing multi-room view switcher, and **Display Options**;
- **Freely Draggable Drawers & 8-Way SVG Move D-Pad**: Drag the top handle to resize Inspector or Console/Memory/Script drawers to any height; flat Creep Inspector with strict **5×10 Body grid** and collapsible 8-way vector Move D-Pad;
- **Compact Mobile Pages & Live `roomMap2` Thumbnails**: Profile & Overview display 3-column real-time room layouts across shards, compact dense Market & Quick Deal sheets, and a unified circular grid-globe Back-to-Map button on every page:

![Mobile edition showcase: 1R Retina room with 24h replay and bottom dock, flat Creep inspector with 8-way SVG D-pad, Profile with live roomMap2 thumbnails, and compact Market page](docs/screenshots/04-mobile-showcase.jpg)

---

## Differences & Enhancements vs. Official Screeps Client

Screeps Observer preserves the official client's visual identity and complete feature set while systematically upgrading multi-room visibility, rendering performance, workflow efficiency, and extensibility:

| Area | Official Screeps Client | Screeps Observer |
| --- | --- | --- |
| **World & Room Viewport** | World Map and Room view are completely separate; only **1 room** can be viewed at a time | **Single continuous WebGL viewport** with smooth inertial pan & zoom; defaults to **3×3 (9 rooms)** and supports up to **5×5 (25 rooms)** in full live detail simultaneously; automatically switches to clean world overview tiles when zoomed out beyond 5×5 |
| **Multi-Room Loading Priority** | Single-room subscription | **Center-outward progressive loading**: the center room gets 0ms priority across terrain, subscriptions, spawning, state updates, and `RoomVisual`s, while outer rings expand smoothly with concurrency limits, hysteresis anti-flicker, and seamless `DetailRoom → MapLayer` handoff |
| **Architecture & Performance** | Heavy Electron/browser shell; 6× 1024px SVGs + offscreen `BlurFilter` per room that drops frames at high DPI or high object counts | **Tauri 2 (Rust) + Svelte 5 + PixiJS 7** native WebView (~3.5 MB installer); **analytic GPU SDF terrain shader** + single `50×50` data texture, whole-room road & creep-part batching, shared single-context 3-pass official lighting pipeline, and a 3.5ms/frame cooperative budget for locked **60 FPS** at 2K/4K |
| **High-Speed Private Servers** | Fixed slow animation interpolation; `< 1s/tick` private servers stutter or skip | Automatically distinguishes real `tickRate` from WebSocket push intervals, delivering **smooth interpolation on `< 1s/tick` fast servers** (down to 0.08s steps) with live WS throttle readouts |
| **Room Auto-Layout Planner** | ❌ Not available | ✅ **Built-in custom JS strategy planner**: isolated Web Worker sandbox (1500ms timeout guard), CodeMirror 6 editor, multi-strategy management, built-in Bunker / Minimal templates; injects terrain, `controller`, `sources`, `mineral`, `terminalNode`, `exits`, `objects`, and constants; supports RCL 1–8 filtering, opacity control, wall-collision markers, and **1:1 translucent official structure previews** |
| **Memory Block Analysis (Treemap)** | ❌ Plain collapsible tree only | ✅ **`MAP` Treemap tab inside the `Memory` panel**: fetches live account `Memory` and renders a dark ECharts Treemap with adaptive screen-area subdivision, 2 MB quota progress bar, top-bar interactive breadcrumb navigation, bounded hover JSON previews, one-click `Watch` jump into `MEM`, plus offline `JSON.stringify(Memory)` paste analysis |
| **Room History Replay** | Short replay window; controls fixed at the top | **Full 24-hour room history replay** (scaled dynamically by server tick rate), 80-chunk LRU cache + background prefetch + `1× / 2× / 4× / 8× / 16×` speeds; bottom-docked bar that follows bottom panel resizing |
| **Console & Panel Docking** | Fixed bottom dock; basic input and history | **Bottom / Left / Right split docking** with persisted splitter ratios (auto-places Inspector between map & panel when right-docked); **entire title bar is draggable**; **Screeps API + live Creep/Flag/PC + deduplicated history autocomplete**, searchable history popup, **custom left-sidebar command shortcut buttons** (reorderable, color-coded, `Shift+Click` to stage), and full interactive HTML console widget support |
| **Inspector & Direct Controls** | Selected creeps lose inspection when moving; no manual D-pad; unordered overlapping tiles | **Persistent `_id` tracking for moving Creeps / Power Creeps** (even across room borders); **8-way Manual Move D-pad**; overlapping tiles sorted **Creep → Rampart → Structures → Flags → Dropped Resources → Tombstones/Ruins** with auto-collapse for tombstones/ruins when > 5 items; tombstones display full prior body & boosts; unowned structures/ramparts retain HP readouts after unclaiming; destroy hostile/unowned structures in own rooms, reposition flags & name inline, continuous construction-site placement, and T3→T2→T1 resource grouping |
| **Market Trading** | Viewing orders requires manually typing `Game.market.deal(...)` in Console | 1:1 official Market & Resource Orders modal enhanced with live `Target room` distance sorting, one-click **`Buy / Sell` Quick Deal** per order row (`10% / 25% / 50% / Max` presets, live energy cost & credit balance verification), and a `+ Place order` dialog |
| **Multi-Server & Network Resilience** | Awkward private-server switching; disconnects or rate limits require manual refresh/re-login | **Centered dual-pane Server Selector & Login** supporting official (`screeps.com` / `Season` / `PTR`) and arbitrary custom private servers (hideable & reorderable); private-server signup with email & **1:1 official Badge Editor** (also editable anytime); built-in Rust `sproxy://` CORS-free proxy & disk cache; **WebSocket auto-reconnect, silent token refresh & sleep-wake recovery**; **per-endpoint official API rate-limit monitor** with a bottom-right warning button linking directly to the 2-hour temporary reset page |
| **Visual Fidelity & Overlays** | Room label only at top-left; `RoomVisual` blurs at high zoom | **Room names in all four corners**; crisp screen-space thin yellow Safe Mode borders in both overview and detail views without covering labels; high-DPI 1:1 dynamic `RoomVisual` resampling; full support for official **custom Badge, World Map, Room Terrain/Decal, and Creep skins**, **Inventory** page, and private-server `welcomeText` announcements |
| **Internationalization (i18n)** | English only | **Native English / 简体中文 / 繁體中文** (1,388 strongly typed keys across every page and dialog), auto-detects OS locale on first launch, instant live switching from Login, Header, or Settings |
| **Mobile (Android & iOS)** | ❌ Desktop / web only | ✅ **Native Tauri 2 Android APK & iOS IPA**: full-bleed map canvas, 3× Retina rendering, pinch-zoom/pan, unified 7-icon bottom dock, `1R / 4R / 9R` multi-room view switcher, freely draggable Inspector & Console/Memory/Script drawers, 8-way SVG Move D-Pad, and compact responsive game pages with live `roomMap2` thumbnails |

---

## Tech Stack

| Layer | Technology | Purpose |
| --- | --- | --- |
| Desktop Shell & Proxy | **Tauri 2 (Rust)** | Native Windows / macOS / Linux window, `sproxy://` CORS-free proxy, disk cache, and external browser links |
| Frontend Framework | **Svelte 5 (Runes) + TypeScript** | Fine-grained reactivity, minimal runtime overhead, strongly typed trilingual i18n dictionary |
| 2D / WebGL Rendering | **PixiJS 7.4 + `@pixi/layers` + modified `@screeps/renderer`** | Single-context multi-room renderer, analytic GPU SDF terrain, and 3-pass official lighting pipeline |
| Code Editor | **CodeMirror 6** | Lightweight Script IDE & Auto-Layout strategy editor with Screeps autocomplete and dark theme |
| Memory Visualization | **ECharts 5 (modular Treemap)** | Screen-area-adaptive drill-down, bounded incremental tooltips, cohesive dark theme |
| Protocol & Local Storage | **Native WebSocket + `pako` + IndexedDB** | `gz:` frame decompression, auto-reconnect, multi-tier caching, and one-click full cache reset |

---

## Downloads & Installation

Download pre-built installers for your platform from [GitHub Releases](https://github.com/E9C50/observer/releases):

- **Windows**: `.msi` or `-setup.exe`
- **macOS (Apple Silicon)**: `_aarch64.dmg`
- **macOS (Intel)**: `_x64.dmg`
- **Linux**: `.deb`, `.AppImage`, or `.rpm`
- **Android (ARM64)**: `_android-arm64.apk`
- **iOS (Unsigned IPA for AltStore / Sideloadly / Xcode)**: `_ios-unsigned.ipa`

---

## Local Development & Build

### Prerequisites
- **Node.js** >= 20 (22 recommended)
- **Rust** >= 1.80 (required for desktop builds)
- **Linux system dependencies** (Ubuntu / Debian):
  ```bash
  sudo apt-get update
  sudo apt-get install -y libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev patchelf libxdo-dev
  ```

### Development Commands
```bash
npm install

# Web frontend only (browser mode with built-in Vite /__proxy/ proxy)
npm run dev

# Full Tauri desktop client in dev mode
npm run tauri:dev
```

### Type Checking & Packaging
```bash
# Full TypeScript & Svelte checks (including trilingual i18n key parity)
npm run check

# Build native installer for the current platform
npm run tauri:build
```

### CI / Automated Releases (GitHub Actions)
- [`.github/workflows/ci.yml`](.github/workflows/ci.yml): Runs `npm run check`, `npm run build`, and `cargo check` on every push to `main` and pull request.
- [`.github/workflows/release.yml`](.github/workflows/release.yml): Pushing a `v*` tag (e.g. `git tag v0.0.18 && git push origin v0.0.18`) or triggering manually builds **Windows**, **macOS (Apple Silicon + Intel built sequentially on a single `macos-latest` runner)**, **Linux**, **Android ARM64 APK**, and **iOS ARM64 unsigned IPA** packages and publishes a GitHub Release.

---

## Credits & License

- The embedded renderer core (`src/lib/engine/`), object metadata and textures (`src/lib/metadata/`, `public/renderer/`, `public/market/`, `public/resources/`), and game constants are adapted from the official open-source [`screeps/renderer`](https://github.com/screeps/renderer) and [`screeps/common`](https://github.com/screeps/common) repositories under their original **ISC License**.
- This project's source code is likewise licensed under the **ISC License**.
