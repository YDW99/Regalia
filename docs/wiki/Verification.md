# 验证与门禁

> **适用范围**：v1.2.5 (versionCode 10205) · 下表门禁清单核对自当前源码树（含 round-114／115／116 运行器与 round-186/186b 契约）
> **历史审查基线**：`a04b7c0` + round-113 工作树（2026-12-06 核对，仅作历史对照，不覆盖下表 round-114 及之后的条目）
> **事实来源**：`verifier/`、`.github/workflows/`、本地可复现验证
> **最后核对**：2026-12-21 · 核对方式：解析全部 workflow、复跑双门禁与 wiki 门禁；round-180 本地 F01/F02/F03 证据见 `verifier/runs/round180-a11y-*.json|log`；round-186 本地契约 34/34、PGN 线性 26/26（round-186b）、Chromium 几何与最终交付报告见 round-186/186b 交付说明

<!-- AI-GEN: AI assisted. This document was AI-assisted and has been
     reviewed for AGPL v3 compliance. -->

## 一句话结论

仓库有一套自建验证器（`verifier/v1`…`v13`，**无 v12**），覆盖构建确定性、原子写、PGN 解析、APK 签名与许可归档；但它**不替代 CI**，两者是并列的两道关。

## 验证器结构

| 目录 | 内容 |
|---|---|
| `verifier/v1` … `v13` | 12 个版本的验证脚本（**没有 v12**）。当前主用 **v11 + v13 双门禁**：v11 `source-gate.py` **<!-- fact:v11-gate-lines -->982<!-- /fact --> 行**、v13 **<!-- fact:v13-gate-lines -->1204<!-- /fact --> 行**，另有 round-109 抽出的共享模块 `verifier/v11/_gate_common.py` **<!-- fact:gate-common-lines -->630<!-- /fact --> 行**（20 个逐字节相同的名字，**不含 `check(`**） |
| `verifier/runs/` | 历史运行日志，append-only；数量会增长，不把某个历史计数当作当前事实 |
| `verifier/README.md` | 逐版本追加的索引（append-only，本身就是一份"变更日志"） |

当前主用版本是 **v13**。其关键脚本：

| 脚本 | 作用 |
|---|---|
| `source-checks.py` | 源码结构断言 |
| `source-gate.py` | 源码门禁 |
| `source_archive.py` | 源码归档与指纹校验（钉住 bundle / 引擎 / 密钥 SHA-256） |
| `verify-apk.py` | APK 签名与元数据校验 |
| `atomic-file-store-test.py` | `AtomicFileStore` 故障注入测试 |
| `syntax-checks.py` | JS 语法检查 |
| `perft-test.js` | 走法生成正确性 |
| `draw-claim-scope-test.js` | 和棋申领作用域与 round-194b 弹窗 emoji 标签/码点契约 |
| `eval-persistence-test.js` | 评估持久化 |
| `rav-dedup-test.js` / `rav-flatten-diff.js` | 变例去重与扁平化 |
| `build-concurrency.py` | 并发构建一致性 |
| `ndk-check.py` | NDK 相关检查 |
| `archive_scan.py` + `archive-scan-lzma-test.py` | 归档扫描 |
| `wiki-facts.py` | 复算 wiki 页面里 `<!-- fact:KEY -->` 标记的易变数字，与仓库真值比对 |
| `wiki-links.py` | wiki 内部链接、仓库路径与页头版本号校验 |
| `wiki-ledger.py` | 当前状态许可台账与 bundle 指针校验 |

## CI 触发面（当前真实状态）

`upload` 分支当前 **<!-- fact:workflow-count -->13<!-- /fact --> 个** workflow（`sonarcloud.yml` 在 `main` 上存在、在 `upload` 上已被删除，因此 SonarCloud **不再在 `upload` 上运行**）：

| Workflow | 触发分支 / 路径 |
|---|---|
| `android-ci.yml` | `main`, `master`, `upload` |
| `codeql.yml` | `main`, `upload` |
| `mobsf.yml` | `main`, `upload` |
| `pmd.yml` | `main`, `upload` |
| `semgrep.yml` | `main`, `upload` |
| `kimi-review.yml` | 目标分支为 `main` 或 `upload` 的 PR；PR 带 `no-ai-review` 标签或描述含 `<!-- no-ai-review -->` 时跳过 `review` 作业 |
| `release-helper.yml` | `release` 事件（created / published） |
| `unzip-folder-optimized.yml` | `push`（`paths: ['upload.zip', '.github/workflows/unzip-folder-optimized.yml']`）+ `pull_request` + `workflow_dispatch` |
| `publish-wiki.yml` | `push` 到 `upload`，且路径仅限 `docs/wiki/**` 或该 workflow 自身；另有 `workflow_dispatch`。先跑三个 wiki 门禁，通过才镜像发布 |
| `greetings.yml` / `issue-auto-label.yml` / `summary.yml` / `stale.yml` | issue / PR / 定时 / 手动触发，以各文件 `on:` 为准 |

复算：解析 `.github/workflows/*.yml` 的 `on:` 与 `jobs:`，不要只用 `branches:` 猜触发面。

⚠️ `kimi-review.yml` 的 `on.pull_request.branches: [main, upload]` 过滤的是 PR 的**目标分支（base）**，不是 head 分支；按 head 仓库过滤 fork 的条件位于 job 级 `if`。

## 三件必须知道的事

### 1. CI 构建 debug APK，但不交付 release APK

`android-ci.yml` 的 `debug-package` job 会从无既有 debug key 的状态运行 `assembleDebug`，确认 AGP 重新生成标准 debug key，寻找 `build/outputs/apk/debug/` 下唯一 APK 并用 `apksigner` 验签。它**不上传 debug key 或 APK**，也不证明 release 的 v1/v2/v3 签名。发布版仍按 [从源码构建](Building) 的本地签名流程交付；GitHub Actions 实跑状态与本地构建证据必须分别记录。

### 2. Lint 已是阻断门禁，但 0 error 不等于 0 warning

`build.gradle` 设置 `abortOnError true`、`checkReleaseBuilds true` 并把 `NewApi` 提升为 error；`android-ci.yml` 的 required lint job 不再 `continue-on-error`。既有 `lint-baseline.xml` 没有被用来掩盖本轮新增错误。API 23–25 回退仍保留，必要的 `SetJavaScriptEnabled` 豁免只位于实际配置本地 WebView 的方法上。即使 lint 为 0 error，也不能据此宣称无 warning 或真机兼容。

### 3. 验证器的断言强度不一

这是本项目最需要注意的一点：**部分历史断言验证的是“文本形状”而非“性质”**。例如 round-71/round-77 的历史许可计数作为历史记录保留；当前文件数则由 v11/v13 按真实 `src/main/java/com/Regalia/*.java` 文件集动态复算，`source-checks.py` 也独立比对顶部当前值，不再把当前值钉成 16。

同理，若断言 `js.count('_writeToDiskNow())_dirty=false;')==3`，它验证的是“出现 3 次这个精确字符串”，而不是“仅在持久化成功后清脏”。新门禁应优先验证性质与行为；`atomic-file-store-test.py` 的故障注入和 round-113 workflow 的真实脚本 fixture 是更符合这一目标的形态。

## 许可台账：历史条目不是当前值

`src/main/README.license` 是**只追加的历史台账**：round-71/round-77 条目中的 15/16 是当时的文件数，不是当前声明；v13 仅在对应的历史断言里保留这些字符串。顶部“当前值”指针及两套 source-gate 都按真实文件集复算，当前为 <!-- fact:java-files -->21<!-- /fact --> 个顶层 Java 文件。

真正要保证的是**每个现存文件都有许可归属记录**。`wiki-ledger.py` 还检查台账顶部 bundle 指针（SHA-256 / 字节 / LF）与真实 `chess.html` 一致，以及 `docs/`、`docs/wiki/` 两份台账与实际文件一一对应。

## wiki 门禁（publisher 与 verifier 电池都会跑）

三个门禁在 `publish-wiki.yml` 的受路径过滤触发或手动运行时先执行，通过才发布；它们也接入 `unzip-folder-optimized.yml` 的 `verifier_gate`，用于在两个投递通道都落地后检查跨通道漂移：

| 门禁 | 红的情况 |
|---|---|
| `wiki-facts.py` | 页面里标记的数字与仓库真值不符，或某个必需事实没有任何页面标记 |
| `wiki-links.py` | 页面链接指向不存在的 wiki 页或仓库路径，或页头版本号不是当前 versionName / versionCode |
| `wiki-ledger.py` | `docs/` 或 `docs/wiki/` 的许可台账与实际文件不一致，或 bundle 指针与真实 `chess.html` 不符 |

标记语法：`<!-- fact:java-files -->21<!-- /fact -->`（HTML 注释，渲染不可见）。被钉住的易变数字包括 Java 文件数与行数、JS 模块数、workflow 数、bundle 指纹、桥接方法声明数、版本号、**两个门禁脚本与共享模块的行数**、许可台账份数。

> ⚠️ 因为钉住了门禁行数，**每次改 `verifier/v11/source-gate.py`、`verifier/v13/source-gate.py` 或 `_gate_common.py` 都要同步更新本页的三个行数**，否则 `wiki-facts.py` 会红。

复算：`python3 verifier/v13/wiki-facts.py && python3 verifier/v13/wiki-links.py && python3 verifier/v13/wiki-ledger.py`


## 门禁电池（CI 中实际执行的 35 个顶层检查项）

`unzip-folder-optimized.yml` 的 `verifier_gate` 作业在 `/tmp/gate`（候选树）上按固定顺序**调用 35 项**。这里把 v13 source-gate 的 if/else 两种 manifest 调用方式计为同一项；`round112-run-all.py` 内部的 8 个子检查和 `round114-run-all.py` 内部的 29 个子检查不重复计入顶层数。

⚠️ **本节标题沿用「实际执行的 35 个顶层检查项」，但它是调用清单，不是「每次都跑全」的保证**（v1.2.4 round-122 更正）：CI 中 `verifier/v11`、`verifier/v13` 的**执行程序**会被目标分支的可信快照覆盖（PR 时即目标分支的旧门禁），候选树新增的验证器不会在这次 CI 里执行；`run_guard()` 在脚本缺失时只输出 `::notice::` 且返回 0、不算失败。因此「上跑 **35 项**」指调用清单的规模，不等于每次 CI 都跑全这 35 项。子 runner 一旦启动仍然 fail closed：它自己的子脚本缺失会被判 FAIL。


| # | 项 | 断言 / 作用 |
|---|---|---|
| 1-4 | v13/v11 source-gate · v13/v11 integration-tests | **40** / **27** 条语句级 `check(`；integration 分别为 v11 **19/19**、v13 **20/20** |
| 5-10 | eval-persistence · draw-claim-scope · archive-scan-lzma · rav-flatten-diff · rav-dedup · perft | 既有 JS / 归档行为回归 |
| 11-15 | syntax-checks · source-checks · atomic-file-store-test · build-concurrency · negative-tests | 语法、真实文件集、故障注入、确定性与安全负例 |
| 16 | forbidden-suffix-test | 49 条禁止材料、路径形态、暂存清单与弱化门禁负例断言（round-152 R41 接入） |
| 17-22 | ep-repetition · multipv-display · pgn-clock-nag · deep-clone-warning · o07-recovery-prompt · o04-pgn-worker | round-112 的六个 JS 行为护栏 |
| 23 | round113-eval-contract-test | 58 项 White-POV / mate / 黑先映射与 ELO 双端夹取回归（round-168 C07：ELO 源码断言改行为断言），并强制 committed HTML、完整内存 assembly、真实 build 输出三方逐字节一致 |
| 24 | round113-workflow-contract-test | 26 项实际 workflow 脚本 fixture：公开输出净化（含非 `://` URI scheme）、fork 回退、全部 job timeout、publish-wiki 守卫/并发预检、release-helper 分页/截断降级标记、可信快照覆盖候选树门禁 |
| 25-27 | round112-run-all · round112-o03-batch-test · round112-o03-ab-diff-test | host-Java 套件（round-170 增补 PGN 写入上限/同名复用与 readCappedText 10M 字符/200k 行边界；round-173 o03-batch 增补 applySettings 派发记录 5 条；round-191 round112-caps-test 增补 StatsActivity 取消路径中断/代次回执/UI 线程延迟守卫 4 条 host-Java 行为）、引擎选项批处理及独立固定基线 A/B |
| 28 | round114-run-all | 29 个 Node/host-Java 子脚本、**1498 条断言**（27 Node + 2 host-Java；round-193-eval-player-report-test.js 80 条（白方数值/玩家视角 emoji 报告、趋势洞与无图下重复摘要条、RAV 锚点/夹紧、导出 CSP/视角）；round-186/186b/187/188 计数：round176-fix-contract-test.js 46 条、round179-fix-contract-test.js 23 条、round180-a11y-contract-test.js 125 条、round181-fix-contract-test.js 64 条、round182-a11y-contrast-test.js 53 条（round-186 增补 ◒/顶栏同排/双语/统计页同步与 Toast 单例替换行为）、round183-pgn-two-phase-test.py 55 条（19 外层 + 36 host-Java）、round184-fix-contract-test.js 42 条、round185-fix-contract-test.js 38 条、round186-fix-contract-test.js 34 条、round186-pgn-linear-test.js 29 条（round-186b 补带引号畸形标签线性、引号状态语料与 1200 例 fuzz；round-194 补独立 SAN 后缀令牌 P26–P28）、round187-xfen-castling-test.js 31 条（X-FEN 最外侧车语义、全部 960 起始位置、真实 O-O/O-O-O PGN 与 stats 解析器一致性）、round188-tablebase-wdl-test.js 12 条（真实 Lichess fixture）、round188-position-notation-test.js 22 条（round-191 增补 P13–P18 严格 FEN 字段/时钟/易位/EP/将军/长度边界负例与 stats 一致性）、round188-evaluation-pov-test.js 16 条（round-191 增补 E12–E16 九桶阈值/emoji/描述键、非有限输入与 stats 副本行为一致性）、round188-stats-variation-linear-test.js 4 条、round188-fix-contract-test.js 22 条、round192-rav-budget-test.js 74 条（V-01 深度/复制/字符预算、合法语料冻结输出、Worker 同源、中英双语提示/多局优先/失败回滚、结果形状与 512 KiB 无误报）、round193-eval-player-report-test.js 80 条；stats-tactics 90（round-191 增补 R191 `%` 转义行与畸形标签恢复）、game-runtime 243、init-recovery 38 行为用例）；任一缺失、skip、零断言、非零退出或超时都失败；Chromium 仅在本地通过 `--include-chromium` 显式加入（SP-ID 与 round-180 Chromium+axe 矩阵单独运行，不计入这 29 条；本轮本地另做 3 视口中英文几何检查通过，未跑 axe 全矩阵） |
| 29 | round115-run-all | 5 个 host-Java 子脚本、199 条断言（round-186 增补 fileio canonicalTarget 相对路径拒写与 `..` 规范化 2 条、FileIoHelper.redactPathForLog stub 与 EngineConfigHelper 难度镜像/回执断言；含 E1 StopWaitLedgerHarness 9 条、C07 host-Java ELO 夹取矩阵 48 条（含 round-184 难度去重失效）、preset 拒绝 6 条、round-173 importSettings 延后链 8 条及 round-184 autoConfig 持久化拒绝/start() 异常边界/BOM 反射断言）（P1-9 / P1-14 / P2-7 / P2-9 / P2-10 / P2-11 / P2-13 / P2-14 / P2-22 / P2-38 / P2-39 契约 + round-117 的原子 epoch／发布临界区／未提交 ponder 三项 + 固定基线 A/B 对照；V-06 负例在 round112-engine-error-test 内）；同样 fail closed |
| 30 | round116-run-all | 3 个子脚本、37 条断言（P2-27/28/32/33/34/36 性能契约 + 验证器 live/manual/archived 清单 + round-117 的未缓存预览可观测性）；同样 fail closed |
| 31-35 | wiki-facts · wiki-links · wiki-ledger · r67-bench · round96-behavior-checks | 当前事实、链接、许可台账与 round-165 新增 twin/行为语料门禁（round-173 round96 67 条断言；round-178 仅补测试，bundle 未变；round-180 wiki 页面 19 个，含 Accessibility） |

两个门禁的比较基线是**固定**的 `f78317919818a02c1fa169a99b85cad6ebf8a1fe`（v11 传 commit SHA、v13 传 `git archive` 干净目录，172 文件树 digest `be6778e4…`）—— **不是当前 HEAD**。该基线不是任何 ref 的祖先，需 `git fetch origin <sha>` 按 SHA 取。

**本地复跑门禁**（round-109 起可用）：克隆 `upload`（必须 `-c http.version=HTTP/1.1`）→ `git fetch origin <sha>` → `git archive r77-base | tar -x` → 门禁树 = checkout + `upload.zip` 覆盖 + `git add -f` + commit（**必须先 `rm -f upload.zip` 且 `git rm --cached`**）→ 跑两个门禁与两个 integration-tests。

取固定基线并准备基线目录（与仓库 `BUILDING.md` 的「本地复现」逐字一致，两页不要给出互斥做法）：

```bash
git fetch --no-tags origin f78317919818a02c1fa169a99b85cad6ebf8a1fe
# round-120 (R120-05): the round-115 battery reads this fixed baseline with
#   `git show` and exits 78 when the object is missing, which the runner counts
#   as a failure. A fresh clone therefore needs it fetched as well.
git fetch --no-tags origin 5d2fdce4a12449397c58654e26110840ce1df01f
git branch -f r77-base f78317919818a02c1fa169a99b85cad6ebf8a1fe
mkdir -p /tmp/r77base && git archive r77-base | tar -x -C /tmp/r77base
export REGALIA_R77_BASE=/tmp/r77base
```

⚠️ 基线 SHA 是**固定值**，**不要换成 HEAD**；`v13` 门禁用 `--base <目录>`，`v11` 门禁用 `--base <commit SHA>`，两种形式不可互换（`REGALIA_R77_BASE` 是 `source-gate.py` 与 `integration-tests.py` 读取的环境变量）。

> ⚠️ **必须执行电池步骤的 shell 脚本本身**，不能逐项调用护栏 —— round-108 的 `run_guard` 定义在首次调用之前（rc=127）就是这样漏到 CI 的。

## 相关页面

- [架构](Architecture) · [从源码构建](Building) · [代码地图](Code-Map)
- [已知问题](Known-Issues) · [安全姿态](Security-Posture) · [许可](License)
