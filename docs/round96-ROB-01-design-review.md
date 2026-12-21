# ROB-01 设计评审结论：`START_STICKY` 是否改为 `START_NOT_STICKY`

> round96 / W3-2 · **只评审，不改默认值**
> 证据等级：静态代码确认；**未做真机 / 模拟器 instrumentation**
> 结论：**本轮保留 `START_STICKY`**，把切换列为需要真机验证的独立设计决策

---

## 1. 现状（round95 树静态确认）

| 位置 | 行为 |
|---|---|
| `EngineService.java:212-216` | `onStartCommand()` 无条件 `return START_STICKY` |
| `EngineService.java:159-208` | `onCreate()` 构建通知 → 前台化 → 取 **30 分钟** wake lock |
| `EngineService.java:280-284` | `buildNotification()` 在 `lastStatusInfo` 为空时直接写「引擎分析运行中」 |
| `EngineService.retryStartIfPending(Context)`（round95 新增） | `MainActivity.onResume()` 只传 `getApplicationContext()`，重试的是**前台服务启动**，不携带任何分析参数（round97 B02 更正；原表述「主动重试挂起的分析请求」不成立） |

两条恢复路径是不同的：

- **STICKY 路径**：进程被系统回收后，Android 用 `intent == null` 重建服务；
  此时没有原始请求参数，服务只能靠自己持久化的状态恢复。
- **retry 路径**：Activity 回到前台时调用 `retryStartIfPending(Context)`。
  round97 B02 更正：该方法只检查一个**进程级静态 volatile** `startPending`，
  为 false 就直接返回；为 true 时只重新 `startForegroundService()`，
  **不携带任何原始分析参数**，也不重建批量分析进度。进程被杀后该标志丢失，
  所以「批量分析能靠此路径续上」**尚未建立**，只有前台服务保活被重试。

所以「改 `NOT_STICKY` 会破坏 round95 的 retry」这个担心**不成立**：两者不共享
触发入口。真正会改变的是「**用户没有重新打开 Activity、但系统把进程杀掉后**
后台批量分析是否还能自己续上」。

## 2. 两种取值的语义差

| | `START_STICKY`（当前） | `START_NOT_STICKY`（候选） |
|---|---|---|
| 被系统回收后 | 系统自动重建服务，`onStartCommand` 收到 null intent | 不自动重建；等下次显式 `startService()` |
| null intent 时 | 必须能自恢复，否则会起一个「空壳前台服务」 | 不会发生 |
| 资源风险 | 空壳服务可能再次建通知 + 取 30 分钟 wake lock，展示「引擎分析运行中」但实际没有分析 | 无 |
| 用户体验 | 后台长分析在进程回收后有机会续上 | 后台分析静默终止，直到用户回前台 |
| 与 retry 路径 | 并存，两条路径 | 只靠 Activity 前台重试 |

## 3. 真正的风险点不是 STICKY 本身

报告 ROB-01 点名的是「静默空 intent 复活」。但把它拆开看：

1. `buildNotification()` 在无 `lastStatusInfo` 时写「引擎分析运行中」——
   这是**可能误导用户的文案**，与 STICKY 与否无关（正常启动早期也会出现）。
2. 30 分钟 wake lock 是在 `onCreate()` 无条件取的；若复活后没有任何待恢复
   分析，就会白占 30 分钟。
3. 是否真的存在「复活后无 pending 工作」取决于 `retryStartIfPending()` 的
   pending 标记是否持久化，以及进程被杀时批量分析的进度是否可恢复——
   **这两点在当前静态代码里无法证明**。

因此直接把默认值改成 `NOT_STICKY` 只是把风险从「可能的空壳复活」换成
「确定的后台分析静默丢失」，并没有解决文案与 wake lock 的条件化问题。

## 4. 决策

**本轮不改 `START_STICKY`**。按规划书 §6 W3-2 的口径，先出评审结论，
把默认值切换留到具备真机数据的独立轮次。理由：

- 报告自标「静态确认、待真机验证」，无系统回收实测；
- 改默认值会动「后台批量分析恢复语义」，属于产品行为决策，不是无脑清理；
- 更合理的修复顺序是先做**条件化**（只在确实有 pending 工作时取 wake lock、
  通知文案区分「恢复中 / 运行中 / 空闲」），再决定是否还需要 STICKY。

## 5. 切换前必须完成的真机 / 模拟器用例

| # | 用例 | 期望观测 |
|---|---|---|
| 1 | 启动后台批量分析 → `adb shell am kill <pkg>`（或系统低内存回收）→ 不回到前台，等待 60s | STICKY 下服务是否重建、`lastStatusInfo` 是否为空、通知文案、wake lock 是否实际持有 |
| 2 | 同上但改为 `START_NOT_STICKY` 构建 | 服务不重建；回到前台后 `retryStartIfPending()` 是否把分析完整续上、是否有重复计算 |
| 3 | 分析进行到一半被回收，分别测两种取值 | 进度恢复 / 结果一致性 / 是否出现重复 bestmove 消费 |
| 4 | 无任何 pending 工作时回收进程 | 是否出现「空壳前台服务 + 30 分钟 wake lock」 |
| 5 | 通知文案三态（恢复中 / 运行中 / 空闲） | 不再出现无分析却显示「引擎分析运行中」 |
| 6 | HyperOS 3 / 原生 Android 各一份 | OEM 冻结策略差异对两条恢复路径的影响 |

观测手段：`dumpsys activity services`、`dumpsys power`、`logcat` 的
`EngineService` / `retryStartIfPending` 标签、通知栏文案截图。
**JS / 静态测试不得替代上述 instrumentation**。

## 6. 本轮落地范围

- 新增本评审文档（无行为改动）。
- `PATCH-NOTES.md` / `worklog.md` / 7 份 `README.license` 如实写明
  「ROB-01 仅评审、未改默认值」。
- 未改：`EngineService.java` 的 `onStartCommand` 返回值、`onCreate()` 的
  wake lock、`buildNotification()` 文案、`retryStartIfPending()`。
