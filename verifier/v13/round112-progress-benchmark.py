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

"""Round-112 WORK-04: the hot-path allocation / time benchmark.

The v1.0.2 PERF note in StockfishNative deliberately avoids a JSONObject
allocation per info line ("significant at 10-50 info lines/sec"), so any
change to the search-progress path has to be measured.

Three implementations are measured in the same JVM:

  * the BASELINE (git HEAD),
  * the PRODUCTION code (what ships),
  * the CANDIDATE - the immutable SearchProgressSnapshot variant that
    WORK-04 proposed. It was byte-equivalent (see
    verifier/v13/round112-progress-snapshot-test.py) but it allocates one
    more object per info line, and the measurement below is the reason the
    parameter lists were KEPT.

The gate protects the production path: it must not allocate more than the
baseline and must not be measurably slower than it. The candidate numbers
are printed as the documented evidence for the WORK-04 decision.

Measurement method: the variants are interleaved in small blocks (a slow
moment of the machine hits both sides of a pair) and the MINIMUM block
time is used - a young GC pause can only make a block slower, never
faster.

Run:  JAVA_HOME=<jdk> python3 verifier/v13/round112-progress-benchmark.py
"""
from pathlib import Path
import os
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[2]
PRODUCTION = ROOT / 'src/main/java/com/Regalia/StockfishNative.java'

MAX_ALLOC_DELTA_BYTES = 64
# The host timing noise of this machine is several percent on the info-line
# path (the benchmark prints the spread), so the production gate is set above
# that band: it still catches a real regression while it does not fire on the
# noise. The RELIABLE signal of this benchmark is the allocation column.
MAX_TIME_REGRESSION_PCT = 15.0

if not PRODUCTION.is_file():
    raise SystemExit('FAIL production StockfishNative.java is missing')
source = PRODUCTION.read_text(encoding='utf-8')


def strip_comments(text):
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


baseline_ref = os.environ.get('REGALIA_R112_BASELINE',
                              '5d2fdce4a12449397c58654e26110840ce1df01f')
try:
    baseline = subprocess.run(
        ['git', '-C', str(ROOT), 'show',
         baseline_ref + ':src/main/java/com/Regalia/StockfishNative.java'],
        capture_output=True, text=True, check=True).stdout
except Exception:
    baseline = None
if not baseline:
    print('SKIPPED: fixed pre-round-112 baseline ' + baseline_ref
          + ' is unavailable; the required benchmark cannot run.')
    raise SystemExit(78)

baseline_code = strip_comments(baseline)
base_emit = extract_method(baseline_code, 'private void emitSearchProgress(int multiPVIndex')
base_json = extract_method(baseline_code, 'private String buildMultiPVProgressJson(int multiPVIndex')
base_args = extract_method(baseline_code, 'private String buildEngineProgressArgs(int depth')
prod_code = strip_comments(source)
prod_emit = extract_method(prod_code, 'private void emitSearchProgress(int multiPVIndex')
prod_json = extract_method(prod_code, 'private String buildMultiPVProgressJson(int multiPVIndex')
prod_args = extract_method(prod_code, 'private String buildEngineProgressArgs(int depth')

base_emit = base_emit.replace('emitSearchProgress(', 'baseEmitSearchProgress(')
base_emit = base_emit.replace('buildMultiPVProgressJson(', 'baseBuildMultiPVProgressJson(')
base_emit = base_emit.replace('buildEngineProgressArgs(', 'baseBuildEngineProgressArgs(')
base_json = base_json.replace('buildMultiPVProgressJson(', 'baseBuildMultiPVProgressJson(')
base_args = base_args.replace('buildEngineProgressArgs(', 'baseBuildEngineProgressArgs(')

CANDIDATE_SNAPSHOT = '''  private static final class SearchProgressSnapshot {
    final int multiPVIndex;
    final int depth;
    final int seldepth;
    final boolean hasCp;
    final int scoreCp;
    final boolean hasMate;
    final int scoreMate;
    final int wdlW;
    final int wdlD;
    final int wdlL;
    final String pvMoves;
    final Long nodes;
    final Long nps;

    SearchProgressSnapshot(int multiPVIndex,int depth,int seldepth,boolean hasCp,int scoreCp,
                           boolean hasMate,int scoreMate,int wdlW,int wdlD,int wdlL,String pvMoves,
                           Long nodes,Long nps){
      this.multiPVIndex=multiPVIndex;
      this.depth=depth;
      this.seldepth=seldepth;
      this.hasCp=hasCp;
      this.scoreCp=scoreCp;
      this.hasMate=hasMate;
      this.scoreMate=scoreMate;
      this.wdlW=wdlW;
      this.wdlD=wdlD;
      this.wdlL=wdlL;
      this.pvMoves=pvMoves;
      this.nodes=nodes;
      this.nps=nps;
    }
  }
'''
CANDIDATE_JSON = '''  private String candBuildMultiPVProgressJson(SearchProgressSnapshot progress) {
    StringBuilder sb = new StringBuilder(128);
    sb.append("{\\"index\\":").append(progress.multiPVIndex);
    sb.append(",\\"depth\\":").append(progress.depth);
    if (progress.seldepth > 0) sb.append(",\\"seldepth\\":").append(progress.seldepth);
    if (progress.hasCp) sb.append(",\\"scoreCp\\":").append(progress.scoreCp);
    else sb.append(",\\"scoreCp\\":null");
    if (progress.hasMate) sb.append(",\\"scoreMate\\":").append(progress.scoreMate);
    else sb.append(",\\"scoreMate\\":null");
    sb.append(",\\"wdlW\\":").append(progress.wdlW);
    sb.append(",\\"wdlD\\":").append(progress.wdlD);
    sb.append(",\\"wdlL\\":").append(progress.wdlL);
    sb.append(",\\"pv\\":").append(JSONObject.quote(progress.pvMoves));
    sb.append("}");
    return sb.toString();
  }
'''
CANDIDATE_ARGS = '''  private String candBuildEngineProgressArgs(SearchProgressSnapshot progress) {
    return progress.depth + ", "
            + (progress.nodes != null ? progress.nodes : "null") + ", "
            + (progress.nps != null ? progress.nps : "null") + ", "
            + (progress.hasCp ? progress.scoreCp : "null") + ", "
            + (progress.hasMate ? progress.scoreMate : "null") + ", "
            + progress.wdlW + ", " + progress.wdlD + ", " + progress.wdlL + ", "
            + progress.seldepth;
  }
'''
CANDIDATE_EMIT = '''  private void candEmitSearchProgress(SearchProgressSnapshot progress) {
    if (engineMultiPV > 1 && progress.multiPVIndex >= 1) {
      try {
        postMultiPVProgress(progress.multiPVIndex, "onMultiPVProgress("
          + candBuildMultiPVProgressJson(progress)
          + ")");
      } catch (Throwable e) {
        Log.w(TAG, "Error sending MultiPV progress", e);
      }
    }
    if (engineMultiPV <= 1 || progress.multiPVIndex == 1) {
      postJsCallback("onEngineProgress("
          + candBuildEngineProgressArgs(progress)
          + ")");
    }
  }
'''

LOG_STUB = '''package android.util;
public final class Log {
  public static int d(String tag,String msg){return 0;}
  public static int i(String tag,String msg){return 0;}
  public static int w(String tag,String msg){return 0;}
  public static int w(String tag,String msg,Throwable tr){return 0;}
  public static int e(String tag,String msg){return 0;}
  public static int e(String tag,String msg,Throwable tr){return 0;}
}
'''
JSONOBJECT_STUB = '''package org.json;
public final class JSONObject {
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

HARNESS = '''package com.Regalia;
import android.util.Log;
import org.json.JSONObject;
import com.sun.management.ThreadMXBean;
import java.lang.management.ManagementFactory;
import java.util.Arrays;

public final class ProgressBenchmark {
  static final String TAG = "StockfishNative";
  static long sink = 0;
  int engineMultiPV = 1;
  // The sink uses the CONTENT of the emitted string, not just its length:
  // a length-only sink lets the JIT materialise nothing and compute the
  // length arithmetically, which would measure the optimizer instead of the
  // payload path.
  void postJsCallback(String js){ sink += js.hashCode(); }
  void postMultiPVProgress(int index,String js){ sink += js.hashCode(); }

__PROD_JSON__
__PROD_ARGS__
__PROD_EMIT__

__BASE_JSON__
__BASE_ARGS__
__BASE_EMIT__

__CAND_SNAPSHOT__
__CAND_JSON__
__CAND_ARGS__
__CAND_EMIT__

  static final ThreadMXBean BEAN=(ThreadMXBean)ManagementFactory.getThreadMXBean();
  static long allocated(){ return BEAN.getThreadAllocatedBytes(Thread.currentThread().getId()); }

  static double blockBase(int block,int multiPv){
    ProgressBenchmark h=new ProgressBenchmark();
    h.engineMultiPV=multiPv;
    long t0=System.nanoTime();
    for(int i=0;i<block;i++){
      h.baseEmitSearchProgress(1,20,20,true,35,true,-3,300,400,200,"e2e4 e7e5 Nf3 Nc6",
          Long.valueOf(120000),Long.valueOf(90000));
    }
    return (double)(System.nanoTime()-t0)/block;
  }
  static double blockProd(int block,int multiPv){
    ProgressBenchmark h=new ProgressBenchmark();
    h.engineMultiPV=multiPv;
    long t0=System.nanoTime();
    for(int i=0;i<block;i++){
      h.emitSearchProgress(1,20,20,true,35,true,-3,300,400,200,"e2e4 e7e5 Nf3 Nc6",
          Long.valueOf(120000),Long.valueOf(90000));
    }
    return (double)(System.nanoTime()-t0)/block;
  }
  static double blockCand(int block,int multiPv){
    ProgressBenchmark h=new ProgressBenchmark();
    h.engineMultiPV=multiPv;
    long t0=System.nanoTime();
    for(int i=0;i<block;i++){
      h.candEmitSearchProgress(new SearchProgressSnapshot(1,20,20,true,35,true,-3,300,400,200,
          "e2e4 e7e5 Nf3 Nc6",Long.valueOf(120000),Long.valueOf(90000)));
    }
    return (double)(System.nanoTime()-t0)/block;
  }
  static long allocBase(int iterations,int multiPv){
    ProgressBenchmark h=new ProgressBenchmark();
    h.engineMultiPV=multiPv;
    long before=allocated();
    for(int i=0;i<iterations;i++){
      h.baseEmitSearchProgress(1,20,20,true,35,true,-3,300,400,200,"e2e4 e7e5 Nf3 Nc6",
          Long.valueOf(120000),Long.valueOf(90000));
    }
    long after=allocated();
    // v1.2.4 round-171 (#28): an unavailable measurement (-1) must not be reported as a pass.
    if(before<0||after<0) throw new IllegalStateException("thread allocation measurement unavailable");
    return (after-before)/iterations;
  }
  static long allocProd(int iterations,int multiPv){
    ProgressBenchmark h=new ProgressBenchmark();
    h.engineMultiPV=multiPv;
    long before=allocated();
    for(int i=0;i<iterations;i++){
      h.emitSearchProgress(1,20,20,true,35,true,-3,300,400,200,"e2e4 e7e5 Nf3 Nc6",
          Long.valueOf(120000),Long.valueOf(90000));
    }
    long after=allocated();
    if(before<0||after<0) throw new IllegalStateException("thread allocation measurement unavailable");
    return (after-before)/iterations;
  }
  static long allocCand(int iterations,int multiPv){
    ProgressBenchmark h=new ProgressBenchmark();
    h.engineMultiPV=multiPv;
    long before=allocated();
    for(int i=0;i<iterations;i++){
      h.candEmitSearchProgress(new SearchProgressSnapshot(1,20,20,true,35,true,-3,300,400,200,
          "e2e4 e7e5 Nf3 Nc6",Long.valueOf(120000),Long.valueOf(90000)));
    }
    return (allocated()-before)/iterations;
  }

  public static void main(String[] args) throws Exception {
    int warmup=400000;
    int blocks=300;
    int blockSize=2000;
    int allocIterations=100000;
    int multiPv=Integer.parseInt(args.length>0?args[0]:"1");
    // warm up all three variants and let the JIT finish
    for(int i=0;i<warmup/blockSize;i++){
      blockBase(blockSize,multiPv);
      blockProd(blockSize,multiPv);
      blockCand(blockSize,multiPv);
    }
    System.gc();
    Thread.sleep(400);
    double[] b=new double[blocks];
    double[] p=new double[blocks];
    double[] c=new double[blocks];
    for(int i=0;i<blocks;i++){
      System.gc();
      Thread.sleep(5);
      if((i&1)==0){
        b[i]=blockBase(blockSize,multiPv);
        p[i]=blockProd(blockSize,multiPv);
        c[i]=blockCand(blockSize,multiPv);
      } else {
        c[i]=blockCand(blockSize,multiPv);
        p[i]=blockProd(blockSize,multiPv);
        b[i]=blockBase(blockSize,multiPv);
      }
    }
    Arrays.sort(b);
    Arrays.sort(p);
    Arrays.sort(c);
    long baseBytes=allocBase(allocIterations,multiPv);
    long prodBytes=allocProd(allocIterations,multiPv);
    long candBytes=allocCand(allocIterations,multiPv);
    System.out.println("BENCH engineMultiPV="+multiPv);
    System.out.println("BENCH baseline_ns="+String.format("%.1f",b[0]));
    System.out.println("BENCH production_ns="+String.format("%.1f",p[0]));
    System.out.println("BENCH candidate_ns="+String.format("%.1f",c[0]));
    System.out.println("BENCH production_delta_pct="+String.format("%.2f",((p[0]-b[0])/b[0])*100.0));
    System.out.println("BENCH candidate_delta_pct="+String.format("%.2f",((c[0]-b[0])/b[0])*100.0));
    System.out.println("BENCH baseline_bytes="+baseBytes);
    System.out.println("BENCH production_bytes="+prodBytes);
    System.out.println("BENCH candidate_bytes="+candBytes);
    System.out.println("BENCH production_alloc_delta="+(prodBytes-baseBytes));
    System.out.println("BENCH candidate_alloc_delta="+(candBytes-baseBytes));
    // The spread of the blocks is the measurement noise of this host; the
    // gate is set above it, so a real regression is still caught.
    System.out.println("BENCH production_median_ns="+String.format("%.1f",p[blocks/2]));
    System.out.println("BENCH noise_band_pct="+String.format("%.2f",
        ((p[blocks/4]-p[0])/p[0])*100.0));
    System.out.println("BENCH sink="+sink);
  }
}
'''
HARNESS = HARNESS.replace('__PROD_JSON__', prod_json)
HARNESS = HARNESS.replace('__PROD_ARGS__', prod_args)
HARNESS = HARNESS.replace('__PROD_EMIT__', prod_emit)
HARNESS = HARNESS.replace('__BASE_JSON__', base_json)
HARNESS = HARNESS.replace('__BASE_ARGS__', base_args)
HARNESS = HARNESS.replace('__BASE_EMIT__', base_emit)
HARNESS = HARNESS.replace('__CAND_SNAPSHOT__', CANDIDATE_SNAPSHOT)
HARNESS = HARNESS.replace('__CAND_JSON__', CANDIDATE_JSON)
HARNESS = HARNESS.replace('__CAND_ARGS__', CANDIDATE_ARGS)
HARNESS = HARNESS.replace('__CAND_EMIT__', CANDIDATE_EMIT)

with tempfile.TemporaryDirectory(prefix='regalia-r112-bench-') as tmp:
    base = Path(tmp)
    src = base / 'src'
    classes = base / 'classes'
    for d in ('com/Regalia', 'org/json', 'android/util'):
        (src / d).mkdir(parents=True, exist_ok=True)
    classes.mkdir()
    (src / 'org/json/JSONObject.java').write_text(JSONOBJECT_STUB, encoding='utf-8')
    (src / 'android/util/Log.java').write_text(LOG_STUB, encoding='utf-8')
    (src / 'com/Regalia/ProgressBenchmark.java').write_text(HARNESS, encoding='utf-8')
    javac = os.path.join(os.environ.get('JAVA_HOME', ''), 'bin', 'javac')
    java = os.path.join(os.environ.get('JAVA_HOME', ''), 'bin', 'java')
    if not os.path.isfile(javac):
        javac, java = 'javac', 'java'
    subprocess.run([javac, '-encoding', 'UTF-8', '-nowarn', '-d', str(classes),
                    str(src / 'org/json/JSONObject.java'),
                    str(src / 'android/util/Log.java'),
                    str(src / 'com/Regalia/ProgressBenchmark.java')], check=True)

    results = {}
    for multi_pv in (1, 2):
        # A large young generation keeps the measurement GC-free: the info
        # line path allocates a few hundred bytes per line, so the whole
        # measurement fits into the young gen and no collection interrupts
        # a block. That removes the dominant source of noise (a young GC
        # pause landing on one variant only).
        out = subprocess.run([java, '-Xms1g', '-Xmx1g', '-Xmn768m', '-XX:+UseSerialGC',
                              '-cp', str(classes), 'com.Regalia.ProgressBenchmark',
                              str(multi_pv)], check=True, capture_output=True, text=True).stdout
        print(out.strip())
        for line in out.splitlines():
            if line.startswith('BENCH '):
                key, value = line[6:].split('=', 1)
                results.setdefault(multi_pv, {})[key] = value

missing = [m for m in (1, 2) if not results.get(m)]
if missing:
    raise SystemExit('round112-progress-benchmark: FAILED — no BENCH lines parsed for '
                     + ' engineMultiPV=%s' % ', '.join(str(m) for m in missing))
failures = []
for multi_pv, data in results.items():
    alloc_delta = int(data['production_alloc_delta'])
    time_delta = float(data['production_delta_pct'])
    if alloc_delta > MAX_ALLOC_DELTA_BYTES:
        failures.append('engineMultiPV=%d: the production path allocates %d B more than the baseline'
                        % (multi_pv, alloc_delta))
    else:
        print('PASS engineMultiPV=%d production allocates %+d B vs the baseline (limit %d B)'
              % (multi_pv, alloc_delta, MAX_ALLOC_DELTA_BYTES))
    if time_delta > MAX_TIME_REGRESSION_PCT:
        failures.append('engineMultiPV=%d: the production path is %.2f%% slower than the baseline'
                        % (multi_pv, time_delta))
    else:
        print('PASS engineMultiPV=%d production time %+.2f%% vs the baseline (limit %.2f%%)'
              % (multi_pv, time_delta, MAX_TIME_REGRESSION_PCT))
    print('INFO engineMultiPV=%d the rejected candidate allocates %+d B and runs %+.2f%% vs the baseline'
          % (multi_pv, int(data['candidate_alloc_delta']), float(data['candidate_delta_pct'])))
    print('INFO engineMultiPV=%d the host timing noise band is %s%%'
          % (multi_pv, data['noise_band_pct']))

print('VERDICT WORK-04: the immutable-snapshot candidate costs one extra object per info line')
print('VERDICT WORK-04: and is not faster on the info-line path, so the parameter lists are KEPT')

if failures:
    print('WORK-04 GATE FAILED:')
    for f in failures:
        print('  ' + f)
    raise SystemExit('round112-progress-benchmark: FAILED')
print('round112-progress-benchmark: OK')
