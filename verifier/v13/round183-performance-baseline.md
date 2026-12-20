# Round-183 R2/P1/S2 performance evidence baseline

Status: **EVIDENCE_REQUIRED** (mechanism verified in source + host-Java oracle; no Android device/emulator sample is available in this environment, so no millisecond or percentage speed-up is claimed).

## Frozen static facts (pre-round-183 baseline and round-183 change)

- Pre-round-183 `PgnCacheManager.save()` held the static `CACHE_LOCK` while `AtomicFileStore.writeUtf8` encoded up to `MAX_PGN_WRITE_BYTES` (32 MB), wrote the temp file in 8,192-char chunks, called `FileDescriptor.sync()`, `Os.rename()`, and the best-effort parent-directory fsync. `listCaches()`, `delete()`, `renameWithStatus()` and `setTags()` shared the same lock. `save()` also ran `utf8ByteLength(pgn)` before the write, so the 32 MB payload was scanned/encoded twice.
- Round-183 keeps `AtomicFileStore.writeUtf8` as the single-shot legacy path and adds `PreparedWrite prepareUtf8(...)` + `commit()` / `abort()`. `PgnCacheManager.save()` and non-empty `setTags()` now call `prepareUtf8` (single UTF-8 chunk-encoding pass, temp write, file fsync) **outside** `CACHE_LOCK`; only `clearOrphanTagsIfPresent()` (save), the atomic rename and parent-directory fsync happen under the lock. `setTags()` uses the shared `utf8ByteLength(serialized)` counter instead of allocating a second UTF-8 `byte[]` (S2).
- Rollback switch: `AtomicFileStore.setTwoPhasePublishEnabled(false)` restores the pre-round-183 in-lock `writeUtf8` path for both `save()` and `setTags()`. The legacy path (including its byte pre-check before orphan cleanup) is retained and exercised by the Round-183 host-Java test.
- Remaining locked work: the orphan-tag existence/delete check, one `Os.rename`, and the best-effort parent-directory fsync. Empty-tag `setTags()` still deletes/falls back to writing `"[]"` under `CACHE_LOCK`, matching the existing sidecar serialization rule.

## Protected oracle (must not change under optimisation)

1. Successful `save(name, X)` followed by `get(name)` returns exactly `X`.
2. An over-cap payload (UTF-8 bytes > 32 MB) is refused with the old `.pgn` and `.tags.json` unchanged; an orphan sidecar is not deleted for a refused save.
3. Orphan-tag rule: a reused name whose `.tags.json` cannot be removed is refused; a removable orphan is deleted before publish.
4. Concurrent `save(name, X1)` / `save(name, X2)` leaves `get(name)` equal to exactly one complete version (never a partial payload), with existing tags still paired.
5. Before `commit()`, `get(name)` sees only the old target content; crash at the worst point leaves only a `.regalia-*.tmp` file for `sweepStaleTemps` (startup residue sweep), never a half-written target.
6. `setTags(name, tags)` either publishes the complete serialized array or leaves the old sidecar; empty array clears it.

## Measurement plan (maintainer device — required before any speed-up claim)

- Payloads: construct PGN strings of **1 MB / 8 MB / 24 MB** (valid UTF-8, with a CJK/emoji mix in at least one run to exercise multi-byte bytes).
- A/B: run the current (round-182 legacy) path via `setTwoPhasePublishEnabled(false)` versus the round-183 two-phase default on the same device/build type, alternating runs to reduce thermal bias.
- Metrics:
  - `save()` bridge-call latency from JS/Java bridge entry to return (record p50/p95; separate prepare vs commit if instrumented);
  - concurrent `listCaches()` p95 wait while a large `save()` is in flight (start with a lock-free `get()` old-content check; sample `listCaches()` on another thread);
  - peak heap allocation（峰值分配）during `save()` / `setTags()` (ensure no second full 32 MB string/byte-array copy).
- Pre-registered acceptance threshold: **`listCaches() 等待不随 save() 耗时线性增长`** — with the two-phase path, `listCaches()` p95 wait should stay near its idle baseline at 24 MB rather than tracking the full write/fsync duration; a regression back toward linear growth blocks rollout of the default switch.
- Evidence discipline: no device sample yet, so this document deliberately does **not** write any millisecond/percentage speed-up number (不写“提升 X ms/%”). Record raw sample counts, device model, Android/WebView version, payload hashes and run timestamps before claiming a numeric benefit.
- Guard already in tree: `verifier/v13/round183-pgn-two-phase-test.py` (source-structure assertions that prepare is outside `CACHE_LOCK`, commit is inside, legacy switch remains; plus the host-Java concurrency/orphan/cap oracle) and `round114-run-all.py` registration. Keep the test and code rollback switch together if reverting.