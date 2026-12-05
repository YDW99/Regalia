# 引擎集成

> **适用范围**：v1.2.4 (versionCode 10204) · `upload` 分支 @ `7906f616`
> **事实来源**：`src/main/java/com/Regalia/StockfishNative.java`、`src/main/assets/chess.src/ai-bridge.js`
> **最后核对**：2026-12-05 · 核对方式：`grep -n "OPTION_PATTERN" src/main/java/com/Regalia/StockfishNative.java`

<!-- AI-GEN: AI assisted. This document was AI-assisted and has been
     reviewed for AGPL v3 compliance. -->

## 一句话结论

引擎通过 UCI 协议与本地 `libstockfish.so` 进程通信，Java 侧负责生命周期与协议解析，JS 侧通过 `ai-bridge.js` 发起请求与渲染结果。

## 通信模型

| 方向 | 载体 |
|---|---|
| Java → 引擎 | `ProcessBuilder("libstockfish.so")`，命令写入 stdin，**由单线程执行器串行发出** |
| 引擎 → Java | stdout 由独立读取线程逐行读取，解析 `info` / `bestmove` / `option` / `id` |
| JS → Java | `AndroidBridge.<方法>()`，当前 **<!-- fact:bridge-methods -->105<!-- /fact --> 个** `@JavascriptInterface` 方法声明 |
| Java → JS | `postJsCallback("<jsFn>(<payload>)")` |

**串行化是刻意的**：UCI 命令若交叉，引擎会收到非法序列。SF-Exec 单线程执行器保证 `go` / `stop` / `setoption` / `isready` 不交叉。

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

## 生命周期

引擎的启停由 `StockfishNative` 管理，关键状态：

| 状态 | 含义 |
|---|---|
| `engineReady` | 握手完成，可以接受搜索 |
| `shutdownRequested` | 用户已请求退出 |
| `_lifecycleGeneration` | 代际令牌，用于识别过期操作 |

**代际令牌是这套机制的关键**：并发关闭与启动时，仅靠一个 boolean 无法区分"本次尝试失败"和"用户要求退出"。已知缺陷正是因为两者被压在同一开关上——见 [已知问题](Known-Issues)。

## 引擎二进制

- Stockfish 19 arm64-universal
- SHA-256 `ffd8fc2004d3d19f9fdab95d84c92709aea92e8d3af405eda0b281b23cf1daf8`
- 100,695,968 字节
- **不在仓库内**，需自行下载，见 [从源码构建](Building)

## 相关页面

- [架构](Architecture) · [代码地图](Code-Map) · [从源码构建](Building)
- [已知问题](Known-Issues) · [术语表](Glossary)
