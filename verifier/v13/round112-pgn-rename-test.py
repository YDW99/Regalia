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

"""Round-112 F-03: the PGN cache sidecar invariant on rename.

Compiles the PRODUCTION PgnCacheManager.java against host-only Android
stubs and exercises renameWithStatus():

  1. source WITH tags, clean target        -> OK, the tags file moved
  2. source WITHOUT tags, orphan at the
     target                                 -> OK, the orphan is REMOVED
                                             (the F-03 defect: the orphan
                                             used to be bound to the new
                                             name forever)
  3. source WITHOUT tags, UNDELETABLE
     orphan at the target                   -> FAILED, and the rename did
                                             NOT happen (the old name is
                                             still on disk)
  4. source WITH tags, orphan at the
     target                                 -> OK, the target tags are
                                             COMPLETELY the source tags
  5. the target .pgn already exists        -> FAILED (refuse overwrite)
  6. an exception thrown AFTER the rename  -> PARTIAL, never FAILED
  7. the shared invariant: save() refuses a reused name whose orphan
     sidecar cannot be removed

Run:  JAVA_HOME=<jdk> python3 verifier/v13/round112-pgn-rename-test.py
"""
from pathlib import Path
import os
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[2]
PRODUCTION = ROOT / 'src/main/java/com/Regalia/PgnCacheManager.java'
ATOMIC = ROOT / 'src/main/java/com/Regalia/AtomicFileStore.java'

if not PRODUCTION.is_file():
    raise SystemExit('FAIL production PgnCacheManager.java is missing')

STUB_CONTEXT = '''package android.content;
import java.io.File;
import java.util.HashMap;
import java.util.Map;
public class Context {
  public static final int MODE_PRIVATE = 0;
  private final File filesDir;
  private final Map<String,SharedPreferences> prefs = new HashMap<String,SharedPreferences>();
  public Context(File filesDir){this.filesDir=filesDir;}
  public Context getApplicationContext(){return this;}
  public File getFilesDir(){return filesDir;}
  public SharedPreferences getSharedPreferences(String name,int mode){
    SharedPreferences p=prefs.get(name);
    if(p==null){p=new SharedPreferences();prefs.put(name,p);}
    return p;
  }
}
'''
STUB_PREFS = '''package android.content;
import java.util.HashMap;
import java.util.Map;
public class SharedPreferences {
  private final Map<String,Long> longs = new HashMap<String,Long>();
  public Long getLong(String key,long def){Long v=longs.get(key);return v==null?Long.valueOf(def):v;}
  // v1.2.4 round-130: the real SharedPreferences exposes getAll(); PgnCacheManager
  //   uses it to seed the access high-water mark. The stub mirrors the real API.
  public Map<String,?> getAll(){return new HashMap<String,Object>(longs);}
  public Editor edit(){return new Editor(this);}
  public static class Editor {
    private final SharedPreferences owner;
    Editor(SharedPreferences owner){this.owner=owner;}
    public Editor putLong(String key,long value){owner.longs.put(key,Long.valueOf(value));return this;}
    public Editor remove(String key){owner.longs.remove(key);return this;}
    public boolean commit(){return true;}
    public void apply(){}
  }
}
'''
STUB_LOG = '''package android.util;
public final class Log {
  public static int d(String tag,String msg){System.err.println("STUB-LOG D "+tag+": "+msg);return 0;}
  public static int i(String tag,String msg){System.err.println("STUB-LOG I "+tag+": "+msg);return 0;}
  public static int w(String tag,String msg){System.err.println("STUB-LOG W "+tag+": "+msg);return 0;}
  public static int w(String tag,String msg,Throwable tr){System.err.println("STUB-LOG W "+tag+": "+msg+" ("+tr+")");return 0;}
  public static int e(String tag,String msg){System.err.println("STUB-LOG E "+tag+": "+msg);return 0;}
  public static int e(String tag,String msg,Throwable tr){System.err.println("STUB-LOG E "+tag+": "+msg+" ("+tr+")");return 0;}
}
'''
STUB_OS = '''package android.system;
import java.io.File;
import java.io.FileDescriptor;
import java.io.IOException;
public final class Os {
  public static void rename(String oldPath,String newPath) throws ErrnoException {
    try{java.nio.file.Files.move(new File(oldPath).toPath(),new File(newPath).toPath(),java.nio.file.StandardCopyOption.ATOMIC_MOVE,java.nio.file.StandardCopyOption.REPLACE_EXISTING);}
    catch(IOException e){throw new ErrnoException(e.toString(),1);}
  }
  public static FileDescriptor open(String path,int flags,int mode) throws ErrnoException {
    throw new ErrnoException("host stub: directory open for fsync is unsupported",1);
  }
  public static void fsync(FileDescriptor fd) throws ErrnoException { }
  public static void close(FileDescriptor fd) throws ErrnoException { }
}
'''
STUB_OSCONSTANTS = '''package android.system;
public final class OsConstants { public static final int O_RDONLY = 0; }
'''
STUB_ERRNO = '''package android.system;
public class ErrnoException extends Exception {
  public ErrnoException(String message,int errno){super(message);}
}
'''
# Host stand-in for org.json (the Android platform provides the real one).
# Written without any backslash escapes on purpose: the char codes 34 (")
# and 92 (backslash) are used instead, so the file survives copy/paste
# through the shell and the Python writer unchanged.
STUB_JSONARRAY = '''package org.json;
import java.util.ArrayList;
import java.util.List;
public class JSONArray {
  private final List<Object> items = new ArrayList<Object>();
  public JSONArray(){}
  public JSONArray(String source) throws JSONException {
    if(source==null) throw new JSONException("null source");
    Parser p = new Parser(source);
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
      if(c!=44) throw new JSONException("expected , or ]");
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
'''
STUB_JSONOBJECT = '''package org.json;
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
      }
      else sb.append(c);
    }
    sb.append((char)34);
    return sb.toString();
  }
}
'''
STUB_JSONEX = '''package org.json;
public class JSONException extends Exception {
  public JSONException(String message){super(message);}
}
'''

HARNESS = '''package com.Regalia;
import android.content.Context;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

public final class PgnRenameHarness {
  static int passed=0,total=0;
  static final char Q=(char)34;
  static void check(boolean ok,String label){
    total++;
    if(!ok) throw new AssertionError(label);
    passed++;
    System.out.println("PASS "+label);
  }
  // A tags JSON array built without any escape sequences.
  static String tags(String... names){
    StringBuilder sb=new StringBuilder("[");
    for(int i=0;i<names.length;i++){
      if(i>0) sb.append(",");
      sb.append(Q).append(names[i]).append(Q);
    }
    return sb.append("]").toString();
  }
  static String read(File f){
    try{return new String(Files.readAllBytes(f.toPath()),StandardCharsets.UTF_8);}
    catch(Exception e){return null;}
  }
  static void write(File f,String content){
    try{ Files.write(f.toPath(),content.getBytes(StandardCharsets.UTF_8)); }
    catch(Exception e){ throw new RuntimeException(e); }
  }
  // A non-empty DIRECTORY cannot be removed by File.delete() -> the portable
  // way to simulate "the orphan sidecar cannot be removed".
  static File undeletable(File dir,String name) throws Exception {
    File d=new File(dir,name);
    if(!d.mkdirs()) throw new IllegalStateException("mkdirs failed");
    write(new File(d,"blocker.txt"),"x");
    return d;
  }
  // round-169 (#88): controlled interleaving at the tag-read -> metadata-read
  //   boundary of listCaches(). The probe blocks inside getTags (which listCaches
  //   must call under CACHE_LOCK) so a concurrent save/setTags can prove whether
  //   the returned entry stays a single consistent version.
  static volatile Thread probeReader=null;
  static volatile CountDownLatch probeTagRead=null;
  static volatile CountDownLatch probeProceed=null;
  static final class ProbeCache extends PgnCacheManager {
    ProbeCache(Context ctx){ super(ctx); }
    @Override public String getTags(String name){
      String result=super.getTags(name);
      if(Thread.currentThread()==probeReader&&"race-a".equals(name)){
        probeTagRead.countDown();
        try{ probeProceed.await(2000L,TimeUnit.MILLISECONDS); }
        catch(InterruptedException ie){ Thread.currentThread().interrupt(); }
      }
      return result;
    }
  }
  public static void main(String[] args) throws Exception {
    File root=new File(args[0]);
    File files=new File(root,"files");
    File cache=new File(files,"pgn_cache");
    if(!cache.mkdirs()) throw new IllegalStateException("cache mkdir failed");
    Context ctx=new Context(files);
    PgnCacheManager mgr=new PgnCacheManager(ctx);

    // ---- case 1: source WITH tags, clean target ----------------------------
    check(mgr.save("game-a","1. e4 e5"),"case1 save game-a");
    check(mgr.setTags("game-a",tags("opening","theory")),"case1 setTags game-a");
    check(new File(cache,"game-a.tags.json").isFile(),"case1 tags file exists");
    String st1=mgr.renameWithStatus("game-a","game-b");
    check("OK".equals(st1),"case1 rename status OK (got "+st1+")");
    check(new File(cache,"game-b.pgn").isFile()&&!new File(cache,"game-a.pgn").exists(),"case1 pgn moved");
    check(new File(cache,"game-b.tags.json").isFile()&&!new File(cache,"game-a.tags.json").exists(),"case1 tags moved");
    check(tags("opening","theory").equals(mgr.getTags("game-b")),"case1 tags content preserved");

    // ---- case 2: source WITHOUT tags, orphan at the target -----------------
    check(mgr.save("game-c","1. d4"),"case2 save game-c");
    File orphan=new File(cache,"game-d.tags.json");
    write(orphan,tags("stale"));
    String st2=mgr.renameWithStatus("game-c","game-d");
    check("OK".equals(st2),"case2 rename status OK (got "+st2+")");
    check(new File(cache,"game-d.pgn").isFile()&&!new File(cache,"game-c.pgn").exists(),"case2 pgn moved");
    check(!orphan.exists(),"case2 orphan sidecar removed");
    check("[]".equals(mgr.getTags("game-d")),"case2 no stale tags bound to the new name");

    // ---- case 3: source WITHOUT tags, UNDELETABLE orphan at the target -----
    check(mgr.save("game-e","1. c4"),"case3 save game-e");
    File blocked=undeletable(cache,"game-f.tags.json");
    String st3=mgr.renameWithStatus("game-e","game-f");
    check("FAILED".equals(st3),"case3 rename refused (got "+st3+")");
    check(new File(cache,"game-e.pgn").isFile(),"case3 source pgn still on disk");
    check(!new File(cache,"game-f.pgn").exists(),"case3 target pgn NOT created");
    check(blocked.exists(),"case3 orphan still present");
    check(mgr.get("game-e")!=null&&mgr.get("game-e").contains("c4"),"case3 source content intact");

    // ---- case 4: source WITH tags, orphan at the target --------------------
    check(mgr.save("game-g","1. Nf3"),"case4 save game-g");
    check(mgr.setTags("game-g",tags("real")),"case4 setTags game-g");
    write(new File(cache,"game-h.tags.json"),tags("stale"));
    String st4=mgr.renameWithStatus("game-g","game-h");
    check("OK".equals(st4),"case4 rename status OK (got "+st4+")");
    check(tags("real").equals(mgr.getTags("game-h")),"case4 target tags are the SOURCE tags");
    check(!tags("stale").equals(mgr.getTags("game-h")),"case4 stale orphan tags not merged in");

    // ---- case 5: refuse overwrite ------------------------------------------
    check(mgr.save("game-i","1. b3"),"case5 save game-i");
    check(mgr.save("game-j","1. a3"),"case5 save game-j");
    String st5=mgr.renameWithStatus("game-i","game-j");
    check("FAILED".equals(st5),"case5 overwrite refused (got "+st5+")");
    check(new File(cache,"game-i.pgn").isFile(),"case5 source untouched");
    check(mgr.get("game-j").contains("a3"),"case5 target content untouched");

    // ---- case 6: an exception AFTER the rename -> PARTIAL, never FAILED ----
    check(mgr.save("game-k","1. e5"),"case6 save game-k");
    check(mgr.setTags("game-k",tags("x")),"case6 setTags game-k");
    System.setSecurityManager(new SecurityManager(){
      @Override public void checkPermission(java.security.Permission p){}
      @Override public void checkWrite(String file){
        if(file!=null&&file.endsWith(".tags.json")) throw new SecurityException("denied: "+file);
      }
      @Override public void checkDelete(String file){}
      @Override public void checkRead(String file){}
    });
    String st6;
    try {
      st6=mgr.renameWithStatus("game-k","game-l");
    } finally {
      System.setSecurityManager(null);
    }
    check("PARTIAL".equals(st6),"case6 rename reports PARTIAL after the rename committed (got "+st6+")");
    check(new File(cache,"game-l.pgn").isFile()&&!new File(cache,"game-k.pgn").exists(),"case6 the new name is on disk");

    // ---- the shared invariant: save() refuses a reused name with an orphan --
    write(new File(cache,"game-m.tags.json"),tags("orphan"));
    check(mgr.save("game-m","1. h3"),"shared invariant: save clears a removable orphan");
    check(!new File(cache,"game-m.tags.json").exists(),"shared invariant: the orphan was removed");
    File blocked2=undeletable(cache,"game-n.tags.json");
    check(!mgr.save("game-n","1. h4"),"shared invariant: save refuses an undeletable orphan");
    check(blocked2.exists(),"shared invariant: the orphan survived the refusal");
    check(!new File(cache,"game-n.pgn").exists(),"shared invariant: no pgn written on refusal");

    // ---- v1.2.4 round-168 (B05): listCaches collects metadata AND tags under CACHE_LOCK --
    check(mgr.save("list-a","1. e4"),"B05 save list-a");
    check(mgr.setTags("list-a",tags("alpha")),"B05 setTags list-a");
    String listed=mgr.listCaches();
    check(listed!=null&&listed.contains("list-a")&&listed.contains("alpha"),"B05 listCaches returns the entry with its tags");
    java.lang.reflect.Field lockField=PgnCacheManager.class.getDeclaredField("CACHE_LOCK");
    lockField.setAccessible(true);
    final Object cacheLock=lockField.get(null);
    final java.util.concurrent.CountDownLatch done=new java.util.concurrent.CountDownLatch(1);
    final String[] listedDuring={null};
    Thread reader;
    synchronized(cacheLock){
      reader=new Thread(new Runnable(){public void run(){listedDuring[0]=mgr.listCaches();done.countDown();}});
      reader.start();
      boolean finishedEarly;
      try{ finishedEarly=done.await(200,java.util.concurrent.TimeUnit.MILLISECONDS); }
      catch(InterruptedException ie){ throw new RuntimeException(ie); }
      check(!finishedEarly,"B05 listCaches waits for CACHE_LOCK before collecting");
    }
    reader.join(2000L);
    check(done.getCount()==0&&listedDuring[0]!=null&&listedDuring[0].contains("list-a"),"B05 listCaches completes after the lock is released");

    // ---- v1.2.4 round-169 (#88): tag/metadata snapshot consistency ----------
    check(mgr.save("race-a","1. e4"),"B05-race save race-a");
    check(mgr.setTags("race-a",tags("oldtag")),"B05-race setTags race-a");
    ProbeCache pmgr=new ProbeCache(ctx);
    probeTagRead=new CountDownLatch(1);probeProceed=new CountDownLatch(1);
    final String[] raceListed={null};
    Thread raceReader=new Thread(new Runnable(){public void run(){raceListed[0]=pmgr.listCaches();}});
    probeReader=raceReader;
    raceReader.start();
    boolean sawTag;
    try{ sawTag=probeTagRead.await(2000L,TimeUnit.MILLISECONDS); }
    catch(InterruptedException ie){ throw new RuntimeException(ie); }
    final CountDownLatch writerDone=new CountDownLatch(1);
    Thread raceWriter=new Thread(new Runnable(){public void run(){
      pmgr.save("race-a","1. d4 d5 2. c4 e6");
      pmgr.setTags("race-a",tags("newtag"));
      writerDone.countDown();
    }});
    raceWriter.start();
    boolean finishedEarly;
    try{ finishedEarly=writerDone.await(300L,TimeUnit.MILLISECONDS); }
    catch(InterruptedException ie){ throw new RuntimeException(ie); }
    // v1.2.4 round-171 (#29): prove the writer is actually BLOCKED on CACHE_LOCK before the
    //   reader proceeds — "blocked on the lock" and "never started" must be distinguishable.
    boolean writerBlocked=false;
    long _blockDeadline=System.nanoTime()+2000L*1000000L;
    while(System.nanoTime()<_blockDeadline){
      Thread.State _ws=raceWriter.getState();
      if(_ws==Thread.State.BLOCKED){writerBlocked=true;break;}
      if(_ws==Thread.State.TERMINATED)break;
      try{Thread.sleep(5L);}catch(InterruptedException ie){Thread.currentThread().interrupt();break;}
    }
    check(writerBlocked,"B05 writer reaches BLOCKED on CACHE_LOCK before the reader releases it");
    probeProceed.countDown();
    raceReader.join(2000L);raceWriter.join(2000L);
    probeReader=null;
    String listedRace=raceListed[0]==null?"":raceListed[0];
    // the harness JSONArray stub stringifies each JSONObject (quotes are backslash-escaped);
    // unescape so the entry extraction below reads the same fields regardless of that stub.
    listedRace=listedRace.replace(String.valueOf((char)92)+Q, String.valueOf(Q));
    int raceIdx=listedRace.indexOf(Q+"name"+Q+":"+Q+"race-a"+Q);
    int raceEnd=raceIdx<0?-1:listedRace.indexOf("}",raceIdx);
    String raceEntry=(raceIdx>=0&&raceEnd>raceIdx)?listedRace.substring(raceIdx,raceEnd):"";
    check(sawTag&&!finishedEarly&&raceEntry.contains(Q+"size"+Q+":"+Q+"5"+Q)&&raceEntry.contains("oldtag")&&!raceEntry.contains("newtag"),
      "B05 listCaches pairs the old tag with the old size and blocks a concurrent save");
    check(mgr.getTags("race-a").equals(tags("newtag"))&&mgr.get("race-a").contains("d4"),
      "B05 the blocked save commits after listCaches releases the lock");

    // ---- v1.2.4 round-170: same-name overwrite keeps tags; per-entry write cap ----
    check(mgr.save("reuse-x","1. e4"),"R170 save reuse-x");
    check(mgr.setTags("reuse-x",tags("keep")),"R170 setTags reuse-x");
    check(mgr.save("reuse-x","1. d4 d5"),"R170 overwrite reuse-x");
    check(mgr.get("reuse-x").contains("d4")&&tags("keep").equals(mgr.getTags("reuse-x")),
      "R170 same-name overwrite updates the PGN and keeps the existing tags");
    java.lang.reflect.Field capField=PgnCacheManager.class.getDeclaredField("MAX_PGN_WRITE_BYTES");
    capField.setAccessible(true);
    long cap=((Long)capField.get(null)).longValue();
    String charOver="a".repeat((int)cap+1);
    check(!mgr.save("reuse-x",charOver),"R170 save refuses a PGN over the char cap");
    check(mgr.get("reuse-x").contains("d4")&&tags("keep").equals(mgr.getTags("reuse-x")),
      "R170 a char-cap refusal preserves the existing PGN and tags");
    File orphanCap=new File(cache,"cap-orphan.tags.json");
    write(orphanCap,tags("orphan"));
    check(!mgr.save("cap-orphan",charOver)&&orphanCap.isFile()&&tags("orphan").equals(read(orphanCap)),
      "R170 a cap refusal happens before an orphan sidecar can be removed");
    String byteOver="中".repeat((int)(cap/3)+2);
    check(byteOver.length()<=cap&&!mgr.save("reuse-x",byteOver),
      "R170 save refuses a multi-byte PGN over the byte cap");
    check(mgr.get("reuse-x").contains("d4")&&tags("keep").equals(mgr.getTags("reuse-x")),
      "R170 a byte-cap refusal preserves the existing PGN and tags");

    // ---- v1.2.4 round-185 (CodeQL js/path-injection): canonical cacheFile boundary ----
    // (a) A symlinked entry inside pgn_cache must never make get/save/delete/
    //     rename follow the link outside the cache directory.
    File outsidePgn=new File(root,"outside-secret.txt");
    write(outsidePgn,"OUTSIDE-SECRET");
    File linkPgn=new File(cache,"escape.pgn");
    boolean linkPgnOk=false;
    try{
      java.nio.file.Files.deleteIfExists(linkPgn.toPath());
      java.nio.file.Files.createSymbolicLink(linkPgn.toPath(),outsidePgn.toPath());
      linkPgnOk=java.nio.file.Files.isSymbolicLink(linkPgn.toPath());
    }catch(Exception e){ linkPgnOk=false; }
    check(linkPgnOk,"R185 symlinked escape.pgn fixture is live");
    check(mgr.get("escape")==null,"R185 get refuses a symlinked pgn escaping pgn_cache");
    check(!mgr.save("escape","1. e4"),"R185 save refuses a symlinked pgn target");
    check("OUTSIDE-SECRET".equals(read(outsidePgn)),"R185 refused save leaves the outside file intact");
    check(!mgr.delete("escape")&&outsidePgn.isFile(),"R185 delete refuses a symlinked pgn and keeps the outside file");
    check("FAILED".equals(mgr.renameWithStatus("escape","escape-moved"))
          &&outsidePgn.isFile()&&!new File(cache,"escape-moved.pgn").exists(),
      "R185 rename refuses a symlinked source");
    File outsideTags=new File(root,"outside-tags.json");
    write(outsideTags,tags("secret"));
    File linkTags=new File(cache,"escape.tags.json");
    boolean linkTagsOk=false;
    try{
      java.nio.file.Files.deleteIfExists(linkTags.toPath());
      java.nio.file.Files.createSymbolicLink(linkTags.toPath(),outsideTags.toPath());
      linkTagsOk=java.nio.file.Files.isSymbolicLink(linkTags.toPath());
    }catch(Exception e){ linkTagsOk=false; }
    check(linkTagsOk,"R185 symlinked escape.tags.json fixture is live");
    check("[]".equals(mgr.getTags("escape")),"R185 getTags refuses a symlinked sidecar escaping pgn_cache");
    check(!mgr.setTags("escape",tags("replaced")),"R185 setTags refuses a symlinked sidecar target");
    check(tags("secret").equals(read(outsideTags)),"R185 refused setTags keeps the outside tags file intact");
    try{ java.nio.file.Files.deleteIfExists(linkTags.toPath()); }
    catch(Exception ignored){}
    try{ java.nio.file.Files.deleteIfExists(linkPgn.toPath()); }
    catch(Exception ignored){}
    // (b) The single boundary helper rejects null/empty/dot/separator/NUL names
    //     even when called directly, and accepts a plain name under the canonical dir.
    java.lang.reflect.Method cacheFileMethod=PgnCacheManager.class.getDeclaredMethod("cacheFile",String.class,String.class);
    cacheFileMethod.setAccessible(true);
    String slash="a/b";
    String backslash="a"+String.valueOf((char)92)+"b";
    String nul="a"+String.valueOf((char)0)+"b";
    String[] badNames={null,"",".","..",slash,backslash,nul};
    boolean guardsOk=true;
    for(String bad:badNames){
      if(cacheFileMethod.invoke(mgr,bad,".pgn")!=null) guardsOk=false;
    }
    check(guardsOk,"R185 cacheFile rejects null/empty/dot/separator/NUL names at the boundary");
    Object okFile=cacheFileMethod.invoke(mgr,"valid-entry",".pgn");
    check(okFile instanceof File&&((File)okFile).getParentFile().equals(cache.getCanonicalFile()),
      "R185 cacheFile accepts a plain sanitized name under the canonical cache directory");
    System.out.println("pgn-rename-checks passed="+passed+" total="+total);
  }
}
'''

with tempfile.TemporaryDirectory(prefix='regalia-r112-pgn-') as tmp:
    base = Path(tmp)
    src = base / 'src'
    classes = base / 'classes'
    work = base / 'work'
    for d in ('android/content', 'android/util', 'android/system', 'org/json', 'com/Regalia'):
        (src / d).mkdir(parents=True, exist_ok=True)
    classes.mkdir()
    work.mkdir()
    (src / 'android/content/Context.java').write_text(STUB_CONTEXT, encoding='utf-8')
    (src / 'android/content/SharedPreferences.java').write_text(STUB_PREFS, encoding='utf-8')
    (src / 'android/util/Log.java').write_text(STUB_LOG, encoding='utf-8')
    (src / 'android/system/Os.java').write_text(STUB_OS, encoding='utf-8')
    (src / 'android/system/OsConstants.java').write_text(STUB_OSCONSTANTS, encoding='utf-8')
    (src / 'android/system/ErrnoException.java').write_text(STUB_ERRNO, encoding='utf-8')
    (src / 'org/json/JSONArray.java').write_text(STUB_JSONARRAY, encoding='utf-8')
    (src / 'org/json/JSONObject.java').write_text(STUB_JSONOBJECT, encoding='utf-8')
    (src / 'org/json/JSONException.java').write_text(STUB_JSONEX, encoding='utf-8')
    (src / 'com/Regalia/PgnRenameHarness.java').write_text(HARNESS, encoding='utf-8')
    # v1.2.4 round-186 (P3-2/P3-3): production PgnCacheManager now calls FileIoHelper.redactPathForLog.
    (src / 'com/Regalia/FileIoHelper.java').write_text('''package com.Regalia;
public final class FileIoHelper {
  private FileIoHelper() {}
  public static String redactPathForLog(String raw) { return raw == null ? "null" : "(stub;len=" + raw.length() + ")"; }
}
''', encoding='utf-8')
    sources = [
        str(PRODUCTION), str(ATOMIC),
        str(src / 'android/content/Context.java'),
        str(src / 'android/content/SharedPreferences.java'),
        str(src / 'android/util/Log.java'),
        str(src / 'android/system/Os.java'),
        str(src / 'android/system/OsConstants.java'),
        str(src / 'android/system/ErrnoException.java'),
        str(src / 'org/json/JSONArray.java'),
        str(src / 'org/json/JSONObject.java'),
        str(src / 'org/json/JSONException.java'),
        str(src / 'com/Regalia/PgnRenameHarness.java'),
        str(src / 'com/Regalia/FileIoHelper.java'),
    ]
    javac = os.path.join(os.environ.get('JAVA_HOME', ''), 'bin', 'javac')
    java = os.path.join(os.environ.get('JAVA_HOME', ''), 'bin', 'java')
    if not os.path.isfile(javac):
        javac, java = 'javac', 'java'
    subprocess.run([javac, '-encoding', 'UTF-8', '-nowarn', '-d', str(classes), *sources], check=True)
    subprocess.run([java, '-Djava.security.manager=allow', '-cp', str(classes),
                    'com.Regalia.PgnRenameHarness', str(work)], check=True)
print('round112-pgn-rename-test: OK')
