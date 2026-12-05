# 验证与门禁

> **适用范围**：v1.2.4 (versionCode 10204) · `upload` 分支 @ `7906f616`
> **事实来源**：`verifier/`、`.github/workflows/`
> **最后核对**：2026-12-05 · 核对方式：`ls .github/workflows/`、`grep -n -E 'branches:' .github/workflows/*.yml`

<!-- AI-GEN: AI assisted. This document was AI-assisted and has been
     reviewed for AGPL v3 compliance. -->

## 一句话结论

仓库有一套自建验证器（`verifier/v1`…`v13`，**无 v12**），覆盖构建确定性、原子写、PGN 解析、APK 签名与许可归档；但它**不替代 CI**，两者是并列的两道关。

## 验证器结构

| 目录 | 内容 |
|---|---|
| `verifier/v1` … `v13` | 12 个版本的验证脚本（**没有 v12**）。当前主用 **v11 + v13 双门禁**：v11 `source-gate.py` **<!-- fact:v11-gate-lines -->911<!-- /fact --> 行**、v13 **<!-- fact:v13-gate-lines -->1000<!-- /fact --> 行**，另有 round-109 抽出的共享模块 `verifier/v11/_gate_common.py` **<!-- fact:gate-common-lines -->630<!-- /fact --> 行**（20 个逐字节相同的名字，**不含 `check(`**） |
| `verifier/runs/` | 历史运行日志，**409 个顶层条目** |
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
| `draw-claim-scope-test.js` | 和棋申领作用域 |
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

| Workflow | 触发分支 |
|---|---|
| `android-ci.yml` | `main`, `master`, `upload` |
| `codeql.yml` | `main`, `upload` |
| `mobsf.yml` | `main`, `upload` |
| `pmd.yml` | `main`, `upload` |
| `semgrep.yml` | `main`, `upload` |
| `kimi-review.yml` | `main`, `upload` |
| `release-helper.yml` | `release` 事件（created / published） |
| `unzip-folder-optimized.yml` | `push`（`paths: ['upload.zip', '.github/workflows/unzip-folder-optimized.yml']`）+ `pull_request` + `workflow_dispatch` |
| `publish-wiki.yml` | `push` 到 `upload`（**无 paths 过滤**）+ `workflow_dispatch` —— 先跑三个 wiki 门禁，通过才把 `docs/wiki/` 镜像发布到 wiki 仓库 |
| `greetings.yml` / `issue-auto-label.yml` / `summary.yml` / `stale.yml` | issue / PR / 定时 |

复算：`grep -n -E 'branches:' .github/workflows/*.yml`

⚠️ `kimi-review.yml` 的 `on.pull_request.branches: [main, upload]` 过滤的是 PR 的**目标分支（base）**，不是 head 分支——该 workflow 文件头注释写明「filters the **base** branch, NOT the head」，并记录「D7=a keeps [main, upload]」。因此**目标分支是 `upload` 的 PR 同样会触发审查**；按 head 分支做的过滤位于 job 级的 `if` 条件里，不在 `on:` 里。

## 三件必须知道的事

### 1. 没有 workflow 构建 APK

**13 个 workflow 里没有任何一个产出 APK。** CI 负责扫描、审查与元数据同步，出包是本地/手工流程（见 [从源码构建](Building)）。想要自动化出包，需要自己加 workflow。

### 2. Lint 不阻断构建

`lint.xml` 配置了规则，但 `abortOnError` 未设为 true，且仓库存在 `lint-baseline.xml`（首次 `lintVitalRelease` 生成）。**Lint 报错不会让构建失败**——不要把"构建通过"当成"静态检查干净"。

### 3. 验证器的断言强度不一

这是本项目最需要注意的一点：**部分断言验证的是"文本形状"而非"性质"**。

例如 v13 断言字符串 `"java/*.java (16 files"` 存在于 `src/main/README.license` 中。该字符串是 **v1.2.3 round-77 的历史条目**，断言通过说明它还在，但**它验证的是"这串字符还在"，不是"台账与当前树一致"**。这类断言在真实漂移存在时依然通过，在正常重构时反而误报。当前状态的一致性现在由 `wiki-ledger.py` 负责（见下）。

同理，若断言 `js.count('_writeToDiskNow())_dirty=false;')==3`，它验证的是"出现 3 次这个精确字符串"，而不是"仅在持久化成功后清脏"。

**实践建议**：写新门禁时，断言要指向**性质**（文件数、符号是否存在、行为是否正确），而不是文本片段的存在性。仓库里有现成的正面例子——`atomic-file-store-test.py` 用故障注入验证"重命名失败时旧字节保留且不留临时文件"，这才是正确的断言形态。

## 许可台账：历史条目不是漂移

`src/main/README.license` 是**只追加的历史台账**：`java/*.java (16 files`（第 73 行）属于 v1.2.3 round-77 条目，`(15 files` 属于 round-71 条目。v13 的 `check("mixed license count updated", …)` 与 `check("Round-71 historical license counts retained", …)` **有意钉住**这两个历史字符串——它们记录的是当时的文件数，不是当前声明。台账顶部写明「本行是唯一的「当前值」指针」。

所以不要拿历史计数去比今天的 20 个文件。真正要保证的是**每个现存文件都有许可归属记录**：20 个 `src/main/java/com/Regalia/*.java` 全部已在 `src/main/java/com/Regalia/README.license` 登记（另有 10 个已删除文件名留在历史条目里，属正常）。

当前状态由 `wiki-ledger.py` 守住：台账顶部的 bundle 指针（SHA-256 / 字节 / LF）必须与真实 `chess.html` 一致，且 `docs/`、`docs/wiki/` 两份台账必须与实际文件一一对应。

## wiki 门禁（在 `publish-wiki.yml` 里跑，不在电池里）

三个门禁在**每次 push 到 `upload`** 时先跑，通过才发布 `docs/wiki/` 到 wiki 仓库：

| 门禁 | 红的情况 |
|---|---|
| `wiki-facts.py` | 页面里标记的数字与仓库真值不符，或某个必需事实没有任何页面标记 |
| `wiki-links.py` | 页面链接指向不存在的 wiki 页或仓库路径，或页头版本号不是当前 versionName / versionCode |
| `wiki-ledger.py` | `docs/` 或 `docs/wiki/` 的许可台账与实际文件不一致，或 bundle 指针与真实 `chess.html` 不符 |

标记语法：`<!-- fact:java-files -->20<!-- /fact -->`（HTML 注释，渲染不可见）。被钉住的易变数字包括 Java 文件数与行数、JS 模块数、workflow 数、bundle 指纹、桥接方法声明数、版本号、**两个门禁脚本与共享模块的行数**、许可台账份数。

> ⚠️ 因为钉住了门禁行数，**每次改 `verifier/v11/source-gate.py`、`verifier/v13/source-gate.py` 或 `_gate_common.py` 都要同步更新本页的三个行数**，否则 `wiki-facts.py` 会红。

复算：`python3 verifier/v13/wiki-facts.py && python3 verifier/v13/wiki-links.py && python3 verifier/v13/wiki-ledger.py`


## 门禁电池（CI 中实际执行的 15 项）

`unzip-folder-optimized.yml` 的 `verifier_gate` 作业在 `/tmp/gate`（候选树）上跑 **15 项**，顺序固定：

| # | 项 | 断言 |
|---|---|---|
| 1-2 | `verifier/v13/source-gate.py` · `verifier/v11/source-gate.py` | **38** / **27** 条语句级 `check(` |
| 3-4 | `verifier/v13/integration-tests.py` · `verifier/v11/integration-tests.py` | 各 **19/19** |
| 5-10 | eval-persistence · draw-claim-scope · archive-scan-lzma · rav-flatten-diff · rav-dedup · perft | 19 · 10 · 7 · 11 · 11 · 23 |
| 11-15 | syntax-checks · source-checks · atomic-file-store-test · build-concurrency · **negative-tests** | round-108 的 F-03 把这 5 个「已落库但从未被任何 workflow 执行」的护栏接了进来 |

两个门禁的比较基线是**固定**的 `f78317919818a02c1fa169a99b85cad6ebf8a1fe`（v11 传 commit SHA、v13 传 `git archive` 干净目录，172 文件树 digest `be6778e4…`）—— **不是当前 HEAD**。该基线不是任何 ref 的祖先，需 `git fetch origin <sha>` 按 SHA 取。

**本地复跑门禁**（round-109 起可用）：克隆 `upload`（必须 `-c http.version=HTTP/1.1`）→ `git fetch origin <sha>` → `git archive r77-base | tar -x` → 门禁树 = checkout + `upload.zip` 覆盖 + `git add -f` + commit（**必须先 `rm -f upload.zip` 且 `git rm --cached`**）→ 跑两个门禁与两个 integration-tests。

取固定基线并准备基线目录（与仓库 `BUILDING.md` 的「本地复现」逐字一致，两页不要给出互斥做法）：

```bash
git fetch --no-tags origin f78317919818a02c1fa169a99b85cad6ebf8a1fe
git branch -f r77-base f78317919818a02c1fa169a99b85cad6ebf8a1fe
mkdir -p /tmp/r77base && git archive r77-base | tar -x -C /tmp/r77base
export REGALIA_R77_BASE=/tmp/r77base
```

⚠️ 基线 SHA 是**固定值**，**不要换成 HEAD**；`v13` 门禁用 `--base <目录>`，`v11` 门禁用 `--base <commit SHA>`，两种形式不可互换（`REGALIA_R77_BASE` 是 `source-gate.py` 与 `integration-tests.py` 读取的环境变量）。

> ⚠️ **必须执行电池步骤的 shell 脚本本身**，不能逐项调用护栏 —— round-108 的 `run_guard` 定义在首次调用之前（rc=127）就是这样漏到 CI 的。

## 相关页面

- [架构](Architecture) · [从源码构建](Building) · [代码地图](Code-Map)
- [已知问题](Known-Issues) · [安全姿态](Security-Posture) · [许可](License)
