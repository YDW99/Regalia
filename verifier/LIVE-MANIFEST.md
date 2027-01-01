<!--
  Copyright (C) 2026 Regalia

  AI-GEN: AI assisted
  This document was AI-assisted and has been reviewed for AGPL v3 compliance.
-->

# Verifier manifest — live / manual / archived / intentionally-failing

> Generated from the tree, the workflow references, the live runners' children
> and the import graph of the live scripts (round-116, 2026-12-07).
>
> **Only `live` scripts may be cited as a current release gate.** `manual`
> scripts belong to the documented build/release procedure but are not CI gates.
> `archived` scripts are historical evidence: their failures do NOT mean the
> current gate is red, and their passes prove nothing about the current tree.
> `intentionally-failing` is reserved for negative fixtures that must stay red
> on purpose; it is currently EMPTY.

## intentionally-failing

_(none)_

## Classification

| path | class | reason |
|---|---|---|
| `verifier/runs/r62-negative-tests.sh` | archived | not referenced by any workflow; historical evidence only |
| `verifier/runs/r67-bench.js` | live | round-165 A04: invoked by verifier_gate run_guard (twin/linearity gate) |
| `verifier/runs/round94-contract-checks.py` | archived | not referenced by any workflow; historical evidence only |
| `verifier/runs/round96-behavior-checks.js` | live | round-165 A04: invoked by verifier_gate run_guard (behavior corpus gate) |
| `verifier/v1/eval-stale-harness.js` | archived | not referenced by any workflow; historical evidence only |
| `verifier/v10/round71-acceptance.md` | archived | not referenced by any workflow; historical evidence only |
| `verifier/v10/run-and-log.sh` | archived | not referenced by any workflow; historical evidence only |
| `verifier/v10/secret_scan.py` | archived | not referenced by any workflow; historical evidence only |
| `verifier/v10/source_archive.py` | archived | not referenced by any workflow; historical evidence only |
| `verifier/v10/verify-apk.py` | archived | not referenced by any workflow; historical evidence only |
| `verifier/v11/_gate_common.py` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v11/archive_scan.py` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v11/browser-download.py` | manual | documented release/build tool, not a CI gate |
| `verifier/v11/forbidden-suffix-test.py` | live | invoked by `.github/workflows/unzip-folder-optimized.yml` (round-152 R41); exercises the gate's own `forbidden_material_in_candidates()` predicate with 44 suffix/path-shape cases |
| `verifier/v11/integration-tests.py` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v11/negative-tests.py` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v11/rename-only-proof.py` | archived | not referenced by any workflow; historical evidence only |
| `verifier/v11/round72-acceptance.md` | archived | not referenced by any workflow; historical evidence only |
| `verifier/v11/run-and-log.sh` | live | executed by the live verifier/v11/negative-tests.py (transitive dependency; round-117 marked it live, round-118 corrected the caller path) |
| `verifier/v11/secret_scan.py` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v11/source-gate.py` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v11/source_archive.py` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v11/verify-apk.py` | manual | documented release/build tool, not a CI gate |
| `verifier/v13/acceptance.md` | archived | not referenced by any workflow; historical evidence only |
| `verifier/v13/archive-scan-lzma-test.py` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/archive_scan.py` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/atomic-file-store-test.py` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/build-concurrency.py` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/bundle-harness.js` | live | imported by the live verifier/v13/pgn-clock-nag-test.js (transitive dependency, round-117) |
| `verifier/v13/deep-clone-warning-test.js` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/draw-claim-scope-test.js` | live | invoked by workflow run_guard; round-194b adds draw-claim modal emoji label/codepoint/order assertions (25 assertions total) |
| `verifier/v13/ep-repetition-test.js` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/eval-persistence-test.js` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/forbidden-suffix-test.py` | archived | not referenced by any workflow; historical evidence only |
| `verifier/v13/integration-tests.py` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/multipv-display-test.js` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/ndk-check.py` | manual | not referenced by any workflow, therefore not part of the CI gate; run it by hand when the NDK changes |
| `verifier/v13/o04-pgn-worker-test.js` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/o07-recovery-prompt-test.js` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/perft-test.js` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/pgn-clock-nag-test.js` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/rav-dedup-test.js` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/rav-flatten-diff.js` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/round112-caps-test.py` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/round112-engine-error-test.py` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/round112-export-cleanup-test.py` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/round112-o03-ab-diff-test.py` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/round112-o03-batch-test.py` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/round112-pgn-rename-test.py` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/round112-progress-benchmark.py` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/round112-progress-snapshot-test.py` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/round112-run-all.py` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/round112-saf-i18n-test.py` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/round112_o03_harness.py` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/round113-eval-contract-test.js` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/round113-workflow-contract-test.js` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/round114-back-runtime-contract-test.js` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/round114-chromium-spid-test.py` | manual | 本地可选执行：`python3 verifier/v13/round114-run-all.py --include-chromium`（CI 不传该参数，本沙箱无 `/usr/bin/chromium`） |
| `verifier/v13/round166-saf-read-generation-test.py` | live | round-166 C06b: invoked by round112-run-all.py (host-Java SAF PGN read generation contract) |
| `verifier/v13/round114-eco-cache-contract-test.js` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/round114-game-runtime-contract-test.js` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/round114-heatmap-contract-test.js` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/round114-init-recovery-test.py` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/round114-modal-contract-test.js` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/round114-notification-contract-test.js` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/round114-pgn-worker-lifecycle-test.js` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/round114-recovery-v2-contract-test.js` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/round114-run-all.py` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/round114-stats-tactics-contract-test.js` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/round114-ui-feedback-contract-test.js` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/round115-batch-lifecycle-test.py` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/round115-engine-teardown-test.py` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/round115-failed-engine-reset-test.py` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/round115-fileio-null-test.py` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/round115-persistence-test.py` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/round115-run-all.py` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/round116-java-stream-test.py` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/round116-perf-contract-test.js` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/round116-run-all.py` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/round116-verifier-manifest-test.py` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/round176-fix-contract-test.js` | live | round-176 修复回归：23 条 JS/Java 断言（B-02/B-03/B-04/B-05/B-07/B-08/B-09/B-10/B-13/B-14/B-15/B-17/B-20 与 SEC-001/003/004），加载真实 bundle 与 stats.html |
| `verifier/v13/round179-fix-contract-test.js` | live | round-179 修复回归：23 条 JS/Java 断言（A-01/A-02/A-03/A-04/B-01/B-02/B-03/B-04/B-05/B-06/B-07/B-08/B-09/B-10/B-11/B-12），加载真实 bundle 并校验 Java 源码契约 |
| `verifier/v13/round180-a11y-contract-test.js` | live | round-180 无障碍静态/行为契约：125 条断言（A/B/C/D/E/G），加载真实 bundle 与 stats.html，校验 Java/Manifest 文本 |
| `verifier/v13/round181-fix-contract-test.js` | live | round-181: 质量修复批 A–E 组 64 条契约断言（无障碍、stats/Java 小修、设置数值、计时/SPID/导入、AI 走子/残局库、Java 健壮性） |
| `verifier/v13/round182-a11y-contrast-test.js` | live | round-182: F3 可见高对比度开关 53 条契约断言（含 round-186 ◒/顶栏同排几何与统计页同步断言）（主页面与 stats.html 开关、dataset.a11yContrast、localStorage/SharedPreferences 双写、跨页同步、StatsActivity 桥接；round-186 增补对比度 Toast 单例替换/双语/role=status 行为） |
| `verifier/v13/round183-pgn-two-phase-test.py` | live | round-183: R2/P1/S2 PGN 两段式发布契约（源码结构断言 + host-Java 并发/oracle：prepare 锁外、commit 锁内、utf8ByteLength、孤儿标签/字节上限/并发覆盖/旧路径开关） |
| `verifier/v13/round183-performance-baseline.md` | manual | round-183 R2/P1 性能证据合同：EVIDENCE_REQUIRED 基线、维护者设备 1/8/24 MB A/B 测量计划与预登记门槛（无设备样本，不写收益数字） |
| `verifier/v13/round184-fix-contract-test.js` | live | round-184: A–F 组 42 条契约断言（autoConfig/难度持久化拒绝、start() 异常边界与 BOM、URL 日志脱敏与 getFilesDir null 防护、flush token 与服务锁域/通知序号、桥接面 6 方法移除与统计页加固、触觉缓存）；已接入 round114-run-all.py |
| `verifier/v13/round185-fix-contract-test.js` | live | round-185: A–D 组 38 条契约断言（Chess960 易位单一入口、AtomicFileStore 编码器/缓冲与 canonical 路径、7 个 verifier 线性脚本扫描、PgnCache/FileIo canonical 边界、统计回传 Base64、stats 高对比度 Toast、文档/手册/台账/目录树同步）；已接入 round114-run-all.py |
| `verifier/v13/round186-fix-contract-test.js` | live | round-186: F-01/F-02/M-1/UI-1/UI-2/P3-1..4 契约 34 条断言（A–G 组，含真实 javac/JVM RedactProbe 与 HardeningProbe、Node pending/effective/dispatch 运行时）；已接入 round114-run-all.py |
| `verifier/v13/round186-pgn-linear-test.js` | live | round-186/186b/194: PGN 线性扫描缩放/差分与独立 SAN 后缀令牌 29 条断言（_pgnGameResult 4MB 边界与 _slicePGNAtMove 12→96KB 线性、旧/新差分；round-186b 补 `[A " ` / `[A "\\ ` 带引号畸形标签线性与引号状态语料）；已接入 round114-run-all.py |
| `verifier/v13/round187-xfen-castling-test.js` | live | round-187: 31 条行为契约（主页面与 stats 解析器的 X-FEN K/Q/k/q 最外侧车语义、全部 960 起始位置 KQkq/Shredder 往返、混合、多车内外侧、错误侧拒绝、真实 Chess960 O-O/O-O-O PGN 导入；round-189 增补指定内车 Shredder 检测、generateFEN 保留 F/B 权利、stats executeMove 指定车优先与黑方/后翼对称行为）；已接入 round114-run-all.py |
| `verifier/v13/round188-tablebase-wdl-test.js` | live | round-188: Tablebase 顶层/子局面 WDL 视角、DTZ 次级排序与真实 Lichess fixture；已接入 round114-run-all.py |
| `verifier/v13/round188-position-notation-test.js` | live | round-188: 共享严格 FEN/X-FEN 解析、F-02 分侧易位权、F-14 主/统计页一致性；已接入 round114-run-all.py |
| `verifier/v13/round188-evaluation-pov-test.js` | live | round-188: White-POV 数值与 Player-POV 报告矩阵、统计页玩家摘要；已接入 round114-run-all.py |
| `verifier/v13/round188-stats-variation-linear-test.js` | live | round-188: stats 变例未知数字串线性回退与输出保留；已接入 round114-run-all.py |
| `verifier/v13/round188-fix-contract-test.js` | live | round-188/189: StatsActivity 主题、FEN 推导 Chess960、publish-wiki 凭据隔离、受信构建器、双生成物与取消读线程中断契约；已接入 round114-run-all.py |
| `verifier/v13/round192-rav-budget-test.js` | live | round-192 V-01: main-page PGN RAV expansion budgets (depth 1000, 20,000 copied tokens, 200,000 chars), legal-input parity, isolated Worker parity, bilingual omitted-variations Toast and multi-game/failure priority — 74 assertions; wired into round114-run-all.py (28 scripts / 1415 assertions) |
| `verifier/v13/round193-eval-player-report-test.js` | live | round-193: shared Player-POV report entry/mate helpers, review terminal bars, trend holes (round-194b: duplicate below-trend summary strip removed, C08/C09 assert absence), move/MultiPV badges, stats perspective switch + honest selection/variation empty cards, RAV anchor/insert/replace and B-4 clamp, invalid FEN fallback, export CSP/fail-loud — 80 assertions; wired into round114-run-all.py (29 scripts / 1498 assertions) |
| `verifier/v13/round180-a11y-chromium.py` | manual | round-180 本地 Chromium + axe 矩阵、布局不变量与键盘 E2E；需要 Playwright/Chromium 与 REGALIA_AXE_MIN_JS，CI 不运行 |
| `verifier/v13/run-and-log.sh` | archived | not referenced by any workflow, so it takes no part in the current gate execution; still a required file of the source archive |
| `verifier/v13/source-checks.py` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/source-gate.py` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/source_archive.py` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/stage-engine.py` | manual | documented release/build tool, not a CI gate |
| `verifier/v13/syntax-checks.py` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/verify-apk.py` | manual | documented release/build tool, not a CI gate |
| `verifier/v13/wiki-facts.py` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/wiki-ledger.py` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v13/wiki-links.py` | live | invoked by a workflow, a live runner, or imported by one |
| `verifier/v2/round53-sonar-triage.js` | archived | not referenced by any workflow; historical evidence only |
| `verifier/v3/round54-pr56-triage.js` | archived | not referenced by any workflow; historical evidence only |
| `verifier/v4/round71-acceptance.md` | archived | not referenced by any workflow; historical evidence only |
| `verifier/v4/run-and-log.sh` | archived | not referenced by any workflow; historical evidence only |
| `verifier/v5/mobsf-gate.py` | archived | not referenced by any workflow; historical evidence only |
| `verifier/v5/pmd-sarif-check.py` | archived | not referenced by any workflow; historical evidence only |
| `verifier/v5/round71-acceptance.md` | archived | not referenced by any workflow; historical evidence only |
| `verifier/v5/source-gate.py` | archived | not referenced by any workflow; historical evidence only |
| `verifier/v6/rename-only-proof.py` | archived | not referenced by any workflow; historical evidence only |
| `verifier/v6/round71-acceptance.md` | archived | not referenced by any workflow; historical evidence only |
| `verifier/v6/run-and-log.sh` | archived | not referenced by any workflow; historical evidence only |
| `verifier/v6/source-gate.py` | archived | not referenced by any workflow; historical evidence only |
| `verifier/v7/check-signing-identity.py` | archived | not referenced by any workflow; historical evidence only |
| `verifier/v7/mobsf-gate.py` | archived | not referenced by any workflow; historical evidence only |
| `verifier/v7/round71-acceptance.md` | archived | not referenced by any workflow; historical evidence only |
| `verifier/v7/run-and-log.sh` | archived | not referenced by any workflow; historical evidence only |
| `verifier/v7/source-gate.py` | archived | not referenced by any workflow; historical evidence only |
| `verifier/v8/round71-acceptance.md` | archived | not referenced by any workflow; historical evidence only |
| `verifier/v8/run-and-log.sh` | archived | not referenced by any workflow; historical evidence only |
| `verifier/v8/secret_scan.py` | archived | not referenced by any workflow; historical evidence only |
| `verifier/v8/source_archive.py` | archived | not referenced by any workflow; historical evidence only |
| `verifier/v8/verify-apk.py` | archived | not referenced by any workflow; historical evidence only |
| `verifier/v9/round71-acceptance.md` | archived | not referenced by any workflow; historical evidence only |
| `verifier/v9/run-and-log.sh` | archived | not referenced by any workflow; historical evidence only |
| `verifier/v9/secret_scan.py` | archived | not referenced by any workflow; historical evidence only |
| `verifier/v9/source_archive.py` | archived | not referenced by any workflow; historical evidence only |
| `verifier/v9/verify-apk.py` | archived | not referenced by any workflow; historical evidence only |
