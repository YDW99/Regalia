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

"""Compile and exercise the production atomic writer with host-only Android stubs."""
from pathlib import Path
import os, subprocess, tempfile, textwrap
ROOT=Path(__file__).resolve().parents[2]
PRODUCTION=ROOT/'src/main/java/com/Regalia/AtomicFileStore.java'
if not PRODUCTION.is_file():
    raise SystemExit('FAIL production AtomicFileStore.java is missing')

STUB_OS='''package android.system;
import java.io.File;
import java.io.FileDescriptor;
import java.io.IOException;
public final class Os {
  public static volatile boolean failNextRename=false;
  public static void rename(String oldPath,String newPath) throws ErrnoException {
    if(failNextRename){failNextRename=false;throw new ErrnoException("injected rename failure",1);}
    try{java.nio.file.Files.move(new File(oldPath).toPath(),new File(newPath).toPath(),java.nio.file.StandardCopyOption.ATOMIC_MOVE,java.nio.file.StandardCopyOption.REPLACE_EXISTING);}
    catch(IOException e){throw new ErrnoException(e.toString(),1);}
  }
  // v1.2.4 round-108 (F-03): AtomicFileStore.fsyncDirectoryBestEffort() (round-84
  //   ROB-03) also calls Os.open / Os.fsync / Os.close. This stub used to stop at
  //   rename(), so the guardrail had been failing to COMPILE against the current
  //   production file since round-84 -- it was never exercised in CI before the
  //   round-108 F-03 wiring, which is why nobody saw it.
  //   The host JVM cannot open a DIRECTORY read-only and fsync it, so open()
  //   reports the refusal the way a filesystem that cannot fsync a directory
  //   would. That is the production contract: the helper is best-effort
  //   (catch Throwable -> Log.w -> continue), so the harness still exercises the
  //   real write / rename / temp-cleanup / concurrency path.
  public static FileDescriptor open(String path,int flags,int mode) throws ErrnoException {
    throw new ErrnoException("host stub: directory open for fsync is unsupported",1);
  }
  public static void fsync(FileDescriptor fd) throws ErrnoException { }
  public static void close(FileDescriptor fd) throws ErrnoException { }
}
'''
STUB_OSCONSTANTS='''package android.system;
public final class OsConstants {
  // android.system.OsConstants.O_RDONLY. The production helper deliberately
  // avoids O_DIRECTORY (0200000) because the public class does not export it.
  public static final int O_RDONLY = 0;
}
'''
STUB_LOG='''package android.util;
public final class Log {
  // Host stub: Android's Log has no JVM equivalent. Diagnostics go to stderr so
  // the harness stdout keeps only its PASS lines and the summary.
  public static int w(String tag,String msg){System.err.println("STUB-LOG W "+tag+": "+msg);return 0;}
  public static int w(String tag,String msg,Throwable tr){System.err.println("STUB-LOG W "+tag+": "+msg+" ("+tr+")");return 0;}
}
'''
STUB_ERRNO='''package android.system;
public class ErrnoException extends Exception {
  public ErrnoException(String message,int errno){super(message);}
}
'''
HARNESS='''package com.Regalia;
import android.system.Os;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
public final class AtomicFileStoreHarness {
  static int passed=0,total=0;
  static void check(boolean ok,String label){total++;if(!ok)throw new AssertionError(label);passed++;System.out.println("PASS "+label);}
  static String read(File f)throws Exception{return new String(Files.readAllBytes(f.toPath()),StandardCharsets.UTF_8);}
  static boolean noTemps(File dir){String[] names=dir.list();if(names==null)return false;for(String n:names)if(n.endsWith(".tmp"))return false;return true;}
  public static void main(String[] args)throws Exception{
    File dir=new File(args[0]);File target=new File(dir,"cache.json");
    AtomicFileStore.writeUtf8(target,"first");
    check(target.isFile()&&read(target).equals("first"),"new file");
    AtomicFileStore.writeUtf8(target,"second");
    check(read(target).equals("second"),"overwrite");
    String unicode="开局 ♞ ♜ 😀\\n雪";
    AtomicFileStore.writeUtf8(target,unicode);
    check(read(target).equals(unicode),"Unicode UTF-8 round trip");
    Os.failNextRename=true;boolean failed=false;
    try{AtomicFileStore.writeUtf8(target,"must-not-replace");}catch(java.io.IOException expected){failed=true;}
    check(failed,"injected rename failure surfaces");
    check(read(target).equals(unicode),"failed replacement preserves old bytes");
    check(noTemps(dir),"failed replacement cleans owned temporary file");
    ExecutorService pool=Executors.newFixedThreadPool(8);List<Future<Void>> futures=new ArrayList<>();
    for(int i=0;i<96;i++){final int n=i;futures.add(pool.submit(new Callable<Void>(){public Void call()throws Exception{AtomicFileStore.writeUtf8(target,"value-"+n+"-雪");return null;}}));}
    boolean all=true;for(Future<Void> f:futures){try{f.get();}catch(Exception e){all=false;e.printStackTrace(System.out);}}
    pool.shutdown();check(all,"96 concurrent writes all succeed");
    String finalValue=read(target);boolean valid=false;
    for(int i=0;i<96;i++)if(finalValue.equals("value-"+i+"-雪"))valid=true;
    check(valid,"concurrent result is one complete payload");
    check(noTemps(dir),"concurrent writes leave no temporary files");
    boolean nullRejected=false;try{AtomicFileStore.writeUtf8(target,null);}catch(NullPointerException expected){nullRejected=true;}
    check(nullRejected&&read(target).equals(finalValue),"null input rejected without damage");
    boolean parentRejected=false;try{AtomicFileStore.writeUtf8(new File(new File(dir,"missing"),"x"),"x");}catch(java.io.IOException expected){parentRejected=true;}
    check(parentRejected&&read(target).equals(finalValue),"missing parent rejected without damage");
    // v1.2.4 round-117 (R117-01): a null directory must be a logged no-op. Before
    //   the guard the NPE from Os.open() was caught and then re-thrown by the
    //   catch block's own dir.getName(), breaking the "never throws" contract.
    boolean nullDirThrew=false;
    try{AtomicFileStore.fsyncDirectoryBestEffort(null);}catch(Throwable t){nullDirThrew=true;System.out.println("EXCEPTION "+t);}
    check(!nullDirThrew,"a null directory is a logged no-op and never throws");
    // v1.2.4 round-168 (B03) + round-169 (J54): only the writer's own ".regalia-*.tmp"
    //   residue is provably ours and swept. The pre-sweep "<target>.<digits>.tmp" shape has
    //   no ownership proof (a committed user file can match it), so it is kept, as are a
    //   user-named file, an orphan legacy temp, the target itself and a fresh temp.
    File sweepDir=new File(dir,"sweep"); sweepDir.mkdirs();
    File sweepTarget=new File(sweepDir,"game.pgn"); Files.write(sweepTarget.toPath(),"t".getBytes(StandardCharsets.UTF_8));
    File legacyTemp=new File(sweepDir,"game.pgn.123456789.tmp"); Files.write(legacyTemp.toPath(),"old".getBytes(StandardCharsets.UTF_8));
    File newTemp=new File(sweepDir,".regalia-987654321.tmp"); Files.write(newTemp.toPath(),"old".getBytes(StandardCharsets.UTF_8));
    File userFile=new File(sweepDir,"notes.123456.tmp"); Files.write(userFile.toPath(),"user".getBytes(StandardCharsets.UTF_8));
    File orphanLegacy=new File(sweepDir,"missing.pgn.42.tmp"); Files.write(orphanLegacy.toPath(),"orphan".getBytes(StandardCharsets.UTF_8));
    File freshTemp=new File(sweepDir,".regalia-fresh.tmp"); Files.write(freshTemp.toPath(),"fresh".getBytes(StandardCharsets.UTF_8));
    long staleAt=System.currentTimeMillis()-2L*60L*60L*1000L;
    legacyTemp.setLastModified(staleAt); newTemp.setLastModified(staleAt);
    userFile.setLastModified(staleAt); orphanLegacy.setLastModified(staleAt);
    int swept=AtomicFileStore.sweepStaleTemps(sweepDir,60L*60L*1000L,0L);
    check(swept==1,"only the owned .regalia-*.tmp residue is swept (got "+swept+")");
    check(!newTemp.exists(),"owned .regalia-*.tmp residue removed");
    check(legacyTemp.isFile(),"legacy <target>.<digits>.tmp is kept (no ownership proof)");
    check(userFile.isFile()&&sweepTarget.isFile()&&orphanLegacy.isFile()&&freshTemp.isFile(),"user file, target, orphan legacy temp and fresh temp are kept");
    // v1.2.4 round-170: the streaming byte cap accepts the exact boundary, refuses
    //   multi-byte payloads whose CHARACTER count fits, and never splits a surrogate
    //   pair; a refused write preserves the previous bytes and cleans its temp.
    File capFile=new File(dir,"cap.txt");
    AtomicFileStore.writeUtf8(capFile,"abc",3L);
    check(read(capFile).equals("abc"),"write cap accepts a payload exactly at the byte boundary");
    boolean byteRejected=false;
    try{AtomicFileStore.writeUtf8(capFile,"\\u00e9",1L);}catch(java.io.IOException expected){byteRejected=true;}
    check(byteRejected&&read(capFile).equals("abc")&&noTemps(dir),"write cap rejects a multi-byte payload by BYTES and preserves old bytes");
    boolean surrogateRejected=false;
    try{AtomicFileStore.writeUtf8(capFile,"\\ud83d\\ude00",3L);}catch(java.io.IOException expected){surrogateRejected=true;}
    AtomicFileStore.writeUtf8(capFile,"\\ud83d\\ude00",4L);
    check(surrogateRejected&&read(capFile).equals("\\ud83d\\ude00"),"write cap never splits a surrogate pair and accepts it at 4 bytes");
    boolean negativeRejected=false;
    try{AtomicFileStore.writeUtf8(capFile,"",-1L);}catch(java.io.IOException expected){negativeRejected=true;}
    AtomicFileStore.writeUtf8(capFile,"",0L);
    check(negativeRejected&&read(capFile).equals(""),"a negative write cap is rejected while a zero cap still accepts an empty payload");
    // v1.2.4 round-185 (B09): the target is canonicalized before temp paths are derived.
    File canonDir=new File(dir,"canon"); canonDir.mkdirs();
    File unresolvedTarget=new File(canonDir,"absent/../resolved.json");
    AtomicFileStore.writeUtf8(unresolvedTarget,"resolved-payload");
    File resolvedFile=new File(canonDir,"resolved.json");
    check(!new File(canonDir,"absent").exists()&&resolvedFile.isFile()&&read(resolvedFile).equals("resolved-payload"),
      "a canonical target with a missing .. segment writes the resolved file without creating the missing segment");
    File realTarget=new File(dir,"real-target.txt");
    Files.write(realTarget.toPath(),"old".getBytes(StandardCharsets.UTF_8));
    File linkTarget=new File(dir,"link-target.txt");
    Files.createSymbolicLink(linkTarget.toPath(),realTarget.toPath());
    AtomicFileStore.writeUtf8(linkTarget,"through-link");
    check(Files.isSymbolicLink(linkTarget.toPath())&&read(realTarget).equals("through-link"),
      "a symlinked target keeps the link and replaces the canonical target bytes");
    System.out.println("atomic-checks passed="+passed+" total="+total+" concurrent_writes=96");
  }
}
'''
with tempfile.TemporaryDirectory(prefix='regalia-r77-atomic-') as tmp:
    base=Path(tmp); src=base/'src'; classes=base/'classes'; work=base/'work'
    (src/'android/system').mkdir(parents=True); (src/'android/util').mkdir(parents=True); (src/'com/Regalia').mkdir(parents=True); classes.mkdir(); work.mkdir()
    (src/'android/system/Os.java').write_text(STUB_OS,encoding='utf-8')
    (src/'android/system/OsConstants.java').write_text(STUB_OSCONSTANTS,encoding='utf-8')
    (src/'android/system/ErrnoException.java').write_text(STUB_ERRNO,encoding='utf-8')
    (src/'android/util/Log.java').write_text(STUB_LOG,encoding='utf-8')
    (src/'com/Regalia/AtomicFileStoreHarness.java').write_text(HARNESS,encoding='utf-8')
    sources=[str(PRODUCTION),str(src/'android/system/Os.java'),str(src/'android/system/OsConstants.java'),str(src/'android/system/ErrnoException.java'),str(src/'android/util/Log.java'),str(src/'com/Regalia/AtomicFileStoreHarness.java')]
    subprocess.run(['javac','-encoding','UTF-8','-d',str(classes),*sources],check=True)
    subprocess.run(['java','-cp',str(classes),'com.Regalia.AtomicFileStoreHarness',str(work)],check=True)
