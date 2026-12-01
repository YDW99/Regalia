# Regalia v1.2.4 round-86 — 交付报告与恢复指南

> 生成时间：2026-11-30（Asia/Shanghai）
> 本文件补建于 round-87（T-41）：round-86 的交付物已产出，但其**交付报告**与
> **恢复指南**没有落库，后续复核只能从 `worklog.md` / `PATCH-NOTES.md` 的散记
> 里拼出结论。本文件把那一轮的结论固定下来，并写明"从哪里继续"。

---

## 1. round-86 交付了什么

| 交付物 | 指纹 |
|---|---|
| release APK | 81,595,805 B / SHA-256 `935b82ce7597d1813d32ea8093133fa3ad28e497d4d403ac0985c344fabb0a82` |
| 源码备份包 | 无引擎文件；包内前缀 `Regalia-v1.2.4-round86/` |
| `chess.html` | 25,087 LF 行 / 1,543,727 B / SHA-256 `83f4b3f75ca87dcbbac6f78b830010225d101ba1947b8103aae8a4d3dbb28b67`（两次构建逐字节一致） |
| 引擎 | Stockfish 19 arm64-universal，100,695,968 B / SHA-256 `ffd8fc2004d3d19f9fdab95d84c92709aea92e8d3af405eda0b281b23cf1daf8` |

**APK 六连验（v13 `verify-apk.py`）全绿**：v1（JAR）+ v2 + v3 三种签名均为 true；
单一签名者；证书 SHA-256 `45bc6d36…05a8d8bc`（与上传 keystore 一致）；引擎
100,695,968 B 逐字节一致；原生库集合恰好三项（`libstockfish.so` /
`libengine_bridge.so` / `libc++_shared.so`）；APK 内 `assets/chess.html` 与源码
逐字节一致；versionCode 10204 / versionName 1.2.4、minSdk 23 / targetSdk 35、
八项权限基线、arm64-v8a only、34 条 zip 条目 CRC 全过、签名块 v2/v3 结构有效。

**版本与引擎未变**：versionCode 10204 / versionName "1.2.4"；引擎身份
`ffd8fc20…cf1daf8`；原生库集合三项；八项权限逐字节未变。

---

## 2. 两个口径不要再混用（round-87 T-46）

GitHub 上的两个 diff 数字都对，但**基准不同**：

| 数字 | 基准 | 含义 |
|---|---|---|
| **184 files / +19,614 / −752** | **merge-base `5d7fb4b6`**（= `fix;docs;chore (#60)`） | GitHub compare 的三点 diff |
| **88 files / +2,069 / −233** | **main `a3446ea`** | 相对 main 的两点 diff |

`5d7fb4b6…` 是 `main` 与 PR68 head `4ada306` 的**真实合并基线**
（`git merge-base origin/main origin/upload` 实测得出）。两者都是合法口径，
不是矛盾，也不是"全量上传假象"。

> **撤回的结论**：v1 / R1 曾写"PR68 是 root commit、与 main 无共同祖先、
> 历史断裂、建议关闭重开"。那是**浅克隆造成的误判**——本地
> `git rev-parse --is-shallow-repository` 为 true，`fetch --depth=1` 把 head
> 截断成无父提交，于是 `git merge-base` 返回空。实际状态是 **diverged**
> （ahead 20 / behind 1），需要的是解决真实的三方合并冲突，而不是重开 PR。

---

## 3. round-86 的核心变更（按主题）

**FIDE 9.2 / 9.3 可申领和棋**：`gameStatus()` 返回 `claim_50move` /
`claim_repetition`；`_applyGameOver()` 拦截这两个状态并升起弹窗（**不结束
对局**）；弹窗期间冻结棋钟并阻止 AI 落子；返回键一律映射"继续对局"，绝不
静默接受和棋。

> **勘误（round-89，CodeRabbit PR#68 review 10:59）**：上一段描述的是
> round-86 的**设计意图**，不是当时可运行的实际结果。`showDrawClaimPrompt`、
> `_drawClaimStatusKey`、`_drawClaimPausedClock` 三个状态原先声明在
> `_renderReviewMode()` 函数体内；模块级绑定从未存在，第一次检测到 50 步 /
> 三次重复申领时 `_applyGameOver()` 的裸读实测抛
> `ReferenceError: showDrawClaimPrompt is not defined`，棋盘渲染随之崩溃，
> **不会显示弹窗**。该缺陷由 round-87 的 T-01 上移到模块级 UI 状态区修复，
> 并由 `verifier/v13/draw-claim-scope-test.js`（10 项，含负空间）守住不变量；
> 见 `PATCH-NOTES.md` 第一节与 `worklog.md` 的 T-01 记录。

**死局判定次序**：`isDeadPosition()` 上移到走子计数器规则之前（FIDE 5.2.2）。

**实时时钟**：剩余时间实时下发引擎；双栏布局读同一实时源。

**PGN 变例**：统计页嵌套 RAV 按 PGN §8.2.5 展平为并列变例；变例去重收口到
序列化边界 `_normalizedVariations()`（键取最终 RAV 文本）。

**缓存 / 导入**：PGN 缓存改用独立 SharedPreferences 记录访问时间实现真 LRU；
SAF 导入行数上限 5,000 → 200,000；多局 PGN 改用 Toast 提示。

**工程门禁**：首次把 `verifier/` 接入 CI（`unzip-folder-optimized.yml` 的
`verifier_gate`）；59 处 `assert` 改为显式 `raise SystemExit`（`python -O`
会剥离 assert 使门禁空转）。

**许可归档**：`LICENSE&NOTICE.zip` 重建以补入 `AtomicFileStore` 的 NOTICE
条目（归档内的 NOTICE 落后于根目录的 NOTICE）。

---

## 4. 从哪里继续

* **代码基线**：`upload` 分支 head `4ada306`；合并基线 `5d7fb4b6`；`main`
  `a3446ea`。round-87 的改动见 `PATCH-NOTES.md` 顶部的 round-87 段与
  `worklog.md` 末尾的 round-87 段。
* **固定源码比较基线**：`f78317919818a02c1fa169a99b85cad6ebf8a1fe`（**按完整
  SHA fetch**——它不是任何 ref 的祖先，浅克隆里没有）。在新克隆里导出时
  **不要假定 `r77-base` 这个 ref 已存在，也不要假定 `/tmp/r77base` 已建**；
  直接对已 fetch 的完整 SHA 执行（round-89 更正）：

  ```sh
  BASE=f78317919818a02c1fa169a99b85cad6ebf8a1fe
  git fetch --no-tags origin "$BASE"
  mkdir -p /tmp/r77base
  git archive "$BASE" | tar -x -C /tmp/r77base
  ```

  基线树里不能有 `.git/`（v13 的摘要会把目录内容算进去）。`BUILDING.md`
  的等价写法是先 `git branch -f r77-base "$BASE"` 再 archive，两者皆可。
* **两个 source gate 的 `--base` 语义不同**：v13 要**目录**，v11 要**commit
  SHA**，不可共用一个参数。
* **恢复指南**：仓库外的会话草稿（round-86 的进度恢复指南），内容已并入本
  文件第 2–4 节；仓库内不重复维护第二份。

---

## 5. 交付纪律（未变）

1. `LICENSE&NOTICE.zip` 人工更新版永远优先：不回退、不自动覆盖、不从别处
   挑旧副本；**验证器失败 ≠ 回退信号**（改 pin，不改归档）。
2. 签名材料/口令不入仓；日志不 `set -x`；证书 `45bc6d36…` 不变。
3. 版本/引擎/原生库锁定；未经新需求不升依赖（#61 Gradle 9.9.1、#62 actions
   大版本仍不采纳）。
4. 源码 ZIP 纯净性；澎湃 OS 3 仅静态兼容性、无真机证据不宣称安装通过。
5. 验证器 append-only；不伪造 PASS、不把超时算成功、不把 `blocked` 写成全绿。
6. 点文件纪律：`.github/` 与 `gradlew` mode 的首改 **bootstrap 直推**，
   不进 zip 通道（issue 65 证明 zip 通道无能力携带可执行位）。
7. 任何远端写操作（push / merge / close / delete / 发布 / 改 PR 标题与描述）
   前必须取得用户明确确认。

*数据来源：GitHub `/compare`、`/pulls/68`、`/pulls/68/comments`（37 条）、
`/pulls/68/reviews`（4 条）、`/issues/65`；两棵树逐文件实测。*

---

## 6. round-88 / round-89 后续（本合并补丁）

round-88 = 交付链工程的 FIX-1~43（候选树门禁、单文件 tar 防隐藏文件丢失、
trusted verifier 快照、门禁索引重建、CI 触发与提交闭环等 13 个直推文件）。
round-89 = CodeRabbit PR#68 五批复审的采纳项与误报剔除，并重建 `chess.html`
（新 `BUNDLE_SHA256` = `5cc250253f7122b999795b8523b3017e6dd946749d728493234ce1f84f2e2d36`，旧 `4e4ae17b9e1b2ec878725801270f13a7d2474bcbdc0c38dd11df6055147ac62b`）。
完整清单、误报剔除表与落地顺序见
`verifier/runs/round88-89-delivery-report.md` 与 `PATCH-NOTES.md` 顶部。
