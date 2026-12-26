# Screeps Observer

[English](README.md) | **简体中文**

一个基于 **Tauri 2 + Svelte 5 + TypeScript + PixiJS 7 (WebGL)** 构建的高性能跨平台 **Screeps** 客户端（支持 **Windows / macOS / Linux / Android / iOS**）。

它在 **1:1 还原官方客户端视觉质感、光照 Shader 与完整游戏页面** 的基础上，彻底打破了「世界地图 / 单房间」割裂视角，并提供 **最多 5×5（25 房间）同屏实时渲染**、**房间自动布局规划器**、**Memory Treemap 区块分析**、**24 小时历史回放**、**控制台分屏与自定义快捷按钮**、**市场快捷下单**、**断线自动重连** 以及 **English / 简体中文 / 繁體中文** 原生多语言支持。

---

## 实机效果图

> 以下截图均实拍于官方 `screeps.com`（`shard3`）服务器。

### 1. 5×5 统一大地图多房间同屏 60 FPS + 增强重叠格检视栏
无需在世界地图与单个房间之间来回切换——在单一连续 WebGL 视口中最高支持 **5×5（25 房间）** 同时以完整官方细节实时渲染（`1,359 obj` 稳锁 **60 FPS**），配备四角房间名与房间分割线；点击重叠格后右侧按优先级展开全部对象（`Rampart` + `Storage`），支持 `K / M` 缩写血量、一键 `DESTROY THIS STRUCTURE` 拆除以及按 **T3 → T2 → T1** 产业链分组排序的官方资源标签：

![5x5 统一大地图多房同屏 60 FPS 与增强 Rampart / Storage 检视栏](docs/screenshots/01-multiroom-unified.jpg)

### 2. 自动布局 1:1 官方图标预览 + 24h 历史回放 + 右侧分屏 Memory Treemap
一屏集成多项核心增强体验：
- **房间自动布局预览**：在隔离沙箱中运行自定义 JS 策略，在当前中心房间以 **1:1 官方建筑图标 + 半透明阴影** 实时预览布局（支持 RCL 1–8 过滤与透明度调节）；
- **底部 24 小时历史回放条**：停靠在地图底部并随控制台拖拽联动，支持时间轴拖曳、独立步进/播放按钮与多档倍速播放；
- **智能检视栏布局**：控制台/内存面板停靠在右侧时，检视栏自动置于地图与右侧面板之间；
- **右侧分屏 Memory Treemap（`MAP`）**：实时展示 2 MB 内存配额条、顶栏交互式 `Memory` 面包屑导航与按画面占比自适应细分的多级彩色内存区块：

![房间自动布局预览、24 小时历史回放、增强检视栏与右侧分屏 Memory Treemap](docs/screenshots/02-planner-treemap-replay.jpg)

### 3. 1:1 官方市场订单、快捷下单（Quick Buy / Sell）与交易历史
完整复刻官方市场资源订单弹窗与交易历史页面：左侧输入 `Target room` 实时计算距离后可在挂单行一键发起快捷交易（支持 `10% / 25% / 50% / Max` 比例填充、实时核算信用点与传输能量消耗、可复制的 `Game.market.deal(...)` 指令预览）；右侧为完整 **Market History** 账单与可点击房间链接：

![1:1 官方市场资源订单 Quick Buy 快捷下单与 Market History 交易历史](docs/screenshots/03-market-quick-deal.jpg)

### 4. 移动端适配（Android & iOS）——全屏大地图悬浮 HUD、可拖拽抽屉与原生触控交互
基于同一套 WebGL 引擎深度重构移动端体验，支持 **3× Retina 原生高清渲染**、**双指缩放平移** 与手机端专属悬浮交互：
- **统一底部悬浮导航栏**：将 **控制台 (`>_`)**、**旗帜**、**建造**、**24h 历史回放（纯矢量 SVG 按钮）**、**自动布局预览**、**`1R / 4R / 9R` 多房视角自动居中切换** 与 **显示设置** 整合为底部单排同风格工具栏，地图四周视野通透无遮挡；
- **可自由拖拽调高抽屉 & 8 方向 SVG 九宫格**：详情抽屉与控制台/内存/脚本抽屉顶部支持自由拖拽调整高度；扁平化 Creep 详情（严格 **5×10 Body 网格**）搭配默认收起、点开即用的 8 方向矢量 SVG 手动移动键盘；
- **紧凑移动端功能页 & 实时 `roomMap2` 房间缩略图**：个人资料页与概览页支持 3 列实时红绿点房间预览，紧凑高效的市场页与快捷下单弹窗，且全站子页面与侧边栏统一采用圆形网格地球图标返回地图：

![移动端实机效果图：1R 高清房间与 24h 历史回放/底部导航栏、扁平 Creep 详情与 SVG 八方向九宫格、个人资料页实时 roomMap2 缩略图、紧凑市场页](docs/screenshots/04-mobile-showcase.jpg)

---

## 与官方客户端的全部差异与增强对比

Screeps Observer 在保留官方客户端原有视觉风格与全部核心功能的前提下，针对多房间监控、性能、交互效率与扩展能力做了系统性重构与增强：

| 对比维度 | 官方 Screeps 客户端 | Screeps Observer |
| --- | --- | --- |
| **世界与房间视角** | 世界地图视角与房间内视角完全割裂，每次只能查看 **1 个** 房间 | **单一连续 WebGL 大地图视口**，无级惯性缩放与平移；默认支持 **3×3（9 房）**、最高支持 **5×5（25 房）** 同屏全细节实时渲染；超出 5×5 视野范围自动切换为全图简略模式，兼顾直观与性能 |
| **多房间加载优先级** | 单房订阅 | **中心向外渐进加载**：视口中心房间 0ms 实时优先更新（地形 / 订阅 / 生成 / 状态应用 / `RoomVisual` 均优先保障），外围按环逐步展开并限制并发，配滞回防抖与 `DetailRoom → MapLayer` 零闪烁衔接 |
| **底层架构与性能** | Electron / 浏览器壳，每房间 6 张 1024px SVG + 离屏 BlurFilter，高分屏与多对象易掉帧 | **Tauri 2 (Rust) + Svelte 5 + PixiJS 7**，原生 WebView 轻量壳（安装包约 3.5 MB）；**解析式 GPU SDF 地形 Shader** + 单张 `50×50` 数据纹理 + 整房道路与 Creep 部件合批 + 单上下文共享三段式光照管线 + 每帧 3.5ms 协作预算，2K/4K 稳定 **60 FPS** |
| **高速私服适配** | 动画插值固定偏慢，`< 1s/tick` 私服容易卡顿或跳帧 | 自动区分真实 `tickRate` 与 WebSocket 推送周期，支持 **< 1s/tick 高速私服平滑插值**（最低 0.08s 步进）并在 Tick 提示中显示实时 WS 推送节流信息 |
| **房间自动布局规划器** | ❌ 无 | ✅ **内置自定义 JS 策略规划器**：Web Worker 隔离沙箱（1500ms 超时保护）、CodeMirror 6 编辑器、多套策略增删改切、内置 Bunker / Minimal 模板；自动传入完整地形、`controller`、`sources`、`mineral`、`terminalNode`、`exits`、`objects` 与常量；支持 RCL 1–8 过滤、透明度调节、墙体冲突红叉告警与 **1:1 官方建筑图标半透明阴影预览** |
| **内存区块分析（Treemap）** | ❌ 仅有纯文本展开树 | ✅ **`Memory` 面板新增 `MAP` 区块分析页**：自动拉取当前账号 `Memory` 并以暗色 ECharts Treemap 按屏幕占比自适应细分展示，含 2 MB 上限进度条、顶栏交互式面包屑导航、有界增量悬停 JSON 预览、一键 `Watch` 跳转至 `MEM` 视图，同时支持粘贴离线 `JSON.stringify(Memory)` 分析 |
| **房间历史回放** | 回放时间窗口较短，回放条固定在顶部 | **完整 24 小时房间历史回放**（按服务器真实 Tick 速率动态计算），80-chunk LRU 缓存 + 后台预取 + `1× / 2× / 4× / 8× / 16×` 变速；回放控制条停靠在地图底部并随控制台拖拽联动 |
| **控制台与面板停靠** | 固定底部停靠；基础命令输入与历史 | **底部 / 左侧 / 右侧自由分屏停靠**与拖拽比例记忆（右侧停靠时详情栏自动置于地图与控制台之间）；**整条标题栏可拖拽调高**；新增 **Screeps API / 实时房间 Creep・Flag・PC / 去重历史自动补全**、可搜索历史记录弹窗、**左侧自定义快捷指令按钮**（可自由增删排序、配色与绑定任意命令，Shift+Click 填回输入栏）；完整兼容交互式 HTML 控制台面板 |
| **右侧检视与操控** | 选中 Creep 移动后容易丢失详情；无手动走位控制；重叠格无优先级与折叠 | **按 `_id` 持续追踪移动中的 Creep / Power Creep**（跨房依然锁定详情与高亮圈）；新增 **8 方向手动走位键盘（Manual Move D-pad）**；重叠格按 **Creep → Rampart → 建筑 → 旗帜 → 掉落资源 → 墓碑/废墟** 智能排序，超过 5 项自动折叠墓碑与废墟；墓碑完整显示生前 Body 与 Boost；放弃房间后的无主建筑/Rampart 仍正常显示血量；支持己方房内一键拆除敌对/无主建筑、旗帜直接改位与同框命名、连续放置建筑工地、资源按 T3→T2→T1 产业链分组排序 |
| **市场交易体验** | 查看挂单需手动在控制台拼写 `Game.market.deal(...)` | 1:1 复刻官方市场与资源订单弹窗，同时支持输入 `Target room` 实时测距排序后直接在挂单行一键 **`Buy / Sell` 快捷下单**（含 `10% / 25% / 50% / Max` 比例按钮、自动核算能量传输费与余额校验）及 `+ Place order` 下单弹窗 |
| **服务器切换与网络韧性** | 官方客户端切换私服不便，断线或限流常需手动刷新/重登 | **居中双栏统一登录器**，支持官方服（`screeps.com` / `Season` / `PTR`）与任意第三方私服自由添加、隐藏与自定义排序；私服注册直接支持邮箱与 **1:1 官方徽章编辑器**（并支持随时修改徽章）；内置 Rust `sproxy://` 无 CORS 代理与磁盘缓存；**WebSocket 断线自动重连、Token 静默刷新与休眠唤醒恢复**；内置**官服逐端点限流监测**，触发限流时右下角弹出黄色告警按钮一键跳转官方 2 小时临时解限页并自动复检 |
| **视觉细节与叠加增强** | 仅左上角显示房间名；高缩放下 `RoomVisual` 易发虚 | **房间四角均显示房间名**；安全模式在简略图与详细图均以屏幕像素等宽细黄框清晰标识且不遮挡房名；`RoomVisual` 按视口物理像素 1:1 动态重采样保持高倍缩放锐利；完整支持官方**自定义徽章皮肤、世界地图皮肤、房间地形/涂鸦皮肤、Creep 皮肤**及 **Inventory 皮肤管理页**与私服 `welcomeText` 公告弹窗 |
| **界面语言（i18n）** | 仅英文（English） | **原生支持 English / 简体中文 / 繁體中文**（1,388 条强类型三语词条覆盖全部页面与弹窗），首次启动自动匹配系统语言，支持在登录页、顶栏、设置页即时无刷新切换 |
| **移动端支持（Android & iOS）** | ❌ 仅桌面 / 网页端 | ✅ **原生 Tauri 2 Android APK & iOS IPA**：全屏大地图视口、3× Retina 高清渲染、双指缩放平移、统一 7 键底部悬浮导航栏、`1R / 4R / 9R` 自动居中视角切换、顶部可自由拖拽调高的详情与控制台/内存/脚本抽屉、8 方向矢量 SVG 移动九宫格，以及全套移动端紧凑游戏页与实时 `roomMap2` 缩略图 |

---

## 技术栈

| 层级 | 选型 | 说明 |
| --- | --- | --- |
| 桌面壳与代理 | **Tauri 2 (Rust)** | Windows / macOS / Linux 原生窗口、`sproxy://` 无 CORS 代理、磁盘缓存与外部浏览器跳转 |
| 前端框架 | **Svelte 5 (Runes) + TypeScript** | 细粒度响应式、极低运行时开销、全量强类型多语言字典 |
| 2D / WebGL 渲染 | **PixiJS 7.4 + `@pixi/layers` + 改造版 `@screeps/renderer`** | 单 WebGL 上下文多房间引擎、解析式 GPU SDF 地形与三段式官方光照管线 |
| 代码编辑器 | **CodeMirror 6** | 轻量化 Script 编辑器 & 自动布局策略编辑器、Screeps 自动补全、官方暗色主题 |
| 内存可视化 | **ECharts 5（按需引入 Treemap）** | 自适应占比下钻、有界增量 Tooltip、暗色主题深度融合 |
| 协议与本地存储 | **原生 WebSocket + `pako` + IndexedDB** | 支持 `gz:` 压缩帧、自动重连、多层级缓存与一键全量清理 |

---

## 安装与下载

前往 [GitHub Releases](https://github.com/E9C50/observer/releases) 下载对应平台的预构建安装包：

- **Windows**：`.msi` 或 `-setup.exe`
- **macOS（Apple Silicon）**：`_aarch64.dmg`
- **macOS（Intel）**：`_x64.dmg`
- **Linux**：`.deb`、`.AppImage` 或 `.rpm`
- **Android（ARM64）**：`_android-arm64.apk`
- **iOS（未签名 IPA，支持 AltStore / Sideloadly / Xcode 安装）**：`_ios-unsigned.ipa`

---

## 本地开发与构建

### 环境要求
- **Node.js** >= 20（推荐 22）
- **Rust** >= 1.80（仅桌面端构建需要）
- **Linux 系统依赖**（Ubuntu / Debian）：
  ```bash
  sudo apt-get update
  sudo apt-get install -y libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev patchelf libxdo-dev
  ```

### 开发命令
```bash
npm install

# 仅前端（浏览器模式，内置 Vite /__proxy/ 代理）
npm run dev

# 完整 Tauri 桌面客户端开发模式
npm run tauri:dev
```

### 类型检查与打包
```bash
# TypeScript / Svelte 全量检查（含三语词典键一致性校验）
npm run check

# 构建当前平台桌面端安装包
npm run tauri:build
```

### 自动化构建与发布（GitHub Actions）
- [`.github/workflows/ci.yml`](.github/workflows/ci.yml)：每次推送到 `main` 或 PR 自动执行 `npm run check`、`npm run build` 与 `cargo check`。
- [`.github/workflows/release.yml`](.github/workflows/release.yml)：推送 `v*` 标签（如 `git tag v0.0.18 && git push origin v0.0.18`）或手动触发时，自动构建 **Windows**、**macOS（单台 `macos-latest` 顺序构建 Apple Silicon + Intel 双架构）**、**Linux**、**Android ARM64 APK** 与 **iOS ARM64 未签名 IPA** 安装包并发布 GitHub Release。

---

## 致谢与协议

- 本项目内嵌的渲染引擎核心（`src/lib/engine/`）、对象元数据与贴图（`src/lib/metadata/`、`public/renderer/`、`public/market/`、`public/resources/`）及常量定义改编自官方开源仓库 [`screeps/renderer`](https://github.com/screeps/renderer) 与 [`screeps/common`](https://github.com/screeps/common)，遵循其原 **ISC License**。
- 本项目主代码同样采用 **ISC License**。
