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
]
CHROMIUM = ("Chromium Chess960 SP-ID input matrix", "round114-chromium-spid-test.py", "python")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--include-chromium", action="store_true")
    args = parser.parse_args()
    checks = list(CHECKS) + ([CHROMIUM] if args.include_chromium else [])
    failed: list[str] = []
    total_assertions = 0
    with tempfile.TemporaryDirectory(prefix="regalia-r114-pycache-") as temporary:
        env = os.environ.copy()
        env["PYTHONPYCACHEPREFIX"] = str(Path(temporary) / "pycache")
        env["PYTHONDONTWRITEBYTECODE"] = "1"
        for label, script, runtime in checks:
            path = HERE / script
            if not path.is_file():
                print(f"FAIL {label} ({script} is missing)")
                failed.append(label)
                continue
            command = [runtime == "node" and "node" or sys.executable, str(path)]
            started = time.time()
            try:
                proc = subprocess.run(
                    command, cwd=HERE.parents[1], env=env, text=True,
                    stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=180,
                )
            except subprocess.TimeoutExpired as exc:
                print(f"FAIL {label} ({script}: timeout after 180s)")
                if exc.stdout:
                    sys.stdout.write(str(exc.stdout)[-3000:])
                if exc.stderr:
                    sys.stderr.write(str(exc.stderr)[-3000:])
                failed.append(label)
                continue
            elapsed = time.time() - started
            # v1.2.4 round-117 (R117-11): count RESULT lines only. The old
            #   substring count also matched "NOTE: no PASS assertions ran", so a
            #   script that ran zero assertions was recorded as one passing check.
            passes = sum(1 for line in proc.stdout.splitlines()
                         if line.startswith("PASS "))
            if proc.returncode == 0 and passes > 0:
                total_assertions += passes
                summary = next((line for line in reversed(proc.stdout.splitlines())
                                if line.startswith("round114-") and ("passed=" in line or ": OK" in line)), "")
                print(f"PASS {label:47s} ({passes:3d} checks, {elapsed:5.1f}s) {summary}")
            else:
                reason = ("required check skipped" if proc.returncode == 78 else
                          "zero assertions" if proc.returncode == 0 else f"exit code {proc.returncode}")
                print(f"FAIL {label} ({script}: {reason}, {elapsed:.1f}s)")
                sys.stdout.write(proc.stdout[-6000:])
                sys.stderr.write(proc.stderr[-6000:])
                failed.append(label)
    if failed:
        print("round114-run-all: FAILED -> " + ", ".join(failed))
        return 1
    print(f"round114-run-all: OK ({len(checks)} scripts, {total_assertions} PASS assertions"
          f"{', Chromium included' if args.include_chromium else ''})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
