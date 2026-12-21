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

"""Round 116 P2-32: the eval-cache write streams instead of materialising the
whole UTF-8 payload, and the byte cap is enforced while writing.

The REAL AtomicFileStore methods are extracted, compiled against host stubs and
executed: a multi-byte + surrogate-pair payload round-trips byte-identically, an
over-cap payload is refused with the target untouched and no temp residue, and
the two-argument overload keeps working.

Run:  JAVA_HOME=<jdk17> python3 verifier/v13/round116-java-stream-test.py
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
ATOMIC = "src/main/java/com/Regalia/AtomicFileStore.java"
NATIVE = "src/main/java/com/Regalia/StockfishNative.java"


def read(relative: str) -> str:
    return (ROOT / relative).read_text(encoding="utf-8")


def method(source: str, signature: str) -> str:
    start = source.find(signature)
    if start < 0:
        raise AssertionError("missing production method: " + signature)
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
                return source[start:index + 1]
        index += 1
    raise AssertionError("unterminated production method: " + signature)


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
    try { return new FileInputStream(new File(path)).getFD(); }
    catch (IOException e) { throw new ErrnoException(e.getMessage()); }
  }
  public static void fsync(FileDescriptor fd) throws ErrnoException { }
  public static void close(FileDescriptor fd) throws ErrnoException { }
  public static void rename(String oldPath, String newPath) throws ErrnoException {
    try {
      Files.move(Paths.get(oldPath), Paths.get(newPath), StandardCopyOption.REPLACE_EXISTING);
    } catch (IOException e) { throw new ErrnoException(e.getMessage()); }
  }
}
"""

HARNESS = r"""package com.Regalia;

import android.system.ErrnoException;
import android.system.Os;
import android.util.Log;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Arrays;

public final class StreamHarness {
  private static final String TAG = "AtomicFileStore";
  private static int passed = 0;
  private static int failed = 0;

  private static void report(String name, boolean ok, String detail) {
    if (ok) { passed++; System.out.println("PASS " + name + " :: " + detail); }
    else { failed++; System.out.println("FAIL " + name + " :: " + detail); }
  }

  static void writeUtf8(File target, String value) throws IOException {
    AtomicFileStore.writeUtf8(target, value);
  }

  static void writeUtf8(File target, String value, long maxBytes) throws IOException {
    AtomicFileStore.writeUtf8(target, value, maxBytes);
  }

  private static int tempsIn(File dir) {
    File[] files = dir.listFiles();
    if (files == null) return 0;
    int count = 0;
    for (File file : files) {
      if (file.getName().startsWith(".regalia-") && file.getName().endsWith(".tmp")) count++;
    }
    return count;
  }

  public static void main(String[] args) throws Exception {
    File dir = new File(args[0]);
    dir.mkdirs();

    // 1. a multi-byte + surrogate-pair payload round-trips byte-identically
    StringBuilder builder = new StringBuilder();
    for (int i = 0; i < 3000; i++) {
      builder.append("评估").append(i).append('\uD83D').append('\uDE00');  // CJK + emoji pair
    }
    String payload = builder.toString();
    File target = new File(dir, "cache.json");
    StreamHarness.writeUtf8(target, payload, 8L * 1024 * 1024);
    byte[] expected = payload.getBytes(StandardCharsets.UTF_8);
    byte[] actual = Files.readAllBytes(target.toPath());
    report("a chunked multi-byte payload round-trips byte-identically",
           Arrays.equals(expected, actual),
           "bytes=" + actual.length + " expected=" + expected.length);
    report("no surrogate pair was split across chunks",
           new String(actual, StandardCharsets.UTF_8).equals(payload),
           "chars=" + payload.length());
    report("no temporary residue is left after a successful write",
           tempsIn(dir) == 0, "temps=" + tempsIn(dir));

    // 2. an over-cap payload is refused, the target keeps its old content
    File capped = new File(dir, "capped.json");
    StreamHarness.writeUtf8(capped, "OLD", 1024);
    boolean refused = false;
    try {
      StreamHarness.writeUtf8(capped, payload, 1024);
    } catch (IOException expectedRefusal) {
      refused = true;
    }
    report("an over-cap payload is refused while writing", refused, "refused=" + refused);
    report("the previous content survives a refused write",
           "OLD".equals(new String(Files.readAllBytes(capped.toPath()), StandardCharsets.UTF_8)),
           "content=" + new String(Files.readAllBytes(capped.toPath()), StandardCharsets.UTF_8));
    report("a refused write leaves no temporary residue", tempsIn(dir) == 0, "temps=" + tempsIn(dir));

    // 3. the two-argument overload still works
    File plain = new File(dir, "plain.json");
    StreamHarness.writeUtf8(plain, "plain-content");
    report("the two-argument overload still writes",
           "plain-content".equals(new String(Files.readAllBytes(plain.toPath()), StandardCharsets.UTF_8)),
           "ok");

    System.out.println("StreamHarness: passed=" + passed + " failed=" + failed);
    if (failed != 0) throw new AssertionError("round116 stream contract failed");
  }
}
"""


def main() -> int:
    javac, java = toolchain()
    atomic = read(ATOMIC)
    native = read(NATIVE)

    save = method(native, "public boolean saveEvalCacheSync(String json)")
    save_code = "\n".join(line.split("//")[0] for line in save.splitlines())
    assert "getBytes(" not in save_code, \
        "saveEvalCacheSync still materialises the whole UTF-8 payload"
    assert "MAX_EVAL_CACHE_WRITE_BYTES)" in save, \
        "saveEvalCacheSync no longer passes the byte cap to the writer"
    print("PASS saveEvalCacheSync no longer materialises the payload and passes the cap")

    three = method(atomic, "static void writeUtf8(File target, String value, long maxBytes)")
    assert "prepareUtf8(target, value, maxBytes)" in three, \
        "the single-shot writer no longer shares prepareUtf8/commit"
    streaming = method(atomic, "private static void writeTempPayload(File temp, String value, long maxBytes)")
    assert "CHUNK_CHARS" in streaming, "the streaming writer lost its chunking"
    assert "isHighSurrogate" in streaming, "the streaming writer may split a surrogate pair"
    print("PASS the streaming writer chunks and never splits a surrogate pair")

    harness = HARNESS

    with tempfile.TemporaryDirectory(prefix="regalia-r116-stream-") as temp:
        root = Path(temp)
        (root / "src" / "android" / "util").mkdir(parents=True)
        (root / "src" / "android" / "system").mkdir(parents=True)
        (root / "src" / "com" / "Regalia").mkdir(parents=True)
        (root / "src" / "android" / "util" / "Log.java").write_text(LOG_STUB, encoding="utf-8")
        (root / "src" / "android" / "system" / "ErrnoException.java").write_text(ERRNO_STUB, encoding="utf-8")
        (root / "src" / "android" / "system" / "OsConstants.java").write_text(OSCONSTANTS_STUB, encoding="utf-8")
        (root / "src" / "android" / "system" / "Os.java").write_text(OS_STUB, encoding="utf-8")
        (root / "src" / "com" / "Regalia" / "AtomicFileStore.java").write_text(atomic, encoding="utf-8")
        (root / "src" / "com" / "Regalia" / "StreamHarness.java").write_text(harness, encoding="utf-8")
        classes = root / "classes"
        classes.mkdir()
        sources = sorted(str(p) for p in (root / "src").rglob("*.java"))
        compiled = subprocess.run(
            [javac, "-encoding", "UTF-8", "-nowarn", "-d", str(classes), *sources],
            text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        if compiled.returncode:
            print(compiled.stdout)
            print("FAIL the harness sources did not compile")
            return 1
        run_dir = root / "run"
        run_dir.mkdir()
        result = subprocess.run([java, "-cp", str(classes), "com.Regalia.StreamHarness", str(run_dir)],
                                text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=120)
    print(result.stdout, end="")
    if result.returncode:
        print("round116-java-stream-test: FAIL")
        return 1
    print("round116-java-stream-test: OK")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
