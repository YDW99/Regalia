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

"""Round 115 P1-9 / P2-11 / P2-7: analyze-all batch ownership contracts.

Three defects are covered:

  * P1-9  a rejected BEGIN used to clear the batch flags unconditionally, so a
          stale rejection could wipe a NEWER batch; a rejected END had no
          cleanup at all, leaving _evalDeepBatchActive stuck true and never
          dispatching onEvalDeepBatchEnded().
  * P2-11 the begin task published _evalOptionsApplied OUTSIDE _evalOptionLock
          after applying the options, so a stop/restore landing inside that
          window left the flag true over gameplay options.
  * P2-7  an Activity destroyed mid-batch had no symmetric teardown for the
          Java batch flags.

The REAL production methods are extracted, compiled against host doubles and
executed. A fixed baseline revision (REGALIA_R115_BASELINE, default the fixed
pre-round-112 object the gate job already fetches) must still show the old
behaviour, otherwise the test fails; when it cannot be read the test exits 78.

Run:  JAVA_HOME=<jdk17> python3 verifier/v13/round115-batch-lifecycle-test.py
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
    """Index of the '}' that closes the '{' at `opening`, or -1.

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
    end = _matching_brace(source, source.find("{", start))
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


FIXTURES = """final class EngineService { static void refreshWakeLock() {} }
class Activity {}
class MainActivity extends Activity {
  int endedCalls;
  void onEvalDeepBatchEnded() { endedCalls++; }
}
class Handler { void post(Runnable runnable) { runnable.run(); } }
"""

LOG_STUB = """final class Log {
  static void d(String t, String m) {}
  static void i(String t, String m) {}
  static void w(String t, String m) {}
  static void w(String t, String m, Throwable x) {}
  static void e(String t, String m) {}
  static void e(String t, String m, Throwable x) {}
}
"""

HARNESS = """import java.lang.ref.WeakReference;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.atomic.AtomicLong;

public final class @@CLASS@@ {
  private static final String TAG = "StockfishNative";
  private static final String TAG_EVAL_DEEP_BEGIN = "engineEvalDeepBeginBatch";
  private static final String ENGINE_ERROR_BUSY = "engine_busy";
  private static final int STATE_NONE = 0;

  // ---- production state ---------------------------------------------------
  volatile boolean engineReady = true;
  volatile boolean _evalDeepBatchRequested = false;
  volatile boolean _evalDeepBatchActive = false;
  volatile boolean _evalOptionsApplied = false;
  volatile long _evalDeepBatchActiveSeq = -1;
  volatile long _evalDeepBatchRequestedSeq = -1;
  @@EPOCH_FIELD@@
  final AtomicLong _evalDeepBatchSeq = new AtomicLong(0);
  final Object _evalOptionLock = new Object();
  final Object stateLock = new Object();
  volatile int currentState = STATE_NONE;
  volatile boolean _isPondering = false;

  // ---- host doubles -------------------------------------------------------
  static final class FakeExecutor {
    boolean reject = false;
    void execute(Runnable runnable) {
      if (reject) throw new RejectedExecutionException("fixture");
      runnable.run();
    }
    boolean isShutdown() { return false; }
  }
  final FakeExecutor _engineExecutor = new FakeExecutor();
  final List<String> errors = new ArrayList<String>();
  final WeakReference<Activity> activityRef =
      new WeakReference<Activity>(new MainActivity());
  final Handler mainHandler = new Handler();
  Runnable onApplyEvalModeOptions;

  void postEngineError(String code, Throwable cause) { errors.add(code); }
  final List<String> posted = new ArrayList<String>();
  void postJsCallback(String js) { posted.add(js); }
  boolean isEnglishMode() { return false; }
  String escapeJsString(String value) { return "'" + value + "'"; }
  void stopAndWaitForBestmove(String tag) {}
  void forceFullStrength() {}
  void applyEvalModeOptions() { if (onApplyEvalModeOptions != null) onApplyEvalModeOptions.run(); }
  void restoreGameplayOptions() {}
  void applySettings() {}

@@SAFE_EXECUTE@@

@@BEGIN@@

@@END@@

@@DISPATCH@@

@@TEARDOWN@@

@@IS_ACTIVE@@

  private static int passed = 0;
  private static int failed = 0;

  private static void report(String name, boolean ok, String detail) {
    if (ok) { passed++; System.out.println("PASS " + name + " :: " + detail); }
    else { failed++; System.out.println("FAIL " + name + " :: " + detail); }
  }

  private MainActivity activity() { return (MainActivity) activityRef.get(); }

  public static void main(String[] args) {
    boolean expectOld = @@EXPECT_OLD@@;

    // --- A: a rejected BEGIN must not wipe an ACTIVE newer batch ------------
    @@CLASS@@ a = new @@CLASS@@();
    a._evalDeepBatchSeq.set(2);
    a._evalDeepBatchActiveSeq = 2;
    a._evalDeepBatchActive = true;
    a._evalDeepBatchRequested = true;
    a._evalDeepBatchRequestedSeq = 2;
    a._engineExecutor.reject = true;
    a.engineEvalDeepBeginBatch();
    if (expectOld) {
      report("baseline control: a rejected begin wipes the active batch",
             !a._evalDeepBatchActive && !a._evalDeepBatchRequested,
             "active=" + a._evalDeepBatchActive + " requested=" + a._evalDeepBatchRequested);
    } else {
      report("a rejected begin leaves the active newer batch untouched",
             a._evalDeepBatchActive && a._evalDeepBatchActiveSeq == 2,
             "active=" + a._evalDeepBatchActive + " seq=" + a._evalDeepBatchActiveSeq);
      report("a rejected begin clears only its own request",
             !a._evalDeepBatchRequested,
             "requested=" + a._evalDeepBatchRequested);
      report("a rejected begin reports exactly one BUSY error",
             a.errors.size() == 1 && "engine_busy".equals(a.errors.get(0)),
             "errors=" + a.errors);
    }

    // --- B: a rejected END must release its own batch and notify once -------
    @@CLASS@@ b = new @@CLASS@@();
    b._evalDeepBatchSeq.set(5);
    b._evalDeepBatchActiveSeq = 5;
    b._evalDeepBatchActive = true;
    b._evalOptionsApplied = true;
    b._evalDeepBatchRequested = true;
    b._engineExecutor.reject = true;
    b.engineEvalDeepEndBatch();
    if (expectOld) {
      report("baseline control: a rejected end leaves the batch active forever",
             b._evalDeepBatchActive && b.activity().endedCalls == 0,
             "active=" + b._evalDeepBatchActive + " ended=" + b.activity().endedCalls);
    } else {
      report("a rejected end releases the batch it owns",
             !b._evalDeepBatchActive && b._evalDeepBatchActiveSeq == -1
             && !b._evalOptionsApplied,
             "active=" + b._evalDeepBatchActive + " seq=" + b._evalDeepBatchActiveSeq);
      report("a rejected end dispatches onEvalDeepBatchEnded exactly once",
             b.activity().endedCalls == 1, "ended=" + b.activity().endedCalls);
      report("a rejected end reports exactly one BUSY error",
             b.errors.size() == 1, "errors=" + b.errors);
    }

    // --- C: option epoch — a stop inside the apply window -------------------
    @@CLASS@@ c = new @@CLASS@@();
    c.onApplyEvalModeOptions = new Runnable() {
      public void run() { synchronized (c._evalOptionLock) { @@EPOCH_BUMP@@ } }
    };
    c.engineEvalDeepBeginBatch();
    if (expectOld) {
      report("baseline control: the applied flag is published unconditionally",
             c._evalOptionsApplied, "applied=" + c._evalOptionsApplied);
    } else {
      report("a stop inside the apply window keeps _evalOptionsApplied false",
             !c._evalOptionsApplied, "applied=" + c._evalOptionsApplied);
    }

    @@CLASS@@ d = new @@CLASS@@();
    d.engineEvalDeepBeginBatch();
    if (expectOld) {
      report("baseline control: an undisturbed begin publishes the flag",
             d._evalOptionsApplied, "applied=" + d._evalOptionsApplied);
    } else {
      report("an undisturbed begin still publishes _evalOptionsApplied",
             d._evalOptionsApplied && d._evalDeepBatchActive,
             "applied=" + d._evalOptionsApplied + " active=" + d._evalDeepBatchActive);
    }

    // --- D: symmetric teardown --------------------------------------------
    if (!expectOld) {
      @@CLASS@@ e = new @@CLASS@@();
      e._evalDeepBatchSeq.set(9);
      e._evalDeepBatchActiveSeq = 9;
      e._evalDeepBatchActive = true;
      e._evalDeepBatchRequested = true;
      e._evalDeepBatchRequestedSeq = 9;
      e._evalOptionsApplied = true;
      e.resetEvalBatchForTeardown();
      report("teardown clears every batch flag",
             !e._evalDeepBatchActive && !e._evalDeepBatchRequested
             && !e._evalOptionsApplied && e._evalDeepBatchActiveSeq == -1
             && e._evalDeepBatchRequestedSeq == -1,
             "active=" + e._evalDeepBatchActive + " requested=" + e._evalDeepBatchRequested);
      boolean secondThrew = false;
      try { e.resetEvalBatchForTeardown(); } catch (Throwable t) { secondThrew = true; }
      report("teardown is idempotent",
             !secondThrew && !e._evalDeepBatchActive && !e.isEvalDeepBatchActive(),
             "threw=" + secondThrew);
    }

    System.out.println("@@CLASS@@: passed=" + passed + " failed=" + failed);
    if (failed != 0) throw new AssertionError("round115 batch contract failed");
  }
}
"""


def critical_section_containing(source: str, needle: str) -> str:
    """Return the innermost `synchronized (_evalOptionLock) { ... }` block that
    contains `needle`.

    Brace-aware through the SHARED scanner (string/char literals and comments are
    skipped), so a LATER critical section cannot satisfy the check, and the needle
    is re-verified inside the located block.
    """
    position = source.find(needle)
    if position < 0:
        raise AssertionError(f"needle not found: {needle}")
    opening = source.rfind("synchronized (_evalOptionLock)", 0, position)
    if opening < 0:
        raise AssertionError("needle is not inside a _evalOptionLock critical section")
    start = source.find("{", opening)
    end = _matching_brace(source, start)
    if end < 0:
        raise AssertionError("unterminated _evalOptionLock critical section")
    block = source[start : end + 1]
    if needle not in block:
        raise AssertionError("needle is outside the located critical section")
    return block


def build(class_name: str, source: str, expect_old: bool, baseline: bool) -> str:
    safe = [method(source, "private void safeExecute(Runnable r, String tag)")]
    if "private void safeExecute(Runnable r, String tag, Runnable onRejected)" in source:
        safe.append(method(source, "private void safeExecute(Runnable r, String tag, Runnable onRejected)"))
    else:
        # The fixed baseline only has the two-argument form; supply a thin
        # three-argument overload so the harness shape stays identical.
        safe.append(
            "    private void safeExecute(Runnable r, String tag, Runnable onRejected) {\n"
            "        safeExecute(r, tag);\n"
            "    }"
        )
    dispatch = ("    private void dispatchEvalDeepBatchEnded() {}"
                if baseline else
                method(source, "private void dispatchEvalDeepBatchEnded()"))
    teardown = ("    public void resetEvalBatchForTeardown() {}"
                if baseline else
                method(source, "public void resetEvalBatchForTeardown()"))
    # v1.2.4 round-117 (R117-02): the candidate advances the option epoch through
    #   an AtomicLong while the fixed baseline still carries the volatile long, so
    #   the fixture field and the simulated stop follow the source under test.
    epoch_field = ("  volatile long _evalOptionEpoch = 0;" if baseline else
                   "  final java.util.concurrent.atomic.AtomicLong _evalOptionEpoch =\n"
                   "      new java.util.concurrent.atomic.AtomicLong(0L);")
    epoch_bump = ("c._evalOptionEpoch++;" if baseline else
                  "c._evalOptionEpoch.incrementAndGet();")
    return (
        HARNESS.replace("@@CLASS@@", class_name)
        .replace("@@EPOCH_FIELD@@", epoch_field)
        .replace("@@EPOCH_BUMP@@", epoch_bump)
        .replace("@@EXPECT_OLD@@", "true" if expect_old else "false")
        .replace("@@SAFE_EXECUTE@@", "\n\n".join(safe))
        .replace("@@BEGIN@@", method(source, "public void engineEvalDeepBeginBatch()"))
        .replace("@@END@@", method(source, "public void engineEvalDeepEndBatch()"))
        .replace("@@DISPATCH@@", dispatch)
        .replace("@@TEARDOWN@@", teardown)
        .replace("@@IS_ACTIVE@@", method(source, "public boolean isEvalDeepBatchActive()"))
    )


def main() -> int:
    javac, java = toolchain()
    production = read_source(NATIVE, None)

    begin = method(production, "public void engineEvalDeepBeginBatch()")
    end = method(production, "public void engineEvalDeepEndBatch()")
    safe = method(production, "private void safeExecute(Runnable r, String tag, Runnable onRejected)")
    assert "onRejected.run()" in safe, \
        "safeExecute no longer runs the caller-supplied rejection cleanup"
    assert "_evalDeepBatchRequestedSeq == beginSeq" in begin, \
        "the begin rejection cleanup is no longer identity guarded"
    assert "endSeq == _evalDeepBatchActiveSeq" in end, \
        "the end rejection cleanup is no longer identity guarded"
    # v1.2.4 round-117 (R117-02): the epoch is an AtomicLong, so a bare "++"
    #   anywhere in production would be a lost-update regression. Assert the
    #   property, not just the text shape.
    assert "_evalOptionEpoch++" not in production, \
        "the option epoch still uses a non-atomic increment"
    assert "_evalOptionEpoch.incrementAndGet()" in production, \
        "the option epoch is no longer advanced atomically"
    # round-169 (#119): the epoch advance must live in the production engineStop()
    #   critical section, not merely somewhere in the file (teardown also advances it).
    stop = method(production, "public void engineStop()")
    assert "_evalOptionEpoch.incrementAndGet()" in stop, \
        "engineStop() no longer advances the option epoch"
    critical_section_containing(stop, "_evalOptionEpoch.incrementAndGet()")
    print("PASS engineStop advances the option epoch inside _evalOptionLock")
    assert "epochAtBegin == _evalOptionEpoch.get()" in begin, \
        "the option publish is no longer epoch guarded"
    # v1.2.4 round-117 (R117-18): the epoch comparison and the _evalOptionsApplied
    #   write must sit in the SAME _evalOptionLock critical section. A variant that
    #   keeps the comparison inside the lock and writes the flag outside it still
    #   passes the behavioural cases below, yet a stop landing between the two
    #   publishes the flag over gameplay options.
    publish = critical_section_containing(begin, "epochAtBegin == _evalOptionEpoch.get()")
    assert "_evalOptionsApplied = true;" in publish, \
        "the option publish write left the epoch-compare critical section"
    assert "public void resetEvalBatchForTeardown()" in production, \
        "the symmetric teardown entry point disappeared"
    print("PASS the production batch methods keep the identity, epoch and teardown guards")

    try:
        baseline_source = read_source(NATIVE, BASELINE_REF)
    except Exception:
        print("SKIPPED: fixed baseline " + BASELINE_REF
              + " is unavailable; the required A/B control cannot run.")
        return 78
    assert "resetEvalBatchForTeardown" not in baseline_source, \
        "the baseline already carries the round-115 teardown — pick an older fixed revision"
    print("PASS the fixed baseline predates the round-115 batch guards")

    candidate = build("BatchLifecycleHarness", production, False, False)
    control = build("BatchBaselineHarness", baseline_source, True, True)

    with tempfile.TemporaryDirectory(prefix="regalia-r115-batch-") as temp:
        root = Path(temp)
        (root / "src").mkdir()
        (root / "src" / "Log.java").write_text(LOG_STUB, encoding="utf-8")
        (root / "src" / "Fixtures.java").write_text(FIXTURES, encoding="utf-8")
        (root / "src" / "BatchLifecycleHarness.java").write_text(candidate, encoding="utf-8")
        (root / "src" / "BatchBaselineHarness.java").write_text(control, encoding="utf-8")
        classes = root / "classes"
        classes.mkdir()
        compiled = subprocess.run(
            [javac, "-encoding", "UTF-8", "-nowarn", "-d", str(classes),
             str(root / "src" / "Log.java"),
             str(root / "src" / "Fixtures.java"),
             str(root / "src" / "BatchLifecycleHarness.java"),
             str(root / "src" / "BatchBaselineHarness.java")],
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
            for name in ("BatchLifecycleHarness", "BatchBaselineHarness")
        ]
    for result in results:
        print(result.stdout, end="")
    if any(result.returncode for result in results):
        print("round115-batch-lifecycle-test: FAIL")
        return 1
    print("round115-batch-lifecycle-test: OK")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
