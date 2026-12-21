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

"""Fail-closed Round-116 battery (performance contracts, streaming write and
verifier governance).

Every required script must exist, exit zero and emit at least one PASS line.
Missing files, zero-assertion successes, explicit skips (exit 78) and timeouts
all fail the battery, exactly like the Round-114/115 runners.

  JAVA_HOME=<jdk17> python3 verifier/v13/round116-run-all.py
"""
from __future__ import annotations

import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time

HERE = Path(__file__).resolve().parent
CHECKS = [
    ("performance contracts (P2-27/28/33/34/36)", "round116-perf-contract-test.js", "node"),
    ("eval-cache streaming write (P2-32)", "round116-java-stream-test.py", "python"),
    ("verifier live/manual/archived manifest", "round116-verifier-manifest-test.py", "python"),
]


def main() -> int:
    failed: list[str] = []
    total_assertions = 0
    with tempfile.TemporaryDirectory(prefix="regalia-r116-pycache-") as temporary:
        env = os.environ.copy()
        env["PYTHONPYCACHEPREFIX"] = str(Path(temporary) / "pycache")
        env["PYTHONDONTWRITEBYTECODE"] = "1"
        for label, script, runtime in CHECKS:
            path = HERE / script
            if not path.is_file():
                print(f"FAIL {label} ({script} is missing)")
                failed.append(label)
                continue
            command = [sys.executable if runtime == "python" else runtime, str(path)]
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
            # v1.2.4 round-132: count RESULT lines by prefix, not substrings — a source
            #   line that merely contains "PASS " must not inflate the assertion total.
            passes = sum(1 for line in proc.stdout.splitlines() if line.startswith("PASS "))
            if proc.returncode == 0 and passes > 0:
                total_assertions += passes
                summary = next((line for line in reversed(proc.stdout.splitlines())
                                if line.startswith("round116-")), "")
                print(f"PASS {label:47s} ({passes:3d} checks, {elapsed:5.1f}s) {summary}")
            else:
                reason = ("required check skipped" if proc.returncode == 78 else
                          "zero assertions" if proc.returncode == 0 else
                          f"exit code {proc.returncode}")
                print(f"FAIL {label} ({script}: {reason}, {elapsed:.1f}s)")
                sys.stdout.write(proc.stdout[-6000:])
                sys.stderr.write(proc.stderr[-6000:])
                failed.append(label)
    if failed:
        print("round116-run-all: FAILED -> " + ", ".join(failed))
        return 1
    print(f"round116-run-all: OK ({len(CHECKS)} scripts, {total_assertions} PASS assertions)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
