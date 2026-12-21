# Regalia v1.2.4 round-93 — SonarCloud PR#68 Quality Gate 恢复交付报告

> 基线：远端 `9806c17`（round92 落库态），逐文件校验与本地 round92/work 零差异。
> 证据：GitHub check-run `142974785327`「SonarCloud Code Analysis」，
> `conclusion=failure`，40 条 annotations；
> output.summary = `C Reliability Rating on New Code (required >= A)`。

## 1. 输入口径与取得方式

用户给的 `sonarcloud.io/project/issues?...pullRequest=68&issueStatuses=OPEN,CONFIRMED`
仍只返回 SPA 骨架 `Loading SonarQube Cloud...`，`/api/issues/*` 被 robots
协议拒绝。本轮改用 **GitHub Checks API** 取同一 check-run 的 annotations，
拿到完整的 40 条（2 `failure` / 38 `warning`），含 issue key、文件、行号、
消息，无需猜测、无需服务端实时列表。

## 2. Quality Gate 为什么失败（关键）

`Reliability Rating on New Code` 只统计 **bug 类型 / reliability** 的
new-code issues；38 条 `warning` 基本是 maintainability code smell，
不影响该指标。把指标拉到 C 的是 2 条 `failure`：

| # | 位置 | 消息 | 真实性质 |
|---|---|---|---|
| 9 | `chess.src/ui.js:2316` | Add the "let"/"const"/"var" keyword to `_drawClaimDeclinedHash` | Sonar **逐文件**分析；绑定其实在 `game-logic.js:46` |
| 16 | `chess.src/tablebase.js:105` | 同上，`_setupFEN` | 绑定其实在 `ai-bridge.js:371` |

`build-chess.py` 把 10 个模块拼进**同一个** `<script>`，运行时不是隐式
全局；但 round-91 把它们当「误报」跳过，从未消掉，于是 gate 一直红。
**这是本轮必须纠正的判断，不是新的代码缺陷。**

修法约束：不能在 `ui.js` / `tablebase.js` 里补 `let` —— 与第一个模块里
已有的 `let` 同名，拼接后是 bundle-wide `SyntaxError`。也不能用 `NOSONAR`
（台账明确未用）。采用**显式 setter**：在绑定所在模块声明
`_setDrawClaimDeclinedHash()` / `_setSetupFEN()`，把全部 8 处跨模块裸写
（不只被标注的 2 行）改道过去。逐文件分析只看到函数调用，runtime 仍是
同一个词法绑定，零行为变化。

## 3. 40 条逐条处置（25 采纳 / 15 剔除）

### 3.1 采纳（25）

| 组 | 条数 | 处置 |
|---|---|---|
| 2 条 `failure` reliability | 2 | 全部 8 处跨模块裸写改道 setter |
| `game-logic.js` 死变量 | 3 | `_cr` / `_isZeroDist` / `_rookPending`（round-91 删 960 兜底后的残留）删除 |
| `volatile int ++` 竞态 | 2 | `MainActivity` / `StatsActivity` 改 `AtomicInteger.incrementAndGet()` + `.get()` 比较 |
| 超线性正则 | 1 | `stats.html` 非引号 `[FEN]` 分支改线性扫描 |
| 嵌套三元 | 1 | `ui.js` 提取为 `if` |
| 合并 if | 1 | `PgnCacheManager.java:245` |
| `.includes()` | 2 | `stats.html` |
| `Number.parseInt` / `Number.isNaN` | 2 | `stats.html` |
| `for...of` | 6 | `stats.html`（索引仅用于读元素，逐个核对循环体） |
| optional chain | 5 | `ai-bridge.js` ×4 / `tablebase.js` ×1（逐个核对假值语义） |

### 3.2 剔除（15，逐类理由）

| 类 | 条数 | 理由 |
|---|---|---|
| 命名规范 `^[a-z][a-zA-Z0-9]*$` | 7 | `_pgnReadThread` / `_pendingExport*ByCode` / `PgnCacheManager` 4 个方法名是项目既定 `_camelCase` 私有成员风格，重命名牵连广且零收益 |
| 注释掉的代码块 | 3 | `EngineSettingsHelper.java:411/428`、`StockfishNative.java:4228` 是文档注释里带反引号的示例引用，不是废弃代码；round-90 已核定 |
| `Remove this assignment of "p2"` | 1 | `stats.html` RAV 展平的有意跳步 `p2=spans[si].e-1`，删掉会把原嵌套 RAV 逐字符拼回去，功能回归 |
| `typeof` 直接比较 | 4 | 安全但零收益；同段 5364/5365 的跨模块变量仍需 `typeof` 防御，历史筛选报告明确禁止顺手一起改 |

## 4. 原子变更链（避免 04:43 CodeRabbit Major 复现）

`chess.src/` 改动 → `build-chess.py` 两次重建逐字节一致 →
`chess.html` = 25,301 LF / 1,557,856 B / `4686d017c6d5c2e6b0c365f1772ae9a59a8c3fc58a3681d70c4a4307913b9766`
→ v11 + v13 `source_archive.py` `BUNDLE_SHA256` → 7 份 `README.license`
→ `PATCH-NOTES.md` 置顶 + `worklog.md` 尾追加 + 本报告。

**04:43 CodeRabbit Major 复核**：邮件称 `verifier/v11/source_archive.py`
的 pin (`e85fa2cb...`) 与 `chess.html` 摘要 (`ab4b0aea...`) 不一致，
`verify()` 会报 source bundle hash mismatch。邮件自带
`Addressed in commits 22fcf35 to 9806c17`；实测远端 `9806c17` 的
`chess.html`、v11 pin、v13 pin **三者全为 `e85fa2cb...`，一致**。
该报错来自 22fcf35 之前的中间提交，已闭环。本轮再次改 `chess.src`，
因此把「pin 与 bundle 同批次落地」列为强制项：`upload.zip` 与
`Regalia-round93-direct-push.zip` 必须一起上传，不可只传其一。

## 5. 仍然存在的观测（不谎称已解决）

- **Java annotations 未被 `sonar.exclusions` 消除**：round-92 在
  `sonarcloud.yml` 加了 `-Dsonar.exclusions=**/*.java`，但本次 40 条里
  仍有约 14 条 Java 条目 —— PR decoration 由 SonarCloud 服务端分析产生，
  workflow 的 `args` 未影响它。本轮因此**直接修 Java 源码**（2 个
  AtomicInteger + 1 个 merged if），而不是依赖排除配置。恢复完整
  Java 分析仍需独立构建轮（build step + `sonar.java.binaries`）。
- **7 条命名规范 / 3 条注释块 / 1 条 p2 / 4 条 typeof** 会在服务端
  继续显示 OPEN；它们是 maintainability 项，不影响 Reliability Rating。
  若要求在 UI 上清零，需在 SonarCloud 标 Accept / False Positive，或
  单独一轮风格重构 —— 本轮不擅自扩大改动面。
- **Coverage on New Code 0.0%**：该 job 不跑测试、不产出覆盖率报告，
  仍是欠账；属独立轮次。
- `build.gradle` `abortOnError`、1.2.4 APK 重签、`main`/PR #68 冲突：
  门禁契约轮 / 发布链 / 人工确认项，不在源码包。

## 6. 落地顺序

1. 直推 `Regalia-round93-direct-push.zip`（v11/v13 `source_archive.py`，
   已含新 pin）—— 这两个路径被上传通道 preflight 结构性跳过，放进
   `upload.zip` 会白传。
2. 删除根目录旧 `upload.zip`，放本轮 `upload.zip`。
3. 触发全链 → 绿 → bot 提交 → 只读复核再绿。
4. 核对：`git ls-tree -r --name-only HEAD > /tmp/r93_tree.txt` 后
   `! grep -qi 'upload\.zip' /tmp/r93_tree.txt`；
   `BUNDLE_SHA256` == 落地 `chess.html` 摘要。

## 7. 验收

见包外 `Regalia-round93-交付核对.md`：v13 38/38、v11 27/27、
`rav-flatten-diff` 11/11、source-checks 24/24、syntax-checks OK、
integration 19/19、自建回归 N/N；preflight skipped=0 / rejected=0；
落地模拟零漂移。
