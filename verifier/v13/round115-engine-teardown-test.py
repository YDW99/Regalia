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

"""Round 115 P2-14 / P2-10 / P2-9: engine teardown contracts.

  * P2-14 stopPonder() left the MultiPV rows of the stopped ponder behind, and
         processEngineLine()'s discard paths did not release them either, so a
         later search with a smaller MultiPV published stale lines.
  * P2-10 shutdownInternal() interrupted and joined the heartbeat BEFORE it
         bumped the lifecycle generation and set shutdownRequested, so a tick
         inside that (up to 1s) window could still resurrect the engine.
  * P2-9  restartEngine()'s outer task had no failure path: a throw from
         shutdownInternal() or a rejected nested submission left
         _restartInProgress stuck until the 30s stale threshold expired.

The production methods are extracted and executed against host doubles; the
ordering and structural contracts are asserted on the real source. A fixed
baseline revision must still show the old behaviour.

Run:  JAVA_HOME=<jdk17> python3 verifier/v13/round115-engine-teardown-test.py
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
NATIVE = "src/main/java/com/Regalia/StockfishNative.java"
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


def lock_bodies(source: str, lock: str) -> list[str]:
    """Every `lock` block in source, brace-for-brace.

    The lock text existing (or sitting before a write) proves nothing: an empty
    `synchronized (lock) {}` followed by an unlocked write keeps every offset
    ordered. Callers must look INSIDE these bodies.
    """
    bodies, index = [], source.find(lock)
    while index >= 0:
        bodies.append(method(source[index:], lock))
        index = source.find(lock, index + len(lock))
    return bodies


def toolchain() -> tuple[str, str]:
    # round-122 (R122-16): Path("") is truthy (PosixPath('.')), so the PATH
    #   fallback was dead code — judge the raw env string before building a Path.
    java_home = os.environ.get("JAVA_HOME")
    javac = Path(java_home) / "bin" / "javac" if java_home else shutil.which("javac")
    java = Path(java_home) / "bin" / "java" if java_home else shutil.which("java")
    if not javac or not java or not Path(javac).exists() or not Path(java).exists():
        raise RuntimeError("JDK 17 is required; set JAVA_HOME (no host javac found)")
    return str(javac), str(java)


LOG_STUB = """final class Log {
  static void d(String t, String m) {}
  static void i(String t, String m) {}
  static void w(String t, String m) {}
  static void w(String t, String m, Throwable x) {}
  static void e(String t, String m) {}
  static void e(String t, String m, Throwable x) {}
}
"""

SYSTEM_CLOCK_STUB = """package android.os;
public final class SystemClock {
  public static long elapsedRealtime() { return System.nanoTime() / 1000000L; }
}
"""

# v1.2.4 round-168 (B04): the production defersToAutoConfig() decision, executed on
# host Java for the race (switch turned off before applySettings -> manual branch),
# full-auto, partial-auto and not-owned vectors.
DEFER_HARNESS = '''public final class DeferDecisionHarness {
  static int passed=0,failed=0;
  static void check(boolean ok,String label){
    if(ok){passed++;System.out.println("PASS "+label);}
    else{failed++;System.out.println("FAIL "+label);}
  }
@@HELPER@@
  public static void main(String[] args){
    check(!defersToAutoConfig(false,true,false),"B04 the switch turned off before applySettings (manual branch) is NOT reported as deferred");
    check(defersToAutoConfig(true,true,true),"B04 a full autoConfig detection dispatch is reported as deferred");
    check(defersToAutoConfig(false,true,true),"B04 a partial autoConfig detection dispatch (switch still ON) is reported as deferred");
    check(!defersToAutoConfig(false,false,true),"B04 threads/hash not owned by an imported autoConfig are NOT deferred");
    check(!defersToAutoConfig(false,false,false),"B04 nothing is deferred when autoConfig is off");
    System.out.println("DeferDecisionHarness passed="+passed+" failed="+failed);
    if(failed!=0) throw new AssertionError("B04 deferral decision matrix failed");
  }
}
'''

# v1.2.4 round-168 (C07): host-Java ELO clamp matrix. The REAL EngineConfigHelper /
# EngineSettingsHelper classes are compiled against minimal Android/org.json stubs and
# executed: panel setters clamp 0/500/1320/3190/3500 to 1320..3190; the import validator
# clamps the same numbers and rejects non-integer / NaN strings.
ELO_CONTEXT_STUB = '''package android.content;
public class Context {
  public Context getApplicationContext() { return this; }
}
'''

ELO_LOG_STUB = '''package android.util;
public final class Log {
  public static int d(String t,String m){return 0;}
  public static int i(String t,String m){return 0;}
  public static int w(String t,String m){return 0;}
  public static int w(String t,String m,Throwable x){return 0;}
  public static int e(String t,String m){return 0;}
  public static int e(String t,String m,Throwable x){return 0;}
}
'''

ELO_JSONOBJECT_STUB = r'''package org.json;
public class JSONObject {
  private final java.util.LinkedHashMap<String,Object> map = new java.util.LinkedHashMap<String,Object>();
  public JSONObject(){}
  public JSONObject put(String k,Object v){map.put(k,v);return this;}
  public JSONObject put(String k,int v){map.put(k,Integer.valueOf(v));return this;}
  public JSONObject put(String k,boolean v){map.put(k,Boolean.valueOf(v));return this;}
  public JSONObject put(String k,double v){map.put(k,Double.valueOf(v));return this;}
  public JSONObject put(String k,long v){map.put(k,Long.valueOf(v));return this;}
  public String optString(String k,String def){Object v=map.get(k);return v==null?def:String.valueOf(v);}
  public JSONObject optJSONObject(String k){Object v=map.get(k);return v instanceof JSONObject?(JSONObject)v:null;}
  public JSONObject getJSONObject(String k){Object v=map.get(k);return v instanceof JSONObject?(JSONObject)v:new JSONObject();}
  public String toString(){
    StringBuilder sb=new StringBuilder("{");boolean first=true;
    for(java.util.Map.Entry<String,Object> e:map.entrySet()){
      if(!first)sb.append(',');first=false;
      sb.append('"').append(e.getKey()).append("\":");
      Object v=e.getValue();
      if(v instanceof String)sb.append('"').append(((String)v).replace("\\","\\\\").replace("\"","\\\"")).append('"');
      else if(v instanceof JSONObject||v instanceof JSONArray)sb.append(v.toString());
      else sb.append(String.valueOf(v));
    }
    return sb.append('}').toString();
  }
}
'''

ELO_JSONARRAY_STUB = r'''package org.json;
public class JSONArray {
  private final java.util.ArrayList<Object> list = new java.util.ArrayList<Object>();
  public JSONArray(){}
  public JSONArray(String s){}
  public JSONArray put(Object o){list.add(o);return this;}
  public JSONArray put(int i){list.add(Integer.valueOf(i));return this;}
  public int length(){return list.size();}
  public JSONObject optJSONObject(int i){Object v=(i>=0&&i<list.size())?list.get(i):null;return v instanceof JSONObject?(JSONObject)v:null;}
  public JSONObject getJSONObject(int i){Object v=(i>=0&&i<list.size())?list.get(i):null;return v instanceof JSONObject?(JSONObject)v:new JSONObject();}
  public String toString(){
    StringBuilder sb=new StringBuilder("[");boolean first=true;
    for(Object v:list){
      if(!first)sb.append(',');first=false;
      if(v instanceof String)sb.append('"').append(((String)v).replace("\\","\\\\").replace("\"","\\\"")).append('"');
      else if(v instanceof JSONObject||v instanceof JSONArray)sb.append(v.toString());
      else sb.append(String.valueOf(v));
    }
    return sb.append(']').toString();
  }
}
'''

ELO_JSONEX_STUB = '''package org.json;
public class JSONException extends Exception {
  public JSONException(String m){super(m);}
}
'''

ELO_HARNESS = r"""import com.Regalia.EngineConfigHelper;
import com.Regalia.EngineSettingsHelper;
import android.content.Context;

public final class EloClampHarness {
  static int passed=0, failed=0;
  static void check(boolean ok,String label){
    if(ok){passed++;System.out.println("PASS "+label);}
    else{failed++;System.out.println("FAIL "+label);}
  }
  static final class CfgCb implements EngineConfigHelper.Callbacks {
    boolean ready=false;
    boolean limitEnabled=false;
    int lastElo=-1;
    // v1.2.4 round-172 (B5): refusal switches + JS receipt log for the preset abort checks.
    boolean failLimit=false;
    boolean failLimitRollback=false;
    int limitCalls=0;
    boolean failElo=false;
    java.util.List<String> uci=new java.util.ArrayList<String>();
    java.util.List<String> js=new java.util.ArrayList<String>();
    static boolean anyStartsWith(java.util.List<String> xs,String p){
      for(String x:xs){if(x!=null&&x.startsWith(p))return true;}return false;
    }
    boolean autoConfig=false;
    boolean failAutoConfig=false;
    int autoConfigCalls=0;
    public boolean isEngineReady(){return ready;}
    public boolean isAutoConfigEnabled(){return autoConfig;}
    public int getEngineThreads(){return 4;}
    public int getEngineHash(){return 64;}
    public int getEngineMoveOverhead(){return 30;}
    public int getEngineMultiPV(){return 1;}
    public boolean getEnginePonder(){return false;}
    public boolean getEngineShowWDL(){return false;}
    public int getEngineSkillLevel(){return 20;}
    public boolean getEngineLimitElo(){return limitEnabled;}
    public int getEngineElo(){return lastElo;}
    public boolean setThreadsField(int v){return true;}
    public boolean setHashField(int v){return true;}
    public boolean setMoveOverheadField(int v){return true;}
    public boolean setMultiPVField(int v){return true;}
    public boolean setPonderField(boolean v){return true;}
    public boolean setShowWDLField(boolean v){return true;}
    public boolean setSkillLevelField(int v){return true;}
    public boolean setLimitEloField(boolean v){limitCalls++;if(failLimit)return false;if(failLimitRollback&&!v)return false;limitEnabled=v;return true;}
    public boolean setEloField(int v){if(failElo)return false;lastElo=v;return true;}
    public boolean setAutoConfigField(boolean v){autoConfigCalls++;if(failAutoConfig)return false;autoConfig=v;return true;}
    public boolean engineSupportsOption(String name){return true;}
    public boolean sendSetOptionAndWait(String name,String value){return true;}
    public EngineConfigHelper.OptionBatchResult sendSetOptionBatch(java.util.List<EngineConfigHelper.OptionRequest> options){return null;}
    public void sendUciCommand(String command){uci.add(command);}
    public void notifyEngineInfo(){}
    public void postJsCallback(String jsExpression){js.add(jsExpression);}
    public void postJsCallback(String eventName,Object... args){
      StringBuilder sb=new StringBuilder(String.valueOf(eventName));
      for(Object a:args)sb.append(':').append(a);
      js.add(sb.toString());
    }
  }
  static final class SetCb implements EngineSettingsHelper.Callbacks {
    boolean ready=false, autoConfig=false, applyRet=false, switchOffOnApply=false;
    EngineConfigHelper.ApplyDispatch dispatch=null;
    int applyCalls=0;
    java.util.List<String> js=new java.util.ArrayList<String>();
    java.util.List<String> reasserts=new java.util.ArrayList<String>();
    public String getEngineName(){return "Stockfish";}
    public String getEngineAuthor(){return "A";}
    public String getCurrentEnginePath(){return "";}
    public String getEngineVersion(){return "1";}
    public int getEngineThreads(){return 4;}
    public int getEngineHash(){return 64;}
    public int getEngineMoveOverhead(){return 30;}
    public int getEngineMultiPV(){return 1;}
    public boolean getEnginePonder(){return false;}
    public boolean getEngineShowWDL(){return false;}
    public int getEngineSkillLevel(){return 20;}
    public boolean getEngineLimitElo(){return false;}
    public int getEngineElo(){return 2800;}
    public boolean isAutoConfigEnabled(){return autoConfig;}
    public boolean isEngineReady(){return ready;}
    public void setEngineThreads(int v){}
    public void setEngineHash(int v){}
    public void setEngineMoveOverhead(int v){}
    public void setEngineMultiPV(int v){}
    public void setEnginePonder(boolean v){}
    public void setEngineShowWDL(boolean v){}
    public void setEngineSkillLevel(int v){}
    public void setEngineLimitElo(boolean v){}
    public void setEngineElo(int v){}
    public boolean[] setEngineLimitEloPair(Boolean enabled,Integer elo){return new boolean[]{true,true};}
    public boolean setAutoConfigEnabled(boolean v){autoConfig=v;return true;}
    public void stopAndWaitForBestmove(String callerTag){}
    public boolean applySettings(){applyCalls++;if(switchOffOnApply)autoConfig=false;return applyRet;}
    public EngineConfigHelper.ApplyDispatch lastApplyDispatch(){return dispatch;}
    public void notifyEngineInfo(){}
    public void postJsCallback(String jsExpression){js.add(jsExpression);}
    public void safeExecute(Runnable r,String tag){r.run();}
    public void reassertEngineOption(String name,String value){reasserts.add(name+"="+value);}
  }
  static String lastJs(SetCb cb){return cb.js.isEmpty()?"":cb.js.get(cb.js.size()-1);}
  static boolean hasDeferredKeys(String js){
    return js.contains("\"deferred\":\"autoConfig\"")&&js.contains("\"applied\":false");
  }
  static boolean allApplied(String js){
    return !js.contains("\"deferred\"")&&js.contains("\"applied\":true");
  }
  static int readInt(Object o,String f) throws Exception {
    java.lang.reflect.Field ff=o.getClass().getDeclaredField(f); ff.setAccessible(true); return ff.getInt(o);
  }
  static boolean readBool(Object o,String f) throws Exception {
    java.lang.reflect.Field ff=o.getClass().getDeclaredField(f); ff.setAccessible(true); return ff.getBoolean(o);
  }
  public static void main(String[] args) throws Exception {
    Context ctx=new Context();
    int[] inputs={0,500,1320,3190,3500};
    int[] want={1320,1320,1320,3190,3190};
    for(int i=0;i<inputs.length;i++){
      CfgCb cb=new CfgCb();
      new EngineConfigHelper(ctx,cb).setEngineLimitElo(true,inputs[i]);
      check(cb.lastElo==want[i],"java setEngineLimitElo(true,"+inputs[i]+") persists elo "+want[i]);
      CfgCb cbU=new CfgCb(); cbU.ready=true;
      new EngineConfigHelper(ctx,cbU).setEngineLimitElo(true,inputs[i]);
      check(cbU.uci.contains("setoption name UCI_Elo value "+want[i]),"java setEngineLimitElo(true,"+inputs[i]+") sends UCI_Elo "+want[i]);
      CfgCb cb2=new CfgCb();
      new EngineConfigHelper(ctx,cb2).setElo(inputs[i]);
      check(cb2.lastElo==want[i],"java setElo("+inputs[i]+") persists elo "+want[i]);
      CfgCb cb3=new CfgCb();
      boolean[] res=new EngineConfigHelper(ctx,cb3).setLimitEloPairFromImport(null,Integer.valueOf(inputs[i]));
      check(res.length==2&&res[1]&&cb3.lastElo==want[i],"java setLimitEloPairFromImport(null,"+inputs[i]+") persists elo "+want[i]);
    }
    EngineSettingsHelper sh=new EngineSettingsHelper(ctx,new SetCb());
    java.lang.reflect.Method m=EngineSettingsHelper.class.getDeclaredMethod("validateSetting",String.class,String.class,int.class);
    m.setAccessible(true);
    String[] svals={"0","500","1320","3190","3500"};
    for(int i=0;i<svals.length;i++){
      Object ps=m.invoke(sh,"engine.elo",svals[i],Integer.valueOf(1));
      int v=readInt(ps,"intValue");
      boolean cl=readBool(ps,"clamped");
      check(v==want[i]&&cl==(want[i]!=Integer.parseInt(svals[i])),"java import engine.elo="+svals[i]+" clamps to "+want[i]);
    }
    String[] bad={"2800.5","NaN","abc",""};
    for(String b:bad){
      boolean rejected=false;
      try{ m.invoke(sh,"engine.elo",b,Integer.valueOf(1)); }
      catch(java.lang.reflect.InvocationTargetException e){
        rejected=e.getCause()!=null&&e.getCause().getClass().getSimpleName().equals("ImportRejectException");
      }
      check(rejected,"java import engine.elo='"+b+"' is rejected as not-an-integer");
    }
    // v1.2.4 round-172 (B5): a refused preset pair save must abort the 1-6 branch —
    //   no UCI_LimitStrength true / UCI_Elo, no onGameDifficultyChanged receipt, and the
    //   switch rolled back to its old value (red on the round-171 code that kept sending).
    CfgCb failPreset=new CfgCb(); failPreset.ready=true; failPreset.limitEnabled=false; failPreset.failElo=true;
    new EngineConfigHelper(ctx,failPreset).setGameDifficulty(3);
    check(failPreset.limitEnabled==false&&failPreset.lastElo==-1,
          "preset elo refusal rolls the limitElo switch back to false (no elo persisted)");
    check(!failPreset.uci.contains("setoption name UCI_LimitStrength value true")
          &&!CfgCb.anyStartsWith(failPreset.uci,"setoption name UCI_Elo"),
          "preset elo refusal sends no UCI_LimitStrength true / UCI_Elo");
    check(!CfgCb.anyStartsWith(failPreset.js,"onGameDifficultyChanged"),
          "preset elo refusal sends no onGameDifficultyChanged receipt");
    CfgCb failSwitch=new CfgCb(); failSwitch.ready=true; failSwitch.limitEnabled=false; failSwitch.failLimit=true;
    new EngineConfigHelper(ctx,failSwitch).setGameDifficulty(3);
    check(failSwitch.limitEnabled==false&&failSwitch.lastElo==-1
          &&!failSwitch.uci.contains("setoption name UCI_LimitStrength value true")
          &&!CfgCb.anyStartsWith(failSwitch.uci,"setoption name UCI_Elo")
          &&!CfgCb.anyStartsWith(failSwitch.js,"onGameDifficultyChanged"),
          "preset switch refusal aborts with no UCI send and no receipt");
    // v1.2.4 round-172 (B5 closure): even when the rollback write itself is refused,
    //   the preset must still abort before any UCI send or JS receipt.
    CfgCb failRollback=new CfgCb(); failRollback.ready=true; failRollback.limitEnabled=false;
    failRollback.failElo=true; failRollback.failLimitRollback=true;
    new EngineConfigHelper(ctx,failRollback).setGameDifficulty(3);
    check(failRollback.limitCalls==2&&failRollback.limitEnabled==true&&failRollback.lastElo==-1
          &&!failRollback.uci.contains("setoption name UCI_LimitStrength value true")
          &&!CfgCb.anyStartsWith(failRollback.uci,"setoption name UCI_Elo")
          &&!CfgCb.anyStartsWith(failRollback.js,"onGameDifficultyChanged"),
          "preset elo refusal with refused switch rollback still aborts every UCI/JS send");
    CfgCb okPreset=new CfgCb(); okPreset.ready=true;
    new EngineConfigHelper(ctx,okPreset).setGameDifficulty(3);
    check(okPreset.limitEnabled==true
          &&okPreset.uci.contains("setoption name UCI_LimitStrength value true")
          &&CfgCb.anyStartsWith(okPreset.uci,"setoption name UCI_Elo value ")
          &&CfgCb.anyStartsWith(okPreset.js,"onGameDifficultyChanged:true:"),
          "a successful preset still sends UCI_LimitStrength true + UCI_Elo and the true receipt");
    // v1.2.4 round-173: execute importSettings() end-to-end against the real
    //   EngineSettingsHelper and verify the dispatch record drives the deferral report.
    String importFile="engine.autoConfig=true\nengine.threads=2\nengine.hash=64";
    SetCb cbAutoFull=new SetCb(); cbAutoFull.ready=true; cbAutoFull.autoConfig=true; cbAutoFull.applyRet=true;
    cbAutoFull.dispatch=new EngineConfigHelper.ApplyDispatch(EngineConfigHelper.ApplyDispatch.MODE_AUTO,true,true,true,true,true);
    new EngineSettingsHelper(ctx,cbAutoFull).importSettings(importFile);
    String jsAutoFull=lastJs(cbAutoFull);
    check(cbAutoFull.applyCalls==1&&jsAutoFull.contains("deferred to autoConfig — live engine uses detected values")
          &&hasDeferredKeys(jsAutoFull)&&cbAutoFull.reasserts.isEmpty(),
          "java import MODE_AUTO full dispatch reports Threads/Hash deferred and never reasserts");
    SetCb cbAutoPart=new SetCb(); cbAutoPart.ready=true; cbAutoPart.autoConfig=true; cbAutoPart.applyRet=true;
    cbAutoPart.dispatch=new EngineConfigHelper.ApplyDispatch(EngineConfigHelper.ApplyDispatch.MODE_AUTO,true,true,false,true,true);
    new EngineSettingsHelper(ctx,cbAutoPart).importSettings(importFile);
    String jsAutoPart=lastJs(cbAutoPart);
    check(jsAutoPart.contains("detection dispatched only partially")&&hasDeferredKeys(jsAutoPart)
          &&cbAutoPart.reasserts.isEmpty(),
          "java import MODE_AUTO partial dispatch (1/2) reports partial deferral and no reassert");
    SetCb cbAutoZero=new SetCb(); cbAutoZero.ready=true; cbAutoZero.autoConfig=true; cbAutoZero.applyRet=true;
    cbAutoZero.dispatch=new EngineConfigHelper.ApplyDispatch(EngineConfigHelper.ApplyDispatch.MODE_AUTO,true,false,false,true,true);
    new EngineSettingsHelper(ctx,cbAutoZero).importSettings(importFile);
    String jsAutoZero=lastJs(cbAutoZero);
    check(jsAutoZero.contains("detection dispatched neither Threads nor Hash")&&hasDeferredKeys(jsAutoZero)
          &&cbAutoZero.reasserts.isEmpty(),
          "java import MODE_AUTO zero dispatch reports neither Threads nor Hash deferred and no reassert");
    SetCb cbManual=new SetCb(); cbManual.ready=true; cbManual.autoConfig=true; cbManual.applyRet=false;
    cbManual.dispatch=new EngineConfigHelper.ApplyDispatch(EngineConfigHelper.ApplyDispatch.MODE_MANUAL,true,true,true,false,false);
    new EngineSettingsHelper(ctx,cbManual).importSettings(importFile);
    String jsManual=lastJs(cbManual);
    check(!jsManual.contains("deferred to autoConfig")&&!jsManual.contains("\"deferred\"")
          &&allApplied(jsManual)&&cbManual.reasserts.isEmpty(),
          "java import MODE_MANUAL dispatch reports Threads/Hash applied even when applySettings returned false");
    SetCb cbNone=new SetCb(); cbNone.ready=true; cbNone.autoConfig=true; cbNone.applyRet=false;
    cbNone.dispatch=EngineConfigHelper.ApplyDispatch.NONE;
    new EngineSettingsHelper(ctx,cbNone).importSettings(importFile);
    String jsNone=lastJs(cbNone);
    check(!jsNone.contains("deferred to autoConfig")&&!jsNone.contains("\"deferred\"")
          &&allApplied(jsNone)&&cbNone.reasserts.isEmpty(),
          "java import MODE_NONE dispatch reports Threads/Hash applied with no deferral");
    SetCb cbLegacyOff=new SetCb(); cbLegacyOff.ready=true; cbLegacyOff.autoConfig=true; cbLegacyOff.applyRet=false;
    cbLegacyOff.switchOffOnApply=true; cbLegacyOff.dispatch=null;
    new EngineSettingsHelper(ctx,cbLegacyOff).importSettings(importFile);
    String jsLegacyOff=lastJs(cbLegacyOff);
    check(!jsLegacyOff.contains("deferred to autoConfig")&&!jsLegacyOff.contains("\"deferred\"")
          &&allApplied(jsLegacyOff)&&cbLegacyOff.reasserts.isEmpty(),
          "java import legacy fallback with switch off during applySettings is not reported deferred");
    SetCb cbLegacyOn=new SetCb(); cbLegacyOn.ready=true; cbLegacyOn.autoConfig=true; cbLegacyOn.applyRet=true;
    cbLegacyOn.dispatch=null;
    new EngineSettingsHelper(ctx,cbLegacyOn).importSettings(importFile);
    String jsLegacyOn=lastJs(cbLegacyOn);
    check(jsLegacyOn.contains("deferred to autoConfig — live engine uses detected values")
          &&hasDeferredKeys(jsLegacyOn)&&cbLegacyOn.reasserts.isEmpty(),
          "java import legacy fallback with switch still on reports Threads/Hash deferred");
    SetCb cbNotReady=new SetCb(); cbNotReady.ready=false; cbNotReady.autoConfig=false; cbNotReady.applyRet=false;
    new EngineSettingsHelper(ctx,cbNotReady).importSettings(importFile);
    String jsNotReady=lastJs(cbNotReady);
    check(cbNotReady.applyCalls==0
          &&jsNotReady.contains("engine not ready — threads/hash saved; autoConfig will choose live values on next start")
          &&hasDeferredKeys(jsNotReady)&&cbNotReady.reasserts.isEmpty(),
          "java import while not ready defers Threads/Hash to autoConfig with no applySettings call");
    // v1.2.4 round-184 (A): a refused setAutoConfig() persist aborts the switch change:
    //   the in-memory flag stays at its previous value, only the persist-failure toast
    //   is posted, and no detection/restore work is started.
    CfgCb acRefuseOn=new CfgCb(); acRefuseOn.ready=true; acRefuseOn.autoConfig=false; acRefuseOn.failAutoConfig=true;
    new EngineConfigHelper(ctx,acRefuseOn).setAutoConfig(true);
    check(acRefuseOn.autoConfigCalls==1&&!acRefuseOn.autoConfig
          &&acRefuseOn.js.size()==1&&acRefuseOn.js.get(0).contains("engine_config_save_failed")
          &&acRefuseOn.uci.isEmpty(),
          "setAutoConfig(true) refusal keeps the switch OFF, posts only the save-failed toast and sends no UCI");
    CfgCb acRefuseOff=new CfgCb(); acRefuseOff.ready=true; acRefuseOff.autoConfig=true; acRefuseOff.failAutoConfig=true;
    new EngineConfigHelper(ctx,acRefuseOff).setAutoConfig(false);
    try{ Thread.sleep(120L); }catch(InterruptedException ignored){}
    check(acRefuseOff.autoConfigCalls==1&&acRefuseOff.autoConfig
          &&acRefuseOff.js.size()==1&&acRefuseOff.js.get(0).contains("engine_config_save_failed")
          &&acRefuseOff.uci.isEmpty(),
          "setAutoConfig(false) refusal keeps the switch ON, skips the manual-restore thread and sends no UCI");
    // v1.2.4 round-184 (A): the 7-bucket else branch must abort when the limitElo-off
    //   persist is refused — no UCI_LimitStrength false / Skill Level, no receipt.
    CfgCb offRefuse=new CfgCb(); offRefuse.ready=true; offRefuse.limitEnabled=true; offRefuse.lastElo=1700;
    offRefuse.failLimitRollback=true;
    new EngineConfigHelper(ctx,offRefuse).setGameDifficulty(7);
    check(offRefuse.limitEnabled==true&&offRefuse.lastElo==1700
          &&!offRefuse.uci.contains("setoption name UCI_LimitStrength value false")
          &&!CfgCb.anyStartsWith(offRefuse.uci,"setoption name Skill Level")
          &&!CfgCb.anyStartsWith(offRefuse.js,"onGameDifficultyChanged"),
          "setGameDifficulty(7) refusal aborts before UCI_LimitStrength false / Skill Level / receipt");
    // v1.2.4 round-184 (F-08): identical consecutive difficulty calls are deduplicated;
    //   clearLastApplied() / explicit strength setters invalidate the record and re-dispatch.
    CfgCb dedup=new CfgCb(); dedup.ready=true;
    EngineConfigHelper dedupH=new EngineConfigHelper(ctx,dedup);
    dedupH.setGameDifficulty(3);
    int uciAfterFirst=dedup.uci.size(), jsAfterFirst=dedup.js.size();
    check(dedup.limitEnabled&&dedup.lastElo==2068&&uciAfterFirst==2&&jsAfterFirst==1,
          "first setGameDifficulty(3) persists, sends LimitStrength+Elo and posts one receipt");
    dedupH.setGameDifficulty(3);
    // v1.2.4 round-186 (F-02): dedup sends no UCI but still posts exactly one ACK receipt.
    check(dedup.uci.size()==uciAfterFirst&&dedup.js.size()==jsAfterFirst+1
          &&dedup.js.get(jsAfterFirst).equals("onGameDifficultyChanged:true:2068"),
          "repeat setGameDifficulty(3) is deduplicated: no new UCI and exactly one true:2068 receipt");
    dedupH.clearLastApplied();
    dedupH.setGameDifficulty(3);
    check(dedup.uci.size()==uciAfterFirst+2&&dedup.js.size()==jsAfterFirst+2,
          "clearLastApplied invalidates the difficulty record so the next call re-dispatches");
    int uciBeforeSeven=dedup.uci.size(), jsBeforeSeven=dedup.js.size();
    dedupH.setGameDifficulty(7);
    int uciAfterSeven=dedup.uci.size(), jsAfterSeven=dedup.js.size();
    check(dedup.uci.get(uciAfterSeven-2).equals("setoption name UCI_LimitStrength value false")
          &&dedup.uci.get(uciAfterSeven-1).startsWith("setoption name Skill Level value ")
          &&jsAfterSeven==jsBeforeSeven+1
          &&dedup.js.get(jsAfterSeven-1).equals("onGameDifficultyChanged:false:2068"),
          "setGameDifficulty(7) persists OFF, sends LimitStrength false + Skill Level and posts one receipt");
    dedupH.setGameDifficulty(7);
    check(dedup.uci.size()==uciAfterSeven&&dedup.js.size()==jsAfterSeven+1
          &&dedup.js.get(jsAfterSeven).equals("onGameDifficultyChanged:false:2068"),
          "repeat setGameDifficulty(7) is deduplicated: no new UCI and exactly one false:2068 receipt");
    dedupH.setEngineSkillLevel(10);
    dedupH.setGameDifficulty(8);
    check(dedup.uci.size()>uciAfterSeven&&dedup.js.size()>jsAfterSeven+1,
          "explicit setEngineSkillLevel invalidates the record so setGameDifficulty(8) re-dispatches");
    CfgCb manual8=new CfgCb(); manual8.ready=true; manual8.limitEnabled=true; manual8.lastElo=1500;
    EngineConfigHelper manualH=new EngineConfigHelper(ctx,manual8);
    manualH.setGameDifficulty(8);
    check(manual8.uci.contains("setoption name UCI_LimitStrength value true")
          &&manual8.uci.contains("setoption name UCI_Elo value 1500")
          &&CfgCb.anyStartsWith(manual8.js,"onGameDifficultyChanged:true:1500"),
          "setGameDifficulty(8) asserts the stored manual pair and posts its receipt");
    int manualUci=manual8.uci.size(), manualJs=manual8.js.size();
    manualH.setGameDifficulty(8);
    check(manual8.uci.size()==manualUci&&manual8.js.size()==manualJs+1
          &&manual8.js.get(manualJs).equals("onGameDifficultyChanged:true:1500"),
          "repeat setGameDifficulty(8) is deduplicated: no new UCI and exactly one true:1500 receipt");
    // v1.2.4 round-186 (F-01): forceFullStrength overwrites Skill/LimitStrength, so the
    //   cached difficulty triple must be invalidated; 3/7/8 re-dispatch 2 UCI + 1 receipt.
    for(int lv : new int[]{3,7,8}){
      CfgCb fcb=new CfgCb(); fcb.ready=true;
      if(lv==7){fcb.lastElo=2068;}
      if(lv==8){fcb.limitEnabled=true; fcb.lastElo=1500;}
      EngineConfigHelper fh=new EngineConfigHelper(ctx,fcb);
      fh.setGameDifficulty(lv);
      int beforeForceUci=fcb.uci.size(), beforeForceJs=fcb.js.size();
      fh.forceFullStrength();
      boolean forceSent=fcb.uci.size()==beforeForceUci+2
          &&fcb.uci.get(beforeForceUci).equals("setoption name Skill Level value 20")
          &&fcb.uci.get(beforeForceUci+1).equals("setoption name UCI_LimitStrength value false");
      int afterForceUci=fcb.uci.size(), afterForceJs=fcb.js.size();
      fh.setGameDifficulty(lv);
      boolean reDispatched=fcb.uci.size()==afterForceUci+2
          &&fcb.js.size()==afterForceJs+1;
      boolean receiptOk=false;
      if(reDispatched){
        String r=fcb.js.get(afterForceJs);
        if(lv==3) receiptOk=r.equals("onGameDifficultyChanged:true:2068");
        else if(lv==7) receiptOk=r.equals("onGameDifficultyChanged:false:2068");
        else receiptOk=r.equals("onGameDifficultyChanged:true:1500");
      }
      check(forceSent&&reDispatched&&receiptOk,
            "F-01 forceFullStrength then setGameDifficulty("+lv+") re-dispatches 2 UCI + 1 receipt");
    }
    // Control for F-01: without forceFullStrength repeats stay deduplicated (3 级 covered above).
    manualH.setEngineLimitElo(true,1800);
    manualH.setGameDifficulty(8);
    check(manual8.uci.size()>manualUci&&manual8.uci.contains("setoption name UCI_Elo value 1800"),
          "explicit setEngineLimitElo invalidates the record so setGameDifficulty(8) re-dispatches the new Elo");
    // v1.2.4 round-184 (B2): validateSettings strips a leading UTF-8 BOM before splitting.
    java.lang.reflect.Method vs=EngineSettingsHelper.class.getDeclaredMethod("validateSettings",String.class);
    vs.setAccessible(true);
    java.util.List<?> bomPending=(java.util.List<?>)vs.invoke(sh,"\uFEFFengine.threads=8\nengine.hash=128");
    java.util.List<?> plainPending=(java.util.List<?>)vs.invoke(sh,"engine.threads=8\nengine.hash=128");
    check(bomPending.size()==2&&plainPending.size()==2,
          "validateSettings strips one leading UTF-8 BOM and keeps both keys");
    System.out.println("EloClampHarness passed="+passed+" failed="+failed);
    if(failed!=0) throw new AssertionError("ELO clamp matrix failed");
  }
}
"""

WRITE_BOUNDARY_HARNESS = """import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStreamWriter;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

public final class WriteBoundaryHarness {
  private static final String TAG = "StockfishNative";
  private static final int STATE_NONE = 0;
  private final Object _writerLock = new Object();
  private final Object _discardFlagLock = new Object();
  private final Object stateLock = new Object();
  private volatile int currentState = 4;
  private volatile boolean _goIssuedForCurrentState = false;
  // round-169 (#120): the single discard flag became a per-stop pending count.
  private volatile int _pendingBestmoveDiscards = 0;
  private volatile long _lastStopSeq = 0;
  private volatile long _goDispatchSeq = 0;
  private volatile long _goClaimSeq = 0;
  private volatile long _goSetupSeq = 0;
  private volatile long _goOwnerSetupSeq = 0;
  private volatile long _stopRequestedSeq = 0;
  private volatile boolean engineReady = true;
  private volatile boolean _lastUciWriteFailed = false;
  private volatile OutputStreamWriter engineWriter;
  private volatile Process engineProcess;
  private volatile boolean processAlive = true;
  private long _currentEnq = 0;
  static final class Log {
    static int d(String t, String m) { return 0; }
    static int i(String t, String m) { return 0; }
    static int w(String t, String m) { return 0; }
    static int w(String t, String m, Throwable x) { return 0; }
    static int e(String t, String m) { return 0; }
    static int e(String t, String m, Throwable x) { return 0; }
  }
  final InjectWriter writer;
  static final class InjectWriter extends OutputStreamWriter {
    final WriteBoundaryHarness owner;
    final List<String> lines = new ArrayList<String>();
    boolean stopDuringGoWrite = false;
    boolean claimDuringGoWrite = false;
    InjectWriter(WriteBoundaryHarness owner) {
      super(new ByteArrayOutputStream(), StandardCharsets.UTF_8);
      this.owner = owner;
    }
    @Override public void write(String s) throws IOException {
      if (s != null && s.startsWith("go ")) {
        if (stopDuringGoWrite) {
          stopDuringGoWrite = false;
          owner._lastStopSeq = owner._currentEnq;
          owner._stopRequestedSeq++;
        }
        if (claimDuringGoWrite) {
          claimDuringGoWrite = false;
          owner._goClaimSeq = owner._goDispatchSeq;
        }
      }
      lines.add(s == null ? "" : s.trim());
      super.write(s);
    }
    @Override public void flush() throws IOException { super.flush(); }
  }
  // round-169 (#120): the write path only checks engineProcess != null; a local
  //   Process double avoids depending on /bin/true existing on the host.
  static final class FakeProcess extends Process {
    @Override public java.io.OutputStream getOutputStream() { return new ByteArrayOutputStream(); }
    @Override public java.io.InputStream getInputStream() { return new java.io.ByteArrayInputStream(new byte[0]); }
    @Override public java.io.InputStream getErrorStream() { return new java.io.ByteArrayInputStream(new byte[0]); }
    @Override public int waitFor() { return 0; }
    @Override public int exitValue() { return 0; }
    @Override public void destroy() {}
  }
  WriteBoundaryHarness() throws Exception {
    writer = new InjectWriter(this);
    engineWriter = writer;
    engineProcess = new FakeProcess();
  }
  private boolean isProcessAlive() { return processAlive; }
  private void clearPendingMultiPvJs() {}

@@SEND_COMMANDS@@
@@COMPENSATE@@
@@SETUP_STOP@@

  private static int passed = 0;
  private static int failed = 0;
  private static void report(String name, boolean ok, String detail) {
    if (ok) { passed++; System.out.println("PASS " + name + " :: " + detail); }
    else { failed++; System.out.println("FAIL " + name + " :: " + detail); }
  }

  public static void main(String[] args) throws Exception {
    // 1) stop already covers the queued go at task entry: compensate abandons it.
    WriteBoundaryHarness top = new WriteBoundaryHarness();
    top._lastStopSeq = 1;
    boolean topAbandoned = top.compensateRacedStop(1, "test");
    report("C01 a stop before the queued task abandons at compensateRacedStop",
           topAbandoned && top.currentState == STATE_NONE && !top.writer.lines.contains("go depth 1"),
           "abandoned=" + topAbandoned + " state=" + top.currentState);

    // 2) stop arrives AFTER compensateRacedStop (false) and BEFORE the write boundary:
    //    the boundary sees _lastStopSeq >= enqSeq and writes nothing.
    WriteBoundaryHarness boundary = new WriteBoundaryHarness();
    boolean boundaryTop = boundary.compensateRacedStop(2, "test");
    boundary._lastStopSeq = 2; // direct stop lands in between
    boolean boundarySent = boundary.sendUciCommand("go depth 1", 2);
    report("C01 a stop between compensate check and write boundary cancels the go with no write",
           !boundaryTop && !boundarySent && boundary.writer.lines.isEmpty()
               && !boundary._goIssuedForCurrentState,
           "top=" + boundaryTop + " sent=" + boundarySent + " lines=" + boundary.writer.lines
               + " goIssued=" + boundary._goIssuedForCurrentState);

    // 3) stopArrivedDuringSetup: true covers this epoch and resets the state, false
    //    leaves a still-live task alone.
    WriteBoundaryHarness setupHit = new WriteBoundaryHarness();
    setupHit._lastStopSeq = 3;
    boolean hit = setupHit.stopArrivedDuringSetup(3, "test");
    WriteBoundaryHarness setupMiss = new WriteBoundaryHarness();
    setupMiss._lastStopSeq = 2;
    boolean miss = setupMiss.stopArrivedDuringSetup(3, "test");
    report("C01 stopArrivedDuringSetup distinguishes a covered epoch from a live one",
           hit && setupHit.currentState == STATE_NONE && !miss && setupMiss.currentState == 4,
           "hit=" + hit + " miss=" + miss);

    // 4) active discard-flag branch: a stop lands AFTER the pre-write check while the
    //    go is being written. The unclaimed go is published, the discard flag is armed
    //    and a post-write stop is issued.
    WriteBoundaryHarness active = new WriteBoundaryHarness();
    active._currentEnq = 4;
    active.writer.stopDuringGoWrite = true;
    boolean activeSent = active.sendUciCommand("go depth 1", 4);
    report("C01 a stop during the go write arms the discard flag and issues a post-write stop",
           activeSent && active._goIssuedForCurrentState && active._pendingBestmoveDiscards == 1
               && active.writer.lines.size() == 2
               && "go depth 1".equals(active.writer.lines.get(0))
               && "stop".equals(active.writer.lines.get(1)),
           "sent=" + activeSent + " goIssued=" + active._goIssuedForCurrentState
               + " discards=" + active._pendingBestmoveDiscards + " lines=" + active.writer.lines);

    // 5) inactive discard-flag branch: the reader already claimed this go's bestmove
    //    while the write was in flight (_goClaimSeq == _goDispatchSeq). The stop must
    //    NOT arm the discard flag (no bestmove will consume it) and no stop is issued.
    WriteBoundaryHarness claimed = new WriteBoundaryHarness();
    claimed._currentEnq = 5;
    claimed.writer.stopDuringGoWrite = true;
    claimed.writer.claimDuringGoWrite = true;
    boolean claimedSent = claimed.sendUciCommand("go depth 1", 5);
    report("C01 a stop during the write does not arm the discard flag once the bestmove is claimed",
           claimedSent && !claimed._goIssuedForCurrentState && claimed._pendingBestmoveDiscards == 0
               && claimed.writer.lines.size() == 1 && "go depth 1".equals(claimed.writer.lines.get(0)),
           "sent=" + claimedSent + " goIssued=" + claimed._goIssuedForCurrentState
               + " discards=" + claimed._pendingBestmoveDiscards + " lines=" + claimed.writer.lines
               + " claim=" + claimed._goClaimSeq + "/" + claimed._goDispatchSeq);

    System.out.println("WriteBoundaryHarness: passed=" + passed + " failed=" + failed);
    if (failed != 0) throw new AssertionError("round166 C01 write-boundary contract failed");
  }
}"""


# v1.2.4 round-172 (E1): executes the production stopAndWaitForBestmove() against host
# doubles and pins the unclaimed-search ledger across the wait timeout / hard-stop /
# reader-answered / _wasPondering paths. The hard-stop and reader helpers mirror the
# production writes (engineStop body and the reader's discard consumption) whose
# structure is asserted separately in main().
STOP_WAIT_HARNESS = """import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

public final class StopWaitLedgerHarness {
  private static final String TAG = "StockfishNative";
  private static final int STATE_NONE = 0;
  private static final int STATE_GO = 1;
  private static final int STATE_PONDER = 4;
  private static final long PONDER_STOP_GRACE_MS = 1000L;

  static final class Log {
    static void d(String t, String m) {}
    static void i(String t, String m) {}
    static void w(String t, String m) {}
    static void w(String t, String m, Throwable x) {}
    static void e(String t, String m) {}
    static void e(String t, String m, Throwable x) {}
  }

  final Object _discardFlagLock = new Object();
  final Object stateLock = new Object();
  final Object _stopLatchLock = new Object();
  volatile int currentState = STATE_GO;
  volatile boolean _isPondering = false;
  volatile boolean _goIssuedForCurrentState = false;
  volatile int _pendingBestmoveDiscards = 0;
  volatile long _goDispatchSeq = 0;
  volatile long _goClaimSeq = 0;
  volatile long _goSetupSeq = 0;
  volatile long _stopRequestedSeq = 0;
  volatile boolean engineReady = true;
  volatile Process engineProcess = null;
  CountDownLatch _stopLatch = null;
  final List<String> sent = new ArrayList<String>();
  boolean answerStopLatch = false;
  int delivered = 0;

  void sendUciCommand(String command) {
    sent.add(command);
    if (answerStopLatch && "stop".equals(command)) {
      answerStopLatch = false;
      final CountDownLatch latch;
      synchronized (_stopLatchLock) { latch = _stopLatch; }
      if (latch != null) latch.countDown();
    }
  }
  void sleepGracefully(long ms) {}
  private boolean isProcessAlive() { return true; }
  private void markEngineThreadDead(String reason) {}

@@STOP_WAIT@@

  // Mirrors engineStop()'s ledger write: stateLock -> _discardFlagLock order; an unclaimed
  //   dispatch is accounted by one pending discard and its claim advanced.
  void hardStopDuringWait() {
    synchronized (stateLock) { currentState = STATE_NONE; }
    synchronized (_discardFlagLock) {
      _stopRequestedSeq++;
      _isPondering = false;
      if (_goClaimSeq < _goDispatchSeq) {
        _pendingBestmoveDiscards++;
        _goClaimSeq = _goDispatchSeq;
      }
    }
  }

  // Mirrors the reader's bestmove consumption: a pending discard swallows the result;
  //   otherwise the result is accepted and claims the current dispatch.
  boolean deliverBestmove() {
    synchronized (_discardFlagLock) {
      if (_pendingBestmoveDiscards > 0) { _pendingBestmoveDiscards--; return false; }
      _goIssuedForCurrentState = false;
      _goClaimSeq = _goDispatchSeq;
      delivered++;
      return true;
    }
  }

  private static int passed = 0;
  private static int failed = 0;
  private static void check(boolean ok, String label) {
    if (ok) { passed++; System.out.println("PASS " + label); }
    else { failed++; System.out.println("FAIL " + label); }
  }

  public static void main(String[] args) throws Exception {
    // A) stop wait timeout after a hard stop already accounted the unclaimed dispatch.
    final StopWaitLedgerHarness h1 = new StopWaitLedgerHarness();
    h1.currentState = STATE_GO;
    h1._isPondering = false;
    h1._goIssuedForCurrentState = true;
    h1._goDispatchSeq = 1;
    h1._goClaimSeq = 0;
    Thread stopper = new Thread(new Runnable() {
      public void run() {
        try { Thread.sleep(150L); } catch (InterruptedException e) { return; }
        h1.hardStopDuringWait();
      }
    });
    stopper.start();
    h1.stopAndWaitForBestmove("t1");
    stopper.join(2000L);
    check(h1._pendingBestmoveDiscards == 1 && h1._goClaimSeq == 1 && h1._goDispatchSeq == 1,
          "E1 timeout after a hard stop arms exactly ONE discard (dispatch already accounted)");
    check(!h1._goIssuedForCurrentState && h1.currentState == STATE_NONE && h1.sent.contains("stop"),
          "E1 the timeout path leaves the state idle and sends stop");
    h1._goDispatchSeq++; // next search C registers dispatch 2
    boolean lateA = h1.deliverBestmove();
    boolean ownC = h1.deliverBestmove();
    check(!lateA && ownC && h1._pendingBestmoveDiscards == 0 && h1.delivered == 1,
          "E1 the late A bestmove is discarded and the next search C keeps its own bestmove");

    // B) _wasPondering with an ALREADY-CLAIMED dispatch: no extra discard may be armed.
    StopWaitLedgerHarness h2 = new StopWaitLedgerHarness();
    h2.currentState = STATE_PONDER;
    h2._isPondering = true;
    h2._goIssuedForCurrentState = false;
    h2._goDispatchSeq = 1;
    h2._goClaimSeq = 1;
    h2.stopAndWaitForBestmove("t2");
    check(h2._pendingBestmoveDiscards == 0 && h2._goClaimSeq == h2._goDispatchSeq,
          "E1 _wasPondering with an already-claimed dispatch arms NO discard");
    check(h2.currentState == STATE_NONE && h2.sent.contains("stop"),
          "E1 _wasPondering still stops the engine and clears the state");

    // C) _wasPondering with an unclaimed dispatch still arms exactly one discard.
    StopWaitLedgerHarness h3 = new StopWaitLedgerHarness();
    h3.currentState = STATE_PONDER;
    h3._isPondering = true;
    h3._goDispatchSeq = 1;
    h3._goClaimSeq = 0;
    h3.stopAndWaitForBestmove("t3");
    check(h3._pendingBestmoveDiscards == 1 && h3._goClaimSeq == 1 && !h3.deliverBestmove(),
          "E1 _wasPondering with an unclaimed dispatch arms exactly ONE discard for its late bestmove");

    // D) the reader answers the stop latch during the wait: no discard, claim resolved.
    StopWaitLedgerHarness h4 = new StopWaitLedgerHarness();
    h4.currentState = STATE_GO;
    h4._goIssuedForCurrentState = true;
    h4._goDispatchSeq = 1;
    h4._goClaimSeq = 0;
    h4.answerStopLatch = true;
    h4.stopAndWaitForBestmove("t4");
    check(h4._pendingBestmoveDiscards == 0 && h4._goClaimSeq == 1,
          "E1 a reader-answered stop wait resolves the claim without arming a discard");

    // E) pure timeout (no hard stop): arms one discard for the unclaimed dispatch.
    StopWaitLedgerHarness h5 = new StopWaitLedgerHarness();
    h5.currentState = STATE_GO;
    h5._isPondering = false;
    h5._goIssuedForCurrentState = true;
    h5._goDispatchSeq = 1;
    h5._goClaimSeq = 0;
    h5.stopAndWaitForBestmove("t5");
    check(h5._pendingBestmoveDiscards == 1 && h5._goClaimSeq == 1,
          "E1 a pure stop/wait timeout arms one discard for the unclaimed dispatch");
    h5._goDispatchSeq++; // next search C
    boolean lateA5 = h5.deliverBestmove();
    boolean ownC5 = h5.deliverBestmove();
    check(!lateA5 && ownC5 && h5._pendingBestmoveDiscards == 0 && h5.delivered == 1,
          "E1 pure timeout: the late result is discarded and the next search accepted");

    System.out.println("StopWaitLedgerHarness passed=" + passed + " failed=" + failed);
    if (failed != 0) throw new AssertionError("round-172 unclaimed-search ledger contract failed");
  }
}
"""

HARNESS = """import android.os.SystemClock;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Future;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

public final class @@CLASS@@ {
  private static final String TAG = "StockfishNative";
  private static final int STATE_NONE = 0;
  private static final int STATE_PONDER = 4;
  private static final String ENGINE_ERROR_RESTART = "engine_restart_failed";
  private static final long RESTART_STALE_THRESHOLD_MS = 30000L;

  // ---- production state ---------------------------------------------------
  volatile boolean _isPondering = true;
  // v1.2.4 round-117 (R117-19): stopPonder() now decides under _discardFlagLock
  //   whether a "go ponder" was actually written. The fixed baseline never reads
  //   this field, so declaring it keeps both harness shapes compilable.
  volatile boolean _goIssuedForCurrentState = true;
  // v1.2.4 round-118 (R118-02): stopPonder() now bumps _stopRequestedSeq so the
  //   write-side compensation in sendUciCommand() can see a stop that lands while
  //   "go ponder" is being written.
  volatile long _stopRequestedSeq = 0;
  // The fixed baseline still arms/clears the single boolean; the candidate counts pending
  // discards per stopped search (round-169 #120). Both fields exist so either shape compiles.
  volatile boolean _discardingPonderBestmove = false;
  volatile int _pendingBestmoveDiscards = 0;
  final Object _discardFlagLock = new Object();
  final Object stateLock = new Object();
  volatile int currentState = STATE_PONDER;
  volatile long _lastStopSeq = 0;
  final AtomicInteger _cmdSeq = new AtomicInteger(0);
  final ConcurrentHashMap<Integer, Object> _multiPVData =
      new ConcurrentHashMap<Integer, Object>();
  final List<String> sent = new ArrayList<String>();
  // v1.2.4 round-171 (#36): stopPonder records the accounted dispatch in the unclaimed ledger.
  volatile long _goDispatchSeq = 1;
  volatile long _goClaimSeq = 0;

  final Object _restartLock = new Object();
  volatile boolean _restartInProgress = false;
  volatile long _restartStartTimeMs = 0L;
  volatile boolean shutdownRequested = false;
  volatile boolean _externalShutdownRequested = false;
  // v1.2.4 round-175 (P1-01): restartEngine's final generation re-check and
  //   shutdown-flag resets share this lock with shutdownInternal().
  final Object _readyPublishLock = new Object();
  volatile boolean initStarted = false;
  final AtomicInteger _lifecycleGeneration = new AtomicInteger(0);
  final List<String> errors = new ArrayList<String>();

  // ---- host doubles -------------------------------------------------------
  static final class InlineExecutor implements ExecutorService {
    boolean reject = false;
    boolean shutdown = false;
    public void execute(Runnable runnable) {
      if (reject || shutdown) throw new RejectedExecutionException("fixture");
      runnable.run();
    }
    public boolean isShutdown() { return shutdown; }
    public boolean isTerminated() { return shutdown; }
    public boolean awaitTermination(long timeout, TimeUnit unit) { return true; }
    public void shutdown() { shutdown = true; }
    public List<Runnable> shutdownNow() { shutdown = true; return new ArrayList<Runnable>(); }
    public <T> Future<T> submit(Callable<T> task) { throw new UnsupportedOperationException(); }
    public <T> Future<T> submit(Runnable task, T result) { throw new UnsupportedOperationException(); }
    public Future<?> submit(Runnable task) { throw new UnsupportedOperationException(); }
    public <T> List<Future<T>> invokeAll(Collection<? extends Callable<T>> tasks) { throw new UnsupportedOperationException(); }
    public <T> List<Future<T>> invokeAll(Collection<? extends Callable<T>> tasks, long t, TimeUnit u) { throw new UnsupportedOperationException(); }
    public <T> T invokeAny(Collection<? extends Callable<T>> tasks) { throw new UnsupportedOperationException(); }
    public <T> T invokeAny(Collection<? extends Callable<T>> tasks, long t, TimeUnit u) { throw new UnsupportedOperationException(); }
  }
  boolean nextExecutorRejects = false;
  ExecutorService _engineExecutor = new InlineExecutor();
  static final class HealthMonitor {
    int recoveries = 0;
    int getRecoveryCount() { return recoveries; }
    void resetRecoveryCount() { recoveries = 0; }
  }
  final HealthMonitor _engineHealthMonitor = new HealthMonitor();
  boolean shutdownThrows = false;
  boolean startThrows = false;
  int startCalls = 0;

  void sendUciCommand(String command) { sent.add(command); }
  // v1.2.4 round-124 (CR-6 / B23): stopPonder() decides and writes under _writerLock
  //   through the raw writer; the doubles keep both harness shapes compilable and
  //   record the same command stream the assertions read.
  final Object _writerLock = new Object();
  int clearedMultiPv = 0;
  void clearPendingMultiPvJs() { clearedMultiPv++; }
  boolean writeUciLineLocked(String command) { sent.add(command); return true; }
  final List<String> posted = new ArrayList<String>();
  void postJsCallback(String js) { posted.add(js); }
  boolean isEnglishMode() { return false; }
  String escapeJsString(String value) { return "'" + value + "'"; }
  static final String UNKNOWN_AUTHOR = "Unknown";
  void cleanupEngineResources() {}
  void postEngineError(String code, Throwable cause) { errors.add(code); }
  void shutdownInternal() { shutdownInternal(false); }
  void shutdownInternal(boolean externalRequest) {
    if (shutdownThrows) throw new IllegalStateException("shutdown fixture");
    if (externalRequest) _externalShutdownRequested = true;
    shutdownRequested = true;
  }
  void startEngine() {
    startCalls++;
    if (startThrows) throw new IllegalStateException("start fixture");
  }
  ExecutorService createEngineExecutor() {
    InlineExecutor executor = new InlineExecutor();
    executor.reject = nextExecutorRejects;
    return executor;
  }
  void clearRestartInProgress() {
    synchronized (_restartLock) { _restartInProgress = false; }
  }

@@STOP_PONDER@@

@@RESTART@@

  private static int passed = 0;
  private static int failed = 0;

  private static void report(String name, boolean ok, String detail) {
    if (ok) { passed++; System.out.println("PASS " + name + " :: " + detail); }
    else { failed++; System.out.println("FAIL " + name + " :: " + detail); }
  }

  public static void main(String[] args) {
    boolean expectOld = @@EXPECT_OLD@@;

    // --- P2-14: stopPonder must drop the stopped ponder's MultiPV rows -----
    @@CLASS@@ p = new @@CLASS@@();
    p._multiPVData.put(1, "row-1");
    p._multiPVData.put(2, "row-2");
    p.stopPonder();
    if (expectOld) {
      report("baseline control: stopPonder keeps the MultiPV rows",
             p._multiPVData.size() == 2, "rows=" + p._multiPVData.size());
    } else {
      report("stopPonder drops the stopped ponder's MultiPV rows",
             p._multiPVData.isEmpty(), "rows=" + p._multiPVData.size());
      report("stopPonder still arms the discard flag and sends stop",
             p._pendingBestmoveDiscards == 1 && p.sent.contains("stop"),
             "discards=" + p._pendingBestmoveDiscards + " sent=" + p.sent);
    }

    // --- round-117 (R117-19): an UNCOMMITTED ponder must arm nothing --------
    //   startPonder() sets _isPondering BEFORE its late stopArrivedDuringSetup()
    //   re-check and BEFORE "go ponder" is written. A stopPonder() landing in
    //   that window used to arm _discardingPonderBestmove although the task then
    //   abandons itself: no bestmove ever consumes the flag, so the NEXT
    //   legitimate search's bestmove was swallowed and the AI stalled until its
    //   safety timer. The baseline arms unconditionally, so this block is
    //   candidate-only.
    if (!expectOld) {
      @@CLASS@@ q = new @@CLASS@@();
      q._isPondering = true;
      q._goIssuedForCurrentState = false;
      q._multiPVData.put(3, "row-3");
      q.stopPonder();
      report("an uncommitted ponder arms no discard flag and sends no stop",
             q._pendingBestmoveDiscards == 0 && !q.sent.contains("stop"),
             "discards=" + q._pendingBestmoveDiscards + " sent=" + q.sent);
      report("an uncommitted ponder keeps rows that may belong to an earlier search",
             q._multiPVData.size() == 1, "rows=" + q._multiPVData.size());
      report("an uncommitted ponder still leaves the state machine idle",
             q.currentState == STATE_NONE, "state=" + q.currentState);
    }

    // --- P2-9: a failing restart must not leave the restart lock stuck ------
    @@CLASS@@ r1 = new @@CLASS@@();
    r1.shutdownThrows = true;
    boolean r1Threw = false;
    try { r1.restartEngine(); } catch (Throwable t) { r1Threw = true; }
    if (expectOld) {
      report("baseline control: a throwing shutdown escapes and leaves _restartInProgress stuck",
             r1Threw && r1._restartInProgress,
             "threw=" + r1Threw + " inProgress=" + r1._restartInProgress);
    } else {
      report("a throwing shutdownInternal clears the restart lock",
             !r1._restartInProgress, "inProgress=" + r1._restartInProgress);
      report("a throwing shutdownInternal reports one RESTART error",
             r1.errors.size() == 1 && ENGINE_ERROR_RESTART.equals(r1.errors.get(0)),
             "errors=" + r1.errors);
    }

    @@CLASS@@ r2 = new @@CLASS@@();
    r2.restartEngine();
    if (expectOld) {
      report("baseline control: the restart path still runs",
             r2.startCalls == 1, "starts=" + r2.startCalls);
    } else {
      report("an undisturbed restart still starts the engine exactly once",
             r2.startCalls == 1 && !r2._restartInProgress,
             "starts=" + r2.startCalls + " inProgress=" + r2._restartInProgress);
    }

    @@CLASS@@ r3 = new @@CLASS@@();
    ((InlineExecutor) r3._engineExecutor).reject = true;
    r3.nextExecutorRejects = true;   // the retry submission is rejected too
    boolean r3Threw = false;
    try { r3.restartEngine(); } catch (Throwable t) { r3Threw = true; }
    if (expectOld) {
      report("baseline control: a rejected retry escapes and leaves the lock to the stale threshold",
             r3Threw && r3._restartInProgress,
             "threw=" + r3Threw + " inProgress=" + r3._restartInProgress);
    } else {
      report("a rejected restart submission never leaves the lock stuck",
             !r3Threw && !r3._restartInProgress,
             "threw=" + r3Threw + " inProgress=" + r3._restartInProgress);
    }

    System.out.println("@@CLASS@@: passed=" + passed + " failed=" + failed);
    if (failed != 0) throw new AssertionError("round115 teardown contract failed");
  }
}
"""



READYOK_HARNESS = '''import java.util.ArrayDeque;
public final class ReadyOkDequeueHarness {
  private static final String TAG = "StockfishNative";
  static final class Log {
    static void d(String t,String m){}
    static void w(String t,String m){}
  }
  static final class ReadyOkRequest {
    final long sessionId;
    final String label;
    boolean cancelled=false;
    ReadyOkRequest(long sessionId,String label){this.sessionId=sessionId;this.label=label;}
    void cancelForTeardown(){cancelled=true;}
  }
  final Object _readyOkLock = new Object();
  final ArrayDeque<ReadyOkRequest> _pendingReadyOkRequests = new ArrayDeque<ReadyOkRequest>();
  volatile long _engineSessionId = 0;
  volatile Thread _readyOkOwnerReader = null;
@@DEQUEUE@@
  public static void main(String[] args) {
    ReadyOkDequeueHarness h = new ReadyOkDequeueHarness();
    h._readyOkOwnerReader = Thread.currentThread();
    h._engineSessionId = 7L;
    ReadyOkRequest a = new ReadyOkRequest(7L,"A");
    ReadyOkRequest b = new ReadyOkRequest(7L,"B");
    h._pendingReadyOkRequests.add(a);
    h._pendingReadyOkRequests.add(b);
    ReadyOkRequest first = h.dequeueReadyOkRequest();
    boolean firstOk = first == a && h._pendingReadyOkRequests.size() == 1
        && h._pendingReadyOkRequests.peekFirst() == b;
    ReadyOkRequest second = h.dequeueReadyOkRequest();
    boolean secondOk = second == b && h._pendingReadyOkRequests.isEmpty();
    ReadyOkRequest old = new ReadyOkRequest(6L,"OLD");
    ReadyOkRequest c = new ReadyOkRequest(7L,"C");
    h._pendingReadyOkRequests.add(old);
    h._pendingReadyOkRequests.add(c);
    ReadyOkRequest rejected = h.dequeueReadyOkRequest();
    boolean oldOk = rejected == null && old.cancelled && h._pendingReadyOkRequests.size() == 1
        && h._pendingReadyOkRequests.peekFirst() == c;
    h._readyOkOwnerReader = new Thread();
    ReadyOkRequest retired = h.dequeueReadyOkRequest();
    boolean retiredOk = retired == null && h._pendingReadyOkRequests.size() == 1
        && h._pendingReadyOkRequests.peekFirst() == c;
    System.out.println("READYOK_FIFO first=" + firstOk + " second=" + secondOk
        + " oldSession=" + oldOk + " retired=" + retiredOk);
    if (!(firstOk && secondOk && oldOk && retiredOk)) {
      throw new AssertionError("readyok dequeue contract failed");
    }
  }
}
'''

def build(class_name: str, source: str, expect_old: bool) -> str:
    return (
        HARNESS.replace("@@CLASS@@", class_name)
        .replace("@@EXPECT_OLD@@", "true" if expect_old else "false")
        .replace("@@STOP_PONDER@@", method(source, "public void stopPonder()"))
        .replace("@@RESTART@@", method(source, "public void restartEngine()"))
    )


def main() -> int:
    javac, java = toolchain()
    production = read_source(NATIVE, None)

    # --- structural contracts ------------------------------------------------
    shutdown = method(production, "private void shutdownInternal(boolean externalRequest)")
    lock = shutdown.find("synchronized (_readyPublishLock)")
    interrupt = shutdown.find(".interrupt();")
    assert min(lock, interrupt) >= 0, "shutdownInternal lost a marker"
    # The CRITICAL SECTION itself, not a text position: moving the closing brace
    # above these writes keeps every offset ordered while publishing them unlocked.
    lock_body = method(shutdown, "synchronized (_readyPublishLock)")
    external = lock_body.find("_externalShutdownRequested = true;")
    bump = lock_body.find("_lifecycleGeneration.incrementAndGet();")
    flag = lock_body.find("shutdownRequested = true;")
    ready_ok = lock_body.find("synchronized (_readyOkLock)")
    assert min(external, bump, flag, ready_ok) >= 0, \
        "the external marker, generation and shutdownRequested must share _readyPublishLock"
    assert external < bump < flag < ready_ok, \
        "the external marker, generation and shutdownRequested must share _readyPublishLock"
    assert shutdown.find(lock_body) + len(lock_body) < interrupt, \
        "the lifecycle generation / shutdownRequested must be set BEFORE the heartbeat join"
    print("PASS shutdownInternal seals external and lifecycle state before interrupting the heartbeat")

    reader = method(production, "private void processEngineLine(String line)")
    clears = reader.count("_multiPVData.clear();")
    # v1.2.4 round-175 (P1-16): production has FOUR discard-path clears
    #   (pending-discard latch release, stopLatch branch, _shouldDiscard branch,
    #   handleBestMove pre-check). The old `>= 3` threshold let deletion of any one
    #   of them — including the core _shouldDiscard repair — pass the gate.
    assert clears == 4, \
        "the four discard paths must release the stale MultiPV rows (found %d)" % clears
    print("PASS the four discard paths release the stale MultiPV rows (%d clears)" % clears)

    # v1.2.4 round-163 (C3-1): the reader must bind the held-move slot to the ack
    # owner captured at claim time and drop a superseded bestmove instead of
    # polluting the newer request's held slot.
    assert "boolean claimedAckPending = false;" in production and "long claimedAckOwner = 0L;" in production, \
        "C3-1: the reader does not capture the go-start ack owner"
    assert "handleBestMove(bestMove, claimedJsRequestId, claimedAckPending," in production, \
        "C3-1: the captured ack owner/pending flag is not passed to handleBestMove"
    # v1.2.4 round-168 (C05): the two reads must be INSIDE the SAME synchronized
    #   (_goStartAckLock) body. Comparing text offsets accepted a lock that ended before
    #   the reads; lock_bodies() extracts the real brace-matched bodies.
    ack_locked = any("claimedAckPending = _goStartAckPending;" in body
                     and "claimedAckOwner = _goStartAckOwner;" in body
                     for body in lock_bodies(production, "synchronized (_goStartAckLock)"))
    assert ack_locked, \
        "C3-1: the ack owner is not claimed under _goStartAckLock with the pending flag"
    best = method(production, "private void handleBestMove(String uciMove, long jsRequestId, boolean claimedAckPending,")
    assert "long claimedAckOwner, long claimedGoSeq, long claimedSetupSeq)" in production, \
        "C3-1: handleBestMove signature lost the claimed ack owner"
    # v1.2.4 round-171 (#11): offsets alone did not require a lock — prove the guard and
    #   the held-move write sit inside the SAME synchronized (_goStartAckLock) body.
    ack_body_locked = any("_goStartAckOwner != claimedAckOwner" in body
                          and "_heldBestMoveUci = uciMove;" in body
                          for body in lock_bodies(best, "synchronized (_goStartAckLock)"))
    assert ack_body_locked, \
        "C3-1: the ack-owner guard and the held-move write must share one _goStartAckLock body"
    assert "if (!claimedAckPending || claimedAckOwner == 0L" in best, \
        "C3-1: an unpending/zero owner bestmove can still be held for a newer request"
    print("PASS C3-1 the held bestmove slot is bound to the go-start ack owner")

    # v1.2.4 round-163 (C3-2): every ponder clear goes through the ownership lock;
    # startPonder publishes _isPondering and its setup generation together.
    # v1.2.4 round-167 (K99/K100): every check below runs on the lock BODY — the lock
    #   text existing (or an offset being ordered) accepted an empty lock block.
    assert "private void _clearPonderingFlag()" in production, \
        "C3-2: the locked ponder-clear helper disappeared"
    clear_helper = method(production, "private void _clearPonderingFlag()")
    clear_locks = lock_bodies(clear_helper, "synchronized (_discardFlagLock)")
    assert any("_isPondering = false;" in body for body in clear_locks), \
        "C3-2: _clearPonderingFlag must clear the flag INSIDE the _discardFlagLock body"
    assert clear_helper.count("_isPondering = false;") == \
        sum(body.count("_isPondering = false;") for body in clear_locks), \
        "C3-2: _clearPonderingFlag writes _isPondering outside the _discardFlagLock body"
    start_ponder = method(production, "public void startPonder(")
    assert start_ponder.count("_isPondering = true;") == 1, \
        "C3-2: startPonder has an unlocked _isPondering=true assignment"
    sp_body = next((body for body in lock_bodies(start_ponder, "synchronized (_discardFlagLock)")
                    if "_isPondering = true;" in body), "")
    sp_if = sp_body.find("if (_isPondering)")
    sp_set = sp_body.find("_isPondering = true;")
    sp_seq = sp_body.find("_goSetupSeq++;")
    assert sp_body and 0 <= sp_if < sp_set < sp_seq, \
        "C3-2: startPonder must check/set _isPondering and bump _goSetupSeq inside one lock body"
    ponderhit = method(production, "public void ponderHit()")
    assert any("if (_wasPondering) _isPondering = false;" in body
               for body in lock_bodies(ponderhit, "synchronized (_discardFlagLock)")), \
        "C3-2: ponderhit must check/clear _isPondering INSIDE the _discardFlagLock body"
    stop_p = method(production, "public void stopPonder()")
    assert any("if (_wasPondering) _isPondering = false;" in body
               for body in lock_bodies(stop_p, "synchronized (_discardFlagLock)")), \
        "C3-2: stopPonder must check/clear _isPondering INSIDE the _discardFlagLock body"
    # v1.2.4 round-172 (E1): the unclaimed-search ledger is wired on all three stop paths.
    assert any("_armDiscard = _goIssuedForCurrentState && _goClaimSeq < _goDispatchSeq;" in body
               and "_pendingBestmoveDiscards++;" in body and "_goClaimSeq = _goDispatchSeq;" in body
               for body in lock_bodies(stop_p, "synchronized (_discardFlagLock)")), \
        "E1: stopPonder must arm its discard only for an unclaimed dispatch (ledger)"
    engine_stop = method(production, "public void engineStop()")
    assert any("_armDiscard = _goClaimSeq < _goDispatchSeq;" in body
               and "_pendingBestmoveDiscards++;" in body and "_goClaimSeq = _goDispatchSeq;" in body
               for body in lock_bodies(engine_stop, "synchronized (_discardFlagLock)")), \
        "E1: engineStop must arm its discard from the unclaimed ledger inside _discardFlagLock"
    stop_wait = method(production, "private void stopAndWaitForBestmove(String callerTag)")
    pondered = method(stop_wait, "if (_wasPondering) {")
    pondered_locks = lock_bodies(pondered, "synchronized (_discardFlagLock)")
    assert any("_pendingBestmoveDiscards++;" in body and "if (_goClaimSeq < _goDispatchSeq)" in body
               for body in pondered_locks), \
        "E1: _wasPondering must arm a discard ONLY when _goClaimSeq < _goDispatchSeq"
    assert pondered.count("_pendingBestmoveDiscards++;") == \
        sum(body.count("_pendingBestmoveDiscards++;") for body in pondered_locks), \
        "E1: _wasPondering arms a discard outside the _discardFlagLock body"
    assert stop_wait.count("if (_goClaimSeq < _goDispatchSeq)") >= 2, \
        "E1: both the _wasPondering and timeout paths must consult the unclaimed ledger"
    print("PASS E1 the unclaimed-search ledger is wired through stopPonder/engineStop/stopAndWait")
    reset_m = method(production, "private void resetEngineRuntimeState()")
    assert any("_isPondering = false;" in body
               for body in lock_bodies(reset_m, "synchronized (_discardFlagLock)")), \
        "C3-2: resetEngineRuntimeState must clear _isPondering INSIDE the _discardFlagLock body"
    handle_best = method(production, "private void handleBestMove(String uciMove, long jsRequestId, boolean claimedAckPending,")
    assert any("_isPondering = false;" in body
               for body in lock_bodies(handle_best, "synchronized (_discardFlagLock)")), \
        "C3-2: handleBestMove clears _isPondering outside the ownership lock body"
    print("PASS C3-2 every ponder state transition is serialized under _discardFlagLock")

    restart = method(production, "public void restartEngine()")
    assert "catch (Throwable t)" in restart and "clearRestartInProgress();" in restart, \
        "restartEngine lost its failure path"
    print("PASS restartEngine has a failure path that clears the restart lock")

    # v1.2.4 round-166 (C01): engine cancel interleaving contract.
    assert "private boolean compensateRacedStop(long enqueuedSeq, String tag)" in production
    assert "private boolean stopArrivedDuringSetup(long enqueuedSeq, String tag)" in production
    assert "if (_lastStopSeq >= enqueuedSeq)" in production
    ready_ok = method(production, "private void onEngineReadyOk()")
    assert "dequeueReadyOkRequest()" in ready_ok and "confirmReadyOkRequest(request)" in ready_ok, \
        "C01: onEngineReadyOk must drain and confirm the next pending readyok request"
    dequeue = method(production, "private ReadyOkRequest dequeueReadyOkRequest()")
    assert "_pendingReadyOkRequests" in dequeue and "pollFirst" in dequeue, \
        "C01: readyok dequeue must be FIFO (pollFirst) under the readyok lock"
    print("PASS C01 engine cancel interleaving contract (compensation, setup stop, readyok FIFO)")

    # v1.2.4 round-168 (B04): extract the pure deferral-decision helper from the production
    # settings importer and execute its matrix on host Java.
    settings_source = read_source("src/main/java/com/Regalia/EngineSettingsHelper.java", None)
    defer_helper = method(settings_source, "static boolean defersToAutoConfig(")
    assert "autoConfigOwnsImportedThreadsHash && autoConfigEnabled" in defer_helper, \
        "B04: the deferral decision must require autoConfig to be enabled at dispatch time"
    source_import = method(settings_source, "private void markDeferredToAutoConfig(")
    assert "defersToAutoConfig(deferredToAutoConfig, autoConfigOwnsImportedThreadsHash," in settings_source, \
        "B04: the deferral report must use the dispatch-time decision, not the file flag alone"
    defer_harness = DEFER_HARNESS.replace("@@HELPER@@", defer_helper)

    # v1.2.4 round-168 (C07): the two real config/settings classes are compiled with the
    # host stubs below and their ELO clamp matrices executed by EloClampHarness.
    elo_config_src = read_source("src/main/java/com/Regalia/EngineConfigHelper.java", None)
    elo_settings_src = read_source("src/main/java/com/Regalia/EngineSettingsHelper.java", None)

    try:
        baseline_source = read_source(NATIVE, BASELINE_REF)
    except Exception:
        print("SKIPPED: fixed baseline " + BASELINE_REF
              + " is unavailable; the required A/B control cannot run.")
        return 78
    baseline_shutdown = method(baseline_source, "private void shutdownInternal()")
    assert baseline_shutdown.find("_lifecycleGeneration.incrementAndGet();") \
        > baseline_shutdown.find("_heartbeatThread.interrupt();"), \
        "the baseline already seals before the join — pick an older fixed revision"
    print("PASS the fixed baseline predates the round-115 teardown guards")

    candidate = build("TeardownHarness", production, False)
    control = build("TeardownBaselineHarness", baseline_source, True)
    readyok_src = READYOK_HARNESS.replace(
        "@@DEQUEUE@@", method(production, "private ReadyOkRequest dequeueReadyOkRequest()"))
    stop_wait_src = STOP_WAIT_HARNESS.replace(
        "@@STOP_WAIT@@", method(production, "private void stopAndWaitForBestmove(String callerTag)"))
    boundary_src = (WRITE_BOUNDARY_HARNESS
                    .replace('@@SEND_COMMANDS@@',
                             method(production, 'private synchronized boolean sendUciCommand(String command)')
                             + '\n\n'
                             + method(production, 'private synchronized boolean sendUciCommand(String command, long enqSeq)'))
                    .replace('@@COMPENSATE@@',
                             method(production, 'private boolean compensateRacedStop(long enqueuedSeq, String tag)'))
                    .replace('@@SETUP_STOP@@',
                             method(production, 'private boolean stopArrivedDuringSetup(long enqueuedSeq, String tag)')))
    with tempfile.TemporaryDirectory(prefix="regalia-r115-teardown-") as temp:
        root = Path(temp)
        (root / "src" / "android" / "os").mkdir(parents=True)
        (root / "src" / "Log.java").write_text(LOG_STUB, encoding="utf-8")
        (root / "src" / "android" / "os" / "SystemClock.java").write_text(
            SYSTEM_CLOCK_STUB, encoding="utf-8")
        (root / "src" / "TeardownHarness.java").write_text(candidate, encoding="utf-8")
        (root / "src" / "TeardownBaselineHarness.java").write_text(control, encoding="utf-8")
        (root / "src" / "WriteBoundaryHarness.java").write_text(boundary_src, encoding="utf-8")
        (root / "src" / "StopWaitLedgerHarness.java").write_text(stop_wait_src, encoding="utf-8")
        (root / "src" / "ReadyOkDequeueHarness.java").write_text(readyok_src, encoding="utf-8")
        (root / "src" / "DeferDecisionHarness.java").write_text(defer_harness, encoding="utf-8")
        (root / "src" / "android" / "content").mkdir(parents=True)
        (root / "src" / "android" / "util").mkdir(parents=True)
        (root / "src" / "org" / "json").mkdir(parents=True)
        (root / "src" / "com" / "Regalia").mkdir(parents=True)
        (root / "src" / "android" / "content" / "Context.java").write_text(ELO_CONTEXT_STUB, encoding="utf-8")
        (root / "src" / "android" / "util" / "Log.java").write_text(ELO_LOG_STUB, encoding="utf-8")
        (root / "src" / "org" / "json" / "JSONObject.java").write_text(ELO_JSONOBJECT_STUB, encoding="utf-8")
        (root / "src" / "org" / "json" / "JSONArray.java").write_text(ELO_JSONARRAY_STUB, encoding="utf-8")
        (root / "src" / "org" / "json" / "JSONException.java").write_text(ELO_JSONEX_STUB, encoding="utf-8")
        (root / "src" / "com" / "Regalia" / "EngineConfigHelper.java").write_text(elo_config_src, encoding="utf-8")
        (root / "src" / "com" / "Regalia" / "EngineSettingsHelper.java").write_text(elo_settings_src, encoding="utf-8")
        (root / "src" / "EloClampHarness.java").write_text(ELO_HARNESS, encoding="utf-8")
        classes = root / "classes"
        classes.mkdir()
        compiled = subprocess.run(
            [javac, "-encoding", "UTF-8", "-nowarn", "-d", str(classes),
             str(root / "src" / "Log.java"),
             str(root / "src" / "android" / "os" / "SystemClock.java"),
             str(root / "src" / "TeardownHarness.java"),
             str(root / "src" / "TeardownBaselineHarness.java"),
             str(root / "src" / "WriteBoundaryHarness.java"),
             str(root / "src" / "StopWaitLedgerHarness.java"),
             str(root / "src" / "ReadyOkDequeueHarness.java"),
             str(root / "src" / "DeferDecisionHarness.java"),
             str(root / "src" / "android" / "content" / "Context.java"),
             str(root / "src" / "android" / "util" / "Log.java"),
             str(root / "src" / "org" / "json" / "JSONObject.java"),
             str(root / "src" / "org" / "json" / "JSONArray.java"),
             str(root / "src" / "org" / "json" / "JSONException.java"),
             str(root / "src" / "com" / "Regalia" / "EngineConfigHelper.java"),
             str(root / "src" / "com" / "Regalia" / "EngineSettingsHelper.java"),
             str(root / "src" / "EloClampHarness.java")],
            text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
        )
        if compiled.returncode:
            print(compiled.stdout)
            print("FAIL the harness sources did not compile")
            return 1
        results = [
            subprocess.run([java, "-cp", str(classes), name],
                           text=True, stdout=subprocess.PIPE,
                           stderr=subprocess.STDOUT, timeout=120)
            for name in ("TeardownHarness", "TeardownBaselineHarness", "WriteBoundaryHarness",
                         "StopWaitLedgerHarness", "ReadyOkDequeueHarness", "DeferDecisionHarness",
                         "EloClampHarness")
        ]
    for result in results:
        print(result.stdout, end="")
    if any(result.returncode for result in results):
        print("round115-engine-teardown-test: FAIL")
        return 1
    print("round115-engine-teardown-test: OK")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
