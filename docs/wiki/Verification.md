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
| `verifier/v1` … `v13` | 12 个版本的验证脚本（**没有 v12**）。当前主用 **v11 + v13 双门禁**：v11 `source-gate.py` **<!-- fact:v11-gate-lines -->776<!-- /fact --> 行**、v13 **<!-- fact:v13-gate-lines -->864<!-- /fact --> 行**，另有 round-109 抽出的共享模块 `verifier/v11/_gate_common.py` **<!-- fact:gate-common-lines -->538<!-- /fact --> 行**（20 个逐字节相同的名字，**不含 `check(`**） |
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

## CI 触发面（当前真实状态）

`upload` 分支当前 **<!-- fact:workflow-count -->13<!-- /fact --> 个** workflow（`sonarcloud.yml` 在 `main` 上存在、在 `upload` 上已被删除，因此 SonarCloud **不再在 `upload` 上运行**）：

| Workflow | 触发分支 |
|---|---|
| `android-ci.yml` | `main`, `master`, `upload` |
| `codeql.yml` | `main`, `upload` |
| `mobsf.yml` | `main`, `upload` |
| `pmd.yml` | `main`, `upload` |
| `semgrep.yml` | `main`, `upload` |
| `kimi-review.yml` | `main`（**有意排除 `upload`** —— 会员共享额度，不扩大触发面） |
| `release-helper.yml` | `release` 事件（created / published） |
| `unzip-folder-optimized.yml` | `push`（`paths: ['upload.zip', '.github/workflows/unzip-folder-optimized.yml']`）+ `pull_request` + `workflow_dispatch` |
| `greetings.yml` / `issue-auto-label.yml` / `summary.yml` / `stale.yml` | issue / PR / 定时 |

复算：`grep -n -E 'branches:' .github/workflows/*.yml`

## 三件必须知道的事

### 1. 没有 workflow 构建 APK

**13 个 workflow 里没有任何一个产出 APK。** CI 负责扫描、审查与元数据同步，出包是本地/手工流程（见 [从源码构建](Building)）。想要自动化出包，需要自己加 workflow。

### 2. Lint 不阻断构建

`lint.xml` 配置了规则，但 `abortOnError` 未设为 true，且仓库存在 `lint-baseline.xml`（首次 `lintVitalRelease` 生成）。**Lint 报错不会让构建失败**——不要把"构建通过"当成"静态检查干净"。

### 3. 验证器的断言强度不一

这是本项目最需要注意的一点：**部分断言验证的是"文本形状"而非"性质"**。

例如 `verifier/v13/source-checks.py` 曾断言字符串 `"java/*.java (16 files"` 存在于许可台账中——而真实 Java 文件数是 **20**。断言通过了（台账确实写着 16），但**它验证的是"这串字符还在"，不是"台账与实际一致"**。这类断言在真实缺陷存在时依然通过，在正常重构时反而误报。

同理，若断言 `js.count('_writeToDiskNow())_dirty=false;')==3`，它验证的是"出现 3 次这个精确字符串"，而不是"仅在持久化成功后清脏"。

**实践建议**：写新门禁时，断言要指向**性质**（文件数、符号是否存在、行为是否正确），而不是文本片段的存在性。仓库里有现成的正面例子——`atomic-file-store-test.py` 用故障注入验证"重命名失败时旧字节保留且不留临时文件"，这才是正确的断言形态。

## 已知漂移：许可台账

`src/main/README.license:73` 仍写着 `java/*.java (16 files`，而实际是 **20** 个 Java 文件，且台账里还留着若干早已删除的文件名。**更糟的是**：v13 门禁的 `check("mixed license count updated", …)` 现在**把这个字符串钉住了** —— 也就是说门禁在强制维护一个已知错误的计数。

复算：

```bash
ls src/main/java/com/Regalia/*.java | wc -l                          # 20
grep -n 'java/\*.java (16 files' src/main/README.license   # 第 73 行
```

**这个漂移正是 §"防腐烂门禁"要解决的第一件事**——把台账计数改为脚本复算比对。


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

> ⚠️ **必须执行电池步骤的 shell 脚本本身**，不能逐项调用护栏 —— round-108 的 `run_guard` 定义在首次调用之前（rc=127）就是这样漏到 CI 的。

## 相关页面

- [架构](Architecture) · [从源码构建](Building) · [代码地图](Code-Map)
- [已知问题](Known-Issues) · [安全姿态](Security-Posture) · [许可](License)
