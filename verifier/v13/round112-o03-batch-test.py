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

"""Round-112 O-03: the batched setoption protocol.

O-03 closes the round-44 (C9) design debt: applySettings() used to issue one
"setoption + isready + wait for readyok" round trip PER option. It now writes
every "setoption" back to back and confirms the whole batch with ONE
"isready"/"readyok".

The test has three halves:

  * a SOURCE gate: the batch protocol is really there and the hard
    constraints hold in the source --
      - applySettings sends one batch, not one round trip per option;
      - the batch never BLOCKS on a readyok (no latch, no await) and never
        touches the shared readyOkLatchHolder slot the blocking waiters own;
      - the lock chain is still _autoConfigLock -> _engineOptionSendLock ->
        _readyOkLock (no inversion anywhere);
      - isEngineReady() is never called while the send lock is held;
      - the reader thread resolves the batch confirmation;
      - the git HEAD baseline still shows the old per-option behaviour, so
        the gates cannot pass by accident;
  * a RUNTIME gate: the PRODUCTION code is compiled against host-only
    Android stubs and exercised --
      - the emitted UCI sequence is the expected setoption list plus exactly
        ONE trailing isready;
      - a failing option is still NAMED (index, name and value) and the
        options after it are not sent;
      - an engine that never answers isready does NOT block the caller
        (the old code waited 3s per option, the batch must not wait at all);
      - the runtime lock order holds (the readyok lock is never taken
        without the send lock) and isEngineReady() is never called under the
        send lock.

The A/B differential against the git HEAD baseline lives in
round112-o03-ab-diff-test.py.

Run:  JAVA_HOME=<jdk> python3 verifier/v13/round112-o03-batch-test.py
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


prod_helper_src = H.CONFIG_HELPER.read_text(encoding='utf-8')
prod_stockfish_src = H.STOCKFISH.read_text(encoding='utf-8')
base_helper_src = H.git_baseline('src/main/java/com/Regalia/EngineConfigHelper.java')
base_stockfish_src = H.git_baseline('src/main/java/com/Regalia/StockfishNative.java')
if base_helper_src is None or base_stockfish_src is None:
    print('SKIPPED: fixed pre-round-112 baseline ' + H.BASELINE_REF
          + ' is unavailable; the required source and runtime gates cannot run.')
    raise SystemExit(78)

helper_code = H.strip_comments(prod_helper_src)
stockfish_code = H.strip_comments(prod_stockfish_src)
base_helper_code = H.strip_comments(base_helper_src)

# --------------------------------------------------------------- source gates
# v1.2.4 round-161 (N26): applySettings() now returns whether the AUTO configuration was
#   actually dispatched (the import receipt follows the real outcome). The production
#   signature is `boolean`; the git baseline predates that change and stays `void`.
apply_settings = H.extract_method(helper_code, 'public boolean applySettings()')
batch_method = H.extract_method(stockfish_code,
                                'private EngineConfigHelper.OptionBatchResult sendSetOptionBatch(')
watchdog = H.extract_method(stockfish_code, 'private void scheduleOptionBatchWatchdog(')
readyok_resolver = H.extract_method(stockfish_code, 'private void onEngineReadyOk()')
readyok_dequeue = H.extract_method(stockfish_code, 'private ReadyOkRequest dequeueReadyOkRequest()')
readyok_confirm = H.extract_method(stockfish_code, 'private boolean confirmReadyOkRequest(')
base_apply_settings = H.extract_method(base_helper_code, 'public void applySettings()')

check('sendSetOptionBatch' in apply_settings,
      'O-03: applySettings sends one batch')
check('sendSetOptionAndWait' not in apply_settings,
      'O-03: applySettings no longer issues a round trip per option')
check(base_apply_settings.count('sendSetOptionAndWait') >= 8
      and 'sendSetOptionBatch' not in base_apply_settings,
      'O-03: the git HEAD baseline still shows the per-option round trips')

# The batch must not block on a readyok.
check('await(' not in batch_method and 'CountDownLatch' not in batch_method
      and '.wait(' not in batch_method,
      'O-03: the batch never blocks on a readyok')
check('readyOkLatchHolder' not in batch_method,
      'O-03: the batch does not touch the shared readyok latch slot')
check('await(' not in watchdog and 'CountDownLatch' not in watchdog,
      'O-03: the confirmation watchdog never blocks either')
check('readyOkLatchHolder' not in readyok_resolver,
      'R-02: readyok resolution does not touch the retired shared latch slot')
check('_pendingReadyOkRequests' in readyok_dequeue
      and 'pollFirst()' in readyok_dequeue and '_pendingOptionBatches' not in readyok_dequeue
      and 'dequeueReadyOkRequest()' in readyok_resolver
      and 'confirmReadyOkRequest(request)' in readyok_resolver
      and 'request.confirm()' in readyok_confirm,
      'R-02: one readyok polls exactly one owner from the unified FIFO')

# v1.2.4 round-135: the batch-confirmed config refresh must NOT be built on the main thread —
#   the config reads take _engineOptionSendLock, whose holder can wait for two 3s readyok
#   receipts (round-134 posted notifyEngineInfo() to the main handler and froze the UI).
check('mainHandler' not in readyok_resolver and 'notifyEngineInfo' not in readyok_resolver
      and 'postEngineInfoSnapshotAsync' in readyok_resolver,
      'R-135: the batch-confirmed refresh is handed to a dedicated thread, not to the main handler')

# The failure has to name the option.
check("Failed to set option '" in batch_method and 'markWriteFailed' in batch_method,
      'O-03: a failed option is named, not swallowed')
check('describe()' in watchdog and 'lastName()' in watchdog,
      'O-03: an unconfirmed batch is reported with the per-option ledger')

# The reader thread resolves the confirmation. P03 replaced the unconditional
# READYOK/BESTMOVE regex matchers with cheap startsWith dispatch gates.
readyok_start = stockfish_code.find('if (line.startsWith("readyok"))')
bestmove_start = stockfish_code.find('if (line.startsWith("bestmove"))', readyok_start + 1)
readyok_branch = (stockfish_code[readyok_start:bestmove_start]
                  if readyok_start >= 0 and bestmove_start > readyok_start else '')


def brace_body_after(text, marker_pos):
    """v1.2.4 round-171 (#30): extract the brace-matched body of the if at marker_pos."""
    brace = text.find('{', marker_pos)
    if brace < 0:
        return ''
    depth = 0
    i = brace
    in_string = False
    while i < len(text):
        c = text[i]
        if in_string:
            if c == chr(92):
                i += 2
                continue
            if c == '"':
                in_string = False
        else:
            if c == '"':
                in_string = True
            elif c == '{':
                depth += 1
            elif c == '}':
                depth -= 1
                if depth == 0:
                    return text[brace:i + 1]
        i += 1
    return ''


readyok_body = brace_body_after(readyok_branch, 0) if readyok_branch else ''
# v1.2.4 round-171 (#30): the assertion must be scoped to the readyok BRANCH BODY and
#   require exactly one delegation — "somewhere between readyok and bestmove" also
#   accepted a call in the else path or in a comment.
check(readyok_body.count('onEngineReadyOk()') == 1,
      'R-02: the reader delegates every readyok to the single FIFO resolver (exactly once)')
check('readyOkLatchHolder' not in readyok_body
      and 'countDown()' not in readyok_body,
      'R-02 RED removed: the reader cannot independently release a second owner')

# Every producer of isready must use the same request type and queue. In
# particular, initialization and ucinewgame cannot bypass the option protocol.
check('_pendingReadyOkRequests.add(request)' in stockfish_code
      and '_pendingReadyOkRequests.add(initialReadyRequest)' in stockfish_code,
      'R-02: blocking options, batches and initialization share the FIFO')
new_game = H.extract_method(stockfish_code, 'private void awaitReadyAfterNewGame(String callerTag)')
check('_pendingReadyOkRequests.add(request)' in new_game
      and 'awaitReadyOkRequest(request' in new_game,
      'R-02: ucinewgame also joins the FIFO and waits outside the producer lock')
check('readyOkLatchHolder' not in stockfish_code
      and '_pendingOptionBatches' not in stockfish_code,
      'R-02: both legacy parallel acknowledgement mechanisms are gone')

# Lock order: _autoConfigLock -> _engineOptionSendLock -> _readyOkLock.
def blocks_within(text, lock_expr):
    """Every 'synchronized (<lock_expr>) { ... }' block of the source."""
    out = []
    needle = 'synchronized (' + lock_expr + ')'
    idx = 0
    while True:
        idx = text.find(needle, idx)
        if idx < 0:
            return out
        brace = text.find('{', idx)
        depth = 0
        i = brace
        in_string = False
        while i < len(text):
            c = text[i]
            if in_string:
                if c == chr(92):
                    i += 2
                    continue
                if c == '"':
                    in_string = False
            else:
                if c == '"':
                    in_string = True
                elif c == '{':
                    depth += 1
                elif c == '}':
                    depth -= 1
                    if depth == 0:
                        break
            i += 1
        out.append(text[idx:i + 1])
        idx = i + 1


send_blocks = blocks_within(helper_code, '_engineOptionSendLock')
auto_blocks = blocks_within(helper_code, '_autoConfigLock')
ready_blocks = blocks_within(stockfish_code, '_readyOkLock')
check(len(send_blocks) > 0 and len(auto_blocks) > 0 and len(ready_blocks) > 0,
      'O-03: the three locks are all still in use')
check(all('_autoConfigLock' not in b for b in send_blocks),
      'O-03: the send lock is never taken while the auto-config lock is held '
      '(no _engineOptionSendLock -> _autoConfigLock inversion)')
check(all('_engineOptionSendLock' not in b and '_autoConfigLock' not in b
          for b in ready_blocks),
      'O-03: the readyok lock is never taken while another lock is held '
      '(no _readyOkLock -> _engineOptionSendLock inversion)')
check(any('_engineOptionSendLock' in b for b in auto_blocks),
      'O-03: the auto-config lock still encloses the send lock '
      '(_autoConfigLock -> _engineOptionSendLock)')

# isEngineReady() must stay outside the send lock.
check(all('isEngineReady(' not in b for b in send_blocks),
      'O-03: isEngineReady() is never called while the send lock is held')

# R-02/R-08: difficulty, full-strength and applySettings writes are one
# serialised protocol domain. The old test asserted the exact opposite and would
# have reintroduced interleaved setoption streams.
difficulty = H.extract_method(helper_code, 'public void setGameDifficulty(int level)')
full_strength = H.extract_method(helper_code, 'public void forceFullStrength()')
# v1.2.4 round-130: a third write branch (level 8 = a MANUAL strength profile,
#   round-127) joined the preset (1-6) and the Skill-Level fallback. The invariant
#   is unchanged — EVERY branch serialises under the option-send lock and none
#   takes _autoConfigLock — so the pinned count follows the branch count.
check(difficulty.count('synchronized (_engineOptionSendLock)') == 3
      and '_autoConfigLock' not in difficulty,
      'R-08: every difficulty branch serialises writes without inverting auto-config lock order')
check('synchronized (_engineOptionSendLock)' in full_strength,
      'R-08: full-strength writes share the same option-send lock')

# The batch is wired into the Callbacks implementation.
check('@Override public EngineConfigHelper.OptionBatchResult sendSetOptionBatch('
      in stockfish_code,
      'O-03: StockfishNative wires the batch into the config callbacks')

if failures:
    raise SystemExit('round112-o03-batch-test: source gate FAILED ' + ', '.join(failures))

# -------------------------------------------------------------- runtime gates
report = H.run_variant(prod_helper_src, prod_stockfish_src, True, 'production')
scenarios = report['scenarios']

healthy = scenarios['healthy']
expected_setoptions = [
    'setoption name Threads value 4',
    'setoption name Hash value 64',
    'setoption name Move Overhead value 100',
    'setoption name MultiPV value 1',
    'setoption name Ponder value false',
    'setoption name UCI_ShowWDL value true',
    'setoption name Skill Level value 10',
    'setoption name UCI_LimitStrength value true',
    'setoption name UCI_Elo value 1200',
]
emitted = healthy['commands']
setoptions = [c for c in emitted if c.startswith('setoption ')]
isready = [c for c in emitted if c == 'isready']

check(setoptions == expected_setoptions,
      'O-03 runtime: the batch writes the options in the documented order and '
      'with the documented values')
check(len(isready) == 1,
      'O-03 runtime: the whole batch is confirmed with ONE isready')
check(emitted == expected_setoptions + ['isready'],
      'O-03 runtime: the command stream is the option list plus one trailing '
      'isready')
check('RESULT failedIndex=-1' in report['raw'],
      'O-03 runtime: a healthy batch reports no failed option')

failure = scenarios['write-failure']
failure_logs = failure['logs']
failed_logs = [l for l in failure_logs if 'Failed to set option' in l]
check(len(failed_logs) == 1,
      'O-03 runtime: exactly one option failure is reported')
check(bool(failed_logs) and "'Move Overhead'" in failed_logs[0]
      and 'batch position 3/9' in failed_logs[0],
      'O-03 runtime: the failure names the option (Move Overhead) and its position')
check('RESULT failedIndex=2' in report['raw']
      and 'failedName=Move Overhead' in report['raw']
      and 'failedValue=100' in report['raw'],
      'O-03 runtime: the batch result still identifies the failing option')
failed_commands = [c for c in failure['commands'] if c.startswith('setoption ')]
check(len(failed_commands) == 3,
      'O-03 runtime: the options after the failed one are not sent')

busy = scenarios['busy-engine']
check(busy['elapsed'] < 1000,
      'O-03 runtime: a search that never answers isready does not block the '
      'caller (elapsed %dms)' % busy['elapsed'])
check(len([c for c in busy['commands'] if c.startswith('setoption ')]) == 9,
      'O-03 runtime: the options are still written when the engine is busy')
watchdog_logs = report['watchdog_logs']
unconfirmed = [l for l in watchdog_logs if 'not confirmed' in l]
check(len(unconfirmed) == 1,
      'O-03 runtime: the unconfirmed batch is reported by the watchdog')
check(bool(unconfirmed) and 'Threads=4' in unconfirmed[0]
      and 'UCI_Elo=1200' in unconfirmed[0]
      and "last option written was 'UCI_Elo'" in unconfirmed[0],
      'O-03 runtime: the unconfirmed batch is reported with the per-option '
      'ledger and the failure boundary')

for name in ('healthy', 'write-failure', 'busy-engine'):
    check(not scenarios[name]['readyok_without_send_lock'],
          'O-03 runtime: the readyok lock is never taken without the send lock '
          '(%s)' % name)
    check(not scenarios[name]['ready_under_send_lock'],
          'O-03 runtime: isEngineReady() is never called under the send lock '
          '(%s)' % name)

# R-02 runtime fault injection: these lines come from the extracted production
# Java queue, not from a Python simulation. A late response must consume its own
# abandoned tombstone and must never acknowledge the next request.
raw = report['raw']
fifo_expectations = {
    'FIFO_BATCH_TO_BLOCKING_FIRST batchConfirmed=true pending=1 waiterAlive=true refresh=1':
        'batch to blocking: first readyok confirms only the batch and refreshes once',
    'FIFO_BATCH_TO_BLOCKING_SECOND result=true pending=0 waiterAlive=false':
        'batch to blocking: second readyok releases the blocking waiter',
    'FIFO_DUPLICATE_IDLE pending=0 refresh=1':
        'duplicate readyok with no owner is harmless and refreshes nothing',
    'FIFO_BLOCKING_TO_BATCH_FIRST result=true batchConfirmed=false pending=1 refresh=0':
        'blocking to batch: first readyok releases only the blocking waiter',
    'FIFO_BLOCKING_TO_BATCH_SECOND batchConfirmed=true pending=0 refresh=1':
        'blocking to batch: second readyok confirms the batch and refreshes once',
    'FIFO_TIMEOUT result=false pending=1 waiterAlive=false':
        'timeout returns false and retains an abandoned tombstone',
    'FIFO_LATE_AFTER_TIMEOUT pending=1 waiterAlive=true result=false':
        'late readyok consumes its own timeout tombstone, not the next waiter',
    'FIFO_SECOND_AFTER_TIMEOUT result=true pending=0':
        'the next waiter completes only on its own readyok',
    'FIFO_WATCHDOG batchConfirmed=false pending=1 refresh=0':
        'batch watchdog abandons without dequeuing or false confirmation',
    # v1.2.4 round-138: confirm() now marks the CURRENT batch confirmed on a late readyok (a
    #   replaced batch is left alone), so the panel refresh runs once — the next waiter still
    #   needs its own response.
    'FIFO_AFTER_WATCHDOG_FIRST batchConfirmed=true pending=1 waiterAlive=true refresh=1':
        'post-watchdog late readyok confirms the current batch and refreshes once, without releasing the next waiter',
    'FIFO_AFTER_WATCHDOG_SECOND result=true pending=0':
        'post-watchdog waiter requires its own response',
    # round-153: the guard must also hold when the replacement lands BEFORE the watchdog, i.e.
    #   a readyok that reaches the live (non-abandoned) branch must not confirm a replaced batch.
    'FIFO_REPLACED_LIVE aConfirmed=false bConfirmed=false pending=1 refresh=0':
        'a batch replaced before its watchdog is neither confirmed nor refreshed by its own readyok',
    'FIFO_REPLACED_LIVE_B bConfirmed=true aConfirmed=false pending=0 refresh=1':
        'the replacement batch after a live replacement is confirmed by its own readyok',
    # v1.2.4 round-139b: the round-138b !isReplaced() guard — a replaced batch stays unconfirmed
    #   and must not refresh the panel when its late readyok arrives.
    'FIFO_REPLACED_LATE aConfirmed=false bConfirmed=false pending=1 refresh=0':
        'a replaced batch is neither confirmed nor refreshed by its late readyok',
    # v1.2.4 round-139j: after the replaced batch's late readyok was ignored, the replacement
    #   batch's OWN readyok must still confirm it and refresh the panel once.
    'FIFO_REPLACED_LATE_B bConfirmed=true aConfirmed=false pending=0 refresh=1':
        'the replacement batch is still confirmed by its own readyok',
    'FIFO_INVALIDATED_BLOCKING result=false pending=0 refresh=0':
        'session invalidation after dequeue releases a blocking waiter as cancelled without refresh',
    'FIFO_INVALIDATED_BATCH batchConfirmed=false pending=0 refresh=0':
        'session invalidation after dequeue cancels a batch without confirming or refreshing it',
    'FIFO_TEARDOWN result=false batchConfirmed=false pending=0':
        'teardown releases waiters as cancelled and clears every request',
    'FIFO_TEARDOWN_LATE pending=0':
        'readyok after teardown has no stale owner',
    'FIFO_NEW_GAME_FIRST newGameAlive=false batchConfirmed=false pending=1':
        'new-game handshake owns the first response in the shared FIFO',
    'FIFO_NEW_GAME_SECOND batchConfirmed=true pending=0':
        'option batch after new game requires the second response',
}
for expected, label in fifo_expectations.items():
    check(expected in raw, 'R-02 runtime: ' + label)
# v1.2.4 round-166 (C01 b): session switch between setoption and isready, and
#   persistence outside / send inside the option-send lock.
check('C01_SESSION_SWITCH result=false fired=true pending=0 commands=[setoption name Hash value 32, isready]' in raw,
      'C01 runtime: a session switch between setoption and isready cancels the request while both commands are written')
# v1.2.4 round-167 (K83): "persistedUnderSendLock=false" also holds when the field is never
#   persisted at all, so the harness now reports the call count and the argument too.
check('C01_PERSIST_BOUNDARY persistedUnderSendLock=false batchUnderSendLock=true moveOverheadPersists=1 moveOverheadValue=77 moveOverheadPersistUnderSendLock=false commands=[setoption name Move Overhead value 77, isready]' in raw,
      'C01 runtime: Move Overhead is persisted exactly once with 77 outside the send lock and the single-option batch runs inside it')
check('RESULT failedIndex=-1' in raw and 'confirmed=true pending=0' in raw,
      'R-02 runtime: healthy batch is confirmed and leaves no queue residue')
check('RESULT failedIndex=2' in raw and 'confirmed=false pending=0' in raw,
      'R-02 runtime: failed option write leaves no phantom isready owner')
# v1.2.4 round-173: the round-169 getLastApplyDispatch() record must reflect what THIS
#   applySettings() call really sent, not the caller's switch snapshot.
def _dispatch(scenario):
    return scenarios[scenario].get('dispatch', {})
_d_healthy = _dispatch('healthy')
check(_d_healthy == {'mode': '1', 'dispatched': 'true', 'threads': 'true', 'hash': 'true',
                     'autoThreads': 'false', 'autoHash': 'false', 'autoCount': '-1'},
      'R173 runtime: a healthy manual applySettings records MODE_MANUAL with both Threads and Hash dispatched')
_d_partial = _dispatch('dispatch-manual-partial')
check(_d_partial == {'mode': '1', 'dispatched': 'true', 'threads': 'true', 'hash': 'false',
                     'autoThreads': 'false', 'autoHash': 'false', 'autoCount': '-1'},
      'R173 runtime: a manual applySettings whose Hash write fails records Threads only')
_d_none = _dispatch('dispatch-none')
check(_d_none == {'mode': '0', 'dispatched': 'false', 'threads': 'false', 'hash': 'false',
                  'autoThreads': 'false', 'autoHash': 'false', 'autoCount': '-1'},
      'R173 runtime: a not-ready applySettings records MODE_NONE with nothing dispatched')
_d_auto = _dispatch('dispatch-auto')
check(_d_auto == {'mode': '2', 'dispatched': 'true', 'threads': 'true', 'hash': 'true',
                  'autoThreads': 'true', 'autoHash': 'true', 'autoCount': '2'},
      'R173 runtime: an autoConfig detection applySettings records MODE_AUTO with both detected options')
_d_auto_partial = _dispatch('dispatch-auto-partial')
check(_d_auto_partial == {'mode': '2', 'dispatched': 'true', 'threads': 'true', 'hash': 'false',
                          'autoThreads': 'true', 'autoHash': 'true', 'autoCount': '1'},
      'R173 runtime: an autoConfig detection whose Hash write fails records a partial dispatch (count 1)')

# v1.2.4 round-184 (A): setAutoConfig refusal keeps the switch unchanged and posts only
#   the existing save-failed toast (persistField), with no UCI command sent.
check('AUTOCONFIG_REFUSED switch=false calls=1 toastOnly=true js=1 cmds=0' in raw,
      'round-184 runtime: refused setAutoConfig(true) persists nothing, keeps the switch OFF and posts only the save-failed toast')
if failures:
    raise SystemExit('round112-o03-batch-test: FAILED ' + ', '.join(failures))
print('round112-o03-batch-test: OK')
