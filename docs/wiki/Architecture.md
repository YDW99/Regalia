# 架构

> **适用范围**：v1.2.5 (versionCode 10205) · 固定审查基线 `a04b7c0` + round-113 工作树
> **事实来源**：`src/main/java/com/Regalia/StockfishNative.java`、`src/main/assets/chess.src/*.js`、`src/main/assets/chess.html`
> **最后核对**：2026-12-20 · 核对方式：`wiki-facts.py` 复算规模与 bundle 指纹

<!-- AI-GEN: AI assisted. This document was AI-assisted and has been
     reviewed for AGPL v3 compliance. -->

## 一句话结论

Regalia 是**四个执行域共享同一份状态**的架构：WebView(JS) ⇄ Java 桥接线程 ⇄ UCI 命令线程 ⇄ 引擎 stdout 读取线程。任何"改一处状态"的需求，都要先确认它在哪个域、由谁拥有。

## 四个执行域

```
┌──────────── src/main/assets/chess.html（WebView 主线程 / JS）────────────┐
│  game-logic · chess960 · pgn-standard · state-store · ai-bridge         │
│  tablebase · eco-data · ui-gameflow · ui-interactions · ui             │
└──────▲────────────────────────────────────────────┬─────────────────────┘
       │ AndroidBridge.<方法>                        │ Java→JS 回调
┌──────┴──────── Java 桥接后台线程 ────────────────▼─────────────────────┐
│  StockfishNative —— 桥接 + 引擎生命周期 + UCI 解析 + 偏好              │
│  EngineService · EngineConfigHelper · EngineSettingsHelper              │
│  EngineProcessManager · EngineHealthMonitor · FileIoHelper              │
│  PgnCacheManager · SafPickerHelper · AtomicFileStore                   │
│  PermissionHelper · TlsSecurityHelper · HapticManager                   │
│  StabilizationHelper · RootDetector                                    │
└──────┬─────────────── ProcessBuilder + UCI over stdin/stdout ──────────┘
┌──────▼──── SF-Exec 单线程执行器 ────┐  ┌──── SF-Reader 读取线程 ──────┐
│  go / go ponder（go 型命令在此排队）  │  │  逐行解析 info / bestmove      │
│  （串行，保证 go 型命令不交叉）        │  │  / option                      │
└───────────────────────────────────────┘  └───────────────────────────────┘
        │ 直写管道、**不经** SF-Exec：stop / ponderhit
        │   （engineStop / ponderHit / stopPonder）
        └── setoption / isready ← 来自 sendSetOptionAndWait 等调用点，
            直接调 sendUciCommand（synchronized 单条写入），不入 SF-Exec 队列
```

## 规模（复算命令见本页顶部）

| 层 | 规模 |
|---|---|
| Java（`src/main/java/com/Regalia/*.java`） | <!-- fact:java-files -->21<!-- /fact --> 个文件 / **<!-- fact:java-lines -->22569<!-- /fact --> 行** |
| 其中 `StockfishNative.java` | 引擎门面；逐文件行数易变，不在本页另钉一个未复算数字 |
| JS 源（`src/main/assets/chess.src/*.js` + `index.html.tpl`） | <!-- fact:js-module-count -->12<!-- /fact --> 模块 + 模板；模块清单以 `build-chess.py` 为准 |
| 生成物 `chess.html` | **<!-- fact:bundle-lines -->34681<!-- /fact --> 行 / <!-- fact:bundle-bytes -->2122309<!-- /fact --> 字节** |

## 桥接面是安全面

全仓带 `@JavascriptInterface` 注解的方法声明当前共 **<!-- fact:bridge-methods -->103<!-- /fact --> 个**，按唯一方法名计 **<!-- fact:bridge-method-names -->97<!-- /fact --> 个**（复算：`python3 verifier/v13/wiki-facts.py`）。**每个页面只能访问该 WebView 注册的桥接对象**：`chess.html` 注册 `StockfishNative`、`stats.html` 注册 `StatsActivity`，页面内 JS 调用不到另一页的方法（v1.2.4 round-121 更正：此前写成「全部对页面内任意 JS 可见」）。**注意口径**：直接 `grep -o` 会把注释里的注解名也计入；文本出现次数不是方法声明数。

**按 WebView 拆分**（来源：CodeRabbit PR #68 实测，与按注解声明逐个复算的结果吻合）：主对局页 `chess.html` 对应的 `StockfishNative` **<!-- fact:bridge-methods-stockfish -->88<!-- /fact -->** 个 + 统计页 `stats.html` 对应的 `StatsActivity` **<!-- fact:bridge-methods-stats -->15<!-- /fact -->** 个 = **<!-- fact:bridge-methods -->103<!-- /fact -->** 个声明（复算：`python3 verifier/v13/wiki-facts.py`）。

WebView 侧的加固是正确的：禁 `file://` 访问、禁 universal access、CSP `default-src 'none'`。**因此"桥接面最小化"与"回调契约对齐"是安全属性，不只是整洁问题** —— 一旦页面内出现 XSS，该页注册的那部分方法就是攻击面。

**round-184 桥接面收敛（184-E）**：全仓复核 JS/HTML/verifier/assets 均无引用后，`StockfishNative` 移除了 6 个 `@JavascriptInterface` 方法（`requestMultiPV`、`getMultiPVResult`、`isAutoConfig`、`deletePGNCache`、`getPGNCacheTags`、`setHapticEnabled`）及其只写缓存 `_lastMultiPVJson`；保留仍在用的 `deletePGNCaches`、`setShowWDL`、`setLimitStrength`、`setElo` 等。声明数 109→103、唯一方法名 103→97、`StockfishNative` 94→88，统计页 `StatsActivity` 15 个不变；`isAutoConfigEnabled` 回调不属于桥接方法。`round184-fix-contract-test.js` 对移除与保留边界做静态断言。

**round-185 边界加固**：`AtomicFileStore.prepareUtf8()`/`fsyncDirectoryBestEffort()` 对目标与目录做 canonical 化，`PgnCacheManager.cacheFile()` 拒绝空段/`.`/`..`/分隔符/NUL 并验证 canonical 父目录，`FileIoHelper.canonicalTarget()` 拒绝空或相对路径；主页面统计回传 PGN 改用 Base64 + `TextDecoder('utf-8')`，不再在 JS 上下文拼接原始棋谱。`chess.html` 当前指纹见下。

**round-186 加固与健壮性**：新增无状态 `WebViewHardening.apply()` 统一 `MainActivity` 与 `StatsActivity` 的 WebSettings 加固（Safe Browsing、force-dark 反射回退、日志 mobsf-ignore）；`FileIoHelper.redactPathForLog()` 将日志路径收敛为 basename + 长度；`PgnCacheManager` 构造时缓存 `canonicalCacheDir` 并保留候选父目录校验；`FileIoHelper.listFiles()` 以规范绝对路径查询 MediaStore。

具体加固措施见 [安全姿态](Security-Posture)。

## JS 模块与拼接顺序

`chess.html` 由 `build-chess.py` 把 <!-- fact:js-module-count -->12<!-- /fact --> 个模块按**固定顺序**拼进 `index.html.tpl` 生成：

```
position-notation → evaluation-report → game-logic → chess960
→ pgn-standard → state-store → ai-bridge → tablebase → eco-data
→ ui-gameflow → ui-interactions → ui
```

顺序不是随意的，至少两条依赖是硬的：

- `state-store.js` 必须在 `ui.js` 之前（全局状态存储先于消费方）。
- `game-logic.js` 必须在 `ai-bridge.js` 之前：`ai-bridge.js` **顶层**直接调用 `_showLoadingOverlay()` → `_loadingKingIconHTML()`，后者读取 `game-logic.js` 里用 `const` 声明的 `_KING_PIECE_STYLE`。`ai-bridge.js` 自己的注释写明「typeof on a TDZ const throws ReferenceError」——`typeof` **不能**保护尚未初始化的 `const`（它只保护未声明的标识符）。交换这两个模块的顺序会直接抛 ReferenceError，不是降级到兜底分支。

⚠️ 因此**不能**假设「模块都是纯函数声明、加载顺序无关」：`build-chess.py` 里的模块顺序是既定契约，不要为了拆分模块而调整它。

**round-188 双生成物**：`position-notation.js` 是 FEN/X-FEN/Shredder-FEN 的单一实现，`evaluation-report.js` 是 White-POV 数值与 Player-POV 报告共享模型；`stats.html` 不再是手编辑文件，而是 `build-chess.py` 从 `stats.html.tpl` 注入这两个共享模块生成的产物。两页的 `fenToState()` 与评估阈值因此不能再各自漂移；改共享模块后必须同时重建 `chess.html` 与 `stats.html`，并保持两次重建逐字节一致。

**`chess.html` 是生成物，不要手改。** 改 `chess.src/` 下的源文件，然后：

```bash
python3 build-chess.py     # 两次运行必须逐字节一致
```

当前 HEAD 的 bundle 指纹：`sha256sum src/main/assets/chess.html` → <!-- fact:bundle-sha256 -->64dbb48c9bd29bf284a80841654d2c7f0a4d4179a2f3721e070136b50cf6d463<!-- /fact -->。

> 历史文档里写过多个互相矛盾的"当前" bundle 指纹。round-110 已把 `BUILDING.md` 的措辞改为「round-N bundle」并注明**不代表下一轮已验证**。唯一可信的仍是 `verifier/v13/source_archive.py` 里钉住的值，因为它由构建流程校验。**永远以复算结果为准**。

## 引擎二进制不在仓库内

`src/main/jniLibs/` **不在版本控制中**（当前 HEAD 中该目录不存在）。引擎需自行下载，见 [从源码构建](Building)。

APK 最终的原生载荷恰好三个：`libstockfish.so`（引擎）、`libengine_bridge.so`（NDK 编译的 JNI shim，只做 chmod）、`libc++_shared.so`（NDK C++ 运行时）。后两者是构建产物，从不提交。

## 跨域契约：三条必须守住的规则

Java 与 JS 通过桥接双向通信。历史上多次缺陷来自这里，因此规则是硬性的：

1. **Java 发出的回调名，JS 必须定义**；JS 调用的方法名，Java 必须存在。
2. **载荷类型必须两端一致**——Java 侧发对象字面量，JS 侧就不能再 `JSON.parse`。
3. **参数个数必须一致**。

这三条不是风格问题。规则 2 曾导致"导入失败被报告为成功"（Java 发对象、JS 按字符串解析、`JSON.parse` 抛异常被 catch 吞掉后展示成功文案）；规则 3 曾导致统计页 HTML 导出回执调用了不存在的 JS 函数，导出静默失败。

修改桥接时，用仓库里已验证的方式做双向差集：

```python
# Java 侧：两种注解写法都要匹配
pat = r'@(?:android\.webkit\.)?JavascriptInterface\s*(?:@\w+\s*)*(?:public|private|protected)?\s*([\w<>\[\].]+)\s+(\w+)\s*\(([^)]*)\)'
# JS 侧：四种前缀都要扫
r'(?:AndroidBridge|RegaliaBridge|bridge|StatsBridge)\.(\w+)\s*\('
# 扫描范围：chess.src/*.js + index.html.tpl + stats.html + chess.html
```

⚠️ 差集结果里"JS 无调用点"**只是审计线索，不等于死代码** —— `@JavascriptInterface` 方法也可能被 Java 侧内部调用。

## 状态所有权

当前实现里，有几处状态存在**两个写入者**，是已知缺陷温床（详见 [已知问题](Known-Issues)）：

| 状态 | 位置 |
|---|---|
| 引擎生命周期开关 `shutdownRequested` | `StockfishNative.java` 多处复位点 |
| 批量分析标志 `_evalDeepBatchActive` | Java 侧与 JS 侧各持一份 |
| BACK 确认标志 `backCloseHandled` | 缺代际标记 |
| 引擎配置偏好（threads / hash） | Java 持久化值与 JS 缓存值 |

**改动前先确认唯一所有者**——这是本项目最省事的自查方式。

## 相关页面

- [代码地图](Code-Map) · [引擎集成](Engine-Integration) · [安全姿态](Security-Posture)
- [从源码构建](Building) · [验证与门禁](Verification)
