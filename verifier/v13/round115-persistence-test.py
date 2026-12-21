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

"""Round 115 P1-14 / P2-38 / P2-39: persistence contracts.

  * P1-14 flushSharedPreferencesQueue() only flushed while stockfishEngine was
         non-null, so after the fallback UI (or a failed re-creation) dropped
         the reference every later lifecycle flush became a silent no-op and
         pending SharedPreferences writes were lost on process death.
  * P2-38 the PGN cache rename used File.renameTo() with no directory fsync, so
         a crash right after the rename could lose the directory entry.
  * P2-39 a process killed mid-write left a .regalia-*.tmp behind forever: no
         startup sweep and no budget governed the residue.

Run:  JAVA_HOME=<jdk17> python3 verifier/v13/round115-persistence-test.py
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
MAIN = "src/main/java/com/Regalia/MainActivity.java"
ATOMIC = "src/main/java/com/Regalia/AtomicFileStore.java"
PGN = "src/main/java/com/Regalia/PgnCacheManager.java"
BASELINE_REF = (os.environ.get("REGALIA_R115_BASELINE")
                or os.environ.get("REGALIA_R112_BASELINE")
                or "5d2fdce4a12449397c58654e26110840ce1df01f")


def read_source(relative: str, revision: str | None) -> str:
    if revision is None:
        return (ROOT / relative).read_text(encoding="utf-8")
    return subprocess.check_output(
        ["git", "show", f"{revision}:{relative}"], cwd=ROOT, text=True
    )


def method(source: str, signature: str) -> str:
    """Return one method verbatim, skipping string/char literals and comments.

    A naive brace counter terminates early on a brace inside a literal or a
    comment, which silently truncated the extracted body.
    """
    start = source.find(signature)
    if start < 0:
        raise AssertionError(f"missing production method: {signature}")
    opening = source.find("{", start)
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
                return source[start : index + 1]
        index += 1
    raise AssertionError(f"unterminated production method: {signature}")


def toolchain() -> tuple[str, str]:
    # round-122 (R122-16): Path("") is truthy (PosixPath('.')), so the PATH
    #   fallback was dead code — judge the raw env string before building a Path.
    java_home = os.environ.get("JAVA_HOME")
    javac = Path(java_home) / "bin" / "javac" if java_home else shutil.which("javac")
    java = Path(java_home) / "bin" / "java" if java_home else shutil.which("java")
    if not javac or not java or not Path(javac).exists() or not Path(java).exists():
        raise RuntimeError("JDK 17 is required; set JAVA_HOME (no host javac found)")
    return str(javac), str(java)


LOG_STUB = """package android.util;
public final class Log {
  public static int d(String t, String m) { return 0; }
  public static int i(String t, String m) { return 0; }
  public static int w(String t, String m) { return 0; }
  public static int w(String t, String m, Throwable x) { return 0; }
  public static int e(String t, String m) { return 0; }
  public static int e(String t, String m, Throwable x) { return 0; }
}
"""

FLUSH_HARNESS = """import android.util.Log;

public final class @@CLASS@@ {
  private static final String TAG = "MainActivity";
  static final class StockfishNative {
    static StockfishNative last;
    int flushes;
    boolean persistentFlush() { flushes++; return true; }
    static StockfishNative flushInstance() { return last; }
  }
  StockfishNative stockfishEngine;

@@FLUSH@@

  private static int passed = 0;
  private static int failed = 0;

  private static void report(String name, boolean ok, String detail) {
    if (ok) { passed++; System.out.println("PASS " + name + " :: " + detail); }
    else { failed++; System.out.println("FAIL " + name + " :: " + detail); }
  }

  public static void main(String[] args) {
    boolean expectOld = @@EXPECT_OLD@@;
    @@CLASS@@ live = new @@CLASS@@();
    live.stockfishEngine = new StockfishNative();
    StockfishNative.last = live.stockfishEngine;
    live.flushSharedPreferencesQueue("pause");
    report("a live engine still flushes", live.stockfishEngine.flushes == 1,
           "flushes=" + live.stockfishEngine.flushes);

    @@CLASS@@ dropped = new @@CLASS@@();
    StockfishNative kept = new StockfishNative();
    StockfishNative.last = kept;            // the instance StockfishNative remembers
    dropped.stockfishEngine = null;         // fallback UI / failed re-creation
    dropped.flushSharedPreferencesQueue("destroy");
    if (expectOld) {
      report("baseline control: a dropped engine reference makes the flush a no-op",
             kept.flushes == 0, "flushes=" + kept.flushes);
    } else {
      report("a dropped engine reference still flushes through the remembered instance",
             kept.flushes == 1, "flushes=" + kept.flushes);
    }

    StockfishNative.last = null;
    @@CLASS@@ none = new @@CLASS@@();
    boolean threw = false;
    try { none.flushSharedPreferencesQueue("stop"); } catch (Throwable t) { threw = true; }
    report("no engine and no remembered instance is a harmless no-op", !threw, "threw=" + threw);

    System.out.println("@@CLASS@@: passed=" + passed + " failed=" + failed);
    if (failed != 0) throw new AssertionError("round115 flush contract failed");
  }
}
"""

SWEEP_HARNESS = """package com.Regalia;

import android.util.Log;
import java.io.File;
import java.io.FileOutputStream;

public final class SweepHarness {
  private static final String TAG = "AtomicFileStore";

  private static int passed = 0;
  private static int failed = 0;

  private static void report(String name, boolean ok, String detail) {
    if (ok) { passed++; System.out.println("PASS " + name + " :: " + detail); }
    else { failed++; System.out.println("FAIL " + name + " :: " + detail); }
  }

  private static File temp(File dir, String name, int bytes, long ageMs) throws Exception {
    File file = new File(dir, name);
    try (FileOutputStream out = new FileOutputStream(file)) {
      out.write(new byte[bytes]);
    }
    file.setLastModified(System.currentTimeMillis() - ageMs);
    return file;
  }

  public static void main(String[] args) throws Exception {
    File dir = new File(args[0]);
    dir.mkdirs();
    File old1 = temp(dir, ".regalia-old1.tmp", 4096, 2 * 60 * 60 * 1000L);
    File old2 = temp(dir, ".regalia-old2.tmp", 4096, 3 * 60 * 60 * 1000L);
    File fresh = temp(dir, ".regalia-fresh.tmp", 4096, 1000L);
    File other = temp(dir, "keep-me.txt", 4096, 5 * 60 * 60 * 1000L);

    // Budget large enough that nothing is removed.
    int removed = AtomicFileStoreHarness.sweepStaleTemps(
        dir, AtomicFileStoreHarness.STALE_TEMP_AGE_MS, 1024 * 1024);
    report("a residue under budget is left alone", removed == 0 && old1.exists() && old2.exists(),
           "removed=" + removed);

    // Budget forces the oldest-first drain.
    removed = AtomicFileStoreHarness.sweepStaleTemps(
        dir, AtomicFileStoreHarness.STALE_TEMP_AGE_MS, 4096);
    report("the oldest stale temp is drained first",
           removed == 1 && !old2.exists() && old1.exists(),
           "removed=" + removed + " old1=" + old1.exists() + " old2=" + old2.exists());

    // A fresh temp may belong to a live writer — never touched.
    removed = AtomicFileStoreHarness.sweepStaleTemps(
        dir, AtomicFileStoreHarness.STALE_TEMP_AGE_MS, 0);
    report("a fresh temp is never swept", fresh.exists(), "fresh=" + fresh.exists());
    report("unrelated files are never swept", other.exists(), "other=" + other.exists());
    report("the sweep removed every stale temp under a zero budget",
           !old1.exists(), "old1=" + old1.exists());

    System.out.println("SweepHarness: passed=" + passed + " failed=" + failed);
    if (failed != 0) throw new AssertionError("round115 sweep contract failed");
  }
}
"""


D2_CONTEXT_STUB = """package android.content;
import java.io.File;
public class Context {
  public File filesDir;
  public Context getApplicationContext() { return this; }
  public File getFilesDir() { return filesDir; }
}
"""
D2_ERRNO_STUB = """package android.system;
public class ErrnoException extends Exception {
  public ErrnoException(String message) { super(message); }
}
"""
D2_OSCONSTANTS_STUB = """package android.system;
public final class OsConstants { public static final int O_RDONLY = 0; }
"""
D2_OS_STUB = """package android.system;
import java.io.File;
import java.io.FileDescriptor;
import java.io.FileInputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.nio.file.StandardCopyOption;
public final class Os {
  private Os() {}
  public static FileDescriptor open(String path, int flags, int mode) throws ErrnoException {
    try { return new FileInputStream(new File(path)).getFD(); }
    catch (IOException e) { throw new ErrnoException(e.getMessage()); }
  }
  public static void fsync(FileDescriptor fd) throws ErrnoException { }
  public static void close(FileDescriptor fd) throws ErrnoException { }
  public static void rename(String oldPath, String newPath) throws ErrnoException {
    try { Files.move(Paths.get(oldPath), Paths.get(newPath), StandardCopyOption.REPLACE_EXISTING); }
    catch (IOException e) { throw new ErrnoException(e.getMessage()); }
  }
}
"""
D2_JSONARRAY_STUB = """package org.json;
import java.util.ArrayList;
import java.util.List;
public class JSONArray {
  private final List<Object> items = new ArrayList<Object>();
  public JSONArray() {}
  public JSONArray(String text) {}
  public int length() { return items.size(); }
  public JSONArray put(Object value) { items.add(value); return this; }
  public String optString(int index, String fallback) {
    return index >= 0 && index < items.size() ? String.valueOf(items.get(index)) : fallback;
  }
  public String toString() { return "[]"; }
}
"""
D2_JSONOBJECT_STUB = """package org.json;
public class JSONObject {
  public JSONObject() {}
  public JSONObject put(String key, Object value) { return this; }
  public String toString() { return "{}"; }
}
"""
D2_HARNESS = """package com.Regalia;
import android.content.Context;
import java.io.File;
public final class D2Harness {
  static int passed = 0, failed = 0;
  static void report(String label, boolean ok, String detail) {
    if (ok) { passed++; System.out.println("PASS " + label + " :: " + detail); }
    else { failed++; System.out.println("FAIL " + label + " :: " + detail); }
  }
  public static void main(String[] args) throws Exception {
    File filesDir = new File(args[0]);
    filesDir.mkdirs();
    Context ctx = new Context();
    ctx.filesDir = filesDir;
    PgnCacheManager cache = new PgnCacheManager(ctx);
    StringBuilder body = new StringBuilder();
    for (int i = 0; i < 120000; i++) body.append((char) ('a' + (i % 26)));
    String content = body.toString();
    int count = 30;
    boolean saved = true;
    for (int i = 0; i < count; i++) {
      saved &= cache.save("game-" + i, content + "-" + i);
    }
    File dir = cache.getCacheDir();
    int pgnFiles = 0;
    File[] files = dir == null ? null : dir.listFiles();
    if (files != null) for (File f : files) if (f.getName().endsWith(".pgn")) pgnFiles++;
    report("D2 saving 30 large entries keeps every PGN on disk (no eviction)",
           saved && pgnFiles == count, "saved=" + saved + " files=" + pgnFiles);
    boolean allReadable = true;
    for (int i = 0; i < count; i++) {
      String got = cache.get("game-" + i);
      allReadable &= got != null && got.equals(content + "-" + i);
    }
    PgnCacheManager reopened = new PgnCacheManager(ctx);
    boolean allAfterReopen = true;
    for (int i = 0; i < count; i++) {
      String got = reopened.get("game-" + i);
      allAfterReopen &= got != null && got.equals(content + "-" + i);
    }
    report("D2 all stored entries remain readable after a new manager instance",
           allReadable && allAfterReopen, "readable=" + allReadable + " reopened=" + allAfterReopen);
    System.out.println("D2Harness: passed=" + passed + " failed=" + failed);
    if (failed != 0) throw new AssertionError("D2 PGN cache no-eviction contract failed");
  }
}
"""


def main() -> int:
    javac, java = toolchain()
    main_source = read_source(MAIN, None)
    atomic_source = read_source(ATOMIC, None)
    pgn_source = read_source(PGN, None)

    # --- structural contracts ------------------------------------------------
    flush = method(main_source, "private void flushSharedPreferencesQueue(String reason)")
    assert "StockfishNative.flushInstance()" in flush, \
        "the flush no longer falls back to the remembered engine instance"
    assert "stockfishEngine = null;" in main_source
    # v1.2.4 round-117 (R117-17): the old conditional returned True when the
    #   method was absent or declared differently, so a missing flush call passed
    #   silently. The production declaration is `void showFallbackUI(String
    #   message)`; match it and fail when the method disappears.
    assert "void showFallbackUI(String message)" in main_source, \
        "showFallbackUI disappeared from MainActivity"
    fallback = method(main_source, "void showFallbackUI(String message)")
    assert "stockfishEngine.persistentFlush()" in fallback, \
        "showFallbackUI no longer flushes the remembered engine instance"
    # v1.2.4 round-138: persistentFlush() returns the commit result — a false is a SILENT failure
    #   on the terminal fallback screen, so the result must be checked and logged.
    assert "fallback persistentFlush reported a failed commit" in fallback, \
        "showFallbackUI no longer reports a failed commit"
    # v1.2.4 round-139j: the failure log must sit INSIDE the !persistentFlush() branch — an
    #   unconditional log would satisfy the string assertions above while reporting a failure
    #   for a SUCCESSFUL commit too.
    guard = "if (!stockfishEngine.persistentFlush()) {"
    assert guard in fallback, \
        "showFallbackUI no longer guards the failure log on the commit result"
    assert fallback.index(guard) < fallback.index("fallback persistentFlush reported a failed commit"), \
        "the failure log is not inside the !persistentFlush() branch"
    print("PASS the lifecycle flush falls back to the flush-only engine reference")

    rename = method(pgn_source, "public String renameWithStatus(String oldName, String newName)")
    assert "AtomicFileStore.fsyncDirectoryBestEffort(getCacheDir());" in rename, \
        "the PGN rename no longer fsyncs the cache directory"
    tags = method(pgn_source, "private boolean migrateTagsOnRename(File oldTags, File newTags, String oldSafe)")
    assert "AtomicFileStore.fsyncDirectoryBestEffort" in tags, \
        "the tags rename no longer fsyncs the cache directory"
    constructor = method(pgn_source, "public PgnCacheManager(Context context)")
    # v1.2.4 round-138: the sweep is PROCESS-level (AtomicFileStore.sweepStartupResidue, called by
    #   the engine constructor). A per-instance sweep here could delete a temp file an older
    #   instance in the same process is still writing.
    assert "sweepStaleTemps" not in constructor, \
        "the PGN cache must not sweep per instance — a second engine instance could delete a live temp"
    print("PASS the PGN cache fsyncs its renames and leaves the residue sweep to the process-level entry")

    # v1.2.4 round-163 (D2): the PGN cache has NO automatic total-size eviction — entries
    # are removed only by explicit user deletion; the per-file write cap stays.
    assert "evictIfNeeded" not in pgn_source, "D2: the old eviction helper must stay gone"
    assert "MAX_TOTAL" not in pgn_source and "MAX_CACHE_BYTES" not in pgn_source, \
        "D2: no total-size cap constant may reintroduce automatic eviction"
    save_m = method(pgn_source, "public boolean save(String name, String pgn)")
    assert ".delete(" not in save_m, "D2: save() must not delete cached PGN entries"
    assert "listCaches(" not in save_m, "D2: save() must not scan entries for eviction"
    print("PASS D2 PGN cache keeps no automatic total-size eviction (explicit delete only)")

    assert "static int sweepStaleTemps" in atomic_source, "the residue sweep disappeared"
    native_source = read_source("src/main/java/com/Regalia/StockfishNative.java", None)
    assert "AtomicFileStore.sweepStartupResidue" in native_source, \
        "the eval-cache path no longer sweeps crash residue"
    print("PASS AtomicFileStore exposes the residue sweep and the eval cache uses it")

    try:
        baseline_main = read_source(MAIN, BASELINE_REF)
        baseline_atomic = read_source(ATOMIC, BASELINE_REF)
    except Exception:
        print("SKIPPED: fixed baseline " + BASELINE_REF
              + " is unavailable; the required A/B control cannot run.")
        return 78
    assert "flushInstance()" not in baseline_main, \
        "the baseline already carries the remembered-instance fallback — pick an older fixed revision"
    assert "sweepStaleTemps" not in baseline_atomic, \
        "the baseline already carries the residue sweep — pick an older fixed revision"
    print("PASS the fixed baseline predates the round-115 persistence guards")

    flush_candidate = (FLUSH_HARNESS.replace("@@CLASS@@", "FlushHarness")
                       .replace("@@EXPECT_OLD@@", "false")
                       .replace("@@FLUSH@@", flush))
    flush_control = (FLUSH_HARNESS.replace("@@CLASS@@", "FlushBaselineHarness")
                     .replace("@@EXPECT_OLD@@", "true")
                     .replace("@@FLUSH@@", method(baseline_main,
                                                  "private void flushSharedPreferencesQueue(String reason)")))
    sweep = method(atomic_source, "static int sweepStaleTemps(File dir, long maxAgeMs, long maxBytes)")
    atomic_class = ("package com.Regalia;\n\nimport android.util.Log;\nimport java.io.File;\n\n"
                    "final class AtomicFileStoreHarness {\n"
                    "  private static final String TAG = \"AtomicFileStore\";\n"
                    "  static final long STALE_TEMP_AGE_MS = 60L * 60L * 1000L;\n"
                    "  static final long MAX_STALE_TEMP_BYTES = 8L * 1024L * 1024L;\n\n"
                    + sweep + "\n}\n")
    sweep_harness = SWEEP_HARNESS

    with tempfile.TemporaryDirectory(prefix="regalia-r115-persist-") as temp:
        root = Path(temp)
        (root / "src" / "android" / "util").mkdir(parents=True)
        (root / "src" / "com" / "Regalia").mkdir(parents=True)
        (root / "src" / "android" / "util" / "Log.java").write_text(LOG_STUB, encoding="utf-8")
        (root / "src" / "FlushHarness.java").write_text(flush_candidate, encoding="utf-8")
        (root / "src" / "FlushBaselineHarness.java").write_text(flush_control, encoding="utf-8")
        (root / "src" / "com" / "Regalia" / "AtomicFileStoreHarness.java").write_text(
            atomic_class, encoding="utf-8")
        (root / "src" / "com" / "Regalia" / "SweepHarness.java").write_text(sweep_harness, encoding="utf-8")
        # v1.2.4 round-163 (D2): compile the REAL PgnCacheManager + AtomicFileStore
        # against host stubs and verify no automatic eviction happens.
        for rel, text in (
            ("android/content/Context.java", D2_CONTEXT_STUB),
            ("android/system/ErrnoException.java", D2_ERRNO_STUB),
            ("android/system/OsConstants.java", D2_OSCONSTANTS_STUB),
            ("android/system/Os.java", D2_OS_STUB),
            ("org/json/JSONArray.java", D2_JSONARRAY_STUB),
            ("org/json/JSONObject.java", D2_JSONOBJECT_STUB),
            ("com/Regalia/AtomicFileStore.java", atomic_source),
            ("com/Regalia/PgnCacheManager.java", pgn_source),
            # v1.2.4 round-186 (P3-2): production PgnCacheManager logs via FileIoHelper.redactPathForLog.
            ("com/Regalia/FileIoHelper.java", "package com.Regalia; public final class FileIoHelper { public static String redactPathForLog(String raw) { return raw == null ? \"null\" : \"(stub;len=\" + raw.length() + \")\"; } }"),
            ("com/Regalia/D2Harness.java", D2_HARNESS),
        ):
            dst = root / "src" / rel
            dst.parent.mkdir(parents=True, exist_ok=True)
            dst.write_text(text, encoding="utf-8")
        classes = root / "classes"
        classes.mkdir()
        sources = sorted(str(p) for p in (root / "src").rglob("*.java"))
        compiled = subprocess.run(
            [javac, "-encoding", "UTF-8", "-nowarn", "-d", str(classes), *sources],
            text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
        )
        if compiled.returncode:
            print(compiled.stdout)
            print("FAIL the harness sources did not compile")
            return 1
        sweep_dir = root / "sweep"
        sweep_dir.mkdir()
        results = [
            subprocess.run([java, "-cp", str(classes), "FlushHarness"],
                           text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=60),
            subprocess.run([java, "-cp", str(classes), "FlushBaselineHarness"],
                           text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=60),
            subprocess.run([java, "-cp", str(classes), "com.Regalia.SweepHarness", str(sweep_dir)],
                           text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=60),
            subprocess.run([java, "-cp", str(classes), "com.Regalia.D2Harness", str(root / "pgn-dir")],
                           text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=120),
        ]
    for result in results:
        print(result.stdout, end="")
    if any(result.returncode for result in results):
        print("round115-persistence-test: FAIL")
        return 1
    print("round115-persistence-test: OK")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
