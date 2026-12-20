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

"""Round-166 C06b / round-169 finding 49: SAF PGN read delivery contract (host-Java).

The production methods handlePGNImportResult / cancelPendingPgnRead /
notifyPgnReadFailed / jsRequestIdLiteral / _takePendingPgnRequestId are extracted
from SafPickerHelper.java and executed with a controllable read stub:

  * two consecutive picks BOTH deliver under their own requestId: the new pick
    neither interrupts nor invalidates the earlier read (the page stashes A and
    replays it when the replacement is invalid); A's finally keeps B's worker;
  * a replacement that fails to read, or is empty, still lets the earlier read
    deliver afterwards — only the page decides whether B is valid;
  * cancelPendingPgnRead interrupts the tracked newest worker, bumps the
    generation and suppresses the receipts of EVERY read in flight;
  * a current failure receipt carries the request id AND its generation;
  * a stale failure after cancel posts no receipt at all;
  * an empty result (the NEW picker was cancelled) keeps the earlier read alive
    (round-168 B06);
  * the request-id claim still tags a second result of a claimed slot as #stale.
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

check('_pgnReadGeneration.incrementAndGet()' not in handle and '_pgnReadGeneration.get()' in handle,
      'a new pick only reads the generation: it must not invalidate an earlier read')
check('cancelPendingPgnRead();' not in handle and 'interrupt()' not in handle,
      'a new pick neither cancels nor interrupts the earlier PGN read worker')
check('notifyPgnReadFailed(requestId, readGeneration)' in handle,
      'failure receipt carries the read generation')
check('_pgnReadGeneration.incrementAndGet()' in cancel and 'inflight.interrupt()' in cancel,
      'cancelPendingPgnRead bumps the generation and interrupts the tracked worker')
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
  // v1.2.4 round-184 (F-02): when true the injected start seam throws OutOfMemoryError
  //   before the real readWorker.start(), exercising the production catch boundary.
  static volatile boolean simulateStartOOM = false;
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

  // round-181 R4: handlePGNImportResult calls the deferred stale-grant sweep at
  // worker entry; this isolated host harness owns no SAF grants, so no-op stub.
  private void maybeReleaseStaleWriteGrants() {}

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
    // 1) round-169 (finding 49): consecutive picks BOTH deliver. Selecting B must not
    //    interrupt A or discard its receipt: the page stashes A and replays it when B
    //    turns out to be invalid. A's finally must not wipe B's worker reference.
    final SafReadGenerationHarness h = new SafReadGenerationHarness();
    blockSet.add("A"); blockSet.add("B"); contentByReq.put("A", "PGN_A"); contentByReq.put("B", "PGN_B");
    h._pendingPgnRequestId = "A"; h._pendingPgnRequestClaimed = false;
    h.handlePGNImportResult(new Intent());
    waitFor(() -> started.contains("A"), 2000L);
    final Thread workerA = h._pgnReadThread;
    h._pendingPgnRequestId = "B"; h._pendingPgnRequestClaimed = false;
    h.handlePGNImportResult(new Intent());
    waitFor(() -> started.contains("B"), 2000L);
    final Thread workerB = h._pgnReadThread;
    boolean distinctWorkers = workerA != null && workerB != null && workerA != workerB;
    released.add("A"); // A finishes while B is still reading
    workerA.join(2000L);
    boolean bRefKept = h._pgnReadThread == workerB && workerB.isAlive();
    boolean aDelivered = h.posted.size() == 1 && h.posted.get(0).contains("PGN_A")
        && h.posted.get(0).contains("\"A\"") && !interruptedObserved.contains("A");
    released.add("B");
    workerB.join(2000L);
    boolean bothDelivered = h.posted.size() == 2 && h.posted.get(1).contains("PGN_B")
        && h.posted.get(1).contains("\"B\"") && !h.posted.get(1).contains("PGN_A")
        && h._pgnReadThread == null;
    report("F49 consecutive picks both deliver under their own requestId and A is not interrupted",
           distinctWorkers && bRefKept && aDelivered && bothDelivered
           && !workerA.isAlive() && !workerB.isAlive(),
           "posted=" + h.posted + " interruptedA=" + interruptedObserved.contains("A")
           + " bRefKept=" + bRefKept + " workerA=" + workerA.isAlive()
           + " workerB=" + workerB.isAlive());

    // 2) round-169 (finding 49): a replacement that FAILS to read still leaves the earlier
    //    read deliverable. The failure receipt carries B's id (the page rolls back to A).
    final SafReadGenerationHarness bf = new SafReadGenerationHarness();
    blockSet.add("A2"); failSet.add("B2"); contentByReq.put("A2", "PGN_A2");
    bf._pendingPgnRequestId = "A2"; bf._pendingPgnRequestClaimed = false;
    bf.handlePGNImportResult(new Intent());
    waitFor(() -> started.contains("A2"), 2000L);
    final Thread workerA2 = bf._pgnReadThread;
    bf._pendingPgnRequestId = "B2"; bf._pendingPgnRequestClaimed = false;
    bf.handlePGNImportResult(new Intent());
    waitFor(() -> bf.posted.size() >= 1, 2000L);
    String bFailJs = bf.posted.isEmpty() ? "" : bf.posted.get(0);
    boolean bFailReceipt = bFailJs.contains("onPGNFileReadFailed(\"B2\",")
        && bFailJs.matches(".*onPGNFileReadFailed\\(\"B2\",[0-9]+\\).*");
    released.add("A2");
    workerA2.join(2000L);
    report("F49 a failed replacement still lets the earlier read deliver",
           bFailReceipt && bf.posted.size() == 2 && bf.posted.get(1).contains("PGN_A2")
           && bf.posted.get(1).contains("\"A2\"") && !workerA2.isAlive()
           && !interruptedObserved.contains("A2"),
           "posted=" + bf.posted + " interruptedA2=" + interruptedObserved.contains("A2"));

    // 3) round-169 (finding 49): an EMPTY replacement is delivered as a success receipt with
    //    its own id; the earlier read must still be alive and deliver afterwards (the page
    //    sees empty content, calls _pgnFileReadUnconfirmed() and replays A).
    final SafReadGenerationHarness be = new SafReadGenerationHarness();
    blockSet.add("A3"); contentByReq.put("A3", "PGN_A3"); contentByReq.put("B3", "");
    be._pendingPgnRequestId = "A3"; be._pendingPgnRequestClaimed = false;
    be.handlePGNImportResult(new Intent());
    waitFor(() -> started.contains("A3"), 2000L);
    final Thread workerA3 = be._pgnReadThread;
    be._pendingPgnRequestId = "B3"; be._pendingPgnRequestClaimed = false;
    be.handlePGNImportResult(new Intent());
    waitFor(() -> be.posted.size() >= 1, 2000L);
    boolean emptyB = be.posted.size() == 1 && be.posted.get(0).contains("\"requestId\":\"B3\"")
        && !be.posted.get(0).contains("PGN_A3");
    released.add("A3");
    workerA3.join(2000L);
    report("F49 an empty replacement does not discard the earlier read",
           emptyB && be.posted.size() == 2 && be.posted.get(1).contains("PGN_A3")
           && be.posted.get(1).contains("\"A3\"") && !workerA3.isAlive()
           && !interruptedObserved.contains("A3"),
           "posted=" + be.posted + " interruptedA3=" + interruptedObserved.contains("A3"));

    // 4) cancelPendingPgnRead still interrupts the tracked worker and invalidates its result.
    final SafReadGenerationHarness c = new SafReadGenerationHarness();
    blockSet.add("C"); contentByReq.put("C", "PGN_C");
    c._pendingPgnRequestId = "C"; c._pendingPgnRequestClaimed = false;
    c.handlePGNImportResult(new Intent());
    waitFor(() -> started.contains("C"), 2000L);
    final Thread workerC = c._pgnReadThread;
    c.cancelPendingPgnRead();
    released.add("C");
    workerC.join(2000L);
    report("B18 cancelPendingPgnRead interrupts the worker and posts no success receipt",
           interruptedObserved.contains("C") && c.posted.isEmpty() && !workerC.isAlive(),
           "interrupted=" + interruptedObserved.contains("C") + " posted=" + c.posted
           + " alive=" + workerC.isAlive());

    // 5) round-169 (finding 49): an explicit cancel invalidates EVERY read in flight, not
    //    only the newest; the tracked newest worker is also interrupted.
    final SafReadGenerationHarness mx = new SafReadGenerationHarness();
    blockSet.add("M1"); blockSet.add("M2");
    contentByReq.put("M1", "PGN_M1"); contentByReq.put("M2", "PGN_M2");
    mx._pendingPgnRequestId = "M1"; mx._pendingPgnRequestClaimed = false;
    mx.handlePGNImportResult(new Intent());
    waitFor(() -> started.contains("M1"), 2000L);
    final Thread workerM1 = mx._pgnReadThread;
    mx._pendingPgnRequestId = "M2"; mx._pendingPgnRequestClaimed = false;
    mx.handlePGNImportResult(new Intent());
    waitFor(() -> started.contains("M2"), 2000L);
    final Thread workerM2 = mx._pgnReadThread;
    mx.cancelPendingPgnRead();
    released.add("M1"); released.add("M2");
    workerM1.join(2000L);
    workerM2.join(2000L);
    report("F49 cancelPendingPgnRead invalidates all in-flight reads and interrupts the newest",
           mx.posted.isEmpty() && interruptedObserved.contains("M2")
           && !workerM1.isAlive() && !workerM2.isAlive(),
           "posted=" + mx.posted + " interruptedM2=" + interruptedObserved.contains("M2")
           + " aliveM1=" + workerM1.isAlive() + " aliveM2=" + workerM2.isAlive());

    // 6) current failure receipt carries requestId AND generation.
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

    // 7) stale failure: E fails late after a cancel — no receipt may reach the page.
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

    // 8) teardown drops a worker result, then a later valid pick still succeeds.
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

    // 9) v1.2.4 round-168 (B06): an empty result (the NEW picker was cancelled) releases only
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

    // 10) round-122 (R122-14): the request-id claim is preserved — a second result for an
    //     already claimed slot is delivered under the #stale id, never the active id.
    final SafReadGenerationHarness q = new SafReadGenerationHarness();
    contentByReq.put("Q", "PGN_Q"); contentByReq.put("Q#stale", "PGN_QS");
    q._pendingPgnRequestId = "Q"; q._pendingPgnRequestClaimed = false;
    q.handlePGNImportResult(new Intent());
    waitFor(() -> started.contains("Q"), 2000L);
    q.handlePGNImportResult(new Intent()); // slot still claimed: no new picker opened
    waitFor(() -> started.contains("Q#stale"), 2000L);
    waitFor(() -> q.posted.size() >= 2, 2000L);
    boolean sawQ = false, sawStale = false;
    for (String p : q.posted) {
      if (p.contains("\"requestId\":\"Q\"")) sawQ = true;
      if (p.contains("\"requestId\":\"Q#stale\"")) sawStale = true;
    }
    report("R122 the request-id claim tags a second result of the claimed slot as stale",
           sawQ && sawStale && started.contains("Q#stale"),
           "posted=" + q.posted + " started=" + started);

    // 11) v1.2.4 round-184 (F-02): OutOfMemoryError from Thread.start() must be caught:
    //     the worker registration is cleared and onPGNFileReadFailed(id, generation) is posted.
    final SafReadGenerationHarness oom = new SafReadGenerationHarness();
    oom._pendingPgnRequestId = "OOM"; oom._pendingPgnRequestClaimed = false;
    final long genOom = oom._pgnReadGeneration.get();
    simulateStartOOM = true;
    boolean oomThrew = false;
    try { oom.handlePGNImportResult(new Intent()); }
    catch (Throwable t) { oomThrew = true; }
    finally { simulateStartOOM = false; }
    boolean oomReceipt = oom.posted.size() == 1
        && oom.posted.get(0).contains("onPGNFileReadFailed(\"OOM\"," + genOom + ")");
    report("round-184 thread start OutOfMemoryError is caught, clears _pgnReadThread and posts the failure receipt",
           !oomThrew && oom._pgnReadThread == null && oomReceipt,
           "threw=" + oomThrew + " thread=" + oom._pgnReadThread + " posted=" + oom.posted);
    System.out.println("SafReadGenerationHarness: passed=" + passed + " failed=" + failed);
    if (failed != 0) throw new AssertionError("round166 SAF read generation contract failed");
  }
}'''

# v1.2.4 round-184 (F-02): seam at the single readWorker.start() line so the harness can
# simulate an OutOfMemoryError thrown by Thread.start() inside the production try/catch.
assert 'readWorker.start();' in handle
handle_with_seam = handle.replace('readWorker.start();',
    'if (simulateStartOOM) throw new OutOfMemoryError("simulated thread start failure"); readWorker.start();', 1)
harness = (HARNESS.replace('@@HANDLE@@', handle_with_seam)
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

# v1.2.4 round-170: the shared 10M-char / 200k-line bounded PGN reader is the
#   single cap enforcement point for BOTH SAF and stats imports. Execute the
#   production readCappedText() against scripted streams (host-Java).
FILE_IO = ROOT / 'src/main/java/com/Regalia/FileIoHelper.java'
file_io_source = FILE_IO.read_text(encoding='utf-8')
check('public static final int PGN_MAX_CHARS = 10_000_000;' in file_io_source,
      'the shared PGN import char cap is 10,000,000 characters')
check('public static final int PGN_MAX_LINES = 200_000;' in file_io_source,
      'the shared PGN import line cap is 200,000 lines')
capped_method = extract_method(file_io_source, 'public static String readCappedText(')

STUB_RESOLVER = '''package android.content;
import android.net.Uri;
import java.io.IOException;
import java.io.InputStream;
public class ContentResolver {
  public static InputStream next = null;
  public InputStream openInputStream(Uri uri) throws IOException { InputStream s = next; next = null; return s; }
}
'''
STUB_URI = '''package android.net;
public class Uri {
  public String toString() { return "fixture://uri"; }
}
'''
STUB_LOG2 = '''package android.util;
public final class Log {
  public static int w(String tag, String msg, Throwable tr) { return 0; }
}
'''
CAPPED_HARNESS = r'''package com.Regalia;
import android.content.ContentResolver;
import android.net.Uri;
import android.util.Log;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.InterruptedIOException;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;

public final class CappedReadHarness {
  private static final String TAG = "FileIoHelper";
  static int passed = 0, total = 0;
  static void check(boolean ok, String label) {
    total++;
    if (!ok) throw new AssertionError(label);
    passed++;
    System.out.println("PASS " + label);
  }
  static final class ScriptedStream extends InputStream {
    final byte[] data;
    int pos = 0;
    final String failAtEnd;
    ScriptedStream(String text, String failAtEnd) {
      this.data = text.getBytes(StandardCharsets.UTF_8);
      this.failAtEnd = failAtEnd;
    }
    void maybeFail() throws IOException {
      if ("timeout".equals(failAtEnd)) throw new SocketTimeoutException("fixture timeout");
      if ("io".equals(failAtEnd)) throw new IOException("fixture io");
    }
    public int read() throws IOException {
      if (pos >= data.length) { maybeFail(); return -1; }
      return data[pos++] & 0xff;
    }
    public int read(byte[] b, int off, int len) throws IOException {
      if (pos >= data.length) { maybeFail(); return -1; }
      int n = Math.min(len, data.length - pos);
      System.arraycopy(data, pos, b, off, n);
      pos += n;
      return n;
    }
  }
  static final Uri URI = new Uri();
  static final ContentResolver CR = new ContentResolver();
  static String read(String text, int maxChars, int maxLines, String label, String failAtEnd, boolean[] out) throws Exception {
    ContentResolver.next = text == null ? null : new ScriptedStream(text, failAtEnd);
    return readCappedText(CR, URI, maxChars, maxLines, label, out);
  }
  static boolean throwsIo(String text, int maxChars, int maxLines, String failAtEnd) throws Exception {
    try { read(text, maxChars, maxLines, "fixture", failAtEnd, null); return false; }
    catch (IOException expected) { return true; }
  }
  public static void main(String[] args) throws Exception {
    boolean nullRejected = false;
    ContentResolver.next = null;
    try { readCappedText(CR, URI, 100, 10, "fixture", null); }
    catch (IOException e) { nullRejected = e.getMessage() != null && e.getMessage().contains("openInputStream returned null"); }
    check(nullRejected, "a null input stream is rejected with an openInputStream error");
    boolean[] t1 = new boolean[1];
    check(read("abc", 3, 0, "fixture", null, t1).equals("abc") && !t1[0],
          "an exact char-cap payload is accepted without truncation");
    boolean overRejected = false;
    try { read("abcd", 3, 0, "fixture", null, null); }
    catch (IOException e) { overRejected = e.getMessage() != null && e.getMessage().contains("fixture too large (>3 chars)"); }
    check(overRejected, "one char over the char cap throws the labelled too-large error");
    boolean[] t2 = new boolean[1];
    String two = read("a\nb\nc\n", 100, 2, "fixture", null, t2);
    check(two.equals("a\nb\n") && t2[0], "the line cap stops after the capped line and reports truncation");
    boolean[] t3 = new boolean[1];
    String exact = read("a\nb", 100, 2, "fixture", null, t3);
    check(exact.equals("a\nb") && !t3[0], "a file with exactly maxLines lines is not truncated");
    boolean[] t4 = new boolean[1];
    String crlf = read("a\r\nb\r\n", 100, 2, "fixture", null, t4);
    check(crlf.equals("a\r\nb\r\n") && !t4[0], "a CRLF pair at the line cap boundary is folded and not truncated");
    boolean[] t5 = new boolean[1];
    String cappedCr = read("a\r\nb\r\n", 5, 2, "fixture", null, t5);
    check(cappedCr.equals("a\r\nb\r") && t5[0], "when the paired LF no longer fits maxChars the read stops at CR and truncates");
    boolean[] t6 = new boolean[1];
    String noLineCap = read("a\nb\nc\n", 100, 0, "fixture", null, t6);
    check(noLineCap.equals("a\nb\nc\n") && !t6[0], "maxLines <= 0 disables the line cap");
    boolean[] t7 = new boolean[1];
    String timeoutAfter = read("a\nb\n", 100, 2, "fixture", "timeout", t7);
    check(timeoutAfter.equals("a\nb\n") && t7[0], "a read timeout after the line cap keeps the prefix as truncated");
    check(throwsIo("a\n", 100, 5, "timeout"), "a read timeout before the line cap still throws");
    check(!throwsIo("a\nb\n", 100, 2, "io"), "an IO failure after the line cap is treated as truncation");
    check(throwsIo("a\n", 100, 5, "io"), "an IO failure before the line cap still throws");
    Thread.currentThread().interrupt();
    boolean interrupted = false;
    try { read("abc", 100, 10, "fixture", null, null); }
    catch (IOException e) { interrupted = e.getMessage() != null && e.getMessage().contains("read cancelled"); }
    finally { Thread.interrupted(); }
    check(interrupted, "an interrupted thread cancels the capped read");
    check(read("abc", 100, 0, "fixture", null, null).equals("abc"), "a null truncatedOut slot is tolerated");
    System.out.println("CappedReadHarness: passed=" + passed + " total=" + total);
    if (passed != total) throw new AssertionError("capped read contract failed");
  }
  @@METHOD@@
}
'''.replace('@@METHOD@@', capped_method)

with tempfile.TemporaryDirectory(prefix='regalia-r166-capped-') as tmp2:
    base2 = Path(tmp2)
    for d in ('android/content', 'android/net', 'android/util', 'com/Regalia'):
        (base2 / d).mkdir(parents=True, exist_ok=True)
    (base2 / 'android/content/ContentResolver.java').write_text(STUB_RESOLVER, encoding='utf-8')
    (base2 / 'android/net/Uri.java').write_text(STUB_URI, encoding='utf-8')
    (base2 / 'android/util/Log.java').write_text(STUB_LOG2, encoding='utf-8')
    (base2 / 'com/Regalia/CappedReadHarness.java').write_text(CAPPED_HARNESS, encoding='utf-8')
    javac = os.path.join(os.environ.get('JAVA_HOME', ''), 'bin', 'javac')
    java = os.path.join(os.environ.get('JAVA_HOME', ''), 'bin', 'java')
    if not os.path.isfile(javac):
        javac, java = 'javac', 'java'
    sources2 = [
        str(base2 / 'android/content/ContentResolver.java'),
        str(base2 / 'android/net/Uri.java'),
        str(base2 / 'android/util/Log.java'),
        str(base2 / 'com/Regalia/CappedReadHarness.java'),
    ]
    comp2 = subprocess.run([javac, '-encoding', 'UTF-8', '-nowarn', '-d', str(base2), *sources2],
                           capture_output=True, text=True)
    if comp2.returncode:
        print(comp2.stdout)
        print(comp2.stderr)
        raise SystemExit('FAIL capped-read harness did not compile')
    proc2 = subprocess.run([java, '-cp', str(base2), 'com.Regalia.CappedReadHarness'],
                           capture_output=True, text=True, timeout=60)
    print(proc2.stdout, end='')
    if proc2.stderr:
        print(proc2.stderr, end='')
    check(proc2.returncode == 0, 'host-Java capped PGN reader harness exits zero')

if failures:
    raise SystemExit('round166-saf-read-generation-test: FAILED ' + ', '.join(failures))
print('round166-saf-read-generation-test: OK')
