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

"""Round 115 P2-22: writeTextFile() must never throw for an unusable path.

The bridge contract of FileIoHelper.writeTextFile() is a boolean. Before
round 115 a null path escaped as a NullPointerException from `new File(path)`
in the fallback-path computation, which sat OUTSIDE the broad catch — the NPE
propagated into the JS binder thread instead of degrading to the clipboard
last resort.

This test compiles and executes the REAL production methods against host
stubs, and runs the null-path case against a FIXED baseline revision to prove
the A/B difference (the baseline must still throw). The baseline revision
defaults to the fixed pre-round-112 object the verifier_gate job already
fetches (REGALIA_R112_BASELINE) and can be overridden with
REGALIA_R115_BASELINE. When the baseline cannot be read the test exits 78
(SKIP) so a runner fails closed instead of reporting a green no-op.

Run:  JAVA_HOME=<jdk17> python3 verifier/v13/round115-fileio-null-test.py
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
HELPER = "src/main/java/com/Regalia/FileIoHelper.java"
ATOMIC = "src/main/java/com/Regalia/AtomicFileStore.java"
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


LOG_STUB = """package android.util;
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
  public static int w(String tag, String msg) { return rec("W", tag, msg); }
  public static int w(String tag, String msg, Throwable tr) { return rec("W", tag, msg); }
  public static int e(String tag, String msg) { return rec("E", tag, msg); }
  public static int e(String tag, String msg, Throwable tr) { return rec("E", tag, msg); }
}
"""

CONTEXT_STUB = """package android.content;
import java.io.File;
public class Context {
  public static final String CLIPBOARD_SERVICE = "clipboard";
  public File filesDir;
  public Object service;
  public File getFilesDir() { return filesDir; }
  public Object getSystemService(String name) { return service; }
}
"""

CLIPBOARD_STUB = """package android.content;
public class ClipboardManager {
  public static CharSequence lastText;
  public void setPrimaryClip(ClipData clip) { lastText = clip == null ? null : clip.text; }
}
"""

CLIPDATA_STUB = """package android.content;
public class ClipData {
  public final CharSequence text;
  private ClipData(CharSequence text) { this.text = text; }
  public static ClipData newPlainText(CharSequence label, CharSequence text) {
    return new ClipData(text);
  }
}
"""

ERRNO_STUB = """package android.system;
public class ErrnoException extends Exception {
  public ErrnoException(String message) { super(message); }
}
"""

OSCONSTANTS_STUB = """package android.system;
public final class OsConstants { public static final int O_RDONLY = 0; }
"""

OS_STUB = """package android.system;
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
    try {
      return new FileInputStream(new File(path)).getFD();
    } catch (IOException e) {
      throw new ErrnoException(e.getMessage());
    }
  }
  public static void fsync(FileDescriptor fd) throws ErrnoException { }
  public static void close(FileDescriptor fd) throws ErrnoException { }
  public static void rename(String oldPath, String newPath) throws ErrnoException {
    try {
      Files.move(Paths.get(oldPath), Paths.get(newPath), StandardCopyOption.REPLACE_EXISTING);
    } catch (IOException e) {
      throw new ErrnoException(e.getMessage());
    }
  }
}
"""

HARNESS_HEAD = """package com.Regalia;

import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.util.Log;

import java.io.File;
import java.io.IOException;

public final class @@CLASS@@ {
  private static final String TAG = "FileIoHelper";
  private final Context context;

  @@CLASS@@(Context context) { this.context = context; }

@@CANONICAL_TARGET@@
@@REDACT_PATH@@

@@WRITE_TEXT_FILE@@

@@WRITE_TO_FILE_INTERNAL@@

@@COPY_TO_CLIPBOARD@@

  private static String read(File file) {
    try {
      return new String(java.nio.file.Files.readAllBytes(file.toPath()),
                        java.nio.charset.StandardCharsets.UTF_8);
    } catch (Exception e) {
      return null;
    }
  }

  private static int passed = 0;
  private static int failed = 0;

  private static void report(String name, boolean ok, String detail) {
    if (ok) { passed++; System.out.println("PASS " + name + " :: " + detail); }
    else { failed++; System.out.println("FAIL " + name + " :: " + detail); }
  }

  public static void main(String[] args) throws Exception {
    File base = new File(args[0]);
    File filesDir = new File(base, "files");
    filesDir.mkdirs();
    Context ctx = new Context();
    ctx.filesDir = filesDir;
    ClipboardManager clipboard = new ClipboardManager();
    ctx.service = clipboard;
    @@CLASS@@ harness = new @@CLASS@@(ctx);

    // ---- null / empty / blank target paths -------------------------------
    String[] unusable = { null, "", "   " };
    String[] labels = { "a null path", "an empty path", "a blank path" };
    for (int i = 0; i < unusable.length; i++) {
      ClipboardManager.lastText = null;
      boolean threw = false;
      boolean result = false;
      String thrown = "";
      try {
        result = harness.writeTextFile(unusable[i], "payload-" + i);
      } catch (Throwable t) {
        threw = true;
        thrown = t.getClass().getName();
      }
      if (@@EXPECT_THROW@@) {
        if (unusable[i] == null) {
          report("baseline: a null path escapes writeTextFile as " + thrown,
                 threw && thrown.endsWith("NullPointerException"),
                 "result=" + result + " threw=" + threw + " " + thrown);
        } else {
          // The baseline never threw for empty/blank paths: it walked into the
          // app-private fallback with an empty file name. Round 115 additionally
          // normalises them to the clipboard last resort without touching disk.
          report("baseline: " + labels[i] + " does not throw (historical behaviour)",
                 !threw, "result=" + result + " threw=" + threw + " " + thrown);
        }
      } else {
        report(labels[i] + " returns false without throwing",
               !threw && !result,
               "result=" + result + " threw=" + threw + " " + thrown);
        report(labels[i] + " keeps the content on the clipboard",
               ("payload-" + i).equals(String.valueOf(ClipboardManager.lastText)),
               "clip=" + ClipboardManager.lastText);
        report(labels[i] + " creates no export file",
               !new File(filesDir, "export").exists(),
               "exportExists=" + new File(filesDir, "export").exists());
      }
    }

    if (@@EXPECT_THROW@@) {
      System.out.println("@@CLASS@@: passed=" + passed + " failed=" + failed);
      if (failed != 0) throw new AssertionError("baseline control failed");
      return;
    }

    // ---- a normal path still writes and reports true ---------------------
    File ok = new File(base, "ok.txt");
    boolean wrote = harness.writeTextFile(ok.getAbsolutePath(), "hello");
    String content = ok.isFile() ? read(ok) : null;
    report("a normal path still writes and returns true",
           wrote && "hello".equals(content),
           "result=" + wrote + " content=" + content);

    // ---- an unusable primary path falls back and reports false -----------
    File blocker = new File(base, "blocker");
    blocker.createNewFile();
    File bad = new File(blocker, "child.txt");
    ClipboardManager.lastText = null;
    boolean fallbackResult = harness.writeTextFile(bad.getAbsolutePath(), "fallback-payload");
    File fallback = new File(new File(filesDir, "export"), "child.txt");
    report("an unusable primary path falls back to filesDir/export and reports false",
           !fallbackResult && fallback.isFile()
           && "fallback-payload".equals(read(fallback)),
           "result=" + fallbackResult + " fallbackExists=" + fallback.isFile());

    // ---- a null filesDir cannot throw ------------------------------------
    Context noDir = new Context();
    noDir.filesDir = null;
    noDir.service = clipboard;
    @@CLASS@@ noDirHarness = new @@CLASS@@(noDir);
    ClipboardManager.lastText = null;
    boolean noDirThrew = false;
    boolean noDirResult = false;
    try {
      noDirResult = noDirHarness.writeTextFile(
          new File(blocker, "child2.txt").getAbsolutePath(), "no-files-dir");
    } catch (Throwable t) {
      noDirThrew = true;
    }
    report("a null filesDir cannot throw out of writeTextFile",
           !noDirThrew && !noDirResult,
           "result=" + noDirResult + " threw=" + noDirThrew);
    report("a null filesDir still keeps the content on the clipboard",
           "no-files-dir".equals(String.valueOf(ClipboardManager.lastText)),
           "clip=" + ClipboardManager.lastText);

    // ---- an unusable filesDir cannot throw either ------------------------
    Context fileDir = new Context();
    fileDir.filesDir = blocker;
    fileDir.service = clipboard;
    @@CLASS@@ fileDirHarness = new @@CLASS@@(fileDir);
    ClipboardManager.lastText = null;
    boolean fileDirThrew = false;
    boolean fileDirResult = false;
    try {
      fileDirResult = fileDirHarness.writeTextFile(
          new File(blocker, "child3.txt").getAbsolutePath(), "weird-files-dir");
    } catch (Throwable t) {
      fileDirThrew = true;
    }
    report("an unusable filesDir cannot throw out of writeTextFile",
           !fileDirThrew && !fileDirResult,
           "result=" + fileDirResult + " threw=" + fileDirThrew);

    // ---- v1.2.4 round-185 (C09): canonicalTarget refuses relative paths ----
    File cwdProbe = new File("r185-relative-probe.txt");
    if (cwdProbe.exists()) cwdProbe.delete();
    boolean relativeResult = harness.writeTextFile("r185-relative-probe.txt", "relative-payload");
    File relativeFallback = new File(new File(filesDir, "export"), "r185-relative-probe.txt");
    report("a relative target path never writes into the process CWD",
           !relativeResult && !cwdProbe.exists() && relativeFallback.isFile()
           && "relative-payload".equals(read(relativeFallback)),
           "result=" + relativeResult + " cwdExists=" + cwdProbe.exists()
           + " fallback=" + relativeFallback.isFile());

    // ---- canonicalTarget resolves dot segments before touching disk -------
    File canonBase = new File(base, "canon");
    canonBase.mkdirs();
    File unresolved = new File(canonBase, "missing/../resolved.txt");
    boolean resolved = harness.writeTextFile(unresolved.getAbsolutePath(), "canonized-payload");
    File resolvedFile = new File(canonBase, "resolved.txt");
    report("a path with a non-existent segment and .. resolves canonically",
           resolved && resolvedFile.isFile() && "canonized-payload".equals(read(resolvedFile))
           && !new File(canonBase, "missing").exists(),
           "result=" + resolved + " file=" + resolvedFile.isFile()
           + " strayDir=" + new File(canonBase, "missing").exists());

    System.out.println("@@CLASS@@: passed=" + passed + " failed=" + failed);
    if (failed != 0) throw new AssertionError("round115 FileIo contract failed");
  }
}
"""


def build_harness(class_name: str, helper_source: str, expect_throw: bool) -> str:
    canonical = ("" if expect_throw else method(
        helper_source, "private static File canonicalTarget(String path) throws IOException"))
    return (
        HARNESS_HEAD.replace("@@CLASS@@", class_name)
        .replace("@@EXPECT_THROW@@", "true" if expect_throw else "false")
        .replace("@@CANONICAL_TARGET@@", canonical)
        .replace("@@REDACT_PATH@@",
                 method(helper_source, "public static String redactPathForLog(String raw)")
                 if "public static String redactPathForLog(String raw)" in helper_source else "")
        .replace("@@WRITE_TEXT_FILE@@",
                 method(helper_source, "public boolean writeTextFile(String path, String content)"))
        .replace("@@WRITE_TO_FILE_INTERNAL@@",
                 method(helper_source,
                        "private boolean writeToFileInternal(String path, String content, String tag)"))
        .replace("@@COPY_TO_CLIPBOARD@@",
                 method(helper_source, "private void copyToClipboardAsLastResort(String content)"))
    )


def write_tree(root: Path, candidate: str, baseline: str, atomic_source: str) -> None:
    for relative, text in (
        ("android/util/Log.java", LOG_STUB),
        ("android/content/Context.java", CONTEXT_STUB),
        ("android/content/ClipboardManager.java", CLIPBOARD_STUB),
        ("android/content/ClipData.java", CLIPDATA_STUB),
        ("android/system/ErrnoException.java", ERRNO_STUB),
        ("android/system/OsConstants.java", OSCONSTANTS_STUB),
        ("android/system/Os.java", OS_STUB),
        ("com/Regalia/AtomicFileStore.java", atomic_source),
        ("com/Regalia/FileIoNullHarness.java", candidate),
        ("com/Regalia/FileIoBaselineHarness.java", baseline),
    ):
        target = root / "src" / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(text, encoding="utf-8")


def main() -> int:
    javac, java = toolchain()
    helper_source = read_source(HELPER, None)
    atomic_source = read_source(ATOMIC, None)

    # Structural guard: the production method must keep both halves of the fix.
    write_text_file = method(helper_source, "public boolean writeTextFile(String path, String content)")
    assert "path == null || path.trim().isEmpty()" in write_text_file, \
        "the null/blank guard disappeared from writeTextFile"
    assert "String fallbackPath = null;" in write_text_file, \
        "the fallback-path computation is no longer defensive"
    # v1.2.4 round-163 (C1-1): the canonical-exception fallback must stay on
    # minSdk-23 APIs — java.nio.file.Path#toPath (API 26) is forbidden there.
    # v1.2.4 round-171 (#10): check the API call itself, not one spelling of the chain
    #   (a split "path\n  .toPath()\n  .normalize()" slipped past the old substring).
    assert "toPath(" not in helper_source, \
        "C1-1: java.nio.file.Path#toPath (API 26) is not allowed (minSdk 23)"
    assert "toURI().normalize().getPath()" in write_text_file, \
        "C1-1: fallback normalization must use the java.io.File URI normalizer"
    print("PASS the production method keeps the null/blank guard and the defensive fallback path")

    try:
        baseline_source = read_source(HELPER, BASELINE_REF)
    except Exception:
        print("SKIPPED: fixed baseline " + BASELINE_REF
              + " is unavailable; the required A/B control cannot run.")
        return 78
    baseline_method = method(baseline_source, "public boolean writeTextFile(String path, String content)")
    assert "path == null || path.trim().isEmpty()" not in baseline_method, \
        "the baseline already carries the round-115 guard — pick an older fixed revision"
    print("PASS the fixed baseline predates the round-115 guard")

    candidate = build_harness("FileIoNullHarness", helper_source, False)
    baseline = build_harness("FileIoBaselineHarness", baseline_source, True)

    with tempfile.TemporaryDirectory(prefix="regalia-r115-fileio-") as temp:
        root = Path(temp)
        write_tree(root, candidate, baseline, atomic_source)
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
        results = []
        for class_name in ("FileIoNullHarness", "FileIoBaselineHarness"):
            run_dir = root / ("run-" + class_name)
            run_dir.mkdir()
            results.append(subprocess.run(
                [java, "-cp", str(classes), "com.Regalia." + class_name, str(run_dir)],
                text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=60,
                cwd=str(run_dir),
            ))
    for result in results:
        print(result.stdout, end="")
    if any(result.returncode for result in results):
        print("round115-fileio-null-test: FAIL")
        return 1
    print("round115-fileio-null-test: OK")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
