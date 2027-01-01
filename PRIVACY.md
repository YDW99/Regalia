> **交付轮次**：本文件已同步至 **round-197**（2027-01-01），最近新增披露条目为下方 round-197、round-196、round-195、round-192、round-189、round-188 与 round-186；2026-12-08 已实施 round-122 的文档口径收口；未新增 App 权限、网络端点、数据收集或遥测。恢复快照仍在既有本地存储；唯一网络出口仍是用户触发或等级 7 自动探测的 Lichess 残局库查询。

# Privacy Policy — Regalia

## v1.2.5 round-197 (2027-01-01)

**No new app permissions, network endpoints, data collection or telemetry were added.** round-197 updates internal bundle hashes only. `chess.html` SHA-256
`9d81692004d964f1cc37ecdcbab207f599ceefeefadaa3f76e92d96f284d4a17` (34,715 LF / 2,120,449 bytes);
`stats.html` SHA-256 `fe0158ab2cef11ada84906b00de4d0656cbfc53d25d216de760167065ddd0415` (8,329 LF / 432,227 bytes).

## v1.2.5 round-196 (2027-01-01)

**No new app permissions, network endpoints, data collection or telemetry were added.** round-196 updates internal bundle hashes only. `chess.html` SHA-256
`3f9aa641922dbe9a38946cdf002e9ac2c4b8cee478e2c19265db1595acb2a97d` (34,759 LF / 2,124,618 bytes);
`stats.html` SHA-256 `bc3bcc9ded5b6c33361a25a4f1ea82df78ce18656bf1ee92e592581ff50b2e93` (8,308 LF / 431,355 bytes).

## v1.2.5 round-195 (2026-12-31)

**No new app permissions, network endpoints, data collection or telemetry were
added.** Round-195 is a review-fix release. `chess.html` SHA-256
`3cc59fc0e84a30042fe8705e2a5277308ff383ce61e72433fd9851b4e8cd5384` (34,724 LF / 2,123,860 bytes);
`stats.html` SHA-256 `e98fa3a5dbaca1a90bd8da432c6178456a5901b36fab4ef70b358cff60aed971` (8,217 LF / 437,602 bytes).


## v1.2.4 round-192 (2026-12-22)

**No new app permissions, network endpoints, data collection or telemetry were
added.** The bounded PGN variation-tree expansion and its success Toast are
entirely local.

- **Bounded PGN parsing.** On the main page, nested PGN variations are expanded
  with hard limits of 1000 levels, 20,000 copied tokens and 200,000 characters
  (same implementation in the synchronous and Worker paths). If any limit is
  exceeded, all variations are discarded, the complete main line is retained,
  and the game imports locally; a five-second Chinese/English Toast explains
  that variations were omitted. No PGN text, diagnostics or device data leave
  the app, and no new preference is stored.
- **Round-192 bundle pin.** `chess.html` SHA-256
  `f022ddb1802b0376039832849e895dd0a1de07f9a821a9278acc53eaaa57b9c4` /
  2,116,312 bytes / 34,545 LF; `stats.html` is unchanged at 7,825 LF /
  415,052 bytes. Version remains `1.2.4` / `10204`; no Android permission,
  manifest, dependency or network-security configuration changed.

## v1.2.4 round-189 (2026-12-21)

**No new app permissions, network endpoints, data collection or telemetry were
added.** This is a post-submission correctness audit of round-188: X-FEN
designated-rook handling, Statistics-page castling rights and opening-header
parsing, and cancellation of a superseded background PGN read are local fixes.

- **Round-189 bundle pin.** `chess.html` SHA-256
  `be46b7918cbb716f6723567ef504d126dc971c643079c62042fd195ae6d1822d` /
  2,113,606 bytes / 34,491 LF; `stats.html` is generated from
  `stats.html.tpl` and the two shared modules (7,825 LF / 415,052 bytes). No
  Android device test was claimed for this round; host-Java/Node contracts are
  recorded in the delivery report. No signed or unsigned release APK was
  produced for this round and no signing key was replaced or created.

## v1.2.4 round-188 (2026-12-21)

**No new app permissions, network endpoints, data collection or telemetry were
added.** All product changes remain local to the device; the only network path
is still the optional Lichess tablebase lookup.

- **Shared local position/evaluation modules.** The main page and the
  Statistics page now use one local strict FEN/X-FEN parser and one local
  evaluation-report model. These operate only on the FEN/PGN and evaluation
  data already on the device; nothing is transmitted and no new preference is
  stored.
- **FEN-derived Chess960 identity.** A PGN without `[Variant "Chess960"]` is
  checked locally against its `[FEN]` tag. If Shredder castling notation is
  needed, the game is switched to Chess960 before replay and a local Toast is
  shown. Export remains on-device; no file is uploaded.
- **Statistics Activity theme.** `StatsActivity` now uses the same
  non-Fullscreen `Theme.NoTitleBar` as `MainActivity`. This is a local layout
  change only and does not read or transmit additional device information.
- **Statistics summary.** The new Player Evaluation block uses the existing
  `_payload.playerColor` and local evaluation cache. The numeric score stays
  White-POV; emoji/wording follow the player's colour. No new data source is
  collected.
- **CI-only credential and trust changes.** `publish-wiki.yml` no longer keeps
  a wiki token in `.git/config`, and the upload verifier takes `build-chess.py`
  from a fixed trusted object. These changes affect the build/gate process, not
  the installed app, and add no runtime permission or network access.
- **Round-188 bundle pin.** `chess.html` SHA-256
  `d303df24d9498bd3c302ff4ded63094643fc51675514d1db77503653e4f93597` /
  2,112,746 bytes / 34,481 LF; `stats.html` is generated from
  `stats.html.tpl` and the two shared modules. No Android device test was
  claimed for this round; host-Java/Node contracts are recorded in the delivery
  report. A local unsigned release validation package was built, but the host
  safety policy blocked reading the uploaded `.keystore`; no signed release APK
  was produced and no signing key was replaced or created.

## v1.2.4 round-186 (2026-12-21)

**No new app permissions, network endpoints, data collection or telemetry were
added.** All processing remains local to the device; the only network path is
still the optional Lichess tablebase lookup.

- **High-contrast switch layout.** The existing `◒ 高对比度 / High contrast`
  control (previously `◐`) moves next to the language button on the main page
  and keeps storing only the local preference `Regalia_a11y_contrast`; the
  Statistics page keeps its toolbar switch with the synchronised glyph. Nothing
  is transmitted and no new preference is collected.
- **Shared WebView hardening.** `WebViewHardening.apply()` centralises the
  existing WebSettings hardening already used by both pages (Safe Browsing,
  file/content access restrictions, text zoom, force-dark off and reflection
  fallback on newer Android versions). It reads no new user data; logs carry
  only the existing `mobsf-ignore: android_logging` markers.
- **Reduced diagnostic path detail.** File and cache diagnostics now pass
  through `FileIoHelper.redactPathForLog()`, which logs only a basename plus
  `(len=N)` (and neutralises control/line-separator characters) instead of a
  full local path. Crash diagnostics remain on-device as before.
- **Local cache and MediaStore lookups.** `PgnCacheManager` caches the
  canonical private cache directory at construction and keeps candidate-parent
  containment checks; `FileIoHelper.listFiles()` queries MediaStore with the
  canonical absolute path of the existing app-visible directory. No external
  storage location, permission or remote service is added.
- **Round-186 bundle pin.** `chess.html` SHA-256 `24e290f7a2afeca739a77dc1c7c3e76a879a7dedb9f96d0c8b7a846f90e4fed7` /
  2,106,596 bytes / 34,286 LF; documentation and manual figures were
  synchronised in the same local delivery. Verification used host-Java,
  Node/Chromium DOM checks and static gates; no Android device or release APK
  was produced locally in this round.

- **Round-187 Chess960 X-FEN import fix.** `K/Q/k/q` castling rights are
  resolved to the outermost rook on the requested side of the king instead of
  a fixed h/a file, in both the main page and the local Statistics page; no
  data-flow, permission, network or telemetry change.
- **Round-187 bundle pin.** `chess.html` SHA-256 `f16474d7a6ad95036f6cd31d9cdd10f4ba3642ed0f8b0df0d4c944beb4582f1c` / 2,108,123 bytes /
  34,311 LF; documentation and manual digests were synchronised on top of the
  round-186/186b fixes in the same adapted delivery.

## v1.2.4 round-180–185 (2026-12-20)

**No new app permissions, network endpoints, data collection or telemetry were
added.** All changes remain local to the device; the only network path is still
the optional Lichess tablebase lookup described in earlier entries.

- **Round-180 accessibility preferences and font scale.** The app follows the
  Android system font scale (`setTextZoom`) and exposes accessibility labels for
  the board, dialogs and Statistics page. No new device data is read beyond the
  existing WebView settings; all accessibility state stays in memory.
- **Round-182/185 high-contrast preference.** The new `◐ 高对比度 / High contrast`
  switch stores only `on` or `off` under the local key
  `Regalia_a11y_contrast` (SharedPreferences KV `kv_Regalia_a11y_contrast` and
  `localStorage`). It is not transmitted. Toggling on the Statistics page now
  also shows a local bilingual Toast; no clipboard or network write occurs.
- **Round-183/185 local file writes.** `AtomicFileStore` two-phase publish and
  the round-185 reused UTF-8 encoder/canonical-path checks operate only on local
  app files; canonical containment checks for PGN cache children and file I/O
  paths prevent path aliases from escaping the cache/files roots. No new
  external storage location is accessed.
- **Round-184/185 diagnostics and bridge hardening.** URL logs are redacted to
  `scheme://host` before logging; SAF and statistics logs keep the existing
  redaction markers; six unreferenced JavaScript bridge methods were removed.
  The Statistics PGN hand-off now travels in-process as Base64 through the
  existing Binder/locally hosted page boundary and is decoded with
  `TextDecoder('utf-8')`; no PGN or move history is sent off-device.
- **Round-185 chess rules.** Chess960 castling legality is routed through the
  single local `isChess960CastlingLegal` check; no data-flow or privacy change.
- **Round-185 bundle pin.** `chess.html` SHA-256 `1663b4e6dd69988e1ccfb6af933ae969f267ac23c7c8be8c370c8ae9212adf25` / 2,104,905 bytes /
  34,254 LF; documentation and manual figures were synchronised in the same
  local delivery.

## v1.2.4 round-179 (2026-12-19)

**No new app permissions, network endpoints, data collection or telemetry were
added.** All changes stay local to the device.

- **No automatic clipboard writes on stats-page failure.** The stats hand-off
  (payload over the Binder budget, bridge missing, or a Java-side failure
  receipt) now only shows a toast; copying the PGN or move history remains an
  explicit user action. Previously that failure path silently wrote the game to
  the system clipboard.
- **Crash diagnostics stay on-device and are now redacted.** The background
  exception file (`files/crash/last-bg-exception.txt`) records only the
  exception type and up to three stack frames — no exception message, absolute
  path, FEN or engine text.
- **WebView Safe Browsing boundary.** `MainActivity` enables the WebView's Safe
  Browsing switch (`setSafeBrowsingEnabled(true)`); the app itself collects
  nothing, but the platform WebView may consult its Safe Browsing service when a
  page is checked. App content is entirely local (`file:///android_asset/`),
  and external links open in the user's browser rather than inside the app.
- **Cached engine integrity.** When root detection itself fails, the cached
  engine SHA-256 check now runs (fail-closed) instead of being skipped; no data
  leaves the device.

## v1.2.4 round-162 (2026-12-16)

**No new app permissions, network endpoints, data collection or telemetry were
added.** All changes stay local to the device.

- **Crash-recovery snapshot schema v3** keeps the same local-only storage as
  v2. It adds one field: whether review mode was open and at which step
  (an integer index). Old v2 snapshots are still accepted. Snapshots may be
  written on exit and the save result is now checked so a failed dual write
  asks the user before leaving.
- **PGN game library**: saved games stay on the device and are no longer
  auto-deleted by a total-size cap; only the per-file write/read safety limit
  remains. No data leaves the device, and the UI wording changes from "cache"
  to "game library" without changing storage paths or files.
- **Engine settings hydration** reads the already-stored strength pair from
  the local engine settings; nothing is uploaded.
- **Engine-unavailable state**: when the engine file is missing, the app
  shows a local notice and disables AI entry points; no network request is
  made. Settings-export cancellation callbacks only release local page state.

## v1.2.4 round-116 (2026-12-07)

**No new app permissions, network endpoints, data collection or telemetry were
added.** This round is performance and maintenance only: no dialog, toast or
screen was added or changed.

- **The eval cache is still local and now bounded at load.** An over-cap
  persisted file is trimmed to the 2000-entry cap when it is loaded, in LRU
  order, and the trimmed cache is saved to disk in the same step (round-151
  restored that write). If that write fails, the over-cap file on disk stays
  until the next successful flush. Nothing is transmitted.
- **Writes stay atomic and local.** The eval cache is written in bounded chunks
  with the byte cap enforced while writing; a refused write leaves the previous
  file untouched and removes its temporary file.
- **Audio nodes are released locally.** Web Audio chains are disconnected when
  their last source ends; no audio data leaves the device.

## v1.2.4 round-115 (2026-12-07)

**No new app permissions, network endpoints, data collection or telemetry were
added.** This round is internal robustness only: no dialog, toast or screen was
added or changed.

- **Preference flushing stays on-device and now survives the fallback UI.** A
  flush-only engine reference keeps the existing local `SharedPreferences`
  commit path working after the fallback screen drops the engine reference, so
  pending local writes (the recovery snapshot among them) still reach disk
  before the process can be killed. Nothing is transmitted.
- **Crash residue is reclaimed locally.** Stale `.regalia-*.tmp` files in the
  app-private PGN cache and files directories are swept at startup (age
  threshold plus a byte budget). Only app-private temporary files are touched.
- **Rename durability is local and best-effort.** The PGN cache fsyncs its
  directory after a rename, but a directory-fsync failure is only logged and the
  rename can still roll back after a crash; no new storage location is used.
- **Temporary-file cleanup is best-effort.** An over-cap write tries to delete its
  temporary file but only logs a failed delete, and the startup sweep deliberately
  keeps up to 8 MiB of stale temporaries **per directory** (the PGN cache directory,
  the files directory and the settings-export directory each have their own budget,
  so the target is roughly 24 MiB in total — not a hard cap: a failed delete keeps the
  file, so more can remain), so some cached bytes can remain on the device.
- **Flushing is best-effort, not a durability guarantee.** `flushAllState()` waits
  for a JavaScript callback or a 300 ms timeout before committing preferences, and
  `persistentFlush()` may return failure while its caller does not check the
  result, so a process killed before that point can lose the pending snapshot.

## v1.2.4 round-114 (2026-12-06)

**No new app permissions, network endpoints, data collection or telemetry were
added.** The Manifest and network-security configuration are unchanged. This
round does add or complete local Toast/receipt paths and changes the contents of
the existing local recovery snapshot, so it is not described as a no-UI or
no-storage change.

- **Recovery remains on-device, with a broader local schema.** Schema v2 uses
  the existing `Regalia_recovery` local/persistent-store key and existing legacy
  fallback. In addition to the current position, it can encode `stateHistory`,
  `redoStack`, clocks and time control, setup FEN, Chess960 variant/SP-ID,
  repetition counts and setup castling markers so a restored game continues
  consistently. These are game-state fields already used by the app; no account,
  contact, location, device identifier, analytics identifier or new data category
  is introduced. Restore, discard, timeout, a new game and failed validation do
  not transmit the snapshot. Declining the multi-choice recovery prompt follows
  the negative path and clears the pending snapshot on a best-effort basis.
  A timeout also clears the snapshot **unless** it is an exit-save snapshot
  (`exitSave === true`, round-146): those survive timeout to avoid silently
  deleting a game the user never answered. The delete can fail, and a snapshot
  that has not expired yet (within 1 hour for crash snapshots) and is still in
  local persistent storage will be offered for recovery again by `_tryRecovery()`
  on the next launch.
- **New/completed feedback is local-only.** Localized Toasts/receipts cover
  file-picker unavailable or empty results, statistics HTML export success or
  failure, clipboard fallback failure, and engine initialization/recovery
  errors. Native exception text, `content://` URIs, provider details and tokens
  are not interpolated into those messages. A cancelled SAF picker is treated as
  an intentional no-op rather than a failed export. Engine-status notification
  updates are local, throttled and coalesced; a failed bridge call is not marked
  as successfully delivered.
- **Worker and dialog changes create no new egress.** PGN Worker cancellation,
  timeout, error, Blob-URL revocation and Promise settlement operate on the
  user's existing local PGN input. Modal focus ownership, themed confirmation
  dialogs and top-to-bottom Android BACK handling do not add a form, remote
  endpoint or persistence mechanism. Multi-choice BACK selects only the negative
  action (cancel/discard/later/do-not-restore).
- **The existing `INTERNET` permission remains.** The Lichess tablebase probe
  still has exactly two trigger paths: an explicit user query, and the automatic
  pre-AI-move probe only when the dispatch AI level is 7 — either the EFFECTIVE
  level is 7 (the Elo limit is switched off — independent of the last explicitly
  selected level, so a later configuration change can re-enable the probe), or a
  just-selected level 7 is still awaiting its native settings callback (the
  stored Elo limit may still be on during that short window) — with seven or
  fewer pieces on a cache miss. **Both automatic sub-cases require the native
  strength to be already known**: the probe only runs once the native strength
  has been hydrated, so a pending level 7 by itself is NOT sufficient to
  trigger it — a hydration reset followed by a failed read leaves the strength
  unknown (no probe), and only after the strength is known does a pending
  level 7 satisfy the condition. Its request still contains only the position FEN, including side to move,
  castling rights, en-passant square and both move counters. External HTTP(S)
  links remain user-initiated and are handed to the system browser.
- **Manual figures are static documentation, not telemetry.** Each current
  manual embeds 30 PNG figures rendered from local `chess.html`/`stats.html`
  DOM states in desktop Chromium at a 412×915 CSS-pixel viewport, with explicitly
  labelled example data. All 60 embedded images passed strict Base64/PIL checks,
  byte comparison with the current disk captures and Chromium `img.decode()`;
  neither manual has an external image dependency or a browser `pageerror`.
  Element captures retain real rendered pixels only; the recovery card uses a
  CSS-scale capture cropped below its last genuine control, not a redesigned or
  synthetic screen. The images contain no harvested user data, Android system
  status bar or physical-device claim, and the self-contained HTML adds no app
  storage or network behavior.
- **AI code-review third-party processing remains unchanged.** The Kimi review
  workflow may send PR metadata, the full unified diff and full changed-file text
  to Moonshot AI. `files.exclude` limits review findings, not the source text or
  diff hunks that may be sent; it is not a data-boundary guarantee.

## v1.2.4 round-113 (2026-12-06)

**No new app permissions, network endpoints, data collection, telemetry, Toast
or dialog were added.** Round-113 changes only local evaluation presentation,
review-cache consistency and statistics attribution in the authoritative web
sources and their generated bundle. It does not change Java, C++, the Manifest,
network-security configuration or the version (10204 / `1.2.4`).

- **Evaluation processing remains local.** White-POV scores/deltas, player-POV
  emoji and text, mate labels, CPL, Key Moments, selection truncation and chart
  alignment are computed from the existing review cache and parsed PGN data.
  The fixes add no persistent store, export destination, account identifier or
  transmission of evaluation data.
- **The existing `INTERNET` permission remains.** The Lichess tablebase probe
  still has exactly two trigger paths: (a) an explicit user query; and (b) the
  automatic pre-AI-move probe only at AI difficulty level 7, with seven or fewer
  pieces, when the position is absent from the local tablebase cache. A cache
  hit makes no request. The request still carries the position as FEN, including
  piece placement, side to move, castling rights, en-passant square and both move
  counters, not an account or user identifier. See "Network Access" below.
- **External HTTP(S) links remain user-initiated** and are handed to the system
  browser through `Intent.ACTION_VIEW`; Regalia does not itself fetch those link
  destinations.
- **Manual figures are static documentation, not telemetry.** Each language
  manual now embeds 26 PNG figures rendered from the current `chess.html` or
  `stats.html` DOM in desktop Chromium. The six new figures per language use
  legal moves, real rendering and explicitly labelled illustrative evaluation
  caches/statistics; they are not Stockfish measurements or harvested user data.
  All 52 embedded images passed strict Base64/PIL checks, byte comparison with
  the current disk captures and Chromium `img.decode()`; neither manual has an
  external image dependency or a browser `pageerror`. The images contain no
  Android system status bar and are not physical-device evidence.
- **AI code-review third-party processing remains unchanged.** As detailed in
  the final section below, the Kimi review workflow may send PR metadata, the
  full unified diff and full changed-file text to Moonshot AI. `files.exclude`
  limits review findings, not which source text or diff hunks may be included in
  that request; it is not a data-boundary guarantee.
- **UI review outcome:** no concrete missing-feedback case requiring a new Toast
  or dialog was established for these evaluation-contract fixes, so no new UI,
  bilingual string surface or Android BACK navigation behavior was introduced.

## v1.2.4 documentation/release-material sync (2026-12-06)

**No new app permissions, network endpoints, data collection, telemetry, Toast
or dialog were added.** This delivery changes documentation, license-ledger
pointers, verifier header comments and release material; it does not change the
app's production JavaScript, Java, C++, Manifest or network-security behavior.
Rebuilding and signing the release APK does not change the privacy data flow.

- **The existing `INTERNET` permission remains.** Regalia must not be described
  as having no network permission. The existing Lichess tablebase probe still
  has exactly two trigger paths: (a) an explicit user query; and (b) the
  automatic pre-AI-move probe only at AI difficulty level 7, with seven or fewer
  pieces, when the position is absent from the local tablebase cache. A cache
  hit makes no request. The request carries the position as FEN, including piece
  placement, side to move, castling rights, en-passant square and both move
  counters, not an account or user identifier. See "Network Access" below.
- **External HTTP(S) links remain user-initiated** and are handed to the system
  browser through `Intent.ACTION_VIEW`; Regalia does not itself fetch those link
  destinations.
- **Manual figures are static documentation, not telemetry.** Each language
  manual now embeds 20 PNG figures rendered from the current `chess.html` or
  `stats.html` DOM in desktop Chromium. Evaluation values, engine progress,
  PGN cache names/tags/sizes/dates/selection state and statistics are explicitly
  labelled examples. They are not harvested user data and introduce no app
  storage or network behavior. The images contain no Android system status bar
  and are not physical-device evidence.
- **The PGN cache location description was narrowed to the code facts:** it is
  app-private internal storage, not an Android cache directory. The manual no
  longer guarantees that a particular HyperOS cleaner can never affect it;
  system cleanup, user actions and uninstallation depend on actual OS behavior.
- **AI code-review third-party processing remains unchanged.** As detailed in
  the final section below, the Kimi review workflow may send PR metadata, the
  full unified diff and full changed-file text to Moonshot AI. `files.exclude`
  limits review findings, not which source text or diff hunks may be included in
  that request; it is not a data-boundary guarantee.
- **UI review outcome:** no concrete missing-feedback case requiring a new Toast
  or dialog was established in this documentation-only scope, so no production
  UI was added merely to satisfy a formal checklist.

## v1.2.4 round-100 changes (2026-12-03)

**No new permissions, no new network endpoints, no new data collection.**
**No new toast, dialog or prompt carries data off the device.**

round-100 is a same-version refinement on top of v1.2.4 (versionCode 10204 /
versionName "1.2.4" unchanged). It changes the following; the three network
disclosures below are re-stated here so that they stay in step with the code.

- **The tablebase probe still has exactly TWO trigger paths**, unchanged:
  (a) the explicit tablebase query button — sent only on user request; and
  (b) the automatic probe before an AI move — only when the AI difficulty
  level is 7 AND the position has 7 or fewer pieces AND the position is not
  already in the local tablebase cache. A cache hit makes no request.
  (The third egress, an external hyperlink tapped in the app, is handed to
  the system browser via `Intent.ACTION_VIEW`; Regalia itself makes no
  request for it.) See "Network Access" below.
- **What the tablebase request carries is unchanged**: the board position as
  a FEN string — the piece placement, the side to move, the castling rights,
  the en-passant square **and the two move counters** (the half-move clock
  since the last capture or pawn move, and the full-move number). Those
  counters are part of the position description the API needs; they reveal
  nothing about the player. No personal data, no account, no identifiers and
  no game metadata are sent.
- **Certificate pinning is unchanged**: `network_security_config.xml` is
  byte-identical to the round-99 file. The platform pin-set is honoured by
  Android from API 24 (Android 7.0) and the pins expire on 2028-12-31; on
  API 23 the device's own trusted CA store decides (and
  `usesCleartextTraffic="false"` blocks cleartext traffic entirely). The
  tablebase domain is additionally pinned to the Let's Encrypt E7 / ISRG
  X1 / X2 SPKI hashes.
- **The manifest is byte-identical** to the round-99 file: the same eight
  permissions (INTERNET, WAKE_LOCK, VIBRATE, WRITE_EXTERNAL_STORAGE with
  maxSdkVersion 28, READ_EXTERNAL_STORAGE with maxSdkVersion 32,
  FOREGROUND_SERVICE, FOREGROUND_SERVICE_SPECIAL_USE,
  POST_NOTIFICATIONS). No permission was added, removed or changed.
- **Three new user-visible status messages, none of which transmits
  anything**: "Engine did not respond; retrying…" and "Engine did not
  respond; the request was cancelled" (the bounded engine-go acknowledgement
  watchdog), and "Import failed; the previous game could NOT be restored"
  (a PGN import whose rollback itself failed — it replaces the previous
  unconditional "previous game restored" message, which could announce a
  restore that had not happened). All three are local strings rendered by the
  on-device UI.
- **No changed code path reaches the network**: the round-100 work touches
  the engine re-initialisation retry, the PGN import / rollback, the SAF
  export slot handling and the engine go-ack watchdog — all of them operate
  on on-device state only.

## v1.2.4 round-86 changes (2026.11.30)

**No new permissions, no new network endpoints, no new data collection.**

round-86 is a same-version refinement on top of v1.2.4 (versionCode 10204 /
versionName "1.2.4" unchanged). It changes the following:

- **A new in-game modal** appears when a threefold repetition or the
  fifty-move rule is reached: the player may "Claim Draw" or "Continue
  Playing". The claim state is held **in memory only** — it is not written to
  disk, not shared, and not sent anywhere. Declining a claim is remembered
  for the current position only (by position hash) and disappears when the
  game ends.
- **The engine now receives the live remaining clock** instead of the value
  committed at the last move. This is a local value passed to the on-device
  engine process; it is not transmitted over the network and not persisted.
- **PGN import** now reports a truncated file or a multi-game file to the
  user. The truncation marker that used to be appended to the PGN payload is
  gone, so imported games carry no synthetic annotation. The PGN cache
  eviction now uses a locally stored access time, so **which cached game is
  evicted first may differ** from previous versions. No cached content
  leaves the device.
- **Statistics-page variation rendering** changed: nested variations in an
  imported PGN are flattened for display. The file on disk is unchanged; the
  import/export round-trip of a nested PGN is unaffected.
- **No permission, manifest, or network change.** The eight Manifest
  permissions are byte-identical to the v1.2.4 baseline. The only network
  access remains the optional, certificate-pinned (the platform pin-set in `network_security_config.xml` — honoured by Android from API 24 / Android 7.0, with the pins expiring on 2028-12-31; on API 23 the platform trust anchors are used) Lichess tablebase probe
  (explicit manual query, plus the automatic AI-level-7 endgame probe for
  positions of 7 or fewer pieces that are not already cached); a cache hit
  makes no network request. See "Network Access" below.

## v1.2.4 changes (2026-11-29)

**No new permissions, no new network endpoints, no new data collection.**
v1.2.4 is a version-bump + documentation-sync release on top of v1.2.3
round-82: version strings updated across the app and docs, bilingual
HTML manuals refreshed (newest-first changelog, diagrams matched to the
current UI), README directory tree corrected, NOTICE/README.license
ledgers completed (AtomicFileStore.java GPL v3 listing, dependabot.yml
coverage), `gradlew` executable bit restored. The eight Manifest
permissions are byte-identical to the v1.2.3 baseline; the only network
access remains the optional, certificate-pinned (the platform pin-set in `network_security_config.xml` — honoured by Android from API 24 / Android 7.0, with the pins expiring on 2028-12-31; on API 23 the platform trust anchors are used) Lichess tablebase probe
(see Network Access below for BOTH trigger paths: the explicit manual
query button, and the automatic AI-level-7 endgame probe that sends the
current position's FEN when 7 or fewer pieces remain and the position is
not already in the local tablebase cache — a cache hit makes no network
request; round-85 documents this auto-probe accurately). No
privacy-relevant behavior changed.

## Round-56 changes (2026-10-05)

**No new permissions, no new network endpoints, no new data collection.**
This round implements a first-principles code review (bug fixes,
robustness, dead-code removal, documentation). Privacy-relevant notes:

- **Clipboard disclosure (documentation completeness — behavior
  unchanged):** the app READS the clipboard only on explicit user action
  (paste PGN / paste FEN), and WRITES to it only on explicit user action
  (copy FEN / copy PGN) or as an explicit, toast-announced fallback when
  a statistics-page payload exceeds the Binder transfer budget (the PGN
  text is copied so nothing is lost). Clipboard content never leaves the
  device and is never read in the background.
- **Tablebase FEN (unchanged, restated; round-85 accuracy note):** the
  only network access remains the optional Lichess tablebase probe
  (`tablebase.lichess.ovh`, certificate-pinned (the platform pin-set in `network_security_config.xml` — honoured by Android from API 24 / Android 7.0, with the pins expiring on 2028-12-31; on API 23 the platform trust anchors are used)). It is triggered in TWO
  ways: (a) the explicit user request (the tablebase query button), and
  (b) automatically before an AI move when the AI difficulty level is 7,
  the position has 7 or fewer pieces and the position is NOT already in
  the local tablebase cache (a cache hit makes no network request). In
  both paths only the board position is sent, as a FEN string. A FEN carries
  the piece placement, the side to move, the castling rights, the en-passant
  square **and the two move counters** (the half-move clock since the last
  capture or pawn move, and the full-move number). Those counters are part of
  the position description the API needs to answer the query; they reveal
  nothing about the player. No account, no identifiers and no game metadata
  are sent. See Network Access below.
- Settings-file reads are now capped at 1 MB with an explicit
  `too_large` error (robustness; the file browser's path gates are
  unchanged from round-54).
- The Stockfish engine binary's SHA-256 is verified at runtime on
  extraction (and on cached reuse for rooted devices) — a local
  integrity check; no data leaves the device.
- Release builds strip verbose/debug/info/warn logs (ProGuard), reducing
  what an attached debugger could observe; error logs are kept. No
  logging ever leaves the device.
- The removed `worker-pool.js` was zero-caller dead code; its removal
  changes no data flow. All other changes are local correctness fixes
  with no privacy impact.

## Round-54b changes (2026-10-05)

**No new permissions, no new network endpoints, no new data collection.**
SonarCloud follow-up on the round-54 tree: a Javadoc reorder
(EngineProcessManager) and a typeof-guard simplification (ai-bridge.js) —
both are pure code-quality fixes with no privacy impact. Two further
findings triaged as false positives (an explanatory comment flagged as
"commented-out code"; a pre-existing catch that already has a fallback
assignment).

## Round-54 changes (2026-10-05)

**No new permissions, no new network endpoints, no new data collection.**
This round triages the AI-reported findings on GitHub PR #56 (CodeRabbit
/ GitHub Advanced Security). Privacy-relevant notes:

- The settings file browser (ai-bridge.js + Java bridge) is now
  explicitly scoped: directory LISTING is allowed under app-private dirs
  plus the public Download/Documents roots (a new isPathBrowsable gate),
  while file READ/WRITE remains restricted to the strict internal sandbox
  (isPathInSandbox). Files in public storage are imported via the SAF
  system picker (user-initiated, per-file grant) — no broad storage
  access is requested or used.
- The PGN import readers (SafPickerHelper / StatsActivity) now count
  CR-only line endings toward the 5000-line cap — a robustness fix, no
  data-handling change.
- A failed stats-page PGN import now surfaces an explicit error toast
  instead of failing silently — UI feedback only, no data change.
- The engine wake lock is now non-reference-counted so a single release
  always frees it — battery/behavior hygiene, no data change.
- All other changes are local correctness fixes (AI-move retry on engine
  dispatch failure, Chess960 dialog sentinel, en-passant FEN validation,
  version-fallback warning) with no privacy impact.

## Round-53 changes (2026-10-05)

**No new permissions, no new network endpoints, no new data collection.**
This round is a SonarCloud PR #56 triage (9 style/robustness fixes, 2
documented false positives); privacy-relevant notes:

- All changes are local code-quality fixes: a Promise rejection handler
  (game-logic.js), `void` markers on fire-and-forget imports, optional
  chaining / direct undefined comparison / for-of (ai-bridge.js),
  static-synchronized wake-lock helpers (EngineService.java), pattern
  instanceof + catch-Exception (StockfishNative.java), and comment-only
  annotations (MainActivity.java). No data flows, storage, IPC, network,
  or permission behavior changed.
- verifier/v2 adds a structural source-checker (reads project files,
  asserts patterns); it executes no engine and touches no user data, and
  is not shipped in the APK.

## Round-52 changes (2026-10-05)

**No new permissions, no new network endpoints, no new data collection.**
This round fixes a stale engine-evaluation race; privacy-relevant notes:

- **JS fen-identity guard (T5)**: the eval pipeline now tags each
  dispatched request with the position's fen string and keeps an 8-entry
  in-memory ring of recent dispatches (`_evalRecentDispatches`) so stale
  callbacks can be dropped or filed under the correct review step. The
  ring holds only fen strings / step indices / array references for the
  current game session, lives purely in JS memory, and is never persisted,
  exported, or transmitted. No storage, PGN-export, or telemetry paths
  changed.
- **Java stop/bestmove hardening (J1-J4)**: changes are confined to
  `StockfishNative.java`'s in-process engine state machine (discard-flag
  arming conditions, info-line gating, state clobbering removal). No IPC,
  file, or network behavior changed.
- **verifier/ (new)**: a build-time/dev-time acceptance harness (Node vm)
  that runs the bundled JS modules with stubbed browser/bridge objects.
  It executes no engine, touches no user data, and is not shipped in the
  APK.

## Round-51 changes (2026-09-09)

**No new permissions, no new network endpoints, no new data collection.**
Privacy-relevant items from this BACK-navigation + background-analysis round:

- **Deferred `webView.onPause()` during analyze-all** (BG-1): while an eval
  batch is active, `MainActivity.onPause()` skips pausing the WebView so
  its JS timers (the batch's step chain) keep running in the background.
  The skipped pause is applied when the batch ends
  (`onEvalDeepBatchEnded()`). No data flows change — the WebView keeps
  loading only local asset content; the batch talks to the engine
  subprocess via the existing in-process bridge.
- **Wake-lock re-arm per batch step** (BG-2): `EngineService.refreshWakeLock()`
  re-arms the existing PARTIAL_WAKE_LOCK (WAKE_LOCK permission was already
  declared) on every analyze-all step dispatch, so background batches
  longer than the previous 30-minute lock timeout no longer stall. The
  foreground-service notification (POST_NOTIFICATIONS, already declared)
  now shows live batch progress (k/N) and the completion state — status
  text only, no game data.
- **Root-level exit-confirmation dialog** (BACK-A): a JS-rendered 退出/取消
  dialog calls the existing `AndroidBridge.exitApp()` bridge method (no new
  bridge surface). The exit path flushes state exactly like the existing
  BACK-finish path (no new persistence).
- **Batch-eval options bug fix** (BUG-1, `StockfishNative.java`):
  `restoreGameplayOptions()` is skipped while a batch is active so the
  engine's objective-eval UCI options survive across steps. Pure engine-
  option handling; no data flow.
- The BACK routing reorder (file-browser check above the header dialogs)
  and the 3 new i18n keys are UI-only and privacy-neutral.

The permission table below remains accurate (8 declared permissions,
unchanged); the foreground service (specialUse) and its notification are
unchanged in kind — only the notification's status text is richer.

## Round-45~49 changes (2026-09-06)

**No new permissions, no new network endpoints, no new data collection.**
Privacy-relevant items from these review-fix rounds:

- **`usesCleartextTraffic="false"` re-added to the manifest** (round-45,
  PR53 R1, xml:S5332): the round-44 F15 removal rationale was invalid on
  API 23 — `networkSecurityConfig` only applies on API 24+, so on minSdk 23
  devices cleartext would have fallen back to the platform default
  (allowed). Dual-layer enforcement restored: the manifest attribute covers
  API 23, `cleartextTrafficPermitted="false"` covers API 24+. This
  **supersedes** the round-44 F15 bullet below.
- **Backup rule files actually deleted from git** (round-48, RED-10):
  `res/xml/backup_rules.xml` and `res/xml/data_extraction_rules.xml`. The
  round-44 deletion had not reached the git branch (discovered round-46);
  both files existed only as unreferenced dead config until now. They are
  now gone; `res/xml/` contains only `network_security_config.xml`.
- **CSP tightened** (round-48, SEC-4): `img-src` residual `file:` removed
  from `index.html.tpl` — chess.html CSP is now `img-src data: blob:`.
- **Engine path logging downgraded** (round-48, SEC-6): 4 full-path
  `Log.i/w` calls in `StockfishNative.java` (which leaked the app-private
  directory structure into logcat) downgraded to `Log.d` and stripped from
  release builds via R8 `assumenosideeffects`.
- **SAF import hardening** (round-49): 8 KB chunked reads + 10 MB
  `PGN_MAX_CHARS` cap in `SafPickerHelper`/`StatsActivity`; new in-memory
  `onImportCancelled` JS hook (no storage, no network).
- **WebView minimum-version gate** (round-49, ROB-1): both WebView pages
  now require Chrome/Android System WebView ≥ 84 (UA check,
  `MIN_SUPPORTED_CHROME_MAJOR=84` in MainActivity, reused by
  StatsActivity). Below the threshold the app shows a bilingual fallback
  message instead of running. Compatibility gate only — no data flow.
- **New `@JavascriptInterface` methods** (round-49): `ackMainBackHandled`
  (250 ms BACK-press acknowledgement) and an 8th `fen` echo parameter on
  the eval callback (T1 cross-talk fix). In-process bridge traffic only;
  no new data exposure.
- The rest of rounds 45~49 (FIDE 6.9 two-sided timeout-draw matrix, 960
  PGN import fix, regex DoS linearization, back-invoked callback,
  dead-file deletions) is privacy-neutral.

The permission table below remains accurate (8 declared permissions,
re-verified against `AndroidManifest.xml`).

## Round-44 changes (2026-09-04)

**No new permissions, no new network endpoints, no new data collection.**
Privacy-relevant items from this review-fix round:

- **Backup rule files deleted** (attribution corrected): the round-44
  deletion of `res/xml/backup_rules.xml` and `res/xml/data_extraction_rules.xml`
  did not reach the git branch (discovered round-46); the files were
  actually removed in round-48 (RED-10). They had been unreferenced since
  `allowBackup="false"` (the documented v1.0.4 design decision) — the app
  still does not participate in Android backup/restore; deleting the dead
  files changes nothing about data flows.
- **`usesCleartextTraffic` removed from the manifest (F15) — SUPERSEDED by
  round-45**: the attribute was re-added in round-45 (PR53 R1, xml:S5332).
  The "redundant" rationale was invalid on API 23, where
  `networkSecurityConfig` does not apply. Current state:
  `usesCleartextTraffic="false"` (API 23) + `cleartextTrafficPermitted="false"`
  (API 24+) — dual-layer, cleartext blocked everywhere.
- **`network_security_config.xml` gained a `debug-overrides` block**
  (debug builds only; release trust anchors unchanged).
- **Engine binary minimum-size check lowered 50 MB → 5 MB**
  (`StockfishNative.java`, A16): the ELF magic + size gate still rejects
  truncated/stub engine binaries; see the "Engine Binary Integrity" section
  below (updated).
- Manifest additions `supportsRtl` + `enableOnBackInvokedCallback` (F13) are
  pure UI/navigation flags — no data-flow impact. The permission table below
  remains accurate (8 declared permissions, re-verified against
  `AndroidManifest.xml`).

## Round-43 changes (2026-09-04)

**No privacy-relevant changes.** The 58 dead i18n keys marked in round-42
(42-8, D5=A) were removed from `game-logic.js` — they were unreferenced
translation strings (no code path, no data flow). `chess.html` was rebuilt
(md5-consistent double build). The rest of the round is documentation:
README.md restructure, NOTICE / NOTICE-DroidFish / BUILDING.md /
8×README.license synchronization, and two factual corrections in this file:

- The wake-lock note below now matches the code (round-42, 42-4): the
  `EngineService` partial wake lock is acquired **once** in `onCreate()`
  with a 30-minute timeout and is **not** re-acquired by `onStartCommand`
  (an earlier wording claimed longer sessions re-acquire it — they do not).
- The "Engine Binary Integrity" section below now matches the code: the
  runtime checks are the ELF magic check plus a minimum-size check
  (`StockfishNative.java`; the threshold was 50 MB at the time — round-44
  (A16) later lowered it to 5 MB, see the round-44 section above); there is
  no baked-in SHA-256 runtime check.
  The known-good engine SHA-256 is documented in BUILDING.md for manual
  verification.

No new permissions, no new network endpoints, no new data collection. The
permission table below was re-verified against `AndroidManifest.xml`
(8 declared permissions) and the CSP summaries re-verified against
`index.html.tpl` / `stats.html`.

## Round-42 changes (2026-08-10)

**No privacy-relevant changes.** FIDE 6.9 timeout-draw copy finalization
(42-1), flag-fall clock zeroing (42-2), castle-mark designated-file
preference (42-3), wake-lock comment correction (42-4), license-tag
unification (42-5), SECURITY_FIXES.md sync (42-6/42-7), dead-key marking
(42-8), stale-comment batch (42-9), `_stripFnBody` hardening (42-10),
debug `.debug` applicationId suffix (42-11). No new permissions, no new
network endpoints, no new data collection.

## Round-41 changes (2026-08-10)

**No privacy-relevant changes.** Robustness consolidation (41-1~41-10).
Worth noting for completeness: 41-3 adds a 1 MB size cap to settings
import (local file handling only; fails fast with the existing toast);
41-7 sanitizes intercepted UCI commands before logging (CR/LF escaping —
log-injection hygiene, consistent with the round-19 JsBridgeGateway fix).
No new permissions, no new network endpoints, no new data collection.

## Round-40 changes (2026-08-10)

**No privacy-relevant changes.** Bug-fix tier (40-1~40-6): restartEngine
self-interrupt fix, castling-rights row checks, FIDE 6.9 strict timeout
draw, PGN tag-strip regex hardening, `fenToState` strict input validation.
No new permissions, no new network endpoints, no new data collection.

## Round-39 changes (2026-07-20)

**No privacy-relevant changes.** This round is pure code-quality cleanup
(continued SonarCloud rule fixes) — no new permissions, no new network
endpoints, no new data collection, no changes to existing data flows.

Specifically:
- `ai-bridge.js`, `game-logic.js`, `ui.js`, `ui-interactions.js`,
  `ui-gameflow.js`, `tablebase.js`: 47× `e&&e.message?e.message:e` →
  `e?.message?e.message:e` (SonarCloud S6582 — optional chaining, exact
  semantic equivalent). Affects only in-process error logging format.
- `ui.js`, `stats.html`: `href.indexOf('http://') !== 0` →
  `!href.startsWith('http://')` (SonarCloud S7765 — clearer prefix check).
  Affects only in-process URL scheme detection for the external-browser
  open path.
- `ui.js`: removed 3 unused local variables (`rLast`, `prevEval`, `ad`)
  (SonarCloud S1481/S1854 — dead code removal). No behavior change.
- `chess.html` rebuild: pure bundle regeneration from chess.src/*.js.
- BUILDING.md / PRIVACY.md / README.md / NOTICE / 8 README.license /
  Manual (zh+en) / worklog.md: pure documentation.

The Lichess Tablebase API remains the only network endpoint (unchanged since
v1.0.4). All other features remain fully offline.

## Round-38 changes (2026-07-20)

**No privacy-relevant changes.** This round is pure code-quality cleanup
(continued SonarCloud rule fixes) — no new permissions, no new network
endpoints, no new data collection, no changes to existing data flows.

Specifically:
- `ui.js`, `worker-pool.js`, `pgn-standard.js`, `tablebase.js`,
  `ui-interactions.js`, `ai-bridge.js`: SonarCloud rule fixes (S6535, S7765,
  S7769, S6660, S5869, S6653). All affect only in-process regex character
  classes, existence checks, math operations, or DOM API modernization; no
  IPC, no network, no storage changes.
- `stats.html`: SonarCloud rule fixes (S6353, S7765, S7780). Affects only
  in-process regex matching, existence checks, and string literal style.
- `chess.html` rebuild: pure bundle regeneration from chess.src/*.js.
- BUILDING.md / PRIVACY.md / README.md / NOTICE / 8 README.license /
  Manual (zh+en) / worklog.md: pure documentation.

All changes are confined to:
- `src/main/assets/chess.src/{ui,worker-pool,pgn-standard,tablebase,ui-interactions,ai-bridge}.js`
- `src/main/assets/chess.html` (rebuilt)
- `src/main/assets/stats.html`
- `BUILDING.md`, `README.md`, `NOTICE`, `PRIVACY.md`,
  `src/main/assets/chess.src/README.license`,
  `src/main/java/com/Regalia/README.license`,
  `src/main/assets/README.license`, `src/main/README.license`,
  `src/main/res/README.license`, `src/main/cpp/README.license`,
  `Manual/README.license`, `assets/README.license`,
  `worklog.md`, `Manual/Regalia-v1.2.3-manual-{zh,en}.html`

The Lichess Tablebase API remains the only network endpoint (unchanged since
v1.0.4). All other features remain fully offline.

## Round-37 changes (2026-07-20)

**No privacy-relevant changes.** This round is pure code-quality cleanup
(SonarCloud rule fixes) — no new permissions, no new network endpoints,
no new data collection, no changes to existing data flows.

Specifically:
- `ai-bridge.js`, `game-logic.js`, `state-store.js`, `ui.js`,
  `worker-pool.js`: SonarCloud rule fixes (S6645, S6644, S7718, S7786,
  S6653, S7719, S6661, S7760, S7762). All affect only in-process display
  label selection, error-type specificity, or DOM API modernization; no
  IPC, no network, no storage changes.
- `stats.html`: SonarCloud rule fixes (S7762, S7773). Affects only
  in-process DOM manipulation and parseFloat lexical scope.
- `engine_jni.cpp`: C++ modernization (cpp:S4962 nullptr, cpp:S1172
  unused parameter comment). Affects only JNI bridge compilation; no
  behavior change.
- `chess.html` rebuild: pure bundle regeneration from chess.src/*.js.
- BUILDING.md / PRIVACY.md / README.md / NOTICE / 8 README.license /
  Manual (zh+en) / worklog.md: pure documentation.

All changes are confined to:
- `src/main/assets/chess.src/{ai-bridge,game-logic,state-store,ui,worker-pool}.js`
- `src/main/assets/chess.html` (rebuilt)
- `src/main/assets/stats.html`
- `src/main/cpp/engine_jni.cpp`
- `BUILDING.md`, `README.md`, `NOTICE`, `PRIVACY.md`,
  `src/main/assets/chess.src/README.license`,
  `src/main/java/com/Regalia/README.license`,
  `src/main/assets/README.license`, `src/main/README.license`,
  `src/main/res/README.license`, `src/main/cpp/README.license`,
  `Manual/README.license`, `assets/README.license`,
  `worklog.md`, `Manual/Regalia-v1.2.3-manual-{zh,en}.html`

The Lichess Tablebase API remains the only network endpoint (unchanged since
v1.0.4). All other features remain fully offline.

## Round-36 changes (2026-07-20)

**No privacy-relevant changes.** This round is pure code-deduplication +
robustness refactoring of chess.src/*.js modules — no new permissions, no
new network endpoints, no new data collection, no changes to existing
data flows.

Specifically:
- `_computeEpTarget` / `_applyKingMove` / `_kingPosAfterMove` extractions
  in `game-logic.js`: affect only in-process chess move legality/state
  computation; no data leaves the device. The extracted helpers are
  byte-for-byte equivalent to the previous inline code (verified by
  Node-vm smoke tests).
- `evalBucket` / `_POV_LABEL_KEYS_PLAYER` / `_POV_LABEL_KEYS_WHITE` in
  `game-logic.js`: centralize the eval-threshold ladder previously
  duplicated between `ui.js:posDesc` and `pgn-standard.js:_pgnWhitePerspectiveLabel`.
  Affects only in-process display label selection; no IPC, no network.
- `isChess960Active()` in `chess960.js`: canonical Chess960-detection
  predicate. Affects only in-process variant detection; no IPC, no
  network.
- `randomSPID()` delegation to `secureRandomInt(960)`: affects only
  in-process SP-ID selection; no IPC, no network. The 518 fail-safe
  for crypto-unavailable is preserved.
- `_engineStopHard()` in `ai-bridge.js`: canonical hard-stop helper.
  Affects only in-process engine lifecycle; no data leaves the device.
  The helper closes a real robustness gap (ui.js:5466 was missing the
  sendToEngine('stop') fallback for older builds) — this is a
  behavior-correctness fix, not a privacy change.
- Shredder-FEN detection dedup (3 sites now delegate to
  `_needsShredderFEN`): affects only in-process FEN/PGN generation;
  no IPC, no network. **BUG FIX**: the inline copies missed the
  v1.2.3 round-21 per-color gating fix, misclassifying some standard
  positions as Chess960. Centralizing fixes this — behavior-correctness,
  not privacy.
- `_pad2` in `pgn-standard.js`: trivial zero-pad helper. Affects only
  in-process time-formatting; no IPC, no network.
- chess.html rebuild: pure bundle regeneration from chess.src/*.js.
- BUILDING.md / PRIVACY.md / README.md / NOTICE / 8 README.license /
  Manual (zh+en) / worklog.md: pure documentation.

All changes are confined to:
- `src/main/assets/chess.src/{game-logic,chess960,ai-bridge,pgn-standard,ui,ui-gameflow,ui-interactions}.js`
- `src/main/assets/chess.html` (rebuilt from chess.src/*.js)
- `BUILDING.md`, `README.md`, `NOTICE`, `PRIVACY.md`,
  `src/main/assets/chess.src/README.license`,
  `src/main/java/com/Regalia/README.license`,
  `src/main/assets/README.license`, `src/main/README.license`,
  `src/main/res/README.license`, `src/main/cpp/README.license`,
  `Manual/README.license`, `assets/README.license`,
  `worklog.md`, `Manual/Regalia-v1.2.3-manual-{zh,en}.html`

The Lichess Tablebase API remains the only network endpoint (unchanged since
v1.0.4). All other features remain fully offline.

## Round-35 changes (2026-07-20)

**No privacy-relevant changes.** This round is pure code-quality fix
(SonarCloud BUG + 2 MINOR code smells) + doc sync — no new permissions,
no new network endpoints, no new data collection, no changes to existing
data flows.

Specifically:
- StockfishNative `_lifecycleGeneration` AtomicInteger conversion
  (SonarCloud java:S3078): affects only in-process engine lifecycle
  concurrency semantics; no data leaves the device. The fix changes the
  field type from `volatile int` to `AtomicInteger` to make the `++`
  operation atomic — behavior is byte-for-byte equivalent.
- game-logic.js optional-chaining conversion (SonarCloud javascript:S6582
  ×2 sites): affects only in-process chess logic; no IPC, no network, no
  storage. The fix changes `!s||!s.board` → `!s?.board` and
  `!p||p.color!==winnerColor` → `p?.color!==winnerColor` — semantics
  verified equivalent.
- BUILDING.md H1 title addition + round-35 build notes: pure documentation.
- README.md/NOTICE/worklog.md/Manual round-35 entries: pure documentation.

All changes are confined to:
- `src/main/java/com/Regalia/StockfishNative.java`
- `src/main/assets/chess.src/game-logic.js`
- `src/main/assets/chess.html` (rebuilt from chess.src/*.js)
- `BUILDING.md`, `README.md`, `NOTICE`, `PRIVACY.md`,
  `src/main/assets/chess.src/README.license`,
  `src/main/java/com/Regalia/README.license`,
  `src/main/assets/README.license`, `src/main/README.license`,
  `src/main/res/README.license`, `src/main/cpp/README.license`,
  `Manual/README.license`, `assets/README.license`,
  `worklog.md`, `Manual/Regalia-v1.2.3-manual-{zh,en}.html`

The Lichess Tablebase API remains the only network endpoint (unchanged since
v1.0.4). All other features remain fully offline.

## Round-34 changes (2026-07-20)

**No privacy-relevant changes.** This round is pure bug-fix (Gitar
Changes Requested regression + CodeRabbit Major race fix) + doc cleanup
— no new permissions, no new network endpoints, no new data collection.

Specifically:
- StockfishNative shutdown race closure: affects only in-process engine
  lifecycle; no data leaves the device.
- MainActivity null-engine fallback fix: affects only in-process engine
  initialization retry logic; no IPC, no network, no storage.
- README.md/NOTICE/README.license/worklog.md: pure documentation.

All changes are confined to:
- `src/main/java/com/Regalia/{StockfishNative,MainActivity}.java`
- `README.md`, `NOTICE`, `src/main/java/com/Regalia/README.license`, `worklog.md`

## Round-33 changes (2026-07-20)

**No privacy-relevant changes.** This round is pure bug-fix + doc cleanup —
no new permissions, no new network endpoints, no new data collection, no
changes to existing data flows.

Specifically:
- StockfishNative shutdown() race fix + engineGoTimed timestamp capture:
  affects only in-process engine lifecycle; no data leaves the device.
- ChessWebViewClient isFinishing/isDestroyed check: affects only how
  external URLs are dispatched to the system browser; the URL itself is the
  only datum transmitted (unchanged from prior rounds).
- MainActivity stockfishEngine==null fallback + _stabilizationLock in
  onResume/onPause: affects only in-process state recovery; no IPC, no
  network, no storage.
- HapticManager Application Context normalization + cache timestamp=0 fix:
  affects only in-process haptic gating; no data leaves the device.
- NOTICE canonical GPL list update + Manual UI architecture diagram: pure
  documentation.

All changes are confined to:
- `src/main/java/com/Regalia/{StockfishNative,ChessWebViewClient,MainActivity,HapticManager}.java`
- `NOTICE` (canonical GPL list section only)
- `Manual/Regalia-v1.2.3-manual-{zh,en}.html` (UI architecture diagram + changelog)

The Lichess Tablebase API remains the only network endpoint (unchanged since
v1.0.4). All other features remain fully offline.

## Round-32 changes (2026-07-20)

**No privacy-relevant changes.** This round is pure bug-fix propagation +
comment cleanup — no new permissions, no new network endpoints, no new data
collection, no changes to existing data flows.

Specifically:
- StockfishNative + EngineHealthMonitor + ChessWebViewClient: switched
  interval-measurement timestamps from `System.currentTimeMillis()` to
  `SystemClock.elapsedRealtime()` (monotonic). Affects only in-process
  engine-health monitoring; no data leaves the device.
- state-store.js: header comment clarification (no code change).
- eco-data.js: extracted `_buildEcoLookups()` helper (refactor, no behavior
  change).
- pgn-standard.js: corrected a stale comment (no code change).
- MainActivity + StatsActivity + PermissionHelper + FileIoHelper: stale
  "API 21" / "Android 5.0" comments → "API 23" / "Android 6.0" to match
  minSdk=23. Comments only.

All changes are confined to:
- `src/main/assets/chess.src/{state-store,eco-data,pgn-standard}.js`
- `src/main/java/com/Regalia/{StockfishNative,EngineHealthMonitor,ChessWebViewClient,MainActivity,StatsActivity,PermissionHelper,FileIoHelper}.java`
- rebuilt `chess.html` (deterministic build from the .js modules above)

The Lichess Tablebase API remains the only network endpoint (unchanged since
v1.0.4). All other features remain fully offline.

## Round-31 changes (2026-07-20)

**No privacy-relevant changes.** This round is pure code-quality + stability
hardening — no new permissions, no new network endpoints, no new data
collection, no changes to existing data flows.

Specifically:
- `_evalOrMate` (ai-bridge.js): corrected mate===0 to return fallback eval
  instead of a -90000 sentinel. Affects in-app eval display only; no data
  leaves the device.
- `state-store.js`: dispatch/reset now deep-clone once instead of twice
  (pure performance optimization; same data, same external behavior).
- `winnerLacksMatingMaterial` (game-logic.js): refactored into helpers to
  reduce cognitive complexity. Semantics byte-for-byte equivalent (14-test
  FIDE 6.9 suite passes).
- `_settingsImportGen` `|0` → `Math.trunc`: SonarCloud S8786 style fix,
  no behavioral change.
- HapticManager + StabilizationHelper: cache/throttle timestamps switched
  from `System.currentTimeMillis()` to `SystemClock.elapsedRealtime()`
  (monotonic). No new sensor access, no new data collected.
- MainActivity: `_isFallbackMode` flag + `_stabilizationLock` synchronization.
  Affects only in-process event routing; no IPC, no network, no storage.

All changes are confined to:
- `src/main/assets/chess.src/{ai-bridge,state-store,game-logic}.js`
- `src/main/java/com/Regalia/{HapticManager,StabilizationHelper,MainActivity}.java`
- rebuilt `chess.html` (deterministic build from the .js modules above)

The Lichess Tablebase API remains the only network endpoint (unchanged since
v1.0.4). All other features remain fully offline.

<!--
  Privacy Policy — Regalia
  Copyright (C) 2026 Regalia
  Licensed under GNU Affero General Public License v3 (AGPL v3)

  AI-GEN: AI assisted
  This document was AI-assisted and has been reviewed for AGPL v3 compliance.
-->
# Privacy Policy — Regalia

Regalia's core features — playing, analysing, the statistics page, PGN import/export and the PGN cache — work entirely offline. The app is **offline-first, not offline-only**: the optional Lichess endgame tablebase probe is the single feature that uses the network (see "Network-Dependent Features" below), and it is the only outbound request the app ever makes. This policy applies to the Regalia Android application (current version: **v1.2.4**, versionCode 10204).

## Data Collection

**Regalia collects no personal data.** The application:

- Does not collect, transmit, or store any personal information
- Does not require user registration or accounts
- Does not include advertising SDKs or analytics services
- Does not track user behavior or game history remotely

## Network Access

Regalia's core features work entirely offline. The only network-dependent feature is:

- **Syzygy Endgame Tablebase**: Queries the public Lichess Tablebase API (`tablebase.lichess.ovh`) for positions with 7 or fewer pieces. This is optional and automatically disabled when offline. Two trigger paths (v1.2.4 round-85, PR #64 review): (a) the explicit tablebase query button — sent only on user request; (b) the automatic endgame probe that runs before an AI move when the dispatch AI difficulty level is 7 — the EFFECTIVE level is 7 (the Elo limit is switched off — independent of the last explicitly selected level, so a later configuration change can re-enable it), or a just-selected level 7 is still awaiting its native settings callback (the stored Elo limit may still be on during that short window) — both automatic sub-cases require the native strength to be already KNOWN: while it is unhydrated a pending level 7 alone does not trigger the probe (and a hydration reset followed by a failed read leaves it unknown), and only once the strength is known does a pending level 7 satisfy the condition — the position has 7 or fewer pieces and the position is not already in the local tablebase cache — this path sends the current position's FEN without a separate user action (a cache hit makes no network request; entering the endgame with an effective level of 7 effectively opts into it). No personal data is sent in these queries — only chess position data (FEN
  strings). All network traffic is forced over HTTPS by
  `network_security_config.xml` (cleartext traffic blocked entirely;
  `usesCleartextTraffic="false"` covers API 23). The tablebase host is
  additionally certificate-pinned by the platform pin-set to the Let's
  Encrypt E7/ISRG X1/X2 SPKI hashes, which Android honours from API 24
  in RELEASE builds and which expires on 2028-12-31 — after that date, and
  on API 23 today, the device's own trusted CA store decides. DEBUG builds
  also trust user-added CAs via `<debug-overrides>` with `overridePins` at
  its default `true`, so a chain validated by a system or user CA skips the
  pin-set. (`TlsSecurityHelper.java` is
  an advisory reference class — its pins mirror the config for
  static-analysis documentation; it performs no runtime enforcement.)
- **External hyperlinks (v1.0.4 Rev27+)**: When the user taps a hyperlink in the About dialog (e.g. the GitHub source code link, AGPL v3 / GPL v3 license links) or anywhere else in the app, the URL is handed to the system default browser via `Intent.ACTION_VIEW`. Regalia itself does not make any HTTP request — the browser app handles the URL fetch. Only http(s) URLs are allowed; other schemes are silently rejected. No Regalia data is sent to the browser; the URL itself is the only datum transmitted.

All other features, including AI gameplay, review analysis, PGN import/export, and engine configuration, work without any network connection.

**Content Security Policy (verified round-48):** both WebView pages enforce a
CSP meta policy. The main page (`chess.html`) uses `default-src 'none'` with
`connect-src https://tablebase.lichess.ovh` with img-src data: blob: — the tablebase API is the only
permitted network origin — plus `object-src 'none'`, `form-action 'none'` and
`base-uri 'self'`. The statistics page (`stats.html`) uses
`connect-src 'none'` — it cannot make any network request at all.

## Local Data

Game data (board positions, move records, engine settings, PGN cache entries, eval cache) is stored locally on the device using browser localStorage, Android SharedPreferences, and app-private files.

**Clipboard:** read only on explicit user action (paste PGN / paste FEN);
written only on explicit user action (copy FEN / copy PGN) or as an
explicit, toast-announced fallback when a statistics-page payload exceeds
the Binder transfer budget. Clipboard content never leaves the device. The on-device storage locations are:

- `/data/data/com.Regalia/app_webview/Local Storage/` — WebView localStorage (may be wiped by aggressive OEM memory managers like Xiaomi HyperOS 3)
- `/data/data/com.Regalia/shared_prefs/RegaliaEngine.xml` — SharedPreferences (engine settings, language preference, persistent kv_* fallback store)
- `/data/data/com.Regalia/files/eval_cache.json` — Eval cache (per-move Stockfish evaluations for review mode, v1.0.4 Rev20+)
- `/data/data/com.Regalia/files/pgn_cache/<name>.pgn` — PGN cache entries (saved via 📚 PGN Cache Manager)
- `/data/data/com.Regalia/files/pgn_cache/<name>.tags.json` — Tag files for PGN cache entries (v1.0.4 Rev20+)

### v1.0.4 Rev28: Stats↔main PGN sync

The stats page (`StatsActivity`) and the main/review page (`MainActivity`) now synchronize PGN data bidirectionally:

- **Entering stats page**: `openStatsPage()` always rebuilds the PGN from the current `moveRecords` and passes it to the stats page via the Intent extra `statsPayload`. No PGN data leaves the device.
- **Returning from stats page**: If the user imported a PGN on the stats page and tapped "Yes" on the "🗃️ Import PGN to game?" dialog, the imported PGN text is stashed in a static volatile field `StatsActivity.importedPGNOnStats` (in-memory only, never written to disk) and read by `MainActivity.onResume()` (one-shot — cleared immediately after read). The PGN is then imported into the main game via `importPGN()`. If the user tapped "No" or "Cancel", no data crosses the activity boundary.

This data:

- Never leaves the device
- Can be cleared by uninstalling the app or clearing app data
- Is not shared with any third party
- The PGN cache entries contain only chess game records (PGN format) — no personal or device-identifying information. They are never uploaded.
- The eval cache (`eval_cache.json`) contains per-move Stockfish evaluation scores (centipawn values, mate distances, search depths, WDL probabilities) keyed by review step index. It contains no personal or position-identifying information beyond the chess evaluation data itself. (v1.0.7+: capped at 2000 entries via LRU eviction — the currently-viewed step is never evicted; eviction order is preserved across app restarts.) Since v1.2.4 the cache record and the separate key `Regalia_reviewEvalCacheGame` also carry a per-game identity token — a hash of the starting position plus one hash per move — used only to detect that cached evaluations belong to the current game: a different starting position purges the cache, a different move list keeps the common prefix and drops only the entries after the first divergence. The token is derived from the game's own moves; it contains no personal or device-identifying information and never leaves the device.
- The tag files contain user-defined tag strings (e.g., "opening", "tactics") for organizing PGN cache entries. They contain no personal or device-identifying information.

### v1.2.3 round-30: First-principles per-file review + robustness/perf optimizations (pure code change)

The v1.2.3 round-30 change (2026.7.19) is a continuation of the per-file, per-line first-principles review (3 parallel review agents covering all 11 JS modules + 19 Java files + C++/build configs). 20 actionable findings identified; 18 implemented (2 deferred — `_escapeHTML` wrapper kept for backward compatibility, `JsBridgeGateway.isSafeFileName` `..` check kept as defense-in-depth). All changes are semantics-preserving or pure robustness/perf improvements; no behavior change for valid inputs. Fixes span: (1) FIDE 6.9 K+B+B same-color gap in `winnerLacksMatingMaterial`; (2) MediaStore SQL LIKE wildcard injection in `FileIoHelper.addMediaStoreResults`; (3) `StatsActivity.loadAssetAsBase64` missing path-traversal check; (4) `EngineConfigHelper.detectBigCoreCount` BogoMIPS overwriting CPU max MHz; (5) MainActivity `stabilizationHelper`/`stabilizationEnabled` declared `volatile`; (6) `MainActivity.scheduleInitRetry` shows fallback UI after retries exhausted; (7) `StockfishNative.engineGoDepth` clamps depth to `[1, 60]`; (8) `state-store._notifyListeners` deep-clones the state snapshot handed to listeners; (9) `_savePGNYes` / `_makeLoadingClickable` polling now bounded; (10) `onSettingsImported` safety-net setTimeouts use a generation token; (11) `_requestBatchEval` not-ready branch no longer spins; (12) `_updateCtrlInfoPanel` uses `getElementById` instead of O(cards) text-scan; (13) `HapticManager.isHapticEnabled` caches the system setting for 5s; (14) `PgnCacheManager.sanitizeName` uses pre-compiled Patterns; (15) `_tbCache` LRU refresh saves one Map lookup; (16) `_parsePGN` brace-comment loop pre-checks; (17) `showToast` tracks the inner removal timer; (18) dead state / duplicated logic / dead API removed. **No new permissions, no new network access, no new data collection.** This is a pure code-organization + bug-fix + robustness + performance round.

### v1.2.3 round-29: PR #52 SonarCloud + CodeRabbit review fixes (pure code change)

The v1.2.3 round-29 change (2026.7.19) processes the PR #52 review reports (`SonarCloud_PR52_Issues_Summary.docx` + `PR52_Unresolved_Issues_Optimization.docx`). Every claimed issue was verified against the actual source — 14 real defects fixed, 6 false positives identified and skipped (with rationale documented in `README.md` round-29 entry and `worklog.md`). Fixes span: (1) new `winnerLacksMatingMaterial` function for proper FIDE 6.9 timeout-draw (asymmetric case); (2) `_restoreClocks` no longer calls `initGameClocks()` (which was overwriting restored clock values — Undo/Redo clock restoration regression fix); (3) `README.md` removed public signing-key credentials from round-13 release notes; (4) 49 AGPL v3 → GPL v3 license-tag corrections across NOTICE + 5 README.license files for 4 DroidFish-derived files (tablebase.js, stats.html, worker-pool.js, JsBridgeGateway.java); (5) SonarCloud code-quality cleanups (S8786 PGN regex canonicalization at 5 sites, S6582 optional chaining at 6 sites, S3358 nested ternary at 2 sites, S3504 var→const at 4 sites, S1481 dead local removal, S6551 toString fallback, S7780/S7781 String.raw + replaceAll); (6) documentation sync (permission list, manual toolbar description, res/README.license xml/ summary, worklog PDF count). **No new permissions, no new network access, no new data collection.** This is a pure code-organization + bug-fix + documentation round.

### v1.2.3 round-28: Undo/Redo clock restoration audit + baseSec completeness (pure code change)

The v1.2.3 round-28 change (2026.7.19) audits the Undo/Redo clock restoration feature requested by the user. The feature was already implemented in round-23 (Q3 fix) via `_snapshotClocks`/`_restoreClocks` helpers — a full round-trip verification confirms it works correctly (Undo records remaining time, Redo restores it). The only code change is adding `baseSec` to the clock snapshot for completeness (was missing — only affected PGN `[TimeControl]` tag which reads `gameClocks.baseSec`, but the existing value was retained so no bug). Also performed a first-principles review of all clock-related code (`recordMoveEnd`, `_tickGameClock`, `_restoreClocks`, `_redoStack` push timing) — all confirmed correct. **No new permissions, no new network access, no new data collection.** This is a pure code-completeness + audit round.

### v1.2.3 round-27: First-principles review + manual mockup fix (pure code change)

The v1.2.3 round-27 change (2026.7.19) is a first-principles review continuation. Verified i18n completeness (all 480+ keys have both zh and en values — no gaps). Fixed a misleading comment in `_onGameClockExpired` about `isDeadPosition` semantics. Removed a redundant `timeout` draw branch in `_deriveGameResult` (unreachable — the fallback already handles it). Fixed the cache-manager mockup in both zh and en manuals: removed the 📥 (import) button elements that were removed from the actual UI in v1.0.4 Rev24 but never removed from the mockup; updated text descriptions from "three buttons" to "two buttons". Updated the README.md directory tree with current file sizes (ui.js 6,791 lines, HapticManager.java 471 lines). **No new permissions, no new network access, no new data collection.** This is a pure code-comment + redundancy + documentation-accuracy round.

### v1.2.3 round-26: PGN Termination/comment配套修复 for FIDE 6.9 timeout draw (pure code change)

The v1.2.3 round-26 change (2026.7.19) is a follow-up to round-25's FIDE 6.9 timeout insufficient-material draw feature. The round-25 fix correctly set the game-over status to `draw_insufficient` with `_timeoutWinnerColor=null` for the draw case, but the PGN export side still treated all `timeout` statuses as "Time forfeit". This round closes that gap: `_buildTerminationTag` now distinguishes timeout-win from timeout-draw; the last-move `{}` comment appends the new `pgn_timeout_draw_insufficient` i18n string for the draw case; `_deriveGameResult` has explicit draw_* status branches; and Termination tags were added for all terminal statuses (stalemate, 50-move, 75-move, threefold, fivefold, dead position, checkmate) that were previously missing them. New i18n key: `pgn_timeout_draw_insufficient` (zh/en). **No new permissions, no new network access, no new data collection.** This is a pure PGN-export correctness fix.

### v1.2.3 round-25: SonarCloud S6582/S3358 style cleanup + FIDE 6.9 timeout draw (pure code change)

The v1.2.3 round-25 change (2026.7.19) continues the SonarCloud style-cleanup backlog and closes a feature gap in timeout adjudication. A Python script mechanically converted 174 lines of `x && x.prop` patterns to optional chaining `x?.prop` across 8 JS files (semantically identical — only same-identifier `&&` chains converted; typeof guards and method-call chains skipped). 4 high-value nested ternaries were manually flattened to if/else chains for readability (one also fixes a latent falsy-0 bug where `mate=0` fell through to the wrong branch). The FIDE 6.9 timeout insufficient-material draw feature was added: `_onGameClockExpired` now calls `isDeadPosition(gameState)` before declaring the winner; if the position is a dead position (K vs K, K+minor vs K, K+B vs K+B same-color, K+B+B same-color vs K), the game is drawn by insufficient material instead of won on time. The clock-undo feature (round-23 Q3) was re-verified as complete. **No new permissions, no new network access, no new data collection.** The AndroidManifest, the Stockfish engine binary, the Lichess tablebase API surface, and the TLS pinning configuration are all unchanged. This is a pure code-style + feature-completeness round.

### v1.2.3 round-24: God Function split + StatsActivity license label fix (pure code change)

The v1.2.3 round-24 change (2026.7.19) continues the God Function refactoring identified in round-23. Two large ui.js functions were split into smaller, focused helpers: `_renderReviewMode` (552 → 357 lines, -35%) extracted 8 helper functions + 1 module-level const; `_reviewAnalyzeAdvance` (218 → 171 lines, -22%) extracted 2 helpers (one eliminating S1192 code duplication). `_resetGameUIState` (231 lines) was analyzed and left unchanged — it's a flat sequence of typeof guards with low cognitive complexity. Additionally, 12 historical changelog entries in `README.license` (java/com/Regalia) that incorrectly labelled `StatsActivity.java` as "AGPL v3" were corrected to "GPL v3" to match the file header (no source code change — the classification was always GPL v3). **No new permissions, no new network access, no new data collection.** The AndroidManifest, the Stockfish engine binary, the Lichess tablebase API surface, and the TLS pinning configuration are all unchanged. This is a pure code-organization + license-metadata round.

### v1.2.3 round-23: PR #51 CodeRabbit review fixes + SonarCloud triage (pure code change)

The v1.2.3 round-23 change (2026.7.19) systematically processes the 18 remaining CodeRabbit review items from PR #51 plus the SonarCloud 931-issue code-smell report (both PDFs are AI-generated; every item was verified against the actual source before any change). 16 of the 18 PR51 items are real defects and have been fixed (Q1, Q2, Q3, Q4, Q5, Q6, Q7, Q9, Q10, Q11, Q12, Q13, Q14, Q16, Q17, Q18); 2 are false positives (Q15 — assets/README.license has no v1.2.1 manual references; Q8 — worker-pool.js's headerRe was already quote-aware). The fixes touch `HapticManager.java` (PWLE reflection removed, replaced by the public `VibrationEffect.createWaveform` API), `ui.js` / `ui-interactions.js` / `ui-gameflow.js` / `ai-bridge.js` / `tablebase.js` (PR51 functional fixes), `stats.html` (PGN tag-strip regex quote-awareness + JSON-in-HTML `<` encoding), `AndroidManifest.xml` (comment fix only — signal #2 not #1), `README.license` (license label corrections), `NOTICE`, `BUILDING.md`, `README.md`, the bilingual manuals (round-23 changelog entries), and the rebuilt `chess.html`. **No new permissions, no new network access, no new data collection.** The AndroidManifest's permission list is unchanged (INTERNET, WAKE_LOCK, VIBRATE, WRITE_EXTERNAL_STORAGE (maxSdk 28), READ_EXTERNAL_STORAGE (maxSdk 32), FOREGROUND_SERVICE, FOREGROUND_SERVICE_SPECIAL_USE, POST_NOTIFICATIONS) — round-23 only corrects a comment inside the existing `<queries>` block. The Stockfish engine binary, the Lichess tablebase API surface, and the TLS pinning configuration are all unchanged.

### v1.2.3 round-22: eval bar perspective fix (pure code change)

The v1.2.3 round-22 change (2026.7.18) fixes a user-reported bug where the
evaluation bar's advantage/disadvantage "report" (emoji + description, the
eval-delta colour, and the W/D/L labels) sometimes contradicted the player's
stance when the player played Black. Four fixes in `ui.js` / `ai-bridge.js`:
(1) the timeout/resign game-over score is now White-POV (`+∞` = White wins) to
agree with the emoji, instead of player-POV; (2) the in-app W/D/L labels are
now player-perspective ("W" = the player's win) — the PGN export stays
White-POV; (3) the eval-delta good/bad colour is now player-perspective (the
displayed numeric delta stays White-POV to match the adjacent score); (4) a
missing `total>0` guard was added to the review eval-bar WDL to prevent a
`NaN%` display if the engine ever emits `wdl 0 0 0`. **No new permissions, no
new network access, no new data collection — pure code-organization /
display-perspective fixes.**

### v1.2.3 round-21: edge-case fix (per-color gated king signal)

The v1.2.3 round-21 change (2026.7.17) fixes a user-reported edge case in the round-20 FEN-import Chess960 detection: the king-position signal in `_needsShredderFEN` is now gated per color with that color's own castling rights, so a fully legal standard position where the opponent's king has wandered off the e-file is no longer mislabeled as Chess960. **No new permissions, no new network access, no new data collection.** (Environment note: the build sandbox was reset this round; the toolchain was re-downloaded and the release signing key regenerated and backed up — the APK certificate fingerprint differs from previous rounds.)

Version: `versionCode=123`, `versionName="1.2.3"` (unchanged — same version, fix round).

### v1.2.3 round-20: 4 known leftovers resolved + hint relocation

The v1.2.3 round-20 change (2026.7.17) resolves the four documented known leftovers (castling designated-rook-file disambiguation, Chess960 detection on FEN import, removal of the unreachable DIRTY_* incremental-render subsystem, cached PWLE haptics probe), applies the actionable items of a third external review report (PGN regex hardening, Number.parseFloat, replaceAll), and relocates the batch-analysis hint to a right-aligned span inside the "Analyze All" button. **No new permissions, no new network access, no new data collection, no changes to how data is stored or transmitted.** All changes are pure client-side logic/refactors; the haptics change only reduces redundant reflection calls against local OS APIs.

Version: `versionCode=123`, `versionName="1.2.3"` (unchanged — same version, hardening round).

### v1.2.3 round-19: 2 bilingual UX hints + log-injection fix

The v1.2.3 round-19 change (2026.7.17) adds two user-requested UI hints (a one-time startup Toast "long-press the board toggles board stabilization", and a "batch analysis in progress — long-press a move to prioritize it" line under the review eval bar while analyze-all runs) and fixes the single non-false-positive finding of two external review reports (gitar-bot / SonarCloud java:S5443: CR/LF in a rejected UCI command is now escaped before being written to logcat). **No new permissions, no new network access, no new data collection, no changes to how data is stored or transmitted.** The hints are pure client-side UI text rendered from existing state; the log-injection fix only changes how a blocked UCI command is displayed in local logcat.

Version: `versionCode=123`, `versionName="1.2.3"` (unchanged — same version, feature + fix round).

### v1.2.3 round-18: Chess960 PGN [FEN] fix + 7-agent review (ACCESS_NETWORK_STATE removed)

The v1.2.3 round-18 change (2026.7.17) is a bug-fix + review round: the main bug fix (a newly started Chess960 game's PGN recorded the *current* position in its `[FEN]` tag instead of the *initial* position) plus the non-false-positive findings of a 7-agent line-by-line review. **One permission was REMOVED: `ACCESS_NETWORK_STATE`** — a whole-codebase audit confirmed zero usage (no `ConnectivityManager`/`NetworkCallback`/`navigator.onLine` anywhere; the WebView queries network state in its own process), so the manifest declaration was dropped per permission minimization. **No new permissions, no new network access, no new data collection, no changes to how data is stored or transmitted.** The remaining changes are internal correctness/robustness fixes (PGN building, review/analysis state cleanup, PGN/regex parsing fixes, fsync on PGN cache save, CSP/CSS cleanup) with zero privacy impact.

Version: `versionCode=123`, `versionName="1.2.3"` (unchanged — same version, bug-fix round).

### v1.2.3 round-17: SonarCloud cleanup + God Class refactor (HapticManager / ui split)

The v1.2.3 round-17 change (2026.7.17) is a pure code-quality and code-organization change: SonarCloud-driven cleanups (`Number.*` conversions, arrow functions, `catch (Exception)` narrowing, `dataset`, `Math.trunc`, `replaceAll`, regex simplification) and a God Class refactor extracting `HapticManager.java` from StockfishNative.java plus `ui-gameflow.js` / `ui-interactions.js` from ui.js. **No new permissions, no new network access, no new data collection, no changes to how data is stored or transmitted.** All extracted code runs with the same privileges and data access as before; the JS↔Java bridge API surface is unchanged (thin `@JavascriptInterface` delegates).

Version: `versionCode=123`, `versionName="1.2.3"` (unchanged — same version, quality/refactor round).

### v1.2.0 Phase 82+++: renderInternal AI/player/info bars extraction

The v1.2.0 Phase 82+++ change (2026.7.12) extracts 3 more rendering blocks from `renderInternal()` into dedicated functions: `_renderAIBar(h, oppC)`, `_renderPlayerBar(h)`, and `_renderInfoBars(h)`. `renderInternal()` was further reduced from 476 to 359 lines. This is a pure code-organization change — **no new permissions, no new network access, no new data collection, no changes to how data is stored or transmitted**. All extracted functions use global state only (with `oppC` passed as a parameter where needed); the `h` string concatenation pattern is preserved.

Version: `versionCode=120`, `versionName="1.2.0"` (unchanged — same version, deeper refactor).

### v1.2.0 Phase 82++: renderInternal main-board extraction

The v1.2.0 Phase 82++ change (2026.7.12) extracts 4 more rendering blocks from `renderInternal()` into dedicated functions: `_renderHeader()`, `_renderBoardGrid(h, flip, cm)`, `_renderSetupPanel(h)`, and `_renderSidePanel(h, infoSq, infoCtrl, oppC)`. `renderInternal()` was further reduced from 619 to 476 lines. This is a pure code-organization change — **no new permissions, no new network access, no new data collection, no changes to how data is stored or transmitted**. All extracted functions use global state only (with `flip`, `cm`, `infoSq`, `infoCtrl`, `oppC` passed as parameters where needed); the `h` string concatenation pattern is preserved.

Version: `versionCode=120`, `versionName="1.2.0"` (unchanged — same version, deeper refactor).

### v1.2.0 Phase 82+: renderInternal review mode extraction

The v1.2.0 Phase 82+ change (2026.7.12) extracts the entire review-mode rendering block from `renderInternal()` (615 lines) into a new `_renderReviewMode(h)` function. `renderInternal()` was further reduced from 1,224 to 619 lines. The block renders the complete review-mode overlay (board, eval bar, slider, chart, nav buttons, analyze button). This is a pure code-organization change — **no new permissions, no new network access, no new data collection, no changes to how data is stored or transmitted**. The extracted function uses global state only; the `h` string concatenation pattern is preserved. The early-return path (invalid review state) is handled via a `{h, done}` return value so the caller can skip stale-DOM scroll-save/restore logic.

Version: `versionCode=120`, `versionName="1.2.0"` (unchanged — same version, deeper refactor).

### v1.2.0 Phase 81-83: Deep refactor continuation (EngineConfigHelper + renderInternal split + review board fix)

The v1.2.0 Phase 81-83 changes (2026.7.11) continue the architecture refactor. `StockfishNative.java` was further reduced from 4,492 to 4,245 lines by extracting engine configuration methods into a new `EngineConfigHelper.java` (13th helper class). `renderInternal()` in `ui.js` was reduced from 1,365 to 1,224 lines by extracting 8 modal dialog blocks into `_renderDialogs(h)`. The review board display regression (Phase 77's flex-layout coordinate labels breaking the CSS Grid) was fixed. This is a pure code-organization + bug-fix change — **no new permissions, no new network access, no new data collection, no changes to how data is stored or transmitted**. Specifically:

- **Engine configuration methods** (`setAutoConfig`, `detectHardwareAndConfigure`, `applySettings`, `setEngineThreads`, `setEngineHash`, `setEngineMoveOverhead`, `setEngineMultiPV`, `setEnginePonder`, `setEngineShowWDL`, `setEngineSkillLevel`, `setEngineLimitElo`, `setElo`, `setGameDifficulty`, `forceFullStrength`, `syncGameDifficulty`, etc.) moved from `StockfishNative.java` to `EngineConfigHelper.java`. Logic unchanged — all range capping (threads ≤ 2×CPU cores, hash ≤ 50% JVM heap, moveOverhead ≤ 1000ms, multiPV ≤ 8, skillLevel 0-20, elo 500-3500) and big.LITTLE hardware detection are preserved. All `@JavascriptInterface` method signatures on `StockfishNative` are preserved as thin delegates.
- **Modal dialog rendering** (new game, engine config, resign confirm, about, import, promotion, save PGN, PGN cache manager) extracted from `renderInternal()` into `_renderDialogs(h)`. Logic unchanged — the `h` string concatenation pattern is preserved.
- **Review board coordinate label fix** (Phase 83): The Phase 77 flex-layout label wrappers inside `.bgrid` (CSS Grid) broke the 64-cell grid layout. Fixed by moving labels to `position:absolute` siblings of `.bgrid`. This is a pure visual/layout fix — no data implications.

Version: `versionCode=120`, `versionName="1.2.0"` (unchanged — same version, deeper refactor).

### v1.2.0 Phase 73-80: Architecture refactor (God Module split)

The v1.2.0 architecture refactor (2026.7.11) restructured the codebase to reduce technical debt. `StockfishNative.java` was split into 11 manager/helper classes, and `ui.js` was split into 4 JS modules + `_computeAndCacheVisualAnnotations` was decomposed into 4 sub-functions + `_buildEvalTrendSVG` was decomposed into 6 sub-functions. This is a pure code-organization change — **no new permissions, no new network access, no new data collection, no changes to how data is stored or transmitted**. Specifically:

- **File I/O operations** (`writeTextFile`, `readTextFile`, `listFiles`, `loadAssetAsBase64`, etc.) moved from `StockfishNative.java` to `FileIoHelper.java`. The `loadAssetAsBase64` method gained a `..` path-traversal check (defense-in-depth; the only existing call site uses a literal `'AGPLv3_Logo.svg'` which is unaffected).
- **Permission checks** (`hasStoragePermission`, `requestStoragePermission`, `hasNotificationPermission`, `requestNotificationPermission`) moved to `PermissionHelper.java`. Logic unchanged.
- **Haptic feedback** moved to `HapticHelper.java`. Logic unchanged.
- **SAF file picker operations** (export settings/PGN, import settings/PGN, cancel pending export) moved to `SafPickerHelper.java`. Logic unchanged — the PGN import 5000-line truncation guard and control-character sanitization are preserved.
- **Engine settings query/export/import** (`getEngineInfo`, `getEngineSettings`, `exportSettings`, `exportEngineSettings`, `importSettings`, `importEngineSettings`) moved to `EngineSettingsHelper.java`. Logic unchanged — the Phase 71 range capping (threads ≤ 2×CPU cores, hash ≤ 50% JVM heap, moveOverhead ≤ 1000ms) and autoConfig-override-on-explicit-import behavior are preserved.
- **PGN cache CRUD** moved to `PgnCacheManager.java`. Logic unchanged.
- **MessageBus.java** and **state-store.js** are new infrastructure for unified JS↔Java communication and global state management. They process only in-memory game state (board positions, move lists, UI preferences) — no personal data, no network access.
- **Review board coordinate labels** (Phase 77): Added left 1-8 rank labels, top a-h file labels, and per-square coordinate labels to the review-mode board. This is a pure visual enhancement — no data implications.

Version: `versionCode=120`, `versionName="1.2.0"`.

### v1.2.0 Phase 72: review analyze-all "false completion" bug fix

The Phase 72 change (2026.7.12) is a pure bug fix in `_reviewAnalyzeAdvance` (ui.js) — the review-mode "Analyze All" batch completion check. No new permissions, no new network access, no new data collection, no changes to how data is stored or transmitted. The fix only affects the in-memory `_reviewEvalCache` scan logic (when to stop the batch and report completion). Version unchanged: `versionCode=120`, `versionName="1.1.2"`.

### v1.2.0 Phase 71: CSP relaxation + XSS hardening on stats page

The stats page (`stats.html`) Content-Security-Policy was relaxed from a fixed SHA-256 hash to `'unsafe-inline'` (Phase 71, 2026.7.11) to unblock the 23 inline `onclick` event handlers used for move selection (the previous hash-based policy silently blocked them per CSP Level 2+). This is safe because:

- `stats.html` is a local asset (`file:///android_asset/`) with no externally injected content.
- All JavaScript in `stats.html` is inlined — no external script loading.
- The `connect-src 'none'` directive remains, preventing any network fetch from the stats page.
- As defense-in-depth, all unrecognized movetext/variation-text/notation characters are now HTML-escaped via `_escFEN` before insertion into `innerHTML`, neutralizing any `<img onerror>`, `<script>`, or similar payload that might be present in a user-pasted PGN. No user data leaves the device — the hardening is purely a local-rendering safety measure.

No new permissions, no new network access, no new data collection. Version unchanged: `versionCode=120`, `versionName="1.1.2"`.

### v1.2.1 fourth-pass: Round-4 cleanup — dead-code purge (2026.7.13)

The v1.2.1 fourth-pass refinement (2026.7.13) is a first-principles cleanup that reverts the third-pass "unused-file activation" round (above) and slimms two manager classes. **No new permissions, no new network access, no new data collection, no changes to how data is stored or transmitted.** Specifically:

- **Deleted 7 files** (3 Java + 4 JS): `MessageBus.java` / `UciProtocolHandler.java` / `EngineConfigManager.java` / `ui-audio.js` / `ui-board.js` / `ui-review.js` / `ui-toolbar.js`. These were Phase-73/74 extracts that duplicated inline logic in `StockfishNative.java` / `ui.js` / `ai-bridge.js` with subtly different conventions (rank order, move taxonomy, audio state, ELO ranges). The third-pass "activation" wired them in via `typeof` guards and `try-catch` wrappers, but the activation was "for activation's sake" — no user-facing feature depended on them, and several introduced semantic-drift risks.
- **Slimmed 2 files**: `EngineHealthMonitor.java` (208 → 85 lines) and `EngineProcessManager.java` (489 → 111 lines). The deleted methods (heartbeat thread, zombie detection, `extractEngineFromApk`, `startProcess`, etc.) were all dead code — `StockfishNative` keeps its own inline copies for direct field access.
- **TlsSecurityHelper.validatePin retained**: The actual SPKI SHA-256 pin validation implemented in the third pass is KEPT (it was a real security improvement; only the dead-code activation was reverted).
- **Bug fix retained and propagated**: `StockfishNative.extractEngineFromApk` (inline) now guards against `ZipEntry.getSize() == -1` — the same fix that had been applied only to the now-deleted `EngineProcessManager.extractEngineFromApk` copy.

No user data is collected, stored, or transmitted by any of these changes. The cleanup reduces the codebase by ~1,300 lines and eliminates 7 dead modules.

Version: `versionCode=121`, `versionName="1.2.1"` (unchanged — same-version refinement).

### v1.2.1 fifth-pass: Round-5 review — line-by-line audit of remaining 28 files (2026.7.13)

The v1.2.1 fifth-pass refinement (2026.7.13) is a first-principles line-by-line audit of all remaining 19 Java files + 9 JS files. **No new permissions, no new network access, no new data collection, no changes to how data is stored or transmitted.** Specifically:

- **Removed 2 unused imports**: `ChessApp.java` and `ChessWebViewClient.java` each had a leftover `import android.os.Build;` that was never referenced after earlier refactors. Pure dead-code removal — no behavioral change.
- **Bug fix**: `EngineSettingsHelper.importSettings` — the `engine.elo` case used a 1-3200 range, inconsistent with `EngineConfigHelper`'s canonical 500-3500 range. Importing a value like 400 would pass the 1-3200 check, then be silently re-clamped to 500 on the next `setEngineLimitElo` call. Fixed to `Math.max(500, Math.min(3500, ...))`. **No user data is transmitted** — the fix only affects local ELO validation on settings import.
- **Verified clean**: All other 16 Java files and all 9 JS files were audited line-by-line. No dead code, no inconsistent ranges, no leftover debug statements, no references to deleted symbols, no `debugger;` statements, no `TODO`/`FIXME`/`HACK` markers.

No user data is collected, stored, or transmitted by any of these changes.

Version: `versionCode=121`, `versionName="1.2.1"` (unchanged — same-version refinement).

### v1.2.1 sixth-pass: Round-6 review — stats page visual annotation bug fix (2026.7.13)

The v1.2.1 sixth-pass refinement (2026.7.13) fixes a user-reported bug where the statistics page's visual annotations section was silently hidden for all newly-played games. **No new permissions, no new network access, no new data collection, no changes to how data is stored or transmitted.** Specifically:

- **Bug fix**: `openStatsPage()` (ai-bridge.js) now sends a `visualAnnotations` field in the payload to the stats page, containing all visual annotation cache entries (both imported and auto-generated). The stats page uses this field as the primary data source instead of scanning the PGN text (which only contained imported annotations per the Phase 62 design). **No user data is transmitted** — the visual annotations are computed locally from the board state and were already displayed in the review board; this fix merely makes them visible in the stats page too.

No user data is collected, stored, or transmitted by this change.

Version: `versionCode=121`, `versionName="1.2.1"` (unchanged — same-version refinement).

### v1.2.1: Hardening + bug-fix revision (same version line)

The v1.2.1 release (2026.7.13) is a hardening + bug-fix revision. **No new permissions, no new network access, no new data collection, no changes to how data is stored or transmitted.** Specifically:

- **JsBridgeGateway sandbox path check hardened**: `isPathInSandbox()` now requires a trailing `File.separator` before `startsWith`, closing a theoretical directory-traversal where `/data/data/com.Regalia/files_evil/x` could pass the `filesDir` check. No file ever left the sandbox in practice — the fix is defense-in-depth.
- **SAF persistable URI permission grants removed**: One-shot PGN/settings import/export operations no longer call `takePersistableUriPermission`. The transient `FLAG_GRANT_READ/WRITE_URI_PERMISSION` from the SAF picker Intent is sufficient and no longer consumes the 512-grant cap. **No data leaves the device; the change reduces standing app privileges.**
- **PGN cache name input validation**: The `prompt()` for PGN cache name now enforces a 60-character length cap and rejects filesystem-dangerous characters (`/ \ : * ? " < > |` and control characters), matching the existing validation in `_renameHumanPlayer`.
- **Engine thread-death detection**: `ChessApp`'s `UncaughtExceptionHandler` now sets a static flag via `StockfishNative.markEngineThreadDead(threadName)` when an `SF-*` engine thread dies. The heartbeat monitors this flag and triggers `recoverEngine()` — previously, a dead reader thread could leave the engine process alive but unresponsive, manifesting as a 15–30s silent hang. **No data is collected or transmitted** — the flag is in-memory only and reset on successful engine restart.
- **`_restartInProgress` stale-detection**: `recoverEngine()` and `restartEngine()` now reset the restart lock if it has been stuck for >30s (e.g., the inner executor task was silently discarded by `shutdownNow()`). Pure reliability fix — no data implications.
- **`_discardingPonderBestmove` TOCTOU**: `stopAndWaitForBestmove()` and the bestmove reader thread now clear the discard flag in the early-return and latch-capture paths, preventing the flag from being stuck `true` and silently discarding the next legitimate bestmove (manifesting as "AI never moves"). Pure reliability fix.
- **Chess960 re-apply symmetry**: After an engine crash/recovery, `UCI_Chess960` is now re-applied as both `true` AND `false` based on `_pendingChess960` — previously only `true` was re-applied, so a user who switched from Chess960 back to standard chess could have `UCI_Chess960=true` erroneously retained after a crash.
- **eval-mode option leak fix**: `engineStop()` now calls `restoreGameplayOptions()` if it interrupts a `STATE_EVAL` search, preventing `Contempt=0` / `MultiPV=1` / `UCI_AnalyseMode=true` from leaking into the next gameplay search. Pure gameplay-correctness fix.
- **`sendSetOptionAndWait` newline hardening**: The `value` parameter is now stripped of `\r` / `\n` before concatenation into the UCI command, matching the parallel hardening applied to `UciProtocolHandler.setOptionAndWait` in v1.2.0. Prevents UCI command injection via a malicious option value.
- **Checkmate WDL inversion fix**: The fast-path WDL cache writes in `requestEngineEval` and `_requestBatchEval` now write `wdlW=1000` (not 0) when Black is checkmated, matching the White-POV swap in `onEngineEval`'s normal path. The eval bar and PGN `[%eval #N]` tags now display correct WDL percentages for mate positions.
- **`[%eval #N]` tag format fix**: `formatEvalAnnotation` now defaults `absMd` to 1 (matching `formatEvalTag`) when `mateDist=0` but `|eval|≥90000`, eliminating malformed `[%eval #+]` / `[%eval #-]` tags that some PGN readers reject.
- **`onBestMove` validation order**: UCI move parsing and piece-existence checks now run BEFORE clearing `isAIThinking` / `_aiSafetyTimerId` / `_aiRetryCount`, so an unparseable bestmove keeps the safety timer active for retry instead of leaving the AI in a "not thinking, no safety timer, but still AI's turn" deadlock.
- **CSS `font-family` entity fix**: The 5 `&#x27;` HTML entities inside `<style>` rules in `index.html.tpl` (which the HTML parser does NOT decode in raw-text mode) have been replaced with literal `'` characters. The chess pieces, review pieces, promotion buttons, setup buttons, and move-animation overlay now correctly use the documented `'DejaVu Sans','Noto Sans','Segoe UI Symbol'` font stack instead of falling back to the inherited font.
- **`StatsActivity.onDestroy` parity**: Added `webView.stopLoading()` as the first step of WebView teardown, matching `MainActivity.onDestroy` — prevents a SIGSEGV on certain OEM ROMs (HyperOS 3, MIUI) when the WebView dispatches a load callback to a destroyed native peer.
- **`HapticHelper` system-setting check**: The main-game haptic feedback now respects the system `HAPTIC_FEEDBACK_ENABLED` setting, matching `StatsActivity.performHaptic` — previously the main game vibrated even when the user had disabled system haptic feedback.
- **`EngineProcessManager.extractEngineFromApk` divide-by-zero guard**: `ZipEntry.getSize()` may return -1 (unknown size); the progress percentage calculation now falls back to a fixed 25% in that case instead of producing negative/incorrect values.

Version: `versionCode=121`, `versionName="1.2.1"`.

## Permissions

| Permission | Purpose | Required |
|-----------|---------|----------|
| INTERNET | Tablebase API queries | No (only for tablebase feature) |
| ~~ACCESS_NETWORK_STATE~~ | ~~Detect offline status~~ | Removed in v1.2.3 round-18 (zero usage in codebase) |
| WAKE_LOCK | Keep engine process alive during analysis | Yes (foreground service) |
| VIBRATE | Haptic feedback (personified per-piece haptics, v1.0.8+) | No |
| FOREGROUND_SERVICE | Engine stability notification | Yes (Android 14+) |
| FOREGROUND_SERVICE_SPECIAL_USE | Engine foreground service type (`specialUse`, Android 14+) | Yes (Android 14+) |
| POST_NOTIFICATIONS | Engine foreground service notification (Android 13+) | Yes (Android 13+, runtime-requested) |
| READ_EXTERNAL_STORAGE | PGN file import from shared storage (legacy, `maxSdkVersion=32`) | No (SAF used on Android 13+) |
| WRITE_EXTERNAL_STORAGE | PGN/settings file export to shared storage (legacy, `maxSdkVersion=28`) | No (SAF used on Android 9+) |

> **Note on sensors (v1.0.5+):** The board anti-shake feature (`StabilizationHelper.java`) reads the `TYPE_LINEAR_ACCELERATION` sensor for OIS-style translation compensation. This sensor does **not** require any Android permission and the raw motion data is **never** stored or transmitted — it is consumed in real time to apply a `transform: translate()` on the board element and discarded. No permission declaration is needed in the manifest for this sensor.

> **Note on the wake lock (v1.1.0 Phase 57+):** The `EngineService` foreground service acquires a partial wake lock with a **30-minute timeout** as a safety net. If the OEM silently kills the service and `onDestroy` never runs, the wake lock is released automatically after 30 minutes — preventing indefinite CPU wake on misbehaving OEM ROMs. The lock is acquired **once** in `onCreate()` with the 30-minute timeout and is **not** re-acquired by `onStartCommand`, so 30 minutes after acquisition the CPU may sleep again (wording corrected in round-43 per the round-42 42-4 comment fix — an earlier version of this note claimed longer sessions re-acquire the lock; they do not).

## Haptic Feedback (v1.0.8+)

v1.0.8 introduces personified haptic feedback — each of the six piece types (pawn, knight, bishop, rook, queen, king) plus castling and promotion has a dedicated vibration pattern. Haptics are:

- Triggered locally via `VibrationEffect.createPredefined` (API 31+) or
  `VibrationEffect.createWaveform` (API 26+, amplitude envelopes), with a
  deprecated-API one-shot fallback on older devices. (The experimental
  PWLE reflection path was removed in round-23; no Composition/PWLE API
  is used.)
- Controlled by the user's system haptic-feedback preference (`Settings → Sound & vibration → Haptic feedback`)
- Throttled per-event-type to avoid vibration fatigue
- Never recorded or transmitted — the vibration is the only output

## Engine Binary Integrity

The Stockfish 19 engine binary (`libstockfish.so`, arm64-v8a universal build) is shipped as a native ARM64 library inside the APK. On first launch, `StockfishNative.java` validates the binary:

- **ELF magic check** (first 4 bytes = `\x7fELF`) — guards against corrupted or non-ELF files.
- **Minimum-size check** (5 MB; lowered from 50 MB in round-44, A16) — the genuine Stockfish 19 binary is ~100 MB; truncated or stub files are rejected.
- **SHA-256 integrity check** (round-56, SEC-09/SEC-011; digest updated in round-65 for the sf_19 engine) — the known-good digest `ffd8fc2004d3d19f9fdab95d84c92709aea92e8d3af405eda0b281b23cf1daf8` is pinned in code as `EXPECTED_ENGINE_SHA256` and verified at runtime: **every fresh extraction is always hashed**, and a **cached copy is re-hashed on reuse only on rooted devices** (via `RootDetector`; on non-rooted devices the app-private `filesDir` copy can only have been written by our own process, so the ELF + size gate is sufficient and the ~100 MB re-hash is skipped as wasted work). All checks are purely local — no data leaves the device.

If any check fails, the engine refuses to start (a tampered/mismatched cached copy is deleted and falls through to a fresh, always-verified extraction) and reports the error to the user via the UI. The binary is never downloaded at runtime; it is statically embedded in the APK.

_History: this section was corrected in round-43 (it previously claimed a baked-in SHA-256 runtime check that the then-current code did not perform) and updated in round-56 when the runtime SHA-256 verification described above was actually wired in._

## v1.2.3 round-13 refinement (2026.7.16)

The round-13 refinement re-enabled CMake (resolving the round-12 build workaround) and applied a comprehensive first-principles per-file/per-line code review using 6 parallel review agents. **No new permissions, no new data collection, no new network access, no changes to data flow or storage.** All changes are internal bug fixes and robustness improvements with zero privacy impact:

- **`JsBridgeGateway.java` UCI command injection guard (P0)**: Added CR/LF rejection in `isUciCommandAllowed` before the whitelist lookup. A JS caller could previously inject arbitrary UCI commands (including `quit`) via `sendToEngine("setoption name X value 1\nquit")`. No privacy impact — defense-in-depth for engine process integrity.
- **`StockfishNative.java` restartEngine fix (P0)**: Reset `shutdownRequested` flag after `shutdown()` so `startEngine()` can proceed. Previously, a user-initiated engine restart would leave the engine permanently dead. No privacy impact — internal engine lifecycle fix.
- **`StockfishNative.java` _evalDeepBatchActive clear (P1)**: Added `_evalDeepBatchActive = false` to `cleanupEngineResources()` so a crashed engine doesn't leak the batch flag to the new engine, producing biased eval results. No privacy impact — internal correctness fix.
- **`SafPickerHelper.java` + `StatsActivity.java` openInputStream null-check (P1)**: `ContentResolver.openInputStream(Uri)` can return null; two read methods now throw a descriptive `IOException` instead of a confusing NPE. No privacy impact — better error diagnostics for file imports.
- **`StabilizationHelper.java` registerListener return check (P1)**: Now checks `SensorManager.registerListener` return value; logs a warning on failure instead of silently reporting stabilization as active. No privacy impact — sensor anti-shake feature reliability.
- **`AndroidManifest.xml` `<queries>` element (P1)**: Added targeted `<queries>` block listing 12 root-detection package names so `RootDetector.checkRootPackages` works on Android 11+ (API 30+ package visibility restrictions). No privacy impact — the root detection is informational-only (app never refuses to run on rooted devices); the `<queries>` declaration is a manifest-level visibility grant, not a new permission. The declared packages are common root-detection app package names (Magisk, SuperSU, etc.) — declaring them does NOT install or query them unless they're already present on the device.
- **`ChessWebViewClient.java` render-crash fallback UI (P1)**: After 4+ render-process crashes in 60s, the user now sees a bilingual recovery message instead of a frozen screen. No privacy impact — UX improvement.
- **`ChessWebViewClient.java` fallback context (P2)**: When opening an external URL and the Activity is destroyed, now uses `getApplicationContext()` instead of the dead Activity context. No privacy impact — prevents silent URL-open failures.
- **`ui.js` gameClockTimerId cleanup (P1)**: Added `clearInterval(gameClockTimerId)` to `_cleanupEventListeners` so a timed game's 200ms interval doesn't keep firing after Activity destroy. No privacy impact — resource cleanup.
- **`StockfishNative.java` PROCESS_DESTROY_GRACE_MS alignment (P2)**: `shutdown()` now uses the named constant instead of a bare `200` literal. No privacy impact — consistency fix.
- **`PgnCacheManager.java` delete return value (P2)**: Now returns `true` if any deletion occurred (PGN and/or tags), not only when the PGN file was deleted. No privacy impact — accurate batch-deletion counting.
- **`eco-data.js` cache pollution guard (P2)**: Added `if(_ecoData.length>0)` guard before saving to IndexedDB, preventing a parse failure from overwriting valid cached data with an empty array. No privacy impact — ECO data is bundled in the app (not user data); the cache is a performance optimization.
- **`tablebase.js` variation moveNum offset (P2)**: Applied `_importedStartMoveNum` offset to relocated variation move numbers so they display correctly for FEN-started games. No privacy impact — display correctness.
- **`build.gradle` empty-keystore-path guard (P2)**: Added `!releaseKeystorePath.isEmpty()` check. No privacy impact — better error message for fresh checkouts.
- **`gradle.properties` dead property removal (P2)**: Removed `android.enablePngCrunchInReleaseBuildsLibs=false` (not a recognized AGP property). No privacy impact — config cleanup.
- **`build-chess.py` dead CSP hash block removal (P2)**: Removed the stats.html CSP sha256 hash auto-update block (stats.html now uses `'unsafe-inline'`). No privacy impact — dead code removal.
- **`AndroidManifest.xml` allowBackup resolution (P2)**: Removed `android:fullBackupContent` and `android:dataExtractionRules` attributes (dead config when `allowBackup="false"`). The two XML rule files are retained in `res/xml/` for reference. (Historical note: they were later deleted in round-48, RED-10 — see the round-44/round-45~49 sections above.) No privacy impact — `allowBackup="false"` (the documented v1.0.4 design decision) is unchanged; the app still does not participate in Android backup/restore. Removing the dead references just makes the manifest accurately reflect the actual behavior.
- **P3 cleanup (stale comments, dead code)**: 11 minor fixes across `MainActivity.java`, `EngineService.java`, `TlsSecurityHelper.java`, `network_security_config.xml`, `ai-bridge.js`, `FileIoHelper.java`, `StockfishNative.java`, `EngineConfigHelper.java`, `tablebase.js`, `pgn-standard.js`. All are documentation-only or dead-code removal. No privacy impact.

Version: `versionCode=123`, `versionName="1.2.3"` (unchanged — bug-fix round, no version bump).

## v1.2.3 round-12 refinement (2026.7.16)

The round-12 refinement addresses two open SonarCloud bugs and applies a first-principles code review guided by three uploaded PDFs (AI code-gen defect prevention, Android WebView dev, SonarCloud pass guide). **No new permissions, no new data collection, no new network access, no changes to data flow or storage.** All changes are internal to the app and have zero privacy impact:

- **`game-logic.js` + `ui.js` slider aria-label (SonarCloud Bug #1, Web:InputWithoutLabelCheck)**: The review-mode slider's `<input type="range">` overlay (transparent, handles touch/keyboard) now uses a descriptive `aria-label` (`T('review_move_slider')` → "复盘步数" / "Review move number") instead of the terse `T('step_label')` ("Step" / "第"). WCAG 2.1 Level A 4.1.2 (Name, Role, Value) compliance. No privacy impact — accessibility-only change.
- **`StockfishNative.java` InterruptedException handling (SonarCloud Bug #2, java:S2142)**: `recoverEngine()` auto-recovery sleep now restores `Thread.currentThread().interrupt()` + clears the restart lock + returns early on `InterruptedException`. Previously the catch (Throwable t) swallowed the interrupt flag, risking engine process leaks on shutdown. No privacy impact — internal concurrency hardening.
- **`build.gradle` CMake workaround**: `externalNativeBuild` blocks temporarily commented out due to AGP 8.7.3 + CMake 3.22.1 re-run loop bug ("manifest 'build.ninja' still dirty after 100 tries"). `libengine_bridge.so` pre-built with the same NDK r27c clang++ + flags and placed in `jniLibs/`. No source code (CMakeLists.txt, engine_jni.cpp) changes. No privacy impact — build-time workaround only.
- **First-principles code review**: Audited all 11 `Thread.sleep` / `Thread.join` locations in `StockfishNative.java` (all now consistent), all 93 `@JavascriptInterface`-annotated methods (all properly annotated), `MainActivity.java` WebView setup (fully aligned with PDF best practices: `setAllowFileAccess(false)`, `MIXED_CONTENT_NEVER_ALLOW`, Safe Browsing, full `onDestroy` cleanup), 27 empty catch blocks in JS modules (all narrow defensive catches with intent-documenting comments). No additional changes needed — codebase already polished through v1.2.1's 11 rounds + v1.2.2's 8 rounds + v1.2.3's prior optimization pass.

Version: `versionCode=123`, `versionName="1.2.3"` (unchanged — bug-fix round, no version bump).

## v1.2.1 round-7 refinement (2026.7.13)

The seventh-pass refinement is a code-quality and security-hardening pass. **No new permissions, no new data collection, no new network access, no changes to data flow or storage.** All changes are internal to the app and have zero privacy impact:

- **PGN export semantics change**: Reverting the Phase 62 `imported`-flag filter in `_buildPGNString()` does NOT change what data is collected or stored — it only changes which annotations are included when the user explicitly chooses "Yes, include special annotations" in the export dialog. The user's existing annotation cache is unaffected; only the export output includes more annotations when the user opts in.
- **`secureRandomInt()` fail-safe**: When the `crypto` API is unavailable (theoretical scenario — Android WebView has supported Web Crypto API since 2015), the function now returns `0` instead of falling back to `Math.random()`. This is a security improvement (no predictable PRNG for Chess960 SP-ID selection) with no privacy impact.
- **`postJsCallback` structured API**: The new `postJsCallback(String eventName, Object... args)` overload is an internal Java-to-JS bridge helper. It does not access, store, or transmit any new data. Existing call sites are unchanged.
- **ELO range unification**: `setConfigElo()` JS-side clamp changed from 500-3200 to 500-3500 to match the Java side. This fixes a data-consistency bug where imported ELO values 3201-3500 were accepted by Java but not representable in the UI. No new data is collected; the change only ensures the UI can display all values Java accepts.
- **`onBestMove` terminal-position probe**: When the engine returns `(none)` (no legal move), the app now checks `gameStatus()` and applies game-over immediately for terminal positions. This is a reliability fix (prevents up to 18-minute hang) with no privacy impact.
- **`_deepClone` depth guard**: Defensive programming to prevent stack overflow on pathological inputs. No privacy impact.
- **`proguard-rules.pro` creation**: Build infrastructure file. The Log.v/Log.d stripping rule actually *improves* privacy by removing verbose/diagnostic logging from release builds (only w/i/e levels are retained for crash diagnostics).

Version: `versionCode=121`, `versionName="1.2.1"` (unchanged).



## v1.2.1 round-8 refinement (2026.7.13)

The eighth-pass refinement fixes a critical white-screen bug in `state-store.js`. **No new permissions, no new data collection, no new network access, no changes to data flow or storage.** All changes are internal to the app and have zero privacy impact:

- **TDZ (Temporal Dead Zone) bug fix**: The round-7 `_deepClone()` hardening added a `const DEEP_CLONE_MAX_DEPTH = 64;` declaration at a position in the IIFE that came AFTER the IIFE-top initialization call `let _state = _deepClone(_initialState);`. Because `const` declarations do NOT hoist (they are in TDZ until their declaration line executes), the function body's reference to `DEEP_CLONE_MAX_DEPTH` triggered `ReferenceError: Cannot access 'DEEP_CLONE_MAX_DEPTH' before initialization`, crashing the state-store module initialization, cascading to all dependent modules (ui.js, ai-bridge.js, etc.), and leaving the WebView showing only the background color. The fix moves the `const` declaration to IIFE-top, BEFORE the initialization call. This is purely a code-organization fix with no privacy impact.
- **`build.gradle` alignment**: Two latent build-config mismatches were corrected so the round-8 APK can be assembled cleanly on a fresh environment:
  - Pinned `ndkVersion "27.2.12479018"` (AGP's default 27.0.12077973 was incomplete on fresh install).
  - Set `useLegacyPackaging true` in `packagingOptions.jniLibs` to match `android:extractNativeLibs="true"` in `AndroidManifest.xml` — no behavioral or privacy impact (the .so is the same Stockfish engine binary — as of round-65 the sf_19 arm64-universal build — just stored differently inside the APK). *(round-66 correction: the original text here claimed this keeps `.so` files uncompressed so the system can memory-map them at install time; the semantics were inverted. `useLegacyPackaging=true` stores `.so` files COMPRESSED in the APK and the installer extracts them to `nativeLibraryDir` — the uncompressed/memory-mapped layout is the `false` behavior. No privacy impact either way.)*
- **No new logging, no new telemetry, no new file I/O.**

Version: `versionCode=121`, `versionName="1.2.1"` (unchanged).


## v1.2.1 round-9 refinement (2026.7.13)

The ninth-pass refinement is a code-quality and hardening pass based on a first-principles code review of all source files (~32K lines), guided by three uploaded PDFs (AI code-gen defect prevention, Android WebView dev, SonarCloud pass guide). **No new permissions, no new data collection, no new network access, no changes to data flow or storage.** All changes are internal to the app and have zero privacy impact:

- **AndroidManifest FGS subtype property**: Added `<property android:name="android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE" android:value="chess_engine_analysis" />` to EngineService. This is a required declaration for `FOREGROUND_SERVICE_TYPE_SPECIAL_USE` on Android 14+ — it identifies the foreground service subtype to the system. No privacy impact (the value is a static string embedded in the manifest; not user data).
- **StockfishNative lock fix + cleanupEngineResources state reset**: Internal concurrency hardening. No privacy impact.
- **ai-bridge.js _attachDivergentPV return check**: Correctness fix for PGN variation SAN. No privacy impact.
- **Cross-module export-list corrections** (5 JS files): No runtime impact (bundled mode strips the export line). No privacy impact.
- **state-store.js reset deep-clone + dialog payload guard**: Internal state-management hardening. No privacy impact.
- **chess960.js null guards**: Defensive programming. No privacy impact.
- **pgn-standard.js escaped-quote regex**: PGN parsing correctness. No privacy impact.
- **ai-bridge.js + eco-data.js error logging**: Empty `catch(e){}` blocks now log via `console.warn`. Logs are local-only (Android logcat, not transmitted). No new data collection — the errors were previously silently swallowed; now they're visible for debugging.
- **game-logic.js malformed key guard**: Internal validation. No privacy impact.
- **StatsActivity + SafPickerHelper openOutputStream null check**: Error-message clarity improvement. No privacy impact.
- **EngineProcessManager ChmodProvider slim**: Dead interface method removal. No privacy impact.
- **build.gradle FileInputStream leak fix**: Resource leak fix in build script. No runtime/privacy impact.
- **index.html.tpl CSP hardening**: Added `form-action 'none'` and `object-src 'none'` to CSP. Both fall back to `default-src 'none'` (behavior unchanged), but explicit declarations are defense-in-depth. The WebView dev guide PDF emphasized CSP hardening as a core security practice.
- **index.html.tpl + tablebase.js + ui.js redundancy cleanup**: Stale comment fixes, dead code removal. No privacy impact.

Version: `versionCode=121`, `versionName="1.2.1"` (unchanged).


## v1.2.1 round-10 refinement (2026.7.14)

The tenth-pass refinement is a deep fix of the P2/P3 items flagged by round-9's review-D (StockfishNative.java), review-E (16 mid-size Java files), and review-F (build infra + manifest + proguard). 13 priority items implemented. **No new permissions, no new data collection, no new network access, no changes to data flow or storage.** All changes are internal to the app and have zero privacy impact:

- **StockfishNative.java concurrency hardening** (`_restartInProgress` lock consistency, `recoverEngine` shutdown-requested checks, `_discardingPonderBestmove` lock unification): Internal threading hardening. No privacy impact.
- **URL scheme case-insensitivity** (3 sites: `StockfishNative.openUrlInBrowser`, `StatsActivity.openUrlInBrowser`, `ChessWebViewClient.shouldOverrideUrlLoading`): The check now accepts `"HTTP://..."` (case-insensitive scheme per RFC 3986 §3.1). No privacy impact — the same set of URLs is accepted/rejected, just case-insensitively.
- **StatsActivity `statsPayload` volatile + `onPause`/`onResume`**: Internal threading fix + battery optimization (backgrounded stats page now pauses JS timers). No privacy impact.
- **EngineConfigHelper `detectBigCoreCount` failure-cache fix + mid-search comments**: Internal retry logic. No privacy impact.
- **StabilizationHelper `applyTransform` hot-path optimization**: Performance fix. No privacy impact.
- **TlsSecurityHelper `validatePin` constant-time comparison**: Pin comparison now uses `MessageDigest.isEqual` instead of `String.equals`. The pins are public Let's Encrypt values (not user data). No privacy impact — purely a defensive coding practice.
- **HapticHelper.java removed entirely**: Dead-code purge. The class was instantiated but never invoked. No behavior change. No privacy impact.
- **StockfishNative.java P3 cleanup** (magic numbers extracted, `escapeJsString` dead-code simplified, `isProcessAlive` `SDK_INT` pre-check, `_pendingChess960` field relocated, `if(ctx==null)` dead code removed, "remove JNI bridge" comment rewritten): Readability + minor performance. No privacy impact.
- **build.gradle cleanup** (pickFirsts removed libfoundation.so, lint disable list dedup with lint.xml): Build config cleanup. No runtime/privacy impact.
- **AndroidManifest.xml**: Removed `android:requestLegacyExternalStorage="true"`. This attribute was already ignored (targetSdk=35 ≥ 30) and the app uses SAF for all file I/O. No behavior change, no privacy impact.
- **proguard-rules.pro**: Comment rewrite for clarity. No rule changes. No privacy impact.

Version: `versionCode=121`, `versionName="1.2.1"` (unchanged).


## v1.2.1 round-10 continuation (2026.7.14)

This pass addresses the remaining review-E items not in the initial round-10 priority list. 4 secondary items implemented. **No new permissions, no new data collection, no new network access, no changes to data flow or storage.** All changes are internal to the app and have zero privacy impact:

- **FileIoHelper naming fix** (`ensureReadExternalStoragePermission` → `requestReadExternalStoragePermission`): Pure rename for accuracy. The method's behavior (asynchronously request the READ_EXTERNAL_STORAGE permission dialog) is unchanged. No privacy impact.
- **PermissionHelper request-code migration** (1001/1003 → 3001/3002): The numeric codes passed to `Activity.requestPermissions` are changed to a disjoint 3000-range so they no longer overlap with `SafPickerHelper`'s `startActivityForResult` codes (1001-1004). The codes are never transmitted off-device; they are internal dispatch identifiers. No privacy impact.
- **ChessApp / MainActivity / StockfishNative version-string unification**: Three hardcoded `"v1.2.1"` literals replaced with `BuildConfig.VERSION_NAME` (auto-generated by AGP from `build.gradle`'s `versionName`). The version string was already visible in logs and the title display; this change just makes it auto-sync with `build.gradle`. No privacy impact — the version number is not sensitive data.
- **EngineService `isRunning` timing fix**: Moved `isRunning = true` to after `startForeground()` succeeds. Pure internal state-management improvement; no user-visible behavior change. No privacy impact.
- **ChessWebViewClient doc-comment update**: Documentation-only change. No privacy impact.

Version: `versionCode=121`, `versionName="1.2.1"` (unchanged).


## v1.2.1 round-10 regression test + first-principles optimization (2026.7.14)

This pass performs a regression test of all review-D/E/F fixes from the initial round-10 and its continuation, then applies first-principles optimization to eliminate residual magic numbers, redundant operations, and misleading comments discovered during the regression audit. **No new permissions, no new data collection, no new network access, no changes to data flow or storage.** All changes are internal to the app and have zero privacy impact:

- **Regression test**: All review-D/E/F fixes verified intact — `_restartInProgress` lock consistency (14 writes), `recoverEngine` shutdown checks, `_discardingPonderBestmove` lock unification (8 writes), URL scheme case-insensitivity (3 sites), HapticHelper removal, StatsActivity volatile + lifecycle, EngineConfigHelper retry, StabilizationHelper hot-path, TlsSecurityHelper constant-time, FileIoHelper rename, PermissionHelper 3000-range codes, BuildConfig.VERSION_NAME unification, EngineService isRunning timing, build.gradle cleanup, AndroidManifest cleanup, proguard-rules comment fixes. No privacy impact — purely a verification pass.
- **StockfishNative.java `PROCESS_DESTROY_GRACE_MS` extraction**: 2 remaining `Thread.sleep(100)` calls in process-destroy paths extracted to a named constant (semantically distinct from `PONDER_STOP_GRACE_MS`). No privacy impact.
- **StatsActivity.java redundant `Uri.parse` removal**: The second `Uri.parse` call in `openUrlInBrowser` was removed (the first parse is now reused for the Intent). No privacy impact — same URL validation, just no double-parse.
- **StabilizationHelper.java comment direction fix**: Corrected a comment that said "below" when referring to `start()` which is actually above `applyTransform()` in source order. No privacy impact.
- **proguard-rules.pro section-3 comment fix**: Rewrote the section-3 comment (same direction-inversion bug as the round-10 section-6 fix). No privacy impact.

Version: `versionCode=121`, `versionName="1.2.1"` (unchanged).

## v1.2.1 round-11 (2026.7.14) — 2 user-reported bugs + review-report defects + first-principles optimization

This pass fixes 2 user-reported bugs in the review-mode eval chart and stats page, plus the remaining non-false-positive defects from the round-2 review-report collection, plus a first-principles optimization pass on the changed files. **No new permissions, no new data collection, no new network access, no changes to data flow or storage.** All changes are internal to the app and have zero privacy impact:

- **Bug #1 fix (review eval chart refresh, `ai-bridge.js`)**: Added a `_refreshEvalTrendChart()` call after the eval cache is updated in `onEngineEval`'s non-stale path. Previously the chart only refreshed on the stale-callback path; the common case "user stays on the analyzed step" left the chart missing the point until the next full render. No privacy impact — purely a UI refresh timing fix.
- **Bug #2 fix (stats page data completeness, `ai-bridge.js` + `ui.js`)**: `openStatsPage` now triggers `reviewAnalyzeAll()` if any review step is uncached, deferring the stats page opening until the batch completes. This ensures the stats page always receives a complete `evals` array. `exitReview` clears the pending-stats flag. No privacy impact — the stats page already had access to the full PGN and move records; only the eval cache completeness changed.
- **`game-logic.js` `pieceCountLE7` typeof guard restored**: Defensive guard against `tablebase.js` load failure. No privacy impact — only affects whether the tablebase probe runs.
- **`ai-bridge.js` `onBestMove` isAIThinking reset on validation failure**: Resets the AI-thinking flag when bestmove parsing fails, preventing a soft-lock. No privacy impact.
- **`ai-bridge.js` `_visualAnnotationsCache` iteration safety**: Switched from `for...of` to `forEach` with a plain-object fallback. No privacy impact — the visual annotations are locally-generated UI aids, not user data.
- **`FileIoHelper.java` `getDefaultPaths` deprecated API fix**: On API 29+, returns `context.getExternalFilesDir(null)` (app-private external storage, always accessible) for the `externalStorage` key instead of the deprecated `Environment.getExternalStorageDirectory()` (which points to inaccessible paths on Android 11+). No privacy impact — these paths are only starting points for the SAF file picker; actual file I/O always uses SAF content URIs.
- **`state-store.js` `_deepClone` nosemgrep comment + Map/Set support**: Added a `// nosemgrep` comment with justification for the `new RegExp(obj.source, obj.flags)` line, plus Map/Set deep-clone branches. No privacy impact — the state store only holds in-memory UI state, never user PII.
- **First-principles optimization**: Race-condition guard for concurrent batch, double-click guard for 📊 button, `exitReview` pending-stats clear, 10-minute safety timeout on the pending-stats flag (prevents permanent lockout if the engine hangs). No privacy impact — purely internal state-management improvements.

Version: `versionCode=121`, `versionName="1.2.1"` (unchanged — same-version refinement).

## v1.2.1 round-12 (2026.7.14) — SonarCloud PR #43 bugs + code smells cleanup

This pass fixes the 3 SonarCloud Bugs reported on PR #43 (2 real S3923 "if/else identical" issues + 1 S2757 false-positive refactor) and applies the P0/P1/P2 code-smells cleanup from the `Regalia_v1.2.1_CodeSmells_修复指南.md` guide. **No new permissions, no new data collection, no new network access, no changes to data flow or storage.** All changes are internal to the app and have zero privacy impact:

- **S3923 if/else identical branches removed (`ui.js`)**: Two `if (_isLandscapeReview) { ... } else { ... }` blocks in `_renderReviewMode` had byte-identical branches (legacy from the v1.1.0 Phase 53 portrait/landscape unification). Removed the conditional, kept one copy. No privacy impact — pure markup-cleanup.
- **S2757 false-positive refactor (`ui.js`)**: Rewrote `_ecoEnabled = !(typeof dlgChess960 !== 'undefined' && dlgChess960)` as `_ecoEnabled = typeof dlgChess960 === 'undefined' || !dlgChess960` (De Morgan's law, identical semantics). No privacy impact — ECO recognition is a local opening-classification lookup, no user data involved.
- **S108 empty catch blocks filled with `console.warn` (~146 sites)**: Empty `catch(e){}` blocks across `ui.js` (93), `ai-bridge.js` (30), `game-logic.js` (19), `tablebase.js` (3), `chess960.js` (1) now log a module-tagged warning. No privacy impact — `console.warn` writes to the WebView JavaScript console (visible only via `adb logcat` or Chrome DevTools); it does NOT transmit any data over the network, does NOT write to persistent storage, and does NOT include user PII (only `e.message` — typically a generic JS error string like "Cannot read property 'x' of undefined"). The catches using `catch(_){}` / `catch(_e){}` (intentionally-unused parameter — a SonarCloud-recognized idiom) were preserved. Catches inside inline HTML event-handler attributes were skipped because expanding them inline would break attribute quoting.
- **S3358 nested ternary operators refactored (`ui.js`, 2 sites)**: The 4-way nested ternary selecting the game-over icon character + style was extracted into two helper functions `_gameOverIconChar()` / `_gameOverIconStyle()` with explicit `if` branches. The 2-way nested ternary computing the mate-score suffix in `formatEval` was refactored to compute `mateSign` once. No privacy impact — pure readability refactors.
- **S3646 duplicate CSS selectors merged (`index.html.tpl`, 2 sites)**: Merged two adjacent `.dlg:not([style*="max-width"])` rules and two adjacent `.review-left .review-board .bgrid` rules. No privacy impact — pure CSS cleanup.
- **S3523 `parseFloat` → `Number.parseFloat` (7 sites)**: Pure ES2015 namespace form. No privacy impact.
- **S1154 `String.fromCharCode` → `String.fromCodePoint` (18 sites)**: All call sites pass ASCII code points < 128 (chess coordinate labels `a`-`h`, SP-ID letters `A`/`a`); behavior is identical. No privacy impact.

Version: `versionCode=121`, `versionName="1.2.1"` (unchanged — same-version refinement).

## v1.2.1 round-13 (2026.7.14) — S3776 cognitive complexity: renderInternal God Function refactor

This pass addresses the highest-priority S3776 Cognitive Complexity violation deferred from round-12: the `renderInternal` God Function (CC=122, ~347 lines) is split into 4 named helpers (`_buildRenderHTML`, `_saveScrollState`, `_restoreScrollState`, `_postRenderFinalize`), reducing `renderInternal` to a 23-line thin orchestrator. **No new permissions, no new data collection, no new network access, no changes to data flow or storage.** All changes are internal to the app and have zero privacy impact:

- **`renderInternal` God Function refactor (`ui.js`)**: The 347-line function is split into 4 named helpers, each with a single responsibility (HTML building, scroll-state snapshot, scroll-state restore, post-render finalization). Behavior is byte-identical to the pre-refactor version; only the structure changed. No privacy impact — the refactor touches only render orchestration; no data is read, written, or transmitted differently.
- **No new globals**: All 4 helpers are module-scoped functions (not exported). They access the same module-level state as the original inline code. No privacy impact.
- **Error handling preserved**: The `try/catch` wrapper around the entire render remains in `renderInternal`. If any helper throws, the error display UI is shown exactly as before. No privacy impact — error messages are displayed locally, never transmitted.
- **Early return preserved**: The `_renderReviewMode` `done=true` early return (which skips scroll-save/innerHTML/scroll-restore to avoid operating on stale DOM) is preserved. No privacy impact.

Version: `versionCode=121`, `versionName="1.2.1"` (unchanged — same-version refinement).

## v1.2.1 round-14 (2026.7.14) — S3776 _renderDialogs extraction + S2703 typeof audit

This pass completes the remaining S3776 Cognitive Complexity items deferred from round-13 (`_renderDialogs` CC=71 → ~5) plus the S2703 `typeof` audit deferred from round-12 (53 safe conversions). **No new permissions, no new data collection, no new network access, no changes to data flow or storage.** All changes are internal to the app and have zero privacy impact:

- **`_renderDialogs` refactor (`ui.js`)**: The 181-line function (CC=71) is refactored into a 10-line thin dispatcher that delegates to 8 per-dialog helpers (`_renderNewGameDialog`, `_renderChess960Settings`, `_renderClassicOpeningsList`, `_renderResignConfirmDialog`, `_renderAboutDialog`, `_renderImportDialog`, `_renderPromotionDialog`, `_renderSavePGNPromptDialog`). Behavior is byte-identical. No privacy impact — pure structural refactor of render orchestration.
- **S2703 `typeof` audit (53 sites across 4 JS files)**: Converted `typeof <var> === 'undefined'` / `!== 'undefined'` to direct `=== undefined` / `!== undefined` comparison for variables guaranteed to be declared via module-scoped `let`/`var` (`soundOn`, `gameClocks`, `_gameOverStatusKey`, `_reviewEvalCache`, `gameVariant`, `dlgChess960`, and other module-scoped variables). True globals (`crypto`, `AndroidBridge`) correctly preserved with `typeof` to avoid `ReferenceError`. No privacy impact — pure style modernization with identical semantics.

Version: `versionCode=121`, `versionName="1.2.1"` (unchanged — same-version refinement).

## v1.2.3 (2026.7.16) — Round 17/18 review fixes + P0 JS error fix + Toast UX

This version addresses a user-reported P0 JS error, Round 17 (Issue #48) and Round 18 (Issue #49) multi-skill review findings, and Issue #47 Toast UX optimization. **No new permissions, no new data collection, no new network access, no changes to data flow or storage.** All changes are internal to the app and have zero privacy impact:

- **P0 JS error fix (`ui.js`)**: AI difficulty button inline `onclick` refactored into a named global function `setDifficultyLevel(level)`. Previously the inline `onclick` contained `console.warn("[AI] ...")` with double quotes that collided with the HTML attribute delimiter, causing `Uncaught SyntaxError: Unexpected end of input`. No privacy impact — pure UI bug fix; no data transmitted or stored.
- **Round 17 P1 — cloneS Chess960 fields (`game-logic.js`)**: `cloneS()` now copies `chess960` and `spid` fields. No privacy impact — pure correctness fix for Chess960 state cloning.
- **Round 17 P1 — sendSetOptionAndWait Pattern caching (`StockfishNative.java`)**: Pre-compiled `NEWLINE_PATTERN` + `stripNewlines()` helper. No privacy impact — performance optimization only.
- **Round 17 P1 — saveEvalCacheSync .tmp leak (`StockfishNative.java`)**: `finally` block guarantees `.tmp` cleanup. The eval cache is a local-only file in `context.getFilesDir()` containing engine evaluation data (no PII). The fix prevents stale `.tmp` file accumulation; no data leaves the device.
- **Round 17 P1 — C++ standard mismatch (`CMakeLists.txt`)**: `cxx_std_17` → `cxx_std_20` to match `build.gradle`. No privacy impact — build config alignment.
- **Round 18 i18n P1 — aria-label, game-over detection, html lang (`ui.js`, `game-logic.js`)**: Three i18n fixes for accessibility and language consistency. No privacy impact — UI text/accessibility only.
- **Round 18 P1 — analyze-all setoption redundancy (`StockfishNative.java`, `ui.js`)**: Added `engineEvalDeepBeginBatch()` / `engineEvalDeepEndBatch()` Java methods to skip redundant UCI setoption calls during batch analysis. No privacy impact — performance optimization; engine communication is local-only.
- **Issue #47 Toast UX (`ai-bridge.js`, `ui.js`, `game-logic.js`)**: Path 3 staged intent+progress toasts; Path 4 completion toast before deferred stats open. New i18n key `analysis_complete_opening_stats`. No privacy impact — Toast text is rendered locally.
- **Round 17 P2 — StabilizationHelper, engine_jni.cpp errno, stopAndWaitForBestmove health**: Three robustness fixes. No privacy impact — internal diagnostics and recovery.
- **False positives excluded**: Round 17 P1-4 (EngineConfigManager — already deleted), P1-5 (StatsActivity JS Bridge — onDestroy already cleans up), P2-1 (UciProtocolHandler — already deleted), P2-2 (RootDetector deprecated API — informational only). Round 18 i18n-P2-1 (`placeholder="0-959"` — numeric), A-P1-1/2/3/4 (God Class refactors — deferred).

Version: `versionCode=123`, `versionName="1.2.3"` (version bump from v1.2.2).

## v1.2.3 optimization pass (2026.7.16) — first-principles line-by-line review

A line-by-line first-principles review of every source file was performed after the Round 17/18 fix pass. **No versionCode bump.** **No new permissions, no new data collection, no new network access, no changes to data flow or storage.** All changes are internal code-quality, documentation-accuracy, and redundancy-cleanup improvements with zero privacy impact:

- **Stale API version comments corrected** (`StockfishNative.java`, `ChessWebViewClient.java`, `network_security_config.xml`): "API 21" references updated to "API 23" to match the actual `minSdk 23`. Documentation-only; no code behavior change. No privacy impact.
- **Version string comments updated** (`MainActivity.java`, `ChessWebViewClient.java`): Example version references updated from "v1.2.1"/"v1.2.2" to "v1.2.3". No privacy impact — comments only.
- **`EngineConfigHelper.setGameDifficulty` callback**: Converted raw string-concatenation `postJsCallback` to the structured `postJsCallback(eventName, args...)` overload. No privacy impact — the callback only passes a boolean and an int (limitElo, elo) to JS; no PII, no network, no storage.
- **`StatsActivity` JS bridge comment**: Added a clarifying comment documenting why the anonymous JS bridge is safe (onDestroy cleanup + Java GC). No privacy impact — comment only.
- **`gradle.properties`**: Removed redundant `android.enableR8.fullMode=true` (default in AGP 8.x). No privacy impact — build config only.
- **HTML manuals renamed + wireframe version badge fixed**: `Regalia-v1.2.2-manual-{zh,en}.html` → `Regalia-v1.2.3-manual-{zh,en}.html`; header-bar wireframe badge updated from `v1.0.7` to `v1.2.3` to match the actual app rendering. No privacy impact — documentation only.
- **README.md directory tree accuracy fixes**: `strings.xml` comment "v1.2.1" → "v1.2.3"; `build.gradle` comment "versionCode=121" → "versionCode=123"; manual filename references updated. No privacy impact — documentation only.

Version: `versionCode=123`, `versionName="1.2.3"` (unchanged — optimization pass, no version bump).

## v1.2.2 (2026.7.14) — Comprehensive audit-report non-false-positive fix + version bump

This version is based on the uploaded comprehensive audit-report collection (`Regalia_v1.2.1_全技能审查报告.zip`). After rigorous code-level verification, 7 of the audit's findings were confirmed as false positives (based on stale code from deleted files or already-fixed issues), and 1 real defect was fixed. **No new permissions, no new data collection, no new network access, no changes to data flow or storage.** All changes are internal to the app and have zero privacy impact:

- **FEN parsing length limit (`tablebase.js`)**: `fenToState()` now rejects FEN strings longer than 200 characters (standard FEN ≤87 chars). This is a DoS-prevention hardening measure — a pathologically long FEN string could previously cause unnecessary string processing before validation rejected it. No privacy impact — FEN strings are chess position notation with no PII; the length limit simply fails faster on invalid input.
- **Version bump (v1.2.1→v1.2.2)**: 11 version-number locations updated (version.properties, build.gradle, strings.xml, ChessWebViewClient.java, game-logic.js, index.html.tpl, ui.js 3 places, HTML manuals). No privacy impact — version numbers are public information.
- **Audit-report false positives confirmed (no action taken)**: RED-1 (getStatsPayload XSS — stats.html already escapes via `_escFEN`), RED-2 (javascript: protocol — already blocked), RED-3 (i18n XSS — static strings + double escaping), YELLOW-2 (sendToEngine — already has UCI whitelist), YELLOW-3 (allowBackup — already false), YELLOW-5 (ProGuard — MessageBus deleted), P0 #4-5 (empty catches — round-16 fixed), P1 #12 (HapticHelper — round-10 deleted).

Version: `versionCode=122`, `versionName="1.2.2"` (version bump from v1.2.1).

## v1.2.1 round-16 (2026.7.14) — User-reported UX clarity + audit-report non-false-positive defect fixes

This round addresses two user-reported UX-clarity issues plus 3 non-false-positive defects from the uploaded audit report. **No new permissions, no new data collection, no new network access, no changes to data flow or storage.** All changes are internal to the app and have zero privacy impact:

- **📊 Toast clarity in review mode (`ai-bridge.js`, `game-logic.js`)**: When the user clicks 📊 in review mode and a background analysis batch is needed, the Toast now appends "分析完成后将进入统计页面 / Statistics will open after analysis completes" so the user knows to wait. Two new i18n keys (`stats_will_open_after_analysis`, `analysis_timed_out_retry`) added to `game-logic.js`. No privacy impact — Toast text is rendered locally; no data is transmitted or stored.
- **Visual annotation wording fix (`stats.html`)**: The description for green arrows (应将路径) was reordered from "王避将或吃将军棋子" to "吃将军棋子或王避将" to eliminate a parsing ambiguity. Documentation-only change. No privacy impact.
- **Empty `catch(e){}` blocks filled (`game-logic.js`, `ui.js`)**: The `_ecoRestoreFocus` catch and the inline `AndroidBridge.syncGameDifficulty` catch now log `console.warn(...)`. No privacy impact — `console.warn` writes to the WebView JavaScript console (visible only via `adb logcat` or Chrome DevTools); it does NOT transmit any data over the network, does NOT write to persistent storage, and does NOT include user PII.
- **Chess960 SPID `Math.random()` fallback removed (`ui.js`)**: The unreachable `typeof secureRandomInt==='function'?...:Math.floor(Math.random()*960)` is simplified to `secureRandomInt(960)`. `secureRandomInt` uses `crypto.getRandomValues()` (already used elsewhere) — this change actually *improves* the cryptographic strength of the SPID generation by removing the insecure fallback. No privacy impact.
- **SECURITY-AUDIT comments added (`ui.js`)**: Two comments added above `_createImpulse()` and `_getNoise()` explaining that `Math.random()` is intentionally used for audio noise synthesis. No privacy impact — comments only.

Version: `versionCode=121`, `versionName="1.2.1"` (unchanged — same-version refinement).

## v1.2.1 round-15 (2026.7.14) — Final perfection: S3776 _renderReviewMode partial extraction + stats.html S108 + comprehensive PDF-guided audit

This is the **final perfection round** — a comprehensive, first-principles audit of every source file guided by the three uploaded PDFs (AI Code Generation Defect Prevention Guide, Android WebView Development Guide, SonarCloud Perfect Review Guide). **No new permissions, no new data collection, no new network access, no changes to data flow or storage.** All changes are internal to the app and have zero privacy impact:

- **`_renderReviewMode` partial extraction (`ui.js`)**: Extracted 3 self-contained helpers (`_buildRvFileLabels`, `_buildRvRankLabels`, `_prepareRvVisualAnnotations`) from the 612-line function, reducing it to 561 lines. Byte-identical behavior. No privacy impact — pure structural refactor of review-board rendering.
- **stats.html S108 empty catch blocks (6 sites)**: Added `console.warn('[Stats]', e.message)` to 6 empty `catch(e){}` blocks in `stats.html`. No privacy impact — `console.warn` writes to the WebView JavaScript console (visible only via `adb logcat` or Chrome DevTools); it does NOT transmit any data over the network, does NOT write to persistent storage, and does NOT include user PII.
- **PDF-guided audit verified**: WebView security settings (`setAllowFileAccess(false)`, `setAllowFileAccessFromFileURLs(false)`, `setAllowUniversalAccessFromFileURLs(false)`) confirmed correct. `@JavascriptInterface` annotation on all exposed methods. `onDestroy` cleanup complete. Debug mode never enabled (system default = disabled). TLS pinning implemented. No hardcoded secrets. PGN/FEN input escaped for XSS prevention. No privacy impact — all findings confirm existing security posture is correct.

Version: `versionCode=121`, `versionName="1.2.1"` (unchanged — same-version refinement).

## Contact

For questions about this privacy policy, please open an issue on the GitHub repository.

---
*AI-GEN*

## AI code review — third-party processing (round-98)

When a pull request is opened or updated, the repository's `Kimi Code Review` workflow may send the PR title, description, the **full unified diff of the PR** and the **full text of every changed file** to the Moonshot AI open platform (`https://api.moonshot.cn/v1`) for automated code review. **Important (round-99 / CodeRabbit C3):** the `files.exclude` patterns in `.kimi-review.yml` narrow only which changed files receive line-level review findings in the pinned upstream Action (`v2` / `460ade8b…`); they do **NOT** prevent the excluded paths' text or their diff hunks from being included in the request sent to the provider. The upstream v2 release has no fix for this, so treat the exclusion as a review-scope control, not a data-boundary guarantee. Do not put personal data, customer data, NDA material or credentials anywhere in a PR. The API key is a pay-as-you-go open-platform key stored only as an encrypted GitHub Secret; it is never written to the repository, logs or PR comments.

The provider's open-platform privacy policy says personal information is stored within the PRC and is not transferred abroad without separate consent. Its service agreement grants a free licence to use input/output content for model-service optimisation (a help-centre page says API data is not used for training; we take the more conservative agreement-level position). Data retention obligations remain with the repository owner. **Opt-out:** a contributor can skip the workflow for a PR by adding the `no-ai-review` label (maintainers) or by including the HTML comment `<!-- no-ai-review -->` in the PR description; the `review` job then skips that PR when the workflow is triggered (opened / synchronize / reopened / ready_for_review); a review already in progress is not cancelled. The workflow also skips the review entirely when changed paths look credential-bearing (for example `.env*`, `*.pem`, `*.key`, `*.keystore`, `*.jks`, `*.p12`, `*.pfx`, `id_rsa*`), so those files are not sent. **AI-generated content:** the generated PR review body, check-run output and job summary receive an explicit "AI 生成内容声明" label; the review is advisory and must be verified by a human before it influences a merge decision. Do not put personal data, customer data, NDA material or credentials in a PR. Official clauses and verification date: `docs/kimi-code-reviewer-setup.md` §8 (re-verified 2026-12-19).

> round-193 (v1.2.5 / versionCode 10205): rebuilt chess.html bundle SHA-256 `a127a6942c8ccbef5ef0958f9a1d61d4470676f4cbc60b7f223213c1517c6073` (34672 LF / 2121699 B); stats.html SHA-256 `751ff134dc95d411c74c4e2cac7312aa827efda260c5ad444cfe29b785e51bda` (8099 LF / 432700 B).

> round-194 (v1.2.5 / versionCode 10205): rebuilt chess.html bundle SHA-256 `64dbb48c9bd29bf284a80841654d2c7f0a4d4179a2f3721e070136b50cf6d463` (34681 LF / 2122309 B); stats.html unchanged SHA-256 `751ff134dc95d411c74c4e2cac7312aa827efda260c5ad444cfe29b785e51bda` (8099 LF / 432700 B).

> round-194b (v1.2.5 / versionCode 10205): UI-only modal emoji and review trend summary cleanup; no new permissions, network endpoints, storage or telemetry; rebuilt chess.html bundle SHA-256 `4ea557f7797c7c2ac5df3b3dc4a3cc397e015b73d418db48baed9849c7b53d42` (34673 LF / 2121627 B); stats.html unchanged SHA-256 `751ff134dc95d411c74c4e2cac7312aa827efda260c5ad444cfe29b785e51bda` (8099 LF / 432700 B).
