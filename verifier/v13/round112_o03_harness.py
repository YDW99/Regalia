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

"""Shared harness for the round-112 O-03 tests (batched setoption protocol).

O-03 replaces the per-option round trip of EngineConfigHelper.applySettings()
(one "setoption" + one "isready" + one "readyok" wait PER option) with ONE
batch: every "setoption" is written back to back and a SINGLE
"isready"/"readyok" confirms the whole batch.

The tests in this directory run the PRODUCTION Java code, not a model of it:

  * EngineConfigHelper.java is compiled VERBATIM (production copy, or the
    git HEAD baseline copy for the A/B differential);
  * the StockfishNative methods that carry the protocol
    (sendSetOptionAndWait, sendSetOptionBatch, onEngineReadyOk,
    scheduleOptionBatchWatchdog, stripNewlines) are EXTRACTED from the real
    file and compiled into a stand-in transport class;
  * the transport records every UCI command it writes, so the observable
    command sequence of the old and the new implementation can be compared
    under the same fixture.

Only android.util.Log, android.content.Context, android.os.SystemClock,
android.os.Handler and android.os.Looper are stubbed - everything else is the
production source.
"""

from pathlib import Path
import os
import re
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[2]
STOCKFISH = ROOT / 'src/main/java/com/Regalia/StockfishNative.java'
CONFIG_HELPER = ROOT / 'src/main/java/com/Regalia/EngineConfigHelper.java'


# --------------------------------------------------------------------- helpers
def strip_comments(text):
    """Remove the // and /* */ comments of a Java snippet (literal aware).

    The block comments matter: a javadoc may contain an apostrophe ("each
    caller's latch"), and the brace matcher below would read that apostrophe
    as the start of a character literal and desynchronise.
    """
    out = []
    in_string = False
    in_char = False
    i = 0
    while i < len(text):
        c = text[i]
        if in_string:
            out.append(c)
            if c == chr(92):
                if i + 1 < len(text):
                    out.append(text[i + 1])
                i += 2
                continue
            if c == '"':
                in_string = False
            i += 1
            continue
        if in_char:
            out.append(c)
            if c == chr(92):
                if i + 1 < len(text):
                    out.append(text[i + 1])
                i += 2
                continue
            if c == "'":
                in_char = False
            i += 1
            continue
        if c == '"':
            in_string = True
            out.append(c)
            i += 1
            continue
        if c == "'":
            in_char = True
            out.append(c)
            i += 1
            continue
        if c == '/' and i + 1 < len(text) and text[i + 1] == '/':
            while i < len(text) and text[i] != chr(10):
                i += 1
            continue
        if c == '/' and i + 1 < len(text) and text[i + 1] == '*':
            i += 2
            while i + 1 < len(text) and not (text[i] == '*' and text[i + 1] == '/'):
                if text[i] == chr(10):
                    out.append(chr(10))
                i += 1
            i += 2
            continue
        out.append(c)
        i += 1
    return ''.join(out)


def extract_method(text, signature):
    """Return the full source of the method whose declaration starts with
    signature. Brace matching is string-literal aware."""
    idx = text.find(signature)
    if idx < 0:
        raise SystemExit('FAIL method not found: ' + signature)
    start = text.rfind(chr(10), 0, idx) + 1
    brace = text.find('{', idx)
    depth = 0
    i = brace
    in_string = False
    in_char = False
    while i < len(text):
        c = text[i]
        if in_string:
            if c == chr(92):
                i += 2
                continue
            if c == '"':
                in_string = False
        elif in_char:
            if c == chr(92):
                i += 2
                continue
            if c == "'":
                in_char = False
        else:
            if c == '"':
                in_string = True
            elif c == "'":
                in_char = True
            elif c == '{':
                depth += 1
            elif c == '}':
                depth -= 1
                if depth == 0:
                    return text[start:i + 1]
        i += 1
    raise SystemExit('FAIL unbalanced braces for ' + signature)


# Fixed, independently reviewed pre-round-112 object. HEAD is the candidate in
# both the upload channel and a local working tree, so it can never be the A/B
# oracle. CI fetches this exact object; local runs may override it explicitly
# with another reviewed commit, but never with an implicit moving ref.
BASELINE_REF = os.environ.get(
    'REGALIA_R112_BASELINE',
    '5d2fdce4a12449397c58654e26110840ce1df01f')


def git_baseline(path):
    """Read a file from the fixed pre-round-112 commit (the A/B oracle).

    Unreadable or empty input returns None. Callers must fail closed; identical
    bytes are a valid comparison result, not a reason to skip the test body.
    """
    proc = subprocess.run(
        ['git', '-C', str(ROOT), 'show', BASELINE_REF + ':' + path],
        capture_output=True, text=True)
    if proc.returncode != 0 or not proc.stdout:
        return None
    return proc.stdout


# ----------------------------------------------------------------- java stubs
LOG_STUB = '''package android.util;
import java.util.ArrayList;
import java.util.List;
public final class Log {
  public static final List<String> MESSAGES = new ArrayList<String>();
  private static int rec(String lvl, String tag, String msg) {
    MESSAGES.add(lvl + " " + tag + ": " + msg);
    return 0;
  }
  public static int v(String tag, String msg) { return rec("V", tag, msg); }
  public static int d(String tag, String msg) { return rec("D", tag, msg); }
  public static int i(String tag, String msg) { return rec("I", tag, msg); }
  public static int w(String tag, String msg) {
    rec("W", tag, msg);
    System.err.println("LOG W " + tag + ": " + msg);
    return 0;
  }
  public static int w(String tag, String msg, Throwable tr) { return rec("W", tag, msg); }
  public static int e(String tag, String msg) { return rec("E", tag, msg); }
  public static int e(String tag, String msg, Throwable tr) { return rec("E", tag, msg); }
}
'''

CONTEXT_STUB = '''package android.content;
public class Context {
  public static final int MODE_PRIVATE = 0;
  public Context getApplicationContext() { return this; }
}
'''

SYSTEMCLOCK_STUB = '''package android.os;
/**
 * The clock advances by one second per reading. This is the baseline/historical
 *口径; HEAD uses latch.await(timeoutMs, TimeUnit.MILLISECONDS) instead of
 * SystemClock polling. The fake engine that never answers is exercised in
 * milliseconds instead of 3 real seconds per option (the baseline needs nine of those).
 */
public final class SystemClock {
  private static long now = 0L;
  public static long elapsedRealtime() { now += 1000L; return now; }
  public static void reset() { now = 0L; }
}
'''

HANDLER_STUB = '''package android.os;
import java.util.ArrayList;
import java.util.List;
public class Handler {
  /** The delayed runnables the test triggers explicitly (no wall clock). */
  public static final List<Runnable> DELAYED = new ArrayList<Runnable>();
  public Handler() {}
  public Handler(Looper looper) {}
  public boolean post(Runnable r) { DELAYED.add(r); return true; }
  public boolean postDelayed(Runnable r, long delay) { DELAYED.add(r); return true; }
  public static void runDelayed() {
    List<Runnable> copy = new ArrayList<Runnable>(DELAYED);
    DELAYED.clear();
    for (Runnable r : copy) r.run();
  }
  public static void clear() { DELAYED.clear(); }
}
'''

LOOPER_STUB = '''package android.os;
public final class Looper {
  private static final Looper MAIN = new Looper();
  public static Looper getMainLooper() { return MAIN; }
}
'''


# -------------------------------------------------------------- java harness
TRANSPORT_TEMPLATE = '''package com.Regalia;

import android.os.Handler;
import android.os.SystemClock;
import android.util.Log;

import java.io.IOException;
import java.io.OutputStreamWriter;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

/**
 * Stand-in for the StockfishNative UCI transport. The protocol methods are
 * EXTRACTED from the production file and pasted in below, so the observable
 * command sequence comes from the real code.
 */
final class EngineTransport {
    static final String TAG = "StockfishNative";
    // v1.2.4 round-168 (B07d): the production methods now share these constants.
    static final String UCI_ISREADY = "isready";
    static final String JS_CB_MULTIPV_PREFIX = "onMultiPVResult(";

__NEWLINE_PATTERN__

    // ---- observable state ------------------------------------------------
    // v1.2.4 round-166 (C01): fault-injection hook for the setoption -> isready
    //   session-switch window. Set by the scenario; consumed once.
    boolean invalidateBeforeIsready = false;
    boolean sessionSwitchFired = false;
    final List<String> commands = new ArrayList<String>();
    boolean engineAnswersReadyOk = true;
    /** Index of the setoption command whose write fails (-1 = never). */
    int failWriteAt = -1;
    int setoptionCount = 0;
    boolean engineDead = false;
    boolean engineAlive = true;
    boolean engineReady = true;
    boolean initConfigInProgress = false;
    OutputStreamWriter engineWriter;
    volatile Process engineProcess = null;
    final Object _readyOkLock = new Object();
    volatile CountDownLatch readyOkLatchHolder = null;
    final Object _writerLock = new Object();
__BATCH_FIELDS__
    static final long OPTION_BATCH_CONFIRM_TIMEOUT_MS = 3000L;
    final Handler mainHandler = new Handler();

    // ---- lock-order probes ----------------------------------------------
    /** Set when _readyOkLock is held while the send lock is NOT held. */
    static boolean readyOkHeldWithoutSendLock = false;
    /** Set when the production helper calls isEngineReady() under the send lock. */
    static boolean engineReadyCalledUnderSendLock = false;
    /** The production helper's private locks (read reflectively). */
    static Object sendLock = null;
    static Object autoConfigLock = null;

    boolean isProcessAlive() { return engineAlive; }

    // v1.2.4 round-134: the extracted onEngineReadyOk() refreshes the config panel for a batch
    //   that turned confirmed.
    // v1.2.4 round-135: that refresh must be BUILT off the main thread and off the reader, so
    //   the extracted body only hands it to the dedicated thread. The stub records the request
    //   synchronously (no real thread) to keep the scenarios deterministic.
    int engineInfoRefreshRequests = 0;
    void postEngineInfoSnapshotAsync() { engineInfoRefreshRequests++; }

    /**
     * Mirror of the production sendUciCommand write path: it records the
     * command, fails where the fixture says so, and simulates the engine's
     * readyok answer. The reader thread (processEngineLine) releases the
     * blocking holder first and then resolves the batch confirmation.
     */
    synchronized boolean sendUciCommand(String command) {
__SESSION_SWITCH_HOOK__
        commands.add(command);
        if (Thread.holdsLock(_readyOkLock)
                && (sendLock == null || !Thread.holdsLock(sendLock))) {
            readyOkHeldWithoutSendLock = true;
        }
        // The engine dies at the Nth setoption: that write fails and every
        // later write fails too (a dead engine cannot be written to).
        if (engineDead) {
            engineReady = false;
            return false;
        }
        if (command.startsWith("setoption ")) {
            if (failWriteAt >= 0 && setoptionCount == failWriteAt) {
                setoptionCount++;
                engineDead = true;
                engineReady = false;
                return false;
            }
            setoptionCount++;
        }
        if (!engineAlive) {
            engineReady = false;
            return false;
        }
        if ("isready".equals(command) && engineAnswersReadyOk) {
__LEGACY_READYOK_RELEASE__
__READYOK_RESOLVE__
        }
        return true;
    }

__STRIP_METHOD__

__WAIT_METHOD__

__BATCH_METHOD__

    // ---- package-private entry points for the fake Callbacks --------------
    boolean callSendSetOptionAndWait(String name, String value) {
        return sendSetOptionAndWait(name, value);
    }

__BATCH_WRAPPER__
}
'''

HARNESS_TEMPLATE = '''package com.Regalia;

import android.content.Context;
import android.util.Log;

import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.List;

/**
 * The fake Callbacks implementation: it forwards every engine operation to the
 * extracted production transport and records what the helper asked for.
 */
public final class O03Harness implements EngineConfigHelper.Callbacks {
    static final EngineTransport transport = new EngineTransport();
__BATCH_RESULT_FIELD__
    // v1.2.4 round-166 (C01): observe where persistence and option sends happen.
    static boolean persistedUnderSendLock = false;
    static boolean batchCalledUnderSendLock = false;
    // v1.2.4 round-167 (K83): a setter that never persists at all also leaves
    //   persistedUnderSendLock=false, so record the call itself.
    static int moveOverheadPersists = 0;
    static int moveOverheadValue = -1;
    static boolean moveOverheadPersistUnderSendLock = false;
    private static boolean recordPersist() {
        if (EngineTransport.sendLock != null && Thread.holdsLock(EngineTransport.sendLock)) {
            persistedUnderSendLock = true;
        }
        return true;
    }
    private static EngineConfigHelper helper;
    private static Context context = new Context();

    // ---- fake engine configuration ---------------------------------------
    // v1.2.4 round-173: mutable so the dispatch-record scenarios can exercise AUTO too.
    private static boolean autoConfigEnabled = false;
    // v1.2.4 round-184 (A): refusal injection + JS callback capture for setAutoConfig().
    private static boolean autoConfigPersistFail = false;
    private static int autoConfigPersistCalls = 0;
    private static final java.util.List<String> jsCallbacks = new java.util.ArrayList<String>();
    private static final int THREADS = 4;
    private static final int HASH = 64;
    private static final int MOVE_OVERHEAD = 100;
    private static final int MULTI_PV = 1;
    private static final boolean PONDER = false;
    private static final boolean SHOW_WDL = true;
    private static final int SKILL_LEVEL = 10;
    private static final boolean LIMIT_ELO = true;
    private static final int ELO = 1200;

    private static EngineConfigHelper newHelper() {
        return new EngineConfigHelper(context, new O03Harness());
    }

    private static void bindLocks() {
        try {
            Field send = EngineConfigHelper.class.getDeclaredField("_engineOptionSendLock");
            send.setAccessible(true);
            EngineTransport.sendLock = send.get(helper);
            Field auto = EngineConfigHelper.class.getDeclaredField("_autoConfigLock");
            auto.setAccessible(true);
            EngineTransport.autoConfigLock = auto.get(helper);
        } catch (Exception e) {
            throw new RuntimeException("cannot bind the helper locks", e);
        }
    }

    // ---- Callbacks --------------------------------------------------------
    @Override public boolean isEngineReady() {
        // The hard constraint: isEngineReady() must stay OUTSIDE the send lock.
        if (EngineTransport.sendLock != null && Thread.holdsLock(EngineTransport.sendLock)) {
            EngineTransport.engineReadyCalledUnderSendLock = true;
        }
        return transport.engineReady || transport.initConfigInProgress;
    }
    @Override public boolean isAutoConfigEnabled() { return autoConfigEnabled; }
    @Override public int getEngineThreads() { return THREADS; }
    @Override public int getEngineHash() { return HASH; }
    @Override public int getEngineMoveOverhead() { return MOVE_OVERHEAD; }
    @Override public int getEngineMultiPV() { return MULTI_PV; }
    @Override public boolean getEnginePonder() { return PONDER; }
    @Override public boolean getEngineShowWDL() { return SHOW_WDL; }
    @Override public int getEngineSkillLevel() { return SKILL_LEVEL; }
    @Override public boolean getEngineLimitElo() { return LIMIT_ELO; }
    @Override public int getEngineElo() { return ELO; }
    @Override public boolean setThreadsField(int v) { return recordPersist(); }
    @Override public boolean setHashField(int v) { return recordPersist(); }
    @Override public boolean setMoveOverheadField(int v) {
        moveOverheadPersists++;
        moveOverheadValue = v;
        moveOverheadPersistUnderSendLock = EngineTransport.sendLock != null
                && Thread.holdsLock(EngineTransport.sendLock);
        return recordPersist();
    }
    @Override public boolean setMultiPVField(int v) { return recordPersist(); }
    @Override public boolean setPonderField(boolean v) { return recordPersist(); }
    @Override public boolean setShowWDLField(boolean v) { return recordPersist(); }
    @Override public boolean setSkillLevelField(int v) { return recordPersist(); }
    @Override public boolean setLimitEloField(boolean v) { return recordPersist(); }
    @Override public boolean setEloField(int v) { return recordPersist(); }
    @Override public boolean setAutoConfigField(boolean v) {
        autoConfigPersistCalls++;
        if (autoConfigPersistFail) return false;
        autoConfigEnabled = v;
        return recordPersist();
    }
    @Override public boolean engineSupportsOption(String name) { return true; }
__SEND_SET_OPTION_AND_WAIT__
__BATCH_CALLBACK__
    @Override public void sendUciCommand(String command) { transport.sendUciCommand(command); }
    @Override public void notifyEngineInfo() {}
    @Override public void postJsCallback(String jsExpression) { jsCallbacks.add(jsExpression); }
    @Override public void postJsCallback(String eventName, Object... args) {
        StringBuilder sb = new StringBuilder(String.valueOf(eventName));
        for (Object a : args) sb.append(':').append(a);
        jsCallbacks.add(sb.toString());
    }

    // ---- scenarios --------------------------------------------------------
    private static void reset(int failAt, boolean answersReadyOk) {
        transport.commands.clear();
        transport.engineAnswersReadyOk = answersReadyOk;
        transport.failWriteAt = failAt;
        transport.setoptionCount = 0;
        transport.engineDead = false;
        transport.engineAlive = true;
        transport.engineReady = true;
        autoConfigEnabled = false;
        autoConfigPersistFail = false;
        autoConfigPersistCalls = 0;
        jsCallbacks.clear();
        transport.engineWriter = new java.io.OutputStreamWriter(
                new java.io.ByteArrayOutputStream(), java.nio.charset.StandardCharsets.UTF_8);
        transport.initConfigInProgress = false;
        transport.readyOkLatchHolder = null;
__BATCH_RESET__
        Log.MESSAGES.clear();
        android.os.Handler.clear();
        EngineTransport.readyOkHeldWithoutSendLock = false;
        EngineTransport.engineReadyCalledUnderSendLock = false;
    }

    private static void report(String scenario, long elapsedMs) {
        System.out.println("SCENARIO " + scenario);        for (String c : transport.commands) {
            System.out.println("COMMAND " + c);
        }
        for (String m : Log.MESSAGES) {
            System.out.println("LOG " + m);
        }
        System.out.println("ELAPSED " + elapsedMs);
        System.out.println("READYOK_LOCK_WITHOUT_SEND_LOCK " + EngineTransport.readyOkHeldWithoutSendLock);
        System.out.println("ENGINE_READY_UNDER_SEND_LOCK " + EngineTransport.engineReadyCalledUnderSendLock);
__BATCH_RESULT_PRINT__
    }

__EXTRA_HELPERS__

    public static void main(String[] args) throws Exception {
        helper = newHelper();
        bindLocks();

        // 1) healthy engine: the engine answers every isready with a readyok.
        reset(-1, true);
        long t0 = System.currentTimeMillis();
        helper.applySettings();
        long elapsed = System.currentTimeMillis() - t0;
        report("healthy", elapsed);

        // 2) the third setoption write fails (the engine died mid-batch).
        reset(2, true);
        t0 = System.currentTimeMillis();
        helper.applySettings();
        elapsed = System.currentTimeMillis() - t0;
        report("write-failure", elapsed);

        // 3) the engine is busy: it never answers isready with a readyok.
        reset(-1, false);
        t0 = System.currentTimeMillis();
        helper.applySettings();
        elapsed = System.currentTimeMillis() - t0;
        report("busy-engine", elapsed);

        // 4) the watchdog of the unconfirmed batch fires (the diagnostic path).
        android.os.Handler.runDelayed();
        System.out.println("WATCHDOG_LOGS " + Log.MESSAGES.size());
        for (String m : Log.MESSAGES) {
            System.out.println("WATCHDOG_LOG " + m);
        }

        // v1.2.4 round-184 (A): a refused autoConfig switch persist must keep the
        // in-memory switch unchanged, post only the save-failed toast, and send no UCI.
        reset(-1, true);
        autoConfigPersistFail = true;
        helper.setAutoConfig(true);
        boolean toastOnly = jsCallbacks.size() == 1 && jsCallbacks.get(0).contains("engine_config_save_failed");
        System.out.println("AUTOCONFIG_REFUSED switch=" + autoConfigEnabled
                + " calls=" + autoConfigPersistCalls + " toastOnly=" + toastOnly
                + " js=" + jsCallbacks.size() + " cmds=" + transport.commands.size());
__EXTRA_SCENARIOS__
        System.out.println("DONE");
    }
}
'''


def build_transport(stockfish_src, has_batch):
    """Extract the real protocol methods and assemble the host transport.

    The Round-112 baseline uses readyOkLatchHolder. The Round-114 candidate
    instead uses ReadyOkRequest + _pendingReadyOkRequests for EVERY isready.
    Both paths execute their own production bytecode; neither is re-modelled in
    Python. Extra FIFO fault-injection scenarios are candidate-only because the
    fixed baseline has no shared request queue to exercise.
    """
    code = strip_comments(stockfish_src)
    newline = re.search(r'private static final Pattern NEWLINE_PATTERN = [^;]+;', code)
    if not newline:
        raise SystemExit('FAIL NEWLINE_PATTERN not found in StockfishNative.java')
    strip = extract_method(code, 'private static String stripNewlines(String s)')
    wait = extract_method(code, 'private boolean sendSetOptionAndWait(String name, String value)')
    batch = ''
    resolve = ''
    legacy_release = ''
    callback = ''
    batch_fields = ''
    batch_wrapper = ''
    extra_helpers = ''
    extra_scenarios = ''
    if has_batch:
        # round-169 (#90): keep the production dequeue verbatim under a renamed
        #   method and expose the original name as a host wrapper so a fault can
        #   be injected between dequeue and confirmation while onEngineReadyOk()
        #   remains the production entry point under test.
        dequeue_src = extract_method(code, 'private ReadyOkRequest dequeueReadyOkRequest()')
        dequeue_prod = dequeue_src.replace(
            'private ReadyOkRequest dequeueReadyOkRequest(',
            'private ReadyOkRequest productionDequeueReadyOkRequest(', 1)
        dequeue_wrapper = '''    boolean invalidateAfterDequeue = false;
    private ReadyOkRequest dequeueReadyOkRequest() {
        ReadyOkRequest request = productionDequeueReadyOkRequest();
        if (invalidateAfterDequeue) {
            invalidateAfterDequeue = false;
            if (request != null) invalidateEngineSession();
        }
        return request;
    }'''
        batch = '\n'.join([
            extract_method(code, 'private static final class ReadyOkRequest'),
            extract_method(code, 'private boolean awaitReadyOkRequest('),
            extract_method(code, 'private void failPendingReadyOkRequests()'),
            extract_method(code, 'private EngineConfigHelper.OptionBatchResult sendSetOptionBatch('),
            extract_method(code, 'private void onEngineReadyOk()'),
            dequeue_prod,
            dequeue_wrapper,
            extract_method(code, 'private boolean confirmReadyOkRequest('),
            extract_method(code, 'private void invalidateEngineSession()'),
            extract_method(code, 'private void scheduleOptionBatchWatchdog('),
            extract_method(code, 'private void awaitReadyAfterNewGame(String callerTag)'),
        ])
        resolve = ('            _readyOkOwnerReader = Thread.currentThread();\n'
                   '            onEngineReadyOk();')
        batch_fields = ('    final java.util.ArrayDeque<ReadyOkRequest> _pendingReadyOkRequests =\n'
                       '            new java.util.ArrayDeque<ReadyOkRequest>();\n'
                       '    // v1.2.4 round-124 (B22): the session / request identity the extracted\n'
                       '    //   production methods rely on (no cross-instance static owner any more).\n'
                       '    final java.util.concurrent.atomic.AtomicLong _engineSessionSeq =\n'
                       '            new java.util.concurrent.atomic.AtomicLong(0);\n'
                       '    volatile long _engineSessionId = 0;\n'
                       '    final java.util.concurrent.atomic.AtomicLong _readyOkRequestSeq =\n'
                       '            new java.util.concurrent.atomic.AtomicLong(0);\n'
                       '    volatile Thread _readyOkOwnerReader = null;\n'
                       '    final Object _readyPublishLock = new Object();\n'
                       '    private ReadyOkRequest newReadyOkRequest(CountDownLatch latch,\n'
                       '                                             EngineConfigHelper.OptionBatchResult batch) {\n'
                       '        return new ReadyOkRequest(latch, batch, _engineSessionId,\n'
                       '                _readyOkRequestSeq.incrementAndGet());\n'
                       '    }')
        batch_wrapper = '''    EngineConfigHelper.OptionBatchResult callSendSetOptionBatch(
            java.util.List<EngineConfigHelper.OptionRequest> options) {
        return sendSetOptionBatch(options);
    }
    void respondReadyOk() { _readyOkOwnerReader = Thread.currentThread(); onEngineReadyOk(); }
    void respondReadyOkFromRetiredReader() { onEngineReadyOk(); }
    /** round-169 (#90): enter through production onEngineReadyOk(); the dequeue
     *  wrapper injects the session invalidation between dequeue and confirmation. */
    void respondReadyOkAfterDequeueInvalidated() {
        _readyOkOwnerReader = Thread.currentThread();
        invalidateAfterDequeue = true;
        onEngineReadyOk();
    }
    int pendingReadyCount() {
        synchronized (_readyOkLock) { return _pendingReadyOkRequests.size(); }
    }
    void failReadyRequests() { failPendingReadyOkRequests(); }
    void callNewGame() { awaitReadyAfterNewGame("host-new-game"); }'''
        callback = ('    @Override public EngineConfigHelper.OptionBatchResult sendSetOptionBatch('
                    'java.util.List<EngineConfigHelper.OptionRequest> options) {\n'
                    '        if (EngineTransport.sendLock != null && Thread.holdsLock(EngineTransport.sendLock)) {\n'
                    '            batchCalledUnderSendLock = true;\n'
                    '        }\n'
                    '        lastResult = transport.callSendSetOptionBatch(options);\n'
                    '        return lastResult;\n'
                    '    }')
        extra_helpers = '''    private static void waitForQueue(int expected) throws Exception {
        for (int i = 0; i < 200; i++) {
            if (transport.pendingReadyCount() == expected) return;
            Thread.sleep(10L);
        }
        throw new AssertionError("queue did not reach " + expected
                + "; actual=" + transport.pendingReadyCount());
    }
    private static Thread startBlockingWaiter(final boolean[] result) {
        Thread t = new Thread(new Runnable() {
            @Override public void run() {
                result[0] = transport.callSendSetOptionAndWait("Skill Level", "5");
            }
        }, "host-readyok-waiter");
        t.setDaemon(true);
        t.start();
        return t;
    }'''
        extra_scenarios = '''        // R-02 A: batch -> blocking. The first response confirms ONLY the batch.
        reset(-1, false);
        helper.applySettings();
        boolean[] batchFirstResult = new boolean[]{false};
        Thread batchFirstWaiter = startBlockingWaiter(batchFirstResult);
        waitForQueue(2);
        transport.respondReadyOk();
        System.out.println("FIFO_BATCH_TO_BLOCKING_FIRST batchConfirmed=" + lastResult.isConfirmed()
                + " pending=" + transport.pendingReadyCount() + " waiterAlive=" + batchFirstWaiter.isAlive()
                + " refresh=" + transport.engineInfoRefreshRequests);
        transport.respondReadyOk();
        batchFirstWaiter.join(1000L);
        System.out.println("FIFO_BATCH_TO_BLOCKING_SECOND result=" + batchFirstResult[0]
                + " pending=" + transport.pendingReadyCount() + " waiterAlive=" + batchFirstWaiter.isAlive());
        transport.respondReadyOk(); // duplicate with no owner: must be harmless
        System.out.println("FIFO_DUPLICATE_IDLE pending=" + transport.pendingReadyCount()
                + " refresh=" + transport.engineInfoRefreshRequests);

        // R-02 B: blocking -> batch. The first response releases ONLY the waiter.
        reset(-1, false);
        boolean[] blockingFirstResult = new boolean[]{false};
        Thread blockingFirstWaiter = startBlockingWaiter(blockingFirstResult);
        waitForQueue(1);
        helper.applySettings();
        waitForQueue(2);
        transport.respondReadyOk();
        blockingFirstWaiter.join(1000L);
        System.out.println("FIFO_BLOCKING_TO_BATCH_FIRST result=" + blockingFirstResult[0]
                + " batchConfirmed=" + lastResult.isConfirmed() + " pending=" + transport.pendingReadyCount()
                + " refresh=" + transport.engineInfoRefreshRequests);
        transport.respondReadyOk();
        System.out.println("FIFO_BLOCKING_TO_BATCH_SECOND batchConfirmed=" + lastResult.isConfirmed()
                + " pending=" + transport.pendingReadyCount()
                + " refresh=" + transport.engineInfoRefreshRequests);

        // R-02 C: timeout leaves a tombstone; its late response cannot confirm B.
        reset(-1, false);
        boolean[] timeoutResult = new boolean[]{true};
        Thread timeoutWaiter = startBlockingWaiter(timeoutResult);
        waitForQueue(1);
        timeoutWaiter.join(4500L);
        System.out.println("FIFO_TIMEOUT result=" + timeoutResult[0]
                + " pending=" + transport.pendingReadyCount() + " waiterAlive=" + timeoutWaiter.isAlive());
        boolean[] afterTimeoutResult = new boolean[]{false};
        Thread afterTimeoutWaiter = startBlockingWaiter(afterTimeoutResult);
        waitForQueue(2);
        transport.respondReadyOk();
        System.out.println("FIFO_LATE_AFTER_TIMEOUT pending=" + transport.pendingReadyCount()
                + " waiterAlive=" + afterTimeoutWaiter.isAlive() + " result=" + afterTimeoutResult[0]);
        transport.respondReadyOk();
        afterTimeoutWaiter.join(1000L);
        System.out.println("FIFO_SECOND_AFTER_TIMEOUT result=" + afterTimeoutResult[0]
                + " pending=" + transport.pendingReadyCount());

        // R-02 D: batch watchdog also leaves a tombstone until its own readyok.
        reset(-1, false);
        helper.applySettings();
        android.os.Handler.runDelayed();
        System.out.println("FIFO_WATCHDOG batchConfirmed=" + lastResult.isConfirmed()
                + " pending=" + transport.pendingReadyCount()
                + " refresh=" + transport.engineInfoRefreshRequests);
        boolean[] afterWatchdogResult = new boolean[]{false};
        Thread afterWatchdogWaiter = startBlockingWaiter(afterWatchdogResult);
        waitForQueue(2);
        transport.respondReadyOk();
        System.out.println("FIFO_AFTER_WATCHDOG_FIRST batchConfirmed=" + lastResult.isConfirmed()
                + " pending=" + transport.pendingReadyCount()
                + " waiterAlive=" + afterWatchdogWaiter.isAlive()
                + " refresh=" + transport.engineInfoRefreshRequests);
        transport.respondReadyOk();
        afterWatchdogWaiter.join(1000L);
        System.out.println("FIFO_AFTER_WATCHDOG_SECOND result=" + afterWatchdogResult[0]
                + " pending=" + transport.pendingReadyCount());

        // round-153: the same guard for a batch replaced BEFORE its watchdog fired. The
        //   scenario below only reaches confirm() through the abandoned branch; here the
        //   replacement batch's own readyok must never confirm the batch it displaced.
        reset(-1, false);
        helper.applySettings();
        EngineConfigHelper.OptionBatchResult liveReplacedBatch = lastResult;
        helper.applySettings();
        EngineConfigHelper.OptionBatchResult liveReplacementBatch = lastResult;
        transport.respondReadyOk();
        System.out.println("FIFO_REPLACED_LIVE aConfirmed=" + liveReplacedBatch.isConfirmed()
                + " bConfirmed=" + liveReplacementBatch.isConfirmed()
                + " pending=" + transport.pendingReadyCount()
                + " refresh=" + transport.engineInfoRefreshRequests);
        transport.respondReadyOk();
        System.out.println("FIFO_REPLACED_LIVE_B bConfirmed=" + liveReplacementBatch.isConfirmed()
                + " aConfirmed=" + liveReplacedBatch.isConfirmed()
                + " pending=" + transport.pendingReadyCount()
                + " refresh=" + transport.engineInfoRefreshRequests);

        // v1.2.4 round-139b: a batch that has been REPLACED must not be confirmed by its late
        //   readyok, and must not refresh the panel (the round-138b !isReplaced() guard).
        reset(-1, false);
        helper.applySettings();
        android.os.Handler.runDelayed();
        EngineConfigHelper.OptionBatchResult replacedBatch = lastResult;
        helper.applySettings();
        EngineConfigHelper.OptionBatchResult currentBatch = lastResult;
        transport.respondReadyOk();
        System.out.println("FIFO_REPLACED_LATE aConfirmed=" + replacedBatch.isConfirmed()
                + " bConfirmed=" + currentBatch.isConfirmed()
                + " pending=" + transport.pendingReadyCount()
                + " refresh=" + transport.engineInfoRefreshRequests);
        // v1.2.4 round-139j: B's OWN confirmation path must still work after A's late readyok —
        //   the scenario above stops before it, so an implementation that keeps B but never
        //   confirms it (or confirms it on the wrong response) would pass.
        transport.respondReadyOk();
        System.out.println("FIFO_REPLACED_LATE_B bConfirmed=" + currentBatch.isConfirmed()
                + " aConfirmed=" + replacedBatch.isConfirmed()
                + " pending=" + transport.pendingReadyCount()
                + " refresh=" + transport.engineInfoRefreshRequests);

        // round-164: invalidation after dequeue but before confirmation must release a
        // blocking waiter as cancelled and must not confirm the batch or refresh the panel.
        reset(-1, false);
        boolean[] invalidatedBlockingResult = new boolean[]{true};
        Thread invalidatedBlockingWaiter = startBlockingWaiter(invalidatedBlockingResult);
        waitForQueue(1);
        transport.respondReadyOkAfterDequeueInvalidated();
        invalidatedBlockingWaiter.join(1000L);
        System.out.println("FIFO_INVALIDATED_BLOCKING result=" + invalidatedBlockingResult[0]
                + " pending=" + transport.pendingReadyCount()
                + " refresh=" + transport.engineInfoRefreshRequests);

        reset(-1, false);
        helper.applySettings();
        transport.respondReadyOkAfterDequeueInvalidated();
        System.out.println("FIFO_INVALIDATED_BATCH batchConfirmed=" + lastResult.isConfirmed()
                + " pending=" + transport.pendingReadyCount()
                + " refresh=" + transport.engineInfoRefreshRequests);

        // R-02 E: teardown releases waiters as cancelled, never as confirmed.
        reset(-1, false);
        boolean[] teardownResult = new boolean[]{true};
        Thread teardownWaiter = startBlockingWaiter(teardownResult);
        waitForQueue(1);
        helper.applySettings();
        waitForQueue(2);
        transport.failReadyRequests();
        teardownWaiter.join(1000L);
        System.out.println("FIFO_TEARDOWN result=" + teardownResult[0]
                + " batchConfirmed=" + lastResult.isConfirmed() + " pending=" + transport.pendingReadyCount());
        transport.respondReadyOk();
        System.out.println("FIFO_TEARDOWN_LATE pending=" + transport.pendingReadyCount());

        // R-02 F: ucinewgame uses the SAME FIFO as an option batch.
        reset(-1, false);
        Thread newGameWaiter = new Thread(new Runnable() {
            @Override public void run() { transport.callNewGame(); }
        }, "host-new-game-waiter");
        newGameWaiter.setDaemon(true);
        newGameWaiter.start();
        waitForQueue(1);
        helper.applySettings();
        waitForQueue(2);
        transport.respondReadyOk();
        newGameWaiter.join(1000L);
        System.out.println("FIFO_NEW_GAME_FIRST newGameAlive=" + newGameWaiter.isAlive()
                + " batchConfirmed=" + lastResult.isConfirmed() + " pending=" + transport.pendingReadyCount());
        transport.respondReadyOk();
        System.out.println("FIFO_NEW_GAME_SECOND batchConfirmed=" + lastResult.isConfirmed()
                + " pending=" + transport.pendingReadyCount());

        // v1.2.4 round-166 (C01 b): session switch injected between setoption and isready.
        //   Both commands are still written (the pair is NOT atomic), but the request is
        //   stamped with the old session and is cancelled instead of confirmed.
        reset(-1, true);
        transport.invalidateBeforeIsready = true;
        boolean sessionSwitchResult = transport.callSendSetOptionAndWait("Hash", "32");
        System.out.println("C01_SESSION_SWITCH result=" + sessionSwitchResult
                + " fired=" + transport.sessionSwitchFired
                + " pending=" + transport.pendingReadyCount()
                + " commands=" + transport.commands);

        // v1.2.4 round-166 (C01 b): persistence boundary vs option-send lock.
        //   setEngineMoveOverhead persists OUTSIDE _engineOptionSendLock and sends the
        //   single-option batch INSIDE it.
        reset(-1, true);
        helper.setEngineMoveOverhead(77);
        System.out.println("C01_PERSIST_BOUNDARY persistedUnderSendLock=" + persistedUnderSendLock
                + " batchUnderSendLock=" + batchCalledUnderSendLock
                + " moveOverheadPersists=" + moveOverheadPersists
                + " moveOverheadValue=" + moveOverheadValue
                + " moveOverheadPersistUnderSendLock=" + moveOverheadPersistUnderSendLock
                + " commands=" + transport.commands);

        // v1.2.4 round-173: the round-169 dispatch record must match what THIS call really sent.
        reset(-1, true);
        transport.engineReady = false;
        helper.applySettings();
        report("dispatch-none", 0L);

        reset(1, true); // Threads written, Hash write fails
        helper.applySettings();
        report("dispatch-manual-partial", 0L);

        reset(-1, true);
        autoConfigEnabled = true;
        helper.applySettings();
        report("dispatch-auto", 0L);

        reset(1, true); // detection writes Threads, Hash write fails
        autoConfigEnabled = true;
        helper.applySettings();
        report("dispatch-auto-partial", 0L);'''
    else:
        legacy_release = '''            CountDownLatch latch = readyOkLatchHolder;
            if (latch != null) latch.countDown();'''
    out = TRANSPORT_TEMPLATE
    session_hook = ''
    if has_batch:
        session_hook = ('        if ("isready".equals(command) && invalidateBeforeIsready) {\n'
                        '            invalidateBeforeIsready = false;\n'
                        '            sessionSwitchFired = true;\n'
                        '            invalidateEngineSession();\n'
                        '        }')
    out = out.replace('__SESSION_SWITCH_HOOK__', session_hook)
    out = out.replace('__NEWLINE_PATTERN__', newline.group(0))
    out = out.replace('__STRIP_METHOD__', strip)
    out = out.replace('__WAIT_METHOD__', wait)
    out = out.replace('__BATCH_METHOD__', batch)
    out = out.replace('__BATCH_FIELDS__', batch_fields)
    out = out.replace('__BATCH_WRAPPER__', batch_wrapper)
    out = out.replace('__READYOK_RESOLVE__', resolve)
    out = out.replace('__LEGACY_READYOK_RELEASE__', legacy_release)
    harness = HARNESS_TEMPLATE.replace('__BATCH_CALLBACK__', callback)
    harness = harness.replace('__EXTRA_HELPERS__', extra_helpers)
    harness = harness.replace('__EXTRA_SCENARIOS__', extra_scenarios)
    if has_batch:
        harness = harness.replace('__BATCH_RESULT_FIELD__',
                                 '    static EngineConfigHelper.OptionBatchResult lastResult = null;')
        harness = harness.replace('__BATCH_RESET__',
                                 '        transport._pendingReadyOkRequests.clear();\n'
                                 '        transport._engineSessionId = 1;\n'
                                 '        transport._readyOkOwnerReader = null;\n'
                                 '        transport.engineInfoRefreshRequests = 0;\n'
                                 '        transport.invalidateBeforeIsready = false;\n'
                                 '        transport.invalidateAfterDequeue = false;\n'
                                 '        transport.sessionSwitchFired = false;\n'
                                 '        persistedUnderSendLock = false;\n'
                                 '        batchCalledUnderSendLock = false;\n'
                                 '        moveOverheadPersists = 0;\n'
                                 '        moveOverheadValue = -1;\n'
                                 '        moveOverheadPersistUnderSendLock = false;\n'
                                 '        lastResult = null;')
        harness = harness.replace('__BATCH_RESULT_PRINT__',
                                 '        if (lastResult == null) {\n'
                                 '            System.out.println("RESULT none");\n'
                                 '        } else {\n'
                                 '            System.out.println("RESULT failedIndex=" + lastResult.failedIndex()\n'
                                 '                    + " failedName=" + lastResult.failedName()\n'
                                 '                    + " failedValue=" + lastResult.failedValue()\n'
                                 '                    + " sent=" + lastResult.sentCount()\n'
                                 '                    + " count=" + lastResult.count\n'
                                 '                    + " confirmed=" + lastResult.isConfirmed()\n'
                                 '                    + " pending=" + transport.pendingReadyCount());\n'
                                 '        }\n'
                                 '        EngineConfigHelper.ApplyDispatch d = helper.getLastApplyDispatch();\n'
                                 '        System.out.println("DISPATCH mode=" + d.mode + " dispatched=" + d.dispatched\n'
                                 '                + " threads=" + d.threadsDispatched + " hash=" + d.hashDispatched\n'
                                 '                + " autoThreads=" + d.autoConfigOwnedThreads\n'
                                 '                + " autoHash=" + d.autoConfigOwnedHash\n'
                                 '                + " autoCount=" + d.autoDispatchedCount());')
    else:
        harness = harness.replace('__BATCH_RESULT_FIELD__', '')
        harness = harness.replace('__BATCH_RESET__', '')
        harness = harness.replace('__BATCH_RESULT_PRINT__',
                                 '        System.out.println("RESULT none");')
    return out, harness


def fill_callbacks_signature(harness_src, config_helper_src):
    """v1.2.4 round-124 (B4): the Callbacks override must match the interface of the
    variant under test — the fixed pre-round-112 baseline still declares
    sendSetOptionAndWait as void, the production helper returns boolean. The A/B
    diff test compiles this SAME template against both."""
    if re.search(r'boolean\s+sendSetOptionAndWait\s*\(', config_helper_src):
        impl = ('    @Override public boolean sendSetOptionAndWait(String name, String value) {\n'
                '        return transport.callSendSetOptionAndWait(name, value);\n'
                '    }')
    else:
        impl = ('    @Override public void sendSetOptionAndWait(String name, String value) {\n'
                '        transport.callSendSetOptionAndWait(name, value);\n'
                '    }')
    return harness_src.replace('__SEND_SET_OPTION_AND_WAIT__', impl)


def run_variant(config_helper_src, stockfish_src, has_batch, label):
    """Compile one variant (production or baseline) and run the scenarios.

    Returns the parsed report: {scenario: {...}}.
    """
    transport_src, harness_src = build_transport(stockfish_src, has_batch)
    harness_src = fill_callbacks_signature(harness_src, config_helper_src)
    with tempfile.TemporaryDirectory(prefix='regalia-r112-o03-') as tmp:
        base = Path(tmp)
        src = base / 'src'
        classes = base / 'classes'
        for d in ('com/Regalia', 'android/util', 'android/content', 'android/os'):
            (src / d).mkdir(parents=True, exist_ok=True)
        classes.mkdir()
        (src / 'android/util/Log.java').write_text(LOG_STUB, encoding='utf-8')
        (src / 'android/content/Context.java').write_text(CONTEXT_STUB, encoding='utf-8')
        (src / 'android/os/SystemClock.java').write_text(SYSTEMCLOCK_STUB, encoding='utf-8')
        (src / 'android/os/Handler.java').write_text(HANDLER_STUB, encoding='utf-8')
        (src / 'android/os/Looper.java').write_text(LOOPER_STUB, encoding='utf-8')
        (src / 'com/Regalia/EngineConfigHelper.java').write_text(config_helper_src, encoding='utf-8')
        (src / 'com/Regalia/EngineTransport.java').write_text(transport_src, encoding='utf-8')
        (src / 'com/Regalia/O03Harness.java').write_text(harness_src, encoding='utf-8')
        javac = os.path.join(os.environ.get('JAVA_HOME', ''), 'bin', 'javac')
        java = os.path.join(os.environ.get('JAVA_HOME', ''), 'bin', 'java')
        if not os.path.isfile(javac):
            javac, java = 'javac', 'java'
        subprocess.run([javac, '-encoding', 'UTF-8', '-nowarn', '-d', str(classes),
                        str(src / 'android/util/Log.java'),
                        str(src / 'android/content/Context.java'),
                        str(src / 'android/os/SystemClock.java'),
                        str(src / 'android/os/Handler.java'),
                        str(src / 'android/os/Looper.java'),
                        str(src / 'com/Regalia/EngineConfigHelper.java'),
                        str(src / 'com/Regalia/EngineTransport.java'),
                        str(src / 'com/Regalia/O03Harness.java')], check=True)
        proc = subprocess.run([java, '-Xmx512m', '-cp', str(classes), 'com.Regalia.O03Harness'],
                              capture_output=True, text=True)
        if proc.returncode != 0:
            print(proc.stdout)
            print(proc.stderr, file=sys.stderr)
            raise SystemExit('FAIL the ' + label + ' harness did not run')
        report = parse_report(proc.stdout)
        report['watchdog_logs'] = [l[len('WATCHDOG_LOG '):] for l in proc.stdout.splitlines()
                                 if l.startswith('WATCHDOG_LOG ')]
        report['raw'] = proc.stdout
        return report


def parse_report(text):
    """Parse the harness output into {scenario: {commands, logs, elapsed, ...}}."""
    report = {'scenarios': {}}
    scenario = None
    for line in text.splitlines():
        if line.startswith('SCENARIO '):
            scenario = line[len('SCENARIO '):].strip()
            report['scenarios'][scenario] = {'commands': [], 'logs': [], 'elapsed': 0,
                                            'readyok_without_send_lock': False,
                                            'ready_under_send_lock': False}
        elif line.startswith('COMMAND '):
            report['scenarios'][scenario]['commands'].append(line[len('COMMAND '):])
        elif line.startswith('LOG '):
            report['scenarios'][scenario]['logs'].append(line[len('LOG '):])
        elif line.startswith('ELAPSED '):
            report['scenarios'][scenario]['elapsed'] = int(line[len('ELAPSED '):])
        elif line.startswith('READYOK_LOCK_WITHOUT_SEND_LOCK '):
            report['scenarios'][scenario]['readyok_without_send_lock'] = (
                line[len('READYOK_LOCK_WITHOUT_SEND_LOCK '):].strip() == 'true')
        elif line.startswith('ENGINE_READY_UNDER_SEND_LOCK '):
            report['scenarios'][scenario]['ready_under_send_lock'] = (
                line[len('ENGINE_READY_UNDER_SEND_LOCK '):].strip() == 'true')
        elif line.startswith('DISPATCH '):
            fields = dict(part.split('=', 1) for part in line[len('DISPATCH '):].split())
            report['scenarios'][scenario]['dispatch'] = fields
    return report


import sys  # noqa: E402  (used by run_variant for the stderr dump)
