> **当前 bundle 摘要（最近一次实际重建：round-192，2026-12-22）**：`chess.html` SHA-256 `f022ddb1802b0376039832849e895dd0a1de07f9a821a9278acc53eaaa57b9c4`
> / 2116312 B / 34545 LF。下方变更台账按**时间正序追加**（最旧在上、最新在下），
> 本行与 8 处许可/目录台账头（`LICENSES/README.md` 与 7 份 `README.license`）共用同一当前摘要 —— 不要把台账里任何旧轮次的 SHA 当成当前 pin。

# Regalia round-52+ Verifier

Append-only index of verifier versions. One entry per version.

## v1 (2026-10-05, created)
Measures (acceptance criteria for round-52):
1. **JS syntax**: all 11 chess.src JS modules + rebuilt chess.html inline script pass `node --check`.
2. **JS behavior harness** (`v1/eval-stale-harness.js`): Node vm simulation of the
   onEngineEval stale-callback scenarios —
   (a) late previous-position callback after a new dispatch is dropped (display unchanged);
   (b) review-mode stale callback is cached under the MATCHED step (fen identity) with
       correct White-POV sign, not the current step;
   (c) legacy 7-arg callback path still works (gen-check fallback);
   (d) batch-path dispatch/callback round-trip unaffected;
   (e) duplicate callback for the current fen is idempotent (no cache corruption).
3. **Java structure** (`v1/java-checks.sh`): brace balance, presence of round-52 guards
   (discard-arm gated on state, info-line suppression while discarding, no fast-path
   flag clear, no discard-branch state clobber).
4. **Bundle determinism**: `python3 build-chess.py` rebuilds chess.html; modules order 11.
5. **Docs hygiene**: update-log entries newest-first in Manual zh/en, README.license files,
   NOTICE; version stays 1.2.3 / 10203.
6. **APK**: release build succeeds; apksigner v1+v2+v3 all true; cert SHA-256 matches
   keystore-info.txt; embedded libstockfish.so SHA-256 = 8f7116d3...; no engine files in
   the source tar; keystore-info.txt NOT in tar.
- 2026-10-05T0000Z · v1 · runs/2026-10-05T0000Z-v1/ · fixed=28/28 PASS; baseline(pre-fix)=FAIL as expected
- 2026-10-05T0300Z · v1 · runs/2026-10-05T0300Z-v1/ · final acceptance: harness 28/28, APK v1+v2+v3 signed (cert 45bc6d36...), engine SHA-256 8f7116d3..., tar 146 entries clean

## v2 (2026-10-05, created)
Round-53 acceptance (SonarCloud PR #56 triage):
- v2/round53-sonar-triage.js — 19 structural assertions: S9383 rejection
  handler + void markers, S6582/S7741/S4138 ai-bridge fixes, S6201 pattern
  instanceof, S1181 catch-Exception, S2696 static-synchronized wake-lock
  helpers (no residual instance writes), S116-kept markers.
- Regression gate: v1 harness must still pass 28/28.
- 2026-10-05T0400Z · v2 · runs/2026-10-05T0400Z-v2/ · round-53 triage 19/19 PASS + v1 regression 28/28 PASS
- 2026-10-05T0430Z · v2 · runs/2026-10-05T0430Z-v2/ · compileReleaseJavaWithJavac BUILD SUCCESSFUL (post MainActivity repair) + triage 19/19 PASS + v1 regression 28/28 PASS

## v3 (2026-10-05, created)
Round-54 acceptance (GitHub PR #56 AI-review triage):
- v3/round54-pr56-triage.js — 27 structural assertions: G1 build.gradle
  fallback-key detection; G2 engineGo failure-branch AI retry (timed +
  untimed); G3 dlgChess960SPID -1 sentinel; G4 per-batch notification
  count + openStatsPage Binder-cap re-check; G5 stats.html en-passant
  victim validation + onStatsPGNFileError; G6 waitForBounded API-26 gate;
  G7 CR-aware line counting (SafPickerHelper + StatsActivity); G8
  non-reference-counted wake lock; G9 isPathBrowsable wiring + filesDir +
  SAF-picker JS escape.
- Regression gates: v2 must still pass 19/19; v1 (with the new D3a
  batch-completion assertion) must pass 29/29.
- Harness-strengthening (accepted CodeRabbit test nitpicks): v1 gained
  D3a (batch-finished asserted, no longer read-and-discarded); v2 F2d now
  scans tablebase.js AND ui-interactions.js and only exempts
  void-prefixed/declaration sites; v2 F4b scopes the catch check to the
  try block containing onEvalDeepBatchEnded().
- 2026-10-05T0500Z · v3 · runs/2026-10-05T0500Z-v3/ · round-54 triage 27/27 PASS + v2 19/19 PASS + v1 29/29 PASS + compileReleaseJavaWithJavac BUILD SUCCESSFUL
- 2026-10-05T0530Z · v3 · runs/2026-10-05T0530Z-v3/ · round-54b SonarCloud follow-up: v3 strengthened to 29 assertions (G4a direct comparison, G6d dangling-Javadoc, G6e typeof-guard absence) 29/29 PASS + v2 19/19 + v1 29/29 + compile BUILD SUCCESSFUL
- 2026-10-05T0630Z · v3 · runs/2026-10-05T0630Z-v3/ · round-55 CodeRabbit follow-up triage: v3 read() now resolves from __dirname (cwd-independent, like v1/v2); 34 assertions (G2a window 900→1600 for the round-55 comment blocks; G2c rewritten — single _aiRetryCount owner; G2d doAIMove increment+cap retained; H1a getParentPath re-gates the resolved parent; H2a/H2b no AGPL tags on GPL-classified files in either README.license ledger; H3 __dirname resolution) 34/34 PASS (incl. foreign-cwd run) + v2 19/19 + v1 29/29 + compile BUILD SUCCESSFUL
- 2026-10-05T0900Z · v3 · runs/2026-10-05T0900Z-v3/ · round-55 license-classification audit: v3 strengthened to 37 assertions (H2c NOTICE live-tag sweep — no AGPL on StatsActivity/HapticManager/index.html.tpl; H2d src/main + assets ledger AGPL sweep — no AGPL on game-logic/pgn-standard; H2e README.md round-55 section + classification lists) 37/37 PASS (incl. foreign-cwd run) + v2 19/19 + v1 29/29 + compile BUILD SUCCESSFUL

## v4 (2026-11-21, recovered 2026-11-22)
Round-71 twelve-gate acceptance. Historical text retained verbatim, including
its incorrect thirteen-method statement; v5 corrects that statement.

## v5 (2026-11-21, recovered 2026-11-22)
Corrects the actual rename count to twelve and adds executable mobsfscan 1.2.0
current/stripped dual-scan gates, successful-invocation checks and exact spans.

## v6 (2026-11-21, recovered 2026-11-22)
Corrects source-gate version parsing to the repository's four version components;
v5's failed validator is preserved, not overwritten.

## v7 (2026-11-22, recovered)
Adds executable signing-key identity verification and corrected MobSF unique-span
assertions. Its prospective final-artifact section is retained as an invalid
historical draft: the v2 block ID and stockfish-only native-library statement are
wrong and are not used for acceptance.

## v8 (2026-11-22, created)
Authoritative final-artifact acceptance. Corrects v2 Signing Block ID to
0x7109871a, includes both libstockfish.so and the tracked CMake/JNI
libengine_bridge.so, and adds executable APK, source-ZIP and password-scan gates.
HyperOS 3 remains static-compatibility-only; no device-test claim is made.

## v9 (2026-11-22, created)
Final authoritative artifact gate. Adds the actually packaged, build-required
libc++_shared.so to the exact arm64-only native set alongside Stockfish and the
JNI bridge; v8's two-library expectation is preserved as a rejected draft. Runs
the same signing, content, source-archive and secret-scan requirements with v9
labels and run history.

## v10 (2026-11-22, created)
Final authoritative artifact gate. Corrects the mistaken no-INTERNET assertion:
that permission is present in the byte-unchanged baseline manifest. The APK must
match all eight baseline permission names exactly, with no additions; removing
baseline functionality is not part of this task. All other v9 gates are retained.

## v11 (2026-11-22, created)
Round-72 authoritative verification and delivery-evidence gate. Uses the explicit
pre-round-71 commit for source/rename comparisons; preserves the current manually
updated license archive without historical size/hash locks; adds bounded recursive
archive traversal, opaque secret diagnostics, complete source-manifest and digest
checks, safe concurrent packing, exclusive same-second logs, 17 primitive negative
checks and 15 isolated integration checks. The exact browser-downloaded inherited
APK must pass the complete v11 gate. Post-package source-ZIP evidence remains
external to avoid self-reference. No chess/Java business behavior or APK bytes change.

Round-73 follow-up hardening retains v11 and addresses six archive/log-gate review
findings: directory entries consume member budget; complete bounded members are
detected as ZIP by content even with leading data or neutral suffixes; protected
license and delivery ZIP budgets run before CRC/digest decompression; source payload
and secret-scan entry points share content-based archive detection; `verify-apk.py`
is a required source entry; and HUP/INT/TERM paths preserve output, history and
129/130/143 statuses. The source gate also reuses the bounded protected-license
entry. New regressions reproduce the old failures and pass 21 primitive negative
checks plus 18 isolated integration checks. CodeQL/MobSF/Dependabot metadata and
the gradlew executable index mode are restored after the current auto-unzip upload.

Round-74 follow-up fixes wrapper-only signal handling. The child runs asynchronously
with inherited stdin while Bash waits on its PID; HUP/INT/TERM handlers terminate and
reap that child before finalizing output, history and 129/130/143 statuses. Normal
completion still returns the child's original status. A new regression signals only
the wrapper PID, proves prompt termination/reaping and retains the existing process-
group TERM case, bringing the primitive negative suite to 22 checks. Reviewed CI
metadata and the gradlew executable mode are restored again after auto-unzip loss.

Round-75 follow-up isolates each command in its own process group with `setsid`.
HUP/INT/TERM handlers signal only that group, allow a two-second TERM grace period,
then use a watchdog outside the cleaned group to escalate to KILL. The direct child
is reaped before finalization and the watchdog is cancelled and reaped; inherited
stdin, complete output/history and 129/130/143 statuses are retained. New regressions
cover a non-`exec` background descendant and a child that refuses TERM, bringing the
primitive negative suite to 24 checks. Reviewed CI metadata and the gradlew executable
mode are restored again after auto-unzip loss.

Round-76 follow-up corrects round-75's premature watchdog cancellation: direct-child
reaping no longer cancels escalation, and the watchdog is reaped only after its
bounded grace expires and group-level KILL has been issued. Startup HUP/INT/QUIT/TERM
signals are deferred until `$!` is recorded; the launch subshell restores default
signal dispositions before `exec setsid`. Cleanup signals both the direct PID (for the
pre-`setsid` window) and its isolated PGID. QUIT triggers the same bounded cleanup
and is logged as 131. Assertions now run before test fallback cleanup; new deterministic regressions cover
a TERM-accepting parent with a stubborn orphan, the pre-assignment signal window and
process-group QUIT, bringing the primitive negative suite to 27 checks. SIGKILL cannot
be trapped, so no wrapper self-cleanup guarantee is claimed after an external KILL.
Reviewed CI metadata and gradlew's Git index mode 100755 are restored again.

Round-77 adds `v13/` without rewriting earlier acceptance or evidence. Its gates cover
one API-23-compatible atomic UTF-8 writer for eval/PGN/tags, durable-only JavaScript
dirty clearing, synchronous preference commit propagation, and per-process web-build
temporary files. The suite includes fault injection, concurrent writer/build tests,
fixed-base source and archive integration checks, official NDK identity/CRC checks,
and direct final-APK/source-ZIP inspection. Release signing requires v1+v2+v3, the
approved certificate and unchanged package/SDK/ABI/permission contracts. HyperOS 3
coverage is explicitly static only; no physical-device result is claimed. Final
post-package evidence is redirected outside the verified source archive.

v1.2.4 round-83 migrates the living gates for the version-bump release without
weakening them: the v11/v13 version-contract pins follow the current release
(10203/1.2.3 → 10204/1.2.4); the build.gradle effective-form comparison gains a
strictly-scoped normalization mapping ONLY the three sanctioned bump literals
(VERSION_PATCH/VERSION_BUILD fallbacks and the fallback warning string) back to
their base forms — every other effective configuration change still fails; the
allowed-change boundary admits exactly the reviewed v1.2.4 file set; the v11/v13
source-archive BUNDLE pin follows the rebuilt chess.html (c14fc006…) and the
delivery prefix advances to Regalia-v1.2.4-round83/ (old values kept as comments).
The v11/v13 integration out-of-scope Java probe moves from MainActivity (now
legitimately allowed for its version-header bump) to RootDetector. The stale
round-77 v13 integration expectations are migrated to the round-80 effective-form
semantics (comment-only edit passes, active edit fails; 38-check anchor; 19
checks). All 23 v11/v13 script files gain the project-standard Copyright/AI-GEN/
AGPL v3 headers they previously lacked. Earlier acceptance and evidence remain
untouched (append-only).


---

## round-97 (2026-12-03) — index continuation (append-only)

Earlier entries and their acceptance evidence above are untouched. This entry
only records the round-97 state; it does NOT rewrite any historical result.

- v1 / v2 / v3 / v13 gate programs are unchanged in COUNT: v11 **27/27**,
  v13 **38/38**, source-checks **24/24**, round-94 contract **23/23**.
- v11/v13 `source-gate.py`: RANGE REGISTRATION for `.github/README.md`
  (`allowed_exact`) and `.github/assets/` (`allowed_prefixes`); plus A08/A09
  — `_nsc_effective_sha()` now parses the RAW XML with ElementTree first
  (a malformed document can no longer be washed into the pinned effective
  SHA), and a MISSING `network_security_config.xml` now fails instead of
  skipping the check. Neither change adds or removes a `check()` call.
- v11/v13 `source_archive.py`: `BUNDLE_SHA256` = `d41e592b64adc9decc8d08afed7bcc9f48763417f8884f772ce73ee3a8df1fa0`
  (chess.html 1584899 B / 25775 LF), following the round-97 `chess.src/` fixes.
- Kimi K3.1 Pro re-check (15 runs: 13 pass / 1 `git diff --check` failure
  from a trailing space / 1 blocked by missing Android SDK) is acknowledged:
  `kimi-review.yml` now includes `upload` in PR branches, and the trailing
  whitespace at README line 3910 is cleaned in BOTH README copies.
- No Android SDK / Gradle cache in the packaging environment: Java compile,
  device lifecycle, ANR and battery results are NOT claimed here.
- Round-97 deferred (not implemented in this package): StatsActivity BACK
  receipt generation (ROB-02, needs stats.html-side generation), process-level
  SAF pending holder for BUG-04, and SAF temp-file streaming for ROB-05 —
  all require device/interop validation before a truthful claim.

- round-98 (2026-12-03): chess.html rebuilt after chess.src/ fixes (C-01 standard-start piece-TYPE guard; Sonar PR#68 Reliability BLOCKERs #12/#14 re-routed through accessors; S3504 var->let/const; S2703 cleanup). New 25799 LF / 1586612 B / SHA-256 `4a10671bc82784eea17dad3ac0cce3944573b005321ed6dbcb8d3d38918b7c5d`. v11/v13 BUNDLE_SHA256 updated in the SAME atomic batch; previous round-97 pin `d41e592b64adc9decc8d08afed7bcc9f48763417f8884f772ce73ee3a8df1fa0` retained above as history. Also in this batch: Kimi Code Review compliance (D1=kimi-k3.1-pro, D6/D7=a), 50 SonarCloud OPEN/CONFIRMED annotations triaged (23 fixed / 22 rejected with evidence / 5 deferred), and 8 CodeRabbit findings adopted.

- round-99 (2026-12-03): chess.html rebuilt after chess.src/ + stats.html fixes (CodeRabbit C5 rollback snapshot `let _prevImport=null` hoisted OUTSIDE the try; Sonar S2310 explicit while-index RAV skip; S2392/S2814 `_ravIdx`/`_fenIdx` rename; S7718 catch param renamed). New 25803 LF / 1586950 B / SHA-256 `e98729fb55417215b7b964415a3d3317f61ed581b6de8fc8dff9e5f881a014d0`. v11/v13 BUNDLE_SHA256 advanced in the SAME atomic batch; previous round-98 pin `4a10671bc82784eea17dad3ac0cce3944573b005321ed6dbcb8d3d38918b7c5d` / 1586612 B / 25799 LF retained above as history. Also in this batch: CodeRabbit C1 (dead workflow_dispatch removed), C2 (concurrency wording narrowed to same-PR only), C3 (PRIVACY/.kimi-review.yml/setup.md no longer claim exclude is a data boundary), C4 (setup.md default model synced to kimi-k3.1-pro), C6 (retryStartIfPending check/clear/submit under serviceOwnerLock), C7 (v11+v13 braceless GString interpolation fail-closed); Sonar S1192 constant tags, S1172 dead gen param, S2696 static writes funnelled, S1659/S108/S8491/S5843/S3504 cleanups. Delivered as ONE direct-push patch (.github/ + verifier/v11|v13/) plus ONE upload.zip; the two channels must NEVER be mixed.

- round-100 (2026-12-03): chess.html rebuilt after chess.src/ + build-chess.py fixes. T-04: the engine-bridge "Reconnect" dialog's Retry button was a no-op — `_attemptEngineInit()` returns early while `_engineInitAttempted` is true, and the dialog is shown when the engine RE-CREATION threw (i.e. `initEngine()` had already succeeded at startup); a new `_retryEngineInit()` entry point re-arms the flag explicitly and the startup de-duplication is preserved. T-05: the PGN-import rollback toast is now conditional — "已恢复原对局 / previous game restored" only on a successful rollback, a failed rollback gets its own bilingual "未能恢复原对局 / could NOT be restored" message. T-24: the unreachable `else if(...AndroidBridge.initEngine())` branch in the retry handler was deleted. T-26: the ECO book now verifies at EVERY ply that the live position is really reachable from the canonical standard start by following `moveHistory` (the standard-start guard was previously applied only to the empty-history case), and the AI's ECO-book gate is now the single source of truth `isEcoBookAllowed()` (= the player's opt-in AND the per-game ECO gate) instead of reading `useBookMoves` alone — the round-97 illegal-book-move fall-through and the round-98 per-cell type+color check are preserved. T-27: the PGN rollback now also restores `gameVariant`, `gameSPID` and the engine-side `UCI_Chess960` flag (the engine option is re-issued through `setChess960Mode()`), so a failed import can no longer leave a rolled-back game tagged `[Variant "Chess960"]`. T-28: the multi-game PGN split no longer mistakes a blank line INSIDE the tag section — or the blank line left behind by a `%` escape line — for a game boundary; the split now runs BEFORE the `%`-escape stripping and tracks the tag section, so a PGN whose escape line sat between two tags imports as one game instead of only `[Event "T"]`, while the classic multi-game PGN still splits exactly as before. T-29: a BOUNDED watchdog for the engine "go" ack — Java's `compensateRacedStop()` can abandon a queued go without posting `onEngineGoStarted`, which used to hang the AI for the full 360s safety timer and blinded the engine heartbeat; the watchdog (30s, at most 2 auto-retries, counter reset only by the ack) now treats the missing ack as a cancelled request. T-30: the cross-mode `onEngineEval` discard now settles `_evalLoading` and disarms the eval watchdog, like the function's other discard branches (the eval bar used to stay latched on "analyzing" and the heartbeat stayed blocked). T-32: the PGN rollback snapshot and restore are now generated from ONE field manifest (69 fields) instead of two hand-kept lists that had drifted apart; the restore order stays CLEAR-FIRST / RESTORE-SECOND. T-35: the setup-exit path only pre-sets `_evalLoading` when the engine is ready (the flag used to latch forever and blind the heartbeat watchdog). T-36: the 30s hint watchdog is now cleared by `_cleanupEventListeners` through its owner (`ui-interactions.js::_clearHintSafetyTimer`) — no second timer is declared in ui.js. T-37: `_resetGameUIState()` now force-removes all FOUR body-appended overlays (the shared r94 dialog and the PGN partial-eval dialog were missing). T-38: the draw-claim prompt is now really the topmost layer on BOTH paths — it is drawn last in `_renderDialogs()` and closed first by `handleBackPress()`. T-39: the `undoMove` inline fallback now matches the authoritative `_invalidateCachesForUndoneMoves()` (the `'_initial'` sentinel is kept and the `reviewCritical` recompute was added). T-40: `reviewBaseState` now has a single source of truth (`_deriveReviewBaseState()`), and the misleading ui-gameflow.js comment was corrected (the game-start value started AFTER the ECO moves, the review builder starts BEFORE `moveRecords[0]`). T-41: the review renderer no longer writes the global `reviewStep` — the clamp lives in the state transitions (`reviewGoTo` / `enterReview` / `_resetGameUIState`). T-42: four copy-paste `typeof` guards on same-file bindings (`boardFlipped` in game-logic.js, `_importedStartMoveNum` in ai-bridge.js) replaced by direct comparisons; no cross-module guard was touched. T-44: `build-chess.py` now asserts that the module list covers exactly the `chess.src/*.js` files on disk and exits 6 otherwise — a new module that was never wired in used to leave `chess.html` byte-identical (and every gate green) while its code never reached the APK; the assertion changes no output byte. New 26350 LF / 1621526 B / SHA-256 `0abfdd24dd13bc9db815b8d3696e440df9b68b8300fc051d4f97498a4397446b`. v11/v13 BUNDLE_SHA256 advanced in the SAME atomic batch; previous round-99 pin `e98729fb55417215b7b964415a3d3317f61ed581b6de8fc8dff9e5f881a014d0` / 1586950 B / 25803 LF retained above as history. License classification UNCHANGED. No engine binary, signing material, gradlew mode, abortOnError, version.properties or APK re-signing change.

- round-101 (2026-12-04): chess.html rebuilt after the 「已分析数」consistency fix (方案 A). The notification-bar numerator used `_reviewAnalyzeStep+1` (current batch POSITION) while the review UI used `_reviewEvalCache.size` (cache entry COUNT); round-54 (PR56 CR#9) had switched only the notification side, so the two displays diverged permanently. A new single source of truth `_reviewAnalyzedCount()` (ai-bridge.js) now counts the steps in `0..reviewStates.length-1` that actually hold a cache entry, and BOTH sides read it — the notification (`onEngineProgress`) and the review-UI button label plus all four progress/done toasts (`_rvAnalyzeBtnLabel`, `reviewAnalyzeAll`, `_reviewAnalyzeAdvance`). This makes the numerator immune to all six divergence conditions: long-press prioritisation rewriting `_reviewAnalyzeStep`; position advancing before the cache write; non-batch cache writes (imported PGN `[eval]` annotations, manual single-step evals, endgame sentinel values); out-of-range keys left by a previous game; cache deletion / LRU eviction; and the notification's 1-second throttle with identical-text dedupe. Separately, `_reviewEvalCacheBindGame()` (called from `enterReview()`) binds the cache to a game token persisted under an INDEPENDENT key `Regalia_reviewEvalCacheGame`: a token mismatch purges the whole cache, closing the cross-game key-space pollution that survived a page reload / process restore (the cache is keyed by step index only, is loaded synchronously at module construction, is cleared only on new game / `_resetGameUIState` / PGN import, and is explicitly preserved by `enterReview`). The cache's own serialisation format is UNCHANGED, so there is no migration and no backward-compatibility risk. **ERRATUM (v1.2.4 round-103, T-31): this claim was WRONG as written.** The token key was absent on every install that had never run round-101, so `_prev` read `null`, `null !== _tok` held, and the FIRST review entry after upgrading purged the whole eval cache — a real backward-compatibility break. round-103 replaces the whole-cache purge with per-step invalidation and **adopts** the existing cache when the token key is missing, so the upgrade path no longer destroys anything. Verified with a Node vm differential suite (11/11 PASS): the counter returns the correct value under all six conditions, and the token binding purges on first entry and on a game change while preserving the cache on re-entry into the same game. New 26451 LF / 1627184 B / SHA-256 `106b14051c404e349b848377101885177b11ba98c93efe7ee4690e79f811a48a`. v11/v13 BUNDLE_SHA256 advanced in the SAME atomic batch; previous round-100 pin `0abfdd24dd13bc9db815b8d3696e440df9b68b8300fc051d4f97498a4397446b` / 1621526 B / 26350 LF retained above as history. License classification UNCHANGED. No engine binary, signing material, gradlew mode, abortOnError, version.properties or APK re-signing change.
- round-103 (2026-12-04): chess.html rebuilt after the round-103 batch. T-01/02/03: 评估缓存改为**按步失效** —— token 由「整局单哈希」换成「(起始局面哈希, 逐走法哈希数组)」，比对时算出首个分歧走法索引 j 并只删除 key > j；起始局面变则全删；token key 缺失（升级）改为**采用**现有缓存而非清空；importPGN 在成功路径写 token，使刚导入的 [%eval] 不再被 enterReview 清空。T-04: 视觉注释回滚改为遍历快照 v（原来遍历已 clear 的 Map，恢复了 空却仍报「已恢复」），并去掉 setter 内层 catch 交由外层逐字段处理。T-05: 回滚在 _resetGameUIState() 清掉 interval 之前记录其运行状态，restore 后按状态重启 200ms interval（原来恢复了棋钟数值却不重启计时器）。T-06: 清空 _reviewEvalCache 前抓取原局条目到 _preImportEvalCache，并加入回滚清单（原来失败导入丢失原局评估）。T-07: 每次导入重置 _preImport*，记录本次是否已切换身份，快照未建立时也恢复身份字段，提示文本只反映实际发生的事。T-08: 转义行剥离移到选定首局之后（原来 pgnText=gameBlocks[0] 把未清理的首局又赋回去）。T-09: 被吃的车按**指定车列**判定易位权，a/h 角格仅作未记录时的回退。T-13: 回滚清单 62 处跨模块裸赋值改道到声明模块的访问器（新建 59 个，复用 3 个既有），不补 let、不用 NOSONAR。T-14: formatEval 区分「分析中」(_evalLoading) 与「评估不可用」(!_sfEvalReady)。T-15: 10 半回合上限检查移到 _isReachableFromStandardStart() 之前。T-16: 已记录的指定车列不是 a/h 角格时 _statsNeedsShredderFEN 返回 true。T-20: handleBackPress 顺序改为按真实层叠（body-appended z-index:10000 的 exit-confirm / r94 先于 #app 内的和棋提示）。T-26: 删除死代码 _blankRunStart。T-27: 快照 getter 空 catch 补原因注释。T-32: 「开始游戏」按钮的 ♟ 追加 U+FE0F 变体选择符（zh + en），SYM / spPieces / stats.html 的 ♟\uFE0E 保持不动。New 27003 LF / 1662396 B / SHA-256 `2eb03b1c8bd3a5ca34dae3f8cf1794deb2711addcf1e0e46e1d72acc35290889`. v11/v13 BUNDLE_SHA256 advanced in the SAME atomic batch; previous round-101 pin `106b14051c404e349b848377101885177b11ba98c93efe7ee4690e79f811a48a` / 1627184 B / 26451 LF retained above as history. License classification UNCHANGED. No engine binary, signing material, gradlew mode, abortOnError, version.properties or APK re-signing change.
- round-104 (2026-12-04): chess.html rebuilt after the round-104 batch. CodeRabbit 8 条全部闭环：T-04（Major）PGN 导入失败回滚后 AI 回合停住 —— `_resetGameUIState()` 已使旧请求失效并清安全定时器，回滚却把 `isAIThinking` 从快照恢复为 true，`doAIMove()` 直接返回；回滚路径现在清除该陈旧标志、重置 `_aiRetryCount` 并重新派发。T-02（TLA+）分歧步缓存删除只进 150 ms 防抖队列而令牌同步写盘 —— 写令牌前先 `_flushSync()`，令牌不再早于缓存删除落盘。T-03 全部派发分支抛异常时清除该请求的确认看门狗（计时派发失败但非计时回退成功时保留）。T-05 单独记录本次导入是否已清空评估缓存，避免在快照建立前把 null 交给恢复器而清空原局评估。T-06 `handleBackPress` 按真实 z-order 重排 —— 导出注解（z:10000）、setup-modified（z:10000）、partial-eval（z:100000）三个 body-appended 全屏 overlay 移到和棋提示之前。T-07 后台恢复线程在锁内重读 `isAutoConfigEnabled()`。T-08（Heavy lift）非批次评估的结果消费、状态转换与选项恢复改由同一 `stateBefore` 决策驱动，不再只依赖 `_goIssuedForCurrentState`，消除两条恢复路径都漏执行导致 `UCI_AnalyseMode=true` 泄漏到后续对局；批量跳过行为不变。SonarCloud 采纳 13 条：T-09 `java:S4973`（BUG，门禁红唯一原因）改为按 requestCode 追踪 legacy slot；T-10..14 五条 BLOCKER S2703 改道访问器（新建 3 个、复用 2 个）；T-15/16 `extractPvMoves` 认知复杂度 19 降到阈值 15 以下（抽 `pvTokenMovesStart`），**复跑 568,457 例新旧差分测试 0 差异**；T-17/18 两处 catch 改 comment-only 体；T-19 我 round-103 新加的后台线程 `catch (Throwable)` 改 `catch (Exception)`；T-20/21 两处嵌套三元拆分。New 27090 LF / 1668520 B / SHA-256 `042c9528fde2d6753589b9348628a1e0c2430e575a44c1f02639130de4acf63b`. v11/v13 BUNDLE_SHA256 advanced in the SAME atomic batch; previous round-103 pin `2eb03b1c8bd3a5ca34dae3f8cf1794deb2711addcf1e0e46e1d72acc35290889` / 1662396 B / 27003 LF retained above as history. License classification UNCHANGED. No engine binary, signing material, gradlew mode, abortOnError, version.properties or APK re-signing change.
- round-105 (2026-12-04): chess.html rebuilt after the round-105 batch. CodeRabbit 6 条全部闭环（逐条实测核验，零误报）：T-01（Major）残局探测回调在回滚后可能于玩家回合启动引擎搜索 —— 新增模块级守卫 `_tbProbeStillCurrent(requestId)`，`.then` / `.catch` 两条回调在回退到 `_requestStockfishMove()` 前校验请求标识 + 行棋方；守卫**置于共享 loading 标志释放之后**，否则过期回调会让 `setTbLoading` 永久卡在 true。T-02 `engineStop()` 的非批次恢复与批次开始任务纳入同一 `_evalOptionLock`，消除「恢复覆盖新批次评估选项」（round-104 T-08 的回归）。T-03 后台恢复与显式 setter 的 Threads/Hash 发送纳入 `_engineOptionSendLock`：持久化在锁外、读+发在锁内。T-04 `sendUciCommand()` 的 go 提交标志改由 `_goDispatchSeq` / `_goClaimSeq` 判定，读线程认领后发送端不再重置（保留 IOException 回滚语义）。T-05 `verifier/README.license` 许可归档摘要后缀 `a4cd1d1` → `2dda1d1`。T-06 7 份台账顶部顺序说明改写为如实的「三段混合」描述（另 2 份纯升序台账说法本就成立，未改）。SonarCloud 采纳 29 处：T-07 `javascript:S7741` ×12、T-08 `javascript:S6582` ×9、T-09 `javascript:S4165` ×3、T-10 `javascript:S4138` ×3、T-11 `java:S6201` ×2。剔除 33 处：`java:S116` ×15（混合命名约定，改名触及并发核心字段）、`java:S125` ×7（全部误报，均为承载决策理由的说明性注释）、`java:S100` ×4、`java:S107` ×3（T-103-25 换掉 S3776 的已知代价）、`javascript:S7758` ×3（`charCodeAt`→`codePointAt` 在 k++ 循环里会改变持久化缓存 token 哈希）、`java:S5843` ×1（最低优先级 + UCI 选项解析回归风险）。New 1670453 B / 27124 LF / SHA-256 `ce6514d0e3952d7a25c9aa8cd3ab80c2d63fba74b5966c4d424c94fcecca9d47`. v11/v13 BUNDLE_SHA256 advanced in the SAME atomic batch; previous round-104 pin `042c9528fde2d6753589b9348628a1e0c2430e575a44c1f02639130de4acf63b` / 1668520 B / 27090 LF retained above as history. License classification UNCHANGED. No engine binary, signing material, gradlew mode, abortOnError, version.properties or APK re-signing change.

- round-106 (2026-12-04): chess.html rebuilt after the round-106 batch. T-01（Redmi K Pad 真机截屏发现）**新游戏设置 dialog 的 div 不配平** —— `_renderNewGameDialog` 的 AI 开局库段先闭合 `.dlg-sec`、再输出 `eco_book_desc` 说明、最后又闭合一次，多出的闭合标签把 `.dlg-content` 提前关掉，于是 `.dlg-btns` 逃出 `.dlg` 变成 `.dov` 里的 flex **兄弟节点**。后果（真机实测）：横屏下「取消 / 开始游戏」渲染在卡片**右侧外部**、卡片左偏、底部内容被 `max-height:85vh` 裁掉（`自由开局` 被切断）；竖屏下 `.dlg` 失去 `flex-direction:column` 全屏布局，`eco_book_desc` 那一行变成 `.dlg` 的裸 flex 子项被挤压，**文字被横向切片**（只剩上半截字形）。修法：删除那个多余闭合标签（5 字符），`eco_book_desc` 回到 `.dlg-sec` 内、该段只闭合一次。结构断言：修复前 `.dlg-btns` 在 `.dov` 内深度 **2**，修复后深度 **3**（`.dov > .dlg > .dlg-btns`）；`_renderNewGameDialog` 的 div 深度由 **-1** 回到 **0**。**本条为既有缺陷，非 round-105 引入**（round-105 基线逐行计数完全相同）。New 1671018 B / 27131 LF / SHA-256 `511b8430084066ca3463e0ee0156657615b2f4fc6279768c0f927e3b5d9aeae4`. v11/v13 BUNDLE_SHA256 advanced in the SAME atomic batch; previous round-105 pin `ce6514d0e3952d7a25c9aa8cd3ab80c2d63fba74b5966c4d424c94fcecca9d47` / 1670453 B / 27124 LF retained above as history. License classification UNCHANGED. No engine binary, signing material, gradlew mode, abortOnError, version.properties or APK re-signing change.


- round-108 (2026-12-04): chess.html rebuilt after the round-108a+b+c batch (58 findings triaged into a=31/b=11/c=16, minus 4 baseline-blocked). **a 批 27 项（零 bundle 风险）** — stats.html: B-06 黑先且无 `[FEN]` 头的 PGN 首着被 `applySANMove` 拒绝（掉招）而 `moverIsWhite()` 又反转奇偶，步数少 1 且黑白整体颠倒 → 按 `isBlackToMoveStart` 设置初始行棋方；B-07 导入未失效 `visualAnnotations`/`gameVariant`，统计页沿用上一局数据；B-08+C-10 用时改按 `move.tokenIdx` 对位（该字段已是正确 SAN 记号序 —— 实测黑先掉招样本 `tokenIdx=[1,2,3,4]` vs `usedTimes` len=5 精确跳过被吞记号，把「只对齐长度」升级为「对齐语义」）；P-04 `extractMoveTimes` 加缓存（实测 3.1 MB PGN 单次 465 ms，每次导航点击都重扫）；R-10 `handleStatsBackPress()` 异常路径不再吞异常（否则 Java 仍无条件回执 → 250ms 兜底被撤 → 用户被困在统计页）；R-11 记录被拒 SAN 记号并在统计页显式提示；C-11 `_ackStatsBack()` 改显式 no-op；7.7 导入回退对话框身份从 `aria-label` 文案匹配改 `data-dlg`。Java: B-02 探测发布纳入 `_engineOptionSendLock`（round-105 T-03 声明「every Threads/Hash SEND is serialised here」但探测路径只持 `_autoConfigLock`，开着 autoConfig 改一次线程数就可能让探测值覆盖显式值）；R-02 `EngineService.start()` 成功路径清 `startPending`/`startDeferredNotified`（`retryStartIfPending()` 三条出口与 `stop()` 都清，唯独 `start()` 不清）；R-12 `AtomicFileStore` 的 `createTempFile` prefix 改固定串（`java.io.File.createTempFile` 要求 prefix ≥3 字符，1 字符文件名必然抛 `IllegalArgumentException` → 静默落到后备目录而 JS 仍收到 `true` 并播报错误路径）；C-05 删三处只写不读死代码（`engineOptionsJson` / `hasEverResponded()` / 双参 `notifyImportResult` —— 后者注释声称拥有 rejection 路径，实际走 `:325` 三参调用）；C-06 `onResponseReceived()` 每条引擎输出被调用两次；C-15 删 `HapticManager.mainHandler` 死字段与构造参数；C-16 删 `PermissionHelper.requestStoragePermission()`（round-87 T-29 已删申请路径，该方法是**会重现该死循环的活入口**）；P-05 PGN 控制字符过滤器收口到 `FileIoHelper.stripPgnControlChars()`（原先两处逐字相同的 `replaceAll`，每次调用都重新编译 Pattern 并为最多 10 MB 输入再分配一份）；`CloseResource` `ChessApp.java:130` 的 `PrintWriter` 改 `try-with-resources`（原手工 `close()` 在 `printStackTrace(w)` 抛异常时不执行 → 句柄泄漏，且该路径是非 main 线程异常、进程不退出，泄漏会累积；这是全仓 14 处资源创建点中唯一未用 try-with-resources 的一处）。cpp: C-12 删未使用的 `LOGI`/`LOGW` 与 `<unistd.h>`（`LOGE` 保留 —— round-91 P1-6 之后唯一的 errno 诊断出口）。通道 A: F-03 接线 5 个已落库但从未被任何 workflow 执行的护栏脚本（把 v13 验收标准 A04/A07 从人工验收变成 CI 验收）；B-05 删 `browser-download.py` 的 round-85 已退役字节级 APK pin（同目录两个工具对「什么算合法 APK」给出互斥答案，且该 pin 对当前发布流程产出的任何 APK 都必然失败 —— 永远失败的校验器比没有更糟）；R-08 `android-ci.yml` 的 Javadoc 嵌套检查改递归（`os.listdir` 非递归，新增子包会静默少扫）；R-09 按用户指示（**目前没有第二维护者**）不新增 `.github/CODEOWNERS`（加了等于零作用），改为在 `verifier/README.md` 记录信任锚缺口；C-07 `config/pmd-ruleset.xml` 头部过期 ACTIVATION 指引改 STATUS + RANGE REGISTRATION；C-08 `acceptance.md` A09 版本条款 `10203`/`1.2.3` → `10204`/`1.2.4`；C-09 允许集清理（两处已不存在的 `sonarcloud.yml` 条目、v11 `allowed_exact` 的 2 个重复项、4 个被 `verifier/runs/` 包含的冗余前缀）；P-03 候选树初始化用 `tar --exclude=.git` 替代「复制全量 git 对象再删除」。**b 批 11 项（触碰已闭环并发修复）** — R-01 `_evalOptionLock` 把 I/O 移出锁，`engineStop()` 最坏等待从 ~7s 降到一次 flag 写；**必须引入 `_evalOptionsApplied`** —— 仅把 `applyEvalModeOptions()` 移出锁会**重现 round-105 T-02 回归**（窗口内 `engineEvalDeep()` 跳过自己的 apply，该步 `go depth 22` 跑在 gameplay 选项上，后续补上选项救不回已跑完的搜索），交错模拟器实测方案 A 失真 2 步 / 方案 B 失真 0 步；B-03 7 个 UCI 选项各自「锁内读+发」（**修正报告的「只锁读不锁发」方案** —— 读与发之间仍有窗口，竞态未消除），单次持有 ≤3s 而非 7×3s=21s，锁外发送点 0；B-09+C-13 SAF 挂起导出记账归属统一（新增不发回执的 `releasePendingExport(int)` 修 `data == null` 泄漏）+ 删 legacy 单槽三字段与 7 处成对维护；B-10 `flushAllState` 保留「JS 先」契约（回执 + 300ms `postDelayed` 兜底 + `AtomicBoolean` 去重，消除每次 pause/stop 在 UI 线程做两次同步全量 `SharedPreferences.commit()`）；R-13 消除 `isDestroyed` 字段遮蔽（`_destroyed` + `isActivityDestroyed()` 取字段 ∪ 框架方法，跨类调用方原先拿到的是较弱的那套）；R-14 `writeTextFile` 后备成功改返 `false`（真正误报的是第二次 JS 调用传 Downloads 路径 —— 第一次传的就是私有目录，主路径与后备路径相同）；F-04 导入 autoConfig 语义改 deferred（**保持导出→导入往返不变量**，拒绝导入方案会让 App 无法再导入自己导出的文件）；F-05 MediaStore 分支拆 `SecurityException` 预期路径并说明「无 READ_EXTERNAL_STORAGE 授权 by design」；P-02 `onMultiPVProgress` 8 槽按 index 分槽节流（单槽会让 index 3 覆盖 index 1；**不改 JS 契约**，接受收益有限 500/s vs 400/s）；7.5 `buildContentIntent` 静态化 + `isEnglishModeFor` 收口。**c 批 16 项（chess.src）** — B-01 `executeMove()` 终局守卫 + 终局清 `pendingPromotion` + `.prom-dov` z-index 110→320（含 R-03）；终局不改变 `currentTurn` 也不禁止合法着法，所以 round-84 的两道校验拦不住；三条可达路径：和棋申报并存 / 读秒超时 / **迟到 bestmove 回调在 `executeMove` 内部自行生成升变弹窗**（无需玩家任何操作）。R-04 `updateAfterMove()` fallback 补 castle-rook（注释声称四条渲染路径一致，实际只有三条）。R-05 `_tbRetryCount` 与 ECO 索引族跨模块 setter（setter 必须放在 `tablebase.js:2573` 之后，不得插入既有连续声明之间）。C-01 删 `undoMove()` 43 行死代码副本；C-02 `capturedPiecesHtml` 死形参；C-03 5 处 `T()||'...'` 死回退（`T()` 缺 key 时返回 key 本身非空）；C-04 重复空值判断。7.1 `onBestMove()` 复用 `_bmCoords`。7.2 `legalMoves()`/`allLegalMoves()` 拆分（14 调用点 + `verifier/v13/perft-test.js` 3 处 —— `throw` 立即暴露了漏改的 verifier 调用点；perft 23/23 验证棋规未变）。7.3 `_ctrlInfoCardHTML()` 抽取（**收口已发生的分叉**：整页路径缺 v1.1.0 Phase 53 王过滤而悬停路径有，症状只在轻量路径出现所以一直没被发现）。7.4 `javascript:S4624` 七处嵌套模板字面量摊平（内层提为独立 const，外层只留 `${var}` 引用，输出字节不变）。P-01 MultiPV 显示路径改用 `_convertPVtoSANCached`。F-01 PGN 导出补 `[ECO]`/`[Opening]`（复用 ui.js 的 `_ecoEnabled` + 非 Chess960 门控 —— `queryECO` 无可达性校验，缺门控会给 FEN 导入局贴标准开局名）。F-02 计时对局 `[%clk]` 历史（`recordMoveEnd` 快照 `clockSec`，此前只有最后一手带 `[%clk]`）。C-14 删 `onExportCancelled` 假回执（该回调在整个 bundle 中不存在，唯一另一处命中是**声称它存在的注释**）。New 27292 LF / 1682884 B / SHA-256 `bdab55e491410d032915229d7bf161251329eec5d1901f2bdf7aefd509970518`. v11/v13 BUNDLE_SHA256 advanced in the SAME atomic batch; previous round-106 pin `511b8430084066ca3463e0ee0156657615b2f4fc6279768c0f927e3b5d9aeae4` / 1671018 B / 27131 LF retained above as history. **4 项因 `f783179` 固定基线不可达而未落地，单独排期**：B-04（fallback 归一化器对诊断 `def` 相对顺序失明 —— 门禁唯一剩下的 fail-open）、7.6（v11/v13 共享门禁机制抽取，报告要求必须与 B-04 同轮）、R-06（v11 对纯模式变更失明）、R-07（v11 禁止材料检查仍是 FIX-34 之前旧版）。License classification UNCHANGED. No engine binary, signing material, gradlew mode, abortOnError, version.properties or APK re-signing change.

- round-109 (2026-12-04): chess.html rebuilt after the round-109 batch. 门禁 4 项全部落地并经四路验证（v11 27/27 · v13 38/38 · 两个 integration-tests 19/19）：B-04 fallback 归一化器补 `def` 顺序校验（v11+v13 同一份补丁，堵住唯一剩下的 fail-open）· R-06 v11 把模式-only 变更折进既有 out-of-scope 断言 · R-07a v11 禁止材料判定对齐 v13 FIX-34 · 7.6 把两份门禁 85% 重复的机制抽到 `verifier/v11/_gate_common.py`（v11 1057→715 行、v13 1228→850 行）。CodeRabbit PR #68 复审 6 条逐条核实（1 条字面要求已满足、5 条真缺陷，其中 2 条是 round-108 自己引入的回归）：CR-2 恢复 `_updateCtrlInfoPanel` 的同步隐藏（round-108 注释里的「unreachable」是错的 —— `render()` 会延后）· CR-3 导出 `[ECO]`/`[Opening]` 改用 `queryECOCompleted()`（只认已完整走出的线路，1.e4 不再得到 C97）· CR-4 延迟 FGS 重试对任何 Throwable 都保留义务 · CR-5 MultiPV 槽位 `getAndSet` 原子取出 · CR-6 go 提交与 stop 请求同一决策（最小缓解）· CR-1 相邻缺陷（BUILDING.md 补记 round-108 APK）。`check(` 计数 27/38 未变。新 bundle SHA-256 dcbc83f8edddcce6d332ee9e02667045f865aec3b63db40bdb0f3932c136b645 / 1684305 B / 27321 LF。

v1.2.4 round-113 (2026-12-06): unified review/statistics evaluation attribution.
  - ai-bridge.js and ui.js (GPL v3): one cache-entry-driven view model now
    supplies the same-step White-POV score and ordinary delta; player-POV
    emoji/text remain separate, mate labels use #+ / #-, and invalid or mate
    samples never become fabricated ordinary cp deltas.
  - stats.html (GPL v3): tokenIdx explicitly aligns each real move with its
    before/after evalData entries, including a Black-to-move null placeholder;
    CPL, turning points, selection truncation and charts preserve that mapping.
  - verifier/v13/round113-eval-contract-test.js (AGPL v3): 33 production-bundle
    and real-stats-script contract regressions. Its Copyright (C) 2026 Regalia,
    AI-GEN and AGPL v3 header follows the existing verifier style.
  - chess.html rebuilt deterministically twice from chess.src/: 28199 LF /
    1724801 B / SHA-256 2a16ffc4fbf2f7a7e6cfe81557e0f84893336565bbb13ff0e62ccf94665370bf.
    v11/v13 BUNDLE_SHA256 advanced in the SAME atomic batch; previous round-112
    pin 220e9cc4d6fc2e094ca045120507f41d245a298cbedf8071f0e2d103f592964c / 1724119 B / 28176 LF remains in history.
  - verifier/v13/round113-workflow-contract-test.js (AGPL v3): 12 real-workflow
    and documentation contracts, including all 22 job timeouts, safe manual issue
    numbers, bounded/sanitized AI comments, fork 403 fallback, and the actual
    29-item verifier battery. The same file's Copyright / AI-GEN / AGPL header
    follows the existing verifier style.
  - Version stays 1.2.4 / 10204. No engine binary, signing material, permission,
    dependency or version change. This checkpoint DOES change build/CI workflows
    and verifier code; GitHub Actions runs remain separate from local fixture
    evidence. R-24 checkmate display/check counting is still pending here.

v1.2.4 round-113 review-remediation source checkpoint (2026-12-06):
  - chess.src/ui-interactions.js, tablebase.js and ui.js (GPL v3): dialog
    ownership/lifecycle guards, terminal-move and Back ordering fixes, bounded
    PGN-worker cancellation, SP-ID incremental input and recovery schema v2.
  - ai-bridge.js, stats.html and generated chess.html retain the round-113
    White-POV / tokenIdx evaluation contract. Java, workflow and verifier
    changes retain their existing license classification; the two new v13
    contract tests carry the established Copyright / AI-GEN / AGPL v3 header.
  - Rebuilt chess.html: 28332 LF / 1731667 B / SHA-256 3d0ccead334c896a2495bf39a6cd8d4baa01a6d6ae3cad7df06615ef72e7a05a.
    v11/v13 BUNDLE_SHA256 name this current source checkpoint in the same
    batch. The preceding eval-only round-113 pin 2a16ffc4fbf2f7a7e6cfe81557e0f84893336565bbb13ff0e62ccf94665370bf /
    1724801 B / 28199 LF remains above as history and is the bundle recorded
    for previously signed APK 801222bee1014e04eab549124db26408ba5761eadaa389a82deec68920f651cf; that APK is not a build of this checkpoint.
  - Version stays 1.2.4 / 10204. License classification is UNCHANGED. No
    keystore, password, APK or native library is added. This checkpoint does
    not assert that every R/B/V/D review finding is closed.


## v13 round-114 (2026-12-06)

Round-114 adds a fail-closed aggregate runner and twelve focused production-source
or host-Java contracts. All new scripts carry the established Copyright /
AI-GEN / license header and are listed with their AGPL v3 or GPL v3 classification
in `README.license`.

- `round114-run-all.py`: requires every child to exist, exit zero and emit at
  least one `PASS ` line; missing, zero-assertion, exit-78 skip, non-zero and
  300-second-timeout children fail closed. Default: 11 scripts — the assertion
  total is the runner's own count for that run, and later rounds strengthened
  several children: round-114 measured 433, round-152 measured 477. The
  per-script figures below are the round-114 checkpoint's, so they no longer
  sum to the current total.
  Explicit `--include-chromium`: 12 scripts — the total is that run's own count
  (the default total plus the chromium script's checks).
- `round114-back-runtime-contract-test.js` (23): visible-layer BACK ordering,
  negative multi-choice behavior, generation acknowledgement and stale-ack
  fallback handling.
- `round114-eco-cache-contract-test.js` (18): IndexedDB transaction `oncomplete`
  is the only cache-commit point; errors/abort cannot publish partial data.
- `round114-game-runtime-contract-test.js` (26): terminal move rejection,
  promotion/draw stacking, setup clock/repetition state and stale PGN ownership.
- `round114-heatmap-contract-test.js` (15): generation/key identity, failure
  feedback and invalidation of in-flight statistics heatmap requests.
- `round114-init-recovery-test.py` (30): production Java methods with host test
  doubles for init, recovery, notification and single-owner readyok behavior.
- `round114-modal-contract-test.js` (49): modal focus ownership, themed dialogs,
  R-07 instance ownership and foreign-successor protection.
- `round114-notification-contract-test.js` (20): throttle/coalescing and retry
  only after a bridge failure, without false delivery commits or unbounded loops.
- `round114-pgn-worker-lifecycle-test.js` (56): cancel/timeout/error/re-import,
  listener/Worker/Blob cleanup and Promise exactly-once settlement.
- `round114-recovery-v2-contract-test.js` (54): schema v2 plus legacy fallback,
  history/redo, clocks, setup/variant state, repetition and castling markers.
- `round114-stats-tactics-contract-test.js` (10): statistics tactics/evaluation
  contracts against the real inline script.
- `round114-ui-feedback-contract-test.js` (64): bilingual picker, export, copy
  and engine receipts without native exception/URI/token disclosure.


## v13 round-115 (2026-12-07)

Round-115 closes Java conditional risks without touching `chess.src/`, so the
bundle and both `BUNDLE_SHA256` pins stay at `12374ec0…`. The new scripts carry
the established Copyright / AI-GEN / AGPL v3 header and are listed in
`README.license`.

- `round115-run-all.py`: same fail-closed contract as the Round-114 runner
  (missing, zero-assertion, exit-78 skip, non-zero and 180-second-timeout
  children all fail). Currently 5 scripts / 106 assertions.
- `round115-batch-lifecycle-test.py` (16): P1-9 rejected-begin/end ownership,
  P2-11 option-publish epoch and P2-7 symmetric teardown, with a fixed-baseline
  A/B control for each.
- `round115-engine-teardown-test.py` (14): P2-14 MultiPV release on stopPonder
  and on the three discard paths, P2-10 shutdown ordering and P2-9 restart-lock
  failure paths (outer task, retry submission).
- `round115-persistence-test.py` (15): P1-14 flush-only engine reference,
  P2-38 rename directory fsync and P2-39 crash-residue sweep budget.
- `round115-fileio-null-test.py` (17): `FileIoHelper.writeTextFile()` must never
  throw for a null/empty/blank path or an unusable `getFilesDir()`; content is
  preserved on the clipboard and the boolean contract is honored. A fixed
  baseline revision (`REGALIA_R115_BASELINE`, default the fixed pre-round-112
  object `5d2fdce4…` that the gate job already fetches) must still
  throw `NullPointerException` for a null path, otherwise the test fails; when
  the baseline cannot be read the test exits 78 so a runner fails closed.
- `round115-failed-engine-reset-test.py` (35): `StockfishNative.cleanupFailedEngine()`
  must leave no stale per-runtime state (ponder, go-issued, eval-batch,
  options-applied, discard flag, MultiPV rows, stop latch) and must return the
  state machine to `STATE_NONE`; the same fixed-baseline A/B control proves the
  baseline still leaks that state.
- V-06 lives in `round112-engine-error-test.py`, which `round112-run-all.py`
  already runs: an engine-error mapping entry whose `zh` and `en` texts are
  identical is now rejected (one positive and five negative fixtures, plus the
  generic `engine_error` fallback entry).
- `round114-chromium-spid-test.py` (24, optional): consecutive Chess960 SP-ID
  input and static-export navigation removal in real Chromium; browser path uses
  REGALIA_CHROMIUM or Playwright default (no hard-coded /usr/bin/chromium).

The unzip workflow invokes the default runner as top-level guard 30. CI does not
silently claim the optional browser check. Local Node/Chromium/host-Java results
remain distinct from Android WebView, emulator, device and GitHub Actions runs.

## v13 round-116 (2026-12-07)

Round-116 closes performance candidates and adds verifier governance. The
bundle advanced to `19cbbce2…` (1,743,856 B / 28,594 LF) and both
`BUNDLE_SHA256` pins moved in the same batch.

- `round116-run-all.py`: same fail-closed contract as the Round-114/115
  runners. Currently 3 scripts / 37 assertions (round-165 updated count).
- `round116-perf-contract-test.js` (15): P2-27 dirty-checked DOM writes, P2-28
  memoised analyzed count, P2-33 trim-at-load, P2-34 refcounted audio-node
  release and P2-36 PV→SAN cache reuse — each with a measured counter.
- `round116-java-stream-test.py` (9): P2-32 chunked UTF-8 write round-trips
  byte-identically, never splits a surrogate pair, refuses an over-cap payload
  with the target untouched and no temp residue, and the two-argument overload
  still works.
- `round116-verifier-manifest-test.py` (6): every workflow-invoked verifier
  script must be `live` in `verifier/LIVE-MANIFEST.md`, every live/manual
  entry must exist, and v4-v8 must stay `archived`. It enumerates only the
  `.py` / `.js` files DIRECTLY under `verifier/v11` and `verifier/v13`.

## v13 round-117 (2026-12-07)

- No new top-level guard: the battery stays at 32 and
  `.github/workflows/unzip-folder-optimized.yml` is unchanged. Every new
  assertion lives in an already-live test.
- `atomic-file-store-test.py` (12 checks): a null directory is a logged no-op and
  never throws (the old catch block re-threw the NPE it had just caught).
- `multipv-display-test.js` (10 checks): a late progress index above the current
  MultiPV cap is rejected, an in-range index is stored, an index-less entry
  survives.
- `ep-repetition-test.js`: asserts the STORED `s2.hash` after `makeMvInPlace`,
  `makeMv` and `unmakeMv`, not only recomputed hashes.
- `round114-recovery-v2-contract-test.js`: a recovered Chess960 snapshot pushes
  `UCI_Chess960=true` before any eval/search dispatch.
- `round114-init-recovery-test.py`: executes the production
  `statsImportHandoffInFlight()` helper against injected timestamps (idle,
  just-dispatched, inside the window, expired, backwards clock).
- `round114-ui-feedback-contract-test.js`: requires all three `indexOf` positions
  to be non-negative before comparing their order.
- `round115-batch-lifecycle-test.py` / `round115-failed-engine-reset-test.py`:
  the option epoch is atomic and every access is inside `_evalOptionLock`; the
  publish write must stay in the epoch-compare critical section. The fixture field
  and the simulated stop follow the source under test, so the fixed baseline still
  compiles and still shows the old behaviour.
- `round115-persistence-test.py`: matches the real `void showFallbackUI(String
  message)` declaration and fails when the method is missing.
- `round116-perf-contract-test.js`: the uncached-preview counter is exposed into
  the vm context and the first pass must convert at least once.
- `round116-verifier-manifest-test.py`: enumerates only the `.py` / `.js` files
  DIRECTLY under `verifier/v11` and `verifier/v13` (nested subdirectories are not
  covered) and rejects anything the manifest does not classify.
- `round114-run-all.py` counts `^PASS ` result lines only, so a script that ran
  zero assertions can no longer be recorded as one passing check; seven scripts
  fail closed under `python -O` instead of printing PASS with stripped asserts.
- Four verifiers carry a `// codeql[js/bad-html-filtering-regexp]` suppression:
  they extract the project's own inline script from `stats.html` into a Node vm
  context, which is not an HTML filtering sink.

## Trust-anchor gaps (round-108, current as of round-152)

This section records known trust-anchor gaps that the verifier itself cannot
close. It is NOT a security advisory; it is governance transparency.

1. **Single-maintainer context / no CODEOWNERS.** The current maintenance
   context has a single primary maintainer, and this source tree contains no
   `CODEOWNERS` file. This records the project context and a locally visible
   file-system fact only; it is not a claim about GitHub organisation
   membership, branch protection, or required-review settings, which the
   verifier cannot independently inspect from this tree.

2. **Review and merge trust anchors are not independent.** The CI checks
   listed in `.github/workflows/` and their verifier programs are controlled
   by the same repository as the source they check. They do not constitute an
   independent human review or merge trust anchor. External controls may
   exist, but their GitHub-side state is outside the evidence available to
   this source-only check. The verifier battery is designed to detect
   accidental drift and malicious source-ZIP payload, not to resist a
   credential compromise of the account that owns the workflow.

3. **Workflow tampering.** `.github/workflows/` is protected from ZIP-overlay
   (FIX-17). That protection does not cover workflow modifications arriving
   through a trusted repository channel. Whether GitHub settings prevent
   direct modification by a particular account is not asserted here. The
   round-116 verifier-manifest test catches script-level drift, not
   workflow-structure drift.

4. **No independent re-build verification.** The committed `chess.html` is
   built by `build-chess.py` and pinned by SHA-256 in both source gates.
   There is no independent CI job that rebuilds `chess.html` from
   `chess.src/` on a separate runner and compares the output. The
   round-113 eval-contract test and round-114 bundle-harness DO compare
   committed / assembled / built bytes, but they run on the SAME runner
   under the SAME workflow, so they share the compromise domain.

These gaps are acknowledged, not mitigated, in the current tree. A source-only
round cannot close them. External controls—such as an additional maintainer,
branch protection, required external reviews, or an independent rebuilder—
should be evaluated separately; their current GitHub-side state is not
asserted here.

## v13 round-165 (2026-12-16)

- `r67-bench.js` + `round96-behavior-checks.js` join the live `verifier_gate`
  battery (35 top-level entries): helper extraction is derived from the
  `_pgm*` identifiers in the splitter body; round96 now runs 40 assertions
  (including 3 stats parsePGN corpus groups).
- `round114-run-all.py`: 11 scripts / 619 assertions at the round-165 checkpoint
  (later 621 after B19 and 626 after the B15/B05a final closeout; Chromium
  opt-in adds `round114-chromium-spid-test.py` 24 checks, including A12
  static-export nav removal and S-01/S-03 DOM text/focus scenarios).
- `round113-eval-contract-test.js`: 55 assertions (adds JS↔Java 1320–3190 ELO contract).
- `wiki-facts.py` recomputes narrative `N + M = K` arithmetic in fact-bearing paragraphs.

## v13 round-166 acceptance recheck (2026-12-16)

- `o04-pgn-worker-test.js`: 262/262 after `_spaceAfterMoveNumDots` joined
  `_pgnWorkerSource()`; source-gate v13 now enforces worker-helper closure (40 checks).
- `round112-run-all.py`: 8 checks (added `round166-saf-read-generation-test.py`,
  host-Java SAF PGN read-generation/cancel/failure-receipt contract).
- `round114-run-all.py`: 11 scripts / 619 assertions; Chromium opt-in 24 checks
  (S-01 thinking marker language toggle, S-03 ECO focus blur/typing).
- `round115-run-all.py`: 5 scripts / 122 assertions (new executable write-boundary
  interleaving harness + setoption→isready session-switch/persistence scenarios).
- `r62-negative-tests.sh`: N7-f9scan and N8b-scan-oldform now mutate and turn RED
  (N8a/N8c/N8d + R67-BENCH OK unchanged); pre-existing baseline v3 failures remain
  documented as baseline drift.

## v13 round-166 recheck fixes (2026-12-17)

- `r67-bench.js`: the 10MB single-line splitter case now takes ~0.2 ms via the
  newline-free fast path in both `_pgnFirstGameSplit` twins; full bench returns
  `R67-BENCH OK`, and `r62-negative-tests.sh` N8-bench is green again.
- `_pgnHeaderTags`: unquoted values may start with `[` (only later chars exclude it),
  matching the old `\S[^\[\]\n]*?` regex; 10k random differential fuzz = 0 diffs.
- `round114-run-all.py`: 11 scripts / 619 assertions; Chromium opt-in 12 scripts /
  643 assertions (24 Chromium checks).
- `PATCH-NOTES.md` D06-B/C placeholder tables withdrawn; D06 marked blocked pending
  the original main audit report (source ids + summaries cannot be fabricated).

## v13 round-166 acceptance closeout (2026-12-17)

- `ui.js` B19: the analyze-first button's synchronous-throw catch now resets
  `_pgnCacheOpInProgress=false` as well as `_pendingPGNCacheSave=null`;
  `round114-game-runtime-contract-test.js` adds 2 behavior assertions
  (`game-runtime` 204→206, `round114-run-all` 619→621; Chromium opt-in
  12 scripts / 645 assertions).
- Documentation alignment: top-level gate battery is 35 entries everywhere
  (Known-Issues corrected from 33), Chromium optional test count is 24
  (verifier/README corrected from 19), historical BUILDING counts restored to
  the values measured at their checkpoints, and tablebase.js points at both
  V3-45 and the round-165 source-gate twin check.
- Bundle rebuilt deterministically: 32,741 LF / 2,020,632 B / SHA-256
  `96ee9c11347495759859f6166ba897ef1cc14b17e66dc985e20a98c8b5ad5057`;
  v11/v13 pins, nine ledger/pointer headers and wiki bundle facts updated.

## v13 round-166 final closeout (2026-12-17)

- B15: `src/main/assets/stats.html` `onStatsPGNFileRead()` now resets
  `_fenSelected=false` like paste import and init; `round114-stats-tactics-contract-test.js`
  adds 2 behavior assertions for the paste and file-import entries (40→42).
- B05a: `round114-ui-feedback-contract-test.js` asserts `_i18n.deferred.zh/en`
  are non-empty and snapshots the deferred settings-import toast in zh/en
  (64→67).
- `round114-run-all.py`: 11 scripts / 626 assertions; Chromium opt-in 12 scripts /
  650 assertions (24 checks).
- License ledgers: round-165/166 entries appended to all eight ledgers;
  `verifier/v13/round166-saf-read-generation-test.py` registered as AGPL v3;
  V3-45 remains a historical description (baseline `530ab87` already has 9
  failing v3 checks; with v1 2 and v2 2 that is 13 baseline failing checks,
  isolated by exact label in `r62-negative-tests.sh` since round-168 C08 —
  baseline-debt isolation, not "all green").
- Check-count explanation: v13 source-gate has 40 checks (planning expected 39;
  the 40th is the round-166 Worker helper closure check), and syntax-checks
  `python_files=40` (planning 39) includes the new SAF generation test file.
- `rav-flatten-diff.js`: negative-space mutation limited to the flattener slice;
  13/13 PASS. Bundle pin unchanged: 32,741 LF / 2,020,632 B / SHA-256
  `96ee9c11347495759859f6166ba897ef1cc14b17e66dc985e20a98c8b5ad5057`.


## v13 round-167 (2026-12-17)

- CodeRabbit 104-finding triage (87 adopted); verifier side: r67-bench.js and
  round96-behavior-checks.js join the trusted snapshot; workflow-contract
  branch propagation/reachability/www fixtures; eval-contract empty-Elo submit;
  pgn-clock-nag cache snapshot; multipv-display exact index; o04 independent
  board snapshot; saf-i18n executed callback; o03 harness Move Overhead
  persistence; chromium --git-rev stats.html; MainActivity revision read;
  game-runtime 4 fixtures (__aiMoves, request C, __c7Run per-case, revision);
  init-recovery 4 fixtures; recovery-v2 real save entry; teardown lock-body
  boundary; saf-read interrupted observe/wait/confirm/join; wiki-facts
  arithmetic thousands separators.
- Counts: source-gates 40/40 & 27/27; integration 20/20 & 19/19; 30 run_guard
  green; round114 11 scripts / 628 at that checkpoint; round113-eval 56/56;
  workflow 14; round115 5/122; round116 3/37; round96 48/48; r67-bench OK.
- Bundle pin: 32,926 LF / 2,031,710 B / SHA-256
  dee8990e3ec716d3e54b49816481f9a909646dd159c2d66f14a986bb2d1f972a.

## v13 round-168 (2026-12-17)

- A01/A02: wall-clock thresholds in round114-stats-tactics-contract-test.js and
  round114-game-runtime-contract-test.js replaced by scan-work assertions;
  _statsFindFenHeader unquoted branch uses monotonic ']' / '\n' caches
  (17 differential samples + near-linear scan-work assertions).
- B01–B07: pgn-standard export only encodes / import decodes once; flag-fall
  invalidates the engine request epoch; AtomicFileStore sweeps legacy
  "<target>.<digits>.tmp" residue; EngineSettingsHelper defersToAutoConfig();
  PgnCacheManager listCaches under CACHE_LOCK; SafPickerHelper empty pick only
  releases the new slot; Sonar cleanups (constants, unused locals, javadoc,
  textColor).
- C01–C08: fixture strengthening (start/publish identities, explicit
  _engineReady, coloured stat reader, direct FEN scanner assertion, lock-body
  ack claim, blocked worker B reference), C07 host-Java ELO clamp matrix
  (EloClampHarness: 0/500/1320/3190/3500 + non-integer/NaN/empty rejection, 29
  checks) and click-index samples (1. e4 e5*, 1\n. e4, standalone !/?/!!), and
  r62 baseline-debt isolation (exit 0; N7/N8a–N8d RED; N8-bench GREEN; NOT
  "all green"; 530ab87 re-run reproduces the same 13 failing labels).
- Counts: round114-run-all 11 scripts / 654 assertions (Chromium opt-in
  12 scripts / 679 assertions, 25 checks); round115 5 scripts / 156;
  round116 3 / 37; round113-eval 58/58; workflow 14; round96 48/48;
  atomic 15/15; round112 8/8; source-gates 40/40 & 27/27; integration 20/20 & 19/19.
- F01: gradle --offline --no-daemon lintRelease in this environment: BUILD
  SUCCESSFUL, 0 errors / 43 warnings; baseline 530ab87 re-run gives the same
  0 errors / 43 warnings (identical rule counts, lint-baseline.xml empty).
- A00 pre-fix (S2871 + S8786): explicit code-unit sort comparator in
  ui-interactions.js and a linear _pgmStripTrailingComments (twin files) with
  differential + scan-work assertions in round114-stats-tactics.
- Bundle rebuilt deterministically: 32,951 LF / 2,033,626 B / SHA-256
  08076f31462862e2df12def2d4564a9b300a8107fca849ba45094db4a4f2ad12; v11/v13 pins,
  nine ledger headers and wiki bundle facts updated (java-lines 20,997).
- D04: D06 311-finding source-ID ledger backfilled in PATCH-NOTES (round-168
  appendix; P1 11 / P2 103 / P3 197).

## v13 round-169 (2026-12-17)

- New CodeRabbit batch triage: 124 findings (104 adopted / 5 covered / 3 not
  worth / 0 false positive / 12 heavy deferred); coverage includes two review
  batches (08:57Z on 9ec47672 and 10:10Z on 1b1edab3).
- r62-negative-tests.sh: RESULT/exit/FAIL three-way consistency, rejects
  abnormal exits (e.g. 143) and rc=0 with failures while keeping the documented
  baseline-debt isolation (13 exact labels; NOT all-green).
- r67-bench.js: helper extraction uses a string/comment/regex-aware brace range
  (syntax boundary), no longer relying on closing-brace indentation.
- round96-behavior-checks.js: real blank-line split case and write->flush->marker
  ordering assertion for the two-arg UCI write path.
- round113-workflow-contract-test.js: REGALIA_STAGE_MANIFEST only in the then
  branch; run_queued records branch depth and only a top-level flush counts.
- round112/113eval/114/115/166 fixtures: Elo call increments, real input value
  semantics, atomic legacy-temp ownership, pgn-rename controlled B05 race,
  o03 production refresh decision, chromium nav pre-assert, game-runtime
  --git-rev single source + charCodeAt scan work + turnClocks C1-4 fixture,
  heatmap/notification/recovery-v2(80)/modal/ui-feedback(68) strengthening,
  init-recovery constant parsing scope, run-all OSError per-check reporting,
  batch-lifecycle engineStop epoch, teardown FakeProcess + FIFO readyok,
  failed-reset/fileio brace scanners, saf-read-generation blocked B.
- Heavy lift: r67-bench.js / round96-behavior-checks.js execute candidate JS in
  isolated node child processes (node --permission --allow-fs-read=<harness>
  when supported; stdin source; minimal env/cwd; random-token single-line JSON
  result channel; original 1000/3000/5000ms bounds retained; parent decides).
  workflow-contract asserts the pull_request harness bootstrap fallback (pin
  1b1edab3…, v11/v13 still from base, never PR head) -> 25 checks (round-170
  adds publish-wiki guard/concurrency, summary non-:// schemes, release-helper
  pagination/truncation markers, trusted gate-tree overwrite). init-recovery
  prechecks fixture dependencies and reports unsupported historical revisions
  as SKIPPED (78) instead of a behavioral failure; stats-tactics adds a
  spawnSync watchdog proving the old /;.*$/ implementation is rejected plus
  the shared 99999 eval-scale contract. round166-saf-read-generation-test now
  asserts the two-phase PGN read contract (new selection does not kill the
  earlier read; explicit cancel still does) and executes the production
  readCappedText() 10M-char / 200k-line reader with host-Java fixtures.
- Counts: round114 11 scripts / 688 (Chromium opt-in 12 / 714, 26 checks);
  round115 5/157; round116 3/37; round113-eval 58/58; workflow 25; round96
  49/49; atomic 20/20; round112 8/8 (pgn-rename 55/55); round166 36; r62 exit
  0; source-gates 40/40 & 27/27; integration 20/20 & 19/19; lint 0 errors / 43
  warnings.
- Bundle rebuilt deterministically: 33,154 LF / 2,046,502 B / SHA-256
  0f7891d5bdba9bc3297fe9006e5d594428e7c2b3743a0cdbb0cfa357135f0f15;
  v11/v13 pins, nine ledger headers and wiki bundle facts updated
  (java-lines 21,516).

## round-170 (2026-12-17) — WebView 84 API floor follow-up (append-only)

- Fixed the remaining `Object.hasOwn(...)` call in shipped page JS
  (`chess.src/ai-bridge.js`, `_visualAnnotationsCache` plain-object fallback):
  it needs Chrome 93+ and throws on the supported WebView 84–92 floor. Replaced
  with `Object.prototype.hasOwnProperty.call(...)` (same fix as state-store.js
  round-46 PR53 CR#8).
- `source-checks.py` gains a negative WebView-84 API-floor check (25/25) whose
  regex also catches whitespace before the call parenthesis
  (`Object.hasOwn (x)`), with spaced-call negative self-tests (PR #77 review).
- Bundle rebuilt deterministically: 33,156 LF / 2,046,666 B / SHA-256
  `cca161d913d6548aa1ae4c5eb0e4a74c75d2bef9e536695be81079c905c44fec`;
  v11/v13 pins, nine ledger headers and wiki bundle facts updated
  (java-lines 21,516 unchanged).

## round-171 (2026-12-17) — 31 Quick win + 4 Heavy lift (append-only)

- Workflow/config: `.kimi-review.yml` 8 rule descriptions carry their scope (filePattern is
  metadata only); unzip workflow distinguishes empty vs all-protected upload.zip and archives
  `verifier/v13/bundle-harness.js` in the PR-base harness bootstrap (guarded cat-file + fallback);
  summary.yml strips only :// URLs + explicit non-// schemes + www. (plain `WebView:...` text
  preserved); mobsf SARIF upload requires hashFiles. Workflow files stay manual-upload.
- Java: `startPonder` duplicate compensation discard removed (#34); `resetEngineRuntimeState`
  no longer clears `_initInFlight` (#35); stats export-settle retry skips a still-in-flight
  duplicate but re-posts once when its receipt clears the record (#40); `buildImportMessage`
  takes a dispatch-record flag so the legacy switch inference only runs without a record (#41);
  paired limit-elo saves roll back the switch when the Elo write is refused (#43).
- Heavy #36: unified unclaimed-search ledger — stopAndWait timeout arms a discard for every
  unclaimed dispatch (no state guess), hard stop/timeout/write-boundary all record the
  accounted dispatch, and `_goClaimSeq` only advances when the dispatch was claimed or a
  discard was registered. Heavy #46/#50: PGN multi-game splitter contract adds mainline result
  token + next-game start (`[` or `\d+\.`) splitting via a self-contained linear helper
  carried to the PGN worker; tablebase.js and stats.html twins byte-identical. Heavy #33:
  round96 stats-parse/setters candidates now run in a clean `vm.createContext(Object.create(null))`
  realm with in-realm stubs (no host console/Object/JSON/Function reachable) plus two escape
  probes; SCRIPT tag extraction regex made case-insensitive.
- Verifier/test Quick wins: source-gate helper twin check compares helper bodies recursively;
  fileio asserts `toPath(`; teardown asserts lock body and `_pendingBestmoveDiscards == 1`;
  run-all child decode utf-8; recovery-v2 persisted-content/order assertions; init-recovery
  marks stub publish blocks and skips the three identity checks on historical --git-rev only;
  game-runtime junk cache keys + differing history clocks; eval ELO non-default start;
  saf-i18n strips Java comments before extracting cleanup JS; progress benchmark rejects
  unavailable allocation measurements; pgn-rename waits for BLOCKED writer; o03-batch scans
  the readyok brace body for exactly one onEngineReadyOk(); stats.html `%` escape ordering,
  result-token right boundary, `[+!#?]` suffix set, quoted [FEN] whitespace; setup-restore
  continues the original game silently; RAV boundary spaces keep the result marker.
- Counts: round114 11 scripts / 688 (Chromium 12 / 714); round115 5/157; round116 3/37;
  round113-eval 58/58; workflow 26 checks; round96 51/51; atomic 20/20; round112 8/8
  (pgn-rename 56/56); round166 36; source-checks 25/25; r67-bench OK; source-gates 40/40 &
  27/27; integration 20/20 & 19/19.
- Bundle rebuilt deterministically: 33,284 LF / 2,051,692 B / SHA-256
  `97c8cc1d2007205ca568b8c90299e3c5bc6649f3afaafb9c7f324a0a7032ff56`; v11/v13 pins, nine
  ledger headers and wiki bundle facts updated (java-lines 21,578; v13-gate-lines 1,158).

## round-172 (2026-12-18) — round-171 closure + security-audit medium fix (incremental on upload@dc2be522)

- E1 (#36) closure: `StockfishNative.stopAndWaitForBestmove` `_wasPondering` branch arms its discard
  only when `_goClaimSeq < _goDispatchSeq` (no re-read of the already-cleared `_goIssuedForCurrentState`);
  `round115-engine-teardown-test.py` adds `StopWaitLedgerHarness` executing the production
  `stopAndWaitForBestmove` on host Java (9 checks: timeout+hard-stop, claimed/unclaimed ponder,
  reader-answered latch, pure timeout, late A discarded / next search C accepted) plus structural
  ledger assertions for stopPonder/engineStop/stopAndWait. `PATCH-NOTES.md` carries the five-question
  design note.
- G1 (#33) closure: `round96-behavior-checks.js` adds a forged-JSON tamper probe (candidate realm
  replaces JSON.stringify/JSON.parse/Object.prototype.toJSON; the real bridge value still reaches the
  parent) and a pure `decodeWorkerLine` fail-closed matrix (wrong token, extra field, wrong stage,
  wrong version, two lines, array payload, non-JSON) + matching-line accept.
- F1/F2 (#46/#50) closure: `splitContracts` adds six mainline-result edge cases (single-line two games,
  consecutive lines without a blank line, variation/comment terminators, 1/2-1/2 then move number,
  result then next tag line) plus an explicit twin-consistency summary; `a03ParseInputs` gains
  `g2oneline` (single-line multi-game keeps game 1 and flags multiGame).
- B5 (#43) closure: `EngineConfigHelper.setGameDifficulty` 1-6 branch aborts (return) when either
  pair save is refused, after rolling the switch back; `EloClampHarness` adds 6 checks (elo refused,
  switch refused, refused rollback write, success control).
- Security audit (medium): `stats.html` `extractMoveTimes` replaces the quadratic
  `comment.match(/(\d+(?:\.\d+)?)s/)` with the linear `_firstSecondsMarker` scanner (verified equal on
  500+ differential samples); `round114-stats-tactics-contract-test.js` adds fractional/embedded/[%clk]
  positives, scan-work linearity (charCodeAt instrumented) and a 1000 ms child-process watchdog that
  rejects the old regex by timeout and passes the production `extractMoveTimes` on a 200,000-digit
  comment.
- Verifier hygiene: the four remaining `<script>` extraction regexes (round113-eval, round114-heatmap,
  round114-stats-tactics, round114-ui-feedback) are now case-insensitive like round96; v11/v13
  source-gate narrow `.uploads/` back to the single exact review-PDF path and embed a
  `.uploads/evil.pdf` negative self-check (explicit SystemExit; check counts unchanged).
- Counts: round114 11 scripts / 696 (Chromium 12 / 714); round115 5/173; round116 3/37;
  round113-eval 58/58; workflow 26 checks; round96 62/62; atomic 20/20; round112 8/8
  (pgn-rename 56/56); round166 36; source-checks 25/25; r67-bench OK; source-gates 40/40 & 27/27;
  integration 20/20 & 19/19. Bundle unchanged: 33,284 LF / 2,051,692 B / `97c8cc1d…`
  (java-lines 21,592; v11-gate-lines 978; v13-gate-lines 1,166).

## round-173 (2026-12-18) — test-only coverage gap closure (bundle unchanged)

- Parsing (Node fixture): stats scanner now asserts the round-171 #53 zero-whitespace
  quoted `[FEN"..."]` branch (Black-to-move kept, `[FENx` and unclosed quotes rejected) and
  direct `_pgmLeadingTagsEnd` branches (unquoted, leading-space, `]` inside quoted,
  zero-space quoted, `[EventA]` separator negative); round96 splitter contracts add the same
  tag-boundary cases plus trailing `;`/`{}` comments after tags on both twins; game-runtime
  adds direct helper contracts for `_pgnNormalizeText` (BOM/CR/NBSP), `_pgnCleanMoveText`
  (comments preserved, backslash continuation), `_pgnHeaderTags` (zero-space quoted
  `Event`/`FEN`, `]` in quoted value, `[EventA]` negative), `_pgnGameResult` (header/body,
  comment/variation hijack, `*`) and `_spaceAfterMoveNumDotsPgn` (old-SAN-regex differential
  + 50k move-number scan-work linearity).
- Concurrency (JS fixture + host Java): game-runtime asserts a current `onEngineGoStarted`
  ack syncs/clears the watchdog while a late ack after flag-fall cannot re-sync the request
  or clear the new watchdog; init-recovery adds the two publish abort exits (shutdown
  requested clears in-flight/restart state; dead process refuses readiness);
  round112-o03-batch adds `getLastApplyDispatch()` runtime assertions for MODE_MANUAL
  healthy/partial, MODE_NONE, and MODE_AUTO full/partial detection.
- Bridge boundary (static source): `source-checks.py` adds a JS→Java positive diff per page
  (comments/strings stripped, `_bridgeCall` callbacks included): chess.src calls ⊆
  StockfishNative declarations, stats.html calls ⊆ StatsActivity declarations, plus an
  extractor negative self-test (25→28 checks).
- Engine settings import deferral (host Java): EloClampHarness executes the real
  `EngineSettingsHelper.importSettings()` against the stateful JSON stubs and asserts the
  dispatch record drives the deferral report for MODE_AUTO full/1-of-2/0, MODE_MANUAL,
  MODE_NONE, legacy null-dispatch switch-off/on, and not-ready; no reassert leaks on
  explicit autoConfig imports (35→43 checks).
- Counts: round114 11 scripts / 712 (Chromium 12 / 730); round115 5/181; round116 3/37;
  round113-eval 58/58; workflow 26 checks; round96 67/67; atomic 20/20; round112 8/8
  (pgn-rename 56/56); round166 36; source-checks 28/28; r67-bench OK; source-gates 40/40 &
  27/27; integration 20/20 & 19/19. Bundle unchanged: 33,284 LF / 2,051,692 B / `97c8cc1d…`
  (java-lines 21,592; v11-gate-lines 978; v13-gate-lines 1,166).

## round-174 (2026-12-18) — round-172 review retained findings (bundle rebuilt)

- Repo hygiene: removed the tracked `.uploads/` PR #77 notification PDF (239,488 B);
  added `.uploads/` to `.gitignore` and `.uploads` to the upload preflight
  `PROTECTED_SKIP_COMPONENTS` so the ZIP channel skips any such member at any depth.
  The exact legacy path stays in v11/v13 `allowed_exact` for this deletion round
  (round-108 baseline rule: removal lands in `all_changed`).
- Redundancy cleanup: removed the four diagnostic `console.log` statements from
  `src/main/assets/chess.src/ai-bridge.js` (onPermissionResult, onImportCancelled,
  settings import per-key, batch paused).
- Simplification: replaced the identity `_CSL_COLOR_CODES` table in
  `pgn-standard.js` with a direct `_CSL_COLOR_RE=/^[GRBY]$/` validation; the
  case-sensitive four-color whitelist and silent-drop semantics are unchanged.
- Bundle rebuilt deterministically twice: 33,280 LF / 2,051,411 B / SHA-256
  `0306cb0b273e89f638e62cf88084b62ec274805a36a10a09224c70a16c1ac172`; v11/v13
  `BUNDLE_SHA256`, the 9 ledger headers and the two wiki `fact:*` pages updated.
- Local verification: `build-chess.py` x2 byte-identical; `source-checks.py` 28/28;
  `round113-eval-contract-test.js` 58/58; `round114-game-runtime-contract-test.js`
  241/241; `round114-stats-tactics-contract-test.js` 76/76; `perft-test.js` 23/23;
  `round113-workflow-contract-test.js` 26/26; `pgn-clock-nag-test.js` 51/51;
  `wiki-facts.py`, `wiki-ledger.py`, `wiki-links.py`, `syntax-checks.py`,
  `round116-verifier-manifest-test.py` OK; v13 source-gate 40/40 and v11 source-gate
  27/27 against fixed baseline `f783179` (host-Java suites need JDK 17, not run here).

## round-175 (2026-12-18) — upload 审查 17 项 P1 修复（bundle rebuilt）

- 引擎生命周期：`restartEngine()` 最终 generation 检查与 `shutdownRequested`/`_externalShutdownRequested` 复位并入 `_readyPublishLock` 同一临界区（P1-01）；`resetEngineRuntimeState()` 在 `_discardFlagLock` 内把 `_goClaimSeq` 推进到 `_goDispatchSeq`（P1-02）；`EngineConfigHelper` 在 `_engineOptionSendLock` 内重读当前 `(LimitStrength, Elo)` 组合后再发送/回执（P1-03）。
- 页面桥接与棋局逻辑：`onPageFinished` 才标记 `_chessPageLoaded`，统计复盘交接以 `ValueCallback` 确认后才清请求（P1-04）；黑方 AI 开局撤销后允许 `doAIMove()` 重新走白方（P1-05）；`redoMove()` 恢复终局与棋钟顺序（P1-06）；复盘 token 空值/`'0:'` 拒绝（P1-07）；旧评估回调按 `_evalRequestGen === _evalStaleGen` 丢弃（P1-08）；PGN 缓存保存回调 `try/finally`（P1-09）与标签编辑区分取消/空串（P1-10）；黑方先行占位符与 `o-o` SAN 字符集修正（P1-11/P1-12）；`stats.html` 变例循环改用 `lastIndex` 粘性匹配消除 O(L²)（P1-13）。
- 门禁/测试/工作流：`verifier/v13/source-gate.py` 导入 `_gate_common.py` / `source_archive.py` 前按 SHA-256 钉死，并把 `gradlew` 字节纳入比较（P1-14/P1-15）；MultiPV 清理断言收紧为精确 4（P1-16）；上传提交后补 dispatch CodeQL/Semgrep/PMD/MobSF，并为 CodeQL/Semgrep 增加 `workflow_dispatch`（P1-17）。
- Bundle 两次确定性重建一致：33,323 LF / 2,054,578 B / SHA-256 `a4d8aad292fd8e99a30bac63f547bbf8759a0c227038f12fcff7827de131aeb0`；v11/v13 `BUNDLE_SHA256`、9 份台账头与 wiki `fact:*` 同步更新，v13 门禁内 `source_archive.py` 的 SHA-256 钉死随新文件更新。
- 本地验证：`build-chess.py` 两次逐字节一致；v13 `source-gate.py` 40/40；`source-checks.py` 28/28；`round114-game-runtime-contract-test.js` 241/241；`round114-stats-tactics-contract-test.js` 76/76；`round113-eval-contract-test.js` 58/58；`round96-behavior-checks.js` 67/67；`round113-workflow-contract-test.js` 26/26；`wiki-facts.py` / `wiki-ledger.py` / `wiki-links.py` / `syntax-checks.py` OK（host-Java 套件需 JDK 17，未在本机运行）。

## round-176 (2026-12-18) — 13 JS/Java fixes + SEC-001/003/004 log redaction (bundle rebuilt)

- JS: `ai-bridge.js` `_settleDiscardedEngineEval()` on three stale batch-eval returns (B-02) and `_clearBestMovePonderState()` on four bestmove early returns (B-17), `_reviewEvalCacheWriteToken()` flush-before-persist (B-03); `ui.js` long-press `_suppressReleaseTimer` + `touchend`/`touchcancel` cleanup (B-04); `ui-interactions.js` `_resignGame()` AI invalidation (B-05), `_withPGNSaveCheck` wrappers on startGame/exitSetup/paste/FEN/PGN import (B-13), `_pgnExportReceipt()` early return (B-14), `_renameHumanPlayer` control-char/quote sanitization (B-15); `ui-gameflow.js` `startGame()` wrapper (B-13); `tablebase.js` forged-move history sync (B-07), `_posKeyAtQuery` re-check (B-10), `#`/`M` NaN guard (B-20); `stats.html` `_rejectAllStatsWorkerPending()` (B-08), `selectMove()` bounds (B-09).
- Java: SEC-001 `StockfishNative.java:4112` line length only; SEC-003 `ChessWebViewClient.java:120/125/130` scheme://host only; SEC-004 `FileIoHelper.java:329/332/335` basename only.
- Verifier: `v11/source_archive.py:318` + `v13/source_archive.py:318` `BUNDLE_SHA256`; `v13/source-gate.py:37` helper pin updated; `v13/round114-run-all.py` CHECKS +1 (`round176-fix-contract-test.js`); new `v13/round176-fix-contract-test.js` (23 checks); `LIVE-MANIFEST.md`; 9 ledger headers `round-176，2026-12-18`; wiki facts (`bundle-lines 33406`, `bundle-bytes 2060615`, `bundle-sha256`).
- Bundle: twice byte-identical 33,406 LF / 2,060,615 B / `8e359e7d9995f6ff8904957ba7e25b2afd44143fcd91d15781dcb80315ef9fa0`. Local: v13 source-gate 40/40, v11 27/27, integration 20/20 & 19/19, source-checks 28/28, round114-run-all 12/735 (with JDK 17), round113-eval 58/58, round113-workflow 26/26, round96 67/67, wiki OK.


## round-177 (2026-12-19) — PR #82 redo 申领提示棋钟冻结修复（rebase 到 upload round-176，bundle rebuilt）

- 修复 PR #82 目标：`redoMove()` 先 `_applyGameOver()` 再 `_restoreClocks()` 时，若落到可申领和棋局面，`_applyGameOver()` 会打开申领提示并冻结棋钟（`_pauseGameClock()`），但随后 `_restoreClocks()` 无条件清除 `window._clockPauseStart` 且重启 tick；`_declineDrawClaim()` 的 `_resumeGameClock()` 因标记已丢直接返回，提示等待时长在下一 tick 被扣入行棋方棋钟，可导致超时判负。现 `_restoreClocks()` 在 `showDrawClaimPrompt` 为真时保留暂停标记（interval 保持运行，`_tickGameClock` 凭暂停标记与提示状态早退，decline 后棋钟继续计时而不再停摆），普通 undo/redo 行为不变。
- 测试：`round114-game-runtime-contract-test.js` 新增 R176 两条行为断言（修复前红灯 marker=null/display=20，修复后绿灯 marker 保留、提示期间 tick 不扣时、decline 后 timer=true 且 display=30）；round114 当前计数 game-runtime 243、round114 总数 735→737、Chromium 753→755。
- Bundle 两次确定性重建一致：33,418 LF / 2,061,710 B / SHA-256 `ed4a71ad6c81800585b4ac8d4633b954dd51fb76b4ddd4b6cdf7be83634eb5c6`；v11/v13 `BUNDLE_SHA256`、9 份台账头与 wiki `fact:*` 同步更新，v13 门禁内 `source_archive.py` 的 SHA-256 钉死随新文件更新。

## round-178 (2026-12-19) — PR #83 test-only coverage gap closure for round-176/175 branches (bundle unchanged)

- Extended `verifier/v13/round176-fix-contract-test.js` (23 → 46 checks) with
  behavior/negative contracts for branches the round-176/175 fixes changed but
  previously only source-regex or single-path asserted:
  - B-04 drives the real `touchstart`/`touchmove`/`touchend`/`touchcancel`
    listeners (empty touchlist no-op, 300 ms suppression fallback, cancel clears
    flag + timer); B-05 asserts the resigned request epoch, go-ack watchdog and
    late `onBestMove`/`onEngineGoFailed` rejection; B-07 covers both the
    non-numeric-coordinate and diverged-replay placeholder branches; B-08
    replaces the placeholder timeout check with a fake-timer assertion that a
    30 s timeout rejects every parked worker task and terminates it; B-09 adds
    negative/NaN/past-end and last-index toggle cases; B-13 covers the paste/FEN/
    PGN-file wrappers; B-14 adds the id-less receipt positive settlement path;
    B-15 adds DEL stripping and the 30-char cap; B-17 covers no-piece-at-from,
    spurious `(none)` and terminal `(none)`.
  - P1-06 redo landing on checkmate re-applies game over; P1-07 missing review
    base plus `0:` sentinel leave the eval cache/token untouched; P1-08 a
    pre-reset eval callback cannot overwrite the display; P1-09 exception
    releases the PGN-cache guard and null placeholder records are tolerated;
    P1-10 cancel vs empty-string tag edits.
- `verifier/v3/round54-pr56-triage.js` V3-49 gate updated to the round-176 B-10
  position-key gate (was stale on the old board-only shape).
- Counts: round114-run-all 12 scripts / **760** assertions (Chromium opt-in 13 /
  **778**); round176-fix-contract 46/46; round115 5/181; round116 3/37;
  round112 8/8; round113-eval 58/58; round113-workflow 26/26; round96 67/67;
  source-checks 28/28; atomic 20/20; r62 negative OK (13 gates, baseline debt
  isolated); v13/v11 source-gate 40/40 & 27/27; integration 20/20 & 19/19; wiki
  gates OK. Bundle unchanged from upload round-177 (33,418 LF / 2,061,710 B /
  `ed4a71ad…`), generated `chess.html` byte-identical to source assembly and
  `build-chess.py` output.
  Red checks in a scratch copy (guard removal) made each new negative assertion
  fail before restoring green.

## round-179 (2026-12-19)

Round-179 security P1 + low-risk fixes; bundle rebuilt twice byte-identical
(33,420 LF / 2,061,782 B / SHA-256 `d055f1514e8f76c0589c2a3a620c6774660864bb0de843a79a8cec4ae5f6cade`).
- `v11/source_archive.py` & `v13/source_archive.py`: `BUNDLE_SHA256` moved to the new bundle; v13 `source-gate.py` helper pin updated to the new `source_archive.py` digest.
- Java: `JsBridgeGateway` write allow-list (`resolveWritablePathInSandbox`, rejects `.so`), `StockfishNative` fail-closed cached-engine hash check, stats page lifecycle guard, canonical `readTextFile`, `CATEGORY_BROWSABLE` on external URL, persistent KV caps; `EngineProcessManager` shell quoting; `EngineService.retryStartIfPending` IPC outside the lock; `PgnCacheManager.setTags` UTF-8 byte length; `ChessApp` crash-file redaction and null-default-handler termination; `ChessWebViewClient`/`StatsActivity` exact asset URL matching.
- JS: castle-disambiguation dialog-busy toast, imported-result whitelist + escaping, no automatic clipboard write on stats failure, PGN tag control-character strip.
- Docs: `BUILDING.md` release identity table, `PRIVACY.md` round-179 disclosure, `SECURITY_FIXES.md` engine digest correction; `.github/README.md` directory tree synced with the root README; Manual zh/en changelog bridge date fixed to 2026-12-19 and `Manual/README.license` current-digest pointer recomputed.
- Verifier: new `v13/round179-fix-contract-test.js` (23 behavior + Java-source assertions) wired into `v13/round114-run-all.py` CHECKS (13 scripts) and registered in `LIVE-MANIFEST.md`; `v13/source_archive.py` helper pin updated; `verifier/README.md` round-177 historical digest preserved (`ed4a71ad…`); `ChessWebViewClient.isAssetUrl` tightened to an exact `file:///android_asset/chess.html` match; stale stats-handoff clipboard comments and the unused `_statsHandoffPGN` binding removed.


## round-180 (2026-12-20) — WCAG 2.1 AA accessibility batch (bundle rebuilt)

- **Bundle / pin**: `build-chess.py` deterministic (two runs byte-identical): 33,846 LF / 2,089,660 B / SHA-256 `ae674abfcf8258e26b132f02d0a70872dcaa628a83366fb260784f639e13cdf3`. All 10 current bundle-digest pointers, directory ledger headers, wiki facts, Manual HTML/digest and v11/v13 `source_archive.py` `BUNDLE_SHA256` synced; `source-gate.py` helper pin updated to the new `v13/source_archive.py` hash.
- **F01/F03/F04**: new `verifier/v13/round180-a11y-contract-test.js` (125 assertions: A01–A08, B01–B07 with `_a11yTabWrap` 6-group behavior and `_a11yTopDialog` skip, C/D/E/G; loads real bundle + stats.html + Java source). Added to `round114-run-all.py` `CHECKS` (14 scripts / 908 PASS with JDK17). F03 negative net: seven injected defects (A01 extra `</div>`, A08 `aria-hidden` in style, B04 double-flip, B02 Shift+Tab target first, A04 unexpected aria-label, B01 capture+stopPropagation Escape listener, G `_PREVIEW_PGN`) all FAIL on mutated+rebuilt scratch copy; restored control 125/125 — recorded in `verifier/runs/round180-a11y-negative-net.log` (append-only). Existing `round114-stats-tactics-contract-test.js` B15 updated to drive D05 in-page paste dialog (stub DOM + click OK); still 76/76.
- **F02**: new `verifier/v13/round180-a11y-chromium.py` (manual/local, exit 78 when Playwright/Chromium/`REGALIA_AXE_MIN_JS` missing): chess 17 states × dark/light axe AA+BP (0/0), 412×915 / 915×412 / 1068×711 layout invariants (+320×640 reflow), 1.4.12 text-spacing injection; stats 7 states × dark/light + 4 data variants (current 17-piece FEN game, rich FEN/eval/NAG/CSL/variation PGN, long PGN, no-bridge), keyboard E2E, 2.3.1 flicker sampling; output `verifier/runs/round180-a11y-chromium.json` (170/170 PASS, 171.15s on Chromium 146). Added to `--include-chromium` path. Stats FEN chip is a `role=option` listbox child (valid required-children), keyboard roving includes it; stats incomplete counts match the audit explanation (64 gradient board squares + 17 pieces + 5 UI = 86 ≤ round-179 baseline 87 dark / 105 light) and are recorded per state.
- **Manifest / docs**: `LIVE-MANIFEST.md` classifies `round180-a11y-contract-test.js` = live, `round180-a11y-chromium.py` = manual. New `docs/wiki/Accessibility.md` (WCAG 2.1 AA mapping, token register, B08 shortcuts/timers/reduced-motion/flicker conclusions, E08 forceDark, known exceptions, H01–H04 device tests marked 未验证 with verification paths); linked from `_Sidebar.md`, `Manual-Index.md`, `docs/wiki/README.license` (19 files), `.github/README.md` tree. `PATCH-NOTES.md`, `README.md`, `.github/README.md`, `BUILDING.md`, `LICENSES/README.md`, directory `README.license` headers + ledger entries updated. `Verification.md` counts: round114 12→14 scripts / 760→908 assertions; Chromium opt-in 16 scripts / 1104 assertions.
- **Not done / unverified**: H01–H04 device/TalkBack/Bluetooth keyboard/Chromium 84 WebView tests not run (no device/emulator in this environment; documented as unverified); no Android lint/compile (no Android SDK classpath available); E02 in-page four-step font control and E03 native dialogs not implemented by plan defaults (E02 optional; E03 superseded by D05); no APK/signing, no workflow/build.gradle/version change, no git push.


## round-181 (2026-12-20) — quality-fix batch (bundle rebuilt)

- **Bundle / pin**: `build-chess.py` deterministic (two runs byte-identical): 34,150 LF / 2,099,554 B / SHA-256 `b76c4912078515f6de989aaefc36dd61812c03d0027acc4ab2080f1ead108331`. v11/v13 `source_archive.py` `BUNDLE_SHA256` synchronized and v13 `source-gate.py` helper pin updated to the new `source_archive.py` digest; directory `README.license` headers/entries, wiki facts, Manual digest and root docs updated.
- **Contract tests**: new `verifier/v13/round181-fix-contract-test.js` (64 assertions, groups A–E: accessibility/roving/listbox; stats dialogs/Java small fixes; engine numeric caps and rollback; new-game time/SPID/import feedback; AI executeMove/ECO/tablebase fallback and WDL/DTZ picker; Java daemon/AtomicBoolean/deleteBatch). Registered in `round114-run-all.py` `CHECKS` and `LIVE-MANIFEST.md` (live). `round180-a11y-contract-test.js` A07 aligned to the one-`aria-selected=true` roving contract; total remains 125/125.
- **Known deviations recorded**: (1) per-key settings import adds numeric `appliedValue` alongside legacy boolean `applied` and `raw`, JS accepts either numeric shape and renders `key raw → applied`; (2) new-game base `0` is treated as invalid and restored on commit per C08, while out-of-range `601` / inc / delay values clamp with range-specific toasts; (3) round-180 A07 assertion changed from "all false" to "exactly one true" to match the new roving contract.
- **Not done / unverified**: no Java compiler in this environment (Java changes verified by source-contract assertions and CI); no version/workflow/APK change; no git push.


## round-182 (2026-12-20) — visible high-contrast switch (F3 follow-up; bundle rebuilt)

- **Bundle / pin**: `build-chess.py` deterministic (two runs byte-identical): 34,254 LF / 2,105,333 B / SHA-256 `25253c956340f12a9b98a3da4606e83df6ad9534e574b1b681cacf3016bc659b`. v11/v13 `source_archive.py` `BUNDLE_SHA256` synchronized and v13 `source-gate.py` helper pin updated to the new `v13/source_archive.py` digest; directory `README.license` headers/entries, wiki facts, Manual digest and root docs updated.
- **Contracts**: new `verifier/v13/round182-a11y-contrast-test.js` (44 assertions: main page A01–A24, `stats.html` B01–B15, Java bridge C01–C05) covers the visible `role="switch"` high-contrast control on both pages, `documentElement.dataset.a11yContrast` (`on`/`off`), `Regalia_a11y_contrast` dual-write persistence (`localStorage` + SharedPreferences via `persistentSetSync`/`getA11yContrastPref`/`setA11yContrastPref`), native-first reads, and `MainActivity.onResume` / `visibilitychange` / `storage` / `focus` cross-page synchronization. Registered in `round114-run-all.py` `CHECKS` (16 scripts) and `LIVE-MANIFEST.md` (live).
- **Docs**: `docs/wiki/Accessibility.md` records the F3 closure (switch semantics, default `on`, persistence key, bridge methods, regression scope); `PATCH-NOTES.md`, `README.md`, `.github/README.md`, `BUILDING.md`, `LICENSES/README.md`, directory `README.license` ledgers, Manual zh/en digest lines and `Manual/README.license` pointer updated.
- **Not done / unverified**: no Android compiler/device in this environment (Java changes verified by source-contract assertions and CI); no version/workflow/APK change; no git push from the local worktree (delivered via GitHub workflow channel).


## round-183 (2026-12-20) — R2/P1/S2 PGN two-phase atomic publish (bundle unchanged)

- **Bundle / pin**: `chess.html` not rebuilt — stays 34,254 LF / 2,105,333 B / SHA-256 `25253c956340f12a9b98a3da4606e83df6ad9534e574b1b681cacf3016bc659b`. v11/v13 `source_archive.py` and v13 `source-gate.py` helper pin unchanged.
- **Java**: `AtomicFileStore` adds `PreparedWrite` (`commit()`/`abort()`), `prepareUtf8(File, String)` and `prepareUtf8(File, String, long maxBytes)` with single-pass chunked UTF-8 encoding (`CHUNK_CHARS`, surrogate pairs never split, cumulative byte cap), temp-file write + `fsync`, then `Os.rename` + best-effort directory fsync on commit; `writeUtf8` delegates to `prepareUtf8(...).commit()` with `finally` abort. Package-private `sTwoPhasePublishEnabled` switch + getter/setter retains the lock-held legacy path. `PgnCacheManager.save()`/`setTags()` now prepare outside `CACHE_LOCK` and only clean orphan tags + commit inside the lock; `saveLegacy()` keeps the old `utf8ByteLength(pgn)` precheck + lock-held `writeUtf8`; `setTags()` uses shared `utf8ByteLength(serialized)` for the 1 MiB cap; empty tags still clear under lock. Existing 4 `AtomicFileStore.writeUtf8` call sites and `save()` D2 constraints preserved.
- **Contracts / performance baseline**: new `verifier/v13/round183-pgn-two-phase-test.py` (static checks + host-Java harness; 19 outer PASS assertions including 36 Java harness PASS lines) covers `PreparedWrite` lifecycle, old content visible while lock is held with complete temp payload, `setTags` prepare outside lock, empty tags, undeletable orphan tags rejecting commit and clearing temp, removable orphan cleanup, 32 MiB multi-byte cap preserving old PGN/tags without deleting orphans, two concurrent saves producing a complete version and preserving tags, and legacy switch proving no temp file is created before the lock blocks. Registered in `round114-run-all.py` `CHECKS` (17 scripts) and `LIVE-MANIFEST.md` (live). New `verifier/v13/round183-performance-baseline.md` (manual) is `EVIDENCE_REQUIRED`, freezing pre/post static facts, protected oracles, maintainer-device 1 MB / 8 MB / 24 MB A/B plan, metrics (`save()` bridge time, concurrent `listCaches()` p95 wait, peak allocation) and pre-registered threshold `listCaches() 等待不随 save() 耗时线性增长`; no "提升 X ms/%" claim without device samples. `round116-java-stream-test.py` compiles the full production `AtomicFileStore.java` and pins `CHUNK_CHARS`/`isHighSurrogate` inside `writeTempPayload`; `round179-fix-contract-test.js` B-09 checks `long serializedBytes = utf8ByteLength(serialized);` and absence of `serialized.getBytes(`.
- **Docs**: `README.md`, `.github/README.md`, `BUILDING.md`, `PATCH-NOTES.md`, `verifier/README.md`, `LICENSES/README.md` and Java/main/verifier `README.license` ledgers; `docs/wiki/Architecture.md` and `Code-Map.md` update Java line fact to 22,140 (20 files); `docs/wiki/Security-Posture.md` records two-phase publish and fallback; `docs/wiki/Verification.md` updates round114 script/assertion counts.
- **Not done / unverified**: performance A/B measurement requires a maintainer device — baseline stays `EVIDENCE_REQUIRED`, no speedup claim is made. No Android compiler/device in this environment (JDK 17 host-Java harness only); no version/workflow/APK change.


## round-184 (2026-12-20) — 稳定性/并发/日志脱敏批（bundle 未重建）

- **Bundle / pin**: `chess.html` 未重建 — stays 34,254 LF / 2,105,333 B / SHA-256 `25253c956340f12a9b98a3da4606e83df6ad9534e574b1b681cacf3016bc659b`；v11/v13 `source_archive.py` 与 v13 `source-gate.py` helper pin 不变。本文件顶部摘要由 round-179 旧值同步为 round-182 当前值，并改为与 8 处许可/目录台账头一致的表述（正文历史记录保持 append-only，未改写）。
- **Java (184-A–184-F)**: `EngineConfigHelper` `setAutoConfig` 持久化拒绝即返回、`setGameDifficulty` 三分支持久化失败早退；新增难度去重状态（`difficultyMatchesLocked`/`recordDifficultyLocked`/`invalidateDifficultyLocked`，在 `clearLastApplied`/`applySettings`/`setEngineSkillLevel`/`setEngineLimitElo`/`setElo` 失效，`setGameDifficulty` 内 `synchronized (_engineOptionSendLock)` 仍恰好 3 处且不引入 `_autoConfigLock`）；`EngineSettingsHelper.validateSettings` 剥离单个 UTF-8 BOM；`FileIoHelper.getExportPath` 与 `redactUrlForLog`（`scheme://host` 或 `(redacted;len=N)`）；`JsBridgeGateway` 两个沙箱解析入口 `getFilesDir()/getCacheDir()` null 防护（保留 `new File(filesDir, "export")` 字面形式）；`SafPickerHelper` 两处读取线程 `start()` 捕获 `RuntimeException | OutOfMemoryError` 并回调/清理，SAF 导出日志脱敏；`StockfishNative.loadEvalCacheSync` null guard、4 处 URL 日志脱敏、移除 6 个零引用桥接方法（`requestMultiPV`/`getMultiPVResult`/`isAutoConfig`/`deletePGNCache`/`getPGNCacheTags`/`setHapticEnabled`）及 `_lastMultiPVJson`；`MainActivity` 将 `flushAllState` 拆分为后台去重入口与 `flushAllStateForced`（`onTrimMemory`/`onSaveInstanceState`/`onDestroy` 强制不消费 token，token 仅由 `onResume` 清零）；`EngineService` `publishServiceRunning` 改锁 `serviceOwnerLock` 并重置 `lastDeliveredSeq`，`onCreate` owner re-check+publish+acquire 同一临界段，通知序号 `notificationSequence`/`lastDeliveredSeq` 拒绝过期投递且仅最新序号写 `lastStatusInfo`；`StatsActivity` 镜像 WebView `FORCE_DARK_OFF` 反射块并统一 URL 日志脱敏；`HapticManager` 缓存 `Vibrator` 可用性。
- **Contracts / battery**: 新 `verifier/v13/round184-fix-contract-test.js`（42 条断言，A–F 组）接入 `round114-run-all.py` `CHECKS`（18 scripts / 1113 assertions）并登记 `LIVE-MANIFEST.md`（live）；`round115-engine-teardown-test.py` 扩展 autoConfig 持久化拒绝、难度去重失效、start() 异常边界与 BOM 反射（round115-run-all 5 scripts / 194 PASS）；`round166-saf-read-generation-test.py` 增加 OOM start 场景（SafReadGenerationHarness 11，round112-run-all 8 checks / 222 子检查）；`round112-o03-batch-test.py`/`round112-o03-ab-diff-test.py` 增加 `AUTOCONFIG_REFUSED` 断言。`round113-workflow-contract-test.js` batteryCount 保持 35；`source_checks 28/28`、`atomic 20/20`、`round116 3/37`、双 source-gate（40/40 与 27/27）、双 integration（20/20 与 19/19）、wiki-facts/wiki-links/wiki-ledger 全绿。
- **Docs**: `docs/wiki/Architecture.md`（Java 22,412 行、桥接 103/97/88）、`Code-Map.md`、`Engine-Integration.md`、`Known-Issues.md`、`Security-Posture.md`（日志脱敏/锁域/失败边界/BOM）、`Verification.md` 计数同步；`README.md`、`PATCH-NOTES.md`、`BUILDING.md`、`.github/README.md` 记录 round-184；8 处许可/目录台账头与 Manual 中英文摘要核对仍为当前值（不重写历史）。
- **Not done / unverified**: 未运行 Android Gradle/真机/模拟器，无 APK/版本号/workflow/build.gradle 改动；CodeQL 新告警仅作只读分诊记录，不宣称已修复；未执行 git push（补丁与 `upload.zip` 交由维护者按两通道投递）。

## round-185 (2026-12-20) — 棋规/持久化/CodeQL 收口与文档/APK 交付（bundle 重建）

- **Bundle / pin**：`build-chess.py` deterministic (two runs byte-identical): 34,254 LF / 2,104,905 B / SHA-256 `1663b4e6dd69988e1ccfb6af933ae969f267ac23c7c8be8c370c8ae9212adf25`. v11/v13 `source_archive.py` `BUNDLE_SHA256` synchronized and v13 `source-gate.py` helper pin updated to `485e303adde5bbd5bf24080bb7e805e3e0d8cd887b9984d84190a1238b915262`; header pointers across `LICENSES/README.md` and directory `README.license` files updated.
- **Code changes**：`game-logic.js` Chess960 casting legality now calls `isChess960CastlingLegal` directly；`AtomicFileStore` reuses one `CharsetEncoder`/read-only `CharBuffer`/fixed `ByteBuffer` and canonicalizes targets; `PgnCacheManager.cacheFile` and `FileIoHelper.canonicalTarget` enforce canonical path containment; `MainActivity` sends Statistics PGN via Base64 + TextDecoder; `stats.html` adds bilingual contrast Toast with a single `_statsToast`.
- **Contracts / battery**：new `verifier/v13/round185-fix-contract-test.js` (38 assertions, groups A–D) registered in `round114-run-all.py` (19 scripts / 1151 assertions) and `LIVE-MANIFEST.md` (live); seven verifier files migrated to linear inline-script extraction (round96/113/114×3/176/180); round114 battery passes; `round115-run-all.py`, `round112-run-all.py`, `round116-run-all.py`, source gates, integration, source-checks, atomic-file-store, syntax and wiki gates verified (see delivery log).
- **Docs**：both HTML manuals re-render title bar/main toolbar/Statistics figures from current DOM, add contrast/accessibility section and round-180–185 changelog with corrected newest-to-oldest order (Phase 72 moved); README tree lists v13 scripts and 19 wiki pages; BUILDING/PRIVACY/PATCH-NOTES/wiki facts synchronized.
- **Release APK**：`Regalia-v1.2.4-round185-release.apk` (82,065,335 B, SHA-256 `2253ba5acd6f6bc7a238a32e68c9f049ed3c66c330cc966ea32ab3035f3cfcf2`), offline Gradle release build with uploaded keystore (`regalia`, RSA 4096); `apksigner` v1/v2/v3 all true, cert SHA-256 `45bc6d36…d8bc`, zipalign 4/16KB OK; arm64-v8a with Stockfish 19 `sf_19` `ffd8fc20…`; version 1.2.4 / 10204; workflows unchanged.
- **Local battery (2026-12-20)**：round114 19/1151, round115 5/194, round112 OK, round116 3/37, v13/v11 gates 40/40 & 27/27, integrations 20/20 & 19/19, source-checks 28/28, atomic 20/20, syntax OK, wiki gates OK; remaining workflow guards EXIT 0.

## round-186 (2026-12-20) — automated test gap analysis: test-only behavior closure for round-185 branches (bundle unchanged)

- **Scope**: reviewed the recent merged code (round-183/184/185) against the existing battery and found four round-185 behavior boundaries that were only asserted by static source-string checks or happy-path harnesses. Only tests were added; production code, bundle, APK, version, workflows and gate line counts are unchanged.
- **Behavior negative/positive coverage added (each red-checked in a scratch/guard-removal run, then restored green)**:
  - `round112-pgn-rename-test.py` (56 → **68** checks, host-Java): real symlink fixtures inside `pgn_cache` prove `get`/`save`/`delete`/`renameWithStatus` refuse a symlinked `.pgn` and `getTags`/`setTags` refuse a symlinked `.tags.json` with the outside file byte-intact; the private `cacheFile` boundary is invoked directly with null/empty/`.`/`..`/slash/backslash/NUL names and must reject all, while a plain name resolves under the canonical cache dir. Removing the canonical-parent check makes the suite fail.
  - `round115-fileio-null-test.py` (candidate harness +2 assertions; round115 5 / **196**): `writeTextFile` with a relative target must return false, never create the file in the process CWD (JVM cwd pointed at the isolated run dir), and still leave the payload in the fallback export path; a path with a non-existent segment + `..` must canonicalize to the resolved file without creating the stray segment. Dropping the `isAbsolute` guard or canonicalization flips each assertion red.
  - `atomic-file-store-test.py` (**22/22**, +2): `writeUtf8` through a target with a missing `..` segment writes the resolved file without creating the missing directory; writing through a symlink target keeps the symlink and replaces the canonical target bytes. Removing target canonicalization makes both fail.
  - `round182-a11y-contrast-test.js` (44 → **47** checks; round114 19 scripts / **1154** assertions): drives the real `toggleA11yContrast` + `_showStatsToast` on a stub DOM: toggle-off shows one `#_statsToast[role=status]` with the zh OFF text, a second toggle replaces (never stacks) the banner with the ON text, and switching `_lang='en'` shows `High contrast off`. Removing the toast call or the old-banner removal makes B16–B18 fail.
- **Counts / sync**: `round114-run-all.py` 19 scripts / 1154 (Chromium opt-in total 1312, not run locally); `round112-pgn-rename-test.py` 68/68; `atomic-file-store-test.py` 22/22; `round115-run-all.py` 5/196 (`round115-fileio-null-test.py` candidate harness 16 PASS); `docs/wiki/Verification.md`, `README.md`, `.github/README.md`, `BUILDING.md`, `LIVE-MANIFEST.md` synced. Bundle pin unchanged (34,254 LF / 2,104,905 B / `1663b4e6…`), so the 9 ledger heads and wiki gate-line facts need no change.
- **Local evidence levels**: host-Java (JDK 17) for pgn-rename/atomic/fileio-candidate, Node sandbox for round182/round185 and round114-run-all; all green. `round112-run-all.py` and `round115-run-all.py` exit non-zero only because the fixed pre-round-112/115 baseline `5d2fdce4…` is unavailable in this shallow snapshot (SKIPPED, exit 78) — the new pgn-rename and fileio assertions were verified standalone plus the full round114 run; baseline-dependent sub-gates and Chromium/a11y suites are marked 未本地验证.

## round-187 (2026-12-21) — Chess960 X-FEN castling rights: outermost rook, not literal h/a（基于远端 f128785 适配）

- **基线适配**：原补丁基于 `aef310b`，直接覆盖会回退 round-186/186b。本轮在 `upload@f128785` 上只合并 X-FEN 解析修复，保留 `◒` 高对比度按钮、`WebViewHardening.java`、PGN 线性缓存与全部既有台账；`round114-run-all.py` 保留 round-186/186b 两条脚本并追加 round-187。
- **Bug / evidence**：both `chess960.js:parseShredderCastling()` and the standalone parser in `stats.html` mapped X-FEN `K/Q/k/q` to a fixed h/a-file rook. X-FEN actually means the outermost rook on the h-side/a-side of the king. On clean `f128785`, `round187-xfen-castling-test.js` reproduced 9 PASS / 7 FAIL (852/960 starting positions lost castling rights; real `O-O-O` PGNs skipped) before the fix.
- **Fix**：both parsers now select the rightmost/leftmost rook of the colour on its home rank and then apply the same king-side check; explicit Shredder file letters still select that exact rook (including an inner rook), and a missing or wrong-side rook never invents a right. `chess.html` rebuilt twice deterministically: **34,311 LF / 2,108,123 B / `f16474d7a6ad95036f6cd31d9cdd10f4ba3642ed0f8b0df0d4c944beb4582f1c`**.
- **Tests**：new `verifier/v13/round187-xfen-castling-test.js` (16 assertions: all 960 starts under KQkq and Shredder, mixed `KQhf`, outermost vs explicit inner rook, wrong-side/missing rook negatives, four real Chess960 `O-O`/`O-O-O` PGN imports, and main-page vs stats-page parity) registered in `round114-run-all.py` (now **22 scripts / 1236 assertions**) and `LIVE-MANIFEST.md` (live). `round186-pgn-linear-test.js` 26/26 and `round186-fix-contract-test.js` 34/34 remain green after adaptation.
- **Sync**：v11/v13 source_archive pins, v13 source-gate helper pin, nine current ledger headers, both manuals' current digests, wiki bundle facts, README/.github README, BUILDING, PRIVACY, PATCH-NOTES, worklog and license ledgers updated. Version stays 1.2.4 / 10204; no APK, workflow or build.gradle change.

## round-186 (2026-12-21) — F-01/F-02、M-1、UI-1/UI-2、P3-1..4 实施（bundle 重建）

- **Bundle / pin**：`python3 build-chess.py` 两次重建逐字节一致，得到 **34,286 LF / 2,106,596 B / SHA-256 `24e290f7a2afeca739a77dc1c7c3e76a879a7dedb9f96d0c8b7a846f90e4fed7`**；v11/v13 `source_archive.py` 的 `BUNDLE_SHA256` 同步更新，v13 `source-gate.py` 的 `source_archive.py` helper pin 更新为新摘要并在 `allowed_java`/`allowed_exact` 登记新增 `WebViewHardening.java`。8 处许可/目录台账头、LICENSES/README.md、verifier/README.md、PATCH-NOTES.md、BUILDING.md、PRIVACY.md、wiki facts/ledger 与中英文手册同步；所有历史轮次 pin 保留。
- **Contracts / battery**：新增 `verifier/v13/round186-fix-contract-test.js`（**34/34 PASS**，A–G 组：UI-1 顶栏同排几何源码/运行时、UI-2 文案、F-01/F-02 pending/effective/dispatch 运行时、P3-1..4 与真实 javac17/JVM 探针）及 `verifier/v13/round186-pgn-linear-test.js`（**19/19 PASS**：4MB `_pgnGameResult` ~410ms、96KB `_slicePGNAtMove` ~7ms、12→96KB 线性、20 固定 + 800 fuzz 旧/新差分与引号变体）；两者登记 `LIVE-MANIFEST.md`（live）并接入 `round114-run-all.py`（21 scripts）。`round182-a11y-contrast-test.js` 53/53（round-186 增补 `◒`/顶栏顺序/双语/统计页几何断言）；`round184-fix-contract-test.js` 42/42；`round185-fix-contract-test.js` 38/38；`round115-run-all.py` **5 scripts / 199 PASS**；`round112-run-all.py` OK（8 checks）；`round116-run-all.py` **3 scripts / 37 PASS**；`round113-eval-contract-test.js` OK；`round114-run-all.py` **21 scripts / 1213 PASS assertions**；v13/v11 `source-gate.py` **40/40、27/27**；v13/v11 `integration-tests.py` **20/20、19/19**；`source-checks.py` OK、`syntax-checks.py` OK、`wiki-facts.py`/`wiki-ledger.py` OK、`git diff --check` 干净。
- **Java/JS changes**：`EngineConfigHelper`（F-01 强制全力后锁内失效难度镜像；F-02 三处去重早退补齐 `onGameDifficultyChanged` 回执，失败分支不发）；`tablebase.js`/`stats.html`（M-1 单调线性 PGN 扫描，旧/新差分 0 差异）；`ui*.js`/`index.html.tpl`/`stats.html`（UI-1 `◒` 与 `hdr-top-actions` 同排布局；Chromium 360×800、800×360、465×1035 中英文几何检查无溢出/44px 目标通过）；`game-logic.js`（UI-2 易位/过路兵提示文案）；新增 `WebViewHardening.java` 与 Java 侧路径脱敏、canonicalCacheDir、MediaStore 规范路径（P3-1..4）。
- **Manual / docs**：中英文手册重新生成标题栏、主工具栏、摆棋面板与统计页示意图（◒ 开关、🔁/⚡ 提示），更新可访问性说明与最新在上（新→旧）的 round-186 更新日志；README/.github README 目录树列出 `WebViewHardening.java` 与两个新 verifier，Java 21 文件 / 22,558 行。
- **Not done / unverified**：未执行 Android Gradle 编译、模拟器或真机，也未生成 release APK；Android 编译由 CI 兜底。Chromium 几何检查在本机（Playwright + Chromium 1169）通过，未运行 round180-a11y-chromium 的 axe 全矩阵（需要 `REGALIA_AXE_MIN_JS`）。未执行 git push（交付为 round-186 直推 ZIP + `upload.zip`）。

## round-186b (2026-12-21) — M-1 stats 引号畸形标签补漏（bundle 不变）

- **根因 / 修复**：round-186 的 `stats.html:_slicePGNAtMove` 只对 `!sawQuote` 的 EOF 失败标签设置 `noTagClose`，带引号且未闭合的畸形标签会在后续每个 `[` 重扫到 EOF（`'e4 ' + '[A " '.repeat(k)` 96KB 实测约 2.39s，旧/新差分不覆盖性能）。round-186b 在首个带引号 EOF 失败时惰性构建 `Uint8Array` 引号前缀奇偶 + `Int32Array` `]` 位置索引，后续标签按起点前缀奇偶以均摊 O(1) 取首个未引用 `]`，保留旧扫描器逐起点引号语义；未引号失败仍走 `noTagClose`。96KB 复测约 12ms，4MB 约 0.5s。
- **契约 / 电池**：`round186-pgn-linear-test.js` 19→**26** 断言：新增 `round-186b` 源码标记（P19）、引号状态语料（P20）、1200 例 malformed fuzz 差分（P21），以及 `"[A \" "` / `"[A \"\\ "` 的 12→96KB 线性与 96KB 阈值及旧/新差分（P22–P25）；既有 P08 `_parsePGNText` 缩放门禁改为 5 样本最小值以过滤宿主机抖动（3.5x 阈值不变）；`round114-run-all.py` 仍 21 scripts / **1220** PASS assertions。
- **Bundle / pin**：未改 `chess.src/`，`chess.html` 未重建，保持 **34,286 LF / 2,106,596 B / SHA-256 `24e290f7a2afeca739a77dc1c7c3e76a879a7dedb9f96d0c8b7a846f90e4fed7`**；v11/v13 `source_archive.py`、`source-gate.py`、许可台账头与 Manual/LICENSES 均不变。
- **Docs**：本文件、`verifier/LIVE-MANIFEST.md`、`verifier/README.license`、README/.github README 目录树、BUILDING、PATCH-NOTES、worklog、docs/wiki/Verification.md 与 docs/src 许可台账同步。
- **未做 / unverified**：未改 Java/UI/Android，未运行 Android Gradle/真机；v11/v13 `source-gate.py` 与 integration 仍缺固定基线 `f783179` 外部目录，本轮未独立复跑；未执行 git push（交付为直推 ZIP + `upload.zip`）。

## round-188 (2026-12-21) — 共享 Position Notation、可信构建与 unsigned release 验证（bundle 重建）

- **Bundle / pin**：`python3 build-chess.py` 两次重建逐字节一致，得到 **34,481 LF / 2,112,746 B / SHA-256 `d303df24d9498bd3c302ff4ded63094643fc51675514d1db77503653e4f93597`**；`stats.html` 由 `stats.html.tpl` 加共享模块构建为 7,663 LF / 416,762 B。v11/v13 `source_archive.py` 的 `BUNDLE_SHA256` 与 v13 `source-gate.py` 的 helper pin 同步；两版 source-gate 的 `allowed_exact` 登记 `position-notation.js`、`evaluation-report.js`、`stats.html.tpl`；所有历史 pin 保留。
- **修复 / 行为**：F-01 Tablebase 顶层 WDL 与子 move 视角分离（胜势选 child loss、和棋仅 child draw、劣势 child win/cursed win 延长，DTZ 次级）；F-02/F-14 新建共享 `position-notation.js`，`chess960.js` 与两页 `fenToState()` 共用，严格校验双王/底线兵/时钟/EP 并接受合法两字段 FEN；F-13 无 Variant 时从 FEN 推导 Chess960 并导出 Variant+Shredder FEN；F-04 stats 变例/主线未知数字串回退线性化；F-17 publish-wiki 拆分 verify/publish，checkout `persist-credentials: false`，token 经 `GIT_ASKPASS` 不落 `.git/config`；F-05 电池从固定 `TRUSTED_SHA` 取 `build-chess.py`，harness 关闭动态代码生成。
- **测试**：新增 `round188-tablebase-wdl-test.js`（12，真实 Lichess fixture）、`round188-position-notation-test.js`（16，含统计页一致性）、`round188-evaluation-pov-test.js`（11，主/复盘/统计摘要）、`round188-stats-variation-linear-test.js`（4，含 5–20KB 缩放）、`round188-fix-contract-test.js`（20，Manifest/F-13/wiki/受信构建/双生成物）；接入 `round114-run-all.py`（**27 scripts / 1299 assertions**）与 `LIVE-MANIFEST.md`（live）。`round187` 16/16、`round186` 26/26、`round185` 38/38（文档同步后）、`round184` 42/42、`round182` 53/53、`round181` 64/64 等保持通过。
- **Java / Android / 文档**：无 Java 业务源改动；`AndroidManifest.xml` 的 `StatsActivity` 改为 `Theme.NoTitleBar`；中英文说明书更新统计页示意图、新增玩家评估图、更新日志与行为说明；README/.github README、BUILDING、PRIVACY、PATCH-NOTES、worklog、wiki facts/ledger、LICENSES/目录台账同步。版本号保持 1.2.4 / 10204。
- **发布**：本地生成 unsigned release 验证包（82,190,132 B / SHA-256 `99cafe4c57d2a9703793838cf047e7a898498de005a6c03f41822b642d6142f5`；资产与非调试构建已验证；zipalign OK；apksigner 报告未签名）；宿主安全策略阻止读取用户上传的 `.keystore`，未产出 v1/v2/v3 签名 APK。未修改签名 key、未 push。真机/模拟器与远端 CI 结果另列。

## round-189 (2026-12-21) — post-submission correctness audit (bundle rebuilt)

- **发现 / 修复**：① 主页面 `_needsShredderFEN` 缺少 stats T-16 的指定车文件检查，Shredder FEN 中内车（f1/b1 等）权利被 `generateFEN` 改写成角车 `K`/`Q`；补齐四项 `*RookFile` 检查。② stats `executeMove` 移车分支先按 a/h 角无条件清除升变权，导致指定内车对应的 `K`/`Q` 权利被另一个角车走动误删；改为指定车优先、角车回退，并在清除时同步清空 `*RookFile`（与主页面及吃车分支一致）。③ stats `_statsFindFenHeader`/`extractMoveTimes` 的 `[TimeControl]` 与 `renderPGNText` 的 `[FEN]` 均为全文本原文扫描，注释或其它标签值内的伪标签可劫持先手方、时钟推导与 FEN chip；改为只扫描开头标签区（跳过 `{}`/`;` 注释，遇着法即停）。④ `StatsActivity.statsCancelPendingImports()` 只递增代次未中断 `_pgnReadThread`，被取代的 10 MB PGN 读取仍跑完整流水线；与选择器路径一致，在递增代次后中断存活的后台读线程。
- **测试**：`round187-xfen-castling-test.js` 16→**31**（C01–C09：主页面指定内车 Shredder 检测/generateFEN、stats 指定车优先的移车/吃车/易位行为与标准棋负例；C10–C15：白方后翼、黑方王翼/后翼指定内车对称用例）；`round188-fix-contract-test.js` 20→**22**（F01–F02 取消路径中断契约）；`round114-stats-tactics-contract-test.js` 76→**87**（R189 注释/标签值伪 FEN、伪 TimeControl、真实头正例、FEN chip 行为与畸形带引号标签 `[FEN "abc" trailing]` / 完整 FEN 尾随垃圾负例）；`round114-run-all.py` **27 scripts / 1327 assertions** 全部通过。
- **Bundle / pin**：`python3 build-chess.py` 两次逐字节一致，**34,491 LF / 2,113,606 B / SHA-256 `be46b7918cbb716f6723567ef504d126dc971c643079c62042fd195ae6d1822d`**；`stats.html` 生成物 7,825 LF / 415,052 B；v11/v13 `source_archive.py`、v13 `source-gate.py` helper pin、8 处许可台账头与 README/Manual/BUILDING/PRIVACY/PATCH-NOTES/wiki facts 同步。
- **证据 / 未本地验证**：JS 缺陷均经 bundle-harness Node fixture 行为复现（红灯→绿灯）；Java 取消路径为静态源码契约；未运行 Android 模拟器/真机、SonarCloud 重扫或远端 Actions。

## round-190 (2026-12-21) — SonarCloud PR #87 quality-gate fix

- **Quality gate**: the only failing condition was `new_maintainability_rating` (2 > 1); the five open issues were two `javascript:S3776` cognitive-complexity findings in generated `stats.html` (`_statsFindHeaderValue` 98, `_flattenNestedRavToParallel` 89) and three `javascript:S2681` unbraced-statement findings in `_statsFindHeaderValue`.
- **Fix**: split both functions into `_statsHdr*` / `_statsRav*` helpers (each well under the 15-point limit, behavior and linear-scan caches preserved), braced the conditional statements, and moved the header scanner inside the `_pgnTokenizeBody`→`_flatPgnCacheKey` slice so `rav-flatten-diff.js` (13/13) resolves `_statsFindHeaderValue` again. `stats.html` rebuilt to 7,825 LF / 415,052 B; `chess.html` unchanged.
- **Verification**: `round114-run-all.py` 27 scripts / 1327 assertions; `rav-flatten-diff.js` 13/13; old/new differential on header-scanner and RAV-flattener corpora 0 diffs; `source-checks` 28/28; `syntax-checks`, `wiki-facts`, `wiki-links`, `wiki-ledger` OK. SonarCloud rescan and remote CI were not run locally.

## round-191 (2026-12-22) — automated test-gap closure (test-only, bundle unchanged)

- **Gaps closed**: ① `stats.html` header scanner: `%` escape-line skipping before the header section, escape-line `[TimeControl]` non-hijack, indented `%` ending tags, and malformed-tag terminator recovery (R191, 3). ② `position-notation.js` strict validator: wrong field/rank counts, consecutive digits, empty rank, unknown piece, missing/duplicate kings, non-positive fullmove/negative clocks, illegal castling chars, en-passant wrong rank/pawn/occupied target/origin and no-capturer normalization, non-mover-in-check rejection, 200/201-character boundary, tab separators, plus stats wrapper parity (P13–P18, 6). ③ `evaluation-report.js`: all 9 bucket thresholds (positive and negative), emoji and description keys, non-finite/non-numeric null handling, and generated `stats.html` copy parity across the boundary corpus (E12–E16, 5). ④ `StatsActivity.statsCancelPendingImports()` moved from source-regex-only F01/F02 to host-Java behavior: in-flight worker interrupt, success/failure stale-receipt drop, null/dead worker resilience, and generation recheck at UI-thread execution time (round112-caps-test, 4).
- **Tests**: `round114-stats-tactics-contract-test.js` 87→**90**; `round188-position-notation-test.js` 16→**22**; `round188-evaluation-pov-test.js` 11→**16**; `round112-caps-test.py` 9→**13**; `round114-run-all.py` **27 scripts / 1341 assertions** all green. All new assertions were red-checked by temporarily removing the `%` branch, loosening the field-count bound, changing `> 600` to `>= 600`, removing `pendingRead.interrupt()`, and disabling the generation guard; each mutation failed its new check, then passed after restore.
- **Evidence levels**: Node bundle/sandbox fixture (stats header scanner, strict FEN, evaluation report); host-Java JDK 17 (StatsActivity cancel paths). No production source, `chess.html`, `stats.html`, or bundle pin changed; no APK build, emulator/device run, Chromium rerun, or remote CI was performed locally.
- **Checks**: `syntax-checks` (`js_modules=12 inline_scripts=1 python_files=42`), `source-checks` 28/28, `wiki-facts`/`wiki-links`/`wiki-ledger` OK, `round114-run-all.py` 27 scripts / 1341 PASS.

## round-192 (2026-12-22) — V-01 PGN nested-RAV expansion budgets (bundle rebuilt)

- **Threat / fix**: a malicious PGN with a deep or heavily branched recursive annotation variation (RAV) tree could make `_parsePGNText` spend quadratic time and memory flattening sub-variations, then overflow the JS stack; `importPGN` replays every variation token before the game starts. Main-page RAV flattening is now an explicit-stack iterative traversal with hard budgets inside `_parsePGNText`: depth 1000, 20,000 copied tokens and 200,000 characters. Each frame charges its full copy and prefix-slice budgets before allocating; O(1) token-length prefix sums avoid nested repeated slicing. Exceeding any budget records one `RAV` warning, clears `variations` all-or-nothing, keeps the complete main line and returns `overBudget:true` on the text-stage result. Because `_pgnWorkerSource()` serializes `_parsePGNText`, the Worker and synchronous paths share the same constants and semantics; `_parsePGN` and `_replayPGNText` keep their public result shapes.
- **Notice / UX**: the main thread mirrors the text-stage bit through `_pgnNotifyRavOverBudget` and shows a five-second bilingual Toast (`pgn_imported_variations_omitted`) after a successful over-budget import. The multi-game notice keeps priority and clears the pending flag; failed/rolled-back imports do not leak the notice into a later import. This adds no modal and no back-stack layer; existing layered BACK / negative-choice contracts are unchanged.
- **Tests**: new `verifier/v13/round192-rav-budget-test.js` — **74 assertions** across A–G: malicious payloads d=1000/2000/3000/6000, exact depth/copy/char boundaries (d=140 fits 10,010 tokens; d=141 overflows; 150k/250k char tokens), frozen legal-input parity for nested/FEN/Chess960/comments/branches/flat3000, isolated Worker-source execution, zh/en Toast text/duration and multi-game/failure priority, public result-shape invariants, and a ≥512 KiB main line with a large comment plus a shallow variation (no false positives). Wired into `round114-run-all.py` (**28 scripts / 1415 assertions**) and `LIVE-MANIFEST.md` (live).
- **Bundle / pin**: `python3 build-chess.py` twice byte-identical — **34,545 LF / 2,116,312 B / SHA-256 `f022ddb1802b0376039832849e895dd0a1de07f9a821a9278acc53eaaa57b9c4`**. `stats.html` is byte-identical to baseline (7,825 LF / 415,052 B). v11/v13 `source_archive.py` `BUNDLE_SHA256` and the v13 `source-gate.py` helper pin move together; all historical pins stay.
- **Docs / checks**: 8 ledger headers + verifier README/RUN manifest, root and `.github` README (directory tree and delivery header), BUILDING, PRIVACY, PATCH-NOTES/worklog, NOTICE/licence audit notes and wiki facts/ledger/links are synchronised. Both manuals add a real Chromium-DOM screenshot of the new zh/en Toast (32 figures total, all with alt text), the round-192 newest-first changelog entry and the budget explanation. Full green-run evidence is recorded in the delivery report; remote CI and Android device tests are not claimed locally.

> round-193 (v1.2.5 / versionCode 10205): rebuilt chess.html bundle SHA-256 `a127a6942c8ccbef5ef0958f9a1d61d4470676f4cbc60b7f223213c1517c6073` (34672 LF / 2121699 B); stats.html SHA-256 `751ff134dc95d411c74c4e2cac7312aa827efda260c5ad444cfe29b785e51bda` (8099 LF / 432700 B).

> round-194 (v1.2.5 / versionCode 10205): main `_parsePGNText` drops standalone SAN suffix-only tokens (`+`, `#`, `+!?`, `!`/`?` runs) without consuming a ply, matching `_pgnLooksParseable` and the stats parser; `round186-pgn-linear-test.js` 26→29 assertions; round114-run-all.py 29 scripts / 1498 assertions; chess.html rebuilt 34681 LF / 2122309 B / SHA-256 `64dbb48c9bd29bf284a80841654d2c7f0a4d4179a2f3721e070136b50cf6d463`; stats.html unchanged.

> round-194b (v1.2.5 / versionCode 10205): draw-claim modal emoji labels and removal of duplicate below-trend summary strip; `round193-eval-player-report-test.js` C08/C09 updated in place (still 80 assertions); `draw-claim-scope-test.js` run_guard extended to 25 assertions; round114-run-all.py unchanged at 29 scripts / 1498 assertions; chess.html rebuilt 34673 LF / 2121627 B / SHA-256 `4ea557f7797c7c2ac5df3b3dc4a3cc397e015b73d418db48baed9849c7b53d42`; stats.html unchanged.
