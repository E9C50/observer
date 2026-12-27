# Screeps Observer — architecture notes (for contributors)

Stack: **Tauri 2** (Rust shell) + **Svelte 5** (runes) + **TypeScript** + **PixiJS 7.4** with a fork of the
official open-source renderer (`@screeps/renderer`, ISC) in `src/lib/engine` and its metadata in `src/lib/metadata`.

## Directory map
```
src-tauri/                 Rust shell. `sproxy://` URI scheme = HTTP proxy to any Screeps server (no CORS) + disk cache
src/lib/api/http.ts        proxify(url), httpRequest()  — ALWAYS use these (or ScreepsApi) for server HTTP
src/lib/api/api.ts         ScreepsApi: typed REST endpoints (get/post/req helpers)
src/lib/api/socket.ts      ScreepsSocket: websocket, gzip, ref-counted subscribe(channel, fn) -> unsubscribe()
src/lib/api/socketTransport.ts  Selects WebKit or the macOS private-server transport
src/lib/state/config.ts    ServerConfig, Settings (persisted in localStorage)
src/lib/state/session.svelte.ts  `session` singleton: api, socket, user, shard, gameTime, cpu, consoleLines, settings ...
src/lib/state/ui.svelte.ts `ui` singleton: page, mode, selection (selectedRoom/X/Y/Id, tileObjects), roomTick, world ...
src/lib/game/*             RoomState (diff merge), rooms (coords), terrain repo, format helpers/constants
src/lib/world/*            WorldView (camera, LOD, detail rooms), MapLayer, DetailRoom, RoomVisuals
src/ui/*.svelte            Shell: Game, Header, SideMenu, WorldCanvas, WorldOverlay, Toast; actions.ts = game actions
src/ui/aside/**            Right room panel (210px) — room info + object inspector
src/ui/panel/**            Bottom panel — Console / Memory / Script tabs
src/ui/pages/**            Full pages — Overview, Leaderboard, Messages, Market, Settings
```

## Key APIs
* `session.api` (ScreepsApi | null) — e.g. `session.api.memory(path, session.shard ?? undefined)`.
  Always pass `session.shard ?? undefined` for shard-aware endpoints (null on private servers).
* `session.socket.subscribe(channel, handler)` returns an unsubscribe function. Call it in `onDestroy`/`$effect` cleanup.
  Channel names: `user:${session.userId}/console`, `user:${id}/code`, `user:${id}/memory/${shard ? shard + '/' : ''}${path}`,
  `room:${shard ? shard + '/' : ''}${room}` (use `session.roomChannel(room)`).
* `session.settings` is reactive; call `session.saveSettings()` after changing it.
* `session.consoleLines` (reactive array of ConsoleLine), `session.execConsole(expr)`, `session.clearConsole()`.
* `ui.world` (WorldView | null): `getRoomState(room)` → `RoomState` (objects Map, users, flags, gameTime, controller()) for
  rooms rendered in detail; `goToRoom(room, {x, y, roomPx})`; `getRoomStats(room)` for map-stats; `detailList()`.
* `ui.roomTick` increments on every detailed-room update → read it inside `$derived` to refresh.
* Selection: `ui.selectedRoom`, `ui.selectedX/Y`, `ui.selectedId`, `ui.tileObjects`; helpers in `src/ui/actions.ts`
  (`selectTile`, `selectObject`, `clearSelection`, and object actions `removeFlag`, `destroyStructure`, `suicideCreep`, ...).
* `ui.showToast(text, 'info'|'error')`.
* Formatting/constants: `src/lib/game/format.ts` (BODYPART_COLORS, FLAG_COLORS, CONTROLLER_STRUCTURES, fmtNum, gclLevel ...).
* Memory/segment data may be returned as `"gz:<base64>"` — decode with `pako.ungzip(Uint8Array, {to:'string'})` then JSON.parse.

## Private WebSockets on macOS

The Tauri macOS build sends a private server's explicit `ws://` connection through
`src-tauri/src/private_socket.rs`. WebKit can reject the handshake with ATS error
`-1022` even when HTTP login through the Rust proxy succeeds. Only the Screeps
`/socket/websocket` endpoint is accepted, including deployments behind a path prefix.
The transport connects directly and carries plain text, so prefer HTTPS whenever
the server supports it. Secure sockets always use the browser's WebSocket API.
The code never retries a failed secure connection over plain text.

Run `cargo test --manifest-path src-tauri/Cargo.toml --lib private_socket` on macOS
to test the transport with a loopback server. Use `npm run tauri:dev` to exercise
the client with a private server and check that subscriptions resume after reconnect.

## Style
Match the official client (see `src/styles/theme.css` for tokens): legacy flat greys for the room UI
(aside #2d2d2d, block headers #3d3d3d 10px uppercase bold #aaa, labels bold #666, values #aaa, console #2b2b2b,
tabs bar #444 30px, active tab #999 with #222 text), and the modern "--ui" palette (#191B21, cards #22242D, accent #5973FF,
primary #3F44CA, text rgba(236,239,255,.8)) for full pages/menus. Fonts: Roboto; code: Monaco/Menlo/Consolas 12px.
Use global classes from theme.css: `.btn`, `.btn.primary`, `.btn.small`, `.btn.flat`, `.btn.danger`, `.label`, `.value`, `.muted`.

## Development & Verification
* Browser dev server: `npm run dev` (proxies HTTP requests via `/__proxy/`).
* Desktop dev mode: `npm run tauri:dev`.
* Type-check: `npm run check`; production frontend build: `npm run build`.
* Desktop bundle build: `npm run tauri:build`.
* Optional frame profiler: set `SCREEPS_PERF=1` when launching the desktop binary to log per-frame timing summaries.
