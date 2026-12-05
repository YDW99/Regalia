#!/usr/bin/env python3
# Copyright (C) 2026 Regalia
#
# AI-GEN: AI assisted
# This code was AI-assisted and has been reviewed for GPL v3 compliance.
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

"""Round-112 O-03: the A/B differential of the batched setoption protocol.

The baseline is the git HEAD version of the two files (the per-option round
trip); the candidate is the working tree (ONE batch, ONE isready/readyok).
Both are compiled and run under the SAME fixtures, and the observable UCI
command sequences are compared:

  * the "setoption" commands must be IDENTICAL - same options, same order,
    same values. That is the "the engine protocol did not change" guarantee;
  * the candidate's command stream must be the baseline's "setoption" list
    plus exactly ONE trailing "isready" - i.e. the ONLY difference is that
    the intermediate "isready" round trips are gone;
  * when one option fails, both versions must stop at the same option and
    both must NAME it;
  * when the engine never answers "isready" (a running search), the
    baseline burns one 3s deadline per option while the candidate must not
    wait at all - no timeout, no deadlock.

Run:  JAVA_HOME=<jdk> python3 verifier/v13/round112-o03-ab-diff-test.py
"""

import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import round112_o03_harness as H  # noqa: E402

failures = []


def check(ok, label):
    if ok:
        print('PASS ' + label)
    else:
        failures.append(label)
        print('FAIL ' + label)


prod_helper = H.CONFIG_HELPER.read_text(encoding='utf-8')
prod_stockfish = H.STOCKFISH.read_text(encoding='utf-8')
base_helper = H.git_baseline('src/main/java/com/Regalia/EngineConfigHelper.java')
base_stockfish = H.git_baseline('src/main/java/com/Regalia/StockfishNative.java')
if base_helper is None or base_stockfish is None:
    print('NOTE SKIP A/B: HEAD already carries the round-112 sources (or the baseline is unreadable), '
          'so this tree has no pre-change baseline to A/B against.')
    raise SystemExit(0)

check('sendSetOptionBatch' not in base_helper,
      'A/B: the baseline really is the pre-batch implementation')
check('sendSetOptionBatch' in prod_helper,
      'A/B: the candidate really is the batched implementation')

baseline = H.run_variant(base_helper, base_stockfish, False, 'baseline')['scenarios']
candidate = H.run_variant(prod_helper, prod_stockfish, True, 'candidate')['scenarios']


def setoptions(commands):
    return [c for c in commands if c.startswith('setoption ')]


def isready_count(commands):
    return len([c for c in commands if c == 'isready'])


for scenario in ('healthy', 'write-failure', 'busy-engine'):
    base_cmds = baseline[scenario]['commands']
    cand_cmds = candidate[scenario]['commands']
    base_opts = setoptions(base_cmds)
    cand_opts = setoptions(cand_cmds)
    check(base_opts == cand_opts,
          'A/B: the setoption sequence is identical item by item (%s)' % scenario)

base_healthy = baseline['healthy']['commands']
cand_healthy = candidate['healthy']['commands']
check(isready_count(base_healthy) == len(setoptions(base_healthy)),
      'A/B: the baseline confirms every single option with its own isready')
check(isready_count(cand_healthy) == 1,
      'A/B: the candidate confirms the whole batch with ONE isready')
check(cand_healthy == setoptions(cand_healthy) + ['isready'],
      'A/B: the candidate command stream is the option list plus one trailing '
      'isready - nothing else changed')
check(cand_healthy[-1] == 'isready',
      'A/B: the confirming isready comes after the last setoption')

# The failure case: both versions stop at the same option and both name it.
base_fail_logs = baseline['write-failure']['logs']
cand_fail_logs = candidate['write-failure']['logs']
base_named = [l for l in base_fail_logs if 'Move Overhead' in l]
cand_named = [l for l in cand_fail_logs if 'Move Overhead' in l]
check(bool(base_named),
      'A/B: the baseline names the option whose handshake failed')
check(bool(cand_named),
      'A/B: the candidate names the same option')
check(bool(cand_named) and 'batch position 3/9' in cand_named[0],
      'A/B: the candidate names the option AND its position in the batch')
check(setoptions(baseline['write-failure']['commands'])
      == setoptions(candidate['write-failure']['commands']),
      'A/B: both versions stop at the same option when the write fails')

# The busy engine: the baseline waits per option, the candidate must not.
base_busy = baseline['busy-engine']['elapsed']
cand_busy = candidate['busy-engine']['elapsed']
check(base_busy >= 1000,
      'A/B: the baseline really blocks on the missing readyok (%dms)' % base_busy)
check(cand_busy < 500,
      'A/B: the candidate does not block on the missing readyok (%dms)' % cand_busy)
check(cand_busy * 4 < base_busy,
      'A/B: the candidate is at least 4x faster than the baseline while the '
      'engine is busy (%dms vs %dms)' % (cand_busy, base_busy))
check(setoptions(baseline['busy-engine']['commands'])
      == setoptions(candidate['busy-engine']['commands']),
      'A/B: the busy engine still receives exactly the same options')

if failures:
    raise SystemExit('round112-o03-ab-diff-test: FAILED ' + ', '.join(failures))
print('round112-o03-ab-diff-test: OK')
