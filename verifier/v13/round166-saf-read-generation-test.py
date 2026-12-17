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

"""Round-166 C06b: SAF PGN read generation contract (host-Java behavior).

The production methods handlePGNImportResult / cancelPendingPgnRead /
notifyPgnReadFailed / jsRequestIdLiteral / _takePendingPgnRequestId are extracted
from SafPickerHelper.java and executed with a controllable read stub:

  * two consecutive picks: the new pick interrupts the old read, the old read
    finishes late (the stub ignores the interrupt just like a blocking provider)
    and its result is discarded by the generation guard; the new pick wins;
  * cancelPendingPgnRead interrupts the current read and bumps the generation;
  * a current failure receipt carries the request id AND its generation;
  * a stale failure after a newer pick/cancel posts no receipt at all.
"""
from pathlib import Path
import os
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[2]
PRODUCTION = ROOT / 'src/main/java/com/Regalia/SafPickerHelper.java'

failures = []


def check(ok, label):
    if ok:
        print('PASS ' + label)
    else:
        failures.append(label)
        print('FAIL ' + label)


def extract_method(text, signature):
    idx = text.find(signature)
    if idx < 0:
        raise SystemExit('FAIL method not found: ' + signature)
    start = text.rfind('\n', 0, idx) + 1
    brace = text.find('{', idx)
    depth = 0
    i = brace
    in_string = False
    in_char = False
    while i < len(text):
        c = text[i]
        if in_string:
            if c == '\\':
                i += 2
                continue
            if c == '"':
                in_string = False
        elif in_char:
            if c == '\\':
                i += 2
                continue
            if c == "'":
                in_char = False
        elif c == '/' and i + 1 < len(text) and text[i + 1] == '/':
            while i < len(text) and text[i] != '\n':
                i += 1
            continue
        elif c == '/' and i + 1 < len(text) and text[i + 1] == '*':
            i += 2
            while i + 1 < len(text) and not (text[i] == '*' and text[i + 1] == '/'):
                i += 1
            i += 1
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


source = PRODUCTION.read_text(encoding='utf-8')
for name in ('private final java.util.concurrent.atomic.AtomicLong _pgnReadGeneration',
             'private volatile Thread _pgnReadThread'):
    check(name in source, 'field present: ' + name)

handle = extract_method(source, 'public void handlePGNImportResult(final Intent data)')
cancel = extract_method(source, 'public void cancelPendingPgnRead()')
notify = extract_method(source, 'private void notifyPgnReadFailed(String requestId, long generation)')
jsid = extract_method(source, 'private static String jsRequestIdLiteral(String requestId)')
take = extract_method(source, 'private String _takePendingPgnRequestId()')
open_picker = extract_method(source, 'private void openCreateDocumentPicker(')

check('_pgnReadGeneration.incrementAndGet()' in handle and '_pgnReadGeneration.get()' in handle,
      'handlePGNImportResult bumps and checks the read generation')
check('notifyPgnReadFailed(requestId, readGeneration)' in handle,
      'failure receipt carries the read generation')
check('_pgnReadGeneration.incrementAndGet()' in cancel,
      'cancelPendingPgnRead bumps the generation so a late worker is stale')
check('onPGNFileReadFailed(" + jsRequestIdLiteral(requestId) + "," + generation' in notify,
      'notifyPgnReadFailed emits the generation as the second callback argument')
check(open_picker.count('notifyExportCancelled(') >= 4 and 'notifyExportFailure(' not in open_picker
      and 'postSettingsExportStarted(null)' not in open_picker,
      'CR#01 native refusal/launch failure paths settle through cancelled receipts for the new requestId')

HARNESS = r'''import java.io.IOException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

public final class SafReadGenerationHarness {
  private static final String TAG = "SafPickerHelper";
  private final Object _pgnRequestLock = new Object();
  private volatile String _pendingPgnRequestId = null;
  private boolean _pendingPgnRequestClaimed = false;
  private volatile Thread _pgnReadThread = null;
  private final java.util.concurrent.atomic.AtomicLong _pgnReadGeneration =
          new java.util.concurrent.atomic.AtomicLong(0);
  interface Callbacks { void postJsCallback(String js); }
  final Callbacks callbacks;
  static final class JSONObject {
    static String quote(String s) {
      return "\"" + s.replace("\\", "\\\\").replace("\"", "\\\"") + "\"";
    }
  }
  static final class Uri {}
  static final class Intent {
    final Uri uri = new Uri();
    Uri getData() { return uri; }
  }
  static final class Log {
    static int i(String t, String m) { return 0; }
    static int e(String t, String m) { return 0; }
    static int e(String t, String m, Throwable x) { return 0; }
  }

  // ---- controllable read stub -------------------------------------------
  static final Set<String> blockSet = Collections.newSetFromMap(new ConcurrentHashMap<String, Boolean>());
  static final Set<String> released = Collections.newSetFromMap(new ConcurrentHashMap<String, Boolean>());
  static final Set<String> failSet = Collections.newSetFromMap(new ConcurrentHashMap<String, Boolean>());
  static final Set<String> interruptedObserved = Collections.newSetFromMap(new ConcurrentHashMap<String, Boolean>());
  static final ConcurrentHashMap<String, String> contentByReq = new ConcurrentHashMap<String, String>();
  static final List<String> started = Collections.synchronizedList(new ArrayList<String>());
  final List<String> posted = Collections.synchronizedList(new ArrayList<String>());

  SafReadGenerationHarness() {
    callbacks = new Callbacks() {
      @Override public void postJsCallback(String js) { posted.add(js); }
    };
  }

  String readPgnFromUri(Uri uri, String requestId) throws Throwable {
    started.add(requestId);
    if (blockSet.contains(requestId)) {
      // v1.2.4 round-167 (K101/K102): `started` only proves this line ran, not that the
      //   wait loop was entered, so a cancel that lands before the first sleep was invisible.
      //   Observe the interrupt FLAG on entry and on exit as well as InterruptedException.
      boolean saw = Thread.interrupted();
      while (!released.contains(requestId)) {
        try { Thread.sleep(5L); }
        catch (InterruptedException ie) { saw = true; }
      }
      if (saw || Thread.interrupted()) interruptedObserved.add(requestId);
    }
    if (failSet.contains(requestId)) throw new IOException("fixture failure " + requestId);
    String c = contentByReq.get(requestId);
    return c == null ? "" : c;
  }
  String sanitizePgnContent(String content) { return content; }
  String encodePgnAsJson(String content, String requestId) {
    return "{\"content\":\"" + content + "\",\"requestId\":\"" + requestId + "\"}";
  }

@@HANDLE@@

@@CANCEL@@

@@TAKE@@

@@NOTIFY@@

@@JSID@@

  private static boolean waitFor(java.util.function.BooleanSupplier cond, long timeoutMs) throws Exception {
    long deadline = System.currentTimeMillis() + timeoutMs;
    while (System.currentTimeMillis() < deadline) {
      if (cond.getAsBoolean()) return true;
      Thread.sleep(5L);
    }
    return cond.getAsBoolean();
  }
  private static int passed = 0;
  private static int failed = 0;
  private static void report(String name, boolean ok, String detail) {
    if (ok) { passed++; System.out.println("PASS " + name + " :: " + detail); }
    else { failed++; System.out.println("FAIL " + name + " :: " + detail); }
  }

  public static void main(String[] args) throws Exception {
    // 1) consecutive picks: A starts and blocks; B starts, interrupts A, and wins.
    final SafReadGenerationHarness h = new SafReadGenerationHarness();
    blockSet.add("A"); blockSet.add("B"); contentByReq.put("A", "PGN_A"); contentByReq.put("B", "PGN_B");
    h._pendingPgnRequestId = "A"; h._pendingPgnRequestClaimed = false;
    h.handlePGNImportResult(new Intent());
    waitFor(() -> started.contains("A"), 2000L);
    final Thread workerA = h._pgnReadThread; // v1.2.4 round-167 (K103): keep it, a fixed sleep proves nothing
    h._pendingPgnRequestId = "B"; h._pendingPgnRequestClaimed = false;
    h.handlePGNImportResult(new Intent());
    waitFor(() -> started.contains("B"), 2000L);
    final Thread workerB = h._pgnReadThread; // v1.2.4 round-168 (C06): B is blocked until this
    //   reference is saved; an unblocked B could finish and clear _pgnReadThread first (random NPE).
    released.add("B");
    waitFor(() -> h.posted.size() >= 1, 2000L);
    released.add("A"); // A ignores the interrupt and returns late
    workerA.join(2000L);
    workerB.join(2000L);
    boolean onlyB = h.posted.size() == 1 && h.posted.get(0).contains("PGN_B")
        && h.posted.get(0).contains("\"B\"") && !h.posted.get(0).contains("PGN_A");
    report("B18 consecutive imports: the newer pick wins and the late old read is discarded",
           onlyB && interruptedObserved.contains("A") && !workerA.isAlive() && !workerB.isAlive(),
           "posted=" + h.posted + " interruptedA=" + interruptedObserved.contains("A")
           + " workerA=" + workerA.isAlive() + " workerB=" + workerB.isAlive());

    // 2) cancel interrupts the active read and invalidates its result.
    final SafReadGenerationHarness c = new SafReadGenerationHarness();
    blockSet.add("C"); contentByReq.put("C", "PGN_C");
    c._pendingPgnRequestId = "C"; c._pendingPgnRequestClaimed = false;
    c.handlePGNImportResult(new Intent());
    waitFor(() -> started.contains("C"), 2000L);
    final Thread workerC = c._pgnReadThread; // captured before cancel clears the field
    c.cancelPendingPgnRead();
    released.add("C");
    workerC.join(2000L);
    report("B18 cancelPendingPgnRead interrupts the worker and posts no success receipt",
           interruptedObserved.contains("C") && c.posted.isEmpty() && !workerC.isAlive(),
           "interrupted=" + interruptedObserved.contains("C") + " posted=" + c.posted
           + " alive=" + workerC.isAlive());

    // 3) current failure receipt carries requestId AND generation.
    final SafReadGenerationHarness f = new SafReadGenerationHarness();
    failSet.add("D");
    f._pendingPgnRequestId = "D"; f._pendingPgnRequestClaimed = false;
    f.handlePGNImportResult(new Intent());
    waitFor(() -> f.posted.size() >= 1, 2000L);
    String failJs = f.posted.isEmpty() ? "" : f.posted.get(0);
    boolean hasGen = failJs.matches(".*onPGNFileReadFailed\\(\"D\",[0-9]+\\).*");
    report("B18 failure receipt names the request and includes its generation",
           f.posted.size() == 1 && failJs.contains("onPGNFileReadFailed(\"D\",") && hasGen,
           "posted=" + f.posted);

    // 4) stale failure: E fails late after a cancel — no receipt may reach the page.
    final SafReadGenerationHarness s = new SafReadGenerationHarness();
    blockSet.add("E"); failSet.add("E");
    s._pendingPgnRequestId = "E"; s._pendingPgnRequestClaimed = false;
    s.handlePGNImportResult(new Intent());
    waitFor(() -> started.contains("E"), 2000L);
    final Thread workerE = s._pgnReadThread;
    s.cancelPendingPgnRead();
    released.add("E");
    workerE.join(2000L);
    report("B18 stale failure after cancel posts no receipt",
           s.posted.isEmpty() && !workerE.isAlive(),
           "posted=" + s.posted + " alive=" + workerE.isAlive());

    // 5) teardown drops a worker result, then a later valid pick still succeeds.
    final SafReadGenerationHarness g = new SafReadGenerationHarness();
    blockSet.add("F"); contentByReq.put("F", "PGN_F");
    g._pendingPgnRequestId = "F"; g._pendingPgnRequestClaimed = false;
    g.handlePGNImportResult(new Intent());
    waitFor(() -> started.contains("F"), 1000L);
    released.add("F");
    waitFor(() -> g.posted.size() >= 1, 1000L);
    contentByReq.put("G", "PGN_G");
    g._pendingPgnRequestId = "G"; g._pendingPgnRequestClaimed = false;
    g.handlePGNImportResult(new Intent());
    waitFor(() -> g.posted.size() >= 2, 1000L);
    report("B18 a subsequent pick after a settled read still delivers success",
           g.posted.size() == 2 && g.posted.get(1).contains("PGN_G"),
           "posted=" + g.posted);

    // 6) v1.2.4 round-168 (B06): an empty result (the NEW picker was cancelled) releases only
    //    the new slot; the earlier picked PGN read keeps running and still delivers.
    final SafReadGenerationHarness k = new SafReadGenerationHarness();
    blockSet.add("H"); contentByReq.put("H", "PGN_H");
    k._pendingPgnRequestId = "H"; k._pendingPgnRequestClaimed = false;
    k.handlePGNImportResult(new Intent());
    waitFor(() -> started.contains("H"), 2000L);
    final Thread workerH = k._pgnReadThread;
    final long genBefore = k._pgnReadGeneration.get();
    k._pendingPgnRequestId = "I"; k._pendingPgnRequestClaimed = false;
    k.handlePGNImportResult(null); // the user cancelled the new picker
    boolean stillAlive = workerH.isAlive() && k._pgnReadGeneration.get() == genBefore;
    released.add("H");
    workerH.join(2000L);
    report("B06 cancelling the new picker keeps the earlier picked PGN read alive and delivers it",
           stillAlive && k.posted.size() == 1 && k.posted.get(0).contains("PGN_H") && !workerH.isAlive(),
           "aliveAfterCancel=" + stillAlive + " gen=" + genBefore + "->" + k._pgnReadGeneration.get()
           + " posted=" + k.posted);
    System.out.println("SafReadGenerationHarness: passed=" + passed + " failed=" + failed);
    if (failed != 0) throw new AssertionError("round166 SAF read generation contract failed");
  }
}'''

harness = (HARNESS.replace('@@HANDLE@@', handle)
                  .replace('@@CANCEL@@', cancel)
                  .replace('@@TAKE@@', take)
                  .replace('@@NOTIFY@@', notify)
                  .replace('@@JSID@@', jsid))

with tempfile.TemporaryDirectory(prefix='regalia-r166-saf-gen-') as tmp:
    base = Path(tmp)
    (base / 'SafReadGenerationHarness.java').write_text(harness, encoding='utf-8')
    javac = os.path.join(os.environ.get('JAVA_HOME', ''), 'bin', 'javac')
    java = os.path.join(os.environ.get('JAVA_HOME', ''), 'bin', 'java')
    if not os.path.isfile(javac):
        javac, java = 'javac', 'java'
    comp = subprocess.run([javac, '-encoding', 'UTF-8', '-nowarn', '-d', str(base),
                           str(base / 'SafReadGenerationHarness.java')],
                          capture_output=True, text=True)
    if comp.returncode:
        print(comp.stdout)
        print(comp.stderr)
        raise SystemExit('FAIL harness did not compile')
    proc = subprocess.run([java, '-cp', str(base), 'SafReadGenerationHarness'],
                          capture_output=True, text=True, timeout=60)
    print(proc.stdout, end='')
    if proc.stderr:
        print(proc.stderr, end='')
    check(proc.returncode == 0, 'host-Java SAF read generation harness exits zero')
    for line in proc.stdout.splitlines():
        if line.startswith('PASS '):
            # Count each Java scenario as a PASS assertion for the battery.
            pass

if failures:
    raise SystemExit('round166-saf-read-generation-test: FAILED ' + ', '.join(failures))
print('round166-saf-read-generation-test: OK')
