# 代码地图

> **适用范围**：v1.2.4 (versionCode 10204) · `upload` 分支 @ `7906f616`
> **事实来源**：`src/main/java/com/Regalia/`、`src/main/assets/chess.src/`
> **最后核对**：2026-12-05 · 核对方式：`wc -l src/main/java/com/Regalia/*.java`

<!-- AI-GEN: AI assisted. This document was AI-assisted and has been
     reviewed for AGPL v3 compliance. -->

## 一句话结论

"我要改 X，该动哪个文件"——本表按职责列出全部产品源码（<!-- fact:java-files -->20<!-- /fact --> 个 Java 文件 / <!-- fact:js-module-count -->10<!-- /fact --> 个 JS 模块）。

## Java 层（`src/main/java/com/Regalia/`）

**<!-- fact:java-lines -->17,240<!-- /fact --> 行**，<!-- fact:java-files -->20<!-- /fact --> 个文件。

| 文件 | 行数 | 职责 |
|---|---|---|
| `StockfishNative.java` | 6,243 | **引擎门面**：`@JavascriptInterface` 桥接、引擎生命周期、UCI 解析、偏好持久化。改引擎相关行为基本都在这里 |
| `MainActivity.java` | 1,956 | WebView 宿主、沉浸式模式、生命周期、SAF 文件选择 |
| `StatsActivity.java` | 1,237 | 统计页的全屏 WebView |
| `PgnCacheManager.java` | 913 | PGN 缓存 CRUD、重命名、LRU 淘汰 |
| `EngineConfigHelper.java` | 1,055 | 引擎配置：autoConfig、硬件探测、难度设置、选项应用与还原 |
| `EngineService.java` | — | 前台服务，保证引擎在后台存活 |
| `EngineSettingsHelper.java` | — | 引擎设置查询 / 导出 / 导入 |
| `EngineHealthMonitor.java` | — | 引擎响应时间与恢复计数状态 |
| `EngineProcessManager.java` | — | 引擎二进制 `chmod` 可执行 |
| `FileIoHelper.java` | — | 文本读写、MediaStore |
| `SafPickerHelper.java` | — | SAF 文件选择器（导出 / 导入） |
| `AtomicFileStore.java` | — | **共享原子 UTF-8 写**：临时文件 → fsync → `Os.rename`。持久化应优先使用它 |
| `PermissionHelper.java` | — | 运行时权限检查与请求 |
| `JsBridgeGateway.java` | — | 沙箱路径校验、UCI 白名单 |
| `HapticManager.java` | — | 触觉反馈 |
| `StabilizationHelper.java` | — | 传感器融合的棋盘防抖 |
| `TlsSecurityHelper.java` | — | TLS 配置参考实现（不做运行时强制） |
| `RootDetector.java` | — | root 检测（仅信息性，用于 About 对话框） |
| `ChessApp.java` | — | Application 生命周期与崩溃保护 |
| `ChessWebViewClient.java` | — | 页面加载处理、渲染进程崩溃恢复 |

## JS 层（`src/main/assets/chess.src/`）

**26,055 行**（不含 `index.html.tpl` 的 1,299 行；含模板则 27,354 行）。

| 模块 | 行数 | 职责 |
|---|---|---|
| `ui.js` | 7,729 | 核心渲染、复盘模式、`ChessAudioEngine`（纯 Web Audio 合成，无音频文件）、评估条 |
| `ai-bridge.js` | 6,280 | **引擎通信中枢**：桥接调用、评估显示、PGN 导出、FEN 消毒、主题检测 |
| `game-logic.js` | 4,207 | 棋规、走法生成、i18n、易位判定、走子动画 |
| `tablebase.js` | 2,805 | Lichess Syzygy 残局库查询、PGN 导入 |
| `ui-interactions.js` | 2,315 | 点击处理、走子执行、工具栏、弹窗、返回键 |
| `chess960.js` | 734 | Chess960 SP-ID、Shredder-FEN、960 易位规则 |
| `pgn-standard.js` | 679 | 标准化 PGN 编解码、NAG、`[%csl]` / `[%cal]`、TimeControl |
| `ui-gameflow.js` | 576 | 开局流程与棋钟子系统 |
| `state-store.js` | 522 | 全局状态存储（类 Redux，单一真源） |
| `eco-data.js` | 208 | ECO 开局分类数据 + IndexedDB 缓存 |

拼接顺序固定：`game-logic → chess960 → pgn-standard → state-store → ai-bridge → tablebase → eco-data → ui-gameflow → ui-interactions → ui`。**改模块顺序要格外小心**，见 [架构](Architecture)。

## 按需求查文件

| 我要改… | 看这里 |
|---|---|
| 引擎走法质量、难度、思考时间 | `EngineConfigHelper.java` + `ai-bridge.js` |
| 评估显示 / 评估条 | `ui.js`、`ai-bridge.js` |
| 复盘模式 | `ui.js` |
| 统计页 / 热力图 | `StatsActivity.java`、`src/main/assets/stats.html` |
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
