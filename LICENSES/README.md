> **当前 bundle 摘要（round-194b，2026-12-23）**：`chess.html` SHA-256 `4ea557f7797c7c2ac5df3b3dc4a3cc397e015b73d418db48baed9849c7b53d42`
> / 2121627 B / 34673 LF。下方变更台账按**时间正序追加**（最旧在上、最新在下），
> 本行是唯一的「当前值」指针 —— 不要把台账里任何旧轮次的 SHA 当成当前 pin。

> round-97: `chess.html` rebuilt; SHA-256 `d41e592b64adc9decc8d08afed7bcc9f48763417f8884f772ce73ee3a8df1fa0` / 1584899 B / 25775 LF (was round-96 `7b73107dc854d242fae60d5c8ba36b072b651ae335a8ac3dcca492acddef2ab2`). The round-89 line below is retained as history. See `PATCH-NOTES.md` top.

> round-89: `chess.html` rebuilt; SHA-256 `5cc250253f7122b999795b8523b3017e6dd946749d728493234ce1f84f2e2d36` (was `4e4ae17b9e1b2ec878725801270f13a7d2474bcbdc0c38dd11df6055147ac62b`). See `verifier/runs/round88-89-delivery-report.md`.

# LICENSES/ — License & Notice File Index

<!-- AI-GEN: AI assisted
     This document was AI-assisted and has been reviewed for AGPL v3 compliance. -->

Regalia is a combined work under **AGPL v3** (original code) + **GPL v3**
(DroidFish-derived code and the Stockfish engine), each "either version 3
of the License, or (at your option) any later version". This index lists
every license/notice file in the repository. The files themselves live at
the locations below (mostly the repository root) so that GitHub and
tooling detect them in their conventional places.

## Root directory

| File | Content | Applies to |
|------|---------|------------|
| `LICENSE` | GNU Affero General Public License v3 (full text) | Original Regalia code (primary project license detected by GitHub) |
| `LICENSE-AGPL v3` | Same AGPL v3 full text (byte-identical to `LICENSE`) | Original Regalia code |
| `LICENSE-GPL v3` | GNU General Public License v3 (full text) | DroidFish-derived files + Stockfish engine (see `NOTICE` §1 for the per-file list) |
| `LICENSE-Apache v2.0` | Apache License v2.0 (full text) **+ LLVM Exception appendix** | `libc++_shared.so` (NDK C++ runtime, Apache-2.0 WITH LLVM Exception) and the Gradle wrapper (Apache-2.0) |
| `NOTICE` | Third-party notices: combined-work licensing, per-file GPL/AGPL classification, and per-component attribution (Stockfish, DroidFish, libc++_shared, Gradle, ECO data, Lichess tablebase API) | Whole project |
| `NOTICE-DroidFish` | Detailed file-by-file DroidFish derivation mapping | GPL v3-classified files |
| `NOTICE-gradle` | Gradle notice (Apache-2.0) | `gradle/wrapper/`, `gradlew`, `gradlew.bat` (build-time only) |
| `AUTHORS-stockfish` | Stockfish project authors list | `libstockfish.so` |

## Bundled archive: `LICENSE&NOTICE.zip`

The repository root also carries `LICENSE&NOTICE.zip` — a single ZIP whose
members live under the `LICENSE&NOTICE/` prefix and whose contents are the
root-directory license set above plus the Gradle wrapper script:

| Member | Content |
|--------|---------|
| `LICENSE` | GNU Affero General Public License v3 (full text) |
| `LICENSE-AGPL v3` | Same AGPL v3 full text (byte-identical to `LICENSE`) |
| `LICENSE-GPL v3` | GNU General Public License v3 (full text) |
| `LICENSE-Apache v2.0` | Apache License v2.0 (full text) **+ LLVM Exception appendix** |
| `NOTICE` | Authoritative owner-maintained archived notices; since the 2026-12-22 manual update byte-identical to the current repository-root `NOTICE` |
| `NOTICE-DroidFish` | Detailed file-by-file DroidFish derivation mapping |
| `NOTICE-gradle` | Gradle notice (Apache-2.0) |
| `AUTHORS-stockfish` | Stockfish project authors list |
| `gradlew` | The Gradle wrapper script (Apache-2.0), identical to the root copy |

It is the self-contained license bundle that travels with the source
distribution, so a recipient can read every applicable license and notice
without needing the repository tree.

**v1.2.4 round-86**: the bundled `NOTICE` was stale relative to the
repository-root `NOTICE` — it predated the `AtomicFileStore.java` attribution
paragraph added in v1.2.3 round-77, so the archive under-declared a source
file the distribution actually ships. The archive was rebuilt from the
root-directory license set: same nine members, same order, same timestamps and
the same deflate stream for every member except `NOTICE`.

**v1.2.4 round-87 (historical)**: the owner then updated the archive by hand
again. Those bytes were **56,536 bytes, SHA-256
`6deebe3a29e5950fd2e5fb054f0d6ba260e589a6cd3453fce22a3bbb32dda1d1`**, and
all nine file members carried the `0x0800` general-purpose flag (measured on
the delivered bytes).

**v1.2.4 post-round-192 manual update (2026-12-22)**: the owner updated the
archive by hand again. The current bytes are **58,601 bytes, SHA-256
`3af9ebd9a1c340b0f077546c9415e31286488a399216cee7dcd37b6d2f4feb01`**, and
all ten ZIP entries (nine files plus the `LICENSE&NOTICE/` directory entry)
carry the `0x0800` general-purpose flag. Only `LICENSE&NOTICE/NOTICE` changed
(10,679 → 16,621 bytes; SHA-256
`9382837210ef22c44abbb3307b2bcfa9b7df94337c1e03a8dbb01bb80973c5cd`), and it
is now byte-identical to the repository-root `NOTICE`; the other eight files
and the directory entry are byte-identical to the prior archive. The archive
remains authoritative — the v13 source gate's `EXPECTED_LICENSE_SHA256` pin
follows these current bytes rather than any historical snapshot, and the
archive is never rolled back or repacked to satisfy a gate.

## Per-directory `README.license` ledgers

Each `README.license` records the license classification of its directory
and a newest-first change ledger (per round/phase):
> **round-103 更正（T-28）**：本文件下方的变更条目实际是**底部追加**（最旧在上、最新在下），并非 newest-first；当前 bundle 摘要以本文件**顶部的指针**为准。


- `src/main/README.license`
- `src/main/assets/README.license`
- `src/main/assets/chess.src/README.license`
- `src/main/cpp/README.license`
- `src/main/java/com/Regalia/README.license`
- `src/main/res/README.license`
- `assets/README.license`
- `lib/arm64-v8a/README.license` (deletion record for the prebuilt `.so`
  files; build-time binaries live in `src/main/jniLibs/arm64-v8a/`, not committed)
- `Manual/README.license`
- `verifier/README.license`
- `.github/README.license`
- `.github/assets/README.license` (round-100: added to this index — it
  exists in the tree since round-97 but was missing from the list below;
  the authoritative ledger is `assets/README.license`, this is the location
  note for the `.github/assets/` copy)
- `config/README.license`
- `docs/README.license`
- `docs/wiki/README.license` (round-112: per-page classification for the 18 wiki source pages)

The archived `NOTICE` remains the owner-updated authority described above.
Later root-`NOTICE` revisions do not authorize rolling back, repacking, or
replacing `LICENSE&NOTICE.zip` without an explicit owner update.

## Notes

- `libstockfish.so` (Stockfish 19, arm64-v8a universal build with runtime
  dotprod detection) is **not committed**;
  it is downloaded at build time into `src/main/jniLibs/arm64-v8a/` with a
  SHA-256 check — see `BUILDING.md`. Its runtime integrity is additionally
  verified by the app (`EXPECTED_ENGINE_SHA256` in `StockfishNative`).
- The ECO opening data embedded in `src/main/assets/chess.src/eco-data.js`
  comes from lichess-org/chess-openings (CC0 1.0).
- The Lichess tablebase API is an online service (the app's only network
  access, certificate-pinned), not a bundled component — see `NOTICE` §7
  and `PRIVACY.md`.
- History: up to round-55, `NOTICE` doubled as the English development
  log; in round-56 it was rewritten as this third-party notices document
  and the original log was archived verbatim in `worklog.md`.

- round-98 (2026-12-03): chess.html rebuilt after chess.src/ fixes (C-01 standard-start piece-TYPE guard; Sonar PR#68 Reliability BLOCKERs #12/#14 re-routed through accessors; S3504 var->let/const; S2703 cleanup). New 25799 LF / 1586612 B / SHA-256 `4a10671bc82784eea17dad3ac0cce3944573b005321ed6dbcb8d3d38918b7c5d`. v11/v13 BUNDLE_SHA256 updated in the SAME atomic batch; previous round-97 pin `d41e592b64adc9decc8d08afed7bcc9f48763417f8884f772ce73ee3a8df1fa0` retained above as history. Also in this batch: Kimi Code Review compliance (D1=kimi-k3.1-pro, D6/D7=a), 50 SonarCloud OPEN/CONFIRMED annotations triaged (23 fixed / 22 rejected with evidence / 5 deferred), and 8 CodeRabbit findings adopted.

- round-99 (2026-12-03): chess.html rebuilt after chess.src/ + stats.html fixes (CodeRabbit C5 rollback snapshot `let _prevImport=null` hoisted OUTSIDE the try; Sonar S2310 explicit while-index RAV skip; S2392/S2814 `_ravIdx`/`_fenIdx` rename; S7718 catch param renamed). New 25803 LF / 1586950 B / SHA-256 `e98729fb55417215b7b964415a3d3317f61ed581b6de8fc8dff9e5f881a014d0`. v11/v13 BUNDLE_SHA256 advanced in the SAME atomic batch; previous round-98 pin `4a10671bc82784eea17dad3ac0cce3944573b005321ed6dbcb8d3d38918b7c5d` / 1586612 B / 25799 LF retained above as history. Also in this batch: CodeRabbit C1 (dead workflow_dispatch removed), C2 (concurrency wording narrowed to same-PR only), C3 (PRIVACY/.kimi-review.yml/setup.md no longer claim exclude is a data boundary), C4 (setup.md default model synced to kimi-k3.1-pro), C6 (retryStartIfPending check/clear/submit under serviceOwnerLock), C7 (v11+v13 braceless GString interpolation fail-closed); Sonar S1192 constant tags, S1172 dead gen param, S2696 static writes funnelled, S1659/S108/S8491/S5843/S3504 cleanups. Delivered as ONE direct-push patch (.github/ + verifier/v11|v13/) plus ONE upload.zip; the two channels must NEVER be mixed.

- round-100 (2026-12-03): chess.html rebuilt after chess.src/ + build-chess.py fixes. T-04: the engine-bridge "Reconnect" dialog's Retry button was a no-op — `_attemptEngineInit()` returns early while `_engineInitAttempted` is true, and the dialog is shown when the engine RE-CREATION threw (i.e. `initEngine()` had already succeeded at startup); a new `_retryEngineInit()` entry point re-arms the flag explicitly and the startup de-duplication is preserved. T-05: the PGN-import rollback toast is now conditional — "已恢复原对局 / previous game restored" only on a successful rollback, a failed rollback gets its own bilingual "未能恢复原对局 / could NOT be restored" message. T-24: the unreachable `else if(...AndroidBridge.initEngine())` branch in the retry handler was deleted. T-26: the ECO book now verifies at EVERY ply that the live position is really reachable from the canonical standard start by following `moveHistory` (the standard-start guard was previously applied only to the empty-history case), and the AI's ECO-book gate is now the single source of truth `isEcoBookAllowed()` (= the player's opt-in AND the per-game ECO gate) instead of reading `useBookMoves` alone — the round-97 illegal-book-move fall-through and the round-98 per-cell type+color check are preserved. T-27: the PGN rollback now also restores `gameVariant`, `gameSPID` and the engine-side `UCI_Chess960` flag (the engine option is re-issued through `setChess960Mode()`), so a failed import can no longer leave a rolled-back game tagged `[Variant "Chess960"]`. T-28: the multi-game PGN split no longer mistakes a blank line INSIDE the tag section — or the blank line left behind by a `%` escape line — for a game boundary; the split now runs BEFORE the `%`-escape stripping and tracks the tag section, so a PGN whose escape line sat between two tags imports as one game instead of only `[Event "T"]`, while the classic multi-game PGN still splits exactly as before. T-29: a BOUNDED watchdog for the engine "go" ack — Java's `compensateRacedStop()` can abandon a queued go without posting `onEngineGoStarted`, which used to hang the AI for the full 360s safety timer and blinded the engine heartbeat; the watchdog (30s, at most 2 auto-retries, counter reset only by the ack) now treats the missing ack as a cancelled request. T-30: the cross-mode `onEngineEval` discard now settles `_evalLoading` and disarms the eval watchdog, like the function's other discard branches (the eval bar used to stay latched on "analyzing" and the heartbeat stayed blocked). T-32: the PGN rollback snapshot and restore are now generated from ONE field manifest (69 fields) instead of two hand-kept lists that had drifted apart; the restore order stays CLEAR-FIRST / RESTORE-SECOND. T-35: the setup-exit path only pre-sets `_evalLoading` when the engine is ready (the flag used to latch forever and blind the heartbeat watchdog). T-36: the 30s hint watchdog is now cleared by `_cleanupEventListeners` through its owner (`ui-interactions.js::_clearHintSafetyTimer`) — no second timer is declared in ui.js. T-37: `_resetGameUIState()` now force-removes all FOUR body-appended overlays (the shared r94 dialog and the PGN partial-eval dialog were missing). T-38: the draw-claim prompt is now really the topmost layer on BOTH paths — it is drawn last in `_renderDialogs()` and closed first by `handleBackPress()`. T-39: the `undoMove` inline fallback now matches the authoritative `_invalidateCachesForUndoneMoves()` (the `'_initial'` sentinel is kept and the `reviewCritical` recompute was added). T-40: `reviewBaseState` now has a single source of truth (`_deriveReviewBaseState()`), and the misleading ui-gameflow.js comment was corrected (the game-start value started AFTER the ECO moves, the review builder starts BEFORE `moveRecords[0]`). T-41: the review renderer no longer writes the global `reviewStep` — the clamp lives in the state transitions (`reviewGoTo` / `enterReview` / `_resetGameUIState`). T-42: four copy-paste `typeof` guards on same-file bindings (`boardFlipped` in game-logic.js, `_importedStartMoveNum` in ai-bridge.js) replaced by direct comparisons; no cross-module guard was touched. T-44: `build-chess.py` now asserts that the module list covers exactly the `chess.src/*.js` files on disk and exits 6 otherwise — a new module that was never wired in used to leave `chess.html` byte-identical (and every gate green) while its code never reached the APK; the assertion changes no output byte. New 26350 LF / 1621526 B / SHA-256 `0abfdd24dd13bc9db815b8d3696e440df9b68b8300fc051d4f97498a4397446b`. v11/v13 BUNDLE_SHA256 advanced in the SAME atomic batch; previous round-99 pin `e98729fb55417215b7b964415a3d3317f61ed581b6de8fc8dff9e5f881a014d0` / 1586950 B / 25803 LF retained above as history. License classification UNCHANGED. No engine binary, signing material, gradlew mode, abortOnError, version.properties or APK re-signing change.

- round-101 (2026-12-04): chess.html rebuilt after the 「已分析数」consistency fix (方案 A). The notification-bar numerator used `_reviewAnalyzeStep+1` (current batch POSITION) while the review UI used `_reviewEvalCache.size` (cache entry COUNT); round-54 (PR56 CR#9) had switched only the notification side, so the two displays diverged permanently. A new single source of truth `_reviewAnalyzedCount()` (ai-bridge.js) now counts the steps in `0..reviewStates.length-1` that actually hold a cache entry, and BOTH sides read it — the notification (`onEngineProgress`) and the review-UI button label plus all four progress/done toasts (`_rvAnalyzeBtnLabel`, `reviewAnalyzeAll`, `_reviewAnalyzeAdvance`). This makes the numerator immune to all six divergence conditions: long-press prioritisation rewriting `_reviewAnalyzeStep`; position advancing before the cache write; non-batch cache writes (imported PGN `[eval]` annotations, manual single-step evals, endgame sentinel values); out-of-range keys left by a previous game; cache deletion / LRU eviction; and the notification's 1-second throttle with identical-text dedupe. Separately, `_reviewEvalCacheBindGame()` (called from `enterReview()`) binds the cache to a game token persisted under an INDEPENDENT key `Regalia_reviewEvalCacheGame`: a token mismatch purges the whole cache, closing the cross-game key-space pollution that survived a page reload / process restore (the cache is keyed by step index only, is loaded synchronously at module construction, is cleared only on new game / `_resetGameUIState` / PGN import, and is explicitly preserved by `enterReview`). The cache's own serialisation format is UNCHANGED, so there is no migration and no backward-compatibility risk. Verified with a Node vm differential suite (11/11 PASS): the counter returns the correct value under all six conditions, and the token binding purges on first entry and on a game change while preserving the cache on re-entry into the same game. New 26451 LF / 1627184 B / SHA-256 `106b14051c404e349b848377101885177b11ba98c93efe7ee4690e79f811a48a`. v11/v13 BUNDLE_SHA256 advanced in the SAME atomic batch; previous round-100 pin `0abfdd24dd13bc9db815b8d3696e440df9b68b8300fc051d4f97498a4397446b` / 1621526 B / 26350 LF retained above as history. License classification UNCHANGED. No engine binary, signing material, gradlew mode, abortOnError, version.properties or APK re-signing change.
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
  - Version stays 1.2.4 / 10204. License classification is UNCHANGED. No
    engine binary, signing material, permission, dependency, workflow or
    version change. R-24 checkmate display/check counting is NOT in this round.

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

v1.2.4 round-114 (2026-12-06): complete filename/license inventory.
  - Rechecked every repository file whose basename contains README, LICENSE or
    NOTICE, independent of extension. Standard AGPL/GPL/Apache license texts,
    NOTICE-DroidFish and NOTICE-gradle need no Round-114 edit: no new third-party
    component or license classification was introduced. LICENSE remains
    byte-identical to LICENSE-AGPL v3.
  - The owner-maintained LICENSE&NOTICE.zip remains authoritative and unchanged:
    56536 B, SHA-256 6deebe3a29e5950fd2e5fb054f0d6ba260e589a6cd3453fce22a3bbb32dda1d1,
    ten entries (nine files plus the LICENSE&NOTICE/ directory entry) with all
    CRC checks passing. Its archived NOTICE is not
    overwritten merely because it differs from the later root NOTICE.
  - New Round-114 verifier files live in the existing verifier/v13 directory
    covered by verifier/README.license. No new directory requires a new
    README.license. Root NOTICE needs no mechanical round marker.
  - Current generated chess.html: 1739845 B / 28518 LF / SHA-256
    12374ec04ce6e038d522f56404994269385ffc8779ed8b20c17b09cff79f030a.
    Previous pins remain historical; license classifications are unchanged.

> round-165/166 (2026-12-17): new verifier/v13/round166-saf-read-generation-test.py
> is under the existing verifier/v13 directory covered by verifier/README.license;
> no new directory is added. Root NOTICE and all earlier classifications are
> unchanged; current chess.html pin unchanged (32,741 LF / 2,020,632 B / SHA-256
> `96ee9c11347495759859f6166ba897ef1cc14b17e66dc985e20a98c8b5ad5057`).


> round-167 (2026-12-17): no new third-party component or license classification change;
> source/verifier/workflow/doc updates are recorded in the per-directory ledgers
> (chess.html pin dee8990e3ec716d3e54b49816481f9a909646dd159c2d66f14a986bb2d1f972a /
> 2,031,710 B / 32,926 LF).

> round-168 (2026-12-17): no new third-party component or classification change;
> round-168 review fixes, Sonar cleanups and D04/D06 ledger backfills are recorded in the
> per-directory ledgers (chess.html pin
> 08076f31462862e2df12def2d4564a9b300a8107fca849ba45094db4a4f2ad12 / 2,033,626 B /
> 32,951 LF).


> round-169 (2026-12-17): no new third-party component or license classification change; the
> round-169 CodeRabbit review batch fixes are recorded in the per-directory ledgers
> (chess.html pin 0f7891d5bdba9bc3297fe9006e5d594428e7c2b3743a0cdbb0cfa357135f0f15 /
> 2,046,502 B / 33,154 LF).

> round-179 (2026-12-19): no new third-party component or license classification change; the round-179 security/doc batch is recorded in the per-directory ledgers (chess.html pin d055f1514e8f76c0589c2a3a620c6774660864bb0de843a79a8cec4ae5f6cade / 2,061,782 B / 33,420 LF).

> round-180 (2026-12-20): no new third-party component or license classification change; the round-180 WCAG 2.1 AA accessibility batch is recorded in the per-directory ledgers (chess.html pin ae674abfcf8258e26b132f02d0a70872dcaa628a83366fb260784f639e13cdf3 / 2,089,660 B / 33,846 LF).

> round-181 (2026-12-20): no new third-party component or license classification change; the round-181 quality-fix batch is recorded in the per-directory ledgers (chess.html pin b76c4912078515f6de989aaefc36dd61812c03d0027acc4ab2080f1ead108331 / 2,099,554 B / 34,150 LF).

> round-182 (2026-12-20): no new third-party component or license classification change; the round-182 high-contrast switch batch is recorded in the per-directory ledgers (chess.html pin 25253c956340f12a9b98a3da4606e83df6ad9534e574b1b681cacf3016bc659b / 2,105,333 B / 34,254 LF).

> round-183 (2026-12-20): no new third-party component or license classification change; the round-183 R2/P1/S2 PGN two-phase atomic publish batch is recorded in the per-directory ledgers (chess.html pin unchanged 25253c956340f12a9b98a3da4606e83df6ad9534e574b1b681cacf3016bc659b / 2,105,333 B / 34,254 LF).

> round-184 (2026-12-20): no new third-party component or license classification change; the round-184 stability/concurrency/log-redaction batch and PgnCacheManager/AtomicFileStore/EngineConfigHelper changes are recorded in the per-directory ledgers (chess.html pin unchanged 25253c956340f12a9b98a3da4606e83df6ad9534e574b1b681cacf3016bc659b / 2,105,333 B / 34,254 LF).

> round-185 (2026-12-20): no new third-party component or license classification change; the round-185 Chess960 rules, AtomicFileStore encoder/canonical paths, CodeQL verifier fixes, canonical PGN/file paths, Base64 PGN transport, Statistics contrast Toast and manual/doc sync are recorded in the per-directory ledgers (chess.html pin 1663b4e6dd69988e1ccfb6af933ae969f267ac23c7c8be8c370c8ae9212adf25 / 2,104,905 B / 34,254 LF).

> round-186 (2026-12-21): `chess.html` rebuilt after F-01/F-02/M-1/UI-1/UI-2/P3-1..4; SHA-256 `24e290f7a2afeca739a77dc1c7c3e76a879a7dedb9f96d0c8b7a846f90e4fed7` / 2106596 B / 34286 LF (was round-185 `1663b4e6dd69988e1ccfb6af933ae969f267ac23c7c8be8c370c8ae9212adf25` / 2104905 B / 34254 LF). New `WebViewHardening.java` is GPL v3 (project-original); Java classification is 7 AGPL v3 / 14 GPL v3 (21 files); no LICENSE/NOTICE membership changes.

> round-187 (2026-12-21): no new third-party component or license classification change; the Chess960 X-FEN castling-rights fix for the main and Statistics parsers is recorded in the per-directory ledgers (chess.html pin f16474d7a6ad95036f6cd31d9cdd10f4ba3642ed0f8b0df0d4c944beb4582f1c / 2,108,123 B / 34,311 LF).

v1.2.4 round-188 (2026-12-21): shared Position Notation + Evaluation Report, StatsActivity non-Fullscreen theme, stats.html generated from stats.html.tpl, F-01/F-02/F-04/F-13/F-14/F-17 fixes, trusted builder and round188 regression tests. License classification UNCHANGED; no engine binary, signing material, gradlew mode or version change. chess.html rebuilt: 34,481 LF / 2,112,746 B / SHA-256 d303df24d9498bd3c302ff4ded63094643fc51675514d1db77503653e4f93597; stats.html generated: 7,663 LF / 416,762 B. 

v1.2.4 round-189 (post-submission audit, 2026-12-21): X-FEN designated-rook parity in main _needsShredderFEN (generateFEN keeps F/B rights), stats executeMove designated-rook precedence, stats [FEN]/[TimeControl] opening-header scan (comment/tag-value hijack; malformed quoted tags rejected), StatsActivity cancel interrupts the in-flight PGN read; regression assertions added to round187 (31), round188-fix-contract (22) and stats-tactics (87); chess.html rebuilt: 34,491 LF / 2,113,606 B / SHA-256 be46b7918cbb716f6723567ef504d126dc971c643079c62042fd195ae6d1822d; stats.html regenerated: 7,825 LF / 415,052 B. License classification unchanged.

v1.2.4 round-192 (2026-12-22): V-01 main-page PGN RAV expansion is iterative and hard-bounded (depth 1000, 20,000 copied tokens, 200,000 characters); budgets live inside _parsePGNText so Worker and synchronous parsing share them. Over-budget inputs discard all variations, leave variations empty and keep the complete main line, and show the five-second zh/en Toast 'pgn_imported_variations_omitted' (multi-game notice keeps priority; failure/rollback clears the pending flag). New verifier/v13/round192-rav-budget-test.js (74 assertions) wired into round114-run-all.py (28 scripts / 1415 assertions). chess.html rebuilt: 34,545 LF / 2,116,312 B / SHA-256 f022ddb1802b0376039832849e895dd0a1de07f9a821a9278acc53eaaa57b9c4; stats.html unchanged: 7,825 LF / 415,052 B. License classification unchanged; no new directory or README.license was needed.

v1.2.4 post-round-192 manual license archive update (2026-12-22): the owner manually replaced LICENSE&NOTICE.zip. Current archive: 58,601 B / SHA-256 3af9ebd9a1c340b0f077546c9415e31286488a399216cee7dcd37b6d2f4feb01; 10 entries (9 files + 1 directory member), all 0x0800; only NOTICE changed (10,679 -> 16,621 B, 9382837210ef22c44abbb3307b2bcfa9b7df94337c1e03a8dbb01bb80973c5cd) and now matches root NOTICE byte-for-byte. verifier/v13/source-gate.py EXPECTED_LICENSE_SHA256 follows the new bytes; license classification, version and bundle pins unchanged.

> round-193 (v1.2.5 / versionCode 10205): rebuilt chess.html bundle SHA-256 `a127a6942c8ccbef5ef0958f9a1d61d4470676f4cbc60b7f223213c1517c6073` (34672 LF / 2121699 B); stats.html SHA-256 `751ff134dc95d411c74c4e2cac7312aa827efda260c5ad444cfe29b785e51bda` (8099 LF / 432700 B).

> round-194 (v1.2.5 / versionCode 10205): rebuilt chess.html bundle SHA-256 `64dbb48c9bd29bf284a80841654d2c7f0a4d4179a2f3721e070136b50cf6d463` (34681 LF / 2122309 B); stats.html unchanged SHA-256 `751ff134dc95d411c74c4e2cac7312aa827efda260c5ad444cfe29b785e51bda` (8099 LF / 432700 B).

> round-194b (v1.2.5 / versionCode 10205): rebuilt chess.html bundle SHA-256 `4ea557f7797c7c2ac5df3b3dc4a3cc397e015b73d418db48baed9849c7b53d42` (34673 LF / 2121627 B); stats.html unchanged SHA-256 `751ff134dc95d411c74c4e2cac7312aa827efda260c5ad444cfe29b785e51bda` (8099 LF / 432700 B). Also restores round-192 ledger SHA f022ddb1… (PR #94 W1).
