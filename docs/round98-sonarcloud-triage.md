# round98 — SonarCloud PR#68 OPEN/CONFIRMED 全量筛选分类账

> 数据源：GitHub check-run `144109772393` annotations API（`https://api.github.com/repos/YDW99/Regalia/check-runs/144109772393/annotations?per_page=100`），扫描时间 2026-12-03 08:16:24Z，Quality Gate **failed**：`C Reliability Rating on New Code (required ≥ A)`。
> 全量 **50 条**（14 `failure` / 36 `warning`），`page=2` 返回 `[]`，无更多分页。SonarCloud 页面本身仍为 SPA 骨架、`/api/issues/search` 403；本表不臆造条数，每条都带官方 issue key。

| 标签 | 条数 | 处置 |
|---|---:|---|
| **T1 已修** | **23** | 本批原子写入，见下表 |
| **T2 剔除（误报 / 规则例外）** | **22** | **不改代码**；在 Sonar UI 标 False Positive / Won't Fix，理由见下表（D6=a，禁止无理由 `// NOSONAR`） |
| **T4 转后续** | **5** | 重构风险或优先度 6，不塞进本批 |

## T1 — 已修（23 条）

| # | 级别 | 文件:行 | 规则消息 | 处置 |
|---:|---|---|---|---|
| 2 | failure | `StockfishNative.java:451` | Define a constant instead of duplicating this literal "engineEvalDeepBeginBatch" 3 times. | 提常量 `TAG_EVAL_DEEP_BEGIN`。 |
| 6 | failure | `tablebase.js:2016` | Replace "var" with "let" or "const", which are scoped to the block that declares them. | `var`→`let`（局部，无提升依赖）。 |
| 7 | failure | `StockfishNative.java:1324` | Define a constant instead of duplicating this literal "engineGoTimed" 4 times. | 提常量 `TAG_GO_TIMED`。 |
| 9 | failure | `StockfishNative.java:552` | Define a constant instead of duplicating this literal "Unknown" 4 times. | 提常量 `UNKNOWN_AUTHOR`。 |
| 12 | failure | `ui-interactions.js:736` | Add the "let", "const" or "var" keyword to this declaration of "_settingsImportGen" to make it explicit. | `_bumpSettingsImportGen()` setter 改道（声明在 ai-bridge.js:467）。 |
| 14 | failure | `ui-interactions.js:872` | Add the "let", "const" or "var" keyword to this declaration of "boardFlipped" to make it explicit. | `_flipBoardFlipped()` setter 改道（声明在 game-logic.js:48）。 |
| 18 | failure | `tablebase.js:1250` | Replace "var" with "let" or "const", which are scoped to the block that declares them. | `var`→`const`（函数作用域，catch 仍可见；原注释不准确已更正）。 |
| 20 | warning | `ai-bridge.js:4386` | Prefer using an optional chain expression instead, as it's more concise and easier to read. | 同行改写为 `if(myDialog)myDialog.remove();`。 |
| 22 | failure | `StockfishNative.java:1411` | Define a constant instead of duplicating this literal "engineHint" 4 times. | 提常量 `TAG_HINT`。 |
| 24 | failure | `EngineConfigHelper.java:264` | Define a constant instead of duplicating this literal "Threads" 5 times. | 提常量 `OPT_THREADS`。 |
| 25 | warning | `game-logic.js:3696` | Prefer using an optional chain expression instead, as it's more concise and easier to read. | C-01 重写用 `?.`。 |
| 26 | warning | `game-logic.js:3694` | Prefer using an optional chain expression instead, as it's more concise and easier to read. | C-01 重写用 `?.`。 |
| 28 | warning | `game-logic.js:3698` | Prefer using an optional chain expression instead, as it's more concise and easier to read. | C-01 重写用 `?.`。 |
| 29 | warning | `game-logic.js:3714` | Handle this exception, don't catch it at all, or explain in a comment why it is ignored. | catch 加理由注释并记 warn，不再静默吞。 |
| 31 | warning | `stats.html:3837` | Consider moving declaration of '_q' as it is referenced outside current binding context. | `var _q`→`let _q`。 |
| 33 | warning | `ChessApp.java:135` | Remove this block of code, fill it in, or add a comment explaining why it is empty. | 空 catch 补「best-effort、不得掩盖原始崩溃」理由。 |
| 35 | failure | `StockfishNative.java:1435` | Define a constant instead of duplicating this literal "engineEval" 4 times. | 提常量 `TAG_EVAL`。 |
| 36 | failure | `EngineService.java:184` | Make the enclosing method "static" or remove this set. | static helper `publishDeferredStartFailure()`，onCreate 不再写 static 字段。 |
| 39 | warning | `ai-bridge.js:4386` | Prefer `childNode.remove()` over `parentNode.removeChild(childNode)`. | `childNode.remove()`。 |
| 42 | failure | `StockfishNative.java:1488` | Define a constant instead of duplicating this literal "engineEvalDeep" 4 times. | 提常量 `TAG_EVAL_DEEP`。 |
| 45 | warning | `game-logic.js:3692` | Prefer using an optional chain expression instead, as it's more concise and easier to read. | C-01 重写用 `?.`。 |
| 48 | warning | `ui-interactions.js:727` | Prefer using an optional chain expression instead, as it's more concise and easier to read. | `!_r94DialogNode?.parentNode`。 |
| 50 | warning | `ai-bridge.js:4819` | Remove this "continue" that does not affect the flow of execution. | 删除循环体末尾无效 `continue`。 |

## T2 — 剔除（22 条，供 Sonar UI 标注）

| # | 文件:行 | 规则消息 | 反证 / 理由 |
|---:|---|---|---|
| 3 | `StockfishNative.java:426` | Rename this field "_engineExecutor" to match the regular expression '^[a-z][a-zA-Z0-9]*$'. | 项目 Java/JS 私有成员既定 `_camelCase` 风格；改名牵动大量引用与历史台账，零收益。 |
| 5 | `EngineConfigHelper.java:110` | Rename this field "_autoConfigLock" to match the regular expression '^[a-z][a-zA-Z0-9]*$'. | 同上，命名规范与项目风格冲突。 |
| 10 | `StatsActivity.java:118` | Rename this field "_pgnReadThread" to match the regular expression '^[a-z][a-zA-Z0-9]*$'. | 同上。 |
| 11 | `ai-bridge.js:4695` | Compare with `undefined` directly instead of using `typeof`. | 跨模块 `typeof` 防御必要（10 模块拼一个 script）；直接比较零收益且可能 ReferenceError。 |
| 13 | `EngineService.java:463` | This block of commented-out lines of code should be removed. | 文档注释里带反引号的示例引用，不是注释掉的代码；项目纪律要求保留溯源注释。 |
| 15 | `PgnCacheManager.java:372` | Rename this method name to match the regular expression '^[a-z][a-zA-Z0-9]*$'. | 同上。 |
| 16 | `ui.js:5906` | Compare with `undefined` directly instead of using `typeof`. | 同上。 |
| 17 | `game-logic.js:1629` | Compare with `undefined` directly instead of using `typeof`. | 同上（boardFlipped 声明在 game-logic.js）。 |
| 19 | `ui.js:5382` | Compare with `undefined` directly instead of using `typeof`. | 同上。 |
| 21 | `StockfishNative.java:4187` | Replace this instanceof check and cast with 'instanceof MainActivity mainactivity' | `instanceof MainActivity mainactivity` 是 Java 16 模式匹配；项目 minSdk 23 / Java 8 不支持，照改必编译失败。 |
| 27 | `stats.html:3996` | Remove this assignment of "p2". | **误报**：`p2=spans[si].e-1` 是 RAV 展平跳过原区间的有意跳步，删除会把嵌套变例重新拼回，功能回归。 |
| 30 | `PgnCacheManager.java:358` | Rename this method name to match the regular expression '^[a-z][a-zA-Z0-9]*$'. | 同上。 |
| 32 | `StockfishNative.java:307` | Rename this field "_evalDeepBatchSeq" to match the regular expression '^[a-z][a-zA-Z0-9]*$'. | 同上。 |
| 34 | `EngineSettingsHelper.java:446` | This block of commented-out lines of code should be removed. | 同上：注释描述的是另一处 clamp 的实现意图。 |
| 37 | `StockfishNative.java:4505` | This block of commented-out lines of code should be removed. | 同上：带反引号的行号引用。 |
| 38 | `StockfishNative.java:308` | Rename this field "_evalDeepBatchActiveSeq" to match the regular expression '^[a-z][a-zA-Z0-9]*$'. | 同上。 |
| 41 | `MainActivity.java:551` | Rename this field "_bridgeReloadDone" to match the regular expression '^[a-z][a-zA-Z0-9]*$'. | 同上。 |
| 43 | `PgnCacheManager.java:342` | Rename this method name to match the regular expression '^[a-z][a-zA-Z0-9]*$'. | 同上。 |
| 44 | `StockfishNative.java:585` | Simplify this regular expression to reduce its complexity from 27 to the 20 allowed. | `OPTION_PATTERN` 解析 UCI option 行，拆正则会改变捕获组语义；无 profiling 证据，不动。 |
| 46 | `SafPickerHelper.java:127` | Rename this field "_pendingExportByCode" to match the regular expression '^[a-z][a-zA-Z0-9]*$'. | 同上。 |
| 47 | `StatsActivity.java:121` | Rename this field "_statsDestroyed" to match the regular expression '^[a-z][a-zA-Z0-9]*$'. | 同上。 |
| 49 | `ui.js:5383` | Compare with `undefined` directly instead of using `typeof`. | 同上。 |

## T4 — 转后续（5 条）

| # | 文件:行 | 规则消息 | 原因 |
|---:|---|---|---|
| 1 | `StockfishNative.java:3862` | Extract this nested try block into a separate method. | 嵌套 try 抽方法属结构重构，需独立回归轮。 |
| 4 | `PgnCacheManager.java:169` | Remove or merge the dangling Javadoc comment(s). | dangling Javadoc 清理，转后续轮。 |
| 8 | `StockfishNative.java:1207` | Refactor this method to reduce its Cognitive Complexity from 17 to the 15 allowed. | 认知复杂度 17→15，重构 `engineGoInternal` 风险高于收益，转后续轮。 |
| 23 | `ai-bridge.js:5415` | Refactor this function to reduce its Cognitive Complexity from 20 to the 15 allowed. | 认知复杂度 20→15，重构批量分析终止函数风险高，转后续轮。 |
| 40 | `game-logic.js:3709` | Prefer using an optional chain expression instead, as it's more concise and easier to read. | optional chain 简化，优先度 6，不与本批冲突时再做。 |

## 质量门说明

- `Reliability Rating = C` 的直接来源是 **#12 / #14**（SonarJS `S2703`，BUG 类）：两个变量在别的模块已用 `let` 声明，但 Sonar 逐文件分析把跨模块裸写判为隐式全局。按 round-93 已验证的 setter 改道法消除，**不补 `let`**（会与已有绑定同名导致 bundle 级 SyntaxError），**不用 `NOSONAR`**。
- 其余 12 条 `failure` 是 code smell（S1192 重复字面量 / S3776 认知复杂度 / S3504 var / S2696 static 写入），不影响 Reliability Rating；本批修了可安全修的，认知复杂度重构转 T4。
- 复跑后若仍有 OPEN 项，回到本表重新分类，**不写「已清零」**。

## 原始 issue key（逐条可回溯）

- #1 `AaI6-d7m0BK0JTTOCCfv` — `Extract this nested try block into a separate method.`
- #2 `AaI0COb9sE3Um5ejOqHm` — `Define a constant instead of duplicating this literal "engineEvalDeepBeginBatch" 3 times.`
- #3 `AaI0COb9sE3Um5ejOqHu` — `Rename this field "_engineExecutor" to match the regular expression '^[a-z][a-zA-Z0-9]*$'.`
- #4 `AaI6-d5O0BK0JTTOCCfu` — `Remove or merge the dangling Javadoc comment(s).`
- #5 `AaI0eDaG4fXp5ZvxYcyD` — `Rename this field "_autoConfigLock" to match the regular expression '^[a-z][a-zA-Z0-9]*$'.`
- #6 `AaI0COfxsE3Um5ejOqIA` — `Replace "var" with "let" or "const", which are scoped to the block that declares them.`
- #7 `AaI0COb9sE3Um5ejOqHs` — `Define a constant instead of duplicating this literal "engineGoTimed" 4 times.`
- #8 `AaI0COb9sE3Um5ejOqHv` — `Refactor this method to reduce its Cognitive Complexity from 17 to the 15 allowed.`
- #9 `AaI0COb9sE3Um5ejOqHo` — `Define a constant instead of duplicating this literal "Unknown" 4 times.`
- #10 `AaIvgbNK34L8yPLcdUJM` — `Rename this field "_pgnReadThread" to match the regular expression '^[a-z][a-zA-Z0-9]*$'.`
- #11 `AaIvgbP534L8yPLcdUJO` — `Compare with `undefined` directly instead of using `typeof`.`
- #12 `AaI0eDgx4fXp5ZvxYcyM` — `Add the "let", "const" or "var" keyword to this declaration of "_settingsImportGen" to make it explicit.`
- #13 `AaI0COZEsE3Um5ejOqHf` — `This block of commented-out lines of code should be removed.`
- #14 `AaI0COfGsE3Um5ejOqH7` — `Add the "let", "const" or "var" keyword to this declaration of "boardFlipped" to make it explicit.`
- #15 `AaIsave_jEa4oEguNk90` — `Rename this method name to match the regular expression '^[a-z][a-zA-Z0-9]*$'.`
- #16 `AaI0COeqsE3Um5ejOqH4` — `Compare with `undefined` directly instead of using `typeof`.`
- #17 `AaI0COdmsE3Um5ejOqH2` — `Compare with `undefined` directly instead of using `typeof`.`
- #18 `AaI0COfxsE3Um5ejOqH9` — `Replace "var" with "let" or "const", which are scoped to the block that declares them.`
- #19 `AaIvgbTk34L8yPLcdUJR` — `Compare with `undefined` directly instead of using `typeof`.`
- #20 `AaI0eDe04fXp5ZvxYcyJ` — `Prefer using an optional chain expression instead, as it's more concise and easier to read.`
- #21 `AaI0COb9sE3Um5ejOqHx` — `Replace this instanceof check and cast with 'instanceof MainActivity mainactivity'`
- #22 `AaI0COb9sE3Um5ejOqHp` — `Define a constant instead of duplicating this literal "engineHint" 4 times.`
- #23 `AaI6-d800BK0JTTOCCfx` — `Refactor this function to reduce its Cognitive Complexity from 20 to the 15 allowed.`
- #24 `AaI0COZisE3Um5ejOqHg` — `Define a constant instead of duplicating this literal "Threads" 5 times.`
- #25 `AaI6-d9_0BK0JTTOCCf2` — `Prefer using an optional chain expression instead, as it's more concise and easier to read.`
- #26 `AaI6-d9_0BK0JTTOCCf1` — `Prefer using an optional chain expression instead, as it's more concise and easier to read.`
- #27 `AaIsavs2jEa4oEguNk-g` — `Remove this assignment of "p2".`
- #28 `AaI6-d9_0BK0JTTOCCf4` — `Prefer using an optional chain expression instead, as it's more concise and easier to read.`
- #29 `AaI6-d9_0BK0JTTOCCf7` — `Handle this exception, don't catch it at all, or explain in a comment why it is ignored.`
- #30 `AaIvgbLy34L8yPLcdUJL` — `Rename this method name to match the regular expression '^[a-z][a-zA-Z0-9]*$'.`
- #31 `AaIzi5-iNjlQicGSYeEh` — `Consider moving declaration of '_q' as it is referenced outside current binding context.`
- #32 `AaI0eDdd4fXp5ZvxYcyF` — `Rename this field "_evalDeepBatchSeq" to match the regular expression '^[a-z][a-zA-Z0-9]*$'.`
- #33 `AaI0COY6sE3Um5ejOqHe` — `Remove this block of code, fill it in, or add a comment explaining why it is empty.`
- #34 `AaIzEPqpvPPsmmzWktdP` — `This block of commented-out lines of code should be removed.`
- #35 `AaI0COb9sE3Um5ejOqHl` — `Define a constant instead of duplicating this literal "engineEval" 4 times.`
- #36 `AaI6-d1m0BK0JTTOCCfr` — `Make the enclosing method "static" or remove this set.`
- #37 `AaIsavkHjEa4oEguNk92` — `This block of commented-out lines of code should be removed.`
- #38 `AaI0eDdd4fXp5ZvxYcyG` — `Rename this field "_evalDeepBatchActiveSeq" to match the regular expression '^[a-z][a-zA-Z0-9]*$'.`
- #39 `AaI0eDe04fXp5ZvxYcyK` — `Prefer `childNode.remove()` over `parentNode.removeChild(childNode)`.`
- #40 `AaI6-d9_0BK0JTTOCCf6` — `Prefer using an optional chain expression instead, as it's more concise and easier to read.`
- #41 `AaI0eDcG4fXp5ZvxYcyE` — `Rename this field "_bridgeReloadDone" to match the regular expression '^[a-z][a-zA-Z0-9]*$'.`
- #42 `AaI0COb9sE3Um5ejOqHr` — `Define a constant instead of duplicating this literal "engineEvalDeep" 4 times.`
- #43 `AaIsave_jEa4oEguNk9z` — `Rename this method name to match the regular expression '^[a-z][a-zA-Z0-9]*$'.`
- #44 `AaI0COb9sE3Um5ejOqHz` — `Simplify this regular expression to reduce its complexity from 27 to the 20 allowed.`
- #45 `AaI6-d9_0BK0JTTOCCfz` — `Prefer using an optional chain expression instead, as it's more concise and easier to read.`
- #46 `AaI0COZwsE3Um5ejOqHh` — `Rename this field "_pendingExportByCode" to match the regular expression '^[a-z][a-zA-Z0-9]*$'.`
- #47 `AaI2WpKlJLddAEGKrDn7` — `Rename this field "_statsDestroyed" to match the regular expression '^[a-z][a-zA-Z0-9]*$'.`
- #48 `AaI0eDgx4fXp5ZvxYcyL` — `Prefer using an optional chain expression instead, as it's more concise and easier to read.`
- #49 `AaIvgbTk34L8yPLcdUJS` — `Compare with `undefined` directly instead of using `typeof`.`
- #50 `AaI0COc1sE3Um5ejOqH0` — `Remove this "continue" that does not affect the flow of execution.`
