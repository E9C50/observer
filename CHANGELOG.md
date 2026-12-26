# Changelog

## v0.0.18

### Mobile Native Icons & Display Name, Persistent 9-Room Subscriptions & Mobile UX Fixes
- **Mobile App Icons & Spaced Display Name (`src-tauri/icons/android/`, `src-tauri/icons/ios/`, `scripts/patch-mobile-config.mjs`)**:
  - Generated custom native `< · >` vector-crisp Android Adaptive Icons (`#1D2027` background, safe-zone foreground, Material You monochrome, and legacy square/round icons across `mdpi`–`xxxhdpi`) and 18 opaque RGB iOS `AppIcon` sizes up to `1024×1024`.
  - Updated `scripts/patch-mobile-config.mjs` to install custom Android & iOS icons cleanly (removing boilerplate Tauri drawables) and enforce the spaced display name **`Screeps Observer`** in Android `strings.xml` and iOS `Info.plist` (`CFBundleDisplayName` / `CFBundleName`) & Xcode project settings.
- **Persistent 3×3 (9-Room) Mobile Live Subscriptions & Non-Highlighted Grid Switcher (`WorldView.ts`, `MobileHud.svelte`, `config.ts`)**:
  - Always keeps the full 3×3 ring (9 rooms) centered on `centerRoom` loaded and subscribed on mobile regardless of whether the camera is framed to `1R`, `4R`, or `9R`, eliminating blank delays when panning between rooms.
  - Removed the blue active highlight on the bottom dock's `1R / 4R / 9R` button so tapping it strictly cycles framing zoom and button text.
- **Mobile UI & Interaction Fixes (`Login.svelte`, `Profile.svelte`, `Overview.svelte`, `BadgeEditor.svelte`, `badgeSvg.ts`, `ObjectView.svelte`, `CreepBody.svelte`)**:
  - **Login**: Fixed the iOS double-tap `:hover` trap on server items (single tap now switches immediately) and removed the inner server list scrollbar so the list auto-expands to fit all servers.
  - **Profile**: Split Profile loading into concurrent independent per-module async streams (instant 0ms header for self + parallel Seasons Rankings, 7-Col Stats, and Rooms Grid with lightweight skeletons).
  - **Overview**: Grouped the List/Grid view toggle buttons together on the right and restored an inline Back-to-Overview button (`<`) inside the mobile Room Stats detail view.
  - **Badge Editor**: Fixed iOS WebKit oval distortion on circular badge patterns with fixed `44×44` 6×4 mobile grid buttons + `object-fit: contain` + `preserveAspectRatio="xMidYMid meet"`, and stacked mobile hex color inputs so full `#RRGGBB` values are never truncated.
  - **Creep Boosted Body Spacing**: Added clean `2.5px` separation between adjacent boosted body parts on mobile (keeping 50 parts strictly `5×10` with single-line names) and improved desktop boosted part gaps.

## v0.0.17

### Mobile UI Overhaul, High-DPI Rendering Sharpness, Unified Bottom Dock & Live Room Previews
- **Retina Sharpness & Multi-Room View Switcher (`MultiRoomRenderer.js`, `text.js`, `WorldView.ts`, `MapLayer.ts`, `config.ts`)**:
  - Unlocked full native 3x Retina device pixel ratio, WebGL2 mipmaps + 4x anisotropic filtering, 1024px terrain resolution, 2x BitmapFont resolution, and high-res room/flag label rasterization (min 14px) to eliminate blurriness on zoomed-out mobile rooms.
  - Turned the mobile `1R / 4R / 9R` button into an active camera grid-view switcher (`focusRoomGrid`) that automatically zooms and centers 1×1, 2×2, or 3×3 rooms into frame and renders all target rooms simultaneously in full detail.
- **Unified Bottom Dock, Account Popover & Freely Draggable Drawers (`MobileHud.svelte`)**:
  - Replaced the right-edge action rail and info (`i`) button with a single uniform 7-button bottom floating dock ordered left-to-right: **Console (`>_`) → Flag → Construct → 24h History Replay → Auto-Layout Preview → 1R/4R/9R View → Display Options**.
  - Added freely draggable vertical/horizontal resize handles to both the Inspector and Console/Memory/Script drawers, with the floating 8-way Move D-Pad smoothly tracking the Inspector top edge and defaulting to collapsed until tapped.
  - Reordered the Account popover resource strip into a single centered row (`Credits (full comma-separated) | Pixel | CPU Unlock | Access Key`) with consistent icon sizing and vertically centered trilingual (`EN / 简 / 繁`) switchers.
- **Flat Balanced Mobile Inspector & Compact Pages (`ObjectView.svelte`, `StoreView.svelte`, `SignBox.svelte`, `RoomThumbnail.svelte`, `Profile.svelte`, `Market.svelte`, `Login.svelte`)**:
  - Flattened mobile Inspector cards with hairline dividers, fixed Creep right-column Body to strictly 10 dots per row (50 parts = 5×10) while giving maximum width to left metadata, adopted full-width 2-column storage grids, hid redundant mobile Room/MovePad blocks, and fixed Controller `SignBox` button overlap.
  - Upgraded `RoomThumbnail.svelte` to live `roomMap2` WebSocket subscriptions so Profile & Overview rooms display real-time green/red/yellow room layouts in a compact 3-column grid across shards.
  - Tightened mobile density across Profile, Overview, Market (centered vivid hero resource icon inside scoped orders modal), Power Creeps, Inventory, Leaderboard, Messages, Settings, and Login (compact scrollable server list).
- **Cross-Platform Vector SVG Icons (`Game.svelte`, `SideMenu.svelte`, `MobileHud.svelte`, `CreepMovePad.svelte`, `ObjectView.svelte`, `Console.svelte`)**:
  - Replaced all 8-way D-pad arrows, Spawn direction arrows, History Replay controls, Console history triggers, and status glyphs with pure inline SVGs so iOS never turns them into Apple Color Emoji tiles.
  - Unified the Back-to-Map icon across all mobile pages and the SideMenu `World` icon to the circular wireframe grid-globe icon.

## v0.0.16

### Mobile Support (Android ARM64 APK & iOS ARM64 IPA) — Map-First Floating HUD & Touch Drawers
- **Tauri 2 Mobile Native Transport & Packaging (`src-tauri/src/lib.rs`, `src/lib/api/http.ts`, `scripts/patch-mobile-config.mjs`)**:
  - Routed Tauri API requests through a new `proxy_request` IPC command (sharing the same `reqwest` client and disk cache) to avoid iOS WKWebView `WKURLSchemeHandler` POST body issues and Android custom-scheme restrictions; updated `proxify()` to serve `http://sproxy.localhost/` on both Windows and Android.
  - Replaced platform-specific shell launchers in `open_external_url` with cross-platform `tauri-plugin-opener` across Android, iOS, Windows, macOS, and Linux.
  - Added Android (`tauri.android.conf.json`, cleartext private-server `network_security_config.xml`, `adjustResize`) and iOS (`tauri.ios.conf.json`, ATS local/private server support, portrait + landscape orientations) build configs and GitHub Actions release jobs (`_android-arm64.apk` & `_ios-unsigned.ipa`).
- **Full-Screen Map-First Mobile HUD & Slide-Out Drawers (`src/ui/mobile/MobileHud.svelte`, `Game.svelte`, `SideMenu.svelte`)**:
  - 100% full-bleed map canvas with safe-area awareness (`viewport-fit=cover`, `--sat/--sab/--sal/--sar`) and zero fixed desktop header/aside/bottom chrome on phones (desktop layout untouched).
  - Top-left floating pill (Menu + Shard/Room search & camera/overlay popover), top-right floating pill (CPU/Mem micro-bars + Avatar + Account/Resources/Language popover), right-edge vertical action rail (View/Flag/Construct mode switcher, Auto-Layout Preview with Hide Objects, 24h Room History Replay, 1R/4R live detail room cap, Display Options), and bottom-right Console & Inspector triggers.
  - Adaptive drawers (bottom sheets in portrait, right floating panels in landscape) with `visualViewport` soft-keyboard handling, floating 8-way thumb D-pad for selected creeps/Power Creeps, and touch-hardened Console, Memory, Memory Treemap, and Script views.
- **Touch Gestures, WebGL Lifecycle & Mobile Pages Adaptation**:
  - Enhanced `WorldView.ts` with 10px touch tap slop, simultaneous two-finger pinch-zoom + midpoint pan, `webglcontextlost`/`restored` recovery, background ticker pause, and automatic camera offset for the mobile Inspector sheet.
  - Adapted Login, Market (card-based mobile order rows + Quick Deal), Power Creeps (tap-to-inspect bottom action bar with explicit `+1`/`-1` buttons for Preset Simulator & Upgrade), Messages (2-stage list ↔ chat thread), Overview, Profile, Leaderboard, Inventory, Settings, and modals for smartphone screens.

## v0.0.15

### Power Creep Skill Presets Simulator, Official Badge Skins Fix & Layout Preview Hide Objects
- **Power Creep Skill Presets & Quick-Upgrade (`pcPresets.svelte.ts`, `PowerCreeps.svelte`)**: Unlimited-GPL preset build simulator with level scrubber, step ordering, PC binding, and one-click step/batch quick-upgrade.
- **Official Custom Badge Skin Hydration (`session.svelte.ts`, `badgeSvg.ts`)**: Synced active official decoration badge skins across header, map, rooms, and pages.
- **Hide Existing Structures/Units in Room Auto-Layout Preview (`DetailRoom.ts`, `WorldView.ts`, `WorldOverlay.svelte`)**: Added a toggle button to hide existing structures and creeps in the previewed center room while keeping terrain, sources, mineral, and controller visible.

## v0.0.14

### Memory Treemap Block Analysis, Multi-Language Support (EN / 简体中文 / 繁體中文) & Performance Polish
- **Memory Treemap (`MAP` tab in `Memory.svelte`, `MemoryTreemap.svelte`)**:
  - Added a dark-themed ECharts Treemap analyzer right below `MEM` and `SEG` that automatically fetches and decodes the current player's live `Memory` (with optional offline `JSON.stringify(Memory)` paste mode), computes exact O(N) serialized character footprints, and adapts subdivision depth dynamically to viewport area (`Auto` / `Depth 1–3` & `Fine / Normal / Coarse`).
  - Added a 2 MB `RawMemory` quota meter, interactive top-bar breadcrumb navigation (`Memory › rooms › ...`) with one-click `Watch` jump to `MEM`, vivid color-coded Level-1 headers, bounded incremental tooltip preview (`stringifyBounded`), tiny-subtree pruning, and zero-jank Canvas2D rendering.
- **Console / Memory Splitter Drag & UI Polish (`BottomPanel.svelte`, `WorldView.ts`, `Console.svelte`)**:
  - Coalesced panel resize dragging to `requestAnimationFrame` and deferred heavy Treemap & WorldView visibility recalculation until drag release (`ui.panelResizing`) for locked 60 FPS dragging without black flashes.
  - Replaced the Console custom-button settings gear SVG with the crisp symmetric official `cog.svg` vector icon.
- **Full Multi-Language i18n (`English` / `简体中文` / `繁體中文`)**:
  - Added a strongly-typed reactive i18n system (`src/lib/i18n/`, 1,388 keys with compile-time parity across `en`, `zh-CN`, and `zh-TW`) covering all 38 UI views, modals, tooltips, inspector cards, panels, and full-screen pages, with automatic OS language detection and instant live switchers in Login, Header, and Settings.
- **Rewritten `README.md` with Official Server Screenshots**:
  - Documented the complete feature comparison against the official Screeps client and added 6 live screenshots captured from Official `screeps.com` (`shard3`) under `docs/screenshots/`.
- **Single-Runner macOS Release CI**:
  - Merged macOS Apple Silicon (`aarch64`) and Intel (`x86_64`) builds onto a single `macos-latest` runner in `.github/workflows/release.yml` to prevent macOS runner queue cancellations.

## v0.0.13

### Official Structure Icons in Room Auto-Layout Preview & 5×5 World Map Detail Cutoff
- **1:1 official structure graphics in layout preview (`LayoutPreviewLayer.ts`, `engine/index.js`)**:
  - Replaced schematic placeholder silhouettes with the exact bundled official Screeps structure SVGs (`/renderer/*.svg`) multiplicatively tinted with official `userOwnerColor` (`#8fbb93`), covering `extension` (scaling with preview RCL 50/100/200), `tower`, `storage`, `terminal`, `lab`, `link`, `factory`, `nuker`, `extractor`, and `constructedWall`, plus exact official procedural geometries for `spawn`, `powerSpawn`, `observer`, and `container` in official `zIndex` order.
  - Upgraded preview **roads** to a single round-capped official-width (`0.30 * tile`) flat path matching ambient-lit official roads with clean 8-direction joints and zero winding holes.
  - Upgraded preview **ramparts** and **constructed walls** to use the official `getRenderPath` C1-continuous `0.5`-cell rounded SVG path with `paint-order: stroke`, rendering ramparts on a dedicated additive-blended (`BLEND_MODES.ADD`, `alpha ≈ 0.40`) layer matching official `effectsLayer` green shields while keeping preview translucency, drop shadows, and dashed slot outlines clearly distinguishable from real constructed structures.
- **Automatic simplified world map beyond 5×5 (25 rooms) viewport (`WorldView.ts`, `WorldOverlay.svelte`)**:
  - Enforced a viewport-area detail ceiling (`Math.sqrt((width * height) / 25.5)`) in `effectiveMinRoomPx()` so zooming out past 5×5 (25 visible rooms) immediately disables all live per-room detail rendering and falls back to clean simplified map tiles across the whole screen.
  - Eliminated threshold transition lag and skipped spawn/apply/visual/hover updates for rooms queued for removal, and aligned the `25` (5×5) zoom preset button to land cleanly inside the detail threshold.

## v0.0.12

### Room Auto-Layout Planner (Custom JS Strategies & Live Blueprint Preview)
- **Sandboxed JS strategy engine (`src/lib/planner/runner.ts`, `controller.ts`)**: Executes user-authored JavaScript layout strategies off-thread in an isolated Web Worker (with 1500ms timeout protection), providing complete room terrain data (`terrain.raw`, `terrain.grid`, `terrain.buffer`, `get`, `isWall`, `isSwamp`, `isWalkable`, `getRawBuffer`) along with `roomName`, `controller`, `sources`, `mineral`, `terminalNode` / `terminalNodes`, `exits`, `objects`, and `constants`.
- **Distinct translucent shadowed blueprint preview (`LayoutPreviewLayer.ts`)**: Renders planned buildings for the current center room onto a high-resolution offscreen Canvas2D blueprint layer (single GPU quad at 60 FPS) with floating drop shadows, translucent cyan/emerald hologram fills, dashed cell frames, connected dashed roads, translucent rampart shield overlays, and red wall-conflict markers — clearly distinct from real constructed structures.
- **Multi-strategy management & CodeMirror 6 editor (`PlannerModal.svelte`, `strategies.svelte.ts`)**: Create, duplicate, rename, delete, and switch between multiple persisted strategies with live preview in the center room; includes built-in Bunker Distance-Transform & Minimal templates, live opacity slider, RCL 1–8 filter, inline API docs, per-structure counts, wall conflict warnings, and captured `console.log` output.

## v0.0.11

### Right Inspector Ordering, Auto-Collapse & Unclaimed Structure Hits
- **Updated multi-object tile ordering**: Unified object priority across `ObjectView.svelte` and `actions.ts` (`helpers.ts` `objectSortPriority`): Creeps / Power Creeps → Ramparts → Structures (major structures → Roads → Construction Sites) → Flags → Dropped Resources → Tombstones & Ruins.
- **Auto-collapse Tombstones & Ruins on crowded tiles**: When a clicked tile contains more than 5 elements (`> 5`), all Tombstones and Ruins default to collapsed (with creep name / ruined structure type shown in their headers), while higher-priority cards remain expanded.
- **Show Hits on unclaimed/unowned Ramparts & Structures**: Fixed `Hits:` visibility in `ObjectView.svelte` when a room is unclaimed or downgraded and `hitsMax` becomes `0` (or omitted), ensuring remaining HP (e.g. `10.0M / 0`) always stays visible across Ramparts and all other structures.

### Safe Mode Border & Corner Labels
- **Crisp screen-pixel Safe Mode border without overlapping room names**: Bounded the yellow Safe Mode border thickness in `WorldView.ts` (`1–2px` core, `2–4px` subtle glow at all zoom levels) and increased corner room name padding in `MapLayer.ts` so all 4 corner room labels sit cleanly inside the border without overlap.

### 24-Hour Room History Replay
- **24-hour replay range & smooth scrubbing**: Dynamically computed a full 24-hour tick window from real server tick rate, upgraded `RoomHistory.ts` with in-flight chunk deduplication, 80-chunk LRU caching, background next-chunk prefetching, and real chunk timestamps; added debounced scrubbing with stale-seek cancellation and `1× / 2× / 4× / 8× / 16×` live playback speed switching.
- **Distinct Play/Pause vs. time-step controls & bottom docking**: Styled Play/Pause as a primary circular button and rewind/forward step buttons (`−100t`, `−1t`, `+1t`, `+100t`) as outlined stroke-chevron icon buttons; moved the replay bar to the bottom of the map viewport so it tracks Console vertical dragging seamlessly while shifting status/rate-limit pills clear.

## v0.0.10

### Official Custom Badge Skins, Map Skins, Creep Skins & Inventory
- **Custom Badge Skins (`badge` decorations)**: Preserved official custom badge vector structures verbatim in `normalizeBadge()`, fetched owned badge skins from `GET /api/user/decorations/inventory`, and rendered a dedicated **Custom & Skin Badges** section with rarity accents and one-click activation inside the Badge Editor (`BadgeEditor.svelte` / `BadgeModal.svelte`).
- **World Map & Live Room Skins (`wallLandscape`, `floorLandscape`, `landscape`, `wallGraffiti`)**:
  - Added an official-parity Canvas2D world-map decoration compositor (`mapDecorations.ts`) wired into `MapLayer.ts` (`POST /api/game/map-stats` `res.decorations` & `res.stats[room].decorations`) with exact `@screeps/map` HSL tinting and terrain wall/floor masking (single Sprite per decorated room, locked 60 FPS).
  - Fixed live room decoration rendering (`terrain.js`, `terrainGpu.js`, `decorations.js`, `MultiRoomRenderer.js`, `hsl.js`): proxified external decoration textures cleanly to avoid CORS taint, added smooth GPU-terrain <-> custom-SVG-terrain switching, guarded road tinting & HSL brightness clamping, and added 7-day native disk caching for decoration sprites in `sproxy`.
- **Creep & Object Skins (`creep` / `object` decorations)**: Fixed CORS proxying, empty `nameFilter` matching, and animation cleanup on rebuild in `creepDecoration.js` and `objectDecoration.js`; auto-reloads `room-decorations` when skins change or new players enter a live room.
- **Official Inventory Management Page (`Inventory.svelte`)**: Added a dedicated **Inventory** page (accessible from the side menu, top navbar Pixels/CPU Unlock/Access Key bar, and profile dropdown) with category/theme/rarity/search filters, dynamic `decoration.props` configuration (shard/room picker, `nameFilter` tags, colors, brightness, alpha, lighting, animation), and live `activate` / `deactivate` syncing across rooms, world map, and badges.

### Private Server Single-Shard Fix
- **Fix live room details on private servers advertising a custom single shard name**: Private `@screeps/backend` servers (such as `screepsmod-admin-utils` setting `serverData.shards: ["customName"]`) use unsharded WebSocket channels (`room:<room>`, `roomMap2:<room>`, `mapVisual:<uid>`). Updated `session.svelte.ts` (matching official client behavior) to only use shard-prefixed channels on official servers or genuine multi-shard (`shards.length > 1`) private servers.

## v0.0.9

### Automatic Reconnect & Session Recovery
- **Seamless WebSocket auto-reconnect & auto re-authentication**: Synced rotated WebSocket session tokens (`auth ok <token>`) back to the HTTP API, handled `auth failed` and HTTP `401` with single-flight automatic re-authentication and transparent request retry (no manual re-login required after disconnects or private server restarts).
- **Zombie-socket & sleep/wake recovery**: Added handshake/auth timeouts, a 5s sleep-jump/silence watchdog, `online`/`offline`/`focus` hooks, HTTP-triggered instant reconnect, clean room snapshot reset (`resetObjectsForSnapshot`) to prevent ghost creeps, and an interactive reconnect banner with **立即重连** and retry countdown.

### Sub-1s Fast Private Server Smoothing
- **Adaptive room animation timing**: Separated true `tickRate` from actual WebSocket push cadence (`wsUpdateInterval` / `wsTicksPerPush`), removed the `0.25s`/`0.5s` clamp in `DetailRoom` so fast `< 1s/tick` servers animate fluidly down to `0.08s` and throttled `socketUpdateThrottle` servers glide smoothly across the full interval without freezing; tightened inner/outer room update cadence (`35ms` / `70–100ms`) and added WS cadence & `socketUpdateThrottle` details to the `Tick` tooltip.

### Registration Email & Official Badge / Avatar Editor
- **Full 1:1 official Badge SVG engine & editor**: Ported all 24 official Screeps badge shapes, 80-color palette, contrast-aware randomizer, `Shape` (`-100..100`) slider, `Flip` toggle, and Spawn/Creep live previews.
- **Email & Badge picker on Registration**: Added validated Email input and inline Badge/Avatar selector (with Random & Customize) to the private server registration form, automatically applying the selected badge upon sign-in.
- **Change Badge anytime**: Added **Change badge** controls in Account & Settings, Profile (clickable portrait + button), and the Header profile dropdown, with instant client-wide & world-map updates bypassing private-server SVG caching.

## v0.0.8

### Server Welcome Announcement Dialog
- **Official-style `welcomeText` announcement modal (`dlg-world-welcome`)**: Automatically displays the private/custom server's `serverData.welcomeText` announcement popup once per connection with official Screeps styling (`#494949` dialog, `#3f51b5` OK button, Escape/backdrop dismiss).
- **Safe rich HTML, proxied images & clickable links**: Sanitizes announcement HTML safely while preserving rich formatting and scoped `<style>` blocks, proxies relative and `http://` images through `sproxy`, opens external links in the system default browser, and supports `#!/room/...` jump links.
- **Top navbar reopen button**: Adds a subtle announcement icon button in the header whenever the connected server provides `welcomeText`, allowing you to view the announcement again at any time.

## v0.0.7

### Official API Rate-Limit Detection & Temporary Unlock
- **Per-endpoint rate-limit monitoring**: Exposed `X-RateLimit-*` and `Retry-After` headers through the Rust `sproxy` and Vite dev proxy, and added per-endpoint bucket tracking for HTTP `429` and exhausted quotas (`remaining === 0`) so independent endpoint limits (such as `POST game/map-stats` 60/hour) are never falsely cleared by unrelated global requests.
- **Yellow bottom-right rate-limit warning button**: Displays a high-visibility yellow warning button in the bottom-right corner of the map viewport with live reset countdown and per-endpoint hover details whenever rate limiting is triggered. Clicking it opens the official Screeps temporary 2-hour rate-limit removal page (`#!/account/auth-tokens/noratelimit?token=<prefix>`) in the external browser via a cross-platform `open_external_url` Tauri command, and automatically checks recovery when returning to the client window.
- **Rate-limit backoff on map-stats**: `MapLayer` backs off on HTTP `429` instead of retrying every 5 seconds.

### Cache Clearing & Private Server Map Reload Fix
- **Full multi-layer cache invalidation**: Fixed `Clear cache` in Settings so it now destroys live `WorldView` / `MapLayer` sectors and detail rooms, clears in-memory `terrainRepo` (with generation guarding to prevent in-flight fetches from writing stale terrain back), clears cross-shard room thumbnails and badge textures, wipes IndexedDB, and hardens native `proxy-cache` deletion.
- **No stale WebView HTTP cache**: Added `Cache-Control: no-store` on `sproxy` responses and `cache: 'no-store'` on API/badge `fetch()` calls, plus in-memory terrain clearing on disconnect, so updated private server maps reload immediately without restarting.

### Inspector Fixes
- **Power Bank, Deposit, Mineral & Dropped Resources**: Fixed Power Bank `Power` amount reading (`store.power ?? power`), added official `Owner: Power Bank`, added Deposit `Last cooldown` calculation (`ceil(0.001 * harvested^1.2)`) and full deposit/mineral resource names, and fixed dropped non-energy resource amount display.

## v0.0.6

### World Map & Live Room Bug Fixes
- **Clear stale owner badges when rooms lose control**: Fixed `MapLayer` `map-stats` caching so omitted fields (`own`, `safeMode`, `sign`, etc.) are properly cleared instead of carried forward indefinitely; reduced visible map-stats refresh TTL to 30s and added live `syncStatsFromRoomState()` syncing from active detailed rooms.
- **Fix live controller badge leak & expired reservations**: Fixed `userBadge.js` throwing away `GameObject.scope` so old player badges are destroyed immediately when a live controller loses control or changes owner, and ignored expired `reservation` entries (`endTime <= gameTime`) in the room sidebar.

### Inspector, Building, Power Creeps & Market UX
- **Destroy Structure button in right inspector (including hostile & unowned structures)**: Any destructible structure inside a room you control (your own structures, unowned roads/walls/containers, and leftover hostile structures, excluding indestructible border walls) now shows a **Destroy this structure** button with hostile-creep guard and inline Confirm/Cancel.
- **Continuous construction site placement**: Placing a construction site now stays in Construct mode with the Construct panel open so you can place multiple sites continuously (right-click, `Esc`, or click the toolbar button to exit).
- **Power Creeps total level & Delete button**: Fixed SVG paint order so the level number renders crisply inside the Operator icon, added a clear `Lvl N` total-level badge on every Power Creep card, fixed `isSpawned()` detection for unspawned Power Creeps, and made the **Delete** button always visible next to `Upgrade` (with official spawned-creep guard and inline confirmation / 24h cancel support).
- **Streamlined Market quick deal**: Non-intershard orders now require entering a valid `Target room` to calculate `Range` before enabling quick `Buy` / `Sell`, and the Quick Deal modal directly uses that target room without a redundant room picker.

## v0.0.5

### Official Market Parity & Quick Trading
- **Exact official Market catalog & animated SVGs**: Bundled all 110 official Screeps Market vector SVGs (`public/market/`), including animated hover assets (`*-a.svg`), glowing account resources (`Cpu Unlock`, `Pixel`, `Access Key`, `Token`), and lab boost constellations; automatically hides the shard selector on single-shard servers matching official `ShardSelectorComponent`.
- **Official Resource Trade Detail Modal (`app-dlg-resource-orders`)**: Rebuilt the resource order book as the official centered translucent modal dialog with animated/constellation resource hero, official `Refresh` & shard selector bar, `Target room:` input with live sortable `Range` column, and pill-row `Selling` / `Buying` / `Price history` tables.
- **Quick Deal (`Buy` / `Sell`) & `+ Place order`**: Added one-click `Buy`/`Sell` action buttons on every order row and a `+ Place order` button in the dialog header, featuring quick percentage amount buttons (`10%`/`25%`/`50%`/`Max`), nearest-first terminal room sorting, live transfer energy cost & credit balance validation, and `Game.market.deal(...)` / `Game.market.createOrder(...)` console execution with copyable command preview.

### 1:1 Official UI Parity Across All Pages
- **Overview & Player Profile**: Rebuilt [Overview.svelte](src/ui/pages/Overview.svelte) and [Profile.svelte](src/ui/pages/Profile.svelte) directly against official templates (`overview.html`, `overview-room.html`, `profile.html`, `profile-stats.html`), adding cross-shard [RoomThumbnail.svelte](src/ui/pages/RoomThumbnail.svelte), official 70×70 [Punchcard.svelte](src/ui/pages/Punchcard.svelte), and 7-column [ProfileStatsStrip.svelte](src/ui/pages/ProfileStatsStrip.svelte).
- **Leaderboard, Power Creeps & Messages**: Rebuilt [Leaderboard.svelte](src/ui/pages/Leaderboard.svelte) (World & Power rankings), [PowerCreeps.svelte](src/ui/pages/PowerCreeps.svelte) (with all 19 bundled official skill SVGs, `lock.svg`, and `bg2.png`), and [Messages.svelte](src/ui/pages/Messages.svelte) to match the official client.
- **Centered Login & Customizable Server List**: Redesigned [Login.svelte](src/ui/Login.svelte) with a centered two-column launcher layout, hide/unhide controls for unused servers (including built-in `PTR` and `Season`), and persisted drag-and-drop / `↑`/`↓` custom server ordering.

### Map, Icons & Inspector Polish
- **Default start on first controlled room**: Opening the map for the first time now automatically locates and centers on your first controlled room (falling back to `worldStartRoom` / last room if none).
- **Official resource PNGs & Tombstone details**: Bundled all 85 official Screeps CDN resource PNGs (`public/resources/`, including `ops`) and added full pre-death Creep body parts (with boost colors) and PowerCreep skills display when inspecting Tombstones.
- **Map overlays & UX fixes**: Added yellow Safe Mode room borders in both simplified map and live detailed room views, displayed room labels in all 4 room corners, moved the Flag name input inline into the flag color popup (no modal prompt), and repositioned the right aside collapse toggle to prevent overlap with the Console History popover.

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
