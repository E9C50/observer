# Screeps Observer

一个基于 **Tauri 2 + Svelte 5 + TypeScript + PixiJS 7 (WebGL)** 复刻并增强的跨平台 **Screeps** 游戏桌面客户端，支持 **Windows / macOS / Linux**。

## 核心特性

1. **与官方一致的视觉质感、Shader 效果与完整功能**
   - 移植并深度改造官方开源渲染引擎 [`@screeps/renderer`](https://github.com/screeps/renderer)（ISC 协议）及其完整对象元数据与 SVG/PNG 材质资源，结合解析式 GPU 地形 Shader 精确还原官方三段式 WebGL 光照管线（`MULTIPLY` 混合 + `SCREEN` 点光源 + 墙体 3D 浮雕内高光与高斯阴影 + `noise1` 岩石凹凸 + 动态沼泽纹理 + 道路自动连通）、Creep 身体部件与动作光束、对话气泡、`RoomVisual` 与 `MapVisual`。
   - 顶栏、左侧导航/画布工具栏、右侧 `210px` 检视侧边栏（房间信息、对象高亮面板、建造面板、显示选项弹窗）及底部编辑区（Script / Console / Memory）全面对齐官方样式规范与图标。
   - 完整游戏功能：对象检视与交互（Suicide / Destroy / Unclaim / Safe Mode / Rampart Public / Notify / Flag 配色管理）、建筑工地放置（按 RCL 显示剩余配额）、旗帜放置、房间历史回放（History Scrubber）、内置 CodeMirror 6 代码编辑器（Screeps 全局与常量自动补全、分支管理、远端更新同步）、实时 Console（安全 HTML 白名单渲染、命令历史、过滤）、Memory 树（gzip 解压、WebSocket 实时订阅、在线编辑与删除、Segments 0–99）。

2. **官方与第三方私服自由切换**
   - 内置官方服（`screeps.com` / `Season` / `PTR`），支持官方 Auth Token 与账号密码登录，并支持一键添加、探测、保存任意第三方私有服务器（兼容 `screepsmod-auth` 密码登录与注册、可选 `X-Server-Password` 服务器密码）。
   - Rust 侧通过自定义 `sproxy://` 协议代理全部 HTTP 请求，彻底规避桌面端与浏览器 WebGL 跨域（CORS）限制，并内置本地磁盘缓存（地形与徽章）和前端 IndexedDB 地形缓存。

3. **统一大地图与多房间同步详情（最多 9 房间）**
   - 取消传统“房间视图 / 世界地图视图”割裂切换：整个世界渲染在单一连续 WebGL 视口中，支持无级惯性缩放与平移。
   - **动态 LOD 调度（1–9 房间）**：当房间在屏幕上的尺寸达到阈值（默认 `220px`，可在设置中调整）时，自动挑选距视口中心最近的最多 9 个房间加载官方 WebGL 全细节渲染与实时 `room:` 订阅；9 个房间以外以及缩放较远时以客户端渲染的地形扇区（8×8 房间合批纹理）+ `roomMap2` 实时简略对象点 + 归属/矿物叠加层展示。
   - 内置滞回防抖（hysteresis）与平滑淡入淡出过渡，避免拖拽边界时频繁创建/销毁房间；若服务器存在并发房间订阅上限（如私服默认 `USER_LIMIT = 2`），未就绪房间会无缝保留底层的 `roomMap2` 实时摘要，并在状态栏清晰标出实时/节流状态，用户也可随时在右上角将详细房间上限在 1–9 之间快速切换。

4. **60 FPS 稳定帧率与低资源开销**
   - **单一 WebGL 上下文 + 共享渲染图层**：最多 9 个详细房间共享一套 `terrain / wallGraffiti / objects / lighting / effects` 图层，全屏光照滤镜每帧仅执行一次。
   - **解析式 GPU 地形 + 合批管线**：将每房间 6 张 1024px SVG 与离屏 BlurFilter 替换为单张 `50×50` 数据纹理与解析式 SDF Shader，同时合批整房道路与 Creep 身体部件，并配合启动时 GLSL/字体预热与每帧 3.5ms 协作式预算调度，拖拽加载新房间依然稳定 60 FPS。
   - **轻量级桌面壳**：Tauri 2 复用系统原生 WebView，内存与安装包体积远小于 Electron 方案。

---

## 技术栈

| 层级 | 选型 | 说明 |
| --- | --- | --- |
| 桌面壳 | **Tauri 2 (Rust)** | Windows / macOS / Linux 原生窗口、`sproxy://` 无 CORS 代理与磁盘缓存 |
| 前端框架 | **Svelte 5 (Runes) + TypeScript** | 细粒度响应式，极小运行时开销 |
| 2D/WebGL 渲染 | **PixiJS 7.4 + `@pixi/layers` + 改造版 `@screeps/renderer`** | 100% 保留官方 Shader/滤镜/材质并扩展为单上下文多房间引擎 |
| 代码编辑器 | **CodeMirror 6** | 轻量化 JS 编辑器、Screeps 自动补全、官方 `tomorrow_night` 主题 |
| 协议与存储 | **原生 WebSocket + `pako` + IndexedDB** | 支持 Screeps `gz:` 压缩帧、自动重连与持久化地形缓存 |

---

## 开发与构建

### 环境要求
- **Node.js** >= 20
- **Rust** >= 1.80（仅桌面端构建需要）
- **Linux 额外依赖**（Ubuntu / Debian）：
  ```bash
  sudo apt-get install -y libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf
  ```

### 本地开发
```bash
npm install

# 仅前端（浏览器模式，内置 Vite /__proxy/ 代理）
npm run dev

# 完整 Tauri 桌面客户端开发模式
npm run tauri:dev
```

### 类型检查与打包
```bash
# TypeScript / Svelte 检查
npm run check

# 打包当前平台桌面端安装包（Windows: .msi/.exe, macOS: .dmg, Linux: .deb/.AppImage）
npm run tauri:build
```

### 自动化构建与发布（GitHub Actions）
- `.github/workflows/ci.yml`：每次推送到 `main` 或提交 PR 时自动执行前端类型检查（`npm run check`）、前端打包（`npm run build`）与 Rust 编译检查（`cargo check`）。
- `.github/workflows/release.yml`：推送 `v*` 标签（如 `git tag v0.0.1 && git push origin v0.0.1`）或在 Actions 页面手动触发时，自动并行构建 **Windows（.msi / .exe）**、**macOS（Apple Silicon & Intel .dmg）** 与 **Linux（.deb / .AppImage / .rpm）** 安装包，并自动创建及发布对应的 GitHub Release。

---

## 致谢与协议

- 本项目内嵌的渲染引擎核心（`src/lib/engine/`）、对象元数据与贴图（`src/lib/metadata/`、`public/renderer/`）及常量定义改编自官方开源仓库 [`screeps/renderer`](https://github.com/screeps/renderer) 与 [`screeps/common`](https://github.com/screeps/common)，遵循其原 **ISC License**。
- 本项目主代码同样采用 **ISC License**。
