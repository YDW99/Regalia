#!/usr/bin/env python3
# Copyright (C) 2026 Regalia
#
# AI-GEN: AI assisted
# This code was AI-assisted and has been reviewed for GPL v3 compliance.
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

"""Round-112 WORK-04: the search-progress payload equivalence gate.

WORK-04 asked for the three search-progress helpers to take a private
immutable SearchProgressSnapshot instead of 13 / 11 / 11 POSITIONAL
parameters. The variant was implemented, measured and REJECTED: it was
byte-equivalent but measurably slower on the info-line path (see
verifier/v13/round112-progress-benchmark.py), so the parameter lists stay.

This test is the equivalence gate for that decision. It compares THREE
implementations over the same matrix:

  * the PRODUCTION code (the parameter lists that stay),
  * the BASELINE (git HEAD - what the production code must still match),
  * the CANDIDATE (the immutable snapshot variant that was rejected),
    carried here so the finding stays reproducible.

For every case the three must emit the same bytes:
  * buildMultiPVProgressJson: the JSON must be identical for every
    combination of index / depth / seldepth / cp / mate / WDL / PV, which
    covers the field order, the null representation, the WDL values and the
    PV escaping;
  * buildEngineProgressArgs: the argument list must be identical, including
    the null representation of nodes and nps;
  * emitSearchProgress: the emitted callback strings must be identical for
    the single-PV channel (engineMultiPV == 1), the MultiPV channel
    (engineMultiPV > 1, index >= 1) and the index-1 live channel
    (engineMultiPV > 1, index == 1). The GO / HINT / EVAL channels all
    funnel through this one method.

Run:  JAVA_HOME=<jdk> python3 verifier/v13/round112-progress-snapshot-test.py
"""
from pathlib import Path
import os
import re
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[2]
PRODUCTION = ROOT / 'src/main/java/com/Regalia/StockfishNative.java'

if not PRODUCTION.is_file():
    raise SystemExit('FAIL production StockfishNative.java is missing')
source = PRODUCTION.read_text(encoding='utf-8')

failures = []


def check(ok, label):
    if ok:
        print('PASS ' + label)
    else:
        failures.append(label)
        print('FAIL ' + label)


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


baseline = None
try:
    baseline = subprocess.run(['git', '-C', str(ROOT), 'show',
                               'HEAD:src/main/java/com/Regalia/StockfishNative.java'],
                              capture_output=True, text=True, check=True).stdout
except Exception:
    baseline = None
candidate_src = (ROOT / 'src/main/java/com/Regalia/StockfishNative.java').read_text(encoding='utf-8')
if baseline and baseline == candidate_src:
    print('NOTE SKIP: HEAD already carries the round-112 StockfishNative.java, so this tree has '
          'no pre-change equivalence oracle.')
    raise SystemExit(0)
if not baseline:
    print('NOTE SKIP: the git baseline of StockfishNative.java is not available in this tree; '
          'the equivalence oracle would be unverifiable.')
    raise SystemExit(0)

baseline_code = strip_comments(baseline)
base_emit = extract_method(baseline_code, 'private void emitSearchProgress(int multiPVIndex')
base_json = extract_method(baseline_code, 'private String buildMultiPVProgressJson(int multiPVIndex')
base_args = extract_method(baseline_code, 'private String buildEngineProgressArgs(int depth')

prod_code = strip_comments(source)
prod_emit = extract_method(prod_code, 'private void emitSearchProgress(int multiPVIndex')
prod_json = extract_method(prod_code, 'private String buildMultiPVProgressJson(int multiPVIndex')
prod_args = extract_method(prod_code, 'private String buildEngineProgressArgs(int depth')

check(prod_emit != '' and prod_json != '' and prod_args != '',
      'the production parameter-list implementation is present')
check('SearchProgressSnapshot' not in prod_code,
      'the rejected snapshot variant is NOT in the production code')

# The rejected CANDIDATE: the immutable snapshot variant, kept here so the
# finding stays reproducible.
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

# The baseline and the production copy keep their names; the candidate uses
# the cand* prefix so all three can live in one harness.
base_emit = base_emit.replace('emitSearchProgress(', 'baseEmitSearchProgress(')
base_emit = base_emit.replace('buildMultiPVProgressJson(', 'baseBuildMultiPVProgressJson(')
base_emit = base_emit.replace('buildEngineProgressArgs(', 'baseBuildEngineProgressArgs(')
base_json = base_json.replace('buildMultiPVProgressJson(', 'baseBuildMultiPVProgressJson(')
base_args = base_args.replace('buildEngineProgressArgs(', 'baseBuildEngineProgressArgs(')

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
      else if(c==8){sb.append((char)92).append('b');}
      else if(c==12){sb.append((char)92).append('f');}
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
import java.util.ArrayList;
import java.util.List;
import java.util.Random;
public final class ProgressSnapshotHarness {
  static final String TAG = "StockfishNative";
  static final List<String> emitted = new ArrayList<String>();
  int engineMultiPV = 1;
  void postJsCallback(String js){ emitted.add(js); }
  void postMultiPVProgress(int index,String js){ emitted.add("M"+index+":"+js); }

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

  public static void main(String[] args){
    Random rnd=new Random(20261205L);
    int mismatches=0;
    int cases=0;
    String[] pvs={
      "",
      "e2e4 e7e5",
      "a b c",
      "quote:" + (char)34 + " backslash:" + (char)92 + " tab:" + (char)9,
      "unicode: \u4e2d \u6587 \u00e9",
      "sep:" + (char)0x2028 + "par:" + (char)0x2029,
      "ctrl:" + (char)1 + (char)31,
      "long:" + repeat("x",200)
    };
    for(int i=0;i<pvs.length;i++){
      for(int j=0;j<40;j++){
        int multiPVIndex = (j%7==0)?1:1+rnd.nextInt(4);
        int depth=rnd.nextInt(60);
        int seldepth=(j%5==0)?0:rnd.nextInt(60);
        boolean hasCp=(j%3!=0);
        int scoreCp=rnd.nextInt(2000)-1000;
        boolean hasMate=(j%4==0);
        int scoreMate=rnd.nextInt(20)-10;
        int wdlW=(j%6==0)?-1:rnd.nextInt(1000);
        int wdlD=(j%6==0)?-1:rnd.nextInt(1000);
        int wdlL=(j%6==0)?-1:rnd.nextInt(1000);
        Long nodes=(j%2==0)?null:Long.valueOf(rnd.nextInt(1000000));
        Long nps=(j%3==0)?null:Long.valueOf(rnd.nextInt(1000000));
        String pv=pvs[i];
        cases++;
        // --- the MultiPV JSON payload
        String prodJson=new ProgressSnapshotHarness().buildMultiPVProgressJson(
            multiPVIndex,depth,seldepth,hasCp,scoreCp,hasMate,scoreMate,wdlW,wdlD,wdlL,pv);
        String baseJson=new ProgressSnapshotHarness().baseBuildMultiPVProgressJson(
            multiPVIndex,depth,seldepth,hasCp,scoreCp,hasMate,scoreMate,wdlW,wdlD,wdlL,pv);
        String candJson=new ProgressSnapshotHarness().candBuildMultiPVProgressJson(
            new SearchProgressSnapshot(multiPVIndex,depth,seldepth,hasCp,scoreCp,hasMate,
                scoreMate,wdlW,wdlD,wdlL,pv,nodes,nps));
        if(!prodJson.equals(baseJson)){mismatches++;System.out.println("MISMATCH prod/base json");}
        if(!candJson.equals(baseJson)){mismatches++;System.out.println("MISMATCH cand/base json");}
        // --- the onEngineProgress argument list
        String prodArgs=new ProgressSnapshotHarness().buildEngineProgressArgs(
            depth,nodes,nps,hasCp,scoreCp,hasMate,scoreMate,wdlW,wdlD,wdlL,seldepth);
        String baseArgs=new ProgressSnapshotHarness().baseBuildEngineProgressArgs(
            depth,nodes,nps,hasCp,scoreCp,hasMate,scoreMate,wdlW,wdlD,wdlL,seldepth);
        String candArgs=new ProgressSnapshotHarness().candBuildEngineProgressArgs(
            new SearchProgressSnapshot(multiPVIndex,depth,seldepth,hasCp,scoreCp,hasMate,
                scoreMate,wdlW,wdlD,wdlL,pv,nodes,nps));
        if(!prodArgs.equals(baseArgs)){mismatches++;System.out.println("MISMATCH prod/base args");}
        if(!candArgs.equals(baseArgs)){mismatches++;System.out.println("MISMATCH cand/base args");}
        // --- the emitted callbacks (single PV / MultiPV / index-1 channels)
        for(int mpv=1;mpv<=3;mpv++){
          emitted.clear();
          ProgressSnapshotHarness h1=new ProgressSnapshotHarness();
          h1.engineMultiPV=mpv;
          h1.emitSearchProgress(multiPVIndex,depth,seldepth,hasCp,scoreCp,hasMate,scoreMate,
              wdlW,wdlD,wdlL,pv,nodes,nps);
          List<String> prodOut=new ArrayList<String>(emitted);
          emitted.clear();
          ProgressSnapshotHarness h2=new ProgressSnapshotHarness();
          h2.engineMultiPV=mpv;
          h2.baseEmitSearchProgress(multiPVIndex,depth,seldepth,hasCp,scoreCp,hasMate,scoreMate,
              wdlW,wdlD,wdlL,pv,nodes,nps);
          List<String> baseOut=new ArrayList<String>(emitted);
          emitted.clear();
          ProgressSnapshotHarness h3=new ProgressSnapshotHarness();
          h3.engineMultiPV=mpv;
          h3.candEmitSearchProgress(new SearchProgressSnapshot(multiPVIndex,depth,seldepth,hasCp,
              scoreCp,hasMate,scoreMate,wdlW,wdlD,wdlL,pv,nodes,nps));
          List<String> candOut=new ArrayList<String>(emitted);
          cases++;
          if(!prodOut.equals(baseOut)){mismatches++;System.out.println("MISMATCH prod/base emit");}
          if(!candOut.equals(baseOut)){mismatches++;System.out.println("MISMATCH cand/base emit");}
        }
      }
    }
    System.out.println("cases="+cases+" mismatches="+mismatches);
    if(mismatches!=0) throw new AssertionError("the emitted bytes changed");
    System.out.println("progress-snapshot-checks passed");
  }
  static String repeat(String s,int n){
    StringBuilder sb=new StringBuilder();
    for(int i=0;i<n;i++) sb.append(s);
    return sb.toString();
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

with tempfile.TemporaryDirectory(prefix='regalia-r112-progress-') as tmp:
    base = Path(tmp)
    src = base / 'src'
    classes = base / 'classes'
    for d in ('com/Regalia', 'org/json', 'android/util'):
        (src / d).mkdir(parents=True, exist_ok=True)
    classes.mkdir()
    (src / 'org/json/JSONObject.java').write_text(JSONOBJECT_STUB, encoding='utf-8')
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
    (src / 'android/util/Log.java').write_text(LOG_STUB, encoding='utf-8')
    (src / 'com/Regalia/ProgressSnapshotHarness.java').write_text(HARNESS, encoding='utf-8')
    javac = os.path.join(os.environ.get('JAVA_HOME', ''), 'bin', 'javac')
    java = os.path.join(os.environ.get('JAVA_HOME', ''), 'bin', 'java')
    if not os.path.isfile(javac):
        javac, java = 'javac', 'java'
    subprocess.run([javac, '-encoding', 'UTF-8', '-nowarn', '-d', str(classes),
                    str(src / 'org/json/JSONObject.java'),
                    str(src / 'android/util/Log.java'),
                    str(src / 'com/Regalia/ProgressSnapshotHarness.java')], check=True)
    out = subprocess.run([java, '-cp', str(classes), 'com.Regalia.ProgressSnapshotHarness'],
                         check=True, capture_output=True, text=True).stdout
    print(out.strip())

if failures:
    raise SystemExit('round112-progress-snapshot-test: FAILED ' + ', '.join(failures))
print('round112-progress-snapshot-test: OK')
