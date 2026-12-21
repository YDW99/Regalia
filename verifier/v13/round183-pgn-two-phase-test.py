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

"""Round-183 (R2/P1/S2): two-phase PGN cache publish oracle.

Static source assertions plus a REAL host-Java harness compiled against the
PRODUCTION PgnCacheManager.java + AtomicFileStore.java and host-only Android
stubs. It proves:

  * AtomicFileStore.prepareUtf8() writes/fsyncs a temp without publishing and
    commit()/abort() own the temp lifecycle (including cap refusal cleanup);
  * PgnCacheManager.save() encodes/writes OUTSIDE CACHE_LOCK and only checks
    orphan tags + commits under the lock: while the lock is held the old target
    is visible to get(), the temp already contains the complete new payload;
  * setTags() uses utf8ByteLength(serialized) (no byte[] allocation), prepares
    outside CACHE_LOCK and commits under it;
  * byte-cap refusal and orphan-tag refusal preserve the old PGN/tags and leave
    no `.regalia-*.tmp` residue;
  * concurrent save(X1)/save(X2) yields exactly one complete version and keeps
    the existing tags;
  * the rollback switch restores the legacy in-lock writeUtf8 path for both
    save() and setTags() without changing results.

Run:  python3 verifier/v13/round183-pgn-two-phase-test.py
"""
from __future__ import annotations

from pathlib import Path
import os
import re
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[2]
PRODUCTION = ROOT / "src/main/java/com/Regalia/PgnCacheManager.java"
ATOMIC = ROOT / "src/main/java/com/Regalia/AtomicFileStore.java"
BASELINE = ROOT / "verifier/v13/round183-performance-baseline.md"

if not __debug__:
    print("FAIL this verifier must not run under python -O")
    raise SystemExit(1)

failures: list[str] = []
passes = 0


def check(ok: bool, label: str, detail: str = "") -> None:
    global passes
    if ok:
        passes += 1
        print("PASS " + label + ((" :: " + detail) if detail else ""))
    else:
        failures.append(label)
        print("FAIL " + label + ((" :: " + detail) if detail else ""))


def method(source: str, signature: str) -> str:
    start = source.find(signature)
    if start < 0:
        return ""
    opening = source.find("{", start)
    depth = 0
    index = opening
    while index < len(source):
        char = source[index]
        if char == '"':
            index += 1
            while index < len(source) and source[index] != '"':
                if source[index] == "\\":
                    index += 1
                index += 1
        elif char == "'":
            index += 1
            while index < len(source) and source[index] != "'":
                if source[index] == "\\":
                    index += 1
                index += 1
        elif char == "/" and index + 1 < len(source) and source[index + 1] == "/":
            while index < len(source) and source[index] != "\n":
                index += 1
            continue
        elif char == "/" and index + 1 < len(source) and source[index + 1] == "*":
            index += 2
            while index + 1 < len(source) and not (source[index] == "*" and source[index + 1] == "/"):
                index += 1
            index += 1
        elif char == "{":
            depth += 1
        elif char == "}":
            depth -= 1
            if depth == 0:
                return source[start:index + 1]
        index += 1
    return ""


def toolchain() -> tuple[str, str]:
    java_home = os.environ.get("JAVA_HOME")
    javac = Path(java_home) / "bin" / "javac" if java_home else shutil.which("javac")
    java = Path(java_home) / "bin" / "java" if java_home else shutil.which("java")
    if not javac or not java or not Path(javac).exists() or not Path(java).exists():
        raise RuntimeError("JDK 17 is required for host-Java compile; set JAVA_HOME")
    return str(javac), str(java)


def static_contracts() -> None:
    atomic = ATOMIC.read_text(encoding="utf-8")
    pgn = PRODUCTION.read_text(encoding="utf-8")

    check("static final class PreparedWrite" in atomic
          and "static PreparedWrite prepareUtf8(File target, String value, long maxBytes)" in atomic
          and "void commit() throws IOException" in atomic
          and "void abort()" in atomic,
          "AtomicFileStore exposes PreparedWrite prepareUtf8/commit/abort")
    check("sTwoPhasePublishEnabled = true" in atomic
          and "isTwoPhasePublishEnabled()" in atomic
          and "setTwoPhasePublishEnabled(boolean enabled)" in atomic,
          "AtomicFileStore carries the default-on two-phase/legacy rollback switch")
    streaming = method(atomic, "private static void writeTempPayload(File temp, String value, long maxBytes)")
    check("CHUNK_CHARS" in streaming and "isHighSurrogate" in streaming
          and "stream.flush()" in streaming and "stream.getFD().sync()" in streaming,
          "prepareUtf8 streaming writer keeps 8192-char chunks, surrogate safety, flush+fsync")
    check("prepareUtf8(target, value, maxBytes)" in method(atomic, "static void writeUtf8(File target, String value, long maxBytes)"),
          "single-shot writeUtf8 delegates to prepareUtf8/commit")

    save_m = method(pgn, "public boolean save(String name, String pgn)")
    prepare_at = save_m.find("prepareUtf8(file, pgn")
    lock_at = save_m.find("synchronized (CACHE_LOCK)", prepare_at if prepare_at >= 0 else 0)
    commit_at = save_m.find("prepared.commit()", lock_at if lock_at >= 0 else 0)
    check(prepare_at >= 0 and lock_at > prepare_at and commit_at > lock_at,
          "save() prepares outside CACHE_LOCK and commits inside the lock",
          f"prepare={prepare_at} lock={lock_at} commit={commit_at}")
    check("AtomicFileStore.writeUtf8(file, pgn" not in save_m,
          "two-phase save() does not call the in-lock writeUtf8 path")
    check("utf8ByteLength(pgn)" not in save_m,
          "two-phase save() no longer scans UTF-8 bytes before writing")
    check("if (prepared != null) prepared.abort()" in save_m,
          "save() aborts an uncommitted prepared temp in finally")

    legacy_m = method(pgn, "private boolean saveLegacy(File file, String safe, String pgn)")
    legacy_lock = legacy_m.find("synchronized (CACHE_LOCK)")
    legacy_write = legacy_m.find("AtomicFileStore.writeUtf8(file, pgn, MAX_PGN_WRITE_BYTES)")
    check(legacy_lock >= 0 and legacy_write > legacy_lock,
          "rollback helper keeps the legacy in-lock AtomicFileStore.writeUtf8 call")
    check("utf8ByteLength(pgn)" in legacy_m[:legacy_lock] if legacy_lock > 0 else False,
          "rollback helper keeps the legacy byte pre-check before its lock")

    set_m = method(pgn, "public boolean setTags(String name, String tagsJson)")
    check("long serializedBytes = utf8ByteLength(serialized);" in set_m
          and "serialized.getBytes" not in set_m
          and "StandardCharsets.UTF_8" not in set_m,
          "S2 setTags() uses shared utf8ByteLength without a byte[] copy")
    tag_prepare = set_m.find("prepareUtf8(tagsFile, serialized")
    tag_lock = set_m.find("synchronized (CACHE_LOCK)", tag_prepare if tag_prepare >= 0 else 0)
    tag_commit = set_m.find("prepared.commit()", tag_lock if tag_lock >= 0 else 0)
    check(tag_prepare >= 0 and tag_lock > tag_prepare and tag_commit > tag_lock,
          "setTags() prepares outside CACHE_LOCK and commits inside the lock",
          f"prepare={tag_prepare} lock={tag_lock} commit={tag_commit}")
    legacy_tag_write = set_m.find("AtomicFileStore.writeUtf8(tagsFile, serialized, MAX_TAGS_FILE_BYTES)")
    legacy_tag_lock = set_m.rfind("synchronized (CACHE_LOCK)", 0, legacy_tag_write) if legacy_tag_write >= 0 else -1
    check(legacy_tag_write >= 0 and legacy_tag_lock >= 0,
          "setTags() keeps the legacy in-lock writeUtf8 rollback branch")
    check("if (prepared != null) prepared.abort()" in set_m,
          "setTags() aborts an uncommitted prepared temp in finally")

    baseline = BASELINE.read_text(encoding="utf-8") if BASELINE.is_file() else ""
    required_baseline = (
        "EVIDENCE_REQUIRED", "1 MB", "8 MB", "24 MB", "save()",
        "listCaches()", "p95", "峰值分配", "listCaches() 等待不随 save() 耗时线性增长",
    )
    check(bool(baseline) and all(token in baseline for token in required_baseline),
          "R2 performance baseline document freezes EVIDENCE_REQUIRED and the A/B plan")
    check("提升" not in baseline or "不写" in baseline or "不得写" in baseline or "承诺" in baseline,
          "performance baseline does not claim unmeasured speedup numbers")


STUB_CONTEXT = """package android.content;
import java.io.File;
public class Context {
  public static final int MODE_PRIVATE = 0;
  private final File filesDir;
  public Context(File filesDir){this.filesDir=filesDir;}
  public Context getApplicationContext(){return this;}
  public File getFilesDir(){return filesDir;}
}
"""

STUB_LOG = """package android.util;
public final class Log {
  public static int d(String t,String m){return 0;}
  public static int i(String t,String m){return 0;}
  public static int w(String t,String m){return 0;}
  public static int w(String t,String m,Throwable x){return 0;}
  public static int e(String t,String m){return 0;}
  public static int e(String t,String m,Throwable x){return 0;}
}
"""

STUB_OS = """package android.system;
import java.io.File;
import java.io.FileDescriptor;
import java.io.IOException;
public final class Os {
  public static void rename(String oldPath,String newPath) throws ErrnoException {
    try{
      java.nio.file.Files.move(new File(oldPath).toPath(),new File(newPath).toPath(),
          java.nio.file.StandardCopyOption.ATOMIC_MOVE,
          java.nio.file.StandardCopyOption.REPLACE_EXISTING);
    } catch(IOException e){ throw new ErrnoException(e.toString(),1); }
  }
  public static FileDescriptor open(String path,int flags,int mode) throws ErrnoException {
    throw new ErrnoException("host stub: directory fsync unsupported",1);
  }
  public static void fsync(FileDescriptor fd) throws ErrnoException {}
  public static void close(FileDescriptor fd) throws ErrnoException {}
}
"""

STUB_OSCONSTANTS = """package android.system;
public final class OsConstants { public static final int O_RDONLY = 0; }
"""

STUB_ERRNO = """package android.system;
public class ErrnoException extends Exception {
  public ErrnoException(String message,int errno){super(message);}
}
"""

STUB_JSONARRAY = """package org.json;
import java.util.ArrayList;
import java.util.List;
public class JSONArray {
  private final List<Object> items = new ArrayList<Object>();
  public JSONArray(){}
  public JSONArray(String source) throws JSONException {
    if(source==null) throw new JSONException("null source");
    Parser p=new Parser(source);
    p.skipWs();
    if(p.peek()!=91) throw new JSONException("not an array");
    p.pos++;
    p.skipWs();
    if(p.peek()==93){p.pos++;return;}
    while(true){
      items.add(p.readValue());
      p.skipWs();
      char c=p.next();
      if(c==93) return;
      if(c!=44) throw new JSONException("expected comma or bracket");
    }
  }
  public JSONArray put(Object value){items.add(value);return this;}
  public int length(){return items.size();}
  public Object opt(int i){return (i>=0&&i<items.size())?items.get(i):null;}
  public String optString(int i,String fallback){Object o=opt(i);return o==null?fallback:String.valueOf(o);}
  public String toString(){
    StringBuilder sb=new StringBuilder("[");
    for(int i=0;i<items.size();i++){
      if(i>0) sb.append(",");
      sb.append(JSONObject.quote(String.valueOf(items.get(i))));
    }
    return sb.append("]").toString();
  }
  static final class Parser {
    final String s; int pos;
    Parser(String s){this.s=s;}
    char peek(){return pos<s.length()?s.charAt(pos):(char)0;}
    char next(){return s.charAt(pos++);}
    void skipWs(){while(pos<s.length()&&Character.isWhitespace(s.charAt(pos))) pos++;}
    Object readValue(){
      skipWs();
      char c=peek();
      if(c==34) return readString();
      int start=pos;
      while(pos<s.length()&&",]".indexOf(s.charAt(pos))<0) pos++;
      String token=s.substring(start,pos).trim();
      if("true".equals(token)) return Boolean.TRUE;
      if("false".equals(token)) return Boolean.FALSE;
      if("null".equals(token)) return null;
      try{return Long.valueOf(token);}catch(NumberFormatException e){return token;}
    }
    String readString(){
      StringBuilder sb=new StringBuilder();
      next();
      while(true){
        char c=next();
        if(c==34) return sb.toString();
        if(c==92){
          char esc=next();
          if(esc=='n') sb.append(10);
          else if(esc=='t') sb.append(9);
          else if(esc=='r') sb.append(13);
          else if(esc=='b') sb.append(8);
          else if(esc=='f') sb.append(12);
          else if(esc=='u'){sb.append((char)Integer.parseInt(s.substring(pos,pos+4),16));pos+=4;}
          else sb.append(esc);
        } else sb.append(c);
      }
    }
  }
}
"""

STUB_JSONOBJECT = """package org.json;
import java.util.LinkedHashMap;
import java.util.Map;
public class JSONObject {
  private final Map<String,Object> values = new LinkedHashMap<String,Object>();
  public JSONObject(){}
  public JSONObject put(String key,Object value) throws JSONException {values.put(key,value);return this;}
  public Object opt(String key){return values.get(key);}
  public String toString(){
    StringBuilder sb=new StringBuilder("{");
    boolean first=true;
    for(Map.Entry<String,Object> e:values.entrySet()){
      if(!first) sb.append(",");
      first=false;
      sb.append(quote(e.getKey())).append(":").append(quote(String.valueOf(e.getValue())));
    }
    return sb.append("}").toString();
  }
  public static String quote(String data){
    if(data==null) return new String(new char[]{34,34});
    StringBuilder sb=new StringBuilder();
    sb.append((char)34);
    for(int i=0;i<data.length();i++){
      char c=data.charAt(i);
      if(c==34||c==92){sb.append((char)92).append(c);}
      else if(c==10){sb.append((char)92).append('n');}
      else if(c==13){sb.append((char)92).append('r');}
      else if(c==9){sb.append((char)92).append('t');}
      else if(c<32){
        sb.append((char)92).append('u');
        String h=Integer.toHexString(c);
        while(h.length()<4) h="0"+h;
        sb.append(h);
      } else sb.append(c);
    }
    sb.append((char)34);
    return sb.toString();
  }
}
"""

STUB_JSONEX = """package org.json;
public class JSONException extends Exception {
  public JSONException(String message){super(message);}
}
"""

HARNESS = r'''package com.Regalia;

import android.content.Context;
import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;

public final class PgnTwoPhaseHarness {
  static int passed = 0;
  static final char Q = (char) 34;
  static final long MB = 1024L * 1024L;

  static void check(boolean ok, String label) {
    if (!ok) throw new AssertionError(label);
    passed++;
    System.out.println("PASS " + label);
  }

  static String tags(String... names) {
    StringBuilder sb = new StringBuilder("[");
    for (int i = 0; i < names.length; i++) {
      if (i > 0) sb.append(',');
      sb.append(Q).append(names[i]).append(Q);
    }
    return sb.append(']').toString();
  }

  static String read(File f) {
    try { return new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8); }
    catch (Exception e) { return null; }
  }

  static void write(File f, String text) {
    try { Files.write(f.toPath(), text.getBytes(StandardCharsets.UTF_8)); }
    catch (Exception e) { throw new RuntimeException(e); }
  }

  static List<File> temps(File dir) {
    List<File> found = new ArrayList<File>();
    File[] files = dir.listFiles();
    if (files == null) return found;
    for (File f : files) {
      String name = f.getName();
      if (name.startsWith(".regalia-") && name.endsWith(".tmp")) found.add(f);
    }
    return found;
  }

  static File singleTemp(File dir) {
    List<File> list = temps(dir);
    if (list.size() != 1) throw new AssertionError("expected 1 temp, got " + list.size());
    return list.get(0);
  }

  static void awaitBlockedWithTemps(Thread t, File dir, int expectedTemps, String label)
      throws Exception {
    long deadline = System.nanoTime() + 8000L * 1000000L;
    while (System.nanoTime() < deadline) {
      if (t.getState() == Thread.State.BLOCKED && temps(dir).size() == expectedTemps) return;
      if (t.getState() == Thread.State.TERMINATED) break;
      Thread.sleep(5L);
    }
    throw new AssertionError(label + " state=" + t.getState()
        + " temps=" + temps(dir).size() + " expected=" + expectedTemps);
  }

  static Object cacheLock() throws Exception {
    java.lang.reflect.Field lockField = PgnCacheManager.class.getDeclaredField("CACHE_LOCK");
    lockField.setAccessible(true);
    return lockField.get(null);
  }

  public static void main(String[] args) throws Exception {
    File root = new File(args[0]);
    File files = new File(root, "files");
    File cache = new File(files, "pgn_cache");
    if (!cache.mkdirs()) throw new IllegalStateException("cache mkdir failed");
    Context ctx = new Context(files);
    PgnCacheManager mgr = new PgnCacheManager(ctx);

    check(AtomicFileStore.isTwoPhasePublishEnabled(), "two-phase publish is enabled by default");

    // ---- A. AtomicFileStore PreparedWrite lifecycle --------------------------
    File direct = new File(cache, "direct.bin");
    AtomicFileStore.writeUtf8(direct, "old");
    AtomicFileStore.PreparedWrite p1 =
        AtomicFileStore.prepareUtf8(direct, "new-one", 1024L);
    check("old".equals(read(direct)),
        "A1 prepare does not publish the new target before commit");
    check(p1.getTempFile().isFile() && "new-one".equals(read(p1.getTempFile())),
        "A2 prepared temp already contains complete new bytes");
    p1.commit();
    check("new-one".equals(read(direct)), "A3 commit publishes the prepared bytes");
    check(!p1.getTempFile().exists() && temps(cache).isEmpty(), "A4 commit consumes the temp");
    p1.abort();
    check("new-one".equals(read(direct)), "A5 abort after commit is a no-op");

    AtomicFileStore.PreparedWrite p2 =
        AtomicFileStore.prepareUtf8(direct, "never-published", 1024L);
    p2.abort();
    check("new-one".equals(read(direct)) && !p2.getTempFile().exists() && temps(cache).isEmpty(),
        "A6 abort deletes temp and preserves target");
    boolean abortedCommitRejected = false;
    try { p2.commit(); } catch (IOException expected) { abortedCommitRejected = true; }
    check(abortedCommitRejected, "A7 commit after abort is rejected");

    boolean capRejected = false;
    try { AtomicFileStore.prepareUtf8(direct, "数据数据", 5L); }
    catch (IOException expected) { capRejected = true; }
    check(capRejected && "new-one".equals(read(direct)) && temps(cache).isEmpty(),
        "A8 prepare cap refusal leaves target and directory clean");

    // ---- B. save(): prepare outside CACHE_LOCK, old target visible -----------
    check(mgr.save("game", "old-content"), "B1 initial save");
    check(mgr.setTags("game", tags("keep")), "B2 initial setTags");
    final Object lock = cacheLock();
    final String newPayload = "new-内容-" + "x".repeat(200000) + "-tail";
    final AtomicBoolean saveResult = new AtomicBoolean(false);
    Thread writer = new Thread(new Runnable() {
      public void run() { saveResult.set(mgr.save("game", newPayload)); }
    });
    synchronized (lock) {
      writer.start();
      awaitBlockedWithTemps(writer, cache, 1, "save prepare outside CACHE_LOCK");
      check("old-content".equals(mgr.get("game")),
          "B3 get() still sees the old PGN while save waits on CACHE_LOCK");
      File temp = singleTemp(cache);
      check(newPayload.equals(read(temp)),
          "B4 temp holds the complete new PGN before save takes CACHE_LOCK");
    }
    writer.join(8000L);
    check(saveResult.get() && newPayload.equals(mgr.get("game")),
        "B5 save commits the new PGN after the lock is released");
    check(tags("keep").equals(mgr.getTags("game")) && temps(cache).isEmpty(),
        "B6 overwrite keeps tags and leaves no temp");

    // ---- C. setTags(): prepare outside CACHE_LOCK ----------------------------
    final String newTags = tags("fresh");
    final AtomicBoolean tagResult = new AtomicBoolean(false);
    Thread tagWriter = new Thread(new Runnable() {
      public void run() { tagResult.set(mgr.setTags("game", newTags)); }
    });
    synchronized (lock) {
      tagWriter.start();
      awaitBlockedWithTemps(tagWriter, cache, 1, "setTags prepare outside CACHE_LOCK");
      check(tags("keep").equals(mgr.getTags("game")),
          "C1 getTags() still sees old tags while setTags waits on CACHE_LOCK");
      check(newTags.equals(read(singleTemp(cache))),
          "C2 tag temp holds the serialized array before setTags takes CACHE_LOCK");
    }
    tagWriter.join(8000L);
    check(tagResult.get() && newTags.equals(mgr.getTags("game")) && temps(cache).isEmpty(),
        "C3 setTags commits new tags and leaves no temp");

    check(mgr.setTags("game", "[]") && "[]".equals(mgr.getTags("game")),
        "C4 empty tag array still clears the sidecar");
    check(mgr.setTags("game", tags("capkeep")), "C5 restore tags for cap oracle");

    // ---- D. orphan-tag invariant + byte cap ----------------------------------
    File orphan = new File(cache, "orphan.tags.json");
    if (!orphan.mkdirs() || !new File(orphan, "blocker.txt").createNewFile()) {
      throw new IllegalStateException("orphan fixture failed");
    }
    write(new File(orphan, "blocker.txt"), "x");
    check(!mgr.save("orphan", "refused-new"),
        "D1 save refuses an undeletable orphan-tag name");
    check(orphan.isDirectory() && !new File(cache, "orphan.pgn").exists() && temps(cache).isEmpty(),
        "D2 orphan refusal leaves no pgn and aborts its temp");

    File removable = new File(cache, "reuse.tags.json");
    write(removable, tags("stale"));
    check(mgr.save("reuse", "fresh") && !removable.exists()
        && "fresh".equals(mgr.get("reuse")) && temps(cache).isEmpty(),
        "D3 save removes a removable orphan after preparing and commits");

    check(mgr.save("game", "old-for-cap") && mgr.setTags("game", tags("capkeep")),
        "D4 seed old PGN/tags for byte-cap oracle");
    String byteOver = "中".repeat((int) ((32L * 1024L * 1024L) / 3L) + 2);
    check(!mgr.save("game", byteOver),
        "D5 two-phase save refuses a multi-byte payload over the 32 MiB byte cap");
    check("old-for-cap".equals(mgr.get("game"))
        && tags("capkeep").equals(mgr.getTags("game")) && temps(cache).isEmpty(),
        "D6 byte-cap refusal preserves old PGN/tags and cleans the temp");
    File orphanCap = new File(cache, "cap-orphan.tags.json");
    write(orphanCap, tags("orphan-cap"));
    check(!mgr.save("cap-orphan", byteOver) && orphanCap.isFile()
        && tags("orphan-cap").equals(read(orphanCap)) && temps(cache).isEmpty(),
        "D7 byte-cap refusal happens before an orphan sidecar can be removed");

    // ---- E. concurrent same-name saves yield one complete version ------------
    check(mgr.save("race", "base") && mgr.setTags("race", tags("race-tag")),
        "E1 seed race entry");
    final String payload1 = "first-" + "A".repeat(300000) + "-end1";
    final String payload2 = "second-" + "B".repeat(300000) + "-end2";
    final AtomicBoolean r1 = new AtomicBoolean(false);
    final AtomicBoolean r2 = new AtomicBoolean(false);
    Thread t1 = new Thread(new Runnable() {
      public void run() { r1.set(mgr.save("race", payload1)); }
    });
    Thread t2 = new Thread(new Runnable() {
      public void run() { r2.set(mgr.save("race", payload2)); }
    });
    synchronized (lock) {
      t1.start();
      t2.start();
      awaitBlockedWithTemps(t1, cache, 2, "concurrent save #1 prepared");
      awaitBlockedWithTemps(t2, cache, 2, "concurrent save #2 prepared");
      check("base".equals(mgr.get("race")),
          "E2 concurrent savers block on CACHE_LOCK while get() sees base");
    }
    t1.join(8000L);
    t2.join(8000L);
    String finalRace = mgr.get("race");
    check(r1.get() && r2.get() && (payload1.equals(finalRace) || payload2.equals(finalRace)),
        "E3 concurrent save(X1/X2) produces exactly one complete version");
    check(tags("race-tag").equals(mgr.getTags("race")) && temps(cache).isEmpty(),
        "E4 concurrent saves keep tags and clean both temps");

    // ---- F. rollback switch restores the legacy in-lock path -----------------
    AtomicFileStore.setTwoPhasePublishEnabled(false);
    try {
      final String legacyPayload = "legacy-" + "L".repeat(100000);
      final AtomicBoolean legacySave = new AtomicBoolean(false);
      Thread ls = new Thread(new Runnable() {
        public void run() { legacySave.set(mgr.save("legacy", legacyPayload)); }
      });
      synchronized (lock) {
        ls.start();
        awaitBlockedWithTemps(ls, cache, 0, "legacy save blocks before temp creation");
        check(temps(cache).isEmpty(),
            "F1 legacy save creates no temp while blocked on CACHE_LOCK");
      }
      ls.join(8000L);
      check(legacySave.get() && legacyPayload.equals(mgr.get("legacy")) && temps(cache).isEmpty(),
          "F2 legacy save still writes the complete PGN after lock release");

      final AtomicBoolean legacyTag = new AtomicBoolean(false);
      Thread lt = new Thread(new Runnable() {
        public void run() { legacyTag.set(mgr.setTags("legacy", tags("old-path"))); }
      });
      synchronized (lock) {
        lt.start();
        awaitBlockedWithTemps(lt, cache, 0, "legacy setTags blocks before temp creation");
        check(temps(cache).isEmpty(),
            "F3 legacy setTags creates no temp while blocked on CACHE_LOCK");
      }
      lt.join(8000L);
      check(legacyTag.get() && tags("old-path").equals(mgr.getTags("legacy"))
          && temps(cache).isEmpty(),
          "F4 legacy setTags still commits after lock release");
    } finally {
      AtomicFileStore.setTwoPhasePublishEnabled(true);
    }
    check(AtomicFileStore.isTwoPhasePublishEnabled(), "F5 switch resets to two-phase default");

    System.out.println("round183-pgn-two-phase-java: passed=" + passed);
  }
}
'''


def run_java_harness() -> None:
    javac, java = toolchain()
    with tempfile.TemporaryDirectory(prefix="regalia-r183-pgn-") as temp:
        base = Path(temp)
        src = base / "src"
        classes = base / "classes"
        work = base / "work"
        for d in ("android/content", "android/util", "android/system", "org/json", "com/Regalia"):
            (src / d).mkdir(parents=True, exist_ok=True)
        classes.mkdir()
        work.mkdir()
        (src / "android/content/Context.java").write_text(STUB_CONTEXT, encoding="utf-8")
        (src / "android/util/Log.java").write_text(STUB_LOG, encoding="utf-8")
        (src / "android/system/Os.java").write_text(STUB_OS, encoding="utf-8")
        (src / "android/system/OsConstants.java").write_text(STUB_OSCONSTANTS, encoding="utf-8")
        (src / "android/system/ErrnoException.java").write_text(STUB_ERRNO, encoding="utf-8")
        (src / "org/json/JSONArray.java").write_text(STUB_JSONARRAY, encoding="utf-8")
        (src / "org/json/JSONObject.java").write_text(STUB_JSONOBJECT, encoding="utf-8")
        (src / "org/json/JSONException.java").write_text(STUB_JSONEX, encoding="utf-8")
        (src / "com/Regalia/PgnTwoPhaseHarness.java").write_text(HARNESS, encoding="utf-8")
        # v1.2.4 round-186 (P3-2): production PgnCacheManager logs via FileIoHelper.redactPathForLog.
        (src / "com/Regalia/FileIoHelper.java").write_text(
            'package com.Regalia; public final class FileIoHelper { public static String redactPathForLog(String raw) { return raw == null ? "null" : "(stub;len=" + raw.length() + ")"; } }',
            encoding="utf-8")
        sources = [
            str(PRODUCTION), str(ATOMIC),
            str(src / "android/content/Context.java"),
            str(src / "android/util/Log.java"),
            str(src / "android/system/Os.java"),
            str(src / "android/system/OsConstants.java"),
            str(src / "android/system/ErrnoException.java"),
            str(src / "org/json/JSONArray.java"),
            str(src / "org/json/JSONObject.java"),
            str(src / "org/json/JSONException.java"),
            str(src / "com/Regalia/PgnTwoPhaseHarness.java"),
            str(src / "com/Regalia/FileIoHelper.java"),
        ]
        compiled = subprocess.run(
            [javac, "-encoding", "UTF-8", "-nowarn", "-d", str(classes), *sources],
            text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=120,
        )
        if compiled.returncode:
            print(compiled.stdout)
            check(False, "host-Java round183 harness compiles")
            return
        check(True, "host-Java round183 harness compiles against production Java sources")
        result = subprocess.run(
            [java, "-Xmx512m", "-cp", str(classes), "com.Regalia.PgnTwoPhaseHarness", str(work)],
            text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=180,
        )
        print(result.stdout, end="")
        if result.returncode:
            check(False, "host-Java round183 harness exits 0")
        else:
            check("round183-pgn-two-phase-java: passed=" in result.stdout,
                  "host-Java round183 harness reports its assertion total")
            # Count the Java-side PASS lines too, so a zero-assertion success fails closed.
            java_passes = sum(1 for line in result.stdout.splitlines() if line.startswith("PASS "))
            check(java_passes >= 20, "host-Java round183 oracle ran all expected cases",
                  "java_passes=%d" % java_passes)


def main() -> int:
    static_contracts()
    try:
        run_java_harness()
    except Exception as exc:
        check(False, "host-Java round183 harness could not run", repr(exc))
    if failures:
        print("round183-pgn-two-phase-test: FAILED " + ", ".join(failures))
        return 1
    print("round183-pgn-two-phase-test: OK (%d PASS assertions)" % passes)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())