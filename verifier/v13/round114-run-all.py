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

"""Fail-closed Round-114 contract battery.

Node and host-Java checks are unconditional. The real Chromium SP-ID matrix is
opt-in because CI does not provision Playwright/Chromium:
  JAVA_HOME=<jdk17> python3 verifier/v13/round114-run-all.py
  JAVA_HOME=<jdk17> python3 verifier/v13/round114-run-all.py --include-chromium

Every required script must exist, exit zero and emit at least one PASS line.
Missing files, zero-assertion successes and explicit skips all fail the battery.
Browser evidence remains Chromium evidence, never Android WebView/device proof.
"""
from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time

HERE = Path(__file__).resolve().parent
CHECKS = [
    ("BACK production-JS layer matrix", "round114-back-runtime-contract-test.js", "node"),
    ("ECO IndexedDB transaction lifecycle", "round114-eco-cache-contract-test.js", "node"),
    ("new-game/setup/terminal runtime contracts", "round114-game-runtime-contract-test.js", "node"),
    ("statistics heatmap async ownership", "round114-heatmap-contract-test.js", "node"),
    ("Java initialization and BACK host contracts", "round114-init-recovery-test.py", "python"),
    ("modal focus, theme and R-07 ownership", "round114-modal-contract-test.js", "node"),
    ("notification delivery retry receipts", "round114-notification-contract-test.js", "node"),
    ("PGN Worker lifecycle and exactly-once settlement", "round114-pgn-worker-lifecycle-test.js", "node"),
    ("recovery schema v2 and post-recovery play", "round114-recovery-v2-contract-test.js", "node"),
    ("SAN check/checkmate bilingual tactics", "round114-stats-tactics-contract-test.js", "node"),
    ("file-picker/export bilingual UI feedback", "round114-ui-feedback-contract-test.js", "node"),
    ("round-176 fix contracts (bundle + stats + Java log redaction)", "round176-fix-contract-test.js", "node"),
    ("round-179 fix contracts (bundle + Java sandbox/escaping/receipts)", "round179-fix-contract-test.js", "node"),
    ("round-180 a11y contracts (bundle + stats + Java)", "round180-a11y-contract-test.js", "node"),
    ("round-181 quality contracts (bundle + stats + Java)", "round181-fix-contract-test.js", "node"),
    ("round-182 high-contrast switch contracts (bundle + stats + Java)", "round182-a11y-contrast-test.js", "node"),
    ("round-183 PGN two-phase publish contracts (lock scope + UTF-8 counter)", "round183-pgn-two-phase-test.py", "python"),
    ("round-184 fix contracts (persistence refusal, start boundaries, lock/sequence, logs, bridge, dedup)", "round184-fix-contract-test.js", "node"),
    ("round-185 fix contracts (Chess960 castling, atomic encoder/canonical paths, verifier scanners, Base64 transport, contrast Toast, docs)", "round185-fix-contract-test.js", "node"),
    ("round-186 fix contracts (F-01/F-02 difficulty receipts, UI-1/UI-2, WebViewHardening, path redaction, canonical cache, MediaStore path)", "round186-fix-contract-test.js", "node"),
    ("round-186 PGN linear scan contracts (main bundle + stats slice, old/new differential + scaling)", "round186-pgn-linear-test.js", "node"),
    ("round-187 X-FEN castling rights (main page + stats parser, all 960 starts, real O-O/O-O-O PGNs)", "round187-xfen-castling-test.js", "node"),
    ("round-188 Tablebase WDL perspective (top-level vs child category, DTZ ordering, real Lichess fixtures)", "round188-tablebase-wdl-test.js", "node"),
    ("round-188 shared Position Notation (strict FEN, X-FEN side selection, main/stats parity)", "round188-position-notation-test.js", "node"),
    ("round-188 evaluation POV (White-POV numbers, Player-POV report, statistics summary)", "round188-evaluation-pov-test.js", "node"),
    ("round-188 stats variation linearisation (unknown digit runs, output preservation, scaling)", "round188-stats-variation-linear-test.js", "node"),
    ("round-188 fix contracts (StatsActivity theme, FEN-derived Chess960, wiki credential split, trusted builder)", "round188-fix-contract-test.js", "node"),
    ("round-192 PGN RAV expansion budgets (main page parser + worker source + import notice)", "round192-rav-budget-test.js", "node"),
    ("round-193 player-perspective evaluation reports, trend holes, RAV anchors and export CSP", "round193-eval-player-report-test.js", "node"),
]
CHROMIUM = ("Chromium Chess960 SP-ID input matrix", "round114-chromium-spid-test.py", "python")
CHROMIUM_EXTRA = ("round-180 a11y Chromium + axe matrix", "round180-a11y-chromium.py", "python")


def _text(value) -> str:
    """TimeoutExpired hands back bytes on POSIX; str() would print b'...\n...'."""
    if isinstance(value, bytes):
        return value.decode("utf-8", "replace")
    return value or ""


def _run_check(check, env):
    """Run ONE contract script and return its raw outcome (no verdict logic here)."""
    label, script, runtime = check
    path = HERE / script
    if not path.is_file():
        return {"label": label, "script": script, "state": "missing",
                "stdout": "", "stderr": "", "elapsed": 0.0, "rc": None}
    command = ["node" if runtime == "node" else sys.executable, str(path)]
    started = time.time()
    try:
        proc = subprocess.run(
            command, cwd=HERE.parents[1], env=env, text=True,
            # v1.2.4 round-171 (#17): never let a child's non-UTF-8 output crash the runner
            #   with a UnicodeDecodeError under a C/POSIX locale; decode as UTF-8 with
            #   replacement so the failure surfaces as the child's own result.
            encoding="utf-8", errors="replace",
            # v1.2.4 round-139m: 300s (was 180s) — with the pool a legitimate slow script
            #   must not be killed just because the runner is busier.
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=300,
        )
    except subprocess.TimeoutExpired as exc:
        return {"label": label, "script": script, "state": "timeout",
                "stdout": _text(exc.stdout), "stderr": _text(exc.stderr),
                "elapsed": time.time() - started, "rc": None}
    except OSError as exc:
        # round-169 (#116): a missing node/python on PATH must become a per-check
        #   failure, not an exception that aborts the whole report.
        return {"label": label, "script": script, "state": "error",
                "stdout": "", "stderr": f"{script}: {exc}",
                "elapsed": time.time() - started, "rc": None}
    return {"label": label, "script": script, "state": "done",
            "stdout": proc.stdout, "stderr": proc.stderr,
            "elapsed": time.time() - started, "rc": proc.returncode}


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--include-chromium", action="store_true")
    args = parser.parse_args()
    checks = list(CHECKS) + ([CHROMIUM, CHROMIUM_EXTRA] if args.include_chromium else [])
    failed: list[str] = []
    total_assertions = 0
    with tempfile.TemporaryDirectory(prefix="regalia-r114-pycache-") as temporary:
        env = os.environ.copy()
        env["PYTHONPYCACHEPREFIX"] = str(Path(temporary) / "pycache")
        env["PYTHONDONTWRITEBYTECODE"] = "1"
        # v1.2.4 round-139m: run the independent contract scripts concurrently (bounded pool).
        #   None of them writes a file or asserts on wall-clock time, so contention can only make
        #   them slower, never change a verdict. Results are still reported in the ORIGINAL order
        #   and every failure mode (missing / timeout / skipped / zero assertions / exit code) is
        #   unchanged.
        with ThreadPoolExecutor(max_workers=4) as pool:
            results = list(pool.map(lambda c: _run_check(c, env), checks))
        for result in results:
            label, script = result["label"], result["script"]
            if result["state"] == "missing":
                print(f"FAIL {label} ({script} is missing)")
                failed.append(label)
                continue
            if result["state"] == "timeout":
                print(f"FAIL {label} ({script}: timeout after 300s)")
                if result["stdout"]:
                    sys.stdout.write(result["stdout"][-3000:])
                if result["stderr"]:
                    sys.stderr.write(result["stderr"][-3000:])
                failed.append(label)
                continue
            if result["state"] == "error":
                print(f"FAIL {label} ({script}: could not start: {result['stderr']})")
                failed.append(label)
                continue
            proc_stdout, proc_stderr = result["stdout"], result["stderr"]
            returncode = result["rc"]
            elapsed = result["elapsed"]
            # v1.2.4 round-117 (R117-11): count RESULT lines only. The old
            #   substring count also matched "NOTE: no PASS assertions ran", so a
            #   script that ran zero assertions was recorded as one passing check.
            passes = sum(1 for line in proc_stdout.splitlines()
                         if line.startswith("PASS "))
            if returncode == 0 and passes > 0:
                total_assertions += passes
                summary = next((line for line in reversed(proc_stdout.splitlines())
                                if line.startswith("round114-") and ("passed=" in line or ": OK" in line)), "")
                print(f"PASS {label:47s} ({passes:3d} checks, {elapsed:5.1f}s) {summary}")
            else:
                reason = ("required check skipped" if returncode == 78 else
                          "zero assertions" if returncode == 0 else f"exit code {returncode}")
                print(f"FAIL {label} ({script}: {reason}, {elapsed:.1f}s)")
                sys.stdout.write(proc_stdout[-6000:])
                sys.stderr.write(proc_stderr[-6000:])
                failed.append(label)
    if failed:
        print("round114-run-all: FAILED -> " + ", ".join(failed))
        return 1
    print(f"round114-run-all: OK ({len(checks)} scripts, {total_assertions} PASS assertions"
          f"{', Chromium included' if args.include_chromium else ''})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
