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

"""Round 114 R-09 initialization recovery host contract.

Compiles and executes the real MainActivity retry methods and StockfishNative
initEngine method with small Android/executor test doubles.  --git-rev runs the
same matrix against a fixed source revision without modifying the worktree.
"""
from __future__ import annotations

import argparse
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[2]

# v1.2.4 round-117 (R117-12): this verifier asserts with bare `assert`, which
#   python -O strips while the script would still print PASS. Fail closed.
if not __debug__:
    print("FAIL this verifier must not run under python -O (assertions would be stripped)")
    raise SystemExit(1)
MAIN = "src/main/java/com/Regalia/MainActivity.java"
NATIVE = "src/main/java/com/Regalia/StockfishNative.java"


def read_source(relative: str, revision: str | None) -> str:
    if revision is None:
        return (ROOT / relative).read_text(encoding="utf-8")
    return subprocess.check_output(
        ["git", "show", f"{revision}:{relative}"], cwd=ROOT, text=True
    )


def method(source: str, signature: str) -> str:
    start = source.find(signature)
    if start < 0:
        raise AssertionError(f"missing production method: {signature}")
    opening = source.find("{", start)
    depth = 0
    for index in range(opening, len(source)):
        char = source[index]
        if char == "{":
            depth += 1
        elif char == "}":
            depth -= 1
            if depth == 0:
                return source[start : index + 1]
    raise AssertionError(f"unterminated production method: {signature}")


def compile_and_run(directory: Path, class_name: str, source: str) -> subprocess.CompletedProcess[str]:
    directory.mkdir(parents=True, exist_ok=True)
    # round-122 (R122-16): Path("") is truthy (PosixPath('.')), so the PATH
    #   fallback was dead code — judge the raw env string before building a Path.
    java_home = os.environ.get("JAVA_HOME")
    javac = Path(java_home) / "bin" / "javac" if java_home else shutil.which("javac")
    java = Path(java_home) / "bin" / "java" if java_home else shutil.which("java")
    if not javac or not java or not Path(javac).exists() or not Path(java).exists():
        raise RuntimeError("JDK 17 is required; set JAVA_HOME (no host javac found)")
    source_file = directory / f"{class_name}.java"
    source_file.write_text(source, encoding="utf-8")
    compiled = subprocess.run(
        [str(javac), "-encoding", "UTF-8", "-d", str(directory), str(source_file)],
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
    )
    if compiled.returncode:
        return compiled
    return subprocess.run(
        [str(java), "-ea", "-cp", str(directory), class_name],
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        timeout=30,
    )


MAIN_TEMPLATE = r'''
import java.util.*;
import java.util.concurrent.atomic.*;

final class Log {
    static void d(String t, String m) {} static void i(String t, String m) {}
    static void w(String t, String m) {} static void w(String t, String m, Throwable x) {}
    static void e(String t, String m) {} static void e(String t, String m, Throwable x) {}
}
final class R { static final class string { static final int app_name = 1; } }
final class Handler {
    final ArrayDeque<Runnable> queue = new ArrayDeque<>();
    void removeCallbacksAndMessages(Object token) { queue.clear(); }
    void postDelayed(Runnable runnable, long delay) { queue.addLast(runnable); }
    void tick() { Runnable r = queue.pollFirst(); if (r != null) r.run(); }
}
final class WebView {
    int bridges = 0, reloads = 0, evaluations = 0;
    boolean throwJavascript;
    String script;
    void addJavascriptInterface(Object bridge, String name) { bridges++; }
    void post(Runnable runnable) { runnable.run(); }
    void reload() { reloads++; }
    void evaluateJavascript(String script, Object callback) {
        evaluations++; this.script = script;
        if (throwJavascript) throw new IllegalStateException("renderer fixture");
    }
}
final class StockfishNative {
    static boolean failConstruction;
    final MainActivity activity;
    boolean ready, inProgress, failInit;
    int initCalls;
    StockfishNative(MainActivity activity) {
        if (failConstruction) throw new IllegalStateException("constructor fixture");
        this.activity = activity;
    }
    boolean isEngineReady() { return ready; }
    boolean isEngineInitInProgress() { return inProgress; }
    void initEngine() {
        initCalls++;
        if (failInit) throw new IllegalStateException("init fixture");
    }
}

final class MainActivity {
    static final String TAG = "fixture";
    static final int INIT_RETRY_DELAY_MS = @@INIT_RETRY_DELAY@@, INIT_MAX_RETRIES = @@INIT_MAX_RETRIES@@;
    StockfishNative stockfishEngine;
    volatile boolean engineInitialized;
    Handler initRetryHandler;
    Handler backFallbackHandler;
    int initRetryCount;
    volatile boolean _destroyed;
    boolean _isFallbackMode, _bridgeReloadDone, finishing;
    final AtomicInteger backAckGeneration = new AtomicInteger(-1);
    final AtomicInteger backFallbackGeneration = new AtomicInteger(0);
    static final int BACK_FALLBACK_MS = 250;
    // v1.2.4 round-117 (R117-05): the extracted handoff helper references this
    //   production constant. round-118 (R118-06) substitutes the PRODUCTION value
    //   so the gate cannot stay green against a stale window.
    static final long STATS_IMPORT_HANDOFF_TIMEOUT_MS = @@HANDOFF_TIMEOUT@@L;
    int finishCount;
    WebView webView;
    String fallback;
    MainActivity() {
        webView = new WebView(); initRetryHandler = new Handler(); backFallbackHandler = new Handler();
    }
    boolean isFinishing() { return finishing; }
    void finish() { finishing = true; finishCount++; }
    String getString(int id) { return "Regalia"; }
    void showFallbackUI(String message) { fallback = message; }
    void scheduleForTest() { scheduleInitRetry(); }

    @@SCHEDULE@@

    @@AFTER_PERMISSIONS@@

    @@INIT_STOCKFISH@@

    @@BACK_NOTIFY_NOARG@@

    @@BACK_NOTIFY_GEN@@

    @@BACK_CURRENT_GEN@@

    @@BACK_HANDLE@@

    @@HANDOFF@@

    static void check(boolean condition, String message) {
        if (!condition) throw new AssertionError(message);
    }
    static MainActivity withEngine(boolean ready, boolean inProgress) {
        MainActivity a = new MainActivity();
        a.stockfishEngine = new StockfishNative(a);
        a.stockfishEngine.ready = ready;
        a.stockfishEngine.inProgress = inProgress;
        return a;
    }
    interface Case { void run() throws Exception; }
    static int failures = 0, passed = 0;
    static void run(String name, Case test) {
        try { test.run(); passed++; System.out.println("PASS activity " + name); }
        catch (Throwable t) { failures++; System.out.println("FAIL activity " + name + ": " + t); }
    }
    public static void main(String[] args) {
        @@HANDOFF_CASE@@
        run("continuous watchdog keeps in-flight budget", () -> {
            MainActivity a = withEngine(false, true); a.initRetryCount = 2;
            a.scheduleForTest();
            for (int i = 0; i < 6; i++) {
                a.initRetryHandler.tick();
                check(a.initRetryCount == 2, "budget consumed at tick " + i);
                check(a.stockfishEngine.initCalls == 0, "duplicate init at tick " + i);
                check(a.initRetryHandler.queue.size() == 1, "watchdog not rescheduled");
            }
        });
        run("watchdog ready success clears budget", () -> {
            MainActivity a = withEngine(true, false); a.initRetryCount = INIT_MAX_RETRIES;
            a.scheduleForTest(); a.initRetryHandler.tick();
            check(a.initRetryCount == 0, "ready did not clear budget");
            check(a.initRetryHandler.queue.isEmpty(), "ready watchdog still queued");
            check(a.stockfishEngine.initCalls == 0, "ready engine restarted");
        });
        run("permission ready success clears budget", () -> {
            MainActivity a = withEngine(true, false); a.initRetryCount = INIT_MAX_RETRIES;
            a.engineInitialized = true; a.initEngineAfterPermissions();
            check(a.initRetryCount == 0, "permission ready path retained budget");
            check(a.stockfishEngine.initCalls == 0, "permission ready path restarted");
        });
        run("permission in-flight does not duplicate or reset", () -> {
            MainActivity a = withEngine(false, true); a.initRetryCount = 2;
            a.engineInitialized = true; a.initEngineAfterPermissions();
            check(a.initRetryCount == 2, "in-flight reset retry budget");
            check(a.stockfishEngine.initCalls == 0, "in-flight duplicated init");
            check(a.engineInitialized, "in-flight flag incorrectly cleared");
        });
        run("explicit failed attempts exhaust exactly the production budget", () -> {
            MainActivity a = withEngine(false, false); a.scheduleForTest();
            for (int expected = 1; expected <= INIT_MAX_RETRIES; expected++) {
                a.initRetryHandler.tick();
                check(a.initRetryCount == expected, "wrong failure budget " + a.initRetryCount);
                check(a.stockfishEngine.initCalls == expected, "wrong init count");
                check(a.fallback == null, "fallback fired too early");
            }
            a.initRetryHandler.tick();
            check(a.initRetryCount == INIT_MAX_RETRIES, "budget exceeded maximum");
            check(a.stockfishEngine.initCalls == INIT_MAX_RETRIES, "extra engine start");
            check(a.fallback != null && a.fallback.contains("Engine init failed"), "no terminal fallback");
        });
        run("terminated permission attempt preserves backoff", () -> {
            MainActivity a = withEngine(false, false); a.initRetryCount = 2;
            a.engineInitialized = true; a.initEngineAfterPermissions();
            check(a.initRetryCount == 2, "new attempt reset old failures");
            check(a.stockfishEngine.initCalls == 1, "new attempt not started");
            check(a.engineInitialized, "new attempt flag not set");
        });
        run("destroyed callback cannot restart or rearm", () -> {
            MainActivity a = withEngine(false, true); a.scheduleForTest(); a._destroyed = true;
            a.initRetryHandler.tick();
            check(a.stockfishEngine.initCalls == 0, "destroyed activity initialized");
            check(a.initRetryHandler.queue.isEmpty(), "destroyed activity rearmed watchdog");
        });
        run("null engine recreation failures reach fallback", () -> {
            MainActivity a = new MainActivity(); StockfishNative.failConstruction = true;
            try {
                a.scheduleForTest();
                for (int i = 0; i < INIT_MAX_RETRIES; i++) {
                    a.initRetryHandler.tick();
                    check(a.initRetryCount == i + 1, "recreation budget wrong");
                    check(a.fallback == null, "recreation fallback early");
                }
                a.initRetryHandler.tick();
                check(a.fallback != null && a.fallback.contains("Engine load failed"), "no recreation fallback");
                check(a.stockfishEngine == null, "failed bridge was published");
            } finally { StockfishNative.failConstruction = false; }
        });
        run("fallback mode never arms watchdog", () -> {
            MainActivity a = withEngine(false, false); a._isFallbackMode = true; a.scheduleForTest();
            check(a.initRetryHandler.queue.isEmpty(), "fallback armed retry");
            check(a.stockfishEngine.initCalls == 0, "fallback initialized engine");
        });
        run("BACK dispatch arms generation and JS acknowledgement", () -> {
            MainActivity a = withEngine(true, false);
            check(a.handleBackKeyPress(), "live WebView BACK was not consumed");
            check(a.webView.evaluations == 1, "BACK was not dispatched exactly once");
            check(a.webView.script.contains("handleBackPress();"), "production JS router missing");
            check(a.webView.script.contains("ackMainBackHandledForGeneration(1)"), "wrong ack generation");
            check(a.backFallbackGeneration.get() == 1 && a.backAckGeneration.get() == -1,
                "BACK acknowledgement state was not armed");
            check(a.backFallbackHandler.queue.size() == 1, "hung-renderer fallback missing");
        });
        run("current BACK ack suppresses fallback finish", () -> {
            MainActivity a = withEngine(true, false); a.handleBackKeyPress();
            a.notifyBackHandled(1); a.backFallbackHandler.tick();
            check(a.backAckGeneration.get() == 1, "current ack not recorded");
            check(!a.finishing && a.finishCount == 0, "acknowledged BACK finished activity");
        });
        run("legacy BACK ack uses current generation", () -> {
            MainActivity a = withEngine(true, false); a.handleBackKeyPress();
            check(a.currentBackGeneration() == 1, "wrong exposed generation");
            a.notifyBackHandled(); a.backFallbackHandler.tick();
            check(a.backAckGeneration.get() == 1 && !a.finishing, "legacy ack did not protect current press");
        });
        run("stale BACK ack cannot cancel latest fallback", () -> {
            MainActivity a = withEngine(true, false);
            a.handleBackKeyPress(); a.handleBackKeyPress(); a.notifyBackHandled(1);
            check(a.backAckGeneration.get() == -1, "stale ack was accepted");
            a.backFallbackHandler.tick();
            check(!a.finishing, "stale fallback ignored current generation");
            a.backFallbackHandler.tick();
            check(a.finishing && a.finishCount == 1, "latest unacknowledged BACK did not finish");
        });
        run("latest BACK ack suppresses old and current fallbacks", () -> {
            MainActivity a = withEngine(true, false);
            a.handleBackKeyPress(); a.handleBackKeyPress(); a.notifyBackHandled(2);
            a.backFallbackHandler.tick(); a.backFallbackHandler.tick();
            check(!a.finishing && a.finishCount == 0, "current ack did not suppress both timers");
        });
        run("destroyed BACK fallback never finishes again", () -> {
            MainActivity a = withEngine(true, false); a.handleBackKeyPress(); a._destroyed = true;
            a.backFallbackHandler.tick();
            check(!a.finishing && a.finishCount == 0, "destroyed activity fallback finished");
        });
        run("fallback UI BACK uses system default", () -> {
            MainActivity a = withEngine(true, false); a._isFallbackMode = true;
            check(!a.handleBackKeyPress(), "fallback UI trapped BACK in hidden WebView");
            check(a.webView.evaluations == 0 && a.backFallbackHandler.queue.isEmpty(),
                "fallback UI dispatched or armed WebView BACK");
        });
        run("missing WebView BACK uses system default", () -> {
            MainActivity a = withEngine(true, false); a.webView = null;
            check(!a.handleBackKeyPress(), "missing WebView consumed BACK");
            check(a.backFallbackHandler.queue.isEmpty(), "missing WebView armed fallback");
        });
        run("broken renderer BACK uses system default", () -> {
            MainActivity a = withEngine(true, false); a.webView.throwJavascript = true;
            check(!a.handleBackKeyPress(), "throwing renderer trapped BACK");
            check(a.backFallbackHandler.queue.isEmpty(), "throwing renderer armed fallback");
        });
        System.out.println("activity-contract: passed=" + passed + " failed=" + failures);
        if (failures != 0) throw new AssertionError("activity initialization contract failed");
    }
}
'''

NATIVE_TEMPLATE = r'''
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

final class NativeLog {
    static void i(String t, String m) {} static void w(String t, String m) {}
    static void w(String t, String m, Throwable x) {} static void e(String t, String m, Throwable x) {}
}

public final class StockfishNative {
    static final String TAG = "fixture", ENGINE_ERROR_INIT = "ENGINE_ERROR_INIT";
    final AtomicInteger _lifecycleGeneration = new AtomicInteger();
    final Object _readyPublishLock = new Object();
    volatile ExecutorService _engineExecutor;
    volatile boolean initStarted, engineReady, _initInFlight;
    boolean shutdownRequested, _externalShutdownRequested, processAlive = true;
    int starts, restartClears, createCalls;
    Throwable startFailure;
    final ArrayList<String> errors = new ArrayList<>();
    static final ArrayDeque<Object> factory = new ArrayDeque<>();

    static final class ScriptExecutor extends AbstractExecutorService {
        final ArrayDeque<Integer> actions = new ArrayDeque<>();
        boolean shutdown, shutdownProbeThrows;
        ScriptExecutor(int... actions) { for (int action : actions) this.actions.add(action); }
        public void execute(Runnable task) {
            int action = actions.isEmpty() ? 0 : actions.removeFirst();
            if (action == 1) throw new RejectedExecutionException("rejection fixture");
            if (action == 2) throw new IllegalStateException("submission fixture");
            task.run();
        }
        public boolean isShutdown() {
            if (shutdownProbeThrows) throw new IllegalStateException("probe fixture");
            return shutdown;
        }
        public boolean isTerminated() { return shutdown; }
        public void shutdown() { shutdown = true; }
        public List<Runnable> shutdownNow() { shutdown = true; return List.of(); }
        public boolean awaitTermination(long n, TimeUnit u) { return true; }
    }
    private static ExecutorService createEngineExecutor() {
        if (factory.isEmpty()) return new ScriptExecutor(0);
        Object next = factory.removeFirst();
        if (next instanceof RuntimeException) throw (RuntimeException) next;
        return (ExecutorService) next;
    }
    private boolean isProcessAlive() { return processAlive; }
    private void clearRestartInProgress() { restartClears++; }
    private void startEngine() {
        starts++;
        if (startFailure != null) throw new RuntimeException(startFailure);
        // v1.2.4 round-167 (K94/K95): the readiness publish is the PRODUCTION block spliced
        //   in below — a dropped `_initInFlight = false;` must fail here, not be masked by a
        //   stub that clears the marker itself.
        final int genAtStart = _lifecycleGeneration.get();
        final long sessionAtStart = _engineSessionId;
        publishReadyForTest(genAtStart, sessionAtStart);
    }
    private void postEngineError(String code, Throwable error) { errors.add(code); }

    // v1.2.4 round-167 (K94/K95): production's successful-publish block; only the host-side
    //   process start (startEngine above) is replaced.
    volatile long _engineSessionId = 0L;
    private boolean shutdownLandedSince(final int genAtStart) {
        return genAtStart != _lifecycleGeneration.get() || shutdownRequested;
    }
    void publishReadyForTest(final int genAtStart, final long sessionAtStart) {
        @@PUBLISH@@
    }

    @@INIT_ENGINE@@

    @@IN_PROGRESS@@

    boolean inProgressForTest() { return isEngineInitInProgress(); }
    void resetFixture() {
        errors.clear(); starts = 0; restartClears = 0; startFailure = null;
        initStarted = false; engineReady = false; _initInFlight = false; factory.clear();
    }
    static void check(boolean condition, String message) {
        if (!condition) throw new AssertionError(message);
    }
    static StockfishNative fixture(ExecutorService executor) {
        StockfishNative n = new StockfishNative(); n._engineExecutor = executor;
        n.shutdownRequested = true; n._externalShutdownRequested = true; return n;
    }
    static void terminalChecks(StockfishNative n) {
        check(n.errors.size() == 1, "expected exactly one INIT error, got " + n.errors);
        check(ENGINE_ERROR_INIT.equals(n.errors.get(0)), "wrong error code");
        check(!n.initStarted && !n.engineReady && !n.inProgressForTest(), "terminal state stuck");
        check(n.restartClears >= 1, "restart state not cleared");
    }
    interface Case { void run() throws Exception; }
    static int failures = 0, passed = 0;
    static void run(String name, Case test) {
        factory.clear();
        try { test.run(); passed++; System.out.println("PASS native " + name); }
        catch (Throwable t) { failures++; System.out.println("FAIL native " + name + ": " + t); }
        finally { factory.clear(); }
    }
    public static void main(String[] args) {
        run("normal submission starts once", () -> {
            StockfishNative n = fixture(new ScriptExecutor(0)); n.initEngine();
            check(n.starts == 1 && n.engineReady && n.initStarted && !n._initInFlight, "normal start failed");
            check(n.errors.isEmpty(), "normal start emitted error");
            check(!n.shutdownRequested && !n._externalShutdownRequested, "fresh flags not reset");
        });
        run("ready live engine is idempotent", () -> {
            StockfishNative n = fixture(new ScriptExecutor(1)); n.initStarted = true; n.engineReady = true;
            n.initEngine(); check(n.starts == 0 && n.errors.isEmpty(), "ready engine restarted");
        });
        run("in-flight engine is idempotent", () -> {
            StockfishNative n = fixture(new ScriptExecutor(0)); n.initStarted = true; n._initInFlight = true;
            n.initEngine(); check(n.starts == 0, "in-flight duplicate started native engine");
            check(n.errors.isEmpty(), "in-flight duplicate emitted error");
            check(n.inProgressForTest(), "in-flight marker lost");
        });
        run("first rejection recreates and starts", () -> {
            StockfishNative n = fixture(new ScriptExecutor(1));
            factory.add(new ScriptExecutor(0)); n.initEngine();
            check(n.starts == 1 && n.errors.isEmpty(), "recreated executor did not start");
            check(n.engineReady && n.initStarted && !n._initInFlight, "successful retry state wrong");
        });
        run("second rejection resets and reports once", () -> {
            StockfishNative n = fixture(new ScriptExecutor(1));
            factory.add(new ScriptExecutor(1)); n.initEngine(); terminalChecks(n);
            check(n.starts == 0, "rejected tasks ran");
        });
        run("construction failure after rejection reports once", () -> {
            StockfishNative n = fixture(new ScriptExecutor(1));
            factory.add(new IllegalStateException("factory after rejection")); n.initEngine(); terminalChecks(n);
        });
        run("initial recreation failures cannot escape", () -> {
            ScriptExecutor shutdown = new ScriptExecutor(0); shutdown.shutdown = true;
            StockfishNative n = fixture(shutdown);
            factory.add(new IllegalStateException("factory one"));
            factory.add(new IllegalStateException("factory two"));
            try { n.initEngine(); } catch (Throwable escaped) {
                throw new AssertionError("executor construction escaped production guard", escaped);
            }
            terminalChecks(n); check(n.starts == 0, "failed construction started engine");
        });
        run("null executor recreation failure reports once", () -> {
            StockfishNative n = fixture(null);
            factory.add(new IllegalStateException("factory one"));
            factory.add(new IllegalStateException("factory two"));
            n.initEngine(); terminalChecks(n);
        });
        run("worker failure resets and reports once", () -> {
            StockfishNative n = fixture(new ScriptExecutor(0));
            n.startFailure = new IllegalStateException("native start fixture"); n.initEngine();
            terminalChecks(n); check(n.starts == 1, "worker did not run");
        });
        run("non-rejection submission failure reports once", () -> {
            StockfishNative n = fixture(new ScriptExecutor(2)); n.initEngine(); terminalChecks(n);
        });
        run("broken shutdown probe still recreates", () -> {
            ScriptExecutor broken = new ScriptExecutor(1); broken.shutdownProbeThrows = true;
            StockfishNative n = fixture(broken); factory.add(new ScriptExecutor(0)); n.initEngine();
            check(n.starts == 1 && n.errors.isEmpty(), "probe recovery regressed");
        });
        run("failed submission permits later explicit retry", () -> {
            StockfishNative n = fixture(new ScriptExecutor(1)); factory.add(new ScriptExecutor(1));
            n.initEngine(); terminalChecks(n);
            n._engineExecutor = new ScriptExecutor(0); n.initEngine();
            check(n.starts == 1 && n.engineReady && n.initStarted && !n._initInFlight, "terminal failure blocked retry");
            check(n.errors.size() == 1, "retry duplicated error");
        });
        run("worker write failure leaves no in-flight marker; retry reaches ready", () -> {
            StockfishNative n = fixture(new ScriptExecutor(0));
            n.startFailure = new IllegalStateException("write failure fixture"); n.initEngine();
            terminalChecks(n);
            n.startFailure = null; n._engineExecutor = new ScriptExecutor(0); n.initEngine();
            check(n.starts == 2 && n.engineReady && n.initStarted && !n._initInFlight,
                  "retry after write failure did not reach ready");
            check(n.errors.size() == 1, "retry duplicated the failure error");
        });
        run("successful publish clears in-flight marker only", () -> {
            StockfishNative n = fixture(new ScriptExecutor(0)); n.initEngine();
            check(!n.isEngineInitInProgress(), "in-progress stayed true after publish");
            check(n.initStarted && n.engineReady, "initStarted/engineReady semantics changed");
        });
        @@PUBLISH_IDENTITY_CASES@@
        System.out.println("native-contract: passed=" + passed + " failed=" + failures);
        if (failures != 0) throw new AssertionError("native initialization contract failed");
    }
}
'''


def production_int(source: str, name: str) -> int:
    """v1.2.4 round-154: read an int constant from its production DECLARATION, so
    the fixture cannot drift from it. A free scan past the name would read
    `= DEFAULT_RETRIES;` as the next number anywhere in the file and `10_000L`
    as 10, letting these checks silently pass on the wrong value."""
    match = re.search(r"\b%s\s*=\s*(\d[\d_]*)[Ll]?\s*;" % re.escape(name), source)
    if not match:
        raise AssertionError(name + " is not a plain integer literal in MainActivity")
    literal = match.group(1).replace("_", "")
    # v1.2.4 round-167 (K96): Java reads a leading-zero literal as OCTAL (`010` is 8), so a
    #   decimal-only reader must refuse it instead of silently reading 10.
    if len(literal) > 1 and literal[0] == "0":
        raise AssertionError(name + " is not a decimal integer literal: " + match.group(1))
    return int(literal)


PUBLISH_IDENTITY_CASES = r'''
        // v1.2.4 round-168 (C01): the identities are captured at START and passed into the
        //   publish. Advancing the generation or replacing the session in between must make
        //   this start stale (no engineReady); the unchanged pair must still publish.
        run("stale generation at publish refuses readiness", () -> {
            StockfishNative n = fixture(new ScriptExecutor(0));
            n.shutdownRequested = false; n._externalShutdownRequested = false;
            final int genAtStart = n._lifecycleGeneration.get();
            n._lifecycleGeneration.incrementAndGet();
            n.publishReadyForTest(genAtStart, n._engineSessionId);
            check(!n.engineReady, "stale generation marked the engine ready");
        });
        run("replaced engine session at publish refuses readiness", () -> {
            StockfishNative n = fixture(new ScriptExecutor(0));
            n.shutdownRequested = false; n._externalShutdownRequested = false;
            final long sessionAtStart = n._engineSessionId;
            n._engineSessionId = sessionAtStart + 1L;
            n.publishReadyForTest(n._lifecycleGeneration.get(), sessionAtStart);
            check(!n.engineReady, "replaced session marked the engine ready");
        });
        run("unchanged identity at publish marks the engine ready", () -> {
            StockfishNative n = fixture(new ScriptExecutor(0));
            n.shutdownRequested = false; n._externalShutdownRequested = false;
            n.publishReadyForTest(n._lifecycleGeneration.get(), n._engineSessionId);
            check(n.engineReady && !n._initInFlight, "unchanged identity did not publish");
        });
        // v1.2.4 round-173: the two remaining abort exits of the publish block must never
        //   report readiness. A shutdown requested at publish time clears the in-flight marker
        //   and restart state; a dead engine process refuses readiness without publishing.
        run("shutdown requested at publish aborts without readiness", () -> {
            StockfishNative n = fixture(new ScriptExecutor(0));
            n.shutdownRequested = true; n._externalShutdownRequested = false;
            n._initInFlight = true; n.initStarted = true;
            n.publishReadyForTest(n._lifecycleGeneration.get(), n._engineSessionId);
            check(!n.engineReady && !n.initStarted && !n._initInFlight && n.restartClears >= 1,
                  "shutdown at publish still marked ready or kept in-flight state");
        });
        run("dead engine process at publish refuses readiness", () -> {
            StockfishNative n = fixture(new ScriptExecutor(0));
            n.shutdownRequested = false; n._externalShutdownRequested = false;
            n.processAlive = false;
            n._initInFlight = true; n.initStarted = true;
            n.publishReadyForTest(n._lifecycleGeneration.get(), n._engineSessionId);
            check(!n.engineReady, "dead process at publish marked the engine ready");
        });
'''

def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--git-rev", help="read both production files from this fixed git revision")
    args = parser.parse_args()
    main_source = read_source(MAIN, args.git_rev)
    native_source = read_source(NATIVE, args.git_rev)

    # round-169: a historical revision must be checked for the fixture
    #   dependencies BEFORE any extraction/compilation. Missing production methods or
    #   Native helpers the fixture does not stub (postJsCallback/escapeJsString) mean
    #   the revision cannot produce a behavioral comparison: report it explicitly as an
    #   unsupported baseline (exit 78, never PASS) instead of surfacing the extraction
    #   or javac failure as a behavior regression. Default mode still fails loudly in
    #   method() below.
    if args.git_rev is not None:
        required_activity = (
            "private void scheduleInitRetry()",
            "void initEngineAfterPermissions()",
            "void initStockfishEngine()",
            "void notifyBackHandled()",
            "void notifyBackHandled(int gen)",
            "int currentBackGeneration()",
            "private boolean handleBackKeyPress()",
        )
        missing_deps = []
        for signature in required_activity:
            try:
                method(main_source, signature)
            except AssertionError:
                missing_deps.append("MainActivity." + signature)
        try:
            init_body = method(native_source, "public void initEngine()")
        except AssertionError:
            missing_deps.append("StockfishNative.public void initEngine()")
            init_body = ""
        for helper in ("postJsCallback", "escapeJsString"):
            if re.search(r"\b%s\s*\(" % helper, init_body):
                missing_deps.append("StockfishNative." + helper + "()")
        if missing_deps:
            print("SKIPPED: revision " + args.git_rev + " is not supported "
                  "(unsupported historical baseline): missing fixture dependencies: "
                  + ", ".join(missing_deps))
            return 78

    # v1.2.4 round-117 (R117-05): the stats-page handoff guard is a pure static
    #   helper, so it is executed against injected timestamps. A --git-rev
    #   baseline predates it: keep the harness shape and skip the case there.
    # v1.2.4 round-118 (R118-06): the fixture constant is no longer hard-coded to
    #   10 s — it is read from the production declaration, so a production change
    #   cannot leave this gate green against a stale window.
    # v1.2.4 round-118 (R118-37): the missing-method fallback is allowed ONLY for
    #   an explicit --git-rev baseline. A default run must fail loudly instead of
    #   silently substituting a constant-false stub.
    try:
        handoff_src = method(main_source, "static boolean statsImportHandoffInFlight(long dispatchedAtElapsedMs, long nowElapsedMs)")
    except AssertionError:
        if args.git_rev is None:
            raise
        handoff_src = ("    static boolean statsImportHandoffInFlight(long dispatchedAtElapsedMs, long nowElapsedMs) {\n"
                       "        return false;\n"
                       "    }")
        handoff_timeout = "10000"
        handoff_case = ""
    else:
        # round-169 (#108): constant parsing is deliberately OUTSIDE the missing-method
        #   fallback; an existing method with a non-decimal (e.g. octal 010L) literal
        #   must report the real parse error instead of looking like a missing method.
        handoff_timeout = str(production_int(main_source, "STATS_IMPORT_HANDOFF_TIMEOUT_MS"))
        handoff_case = """run("stats import handoff suppresses only a still-pending dispatch", () -> {
            final long T = MainActivity.STATS_IMPORT_HANDOFF_TIMEOUT_MS;
            check(!MainActivity.statsImportHandoffInFlight(0L, 5000L), "an idle handoff is not in flight");
            check(MainActivity.statsImportHandoffInFlight(1000L, 1000L), "a just-dispatched handoff is in flight");
            check(MainActivity.statsImportHandoffInFlight(1000L, 1000L + T - 1L), "a pending handoff stays in flight inside the window");
            check(!MainActivity.statsImportHandoffInFlight(1000L, 1000L + T), "a callback that never arrived must not block later handoffs");
            check(!MainActivity.statsImportHandoffInFlight(1000L, 900L), "a backwards clock must not suppress a retry");
        });"""

    init_max_retries = production_int(main_source, "INIT_MAX_RETRIES")
    init_retry_delay = production_int(main_source, "INIT_RETRY_DELAY_MS")

    activity_java = MAIN_TEMPLATE.replace(
        "@@SCHEDULE@@", method(main_source, "private void scheduleInitRetry()")
    ).replace(
        "@@AFTER_PERMISSIONS@@", method(main_source, "void initEngineAfterPermissions()")
    ).replace(
        "@@INIT_STOCKFISH@@", method(main_source, "void initStockfishEngine()")
    ).replace(
        "@@BACK_NOTIFY_NOARG@@", method(main_source, "void notifyBackHandled()")
    ).replace(
        "@@BACK_NOTIFY_GEN@@", method(main_source, "void notifyBackHandled(int gen)")
    ).replace(
        "@@BACK_CURRENT_GEN@@", method(main_source, "int currentBackGeneration()")
    ).replace(
        "@@BACK_HANDLE@@", method(main_source, "private boolean handleBackKeyPress()")
    ).replace("@@HANDOFF@@", handoff_src).replace("@@HANDOFF_CASE@@", handoff_case).replace(
        "@@HANDOFF_TIMEOUT@@", handoff_timeout).replace("@@INIT_MAX_RETRIES@@", str(init_max_retries)).replace(
        "@@INIT_RETRY_DELAY@@", str(init_retry_delay)).replace("Log.", "Log.")
    # v1.2.4 round-167 (K97): a --git-rev baseline predating the in-flight marker has no
    #   isEngineInitInProgress(); keep the harness shape with the older predicate there. A
    #   default run must still fail loudly when the method disappears.
    try:
        in_progress_src = method(native_source, "public boolean isEngineInitInProgress()")
    except AssertionError:
        if args.git_rev is None:
            raise
        in_progress_src = ("    public boolean isEngineInitInProgress() {\n"
                           "        return initStarted && !engineReady;\n"
                           "    }")
    # v1.2.4 round-167 (K94/K95): execute the PRODUCTION readiness-publish block, so the
    #   success case observes the real `_initInFlight = false;` and not a stub's.
    # v1.2.4 round-171 (#22): record whether publish_src is the production block or the
    #   historical compatibility stub — the three publish-identity checks are skipped (SKIP
    #   printed) only for the stub; the default mode still fails closed when the block is gone.
    publish_is_production = True
    try:
        publish_src = method(native_source, "boolean processDiedBeforePublish = false;")
    except AssertionError:
        if args.git_rev is None:
            raise
        publish_src = ("        synchronized (_readyPublishLock) {\n"
                       "            engineReady = true;\n"
                       "            _initInFlight = false;\n"
                       "        }")
        publish_is_production = False
    native_java = NATIVE_TEMPLATE.replace(
        "@@INIT_ENGINE@@", method(native_source, "public void initEngine()")
    ).replace(
        "@@IN_PROGRESS@@", in_progress_src
    ).replace(
        "@@PUBLISH@@", publish_src
    ).replace(
        "@@PUBLISH_IDENTITY_CASES@@",
        PUBLISH_IDENTITY_CASES if publish_is_production
        else '        System.out.println("SKIP publish identity contract on historical --git-rev baseline");\n'
    ).replace("Log.", "NativeLog.")

    if args.git_rev is None:
        in_flight = method(native_source, "public boolean isEngineInitInProgress()")
        assert "_initInFlight" in in_flight and "initStarted && !engineReady" not in in_flight, \
            "isEngineInitInProgress must read the in-flight marker, not initStarted && !engineReady"
        init_body = method(native_source, "public void initEngine()")
        assert "_initInFlight = true;" in init_body and "if (_initInFlight)" in init_body, \
            "initEngine must guard duplicate starts with _initInFlight"
        assert "private volatile boolean _initInFlight" in native_source, \
            "missing _initInFlight field declaration"
        assert "if (stockfishEngine != null && stockfishEngine.isEngineReady())" in main_source
        assert "initRetryCount = 0;" in main_source
        assert "statsImportHandoffInFlight(_statsImportHandoffDispatchedAt, handoffNow)" in main_source, \
            "the stats import handoff is no longer guarded against a duplicate dispatch"
        assert "pendingStatsPgnReq == _statsImportHandoffDispatchedPgnReq" in main_source, \
            "the stats import handoff no longer compares the request number before skipping a duplicate dispatch"
        # v1.2.4 round-118 (R118-07): the marker must be released in the COMPLETION
        #   callback, not merely somewhere in the file — a field initializer would
        #   otherwise satisfy a whole-file search while the callback never resets it.
        # round-122 (R122-17): search the METHOD BODIES, not the file: the field
        #   declarations matched the old whole-file searches, so deleting the
        #   callback's release call still passed the gate.
        callback = method(main_source, "public void onReceiveValue(String v)")
        assert "_clearStatsImportHandoffIfOwned(myDispatchSeq);" in callback, \
            "the completion callback no longer releases its own handoff record"
        release = method(main_source, "private static void _clearStatsImportHandoffIfOwned(long seq)")
        assert "_statsImportHandoffDispatchedAt = 0L;" in release, \
            "the handoff release helper no longer clears the timestamp binding"

    java_version = subprocess.run(
        [str(Path(os.environ.get("JAVA_HOME", "")) / "bin" / "java"), "-version"]
        if os.environ.get("JAVA_HOME") else ["java", "-version"],
        text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
    )
    if java_version.returncode or "17." not in java_version.stdout.split('"')[1]:
        print(java_version.stdout, file=sys.stderr)
        raise RuntimeError("round114-init-recovery-test requires JDK 17")

    with tempfile.TemporaryDirectory(prefix="regalia-r114-init-") as temp:
        root = Path(temp)
        activity_result = compile_and_run(root / "activity", "MainActivity", activity_java)
        native_result = compile_and_run(root / "native", "StockfishNative", native_java)
    print(activity_result.stdout, end="")
    print(native_result.stdout, end="")
    if activity_result.returncode or native_result.returncode:
        print("round114-init-recovery-test: FAIL", file=sys.stderr)
        return 1
    total = sum(
        sum(int(count) for count in re.findall(r"passed=(\d+)", result.stdout))
        for result in (activity_result, native_result)
    )
    print(f"round114-init-recovery-test: OK ({total} behavioral cases)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
