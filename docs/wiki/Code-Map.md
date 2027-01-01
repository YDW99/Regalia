# 代码地图

> **适用范围**：v1.2.5 (versionCode 10205) · 固定审查基线 `a04b7c0` + round-113 工作树
> **事实来源**：`src/main/java/com/Regalia/`、`src/main/assets/chess.src/`
> **最后核对**：2026-12-20 · 核对方式：`wiki-facts.py`；逐文件只列职责，不钉易漂移行数

<!-- AI-GEN: AI assisted. This document was AI-assisted and has been
     reviewed for AGPL v3 compliance. -->

## 一句话结论

"我要改 X，该动哪个文件"——本表按职责列出全部产品源码（<!-- fact:java-files -->21<!-- /fact --> 个 Java 文件 / <!-- fact:js-module-count -->12<!-- /fact --> 个 JS 模块）。

## Java 层（`src/main/java/com/Regalia/`）

**<!-- fact:java-lines -->22569<!-- /fact --> 行**，<!-- fact:java-files -->21<!-- /fact --> 个文件。逐文件行数会随修复变化，下表只列稳定职责；需要行数时运行 `wc -l src/main/java/com/Regalia/*.java`。

| 文件 | 职责 |
|---|---|
| `StockfishNative.java` | **引擎门面**：`@JavascriptInterface` 桥接、引擎生命周期、UCI 解析、偏好持久化 |
| `MainActivity.java` | WebView 宿主、沉浸式模式、生命周期、SAF 文件选择；round-184 起强制 flush 不消费去重 token；round-185 统计回传 PGN 改 Base64 + TextDecoder；round-186 WebView 加固委托 `WebViewHardening.apply()` |
| `StatsActivity.java` | 统计页的全屏 WebView；round-184 起镜像主页面 `FORCE_DARK_OFF` 并统一 URL 日志脱敏；round-186 委托 `WebViewHardening.apply()` |
| `PgnCacheManager.java` | PGN 缓存 CRUD、重命名、LRU 淘汰；round-183 起 `save()`/`setTags()` 两段式发布（锁外 prepare / 锁内 commit，带回退开关）；round-185 `cacheFile()` canonical 子路径 containment；round-186 构造时缓存 `canonicalCacheDir` 并保留候选父目录校验 |
| `EngineConfigHelper.java` | 引擎配置：autoConfig、硬件探测、难度设置、选项应用与还原；round-184 起持久化失败早退，难度去重三分支共享 `_engineOptionSendLock` 并在配置变更入口失效；round-186 `forceFullStrength()` 立即失效难度镜像并补齐去重早退 `onGameDifficultyChanged` 回执 |
| `EngineService.java` | 前台服务，保证引擎在后台存活；round-184 起 `publishServiceRunning`/`onCreate` 统一 `serviceOwnerLock` 顺序，通知序号拒绝过期投递 |
| `EngineSettingsHelper.java` | 引擎设置查询 / 导出 / 导入 |
| `EngineHealthMonitor.java` | 引擎响应时间与恢复计数状态 |
| `EngineProcessManager.java` | 引擎二进制 `chmod` 可执行 |
| `FileIoHelper.java` | 文本读写、MediaStore；round-184 起含 URL 日志脱敏 `redactUrlForLog` 与 `getExportPath` 空目录防护；round-185 `canonicalTarget()` 拒绝空/相对路径；round-186 `redactPathForLog()` 与 `listFiles()` 规范绝对路径 MediaStore 查询 |
| `SafPickerHelper.java` | SAF 文件选择器（导出 / 导入）；round-184 起线程启动异常走失败回执，导出日志脱敏 |
| `AtomicFileStore.java` | **共享原子 UTF-8 写**：临时文件 → fsync → `Os.rename`；round-183 增加 `PreparedWrite` + `prepareUtf8()`/`commit()`/`abort()` 两段式发布；round-185 复用单个 `CharsetEncoder`/只读缓冲并 canonical 化目标与目录。持久化应优先使用它 |
| `PermissionHelper.java` | 运行时权限检查与请求 |
| `JsBridgeGateway.java` | 沙箱路径校验、UCI 白名单 |
| `HapticManager.java` | 触觉反馈 |
| `StabilizationHelper.java` | 传感器融合的棋盘防抖 |
| `TlsSecurityHelper.java` | TLS 配置参考实现（不做运行时强制） |
| `RootDetector.java` | root 检测（About 对话框信息 + 决定是否复算缓存引擎 SHA-256；校验失败时删除缓存并重新提取） |
| `ChessApp.java` | Application 生命周期与崩溃保护 |
| `ChessWebViewClient.java` | 页面加载处理、渲染进程崩溃恢复 |
| `WebViewHardening.java` | round-186 新增：`package-private` 无状态共享 WebView 加固（Safe Browsing、textZoom、force-dark 反射回退、API 29+ 行为开关） |

## JS 层（`src/main/assets/chess.src/`）

共 <!-- fact:js-module-count -->12<!-- /fact --> 个权威 JS 模块，另有 `index.html.tpl`。行数不在本页重复登记；模块顺序与构建头部以 `build-chess.py` 为唯一事实来源。

| 模块 | 职责 |
|---|---|
| `position-notation.js` | round-188 新增：共享严格 FEN/X-FEN/Shredder-FEN 解析，主页面与统计页共用 |
| `evaluation-report.js` | round-188 新增：White-POV 数值与 Player-POV 报告的共享阈值/符号模型 |
| `ui.js` | 核心渲染、复盘模式、`ChessAudioEngine`（纯 Web Audio 合成，无音频文件）、评估条 |
| `ai-bridge.js` | **引擎通信中枢**：桥接调用、评估显示、PGN 导出、FEN 消毒、主题检测 |
| `game-logic.js` | 棋规、走法生成、i18n、易位判定、走子动画 |
| `tablebase.js` | Lichess Syzygy 残局库查询、PGN 导入 |
| `ui-interactions.js` | 点击处理、走子执行、工具栏、弹窗、返回键 |
| `chess960.js` | Chess960 SP-ID、Shredder-FEN、960 易位规则 |
| `pgn-standard.js` | 标准化 PGN 编解码、NAG、`[%csl]` / `[%cal]`、TimeControl |
| `ui-gameflow.js` | 开局流程与棋钟子系统 |
| `state-store.js` | 全局状态存储（类 Redux，**部分迁移**）：大部分对局状态仍在模块全局变量中，`ui.js` 直接持有 `gameState`；Store 尚未成为对局状态的权威来源 |
| `eco-data.js` | ECO 开局分类数据 + IndexedDB 缓存 |

拼接顺序固定：`position-notation → evaluation-report → game-logic → chess960 → pgn-standard → state-store → ai-bridge → tablebase → eco-data → ui-gameflow → ui-interactions → ui`。**改模块顺序要格外小心**，见 [架构](Architecture)。

## 按需求查文件

| 我要改… | 看这里 |
|---|---|
| 引擎走法质量、难度、思考时间 | `EngineConfigHelper.java` + `ai-bridge.js` |
| 评估显示 / 评估条 | `ui.js`、`ai-bridge.js` |
| 复盘模式 | `ui.js` |
| 统计页 / 热力图 | `StatsActivity.java`、`src/main/assets/stats.html.tpl`（generate 到 `stats.html`） |
| PGN 导入导出 | `pgn-standard.js`、`tablebase.js`、`PgnCacheManager.java` |
| 棋规 / 和棋判定 | `game-logic.js` |
| Chess960 | `chess960.js` |
| 残局库查询 | `tablebase.js`、`network_security_config.xml` |
| 文件保存（务必走原子写） | `AtomicFileStore.java` |
| 触觉 / 防抖 | `HapticManager.java`、`StabilizationHelper.java` |
| 权限与文件选择 | `PermissionHelper.java`、`SafPickerHelper.java` |
| 主题 / 配色 | `index.html.tpl`、`ui.js` |
| 音效 | `ui.js` 内的 `ChessAudioEngine` |

## 相关页面

- [架构](Architecture) · [从源码构建](Building) · [引擎集成](Engine-Integration)
- [已知问题](Known-Issues) · [验证与门禁](Verification)
