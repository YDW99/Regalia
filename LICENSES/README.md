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
| `NOTICE` | Third-party notices (byte-identical to the root `NOTICE`) |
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

**v1.2.4 round-87**: the owner then updated the archive by hand again. The
current bytes are **56,536 bytes, SHA-256
`6deebe3a29e5950fd2e5fb054f0d6ba260e589a6cd3453fce22a3bbb32dda1d1`**, and
all nine members carry the `0x0800` general-purpose flag (measured on the
delivered bytes). The archive remains authoritative — the v13 source gate's
`EXPECTED_LICENSE_SHA256` pin follows the current bytes rather than any
historical snapshot, and the archive is never rolled back or repacked to
satisfy a gate.

## Per-directory `README.license` ledgers

Each `README.license` records the license classification of its directory
and a newest-first change ledger (per round/phase):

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
- `config/README.license`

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

- round-99 (2026-12-03): chess.html rebuilt after chess.src/ + stats.html fixes (CodeRabbit C5 rollback snapshot `let _prevImport=null` hoisted OUTSIDE the try; Sonar S2310 explicit while-index RAV skip; S2392/S2814 `_ravIdx`/`_fenIdx` rename; S7718 catch param renamed). New 25804 LF / 1586950 B / SHA-256 `e98729fb55417215b7b964415a3d3317f61ed581b6de8fc8dff9e5f881a014d0`. v11/v13 BUNDLE_SHA256 advanced in the SAME atomic batch; previous round-98 pin `4a10671bc82784eea17dad3ac0cce3944573b005321ed6dbcb8d3d38918b7c5d` / 1586612 B / 25799 LF retained above as history. Also in this batch: CodeRabbit C1 (dead workflow_dispatch removed), C2 (concurrency wording narrowed to same-PR only), C3 (PRIVACY/.kimi-review.yml/setup.md no longer claim exclude is a data boundary), C4 (setup.md default model synced to kimi-k3.1-pro), C6 (retryStartIfPending check/clear/submit under serviceOwnerLock), C7 (v11+v13 braceless GString interpolation fail-closed); Sonar S1192 constant tags, S1172 dead gen param, S2696 static writes funnelled, S1659/S108/S8491/S5843/S3504 cleanups. Delivered as ONE direct-push patch (.github/ + verifier/v11|v13/) plus ONE upload.zip; the two channels must NEVER be mixed.
