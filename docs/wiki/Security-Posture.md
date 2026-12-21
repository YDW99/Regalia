# 安全姿态

> **适用范围**：v1.2.4 (versionCode 10204) · `upload` 分支 @ `7906f616`
> **事实来源**：`src/main/AndroidManifest.xml`、`src/main/res/xml/network_security_config.xml`、`src/main/assets/chess.html`、`src/main/assets/stats.html`
> **最后核对**：2026-12-05 · 核对方式：`grep -n "uses-permission" src/main/AndroidManifest.xml`

<!-- AI-GEN: AI assisted. This document was AI-assisted and has been
     reviewed for AGPL v3 compliance. -->

## 一句话结论

Regalia 的安全姿态**正确且经过多轮加固**：离线优先、无埋点、无广告 SDK、WebView 锁死文件与跨域访问、CSP `default-src 'none'`、残局库证书固定、原子写落盘。

## 权限清单

`AndroidManifest.xml` 当前声明 8 项权限：

| 权限 | 用途 |
|---|---|
| `INTERNET` | 仅用于可选的 Lichess 残局库查询 |
| `WAKE_LOCK` | 前台服务在分析期间保持唤醒 |
| `VIBRATE` | 触觉反馈 |
| `WRITE_EXTERNAL_STORAGE`（`maxSdkVersion=28`） | 旧版本导出 |
| `READ_EXTERNAL_STORAGE`（`maxSdkVersion=32`） | 读取 PGN / 设置文件 |
| `FOREGROUND_SERVICE` | 引擎后台分析 |
| `FOREGROUND_SERVICE_SPECIAL_USE` | 同上（Android 14+ 的细分类型要求） |
| `POST_NOTIFICATIONS` | 前台服务通知 |

**没有** 位置、通讯录、相机、麦克风等敏感权限。

## 网络

- **全局禁止明文**：`cleartextTrafficPermitted="false"`，且 `usesCleartextTraffic="false"` 覆盖 API 23。
- **残局库证书固定**：`tablebase.lichess.ovh` 钉住 Let's Encrypt E7 中间证书 + ISRG Root X1 / X2 根证书（备份），**过期日 2028-12-31**。过期后以及在 API 23 设备上（平台 pin-set 需 API 24+），由设备自身的受信任 CA 决定。
- **调试包可信任用户 CA**：`<debug-overrides>` 让 debug 构建信任用户添加的 CA，便于抓包排查；release 构建不受影响。

> ⚠️ `TlsSecurityHelper.java` 是**参考实现**：它的 pins 与配置镜像一致，仅作静态分析文档，**不做运行时强制**。真正的强制来自 `network_security_config.xml`。

## Content Security Policy

**主页面 `chess.html`**：

```
default-src 'none';
script-src 'unsafe-inline' blob:;
style-src 'unsafe-inline';
connect-src https://tablebase.lichess.ovh;
img-src data: blob:;
base-uri 'self';
form-action 'none';
object-src 'none'
```

**统计页 `stats.html`**：

```
default-src 'none';
script-src 'unsafe-inline' blob:;
style-src 'unsafe-inline';
img-src data:;
worker-src blob:;
connect-src 'none';
base-uri 'self';
form-action 'none';
object-src 'none'
```

统计页 `connect-src 'none'` —— **它完全无法发起任何网络请求**。页内热力图计算走 inline Web Worker（`worker-src blob:`）。

两页都 `object-src 'none'`、`form-action 'none'`、`base-uri 'self'`。

## WebView 加固

WebView 只加载本地 asset，并禁用：

- `setAllowFileAccess(false)`
- `setAllowFileAccessFromFileURLs(false)`
- `setAllowUniversalAccessFromFileURLs(false)`
- `setMixedContentMode(MIXED_CONTENT_NEVER_ALLOW)`

**这构成一条重要的安全前提**：桥接面（当前 **<!-- fact:bridge-methods -->103<!-- /fact --> 个** `@JavascriptInterface` 方法声明；按 WebView 拆分为 `StockfishNative` 88 + `StatsActivity` 15 = 103，来源：CodeRabbit PR #68 实测，与逐个复算吻合，复算：`python3 verifier/v13/wiki-facts.py`；v1.2.4 round-122 更正：此前此处写作 92 与 13 合计 105）之所以可信，依赖三个条件：页面只能加载本地 asset 且导航受限、桥接权限保持最小、外部数据（含导入的 PGN）按输出上下文转义；这是安全前提而非"已确认不存在 XSS"（round-154 更正：此前写作"页面内永不出现 XSS"，属过强保证）。因此"桥接面最小化"与"回调契约对齐"是安全属性，见 [架构](Architecture) 的「跨域契约」。

## 文件写入

持久化走共享的 `AtomicFileStore`：

```
同目录唯一临时文件 → 写入 → fsync 数据 → Os.rename() → fsync 目录（**尽力执行**）
```

**同目录**保证 rename 是原子的（同文件系统）——这是**硬保证**。**文件数据**在 rename 之前已 `fsync`，保证数据本身落盘；但**目录 fsync 是尽力执行**的：`AtomicFileStore.fsyncDirectoryBestEffort()` 捕获 `Throwable` 后只记日志并继续（其 javadoc 自述「Never throws: … a filesystem that refuses directory fsync only costs the rename's **crash-durability**, not the operation's result」）。因此**目录 fsync 失败既不会让写入失败，也不会回滚已经成功的 rename**，最坏只是损失该次 rename 的**掉电持久性**（极端掉电时新的目录项未必落盘）。

`verifier/v13/atomic-file-store-test.py` 用故障注入验证了"重命名失败时旧字节完整保留且不残留临时文件"——它**不覆盖**掉电持久性。

round-183（R2/P1/S2）为 `AtomicFileStore` 增加 `PreparedWrite` 两段式发布：`prepareUtf8()` 在调用线程（`PgnCacheManager` 中即 `CACHE_LOCK` 外）完成参数校验、单次分块 UTF-8 编码、字节上限检查、临时文件写入与 `fsync`；`commit()` 在锁内做孤儿标签清理后以 `Os.rename` 发布并尽力 `fsync` 目录；`abort()` 幂等清理未提交临时文件。目标文件在 `commit()` 前保持旧内容，因此编码/写盘失败不会污染旧 PGN 或 tags，也不会长时间阻塞并发 `listCaches()`。`AtomicFileStore.setTwoPhasePublishEnabled(false)` 可回退到原有的锁内单次 `writeUtf8` 路径。性能门槛与测量计划见 `verifier/v13/round183-performance-baseline.md`（状态 `EVIDENCE_REQUIRED`，尚无设备实测数据）。

> ✅ 复算（`grep -rn 'FileOutputStream\|FileWriter\|Files.write' src/main/java/com/Regalia/*.java`）在 `AtomicFileStore` **之外**已找不到原地写入 —— round-96 记录的「绕过原子写」缺陷已闭合。

## round-184 加固补充

- **日志 URL 脱敏（184-D）**：`FileIoHelper.redactUrlForLog(String)` 只保留 `scheme://host`（解析失败返回 `(redacted;len=N)`）。`StockfishNative` 4 处残局库/请求 URL 日志、`SafPickerHelper` SAF 导出 URI 日志、`StatsActivity.openUrlInBrowser` 与统计页 WebView 错误日志统一改走该 helper；原有 `mobsf-ignore` 标注保持不变。外部 URL 的完整 path/query 不再进入 logcat。
- **存储根 null 防护（184-D/184-E）**：`FileIoHelper.getExportPath`、`JsBridgeGateway.resolveWritablePathInSandbox`/`resolvePathInSandbox`、`StockfishNative.loadEvalCacheSync` 在 `getFilesDir()`/`getCacheDir()` 返回 null 时提前返回空路径/空串或跳过缓存读取并记日志，`getSandboxRoot`/`getCacheRoot` 提供兜底；保留 `new File(filesDir, "export")` 字面形式以满足 round-179 夹具。避免存储不可用时抛 NPE 穿透桥接线程。
- **启动失败与未捕获错误边界（184-B）**：设置导入、PGN 导入、硬件探测、autoConfig 还原四处线程启动捕获 `RuntimeException | OutOfMemoryError`，失败走明确回执（`onSettingsImportReadFailed` / `notifyPgnReadFailed`）或复位探测标志；设置导入 `validateSettings` 剥离单个 UTF-8 BOM，避免带 BOM 文件被当作无效设置。
- **锁域与通知票据（184-C）**：`EngineService` 的 owner 发布与 WakeLock 获取合并到同一 `serviceOwnerLock` 临界段，锁顺序固定 `serviceOwnerLock → EngineService.class`；通知序列号使旧线程的迟到投递无法覆盖新通知或回退 `lastStatusInfo`。`MainActivity` 强制 flush 与去重 token 解耦，降低内存紧张/销毁时漏写风险；`stats.html` 宿主的 `StatsActivity` 镜像主页面 `FORCE_DARK_OFF` 反射保护，避免深色强制策略影响统计页可读性。
- **桥接面收敛（184-E）**：移除 6 个零引用桥接方法，当前声明 103 个（`StockfishNative` 88 + `StatsActivity` 15）；`HapticManager` 缓存 `Vibrator` 可用性（184-F），避免每次触觉反馈重复系统服务查询。

## round-185 加固补充

- **UTF-8 写入器复用（185-B）**：`AtomicFileStore.writeTempPayload()` 复用单一 `CharsetEncoder`（`REPLACE` + `?`、每块 `reset()`）、只读 `CharBuffer` 视图与固定 `ByteBuffer`；不拆分代理对，保留累计字节上限与 `fsync`；`prepareUtf8()`/`fsyncDirectoryBestEffort()` canonical 化目标/目录，`PreparedWrite` 记录 `canonicalTarget`。
- **canonical 路径 containment（185-C）**：`PgnCacheManager.cacheFile()` 拒绝空名、`.`、`..`、`/`、`\` 与 NUL，并以 `cacheDir.getCanonicalFile()` 与 `candidate.getParentFile()` 等值校验绑定所有缓存子文件；`FileIoHelper.canonicalTarget()` 拒绝空/相对路径，统一 `writeTextFile`/`readTextFile`/`listFiles`/`getParentPath` 的目标规范化。
- **统计回传去脚本拼接（185-C）**：`MainActivity` 回传统计 PGN 不再使用 `JSONObject.quote` 拼接 JS，而是以 `Base64.NO_WRAP` 传递固定算法字符串并由页面 `atob`+`Uint8Array`+`TextDecoder('utf-8')` 解码；编码失败记录日志并保留待重试，不丢数据。
- **验证器 ReDoS/CodeQL 闭环**：7 个 verifier 文件以线性 `_extractFirstInlineScript` 字符扫描替代回溯正则并删除旧 `codeql[...]` 抑制注释；对应行为契约由 `round185-fix-contract-test.js` 覆盖。`AtomicFileStore.java:159` 经人工分诊为 CodeQL 注释归属误报，未添加抑制注释。

## round-192 加固补充

- **V-01 PGN 嵌套变例资源边界（round-192）**：主页面 `_parsePGNText` 的 RAV 扁平化改为显式栈迭代，避免深层嵌套导致递归爆栈；同时在函数体内定义硬预算——深度 1000、复制 20,000 token、字符 200,000。每帧在任何数组复制/切片前先扣预算，并用 O(1) token 长度前缀和替代反复求和/切片，阻断二次方级时间与内存放大。任一预算超限即整批清空 `variations`、保留完整主线并返回 `overBudget:true`，只记一条 `RAV` 诊断 warning，不再回放不可信变例 token。
- **同源与降级语义**：预算常量位于 `_parsePGNText` 函数体内，`_pgnWorkerSource()` 将同一函数源码发送给 Worker，因此同步路径与大 PGN 的异步 Worker 路径共用同一上限。超限导入成功后主线程显示 5 秒中英文 Toast，明确告知变例已省略、主线已保留；多局提示优先于该提示，失败/回滚清理待处理标记。仅新增 Toast，不改变返回键层级或任何权限。
- **与统计页预算的差异**：统计页（`stats.html`）只做文本级变例展示、不做逐步合法性回放，故保留其较高的 500,000 token / 2,000,000 字符预算；主页面 `importPGN` 需要把每条变例 token 经合法走法生成器回放，因此采用更低的 20,000 token / 200,000 字符 / 深度 1000。两页均不新增网络请求，PGN 与诊断信息始终留在本机。

## 隐私

不收集任何个人数据，无账号、无埋点、无广告 SDK。完整法定口径见仓库的 [PRIVACY.md](https://github.com/YDW99/Regalia/blob/upload/PRIVACY.md)。

残局库查询的**两个触发路径**（用户应知情）：

1. 用户**显式点击**残局库查询按钮；
2. **自动探测**：**有效** AI 难度等级为 7、局面剩子数 ≤ 7 且本地缓存未命中时，在 AI 走棋前自动查询。有效等级由当前引擎配置决定：Elo 限制关闭即视为 7 档（即使上一次显式选择的是 1–6 级）；启用 Elo 限制但 Elo 与 1–6 档预设都不匹配时显示 ⚙️、有效等级为 8、不自动探测。要停用它必须让有效等级不为 7，并注意后续修改配置可能重新启用这条路径。

第 2 条不经过单独的用户操作——缓存命中则不发请求，但"进入残局且等级为 7"实质上等同于选择了该路径。发送的只有局面 FEN，不含任何个人信息。

## 相关页面

- [架构](Architecture) · [验证与门禁](Verification) · [许可](License)
- [已知问题](Known-Issues) · [常见故障](Troubleshooting)
