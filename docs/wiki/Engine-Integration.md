# 引擎集成

> **适用范围**：v1.2.5 (versionCode 10205) · `upload` 分支 @ `7906f616`
> **事实来源**：`src/main/java/com/Regalia/StockfishNative.java`、`src/main/assets/chess.src/ai-bridge.js`
> **最后核对**：2026-12-05 · 核对方式：`grep -n "OPTION_PATTERN" src/main/java/com/Regalia/StockfishNative.java`

<!-- AI-GEN: AI assisted. This document was AI-assisted and has been
     reviewed for AGPL v3 compliance. -->

## 一句话结论

引擎通过 UCI 协议与本地 `libstockfish.so` 进程通信，Java 侧负责生命周期与协议解析，JS 侧通过 `ai-bridge.js` 发起请求与渲染结果。

## 通信模型

| 方向 | 载体 |
|---|---|
| Java → 引擎 | `ProcessBuilder("libstockfish.so")`，命令写入 stdin；**go 型命令**（`go` / `go ponder`）经单线程执行器（SF-Exec）**排队串行发出**，而 `stop` / `ponderhit` **绕过**执行器、在调用线程直写管道 |
| 引擎 → Java | stdout 由独立读取线程逐行读取，解析 `info` / `bestmove` / `option` / `id` |
| JS → Java | `AndroidBridge.<方法>()`，当前 **<!-- fact:bridge-methods -->103<!-- /fact --> 个** `@JavascriptInterface` 方法声明（按 WebView 拆分：`StockfishNative` <!-- fact:bridge-methods-stockfish -->88<!-- /fact --> + `StatsActivity` <!-- fact:bridge-methods-stats -->15<!-- /fact --> = <!-- fact:bridge-methods -->103<!-- /fact -->；复算：`python3 verifier/v13/wiki-facts.py`） |
| Java → JS | `postJsCallback("<jsFn>(<payload>)")` |

**串行化是刻意的**：UCI 命令若交叉，引擎会收到非法序列。但「串行」发生在**三个层次**（第三层由两把各管一件事的锁构成），保证强度各不相同：

| 层 | 机制 | 保护对象 | 保证 |
|---|---|---|---|
| 一 | SF-Exec（`_engineExecutor` 单线程执行器） | 在队列里执行的 **go 型命令**（`go` / `go ponder`） | 同一时刻只有一个任务在跑，go 型命令之间不会交叉 |
| 二 | `sendUciCommand`（`private synchronized`） | **单条**命令的管道写入 | 两次写入不会互相撕裂；**不保证**多条命令作为一个整体相邻出现 |
| 三·读+发 | `_engineOptionSendLock`（`EngineConfigHelper`） | Threads / Hash 等选项的「读 + 发」 | 持久化在锁外、读与发在锁内，选项发送串行化 |
| 三·latch | `_readyOkLock`（`StockfishNative`） | readyok **请求队列与发送阶段** | 等待发生在**锁外**（多个线程可同时等待各自的 `readyok`），响应由 `onEngineReadyOk()` 按 **FIFO** 取出；它**不**保证命令在线上的顺序 |

⚠️ **不是所有命令都过 SF-Exec**：`engineStop()` / `ponderHit()` / `stopPonder()` 明确**绕过** `_engineExecutor`，在**调用线程**里直接向管道写 `stop` / `ponderhit`（低延迟优先；`stopPonder()` 同样是在调用线程发 stop）。因此「SF-Exec 保证 UCI 命令不交叉」这句话**不覆盖**这三类命令。

✅ **stop-before-go 是用「放弃任务」补偿出来的**：直发的 `stop` 可能越过排队中的 `go`，让引擎在空闲时收到 stop、而排队的 go 照样开跑。修复是序号化：每个入队的 go 型任务在**入队时**打上 `_cmdSeq`；直发 stop 的方法把当前计数器快照进 `_lastStopSeq`（ponderhit 对应 `_lastPonderHitSeq`）。当某个已入队任务的序号 ≤ `_lastStopSeq` 时，它**放弃整条命令**（`compensateRacedStop()` 返回 true，调用方直接 `return`，**不会**在 `go` 之前补发 `stop`）—— 对已经写入管道的命令补发 stop 无法撤销它，只会制造「stop→go 已相邻」的假象。在真正写 `go` 之前还有第二道检查 `stopArrivedDuringSetup()`，覆盖「入口检查之后、写入之前」这段最长约 6 秒的窗口（`stopAndWaitForBestmove` 1s + `ucinewgame`/`isready` 5s）。**round-120 起在 `startPonder()` 的 dispatch 前再补一次同款复查**，因为第二次检查与 dispatch 之间仍有间隙：落在该间隙的 `stopPonder()` 会看到 `_goIssuedForCurrentState==false` 而不发 stop、不置标记，随后 `sendUciCommand()` 把已递增的 `_stopRequestedSeq` 存为新基线，写入前检查与写入后补偿都看不到它。**round-123 起 `startPonder()` 在写完 `go ponder` 之后再查一次 `_lastStopSeq >= enqSeq`**（R123-04）：命中就清状态并补发与 `stopPonder()` 相同的 `stop`，丢弃标记仍按 `_goIssuedForCurrentState` 决定——也就是把「`sendUciCommand()` 内部检查的盲区」交给 `startPonder()` 的外层补偿。**round-124 起这条丢失 stop 的路径已闭合**：`sendUciCommand()` 在 `_writerLock` 内按 `_lastStopSeq` 取消被 stop 覆盖的 `go`（CR-6/B23），补偿检查之后、写入之前到达的 stop 由写入边界接住，写入之后到达的 stop 由引擎按命令顺序处理。**其它取消交错仍未解决**（下文的丢弃标记规则与 `setoption`→`isready` 非原子对），不要据此宣称取消竞态已全部解决。

⚠️ **丢弃标记只允许由真正写出过 `go` 的搜索置位**：`engineStop()` 与 `stopPonder()` 都在 `_discardFlagLock` 内读取 `_goIssuedForCurrentState` 后才决定是否置 `_discardingPonderBestmove`。任务在「已置 `_isPondering` / 已置状态、但 `go` 尚未写出」的窗口里被停掉时，标记**不能**置位——否则没有任何 bestmove 会来消费它，下一次合法搜索的 bestmove 会被静默吞掉，AI 表现为停摆直到安全定时器触发。标记也**不会**被无条件清除：它可能仍属于更早一次搜索的在途 bestmove。

⚠️ **`setoption` → `isready` 不是原子对**：`sendSetOptionAndWait` 里的 `setoption` 与 `isready` 是**两次独立的 `sendUciCommand` 调用**，各自进一次 `synchronized` 方法、各自写一次管道——两者之间存在窗口，其它线程的命令可以插在中间。`_readyOkLock` 保护的是 **latch 本身**（谁在等 `readyok`）以及「多个 setoption 对之间不互相覆盖 latch」，**不保证**这两条命令在线上连续出现。不要把「`setoption` 后面跟一条 `isready`」当成不可分割的事务。

## 选项解析

Java 侧用一个正则解析 `option` 行：

```java
"^option\\s+name\\s+(.+?)\\s+type\\s+(\\w+)(?:\\s+default\\s+(\\S+))?(?:\\s+min\\s+(\\d+))?(?:\\s+max\\s+(\\d+))?"
```

⚠️ **注意这里有个易错点**：`default` 的捕获组必须是 **`\S+`（非空白）**，不能是 `.+?`。

原因是正则的整体结构：`name` 用惰性 `(.+?)`，如果 `default` 也用惰性 `.+?`，它会匹配**最短**字符串，随后的 `min`/`max` 分组随即失败，整个正则以**单字符**默认值匹配成功。当前实现已用 `\S+` 修正。

实测（对 15 条真实 Stockfish option 行）：

```
option name Hash type spin default 16 min 1 max 1024
  → default='16'  min='1'   max='1024'   ✅
option name Threads type spin default 1 min 1 max 512
  → default='1'   min='1'   max='512'    ✅
option name UCI_Elo type spin default 1320 min 1320 max 3190
  → default='1320' min='1320' max='3190' ✅
option name Ponder type check default false
  → default='false'  min=None max=None   ✅（该选项本就无 min/max）
```

**新增或修改此正则后，请用真实 option 行回归**，而不是只测一两条。

## 选项状态必须与对局态分离

引擎的 UCI 选项分两类：

- **对局态**：Threads、Hash、MultiPV、Ponder、UCI_ShowWDL、Skill Level、UCI_LimitStrength、UCI_Elo、Move Overhead
- **分析态**：UCI_AnalyseMode、Contempt

分析态选项在分析批次结束后**必须完整还原**，否则下一次对局搜索会带着 `UCI_AnalyseMode=true` 跑——AI 表现得与分析模式不符。

还原由 `restoreGameplayOptions()` 负责，而 `EngineConfigHelper.applySettings()` **只还原对局态选项**（它不包含 `UCI_AnalyseMode` 与 `Contempt`）。两条还原路径不可互相替代。

⚠️ 相关缺陷见 [已知问题](Known-Issues)。

**round-181 数值契约**：Threads/Hash 共享上限由 `EngineConfigHelper.getThreadsCap()` / `getHashCapMB()` 提供，`getEngineSettings()` 同时返回 `threadsMax` / `hashMaxMB`；MoveOverhead、MultiPV、Skill、LimitElo 等 setter 返回持久化后的 int 值，失败返回 `-1` 由 JS 回滚并提示，越界值钳制后 Toast 显示实际值。

**round-184 配置/难度与失败边界**：

- **持久化拒绝即早退（184-A）**：`setAutoConfig` 调用 `persistField(callbacks.setAutoConfigField(enabled), "autoConfig")` 失败时直接 `return`，不切换开关、不启停硬件探测、不启动还原线程；`setGameDifficulty` 的三分支（Elo 限制、Skill 级别、关闭限制）持久化失败同样早退，不记入去重状态。
- **难度去重（184-F）**：`EngineConfigHelper` 以 `_difficultyApplied/_lastDifficultyLimitElo/_lastDifficultyElo/_lastDifficultySkill` 记录上次成功应用的难度；`difficultyMatchesLocked`/`recordDifficultyLocked`/`invalidateDifficultyLocked` 只在 `_engineOptionSendLock` 内读写。`clearLastApplied`、`applySettings`、`setEngineSkillLevel`、`setEngineLimitElo`、`setElo` 均调用失效，确保外部入口改动后下一次 `setGameDifficulty` 不会误跳过发送。`setGameDifficulty` 内 `synchronized (_engineOptionSendLock)` 仍恰好 3 处，且不引入 `_autoConfigLock`。
- **线程启动失败边界（184-B）**：4 处 `Thread.start()` 包裹 `RuntimeException | OutOfMemoryError`：硬件探测失败时 `_detectInFlight.set(false)` 并记 `hardware detection thread failed to start`（开关保持 ON，下次 `applySettings` 可重试）；autoConfig OFF 的还原线程启动失败仅记日志并保留手动值；SAF 设置导入线程失败发送 `onSettingsImportReadFailed`；PGN 读取线程失败清理 `_pgnReadThread` 并发送 `notifyPgnReadFailed(requestId, readGeneration)`。
- **设置输入规范化（184-B）**：`EngineSettingsHelper.validateSettings` 在解析前剥离单个 UTF-8 BOM（`\uFEFF`），仅剥离开头一个，不改变后续字段语义。


## 生命周期

引擎的启停由 `StockfishNative` 管理，关键状态：

| 状态 | 含义 |
|---|---|
| `engineReady` | 握手完成，可以接受搜索 |
| `shutdownRequested` | 用户已请求退出 |
| `_lifecycleGeneration` | 代际令牌，用于识别过期操作 |

**代际令牌是这套机制的关键**：并发关闭与启动时，仅靠一个 boolean 无法区分"本次尝试失败"和"用户要求退出"。已知缺陷正是因为两者被压在同一开关上——见 [已知问题](Known-Issues)。

**round-184 前台服务与通知并发（184-C/184-D）**：

- `EngineService.publishServiceRunning` 不再使用 `static synchronized`，改为内部 `synchronized (serviceOwnerLock)`，每次发布前重置 `lastDeliveredSeq = 0L`；`onCreate` 将 owner re-check、`publishServiceRunning(true)` 与 `acquireEngineWakeLock(this)` 合并进同一个 `serviceOwnerLock` 临界段（全类锁顺序固定为 `serviceOwnerLock → EngineService.class`，无反向获取）。
- `updateNotification` 在锁内取 `notificationSequence.incrementAndGet()` 作为本次票据 `mySeq`；`deliverNotification(..., mySeq)` 先检查 `mySeq < lastDeliveredSeq` 则拒绝（过期投递直接丢弃），更新后再确认 `mySeq >= lastDeliveredSeq` 才写入 `lastStatusInfo`。generation 过期取消逻辑保留，且不会取消已投递的更新通知。
- `MainActivity.flushAllState` 拆分：后台入口保留 `flushedSinceResume` 去重；`flushAllStateForced` 用于 `onTrimMemory`/`onSaveInstanceState`/`onDestroy`，强制落盘但不消费 token，`flushedSinceResume` 仅在 `onResume` 清零、仅由去重入口置位；`onPause`/`onStop`/`onUserLeaveHint` 保持去重语义。

## 引擎二进制

- Stockfish 19 arm64-universal
- SHA-256 `ffd8fc2004d3d19f9fdab95d84c92709aea92e8d3af405eda0b281b23cf1daf8`
- 100,695,968 字节
- **不在仓库内**，需自行下载，见 [从源码构建](Building)

**round-185 配置/持久化衔接**：

- `AtomicFileStore` 的复用 `CharsetEncoder` 分块写入覆盖 `PreparedWrite.prepareUtf8()` 与旧 `writeUtf8()` 路径，默认参数、8192 字符分块、孤立代理替换为 `?`、累计字节上限错误文本与 `fsync` 语义不变；不改变引擎二进制或 JNI 契约。
- `PgnCacheManager` 所有缓存子路径经 canonical containment 检查；`FileIoHelper` 规范化用户选择的绝对路径；`MainActivity` 将统计页回传 PGN 以 Base64 交给本地页面解码。桥接 API 规模保持 103（唯一名 97；`StockfishNative` 88 + `StatsActivity` 15）。

## 相关页面

- [架构](Architecture) · [代码地图](Code-Map) · [从源码构建](Building)
- [已知问题](Known-Issues) · [术语表](Glossary)
