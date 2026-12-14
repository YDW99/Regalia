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

"""Round-112 verifier runner: runs every new round-112 check.

  F-03        round112-pgn-rename-test.py
  WORK-CQ-01  round112-engine-error-test.py
  L-01        round112-saf-i18n-test.py
  O-02/O-08   round112-caps-test.py
  WORK-01/O-10 round112-export-cleanup-test.py
  WORK-04     round112-progress-snapshot-test.py
              round112-progress-benchmark.py

Every check compiles the PRODUCTION Java sources (extracted from the real
files) against host-only Android stubs and exercises them.

Run:  JAVA_HOME=<jdk> python3 verifier/v13/round112-run-all.py
"""
from pathlib import Path
import os
import subprocess
import sys
import time

HERE = Path(__file__).resolve().parent

CHECKS = [
    ('F-03        rename sidecar invariant', 'round112-pgn-rename-test.py'),
    ('WORK-CQ-01  engine error surface', 'round112-engine-error-test.py'),
    ('L-01        SAF picker i18n bridge', 'round112-saf-i18n-test.py'),
    ('O-02/O-08   eval cache + asset caps', 'round112-caps-test.py'),
    ('WORK-01/O-10 export cleanup + daemon', 'round112-export-cleanup-test.py'),
    ('WORK-04     progress payload equivalence', 'round112-progress-snapshot-test.py'),
    ('WORK-04     progress hot-path benchmark', 'round112-progress-benchmark.py'),
]

failed = []
for label, script in CHECKS:
    path = HERE / script
    if not path.is_file():
        print('SKIP %s (%s is missing)' % (label, script))
        failed.append(label)
        continue
    started = time.time()
    try:
        proc = subprocess.run([sys.executable, str(path)], capture_output=True, text=True, timeout=300)
    except subprocess.TimeoutExpired:
        elapsed = time.time() - started
        print('TIMEOUT %-42s (%s, %.1fs)' % (label, script, elapsed))
        failed.append(label)
        continue
    elapsed = time.time() - started
    passes = sum(1 for line in proc.stdout.splitlines() if line.startswith('PASS '))
    if proc.returncode == 0 and passes > 0:
        print('PASS %-42s (%s, %d checks, %.1fs)'
              % (label, script, passes, elapsed))
    else:
        state = 'SKIPPED' if proc.returncode == 78 else 'FAIL'
        reason = ('required check skipped' if proc.returncode == 78
                  else 'zero assertions' if proc.returncode == 0
                  else 'exit code %d' % proc.returncode)
        print('%s %-42s (%s, %s, %.1fs)' % (state, label, script, reason, elapsed))
        sys.stdout.write(proc.stdout[-4000:])
        sys.stderr.write(proc.stderr[-4000:])
        failed.append(label)

if failed:
    print('round112-run-all: FAILED -> ' + ', '.join(failed))
    raise SystemExit(1)
print('round112-run-all: OK (%d checks)' % len(CHECKS))
