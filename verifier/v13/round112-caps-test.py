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

"""Round-112 O-02 and O-08: the two missing size caps.

O-02  StockfishNative.saveEvalCacheSync() used to materialise the whole
      UTF-8 payload (getBytes) BEFORE comparing it with the 16 MiB cap, so
      the guard created the peak it was meant to prevent. The cheap
      length check now runs first. The test proves the ACCEPT/REJECT
      boundary did not move: the new implementation accepts exactly the
      payloads the old one accepted.

O-08  StatsActivity.loadAssetAsBase64() had no size limit at all: any
      asset was read into memory and base64-encoded (1.33x). The test
      proves the new cap refuses an oversized asset, keeps an asset of
      exactly the cap size, and leaves the segment-wise path-traversal
      guard in place.

Both production methods are EXTRACTED from the source files and compiled,
so the test runs the real code.

Run:  JAVA_HOME=<jdk> python3 verifier/v13/round112-caps-test.py
"""
from pathlib import Path
import os
import re
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[2]
STOCKFISH = ROOT / 'src/main/java/com/Regalia/StockfishNative.java'
STATS = ROOT / 'src/main/java/com/Regalia/StatsActivity.java'

for p in (STOCKFISH, STATS):
    if not p.is_file():
        raise SystemExit('FAIL production file is missing: ' + str(p))

stockfish_src = STOCKFISH.read_text(encoding='utf-8')
stats_src = STATS.read_text(encoding='utf-8')

failures = []


def check(ok, label):
    if ok:
        print('PASS ' + label)
    else:
        failures.append(label)
        print('FAIL ' + label)


def strip_comments(text):
    """Remove the // comments of a Java snippet (string-literal aware)."""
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
        out.append(c)
        i += 1
    return ''.join(out)


def extract_method(text, signature):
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


# --------------------------------------------------------------- source gates
save_eval = extract_method(strip_comments(stockfish_src), 'public boolean saveEvalCacheSync(String json)')
save_eval_code = strip_comments(save_eval)
check(save_eval_code.find('json.length() > MAX_EVAL_CACHE_WRITE_BYTES') >= 0,
      'O-02: the cheap length check is present')
# v1.2.4 round-116 (P2-32): the writer now streams bounded chunks and enforces
#   the byte cap WHILE writing, so the payload is no longer materialised at all.
#   The property — the cheap length check first, the cap still enforced, the
#   atomic publish after the checks — is unchanged; the exact getBytes() probe
#   has been replaced by the bounded streaming writer contract.
_exact = save_eval_code.find('getBytes(')
check(_exact < 0 or save_eval_code.find('json.length() > MAX_EVAL_CACHE_WRITE_BYTES') < _exact,
      'O-02: the length check runs BEFORE any UTF-8 materialisation')
check(re.search(r'AtomicFileStore\.writeUtf8\(\s*new File\(context\.getFilesDir\(\),\s*EVAL_CACHE_FILE\),\s*json,\s*MAX_EVAL_CACHE_WRITE_BYTES\s*\)', save_eval_code) is not None,
      'O-02: the byte cap is enforced by the bounded streaming writer')
check(save_eval_code.find('AtomicFileStore.writeUtf8(') > max(_exact, 0),
      'O-02: the atomic publish still happens after the checks')

# The comments are stripped BEFORE the brace matching: an apostrophe in a
# comment (for example "FileIoHelper's") would otherwise desynchronise the
# naive scanner.
load_asset = extract_method(strip_comments(stats_src), 'public String loadAssetAsBase64(String assetPath)')
check('MAX_ASSET_BASE64_BYTES' in load_asset,
      'O-08: the size cap is used')
check('MAX_ASSET_BASE64_BYTES' in load_asset,
      'O-08: the size cap is used in the extracted method')
check(load_asset.find('total + len > MAX_ASSET_BASE64_BYTES') >= 0,
      'O-08: the cap is checked before the chunk is appended')
check('seg.equals("..")' in load_asset and 'seg.equals(".")' in load_asset,
      'O-08: the segment-wise path-traversal guard is preserved')

asset_cap = re.search(r'private static final int MAX_ASSET_BASE64_BYTES = ([^;]+);', stats_src)
if not asset_cap:
    raise SystemExit('FAIL MAX_ASSET_BASE64_BYTES is not defined in StatsActivity.java')
asset_cap_expr = asset_cap.group(1).strip()
check(re.search(r'\b1024\s*\*\s*1024\b', asset_cap_expr) and not re.search(r'[2-9]\s*\*\s*1024\s*\*\s*1024|1024\s*\*\s*1024\s*\*\s*[2-9]', asset_cap_expr),
      'O-08: the cap is exactly 1 MiB (1024*1024) and not a multiple')

# v1.2.4 round-191: host-Java behaviour for StatsActivity's cancel path
#   (round-188 F01/F02 were source-regex assertions only).
stats_no_comments = strip_comments(stats_src)
cancel_method = extract_method(stats_no_comments, 'public void statsCancelPendingImports()')
eval_js_method = extract_method(stats_no_comments, 'private void evalJs(final String js)')
eval_import_method = extract_method(stats_no_comments, 'private void evalJsForImport(final String js, final int generation)')

if failures:
    raise SystemExit('round112-caps-test: source gate FAILED ' + ', '.join(failures))

# -------------------------------------------------------------- runtime gates
LOG_STUB = '''package android.util;
public final class Log {
  public static int d(String tag,String msg){return 0;}
  public static int i(String tag,String msg){return 0;}
  public static int w(String tag,String msg){System.err.println("STUB-LOG W "+tag+": "+msg);return 0;}
  public static int w(String tag,String msg,Throwable tr){System.err.println("STUB-LOG W "+tag+": "+msg);return 0;}
  public static int e(String tag,String msg){return 0;}
  public static int e(String tag,String msg,Throwable tr){return 0;}
}
'''
BASE64_STUB = '''package android.util;
public final class Base64 {
  public static final int NO_WRAP = 2;
  public static String encodeToString(byte[] input,int flags){
    return java.util.Base64.getEncoder().encodeToString(input);
  }
}
'''
ASSETS_STUB = '''package android.content.res;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;
public class AssetManager {
  public static final Map<String,byte[]> FILES = new HashMap<String,byte[]>();
  public InputStream open(String path) throws IOException {
    byte[] data=FILES.get(path);
    if(data==null) throw new IOException("asset not found: "+path);
    return new ByteArrayInputStream(data);
  }
}
'''

EVAL_HARNESS = '''package com.Regalia;
import android.util.Log;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
public final class EvalCapHarness {
  static final String TAG = "StockfishNative";
  static final long MAX_EVAL_CACHE_WRITE_BYTES = 16L * 1024 * 1024;
  static final String EVAL_CACHE_FILE = "eval_cache.json";
  static final File filesDir = new File(System.getProperty("java.io.tmpdir"), "regalia-r112-eval");
  static int writes = 0;
  static final class FakeContext {
    File getFilesDir(){ return filesDir; }
  }
  static final FakeContext context = new FakeContext();
  // The stand-in for the production atomic writer: it records the call.
  static final class AtomicFileStore {
    static void writeUtf8(File target,String content) throws Exception {
      writeUtf8(target, content, Long.MAX_VALUE);
    }
    // v1.2.4 round-116 (P2-32): the capped streaming overload. A refused
    //   payload must NOT count as a write — the production writer removes its
    //   temp file and leaves the target untouched.
    static void writeUtf8(File target,String content,long maxBytes) throws Exception {
      byte[] bytes=content.getBytes(StandardCharsets.UTF_8);
      if (bytes.length > maxBytes) throw new java.io.IOException("cap");
      writes++;
      FileOutputStream out=new FileOutputStream(target);
      try { out.write(bytes); } finally { out.close(); }
    }
  }
__METHOD__
  // The OLD implementation (round-112 baseline): the byte check only.
  static boolean oldAccept(String json){
    long bytes=json.getBytes(StandardCharsets.UTF_8).length;
    return bytes <= MAX_EVAL_CACHE_WRITE_BYTES;
  }
  public static void main(String[] args) throws Exception {
    filesDir.mkdirs();
    int cap=(int)MAX_EVAL_CACHE_WRITE_BYTES;
    // a) CJK chars: 6M UTF-16 units but 18M UTF-8 bytes -> rejected by both
    StringBuilder cjk=new StringBuilder();
    for(int i=0;i<6000000;i++) cjk.append((char)0x4E2D);
    String cjkPayload=cjk.toString();
    // b) exactly the cap in ASCII chars -> bytes == cap and length == cap: accepted
    StringBuilder ascii=new StringBuilder();
    for(int i=0;i<cap;i++) ascii.append('x');
    String asciiPayload=ascii.toString();
    // c) one char over the cap -> rejected by both (the new code refuses on
    //    the length, the old one on the byte count)
    StringBuilder over=new StringBuilder();
    for(int i=0;i<cap+1;i++) over.append('x');
    String overPayload=over.toString();
    String[] payloads={"", "x", cjkPayload, asciiPayload, overPayload};
    String[] labels={"empty","small","6M CJK chars (18M bytes)","exactly the cap in ASCII","one char over the cap"};
    for(int i=0;i<payloads.length;i++){
      String json=payloads[i];
      writes=0;
      boolean newAccept=new EvalCapHarness().saveEvalCacheSync(json);
      boolean oldAccept=oldAccept(json);
      System.out.println("CASE "+labels[i]+" newAccept="+newAccept+" oldAccept="+oldAccept
          +" writes="+writes+" len="+json.length());
      if(newAccept!=oldAccept) throw new AssertionError("accept boundary moved: "+labels[i]);
      if(!newAccept && writes!=0) throw new AssertionError("a refused payload was written: "+labels[i]);
      if(newAccept && writes!=1) throw new AssertionError("an accepted payload was not written: "+labels[i]);
    }
    System.out.println("eval-cap-checks done");
  }
  static void check(boolean ok,String label){
    if(!ok) throw new AssertionError(label);
    System.out.println("PASS "+label);
  }
}
'''
def production_eval_cap(source: str) -> str:
    """v1.2.4 round-152: read MAX_EVAL_CACHE_WRITE_BYTES from production source
    so the harness cannot drift from it."""
    marker = "MAX_EVAL_CACHE_WRITE_BYTES = "
    at = source.find(marker)
    if at < 0:
        raise AssertionError("MAX_EVAL_CACHE_WRITE_BYTES disappeared from StockfishNative")
    expr = ""
    for char in source[at + len(marker):]:
        if char == ';':
            break
        expr += char
    expr = expr.strip()
    if not expr:
        raise AssertionError("MAX_EVAL_CACHE_WRITE_BYTES has no value expression")
    return expr


eval_cap_expr = production_eval_cap(stockfish_src)
EVAL_HARNESS = EVAL_HARNESS.replace('__METHOD__', save_eval).replace(
    '16L * 1024 * 1024', eval_cap_expr)

ASSET_HARNESS = '''package com.Regalia;
import android.content.res.AssetManager;
import android.util.Log;
import java.io.File;
public final class AssetCapHarness {
  static final String TAG = "Regalia/StatsActivity";
  static final int MAX_ASSET_BASE64_BYTES = __CAP__;
  static final AssetManager assets = new AssetManager();
  AssetManager getAssets(){ return assets; }
__METHOD__
  public static void main(String[] args) throws Exception {
    if(MAX_ASSET_BASE64_BYTES!=1048576) throw new AssertionError("the asset cap must be exactly 1048576 bytes");
    byte[] small=new byte[100];
    java.util.Arrays.fill(small,(byte)65);
    AssetManager.FILES.put("small.bin",small);
    byte[] exact=new byte[MAX_ASSET_BASE64_BYTES];
    java.util.Arrays.fill(exact,(byte)66);
    AssetManager.FILES.put("exact.bin",exact);
    byte[] big=new byte[MAX_ASSET_BASE64_BYTES+1];
    java.util.Arrays.fill(big,(byte)67);
    AssetManager.FILES.put("big.bin",big);

    String smallOut=new AssetCapHarness().loadAssetAsBase64("small.bin");
    System.out.println("CASE small length="+(smallOut==null?-1:smallOut.length()));
    if(smallOut==null) throw new AssertionError("a small asset must be served");
    if(smallOut.length()!=4*((small.length+2)/3)) throw new AssertionError("bad base64 length");
    if(!new String(java.util.Base64.getDecoder().decode(smallOut)).equals(new String(small,"UTF-8")))
      throw new AssertionError("bad base64 content");

    String exactOut=new AssetCapHarness().loadAssetAsBase64("exact.bin");
    System.out.println("CASE exact length="+(exactOut==null?-1:exactOut.length()));
    if(exactOut==null) throw new AssertionError("an asset of exactly the cap must be served");

    String bigOut=new AssetCapHarness().loadAssetAsBase64("big.bin");
    System.out.println("CASE big length="+(bigOut==null?-1:bigOut.length()));
    if(bigOut!=null) throw new AssertionError("an oversized asset must be refused");

    String traversal=new AssetCapHarness().loadAssetAsBase64("../secret");
    System.out.println("CASE traversal length="+(traversal==null?-1:traversal.length()));
    if(traversal!=null) throw new AssertionError("path traversal must stay blocked");

    String dot=new AssetCapHarness().loadAssetAsBase64("./small.bin");
    System.out.println("CASE dot length="+(dot==null?-1:dot.length()));
    if(dot!=null) throw new AssertionError("a dot segment must stay blocked");

    System.out.println("asset-cap-checks done");
  }
}
'''
ASSET_HARNESS = ASSET_HARNESS.replace('__METHOD__', load_asset).replace('__CAP__', asset_cap_expr)

STATS_CANCEL_HARNESS = '''package com.Regalia;
import android.util.Log;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.atomic.AtomicInteger;

public final class StatsCancelHarness {
  static final String TAG = "StatsActivity";
  final AtomicInteger statsImportGeneration = new AtomicInteger(0);
  volatile String statsImportToken = "";
  volatile Thread _pgnReadThread = null;

  static final class WebView {
    final List<String> scripts = Collections.synchronizedList(new ArrayList<String>());
    void evaluateJavascript(String js, Object callback) { scripts.add(js); }
  }
  volatile WebView webView = new WebView();
  final List<Runnable> uiQueue = new ArrayList<Runnable>();
  volatile boolean queueUi = false;

  void runOnUiThread(Runnable r) {
    if (queueUi) { uiQueue.add(r); } else { r.run(); }
  }
  void drainUiQueue() {
    List<Runnable> copy = new ArrayList<Runnable>(uiQueue);
    uiQueue.clear();
    for (Runnable r : copy) { r.run(); }
  }

  static final class StuckRead extends Thread {
    final CountDownLatch started = new CountDownLatch(1);
    final CountDownLatch release = new CountDownLatch(1);
    volatile boolean sawInterrupt = false;
    public void run() {
      started.countDown();
      while (true) {
        try { release.await(); break; }
        catch (InterruptedException e) { sawInterrupt = true; }
      }
    }
  }

@@CANCEL@@

@@EVALJS@@

@@EVALIMPORT@@

  static boolean waitFor(java.util.function.BooleanSupplier cond, long timeoutMs) throws Exception {
    long deadline = System.currentTimeMillis() + timeoutMs;
    while (System.currentTimeMillis() < deadline) {
      if (cond.getAsBoolean()) return true;
      Thread.sleep(5L);
    }
    return cond.getAsBoolean();
  }
  static boolean mirrorScript(List<String> scripts) {
    synchronized (scripts) {
      for (String s : scripts) {
        if (s.contains("_statsSetImportToken('')")) return true;
      }
    }
    return false;
  }
  static boolean hasScript(List<String> scripts, String needle) {
    synchronized (scripts) {
      for (String s : scripts) {
        if (s.contains(needle)) return true;
      }
    }
    return false;
  }

  public static void main(String[] args) throws Exception {
    // 1) In-flight worker is interrupted by cancel; the late receipt from the
    //    superseded generation is dropped, while the new generation still delivers.
    StatsCancelHarness h = new StatsCancelHarness();
    h.statsImportGeneration.set(1);
    h.statsImportToken = "tok1";
    StuckRead worker = new StuckRead();
    h._pgnReadThread = worker;
    worker.start();
    if (!worker.started.await(2, java.util.concurrent.TimeUnit.SECONDS))
      throw new AssertionError("stuck worker did not start");
    h.statsCancelPendingImports();
    boolean sawInterrupt = waitFor(() -> worker.sawInterrupt, 2000L);
    boolean genBumped = h.statsImportGeneration.get() == 2;
    boolean tokenCleared = "".equals(h.statsImportToken);
    boolean mirrorEmitted = mirrorScript(h.webView.scripts);
    int beforeStale = h.webView.scripts.size();
    h.evalJsForImport("STALE_SUCCESS_G1", 1);
    boolean staleDropped = h.webView.scripts.size() == beforeStale
        && !hasScript(h.webView.scripts, "STALE_SUCCESS_G1");
    h.evalJsForImport("CURRENT_SUCCESS_G2", 2);
    boolean currentDelivered = hasScript(h.webView.scripts, "CURRENT_SUCCESS_G2");
    worker.release.countDown();
    worker.join(2000L);
    boolean ok1 = worker.isAlive() == false && sawInterrupt && genBumped && tokenCleared
        && mirrorEmitted && staleDropped && currentDelivered;
    if (!ok1) {
      throw new AssertionError("cancel/in-flight/late-receipt contract failed: sawInterrupt=" + sawInterrupt
          + " gen=" + h.statsImportGeneration.get() + " token=" + h.statsImportToken
          + " mirror=" + mirrorEmitted + " staleDropped=" + staleDropped
          + " current=" + currentDelivered + " scripts=" + h.webView.scripts);
    }
    System.out.println("PASS StatsCancelHarness: cancel interrupts the in-flight worker and drops the superseded success receipt");

    // 2) Failure receipts follow the same generation guard.
    int beforeFailStale = h.webView.scripts.size();
    h.evalJsForImport("STALE_FAILURE_G1", 1);
    boolean failStaleDropped = h.webView.scripts.size() == beforeFailStale
        && !hasScript(h.webView.scripts, "STALE_FAILURE_G1");
    h.evalJsForImport("CURRENT_FAILURE_G2", 2);
    boolean failCurrentDelivered = hasScript(h.webView.scripts, "CURRENT_FAILURE_G2");
    if (!failStaleDropped || !failCurrentDelivered)
      throw new AssertionError("failure receipt generation guard failed: staleDropped=" + failStaleDropped
          + " current=" + failCurrentDelivered + " scripts=" + h.webView.scripts);
    System.out.println("PASS StatsCancelHarness: a superseded failure receipt is dropped too");

    // 3) Null and already-dead worker references do not fail cancel; mirror still clears.
    StatsCancelHarness n = new StatsCancelHarness();
    n.statsImportGeneration.set(5);
    n.statsImportToken = "tok";
    n._pgnReadThread = null;
    n.statsCancelPendingImports();
    boolean nullOk = n.statsImportGeneration.get() == 6 && "".equals(n.statsImportToken)
        && mirrorScript(n.webView.scripts);
    Thread dead = new Thread(new Runnable() { public void run() { } });
    dead.start();
    dead.join(2000L);
    n.statsImportGeneration.set(7);
    n.statsImportToken = "tok2";
    n._pgnReadThread = dead;
    n.statsCancelPendingImports();
    boolean deadOk = n.statsImportGeneration.get() == 8 && "".equals(n.statsImportToken)
        && mirrorScript(n.webView.scripts);
    if (!nullOk || !deadOk)
      throw new AssertionError("null/dead worker cancel failed: nullOk=" + nullOk + " deadOk=" + deadOk
          + " gen=" + n.statsImportGeneration.get() + " token=" + n.statsImportToken);
    System.out.println("PASS StatsCancelHarness: cancel tolerates null and dead worker references");

    // 4) The generation check runs when the queued UI-thread runnable executes.
    StatsCancelHarness q = new StatsCancelHarness();
    q.queueUi = true;
    q.statsImportGeneration.set(5);
    q.evalJsForImport("STALE_QUEUED_G5", 5);
    boolean queuedNotDelivered = q.uiQueue.size() == 1 && !hasScript(q.webView.scripts, "STALE_QUEUED_G5");
    q.statsImportGeneration.set(6);
    q.drainUiQueue();
    boolean staleQueuedDropped = !hasScript(q.webView.scripts, "STALE_QUEUED_G5");
    q.evalJsForImport("FRESH_QUEUED_G6", 6);
    q.drainUiQueue();
    boolean freshQueuedDelivered = hasScript(q.webView.scripts, "FRESH_QUEUED_G6");
    q.statsImportToken = "queued-token";
    q.statsImportGeneration.set(10);
    q.evalJsForImport("QUEUED_BEFORE_CANCEL_G10", 10);
    q.statsCancelPendingImports();
    q.drainUiQueue();
    boolean cancelledQueuedDropped = q.statsImportGeneration.get() == 11
        && !hasScript(q.webView.scripts, "QUEUED_BEFORE_CANCEL_G10")
        && mirrorScript(q.webView.scripts);
    if (!queuedNotDelivered || !staleQueuedDropped || !freshQueuedDelivered || !cancelledQueuedDropped)
      throw new AssertionError("deferred UI-thread generation guard failed: queued=" + queuedNotDelivered
          + " staleDropped=" + staleQueuedDropped + " fresh=" + freshQueuedDelivered
          + " cancelledQueuedDropped=" + cancelledQueuedDropped + " scripts=" + q.webView.scripts);
    System.out.println("PASS StatsCancelHarness: the generation guard is rechecked on the UI thread at execution time");
  }
}
'''
STATS_CANCEL_HARNESS = (STATS_CANCEL_HARNESS
                        .replace('@@CANCEL@@', cancel_method)
                        .replace('@@EVALJS@@', eval_js_method)
                        .replace('@@EVALIMPORT@@', eval_import_method))

with tempfile.TemporaryDirectory(prefix='regalia-r112-caps-') as tmp:
    base = Path(tmp)
    src = base / 'src'
    classes = base / 'classes'
    for d in ('com/Regalia', 'android/util', 'android/content/res'):
        (src / d).mkdir(parents=True, exist_ok=True)
    classes.mkdir()
    (src / 'android/util/Log.java').write_text(LOG_STUB, encoding='utf-8')
    (src / 'android/util/Base64.java').write_text(BASE64_STUB, encoding='utf-8')
    (src / 'android/content/res/AssetManager.java').write_text(ASSETS_STUB, encoding='utf-8')
    (src / 'com/Regalia/EvalCapHarness.java').write_text(EVAL_HARNESS, encoding='utf-8')
    (src / 'com/Regalia/AssetCapHarness.java').write_text(ASSET_HARNESS, encoding='utf-8')
    javac = os.path.join(os.environ.get('JAVA_HOME', ''), 'bin', 'javac')
    java = os.path.join(os.environ.get('JAVA_HOME', ''), 'bin', 'java')
    if not os.path.isfile(javac):
        javac, java = 'javac', 'java'
    subprocess.run([javac, '-encoding', 'UTF-8', '-nowarn', '-d', str(classes),
                    str(src / 'android/util/Log.java'),
                    str(src / 'android/util/Base64.java'),
                    str(src / 'android/content/res/AssetManager.java'),
                    str(src / 'com/Regalia/EvalCapHarness.java')], check=True)
    subprocess.run([java, '-Xmx512m', '-cp', str(classes), 'com.Regalia.EvalCapHarness'],
                   check=True)
    subprocess.run([javac, '-encoding', 'UTF-8', '-nowarn', '-d', str(classes),
                    str(src / 'android/util/Log.java'),
                    str(src / 'android/util/Base64.java'),
                    str(src / 'android/content/res/AssetManager.java'),
                    str(src / 'com/Regalia/AssetCapHarness.java')], check=True)
    subprocess.run([java, '-Xmx512m', '-cp', str(classes), 'com.Regalia.AssetCapHarness'],
                   check=True)
    (src / 'com/Regalia/StatsCancelHarness.java').write_text(STATS_CANCEL_HARNESS, encoding='utf-8')
    subprocess.run([javac, '-encoding', 'UTF-8', '-nowarn', '-d', str(classes),
                    str(src / 'android/util/Log.java'),
                    str(src / 'com/Regalia/StatsCancelHarness.java')], check=True)
    subprocess.run([java, '-Xmx512m', '-cp', str(classes), 'com.Regalia.StatsCancelHarness'],
                   check=True)

print('round112-caps-test: OK')
