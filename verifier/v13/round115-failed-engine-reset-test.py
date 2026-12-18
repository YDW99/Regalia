#!/usr/bin/env python3
# Copyright (C) 2026 Regalia
#
# AI-GEN: AI assisted
# This code is AI-assisted and has been reviewed for AGPL v3 compliance.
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

"""Round 115 P2-13: a failed handshake must not leak per-runtime engine state.

cleanupFailedEngine() used to tear down the process, the streams and the
reader thread but skip resetEngineRuntimeState(), so the NEXT engine
incarnation inherited an armed discard flag (its first legitimate bestmove was
swallowed) or a stale eval-batch flag (evals skipped their own option
application).

This test compiles and executes the REAL production methods against host
doubles, and runs the same scenario against a FIXED baseline revision to prove
the A/B difference (the baseline must still leak the state). The baseline
revision defaults to the fixed pre-round-112 object the verifier_gate job
already fetches (REGALIA_R112_BASELINE) and can be overridden with
REGALIA_R115_BASELINE. When the baseline cannot be read the test exits 78
(SKIP) so a runner fails closed instead of reporting a green no-op.

Run:  JAVA_HOME=<jdk17> python3 verifier/v13/round115-failed-engine-reset-test.py
"""
from __future__ import annotations

import os
from pathlib import Path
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
NATIVE = "src/main/java/com/Regalia/StockfishNative.java"
# The fixed pre-round-112 object the verifier_gate job already fetches and
# exports as REGALIA_R112_BASELINE. REGALIA_R115_BASELINE can override it with
# another reviewed revision; an implicit moving ref is never used.
BASELINE_REF = (os.environ.get("REGALIA_R115_BASELINE")
                or os.environ.get("REGALIA_R112_BASELINE")
                or "5d2fdce4a12449397c58654e26110840ce1df01f")


def read_source(relative: str, revision: str | None) -> str:
    if revision is None:
        return (ROOT / relative).read_text(encoding="utf-8")
    return subprocess.check_output(
        ["git", "show", f"{revision}:{relative}"], cwd=ROOT, text=True
    )


def _matching_brace(source: str, opening: int) -> int:
    """Index of the '}' that closes the '{' at opening, or -1.

    String/char literals and comments are skipped: a naive brace counter terminates
    early on a brace inside one, which silently truncated the extracted body.
    """
    depth = 0
    index = opening
    length = len(source)
    while index < length:
        char = source[index]
        if char == '"':
            index += 1
            while index < length and source[index] != '"':
                if source[index] == "\\":
                    index += 1
                index += 1
        elif char == "'":
            index += 1
            while index < length and source[index] != "'":
                if source[index] == "\\":
                    index += 1
                index += 1
        elif char == "/" and index + 1 < length and source[index + 1] == "/":
            while index < length and source[index] != "\n":
                index += 1
            continue
        elif char == "/" and index + 1 < length and source[index + 1] == "*":
            index += 2
            while index + 1 < length and not (source[index] == "*" and source[index + 1] == "/"):
                index += 1
            index += 1
        elif char == "{":
            depth += 1
        elif char == "}":
            depth -= 1
            if depth == 0:
                return index
        index += 1
    return -1


def method(source: str, signature: str) -> str:
    """Return one method verbatim, skipping string/char literals and comments."""
    start = source.find(signature)
    if start < 0:
        raise AssertionError(f"missing production method: {signature}")
    opening = source.find("{", start)
    end = _matching_brace(source, opening)
    if end < 0:
        raise AssertionError(f"unterminated production method: {signature}")
    return source[start : end + 1]


def toolchain() -> tuple[str, str]:
    # round-122 (R122-16): Path("") is truthy (PosixPath('.')), so the PATH
    #   fallback was dead code — judge the raw env string before building a Path.
    java_home = os.environ.get("JAVA_HOME")
    javac = Path(java_home) / "bin" / "javac" if java_home else shutil.which("javac")
    java = Path(java_home) / "bin" / "java" if java_home else shutil.which("java")
    if not javac or not java or not Path(javac).exists() or not Path(java).exists():
        raise RuntimeError("JDK 17 is required; set JAVA_HOME (no host javac found)")
    return str(javac), str(java)


LOG_STUB = """final class Log {
  static final java.util.List<String> MESSAGES = new java.util.ArrayList<String>();
  static void d(String t, String m) { MESSAGES.add("D " + t + ": " + m); }
  static void i(String t, String m) { MESSAGES.add("I " + t + ": " + m); }
  static void w(String t, String m) { MESSAGES.add("W " + t + ": " + m); }
  static void w(String t, String m, Throwable x) { MESSAGES.add("W " + t + ": " + m); }
  static void e(String t, String m) { MESSAGES.add("E " + t + ": " + m); }
  static void e(String t, String m, Throwable x) { MESSAGES.add("E " + t + ": " + m); }
}
"""

HARNESS = """import java.io.BufferedReader;
import java.io.IOException;
import java.io.OutputStreamWriter;
import java.io.StringReader;
import java.io.StringWriter;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;

public final class @@CLASS@@ {
  private static final String TAG = "StockfishNative";
  private static final int STATE_NONE = 0;
  private static final int STATE_EVAL = 3;
  private static final long PROCESS_DESTROY_GRACE_MS = 100L;

  // ---- production fields the two extracted methods touch -----------------
  volatile boolean engineReady = true;
  volatile boolean _initInFlight = false;
  CountDownLatch uciOkLatchHolder;
  CountDownLatch readyOkLatchHolder;
  CountDownLatch _stopLatch;
  final Object _writerLock = new Object();
  OutputStreamWriter engineWriter;
  Process engineProcess;
  Thread readerThread;
  BufferedReader engineReader;
  volatile boolean isUciHandshakeActive = true;
  final Object stateLock = new Object();
  int currentState = STATE_EVAL;
  volatile boolean _isPondering = true;
  volatile boolean _goIssuedForCurrentState = true;
  volatile boolean _evalDeepBatchActive = true;
  volatile boolean _evalOptionsApplied = true;
  volatile long _evalDeepBatchActiveSeq = 7L;
  volatile long _evalDeepBatchRequestedSeq = 7L;
  @@EPOCH_FIELD@@
  // v1.2.4 round-117 (R117-02): the candidate's resetEngineRuntimeState() bumps
  //   the epoch inside _evalOptionLock. The fixed baseline never touches either
  //   field, so declaring the lock keeps both harness shapes compilable.
  final Object _evalOptionLock = new Object();
  volatile boolean _evalDeepBatchRequested = true;
  final Object _discardFlagLock = new Object();
  // The fixed baseline resets the single boolean; the candidate resets the per-stop pending
  // discard count (round-169 #120). Both fields exist so either shape compiles.
  volatile boolean _discardingPonderBestmove = true;
  volatile int _pendingBestmoveDiscards = 1;
  // v1.2.4 round-175 (P1-02): resetEngineRuntimeState now retires the go-claim ledger.
  volatile long _goDispatchSeq = 0;
  volatile long _goClaimSeq = 0;
  final ConcurrentHashMap<Integer, Object> _multiPVData =
      new ConcurrentHashMap<Integer, Object>();
  static volatile boolean sEngineThreadDied = true;
  final Object _stopLatchLock = new Object();

  // ---- host doubles for the collaborators the production bodies call -----
  int failedReadyOkRequests = 0;
  void failPendingReadyOkRequests() { failedReadyOkRequests++; }
  void sleepGracefully(long ms) {
    try { Thread.sleep(Math.min(ms, 5L)); }
    catch (InterruptedException e) { Thread.currentThread().interrupt(); }
  }
  boolean isProcessAlive() { return engineProcess != null && engineProcess.isAlive(); }
  void destroyForciblySafe() { if (engineProcess != null) engineProcess.destroyForcibly(); }
  void clearEngineThreadDeadFlag() { sEngineThreadDied = false; }
  // v1.2.4 round-124 (B22): cleanupFailedEngine() invalidates the readyok session
  //   before anything else; the double records the call (the fixed baseline never
  //   calls it, so declaring it keeps both harness shapes compilable).
  int invalidatedSessions = 0;
  void invalidateEngineSession() { invalidatedSessions++; }

@@CLEANUP@@

@@RESET@@

  private static int passed = 0;
  private static int failed = 0;

  private static void report(String name, boolean ok, String detail) {
    if (ok) { passed++; System.out.println("PASS " + name + " :: " + detail); }
    else { failed++; System.out.println("FAIL " + name + " :: " + detail); }
  }

  private static @@CLASS@@ armed() throws Exception {
    @@CLASS@@ h = new @@CLASS@@();
    h.uciOkLatchHolder = new CountDownLatch(1);
    h.readyOkLatchHolder = new CountDownLatch(1);
    h._stopLatch = new CountDownLatch(1);
    h.engineWriter = new OutputStreamWriter(new java.io.ByteArrayOutputStream());
    h.engineProcess = new ProcessBuilder("sh", "-c", "sleep 30").start();
    h.readerThread = new Thread(new Runnable() {
      public void run() {
        try { Thread.sleep(30000L); }
        catch (InterruptedException e) { Thread.currentThread().interrupt(); }
      }
    }, "SF-Reader");
    h.readerThread.setDaemon(true);
    h.readerThread.start();
    h.engineReader = new BufferedReader(new StringReader(""));
    h._multiPVData.put(1, "row-1");
    h._multiPVData.put(2, "row-2");
    return h;
  }

  public static void main(String[] args) throws Exception {
    boolean expectStale = @@EXPECT_STALE@@;
    @@CLASS@@ h = armed();
    Process started = h.engineProcess;
    Thread startedReader = h.readerThread;
    CountDownLatch uci = h.uciOkLatchHolder;
    CountDownLatch stop = h._stopLatch;

    boolean threw = false;
    try { h.cleanupFailedEngine(); }
    catch (Throwable t) { threw = true; System.out.println("EXCEPTION " + t); }
    report("cleanupFailedEngine does not throw", !threw, "threw=" + threw);
    report("engineReady is false", !h.engineReady, "engineReady=" + h.engineReady);
    report("the uciok latch is released", uci.getCount() == 0, "count=" + uci.getCount());
    report("the stop latch is released", stop.getCount() == 0, "count=" + stop.getCount());
    report("the writer is closed and dropped", h.engineWriter == null,
           "writer=" + h.engineWriter);
    report("the engine process is destroyed",
           h.engineProcess == null && !started.isAlive(),
           "process=" + h.engineProcess + " alive=" + started.isAlive());
    report("the reader thread is stopped and dropped",
           h.readerThread == null && !startedReader.isAlive(),
           "reader=" + h.readerThread + " alive=" + startedReader.isAlive());
    report("the reader stream is dropped", h.engineReader == null,
           "reader=" + h.engineReader);
    report("the handshake flag is cleared", !h.isUciHandshakeActive,
           "flag=" + h.isUciHandshakeActive);

    if (expectStale) {
      report("baseline control: ready-ok failure hook is absent",
             h.failedReadyOkRequests == 0, "failedReadyOkRequests=" + h.failedReadyOkRequests);
      report("baseline control: session invalidation is absent",
             h.invalidatedSessions == 0, "invalidatedSessions=" + h.invalidatedSessions);
      report("baseline control: the discard flag survives a failed handshake",
             h._discardingPonderBestmove, "discarding=" + h._discardingPonderBestmove);
      report("baseline control: the eval-batch flag survives a failed handshake",
             h._evalDeepBatchActive, "batch=" + h._evalDeepBatchActive);
      report("baseline control: the state machine stays armed",
             h.currentState == STATE_EVAL, "state=" + h.currentState);
      report("baseline control: stale MultiPV rows survive",
             !h._multiPVData.isEmpty(), "rows=" + h._multiPVData.size());
    } else {
      report("failed ready-ok requests were recorded",
             h.failedReadyOkRequests >= 1, "failedReadyOkRequests=" + h.failedReadyOkRequests);
      report("engine session was invalidated",
             h.invalidatedSessions >= 1, "invalidatedSessions=" + h.invalidatedSessions);
      report("no stale ponder flag survives", !h._isPondering,
             "pondering=" + h._isPondering);
      report("no stale go-issued marker survives", !h._goIssuedForCurrentState,
             "go=" + h._goIssuedForCurrentState);
      report("no stale eval-batch flag survives", !h._evalDeepBatchActive,
             "batch=" + h._evalDeepBatchActive);
      report("no stale options-applied flag survives", !h._evalOptionsApplied,
             "applied=" + h._evalOptionsApplied);
      report("the active batch sequence is reset", h._evalDeepBatchActiveSeq == -1L,
             "seq=" + h._evalDeepBatchActiveSeq);
      report("the request identity is reset", h._evalDeepBatchRequestedSeq == -1L,
             "requestedSeq=" + h._evalDeepBatchRequestedSeq);
      report("the option epoch advances so a later publish cannot be trusted",
             @@EPOCH_READ@@ > 0L, "epoch=" + @@EPOCH_READ@@);
      report("no stale batch-requested flag survives", !h._evalDeepBatchRequested,
             "requested=" + h._evalDeepBatchRequested);
      report("the discard flag that would swallow the first bestmove is cleared",
             h._pendingBestmoveDiscards == 0, "discards=" + h._pendingBestmoveDiscards);
      report("stale MultiPV rows are dropped", h._multiPVData.isEmpty(),
             "rows=" + h._multiPVData.size());
      report("the engine-thread-dead flag is cleared", !sEngineThreadDied,
             "dead=" + sEngineThreadDied);
      report("the stop-latch reference is released", h._stopLatch == null,
             "latch=" + h._stopLatch);
      report("the state machine returns to STATE_NONE", h.currentState == STATE_NONE,
             "state=" + h.currentState);

      boolean second = false;
      try { h.cleanupFailedEngine(); } catch (Throwable t) { second = true; }
      report("a second cleanup is a harmless no-op",
             !second && h.currentState == STATE_NONE && h._pendingBestmoveDiscards == 0,
             "threw=" + second);

      @@CLASS@@ bare = new @@CLASS@@();
      boolean bareThrew = false;
      try { bare.cleanupFailedEngine(); } catch (Throwable t) { bareThrew = true; }
      report("cleanup with no resources still resets the runtime state",
             !bareThrew && bare._pendingBestmoveDiscards == 0
             && bare.currentState == STATE_NONE && !bare._evalDeepBatchActive,
             "threw=" + bareThrew);
    }

    System.out.println("@@CLASS@@: passed=" + passed + " failed=" + failed);
    if (failed != 0) throw new AssertionError("round115 failed-engine contract failed");
  }
}
"""


def build(class_name: str, source: str, expect_stale: bool) -> str:
    # v1.2.4 round-117 (R117-02): the candidate's resetEngineRuntimeState()
    #   advances the epoch through an AtomicLong; the fixed baseline predates the
    #   epoch field entirely, so the fixture follows the source under test.
    epoch_field = ("  volatile long _evalOptionEpoch = 0L;" if expect_stale else
                   "  final java.util.concurrent.atomic.AtomicLong _evalOptionEpoch =\n"
                   "      new java.util.concurrent.atomic.AtomicLong(0L);")
    epoch_read = "h._evalOptionEpoch" if expect_stale else "h._evalOptionEpoch.get()"
    return (
        HARNESS.replace("@@CLASS@@", class_name)
        .replace("@@EPOCH_FIELD@@", epoch_field)
        .replace("@@EPOCH_READ@@", epoch_read)
        .replace("@@EXPECT_STALE@@", "true" if expect_stale else "false")
        .replace("@@CLEANUP@@", method(source, "private void cleanupFailedEngine()"))
        .replace("@@RESET@@", method(source, "private void resetEngineRuntimeState()"))
    )


def main() -> int:
    javac, java = toolchain()
    production = read_source(NATIVE, None)
    cleanup = method(production, "private void cleanupFailedEngine()")

    assert "resetEngineRuntimeState();" in cleanup, \
        "cleanupFailedEngine no longer resets the per-runtime engine state"
    assert "currentState = STATE_NONE" in cleanup, \
        "cleanupFailedEngine no longer returns the state machine to STATE_NONE"
    print("PASS the production cleanup resets the runtime state and the state machine")
    assert "invalidateEngineSession();" in cleanup, \
        "cleanupFailedEngine no longer invalidates the readyok session"
    print("PASS the production cleanup invalidates the readyok session first")

    try:
        baseline_source = read_source(NATIVE, BASELINE_REF)
    except Exception:
        print("SKIPPED: fixed baseline " + BASELINE_REF
              + " is unavailable; the required A/B control cannot run.")
        return 78
    baseline_cleanup = method(baseline_source, "private void cleanupFailedEngine()")
    assert "resetEngineRuntimeState();" not in baseline_cleanup, \
        "the baseline already resets the runtime state — pick an older fixed revision"
    print("PASS the fixed baseline predates the round-115 reset")

    candidate = build("FailedEngineHarness", production, False)
    control = build("FailedEngineBaselineHarness", baseline_source, True)

    with tempfile.TemporaryDirectory(prefix="regalia-r115-engine-") as temp:
        root = Path(temp)
        (root / "src").mkdir()
        (root / "src" / "Log.java").write_text(LOG_STUB, encoding="utf-8")
        (root / "src" / "FailedEngineHarness.java").write_text(candidate, encoding="utf-8")
        (root / "src" / "FailedEngineBaselineHarness.java").write_text(control, encoding="utf-8")
        classes = root / "classes"
        classes.mkdir()
        compiled = subprocess.run(
            [javac, "-encoding", "UTF-8", "-nowarn", "-d", str(classes),
             str(root / "src" / "Log.java"),
             str(root / "src" / "FailedEngineHarness.java"),
             str(root / "src" / "FailedEngineBaselineHarness.java")],
            text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
        )
        if compiled.returncode:
            print(compiled.stdout)
            print("FAIL the harness sources did not compile")
            return 1
        results = [
            subprocess.run([java, "-cp", str(classes), name],
                           text=True, stdout=subprocess.PIPE,
                           stderr=subprocess.STDOUT, timeout=120)
            for name in ("FailedEngineHarness", "FailedEngineBaselineHarness")
        ]
    for result in results:
        print(result.stdout, end="")
    if any(result.returncode for result in results):
        print("round115-failed-engine-reset-test: FAIL")
        return 1
    print("round115-failed-engine-reset-test: OK")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
