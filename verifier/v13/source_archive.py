#!/usr/bin/env python3
# Copyright (C) 2026 Regalia
#
# AI-GEN: AI assisted
# This code was AI-assisted and has been reviewed for AGPL v3 compliance.
#
# This program is free software: you can redistribute it and/or modify
# it under the terms of the GNU Affero General Public License as published by
# the Free Software Foundation, either version 3 of the License, or
# (at your option) any later version.
#
# This program is distributed in the hope that it will be useful,
# but WITHOUT ANY WARRANTY; without even the implied warranty of
# MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
# GNU Affero General Public License for more details.
#
# You should have received a copy of the GNU Affero General Public License
# along with this program. If not, see <https://www.gnu.org/licenses/>.

"""Create or verify the engine-free Round-77 source archive.

The archive is compared against the complete expected payload, not a small
required-file allowlist. Nested archives are recursively inspected. The current
LICENSE&NOTICE.zip is protected by validity and current-byte equality checks,
never by a historical fixed size or hash.
"""
from __future__ import annotations

import argparse
import hashlib
import io
import os
from pathlib import Path, PurePosixPath
import stat
import tempfile
import zipfile

from archive_scan import ArchiveLimits, Budget, safe_member_name, scan_archive

# v1.2.3 round-81: delivery prefix follows the current round; the pack/verify
#   contract (A12) requires a single-round root prefix on the final source ZIP.
# v1.2.4 round-83: delivery prefix follows the current round
#   (previous: "Regalia-v1.2.3-round81/").
# v1.2.4 round-84: delivery prefix follows the current round
#   (v1.2.4 round-83 pin: "Regalia-v1.2.4-round83/").
# v1.2.4 round-85: delivery prefix follows the current round
#   (v1.2.4 round-84 pin: "Regalia-v1.2.4-round84/").
# v1.2.4 round-151: baseline delivery prefix advanced from round86.
# v1.2.4 round-152: delivery prefix follows this review-fix tree.
PREFIX = "Regalia-v1.2.4-round152/"
ENGINE_SHA256 = "ffd8fc2004d3d19f9fdab95d84c92709aea92e8d3af405eda0b281b23cf1daf8"
KEYSTORE_SHA256 = "6a44f6607f4ed90fa6f4c52bedb8626d22ef285ba4127b68dd26975aaa522ccc"
# v1.2.4 round-83: bundle pin follows the version-bumped chess.html
#   (v1.2.3 round-80/81/82 pin: ff7036920da6e33f7502464dfd5372f5500f8408f1c499d8279913560ae01cf2).
# v1.2.4 round-84: bundle pin follows the round-84 rebuilt chess.html
#   (v1.2.4 round-83 pin: c14fc0065d942e5bf87348eceab3d3ff5976d62fef75e07ef783ba1bbb5db26c).
# v1.2.4 round-85: bundle pin follows the round-85-review-2 rebuilt chess.html
#   (v1.2.4 round-84 pin: 7263c6a1d3204b343c409d7799ed5839e115c2be8b719ae630a6e88886304c6c;
#    the interim round-85 build
#    041acb744cd3a1ad31283b8148d91180b44cfdd459188522978746ec64511f98 was
#    never pinned — CodeRabbit PR #64 review-2 flagged the stale pin, which
#    would have failed "source bundle hash mismatch" on the round-85 zip).
# v1.2.4 round-85 review-3: bundle pin follows the round-85-review-3 rebuilt
#   chess.html (review-2 pin: ba568b36ea9cfedb444576ca09ad366253cedb87f626
# 5f117db87c3cbd402819; the interim round-85 build 041acb74… and the round-84
#   build 7263c6a1… remain documented in PATCH-NOTES.md / BUILDING.md).
# v1.2.4 round-89: BUNDLE_SHA256 follows the round-89 rebuilt chess.html (ui.js clock helper moved to module scope).
# v1.2.4 round-86: bundle pin follows the round-86 rebuilt chess.html
#   (round-85 review-3 pin: 46397ee161a6a44d0c2ea0d4a691bce8a66934c89939e553a7b5365c871bcc9a; the interim round-85 build
#   041acb74… and the round-84 build 7263c6a1… remain documented in
#   PATCH-NOTES.md / BUILDING.md).
# v1.2.4 round-91: BUNDLE_SHA256 follows the round-91 rebuilt
#   chess.html (P0-1/2/4/7/8, P1-7/8, Sonar #21, P4-1); previous
#   round-89 pin 5cc250253f7122b999795b8523b3017e6dd946749d728493234ce1f84f2e2d36 retained in PATCH-NOTES/BUILDING.
# v1.2.4 round-92: BUNDLE_SHA256 follows the round-92 rebuilt
#   chess.html (_uciToSAN now carries the Chess960 castle flag;
#   CodeRabbit 03:36 Major). Previous round-91 pin ab4b0aea9697a8796bb5...
#   stays above as history (append-only).
# v1.2.4 round-93: BUNDLE_SHA256 follows the round-93 rebuilt
#   chess.html (Sonar PR#68 two Reliability BLOCKERs fixed via
#   cross-module setters; 23 further true positives). Previous
#   round-92 pin e85fa2cb535e65777d36... stays above as history.
# v1.2.4 round-94: BUNDLE_SHA256 follows the round-94 rebuilt
#   chess.html (37 retained P1 fixes + bilingual dialog framework +
#   flipBoard view/side decoupling + transactional PGN import).
#   Previous round-93 pin 4686d017c6d5c2e6b0c3... stays above as history.
# v1.2.4 round-95: BUNDLE_SHA256 follows the round-95 rebuilt
#   chess.html (19 adopted PR#68 findings: transactional PGN
#   rollback order, dialog generation fix, engine-init retry,
#   bridge-injection reload, FGS retry, batch generation, etc.).
#   Previous round-94 pin 250d21cb2ff0149747eddb7d... stays above
#   as history (append-only).
# v1.2.4 round-96: BUNDLE_SHA256 follows the round-96 rebuilt
#   chess.html (BUG-03/04 legal-zero setters + explicit null
#   display in ai-bridge.js). Previous round-95 pin
#   043bd91ade108d5d2c828599... stays above as history.
# v1.2.4 round-97: BUNDLE_SHA256 follows the round-97 rebuilt chess.html
#   (BUG-01 ECO book standard-start guard, BUG-02 analyze-all termination
#   releases the stats lockout; both land in chess.src/). New SHA-256
#   d41e592b64adc9decc8d08afed7bcc9f48763417f8884f772ce73ee3a8df1fa0 / 1584899 B / 25775 LF. Previous round-96 pin
#   7b73107dc854d242fae60d5c8ba36b072b651ae335a8ac3dcca492acddef2ab2 stays above as history (append-only).
# v1.2.4 round-98: BUNDLE_SHA256 follows the round-98 rebuilt
#   chess.html (C-01 standard-start TYPE check, round-98 Sonar setter
#   re-routing for the two Reliability BLOCKERs, var->let/const cleanup).
#   New SHA-256 4a10671bc82784eea17dad3ac0cce3944573b005321ed6dbcb8d3d38918b7c5d / 1586612 B / 25799 LF. Previous round-97 pin
#   d41e592b64adc9decc8d08afed7bcc9f48763417f8884f772ce73ee3a8df1fa0 stays above as history (append-only).
    # v1.2.4 round-99: BUNDLE_SHA256 follows the round-99 rebuilt
    #   chess.html (CodeRabbit C5 rollback snapshot, S2310 RAV while,
    #   S2392/S2814 index rename). New SHA-256 e98729fb55417215b7b964415a3d3317f61ed581b6de8fc8dff9e5f881a014d0 / 1586950 B / 25803 LF.
    #   Previous round-98 pin 4a10671bc82784eea17dad3ac0cce3944573b005321ed6dbcb8d3d38918b7c5d / 1586612 B / 25799 LF retained above as history.
    # v1.2.4 round-100: BUNDLE_SHA256 follows the round-100 rebuilt
    #   chess.html (T-04 engine re-init retry entry, T-05 rollback toast, T-24
    #   dead branch, T-26 ECO standard-start reachability guard + unified ECO
    #   switch, T-27/T-32 manifest-driven PGN rollback, T-28 multi-game PGN
    #   split, T-29 bounded go-ack watchdog, T-30 eval settle, T-35/T-36/
    #   T-37/T-38/T-39/T-40/T-41/T-42 UI fixes).
    #   New SHA-256 0abfdd24dd13bc9db815b8d3696e440df9b68b8300fc051d4f97498a4397446b / 1621526 B / 26350 LF.
    #   Previous round-99 pin e98729fb55417215b7b964415a3d3317f61ed581b6de8fc8dff9e5f881a014d0 / 1586950 B / 25803 LF retained above as history.
    # v1.2.4 round-101: BUNDLE_SHA256 follows the round-101 rebuilt
    #   chess.html (「已分析数」consistency fix 方案 A: new single source of
    #   truth _reviewAnalyzedCount() used by BOTH the notification and the
    #   review UI, plus _reviewEvalCacheBindGame() cross-game key-space
    #   purge via an independent persisted game token).
    #   New SHA-256 106b14051c404e349b848377101885177b11ba98c93efe7ee4690e79f811a48a / 1627184 B / 26451 LF.
    #   Previous round-100 pin 0abfdd24dd13bc9db815b8d3696e440df9b68b8300fc051d4f97498a4397446b / 1621526 B / 26350 LF retained above as history.
# v1.2.4 round-103: BUNDLE_SHA256 follows the round-103 rebuilt
#   chess.html (T-01/02/03 per-step eval-cache invalidation instead of the
#   round-101 whole-cache purge; T-04 visual-annotation rollback iterating the
#   snapshot; T-05 clock tick-interval restart on rollback; T-06 eval-cache
#   rollback; T-07 rollback toast honesty; T-08 first-game escape-line strip;
#   T-09 designated-rook castling; T-13 cross-module write accessors;
#   T-14 analyzing vs no-result; T-15 10-ply cap checked first; T-16 Shredder
#   FEN; T-20 BACK follows the real z-order; T-26 dead code; T-27 catch reason;
#   T-32 pawn emoji variation selector).
#   New SHA-256 2eb03b1c8bd3a5ca34dae3f8cf1794deb2711addcf1e0e46e1d72acc35290889 / 1662396 B / 27003 LF.
#   Previous round-101 pin 106b14051c404e349b848377101885177b11ba98c93efe7ee4690e79f811a48a / 1627184 B / 26451 LF retained above as history.
# v1.2.4 round-104: BUNDLE_SHA256 follows the round-104 rebuilt
#   chess.html (T-04 rollback AI re-dispatch, T-02 token/cache flush order,
#   T-03 ack watchdog on all-failed dispatch, T-05 eval-cache restore gating,
#   T-06 BACK z-order incl. the export/partial-eval/setup dialogs, T-07 lock-held
#   autoConfig re-read, T-08 eval-option restore race, T-09 S4973 owner-code
#   refactor, T-10..14 five S2703 accessors, T-15/16 extractPvMoves complexity,
#   T-17/18 comment-only catches, T-19 catch Exception, T-20/21 nested ternaries).
#   New SHA-256 042c9528fde2d6753589b9348628a1e0c2430e575a44c1f02639130de4acf63b / 1668520 B / 27090 LF.
#   Previous round-103 pin 2eb03b1c8bd3a5ca34dae3f8cf1794deb2711addcf1e0e46e1d72acc35290889 / 1662396 B / 27003 LF retained above as history.
# v1.2.4 round-105: BUNDLE_SHA256 follows the round-105 rebuilt
#   chess.html (T-01 tablebase-probe guard after import rollback, T-02
#   _evalOptionLock ordering batch-begin vs engineStop restore, T-03
#   _engineOptionSendLock for Threads/Hash sends, T-04 go-marker dispatch/claim
#   sequence, T-05 license digest suffix, T-06 ledger order wording, T-07 S7741
#   typeof, T-08 S6582 optional chain, T-09 S4165 redundant isWhite, T-10 S4138
#   for...of, T-11 S6201 instanceof pattern).
#   New SHA-256 ce6514d0e3952d7a25c9aa8cd3ab80c2d63fba74b5966c4d424c94fcecca9d47 / 1670453 B / 27124 LF.
#   Previous round-104 pin 042c9528fde2d6753589b9348628a1e0c2430e575a44c1f02639130de4acf63b / 1668520 B / 27090 LF retained above as history.
# v1.2.4 round-106: BUNDLE_SHA256 follows the round-106 rebuilt
#   chess.html (T-01 the New Game dialog over-closed .dlg-content, which let
#   .dlg-btns escape .dlg and become its flex sibling inside .dov -- on a
#   tablet Cancel/Start rendered BESIDE the card and in portrait the ECO
#   description line was sliced horizontally).
#   New SHA-256 511b8430084066ca3463e0ee0156657615b2f4fc6279768c0f927e3b5d9aeae4 / 1671018 B / 27131 LF.
#   Previous round-105 pin ce6514d0e3952d7a25c9aa8cd3ab80c2d63fba74b5966c4d424c94fcecca9d47 / 1670453 B / 27124 LF retained above as history.
# v1.2.4 round-108: BUNDLE_SHA256 follows the round-108a+b+c rebuilt
#   chess.html (a=27 items zero-bundle-risk, b=11 concurrency fixes,
#   c=16 chess.src changes incl. B-01 executeMove game-over guard, 7.2
#   legalMoves/allLegalMoves split, 7.4 S4624 template flattening).
#   New SHA-256 bdab55e491410d032915229d7bf161251329eec5d1901f2bdf7aefd509970518 / 1682884 B / 27292 LF.
#   Previous round-106 pin 511b8430084066ca3463e0ee0156657615b2f4fc6279768c0f927e3b5d9aeae4 / 1671018 B / 27131 LF retained above as history.
# v1.2.4 round-109: BUNDLE_SHA256 follows the round-109 rebuilt chess.html
#   (CR-2 restored the synchronous ctrl-card hide in ui.js; CR-3 added
#   queryECOCompleted() in game-logic.js and switched the exported [ECO] /
#   [Opening] tags in ai-bridge.js to it).
#   New SHA-256 dcbc83f8edddcce6d332ee9e02667045f865aec3b63db40bdb0f3932c136b645 / 1684305 B / 27321 LF.
#   Previous round-108 pin bdab55e491410d032915229d7bf161251329eec5d1901f2bdf7aefd509970518 / 1682884 B / 27292 LF retained above as history.
# v1.2.4 round-112: BUNDLE_SHA256 follows the round-112 rebuilt chess.html
#   (F-01 repetition en-passant key, F-05a/F-05b MultiPV display, WORK-02 clock
#   fallback, WORK-03 MultiPV info-bar split, O-04 PGN text stage in a Blob
#   worker, O-05/O-09/O-07 in ui.js / state-store.js / pgn-standard.js).
#   New SHA-256 220e9cc4d6fc2e094ca045120507f41d245a298cbedf8071f0e2d103f592964c / 1724119 B / 28176 LF.
#   Previous round-109 pin dcbc83f8edddcce6d332ee9e02667045f865aec3b63db40bdb0f3932c136b645 / 1684305 B / 27321 LF retained above as history.
# v1.2.4 round-113: BUNDLE_SHA256 follows the round-113 rebuilt chess.html
#   (shared White-POV review evaluation view-model, same-step deltas, and
#   trend-chart mate/invalid-sample handling in ai-bridge.js and ui.js).
#   New SHA-256 2a16ffc4fbf2f7a7e6cfe81557e0f84893336565bbb13ff0e62ccf94665370bf / 1724801 B / 28199 LF.
#   Previous round-112 pin 220e9cc4d6fc2e094ca045120507f41d245a298cbedf8071f0e2d103f592964c / 1724119 B / 28176 LF retained above as history.
# v1.2.4 round-113 review-remediation checkpoint: dialog/PGN-worker/
#   recovery, Java/CI and verifier remediation followed the eval-only entry.
#   Current SHA-256 3d0ccead334c896a2495bf39a6cd8d4baa01a6d6ae3cad7df06615ef72e7a05a / 1731667 B / 28332 LF.
#   Previous eval-only round-113 pin 2a16ffc4fbf2f7a7e6cfe81557e0f84893336565bbb13ff0e62ccf94665370bf / 1724801 B / 28199 LF retained above as history.
# v1.2.4 round-114: recovery v2, dialog ownership, layered BACK, PGN Worker
#   cleanup and runtime feedback remediation rebuilt chess.html.
#   Current SHA-256 12374ec04ce6e038d522f56404994269385ffc8779ed8b20c17b09cff79f030a / 1739845 B / 28518 LF.
#   Previous round-113 checkpoint pin 3d0ccead334c896a2495bf39a6cd8d4baa01a6d6ae3cad7df06615ef72e7a05a / 1731667 B / 28332 LF retained above as history.
# v1.2.4 round-116: performance and maintenance closure (progress DOM dirty-check,
#   memoised analyzed count, cache trim at load, audio node release, PV->SAN cache
#   reuse, streaming eval-cache write) rebuilt chess.html.
#   Current SHA-256 19cbbce2a13af132057b7dd605985c207db8451b2f3cb3b25159955895184f0d / 1743856 B / 28594 LF.
#   Previous round-114 pin 12374ec04ce6e038d522f56404994269385ffc8779ed8b20c17b09cff79f030a / 1739845 B / 28518 LF retained above as history.
# v1.2.4 round-117: defect closure (recovery UCI_Chess960 before dispatch, MultiPV
#   late-index cap, stats import handoff de-duplication, directory-fsync null
#   guard, atomic option epoch, ponder discard-flag decision) rebuilt chess.html.
#   Current SHA-256 ca9a664ab60b83adb1e8f1677305373b9f47ab316f47d85bc08ea550df907557 / 1745788 B / 28621 LF.
# v1.2.4 round-120: P1/P3 closure batch rebuilt chess.html.
#   Current SHA-256 cc73a73f847a5d2dc77538c48a1bed027799ad4c57fea6ebb1449cb83da0637b / 1746488 B / 28632 LF.
#   (v1.2.4 round-123 (R123-33): round-122 had parked the round-120 pin under
#    the round-117 heading. The round-117 pin is ca9a664a.../1745788/28621
#    (worklog.md round-117); round-120 is cc73a73f.../1746488/28632 (worklog.md
#    round-120). Rounds 118/119 rebuilt no bundle. Comment only -- the
#    BUNDLE_SHA256 constant below is unchanged.)
# v1.2.4 round-121: review batch 7 (10 code + 8 doc items) rebuilt chess.html.
#   Current SHA-256 003fab0460b5754af677762999097efec2596ef34a80353db8d2e4fb766aa1f6 / 1769384 B / 28980 LF.
#   Previous round-120b pin 3963219c814384ce9583335445b71dc4b4a92827daaab52131b623a0aef4ada5 / 1763056 B / 28890 LF retained above as history.
# v1.2.4 round-122: review batch 8 response + setup-panel colour consistency rebuilt chess.html.
#   Current SHA-256 b3b8a3d114bdc913ed57fe090a67fd7139c6fe0403ca95e148088f934a2f1f8b / 1776277 B / 29074 LF.
#   Previous round-121 pin 003fab0460b5754af677762999097efec2596ef34a80353db8d2e4fb766aa1f6 / 1769384 B / 28980 LF retained above as history.
# v1.2.4 round-123: review batch 9 response (25 P0 items + 12 doc/ledger items + 2 workflow
#   items) rebuilt chess.html.
#   Current SHA-256 a6385ce5ee0e7f5dcaa1a61eced0df9172e3154a946cd924a8ef2adb4085a5f8 / 1788780 B / 29264 LF.
#   Previous round-122 pin b3b8a3d114bdc913ed57fe090a67fd7139c6fe0403ca95e148088f934a2f1f8b / 1776277 B / 29074 LF retained above as history.
# v1.2.4 round-124: T06 (legacy mate-delivered sentinel migration) + USR-01 (About page:
#   Stockfish provenance + FIDE Laws of Chess link) rebuilt chess.html.
#   Current SHA-256 567eed4b4954b2c07a3b36963d259fc156502629c1f5c241ad062c5177e7ab2c / 1790444 B / 29279 LF.
#   Previous round-123 pin a6385ce5ee0e7f5dcaa1a61eced0df9172e3154a946cd924a8ef2adb4085a5f8 / 1788780 B / 29264 LF retained above as history.
# v1.2.4 round-124 (B7/N03): canonical FIDE position key for repetition counting +
#   replay-rebuilt recovery counts rebuilt chess.html.
#   Current SHA-256 5da7405f1aa6a3d10c90b1ebc2edf7fc9eda82d3eb9f05edc3d0c13845bb7eff / 1797082 B / 29389 LF.
#   Previous round-124 A-batch pin 567eed4b4954b2c07a3b36963d259fc156502629c1f5c241ad062c5177e7ab2c / 1790444 B / 29279 LF retained above as history.
# v1.2.4 round-124 (N02): Chess960 castling — the engine entry is executed verbatim and an
#   ambiguous target square asks instead of picking silently. Rebuilt chess.html.
#   Current SHA-256 ef016ca34905778f472734c110f1f6ef0d715e9c2ff9ceb63051e700cf778d43 / 1800219 B / 29437 LF.
#   Previous round-124 (B7) pin 5da7405f1aa6a3d10c90b1ebc2edf7fc9eda82d3eb9f05edc3d0c13845bb7eff / 1797082 B / 29389 LF retained above as history.
# v1.2.4 round-124 (P14): a setup commit fixes the position only — the game starts
#   after an explicit time-control choice (untimed by default, no inheritance).
#   Previous round-124 (N02) pin ef016ca34905778f472734c110f1f6ef0d715e9c2ff9ceb63051e700cf778d43 / 1800219 B / 29437 LF retained above as history.
# v1.2.4 round-124 (batches 8/9/10): the recovery replay never starts from the synthetic
#   base, skipped tokens stay unverifiable, the PGN request slot keeps an older read
#   alive and the setup-start controls got accessible names. Rebuilt chess.html.
#   Previous round-124 (batches 8/9/10, first build) pin 35e1fa0510ec5a2d4f1b4a31cd703deb5fba37b1282e20d9dae1ff509099dcb3 / 1824525 B / 29791 LF retained above as history.
# v1.2.4 round-124 (engine + analysis packages): per-instance readyok session/request
#   identity, the single-writer go/stop boundary, the go start receipt after a
#   successful write, dispatched-vs-confirmed engine options and the single-record
#   eval persistence. Rebuilt chess.html.
#   Previous round-124 (engine + analysis, first build) pin 81031feb0575876fdea4a9b4c7237706091f6cb3fede8ccac4ccae9a0e796db2 / 1828774 B / 29851 LF retained above as history.
# v1.2.4 round-124 (CI fix): the PGN worker's source list now carries the splitter's
#   tag helpers — without them every worker parse failed with "is not defined"
#   (caught by o04 in CI). Rebuilt chess.html.
#   Previous round-124 (worker-source CI fix) pin 852a2d5b8cd24f9aa74d7b922039e6d7ac7c37ffc0523d5491739dcd334e6bae / 1829103 B / 29856 LF retained above as history.
# v1.2.4 round-124 (exit save): the game snapshot is written at the exit confirm and at
#   every lifecycle flush, so the exit dialog's promise is true. Rebuilt chess.html.
#   Previous round-124 (exit save) pin 910ca19fe1c047bd6d4354f8e773de6b026d967e117217d31a1032fd621078ee / 1830859 B / 29880 LF retained above as history.
# v1.2.4 round-125: CodeRabbit batches 11 + 12 — the first-game split carries brace
#   comments across lines, the exit save outlives the crash-snapshot expiry, and the go
#   start receipt now precedes the bestmove of the same search. Rebuilt chess.html.
#   Previous round-125 pin 429254b81ca391322bbcefbbd74020d078f7309639520cebf7c920b1c2f788af / 1840390 B / 30020 LF retained above as history.
# v1.2.4 round-126: CodeRabbit batches 13-15 — the round-125 self-corrections (go-write
#   budget per turn, per-dialog export dismissal, comment-only lines never separate
#   games, pre-check parity with the parser) plus the remaining batch-13/14/15 items.
#   Rebuilt chess.html.
#   Previous round-126 pin 08fb1fb6fe50508bf07b07cdfdb7b5e320ed5f5ee664adf2ba844e6156a0a379 / 1843148 B / 30061 LF retained above as history.
# v1.2.4 round-127: a manually set Elo is no longer overwritten by the next dispatch —
#   the page dispatches the EFFECTIVE level (8 for a manual profile) and Java re-asserts
#   the stored limitStrength/Elo pair for it. Rebuilt chess.html.
#   Previous round-127 pin 3ee6ca7facd70fbf5a06b9cbc4e632828d08f603c9149b19c16299e14cd0470f / 1843637 B / 30066 LF retained above as history.
# v1.2.4 round-128: the Elo target is a real number field clamped to Stockfish's declared
#   UCI_Elo range (1320-3190), with the range stated in the panel. Rebuilt chess.html.
#   Previous round-128 pin fa8d9d71911c45edfd7aec8899a511f76f8a1df97ffe5db1c6b383a8184b5e88 / 1845171 B / 30083 LF retained above as history.
# v1.2.4 round-129: AI levels 1-6 now span Stockfish's declared UCI_Elo range evenly
#   (1320/1694/2068/2442/2816/3190); manuals and docs updated. Rebuilt chess.html.
#   Previous round-130 pin 4ccc14d4ddf32a6f8bbf495dcfa8c6cd75e9ca609c3bb0e8299789075254c92e / 1845351 B / 30085 LF retained above as history.
# v1.2.4 round-131: CodeRabbit batches 16-18 — go-write toast timing, flip-side request
#   invalidation, Elo valueAsNumber, MultiPV receipt trimming, PGN scanner/pre-check,
#   recovery snapshot source, stats move-number/nested-RAV handling and the Java option
#   bookkeeping. Rebuilt chess.html.
#   Previous round-131 pin bd89607a4392524c89b3d14eb3f9c17db4a32bdd22110099b345ff3149621828 / 1849042 B / 30139 LF retained above as history.
# v1.2.4 round-132: CodeRabbit batches 19-20 — one shared per-turn retry budget for the
#   ack watchdog and the go-write failure, explicit-castling validation, hint invalidation
#   on a side switch, decimal time-control rejection, PASS-line counting by prefix and the
#   ELO range in the root docs. Rebuilt chess.html.
#   Previous round-132 pin fca07df247a5637c1000c4462b631916b0788ebb593f9bf385db7cc65484b323 / 1850184 B / 30156 LF retained above as history.
# v1.2.4 round-133: CodeRabbit batch 21 — the ack-timeout re-dispatch no longer resets the
#   shared retry budget, clearLastApplied() takes the option-send lock, the SAF failure toast
#   respects the import generation, the PGN stash is decided per request id, the setup clock
#   config is built from the validated fields and the docs were corrected. Rebuilt chess.html.
#   Historical round-133 SHA-256 015b16cb334622c511c91fbfd8b261c35a6bf309a34012a7da843d5fdef0222b / 1853600 B / 30194 LF.
# v1.2.4 round-152: rebuilt after the review-fix batch; the round-151 pin
#   ce418a794b4c2fd85b5eefbe40715251bd91503eed606870da510145a4a5fe24 is retained in PATCH-NOTES.md.
# v1.2.4 round-153: rebuilt after the CodeRabbit PR #68 batch of 2026-12-14; the round-152 pin
#   301cc65615799b2457c7d0648c642380be221f6d945dbfd878e802a302a6a48e / 1886381 B / 30623 LF is retained here as history.
# v1.2.4 round-154: rebuilt after the round-154 review-fix batch; the round-153 pin
#   be6b9344f7fd87f16d35dc7a8ec252b1e0e4b9fe2d360722dce5448bd8aec414 / 1893511 B / 30730 LF is retained here as history.
# v1.2.4 round-155: rebuilt after the round-155 review-fix batch; the round-154 pin
#   951944f2cd74e4ffca6480489c1e96b9e325cec14b51ec4439e93423abf4b909 / 1912821 B / 31013 LF is retained here as history.
# v1.2.4 round-156: rebuilt after the round-156 review-fix batch; the round-155 pin
#   9a9e4b0cede369a77b5341fb5911915fb62eb0043bc7f6680c8b87d0295a8bf1 / 1921046 B / 31158 LF is retained here as history.
# v1.2.4 round-158: rebuilt after the round-158 review-fix batch; the round-157 pin
#   140c47a559858c51430b42528f65caeed7c2f949de1640ff81747ed6be8ba1b1 / 1928257 B / 31273 LF is retained here as history.
# v1.2.4 round-159: rebuilt after the round-159 review-fix batch; the round-158 pin
#   719439b5bc4cbf8f17676fd49daa8d9bbfa0ba517e84015489ae8cd31163ce8c / 1938323 B / 31437 LF is retained here as history.
# v1.2.4 round-160: rebuilt after the round-160 review-fix batch; the round-159 pin
#   9e54c65a4adda8b1563569d6baae296e8b6a7fc44934a792f69325745fe31fd0 / 1943825 B / 31504 LF is retained here as history.
# v1.2.4 round-161: rebuilt after the round-161 batch; the round-160 pin
#   9e54c65a4adda8b1563569d6baae296e8b6a7fc44934a792f69325745fe31fd0 / 1943825 B / 31504 LF is retained here as history.
# v1.2.4 round-162: rebuilt after the round-162 batch; the round-161 pin
#   1b2bfda7af60e425a862e7eec164bb4759c63de5d7c15e30c279a30530825e5a / 1966048 B / 31834 LF is retained here as history.
# v1.2.4 round-163: rebuilt after the round-163 review-fix batch; the round-162 pin
#   ea2e35d7e788e5ee396dc56bacc526b290cbe7ce2f30e22aa9c74785dc41a215 / 1988840 B / 32164 LF is retained here as history.
# v1.2.4 round-167: rebuilt after the round-167 review-fix batch; the round-166 pin
#   96ee9c11347495759859f6166ba897ef1cc14b17e66dc985e20a98c8b5ad5057 / 2020632 B / 32741 LF is retained here as history.
# v1.2.4 round-168: rebuilt after the round-168 batch; the round-167 pin
#   dee8990e3ec716d3e54b49816481f9a909646dd159c2d66f14a986bb2d1f972a / 2031710 B / 32926 LF is retained here as history.
# v1.2.4 round-168 (2nd rebuild): A00 pre-fix linearisation of _pgmStripTrailingComments
#   and the S2871 sort comparator; the first round-168 pin
#   0408f70276a1a6b56d9c7f3ed80b40ebd2f1b41e1682f123df96bdcf1556084d / 2032793 B / 32938 LF is retained here as history.
# v1.2.4 round-169: code review batch (round-167/168 rounds) fixes; bundle rebuilt from
#   chess.src. Historical pins stay in the ledger headers and wiki; this is the live pin.
#   previous pin: 08076f31462862e2df12def2d4564a9b300a8107fca849ba45094db4a4f2ad12 / 2033626 B / 32951 LF (round-168).
# v1.2.4 round-171: rebuilt after the round-171 batch (31 Quick win + 4 Heavy); the round-170 pin
#   was cca161d913d6548aa1ae4c5eb0e4a74c75d2bef9e536695be81079c905c44fec / 2046666 B / 33156 LF.
# v1.2.4 round-181: rebuilt after the round-181 quality batch; the round-180 pin
#   ae674abfcf8258e26b132f02d0a70872dcaa628a83366fb260784f639e13cdf3 / 2089660 B / 33846 LF is retained here as history.
# v1.2.4 round-182: rebuilt after the F3 visible high-contrast switch; the round-181 pin
#   b76c4912078515f6de989aaefc36dd61812c03d0027acc4ab2080f1ead108331 / 2099554 B / 34150 LF is retained here as history.
# v1.2.4 round-186: BUNDLE_SHA256 followed the round-186 rebuilt chess.html
#   (UI-1 contrast button / UI-2 setup tips / M-1 PGN linear scan).
# v1.2.4 round-187: BUNDLE_SHA256 follows the adapted round-187 rebuild on
#   baseline f128785 (X-FEN outermost-rook fix, round-186/186b retained);
#   history: round-186 24e290f7a2afeca739a77dc1c7c3e76a879a7dedb9f96d0c8b7a846f90e4fed7 / 2106596 B / 34286 LF.
# v1.2.4 round-189: BUNDLE_SHA256 follows the post-submission audit rebuild
#   (designated-rook X-FEN detection, stats castling rights/header scan);
#   history: round-188 d303df24d9498bd3c302ff4ded63094643fc51675514d1db77503653e4f93597 / 2112746 B / 34481 LF.
# v1.2.4 round-192: BUNDLE_SHA256 follows the V-01 bounded RAV-expansion rebuild
#   (iterative flatten, depth/copy/char budgets, omitted-variations Toast);
#   history: round-189 be46b7918cbb716f6723567ef504d126dc971c643079c62042fd195ae6d1822d / 2113606 B / 34491 LF.
# v1.2.5 round-194b: BUNDLE_SHA256 follows the draw-claim emoji and trend summary cleanup
#   (history: round-194 64dbb48c9bd29bf284a80841654d2c7f0a4d4179a2f3721e070136b50cf6d463 / 2122309 B / 34681 LF).
BUNDLE_SHA256 = "4ea557f7797c7c2ac5df3b3dc4a3cc397e015b73d418db48baed9849c7b53d42"
EXCLUDED_DIRS = {".git", ".gradle", ".cxx", "build", ".idea", "__pycache__", "node_modules"}
EXCLUDED_FILES = {"local.properties", "keystore.properties", "keystore-info.txt", "regalia-signing.env"}
FORBIDDEN_SUFFIXES = (".jks", ".keystore", ".p12", ".pfx", ".apk", ".aab", ".idsig", ".so")


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _walk_error(error: OSError) -> None:
    raise error


def _is_jnilibs(parts: list[str]) -> bool:
    return any(tuple(parts[index:index + 3]) == ("src", "main", "jnilibs")
               for index in range(max(0, len(parts) - 2)))


def forbidden_name(path: PurePosixPath) -> bool:
    lower_parts = [part.lower() for part in path.parts]
    if not lower_parts:
        return True
    name = lower_parts[-1]
    if any(part in EXCLUDED_DIRS for part in lower_parts[:-1]):
        return True
    if _is_jnilibs(lower_parts):
        return True
    if name in EXCLUDED_FILES or name.endswith(FORBIDDEN_SUFFIXES):
        return True
    if name == ".git":
        return True
    if name == "stockfish":
        return True
    if "stockfish" in name and name.endswith((".tar", ".tar.gz", ".tgz", ".zip", ".7z", ".xz")):
        return True
    return False


def _is_output_artifact(path: Path, root: Path, output: Path | None) -> bool:
    if output is None:
        return False
    output = output.resolve()
    resolved = path.resolve()
    if resolved == output or resolved == output.with_name(output.name + ".lock"):
        return True
    return (resolved.parent == output.parent and
            (path.name.startswith(output.name + ".tmp-") or path.name == output.name + ".lock"))


def _is_rebuildable_test_artifact(output: Path, root: Path) -> bool:
    """v1.2.3 round-80 (CodeRabbit PR#60 re-review): the selftest packs its
    in-tree artifact TWICE to prove the output-artifact exclusion — the first
    pack creates verifier/runs/<round>-selftest-source.zip inside the tree,
    and the second call must be able to REBUILD it. Round-79's blanket
    "refusing to overwrite a payload source file" fired on that second call
    because the first ZIP had already become an in-tree payload file. Only
    outputs under verifier/runs/ named *-selftest-source.zip are treated as
    rebuildable test artifacts; the protected license and every other
    payload source file remain non-overwritable.
    """
    try:
        rel = output.relative_to(root)
    except ValueError:
        return False
    return (len(rel.parts) == 3 and rel.parts[:2] == ("verifier", "runs")
            and rel.name.endswith("-selftest-source.zip"))


def payload_files(root: Path, output: Path | None = None) -> list[Path]:
    """Return the complete regular-file payload; directory read errors abort."""
    root = root.resolve()
    files: list[Path] = []
    for directory, dirnames, filenames in os.walk(root, onerror=_walk_error):
        current = Path(directory)
        kept = []
        for dirname in sorted(dirnames):
            candidate = current / dirname
            rel = candidate.relative_to(root)
            if dirname in EXCLUDED_DIRS or rel.as_posix().lower() == "src/main/jnilibs":
                continue
            if candidate.is_symlink():
                raise AssertionError("symlink directory outside payload contract")
            kept.append(dirname)
        dirnames[:] = kept
        for filename in sorted(filenames):
            # v1.2.4 round-163 (C4-1): a linked worktree root has a regular-file .git
            #   pointer; never include it in the payload (nor fail on a .git symlink).
            if filename == ".git":
                continue
            path = current / filename
            rel = path.relative_to(root)
            if path.is_symlink() or not path.is_file():
                raise AssertionError("non-regular payload file")
            if _is_output_artifact(path, root, output):
                continue
            if forbidden_name(PurePosixPath(rel.as_posix())):
                continue
            files.append(path)
    return sorted(files, key=lambda path: path.relative_to(root).as_posix())


def is_archive_payload(path: Path, label: str) -> bool:
    """Detect ZIP content regardless of suffix; archive-shaped files fail closed."""
    try:
        with path.open("rb") as stream:
            detected = zipfile.is_zipfile(stream)
    except Exception:
        raise AssertionError(f"archive detection failed at {label}") from None
    return detected or path.suffix.lower() in (".zip", ".jar")


class BinaryInspector:
    """Reject signing material, engines, ELF and unsafe names at every depth."""

    def __init__(self) -> None:
        self.files = 0
        self.members = 0

    def consume(self, chunks, label: str, member_name: str | None = None) -> None:
        digest = hashlib.sha256()
        first = b""
        size = 0
        for chunk in chunks:
            if not first:
                first = chunk[:4]
            digest.update(chunk)
            size += len(chunk)
        if member_name is not None:
            self.members += 1
            path = PurePosixPath(member_name)
            if not safe_member_name(member_name) or forbidden_name(path):
                raise AssertionError(f"forbidden nested archive member at {label}")
        else:
            self.files += 1
        if first == b"\x7fELF":
            raise AssertionError(f"ELF content detected at {label}")
        value = digest.hexdigest()
        if value == ENGINE_SHA256:
            raise AssertionError(f"engine content detected at {label}")
        if value == KEYSTORE_SHA256:
            raise AssertionError(f"keystore content detected at {label}")
        if size == 0 and member_name is not None:
            # Empty non-archive documentation members are allowed.
            return

    def file(self, path: Path, label: str) -> None:
        with path.open("rb") as stream:
            self.consume(iter(lambda: stream.read(1024 * 1024), b""), label)

    def archive(self, source, label: str) -> Budget:
        return scan_archive(source, self.consume, label, limits=ArchiveLimits())


def protected_license_metadata(root: Path) -> tuple[int, str]:
    path = root / "LICENSE&NOTICE.zip"
    if not path.is_file() or path.stat().st_size == 0:
        raise AssertionError("current protected license archive is missing or empty")
    # Reject oversized or otherwise unsafe archives before testzip() performs
    # any unbounded decompression. CRC validation remains a separate gate.
    BinaryInspector().archive(path, "source.license")
    try:
        with zipfile.ZipFile(path) as archive:
            for info in archive.infolist():
                if not info.is_dir() and not safe_member_name(info.filename):
                    raise AssertionError("unsafe member in current protected license archive")
            if archive.testzip() is not None:
                raise AssertionError("current protected license archive CRC failure")
    except AssertionError:
        raise
    except Exception as exc:
        raise AssertionError("current protected license archive is invalid") from exc
    return path.stat().st_size, sha256_file(path)


def inspect_source_payload(files: list[Path]) -> BinaryInspector:
    inspector = BinaryInspector()
    for index, path in enumerate(files, 1):
        label = f"source.file{index}"
        inspector.file(path, label)
        if is_archive_payload(path, label):
            # Actual ZIP payloads recurse even with arbitrary suffixes or
            # leading data; malformed .zip/.jar payloads still fail closed.
            inspector.archive(path, label + ".archive")
    return inspector


def _required_entries() -> set[str]:
    required = {
        ".gitignore", ".github/dependabot.yml", ".github/workflows/codeql.yml",
        ".github/workflows/mobsf.yml", "build.gradle", "settings.gradle", "gradlew",
        "src/main/java/.mobsf", "src/main/cpp/engine_jni.cpp", "src/main/cpp/CMakeLists.txt",
        "src/main/assets/chess.html", "src/main/AndroidManifest.xml",
        "src/main/java/com/Regalia/MainActivity.java",
        "src/main/java/com/Regalia/AtomicFileStore.java",
        "src/main/java/com/Regalia/StockfishNative.java",
        "src/main/java/com/Regalia/PgnCacheManager.java",
        "verifier/README.md", "verifier/runs/recovery-round71.md", "verifier/runs/recovery-round72.md",
        "verifier/runs/recovery-round77.md",
        "verifier/runs/round71-audit.md", "verifier/runs/round72-audit.md",
        "verifier/v11/round72-acceptance.md", "verifier/v11/source_archive.py",
        "verifier/v11/_gate_common.py", "verifier/v11/secret_scan.py",
        "verifier/v11/archive_scan.py", "verifier/v11/negative-tests.py",
        "verifier/v11/integration-tests.py", "verifier/v11/browser-download.py",
        "verifier/v11/run-and-log.sh", "verifier/v11/verify-apk.py",
        "worklog.md", "LICENSE&NOTICE.zip",
    }
    for version in ("v4", "v5", "v6", "v7", "v8", "v9", "v10"):
        required.add(f"verifier/{version}/round71-acceptance.md")
    for name in ("acceptance.md", "run-and-log.sh", "source-checks.py", "atomic-file-store-test.py",
                 "eval-persistence-test.js", "build-concurrency.py", "syntax-checks.py", "source-gate.py",
                 "archive_scan.py", "source_archive.py", "verify-apk.py", "ndk-check.py", "stage-engine.py",
                 "integration-tests.py"):
        required.add(f"verifier/v13/{name}")
    return required


def pack(root: Path, output: Path) -> None:
    root = root.resolve()
    output = output.resolve()
    output.parent.mkdir(parents=True, exist_ok=True)
    # v1.2.3 round-79 (CodeRabbit PR#60 #21): refuse outputs that would
    #   overwrite a protected input — packing into LICENSE&NOTICE.zip's own
    #   path used to verify the original license, exclude it from the payload
    #   as "the output", and then os.replace() a license-less source ZIP over
    #   the original, reporting success. Outputs colliding with ANY payload
    #   source file are refused for the same reason; repacking to a fresh
    #   target path remains supported.
    protected_input = root / "LICENSE&NOTICE.zip"
    if output == protected_input.resolve():
        raise AssertionError("refusing to overwrite the protected LICENSE&NOTICE.zip input")
    if output in payload_files(root) and not _is_rebuildable_test_artifact(output, root):
        raise AssertionError("refusing to overwrite a payload source file")
    license_size, license_hash = protected_license_metadata(root)
    lock_path = output.with_name(output.name + ".lock")
    try:
        lock_fd = os.open(lock_path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    except FileExistsError as exc:
        raise AssertionError("another pack invocation owns this output lock") from exc
    temporary = None
    try:
        os.close(lock_fd)
        files = payload_files(root, output)
        if not files:
            raise AssertionError("empty source payload")
        inspect_source_payload(files)
        fd, temporary_name = tempfile.mkstemp(prefix=output.name + ".tmp-", dir=output.parent)
        temporary = Path(temporary_name)
        os.close(fd)
        total = 0
        try:
            with zipfile.ZipFile(temporary, "w", compression=zipfile.ZIP_DEFLATED,
                                 compresslevel=9, allowZip64=True) as archive:
                for path in files:
                    rel = path.relative_to(root).as_posix()
                    archive.write(path, PREFIX + rel)
                    total += path.stat().st_size
            # v1.2.3 round-79 (CodeRabbit PR#60 #22): publish only after the SAME
            #   bounded archive scan that verify applies to the delivery archive —
            #   a source containing a 129 MiB plain member passed pack's inspection
            #   while verify rejected the same ZIP; the budget check must gate the
            #   publish, not the later verify. Failure cleans the temporary file
            #   and leaves the previous output untouched.
            BinaryInspector().archive(temporary, "pack.temp")
            # v1.2.3 round-80 (CodeRabbit PR#60 re-review): the pack report
            #   carries THIS invocation's published bytes — size and SHA-256
            #   are read from the completed temporary BEFORE the publish; after
            #   os.replace another writer could swap the target and the old
            #   post-replace stat() would attest someone else's archive.
            zip_size = temporary.stat().st_size
            zip_digest = sha256_file(temporary)
            # Publish only our exclusively created temporary file while the
            # per-output lock prevents a concurrent replacement/stat race.
            os.replace(temporary, output)
            temporary = None
        finally:
            if temporary is not None:
                temporary.unlink(missing_ok=True)
        print(f"source_entries={len(files)}")
        print(f"source_uncompressed_bytes={total}")
        print(f"protected_license_archive_bytes={license_size}")
        print(f"protected_license_archive_sha256={license_hash}")
        print(f"source_zip_bytes={zip_size}")
        print(f"source_zip_sha256={zip_digest}")
        print(f"SOURCE-PACK-V13 OK: {output}")
    finally:
        lock_path.unlink(missing_ok=True)


def verify(root: Path, archive_path: Path) -> None:
    root = root.resolve()
    archive_path = archive_path.resolve()
    if not archive_path.is_file():
        raise AssertionError("source ZIP missing")
    # v1.2.3 round-79 (CodeRabbit PR#60 #23): ONE open file object serves the
    #   bounded scan, every content check AND the reported size/SHA-256 — the
    #   old code re-read the path after the with-block, so a concurrent
    #   os.replace could attest an unchecked replacement; the fd below stays
    #   fixed to the verified bytes even if the path changes underneath.
    with archive_path.open("rb") as raw:
        # The bounded walker must reject hostile sizes before any member digest,
        # CRC pass or archive.read() can decompress the delivery archive.
        inspector = BinaryInspector()
        budget = inspector.archive(raw, "delivery.source")
        license_size, license_hash = protected_license_metadata(root)
        expected_files = payload_files(root, archive_path)
        inspect_source_payload(expected_files)
        expected = {PREFIX + path.relative_to(root).as_posix(): path for path in expected_files}
        with zipfile.ZipFile(raw) as archive:
            names = archive.namelist()
            if len(names) != len(set(names)):
                raise AssertionError("duplicate source-ZIP entry")
            if not names or any(not name.startswith(PREFIX) for name in names):
                raise AssertionError("source-ZIP prefix mismatch")
            actual = set(names)
            if actual != set(expected):
                raise AssertionError(
                    f"complete source manifest mismatch: missing={len(set(expected)-actual)} "
                    f"unexpected={len(actual-set(expected))}"
                )
            for name, path in expected.items():
                rel = name[len(PREFIX):]
                member_path = PurePosixPath(rel)
                if not rel or name.endswith("/") or member_path.is_absolute() or ".." in member_path.parts:
                    raise AssertionError("unsafe or non-file source entry")
                if forbidden_name(member_path):
                    raise AssertionError("forbidden source entry")
                with archive.open(name) as stream:
                    archived_hash = hashlib.file_digest(stream, "sha256").hexdigest()
                if archived_hash != sha256_file(path):
                    raise AssertionError(f"source content digest mismatch at entry {len(rel)}")
            if archive.testzip() is not None:
                raise AssertionError("source-ZIP CRC failure")
            missing = sorted(_required_entries() - {name[len(PREFIX):] for name in names})
            if missing:
                raise AssertionError(f"missing required source entries: {len(missing)}")
            protected = archive.read(PREFIX + "LICENSE&NOTICE.zip")
            if protected != (root / "LICENSE&NOTICE.zip").read_bytes():
                raise AssertionError("current protected license archive differs from archived current bytes")
            if hashlib.sha256(archive.read(PREFIX + "src/main/assets/chess.html")).hexdigest() != BUNDLE_SHA256:
                raise AssertionError("source bundle hash mismatch")
            gradlew = archive.getinfo(PREFIX + "gradlew")
            gradlew_mode = stat.S_IMODE(gradlew.external_attr >> 16)
            if gradlew_mode != 0o755:
                raise AssertionError(
                    f"gradlew source-ZIP mode must be exactly 0755, got {gradlew_mode:04o}"
                )
        print(f"source_entries={len(names)} crc_ok=true duplicate_entries=0 manifest_exact=true")
        print(f"nested_archive_members_scanned={budget.members} nested_archive_bytes={budget.bytes}")
        print(f"protected_license_archive_bytes={license_size}")
        print(f"protected_license_archive_sha256={license_hash} current_byte_identical=true")
        print("engine_hash_matches=0 keystore_hash_matches=0 elf_entries=0 recursive_forbidden_members=0")
        # v1.2.3 round-79 (CodeRabbit PR#60 #23): identity of the SAME verified
        # file object — size and SHA-256 are read from the already-open fd,
        # never by re-opening the path.
        raw.seek(0)
        archive_hash = hashlib.sha256()
        for chunk in iter(lambda: raw.read(1024 * 1024), b""):
            archive_hash.update(chunk)
        size = raw.tell()
        print(f"source_zip_bytes={size}")
        # v1.2.3 round-80 (CodeRabbit PR#60 re-review): print the hex DIGEST —
        #   formatting the hash object emitted `<sha256 ... object at ...>`
        #   instead of the digest, so a passing archive could not be identified
        #   by its own success line.
        print(f"source_zip_sha256={archive_hash.hexdigest()}")
        print("SOURCE-ZIP-V13-GATE OK: exact current manifest, recursive binary inspection, no engine/build/signing material")


def main() -> None:
    root = Path(__file__).resolve().parents[2]
    parser = argparse.ArgumentParser()
    subparsers = parser.add_subparsers(dest="command", required=True)
    pack_parser = subparsers.add_parser("pack")
    pack_parser.add_argument("output", type=Path)
    verify_parser = subparsers.add_parser("verify")
    verify_parser.add_argument("archive", type=Path)
    args = parser.parse_args()
    if args.command == "pack":
        pack(root, args.output)
    else:
        verify(root, args.archive)


if __name__ == "__main__":
    main()
