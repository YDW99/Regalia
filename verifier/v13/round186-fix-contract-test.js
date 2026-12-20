#!/usr/bin/env node
// Copyright (C) 2026 Regalia
//
// AI-GEN: AI assisted
// This code was AI-assisted and has been reviewed for AGPL v3 compliance.
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU Affero General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
// GNU Affero General Public License for more details.
//
// You should have received a copy of the GNU Affero General Public License
// along with this program. If not, see <https://www.gnu.org/licenses/>.

/* v1.2.4 round-186 contract tests.
 * F-01/F-02 difficulty invalidation + ACK receipts, M-1 (companion round186-pgn-linear-test.js),
 * UI-1 high-contrast ◒ switch placement, UI-2 bilingual marker tips, P3-1 WebViewHardening,
 * P3-2 path log redaction (real javac/JVM probe), P3-3 canonicalCacheDir, P3-4 canonical
 * MediaStore path. */
'use strict';
const fs=require('fs'),os=require('os'),path=require('path'),vm=require('vm'),cp=require('child_process');
const H=require('./bundle-harness.js');
const ROOT=H.root;
let passed=0,failed=0;
function check(ok,label,detail){if(ok){passed++;console.log('PASS '+label);}else{failed++;console.log('FAIL '+label+(detail===undefined?'':' :: '+JSON.stringify(detail)));}}
function read(rel){return fs.readFileSync(path.join(ROOT,rel),'utf8');}
function bodyAfter(src,marker){
  const i=src.indexOf(marker);if(i<0)return '';
  const open=src.indexOf('{',i);if(open<0)return '';
  let d=0,str=null,lc=false,bc=false,esc=false;
  for(let p=open;p<src.length;p++){
    const ch=src[p],nx=src[p+1];
    if(lc){if(ch==='\n')lc=false;continue;}
    if(bc){if(ch==='*'&&nx==='/'){bc=false;p++;}continue;}
    if(str){if(esc){esc=false;continue;}if(ch==='\\'){esc=true;continue;}if(ch===str)str=null;continue;}
    if(ch==='/'&&nx==='/'){lc=true;p++;continue;}
    if(ch==='/'&&nx==='*'){bc=true;p++;continue;}
    if(ch==="'"||ch==='"'||ch==='`'){str=ch;continue;}
    if(ch==='{')d++;else if(ch==='}'){d--;if(d===0)return src.slice(open+1,p);}
  }
  return '';
}
function extractJavaMethod(src,sig){
  const i=src.indexOf(sig);if(i<0)return '';
  const open=src.indexOf('{',i+sig.length);if(open<0)return '';
  let d=0,lc=false,bc=false,str=null,chr=false,esc=false;
  for(let p=open;p<src.length;p++){
    const ch=src[p],nx=src[p+1];
    if(lc){if(ch==='\n')lc=false;continue;}
    if(bc){if(ch==='*'&&nx==='/'){bc=false;p++;}continue;}
    if(str){if(esc){esc=false;continue;}if(ch==='\\'){esc=true;continue;}if(ch===str)str=null;continue;}
    if(chr){if(esc){esc=false;continue;}if(ch==='\\'){esc=true;continue;}if(ch==="'")chr=false;continue;}
    if(ch==='/'&&nx==='/'){lc=true;p++;continue;}
    if(ch==='/'&&nx==='*'){bc=true;p++;continue;}
    if(ch==='"'){str='"';continue;}
    if(ch==="'"){chr=true;continue;}
    if(ch==='{')d++;else if(ch==='}'){d--;if(d===0)return src.slice(i,p+1);}
  }
  return '';
}

// ================= A: UI-1 high-contrast switch =================
{
  const uiInter=read('src/main/assets/chess.src/ui-interactions.js');
  const uiJs=read('src/main/assets/chess.src/ui.js');
  const tpl=read('src/main/assets/chess.src/index.html.tpl');
  const stats=read('src/main/assets/stats.html');
  const inner=bodyAfter(uiInter,'function _a11yContrastBtnInner(');
  check(inner.includes('◒')&&!inner.includes('◐')&&!inner.includes('font-size'),
    'A01 _a11yContrastBtnInner uses ◒ at inherited size without the oversized inline span',inner);
  check(uiJs.includes('_hdrTopActionsHtml')&&uiJs.includes('class="hdr-top-actions"')
    &&uiJs.includes('class="hdr-btn-lg" style="white-space:nowrap" id="btnContrast"')
    &&uiJs.indexOf("_hdrTopActionsHtml+'<div class=\"ev\"")>0
    &&!uiJs.includes("+_hdrContrastBtnHtml+_hdrSoundBtnHtml+"),
    'A02 ui.js wraps #btnContrast + language button in .hdr-top-actions and removes it from .hdr-tools');
  check(tpl.includes('.hdr-top-actions{display:flex;align-items:center;gap:6px;flex-shrink:0}'),
    'A03 index.html.tpl keeps the single .hdr-top-actions flex child CSS rule');
  check(stats.includes('◒')&&!stats.includes('◐'),'A04 stats.html syncs ◒ and drops the old ◐ glyph');
  const sb=H.makeSandbox();H.loadProductionBundle(sb);const run=c=>H.run(sb,c);
  const zh=run("(function(){const pv=_lang;_lang='zh';const h=_buildRenderHTML(_computeRenderState()).h;_lang=pv;return h;})()");
  const en=run("(function(){const pv=_lang;_lang='en';const h=_buildRenderHTML(_computeRenderState()).h;_lang=pv;return h;})()");
  const z=/(<div class="hdr-top-actions">[\s\S]*?<\/div>)/.exec(zh),e=/(<div class="hdr-top-actions">[\s\S]*?<\/div>)/.exec(en);
  check(!!z&&z[1].includes('id="btnContrast"')&&z[1].includes('◒')&&z[1].includes('高对比度')&&z[1].includes('(开)')
    &&z[1].indexOf('id="btnContrast"')<z[1].indexOf('onclick="toggleLang()"'),
    'A05 Chinese render keeps ◒ 高对比度 (开) immediately left of the language button in hdr-top-actions');
  check(!!e&&e[1].includes('id="btnContrast"')&&e[1].includes('◒')&&e[1].includes('High contrast')&&/\((On|Off)\)/.test(e[1])
    &&e[1].indexOf('id="btnContrast"')<e[1].indexOf('onclick="toggleLang()"'),
    'A06 English render keeps ◒ High contrast (On/Off) immediately left of the language button');
  const switchTag=/<button[^>]*id="btnContrast"[^>]*>/.exec(zh);
  check(!!switchTag&&/class="hdr-btn-lg"/.test(switchTag[0])&&/role="switch"/.test(switchTag[0])
    &&/aria-checked="true"/.test(switchTag[0])&&/aria-label="高对比度"/.test(switchTag[0])
    &&/onclick="toggleA11yContrast\(\)"/.test(switchTag[0]),
    'A07 rendered #btnContrast keeps hdr-btn-lg + role=switch + aria-checked + aria-label + onclick');
}

// ================= B: UI-2 marker tips =================
{
  const game=read('src/main/assets/chess.src/game-logic.js');
  const bundle=read('src/main/assets/chess.html');
  const zhC='点击🔁后，再点击格子添加/取消易位标记（仅对在初始行上的同色车生效）';
  const enC='Tap🔁, then tap a square to toggle the castle marker (only valid on same-color rooks on the initial rank)';
  const zhE='点击⚡后，再点击格子添加/取消过路兵标记（棋盘上最多 1 个，必须与走棋方不同色的兵同格，该兵位于第 4/5 行，且其左或右侧有相邻的异色兵可吃过路兵）';
  const enE='Tap⚡, then tap a square to toggle the en-passant marker (max 1 on board; must share the square with an opposite-color pawn on rank 4/5, with an adjacent enemy pawn that can capture it)';
  check(game.includes("'setup_castle_marker_tip':{zh:'"+zhC+"',en:'"+enC+"'},")
    &&game.includes("'setup_ep_marker_tip':{zh:'"+zhE+"',en:'"+enE+"'},"),
    'B01 UI-2 four marker tip strings match the requested wording verbatim');
  check(!game.includes('点击后，再点击格子')&&!game.includes('Tap, then tap a square to toggle the castle marker')
    &&!game.includes('Tap, then tap a square to toggle the en-passant marker'),
    'B02 UI-2 old prefix-less wording no longer exists in game-logic.js');
  check(bundle.includes(zhC)&&bundle.includes(enC)&&bundle.includes(zhE)&&bundle.includes(enE),
    'B03 rebuilt chess.html bundle embeds all four new marker tip strings');
  const sb=H.makeSandbox();H.loadProductionBundle(sb);const run=c=>H.run(sb,c);
  const zh=run("(function(){const pv=setupMode;setupMode=true;const o=_renderSetupPanel('');setupMode=pv;return o;})()");
  const en=run("(function(){const pv=setupMode,lv=_lang;setupMode=true;_lang='en';const o=_renderSetupPanel('');setupMode=pv;_lang=lv;return o;})()");
  check(zh.includes('title="'+zhC+'"')&&zh.includes('title="'+zhE+'"')&&zh.includes('>'+zhC+'</span>')&&zh.includes('>'+zhE+'</span>'),
    'B04 Chinese setup panel renders both button titles and both hint rows with 🔁/⚡');
  check(en.includes('title="'+enC+'"')&&en.includes('title="'+enE+'"')&&en.includes('>'+enC+'</span>')&&en.includes('>'+enE+'</span>'),
    'B05 English setup panel renders both button titles and both hint rows with 🔁/⚡');
}

// ================= C: F-01 / F-02 =================
{
  const java=read('src/main/java/com/Regalia/EngineConfigHelper.java');
  const force=bodyAfter(java,'public void forceFullStrength()');
  const iSkill=force.indexOf('sendUciCommand("setoption name Skill Level value 20")');
  const iLimit=force.indexOf('sendUciCommand("setoption name UCI_LimitStrength value false")');
  const iInv=force.indexOf('invalidateDifficultyLocked();');
  check(iSkill>=0&&iLimit>iSkill&&iInv>iLimit&&force.indexOf('_engineOptionSendLock')<iInv,
    'C01 F-01 forceFullStrength invalidates the difficulty record after both UCI sends inside the send lock');
  const setDiff=bodyAfter(java,'public void setGameDifficulty(int level)');
  check(setDiff.includes('callbacks.postJsCallback("onGameDifficultyChanged", true, elo);')
    &&setDiff.includes('callbacks.postJsCallback("onGameDifficultyChanged", storedLimit, storedElo);')
    &&setDiff.includes('callbacks.postJsCallback("onGameDifficultyChanged", false, retainedEloBefore);'),
    'C02 F-02 all three deduplicated early-return branches post the exact ACK parameters');
  check((setDiff.match(/difficultyMatchesLocked\(/g)||[]).length===3
    &&(java.match(/difficultyMatchesLocked\(/g)||[]).length>=4,
    'C03 F-02 difficulty dedup remains three-branch and round184 F-03 count is unchanged');
  // Refused persistence branches: no receipt between the failed persist call and return.
  const failLimit=/if \(!persistField\(callbacks\.setLimitEloField\(false\), PREF_LIMIT_ELO\)\) \{[\s\S]*?return;/.exec(setDiff);
  const failPreset=/if \(!pairSaved\) \{[\s\S]*?return;/.exec(setDiff);
  check(!!failLimit&&!failLimit[0].includes('postJsCallback')&&!!failPreset&&!failPreset[0].includes('postJsCallback'),
    'C04 F-02 persistence failure branches still return without posting a difficulty receipt');
  const sb=H.makeSandbox();H.loadProductionBundle(sb);const run=c=>H.run(sb,c);
  const r=JSON.parse(run("(function(){try{AndroidBridge.setEngineLimitElo=function(l,e){return e;};engineSettingsData={limitStrength:true,elo:2068,threads:4,hash:64,multiPV:1};setPendingDifficultyLevel(3);onGameDifficultyChanged(true,2068);var a=[_pendingDifficultyLevel,getDispatchAILevel(),getEffectiveAILevel()];setPendingDifficultyLevel(3);onGameDifficultyChanged(true,2068);var b=[_pendingDifficultyLevel,getDispatchAILevel(),getEffectiveAILevel()];setConfigElo(2800);var c=[_pendingDifficultyLevel,getDispatchAILevel(),getEffectiveAILevel(),engineSettingsData.elo,engineSettingsData.limitStrength];setPendingDifficultyLevel(7);onGameDifficultyChanged(false,2068);var d=[_pendingDifficultyLevel,getDispatchAILevel(),getEffectiveAILevel()];setPendingDifficultyLevel(7);onGameDifficultyChanged(false,2068);var e=[_pendingDifficultyLevel,getDispatchAILevel(),getEffectiveAILevel()];return JSON.stringify({a:a,b:b,c:c,d:d,e:e});}catch(e){return JSON.stringify({err:e.message});}})()"));
  check(r.a&&r.a[0]===null&&r.a[1]===3&&r.a[2]===3&&r.b&&r.b[0]===null&&r.b[1]===3,
    'C05 F-02 repeated level-3 receipts clear JS pending and keep effective/dispatch at 3',r);
  check(r.c&&r.c[4]===true&&r.c[3]===2800&&r.c[1]===8&&r.c[2]===8,
    'C06 F-02 after pending clears, setConfigElo(2800) yields effective=8 and dispatch=8',r.c);
  check(r.d&&r.d[0]===null&&r.d[1]===7&&r.d[2]===7&&r.e&&r.e[0]===null&&r.e[1]===7&&r.e[2]===7,
    'C07 F-02 repeated level-7 OFF receipts clear JS pending and keep effective/dispatch at 7',{d:r.d,e:r.e});
}

// ================= D/E/F/G: P3-1..P3-4 source contracts =================
const mainAct=read('src/main/java/com/Regalia/MainActivity.java');
const statsAct=read('src/main/java/com/Regalia/StatsActivity.java');
const hardening=read('src/main/java/com/Regalia/WebViewHardening.java');
const fileIo=read('src/main/java/com/Regalia/FileIoHelper.java');
const pgn=read('src/main/java/com/Regalia/PgnCacheManager.java');
let tmp='';
const javaHome=process.env.JAVA_HOME||'';
const javac=javaHome&&fs.existsSync(path.join(javaHome,'bin','javac'))?path.join(javaHome,'bin','javac'):'javac';
const javaBin=javaHome&&fs.existsSync(path.join(javaHome,'bin','java'))?path.join(javaHome,'bin','java'):'java';
try{
  // ---- P3-1 ----
  check(/final class WebViewHardening\s*\{/.test(hardening)&&/private WebViewHardening\(\)/.test(hardening)
    &&!hardening.includes('public final class')&&hardening.includes('static void apply(WebSettings settings, float fontScale, String tag)'),
    'D01 P3-1 WebViewHardening is a package-private final stateless utility with one apply signature');
  const must=['setJavaScriptEnabled(true)','setDomStorageEnabled(true)','setAllowFileAccess(false)','setAllowContentAccess(false)',
    'WebSettings.MIXED_CONTENT_NEVER_ALLOW','setMediaPlaybackRequiresUserGesture(false)','setBuiltInZoomControls(false)',
    'setDisplayZoomControls(false)','setUseWideViewPort(true)','setLoadWithOverviewMode(true)','setSupportZoom(false)',
    'setCacheMode(WebSettings.LOAD_DEFAULT)','setTextZoom(Math.round(100 * fontScale))','setAllowFileAccessFromFileURLs(false)',
    'setAllowUniversalAccessFromFileURLs(false)','setSafeBrowsingEnabled(true)','FORCE_DARK_OFF','Build.VERSION_CODES.O',
    'Build.VERSION_CODES.Q','Build.VERSION_CODES.TIRAMISU','"setForceDarkStrategy"','"setForceDarkBehavior"','catch (Throwable'];
  const missing=must.filter(x=>!hardening.includes(x));
  check(missing.length===0&&hardening.includes('mobsf-ignore: android_logging'),'D02 P3-1 helper unifies the full WebSettings baseline with API26/Q/33 gates and Safe Browsing',missing);
  check((hardening.match(/setForceDarkStrategy/g)||[]).length===1&&(hardening.match(/setForceDarkBehavior/g)||[]).length===1
    &&!mainAct.includes('setForceDarkStrategy')&&!statsAct.includes('setForceDarkStrategy')
    &&!mainAct.includes('setForceDarkBehavior')&&!statsAct.includes('setForceDarkBehavior'),
    'D03 P3-1 reflection method names occur once in the helper and never remain in either Activity');
  check((mainAct.match(/WebViewHardening\.apply\(/g)||[]).length===1&&(statsAct.match(/WebViewHardening\.apply\(/g)||[]).length===1
    &&!mainAct.includes('setAllowFileAccess(')&&!statsAct.includes('setAllowFileAccess(')
    &&!mainAct.includes('WebSettings.FORCE_DARK_OFF')&&!statsAct.includes('WebSettings.FORCE_DARK_OFF'),
    'D04 P3-1 both Activities delegate exactly once and no duplicate hardening block remains');
  // ---- P3-2 static ----
  check(fileIo.includes('public static String redactPathForLog(String raw)')
    &&(fileIo.match(/redactPathForLog\(/g)||[]).length===10
    &&(pgn.match(/redactPathForLog\(/g)||[]).length===1,
    'E01 P3-2 redactPathForLog is defined once and replaces all 9 FileIoHelper + 1 PgnCacheManager path logs');
  const rawConcat=/(?:Log\.[a-z]+\s*\([^;]*?(?:\+\s*(?:path|dirPath|dir\.getAbsolutePath\(\)|parentDir\.getAbsolutePath\(\))|getAbsolutePath\(\))[^;]*?);/g;
  let badLogs=[];for(const [name,src] of [['FileIoHelper',fileIo],['PgnCacheManager',pgn]]){
    let m;rawConcat.lastIndex=0;
    while((m=rawConcat.exec(src))){const s=m[0];if(/getAbsolutePath\(\)|\+\s*(path|dirPath)\b/.test(s)&&!s.includes('redactPathForLog(')&&!/StockfishNative/.test(s))badLogs.push(name+':'+s.slice(0,80));}
  }
  check(badLogs.length===0,'E02 P3-2 no raw path concatenation remains in FileIoHelper/PgnCacheManager log statements',badLogs);
  let markerBad=[];for(const [name,src] of [['FileIoHelper',fileIo],['PgnCacheManager',pgn]]){
    let pos=0;while((pos=src.indexOf('redactPathForLog(',pos))>=0){
      if(src.slice(pos,pos+30).includes('redactPathForLog(String')){pos+=10;continue;}
      const st=src.lastIndexOf('\n',pos);const nextLog=src.indexOf('Log.',pos+1);
      const block=src.slice(st,nextLog<0?src.length:nextLog);
      if(!block.includes('mobsf-ignore: android_logging'))markerBad.push(name+':'+block.slice(0,70));
      pos+=10;
    }
  }
  check(markerBad.length===0,'E03 P3-2 every path-bearing log statement carries mobsf-ignore: android_logging',markerBad);
  // ---- P3-3 ----
  const ctor=bodyAfter(pgn,'public PgnCacheManager(Context context)');
  const cacheFile=bodyAfter(pgn,'private File cacheFile(String safeName, String suffix)');
  check(pgn.includes('private final File canonicalCacheDir;')&&ctor.includes('File canonical = null;')
    &&ctor.includes('canonical = this.cacheDir.getCanonicalFile();')&&ctor.includes('this.canonicalCacheDir = canonical;')
    &&ctor.includes('this.canonicalCacheDir = null;'),
    'F01 P3-3 PgnCacheManager declares final canonicalCacheDir and assigns it in every constructor branch');
  check(cacheFile.includes('if (canonicalCacheDir == null ||')&&!cacheFile.includes('cacheDir.getCanonicalFile()')
    &&cacheFile.includes('new File(canonicalCacheDir, safeName + suffix).getCanonicalFile()')
    &&cacheFile.includes('!canonicalCacheDir.equals(candidate.getParentFile())'),
    'F02 P3-3 cacheFile reuses canonicalCacheDir and keeps candidate canonicalization + parent equality escape check');
  // ---- P3-4 ----
  const listMethod=bodyAfter(fileIo,'public String listFiles(String dirPath)');
  check(listMethod.includes('File dir = canonicalTarget(dirPath);')&&listMethod.includes('round-186 (P3-4)')
    &&listMethod.includes('addMediaStoreResults(dir.getAbsolutePath(), fileMap);')
    &&!listMethod.includes('addMediaStoreResults(dirPath'),
    'G01 P3-4 listFiles passes canonical dir.getAbsolutePath() to MediaStore supplement');
  check(listMethod.includes('Log.e(TAG, "listFiles failed: " + redactPathForLog(dirPath), e); // mobsf-ignore: android_logging')
    &&fileIo.includes('String escaped = dirPath.replace("\\\\", "\\\\\\\\")')
    &&fileIo.includes('.replace("%", "\\\\%")')&&fileIo.includes('.replace("_", "\\\\_")'),
    'G02 P3-4 MediaStore escaping stays intact and listFiles failure log remains redacted');

  // ---- Real javac/JVM harness for P3-2 redactPathForLog and P3-1 WebViewHardening ----
  tmp=fs.mkdtempSync(path.join(os.tmpdir(),'regalia-r186-'));
  const w=(rel,txt)=>{const p=path.join(tmp,rel);fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,txt,'utf8');};
  const methodSrc=extractJavaMethod(fileIo,'public static String redactPathForLog(String raw)');
  const probeSrc='public class RedactProbe {\n'+methodSrc+'\n  static String hex(String s){try{byte[] b=s.getBytes("UTF-8");StringBuilder sb=new StringBuilder();for(byte x:b)sb.append(String.format("%02x",x&255));return sb.toString();}catch(Exception e){return "";}}\n'
    +'  public static void main(String[] a){\n    String[] xs={null,"","   \\t\\n","/storage/emulated/0/Download/secret.pgn","/storage/emulated/0/Download/","/","///","/tmp/bad\\nName\\rX.pgn","\\n"," /tmp/a.pgn ","/tmp/evil\\u0000.pgn","/tmp/a\\u2028b.pgn","C:\\\\Users\\\\me\\\\secret.pgn","/tmp/trailing/\\n"};\n'
    +'    for(int i=0;i<xs.length;i++){String o=redactPathForLog(xs[i]);System.out.println("CASE|"+i+"|"+hex(o)+"|"+((o.indexOf(\'\\n\')>=0||o.indexOf(\'\\r\')>=0)?"NL":"ok"));}\n  }\n}\n';
  w('RedactProbe.java',probeSrc);
  w('android/annotation/SuppressLint.java','package android.annotation;\npublic @interface SuppressLint { String[] value() default {}; }\n');
  w('android/os/Build.java','package android.os;\npublic class Build {\n  public static class VERSION_CODES { public static final int O=26,Q=29,TIRAMISU=33; }\n  public static class VERSION { public static int SDK_INT=35; }\n}\n');
  w('android/util/Log.java','package android.util;\npublic class Log {\n  public static int d(String t,String m){return 0;}\n  public static int w(String t,String m){return 0;}\n  public static int w(String t,String m,Throwable e){return 0;}\n  public static int i(String t,String m){return 0;}\n  public static int e(String t,String m){return 0;}\n}\n');
  w('android/webkit/WebSettings.java','package android.webkit;\npublic class WebSettings {\n  public static final int MIXED_CONTENT_NEVER_ALLOW=1, LOAD_DEFAULT=-1, FORCE_DARK_OFF=2;\n  public boolean js,dom,file,content,mediaGesture=true,builtInZoom=true,displayZoom=true,useWide=true,overview=true,supportZoom=true,fileFromFileURLs=true,universal=true,safeBrowsing;\n  public int mixed,cache,textZoom=100,forceDark=-1,forceStrategy=-1,forceBehavior=-1;\n  public void setJavaScriptEnabled(boolean v){js=v;} public void setDomStorageEnabled(boolean v){dom=v;}\n  public void setAllowFileAccess(boolean v){file=v;} public void setAllowContentAccess(boolean v){content=v;}\n  public void setMediaPlaybackRequiresUserGesture(boolean v){mediaGesture=v;}\n  public void setBuiltInZoomControls(boolean v){builtInZoom=v;} public void setDisplayZoomControls(boolean v){displayZoom=v;}\n  public void setUseWideViewPort(boolean v){useWide=v;} public void setLoadWithOverviewMode(boolean v){overview=v;}\n  public void setSupportZoom(boolean v){supportZoom=v;} public void setCacheMode(int v){cache=v;}\n  public void setMixedContentMode(int v){mixed=v;} public void setTextZoom(int v){textZoom=v;}\n  public void setAllowFileAccessFromFileURLs(boolean v){fileFromFileURLs=v;} public void setAllowUniversalAccessFromFileURLs(boolean v){universal=v;}\n  public void setSafeBrowsingEnabled(boolean v){safeBrowsing=v;} public void setForceDark(int v){forceDark=v;}\n  public void setForceDarkStrategy(int v){forceStrategy=v;} public void setForceDarkBehavior(int v){forceBehavior=v;}\n}\n');
  w('com/Regalia/WebViewHardening.java',hardening);
  w('com/Regalia/HardeningProbe.java','package com.Regalia;\nimport android.webkit.WebSettings;\npublic class HardeningProbe {\n  public static void main(String[] a){\n    WebSettings s=new WebSettings();\n    WebViewHardening.apply(s,1.25f,"Probe");\n    boolean ok=s.js&&s.dom&&!s.file&&!s.content&&s.mediaGesture==false&&s.builtInZoom==false&&s.displayZoom==false&&s.useWide&&s.overview&&!s.supportZoom&&s.mixed==WebSettings.MIXED_CONTENT_NEVER_ALLOW&&s.cache==WebSettings.LOAD_DEFAULT&&s.textZoom==125&&!s.fileFromFileURLs&&!s.universal&&s.safeBrowsing&&s.forceDark==WebSettings.FORCE_DARK_OFF&&s.forceStrategy==0;\n    System.out.println("HARDENING|"+(ok?"OK":"FAIL")+"|"+s.textZoom+"|"+s.forceStrategy+"|"+s.safeBrowsing);\n  }\n}\n');
  const classes=path.join(tmp,'classes');fs.mkdirSync(classes);
  const comp=cp.spawnSync(javac,['-encoding','UTF-8','-nowarn','-d',classes,
    path.join(tmp,'RedactProbe.java'),path.join(tmp,'android/annotation/SuppressLint.java'),path.join(tmp,'android/os/Build.java'),
    path.join(tmp,'android/util/Log.java'),path.join(tmp,'android/webkit/WebSettings.java'),
    path.join(tmp,'com/Regalia/WebViewHardening.java'),path.join(tmp,'com/Regalia/HardeningProbe.java')],{encoding:'utf8'});
  check(comp.status===0,'E04 P3-1/P3-2 production helper sources compile with javac 17 against host Android stubs',comp.stderr||comp.stdout);
  if(comp.status===0){
    const runJ=(cls)=>{const r=cp.spawnSync(javaBin,['-cp',classes,cls],{encoding:'utf8'});return r;};
    const rr=runJ('RedactProbe');
    const cases=[null,'','   \t\n','/storage/emulated/0/Download/secret.pgn','/storage/emulated/0/Download/','/','///','/tmp/bad\nName\rX.pgn','\n',' /tmp/a.pgn ','/tmp/evil\u0000.pgn','/tmp/a\u2028b.pgn','C:\\Users\\me\\secret.pgn','/tmp/trailing/\n'];
    const expected=(raw)=>{
      if(raw===null)return 'null';
      if(raw.trim()==='')return '(empty)';
      let end=raw.length;while(end>0&&(raw[end-1]==='/'||raw[end-1]==='\\'))end--;
      let start=end;while(start>0&&raw[start-1]!=='/'&&raw[start-1]!=='\\')start--;
      if(end<=start)return '(redacted;len='+raw.length+')';
      let base='';for(let i=start;i<end;i++){const c=raw[i];const cc=raw.charCodeAt(i);base+=(cc<=0x1F||cc===0x7F||cc===0x2028||cc===0x2029)?'_':c;}
      return base+'(len='+raw.length+')';
    };
    const lines=(rr.stdout||'').trim().split('\n').filter(x=>x.startsWith('CASE|'));
    let bad2=[];let allOk=lines.length===cases.length;
    for(const line of lines){
      const [,idxHex,hex,flag]=line.split('|');const i=Number(idxHex);const out=Buffer.from(hex,'hex').toString('utf8');
      const exp=expected(cases[i]);
      if(out!==exp||flag!=='ok'||out.includes('/')||out.includes('\n')||out.includes('\r'))bad2.push({i,raw:cases[i],out,exp,flag});
    }
    check(allOk&&bad2.length===0,'E05 redactPathForLog JVM probe matches all 14 null/blank/root/trailing/control-char/Windows cases with no path separators or newlines',bad2);
    const nonLeakIdx=[3,9,12]; // secret.pgn, " /tmp/a.pgn ", C:\Users\me\secret.pgn
    const nonLeakOk=lines.length===cases.length&&nonLeakIdx.every(i=>{
      const l=lines.find(x=>Number(x.split('|')[1])===i);if(!l)return false;
      const out=Buffer.from(l.split('|')[2],'hex').toString('utf8');
      return !/storage|emulated|Download|Users|\\tmp|\/tmp/i.test(out);
    });
    check(nonLeakOk,'E06 redactPathForLog JVM output keeps only the basename and never leaks parent directory hierarchy');
    const hr=runJ('com.Regalia.HardeningProbe');
    check(hr.status===0&&/HARDENING\|OK\|125\|0\|true/.test(hr.stdout||''),'D05 WebViewHardening JVM probe applies hardened settings, textZoom=125, Safe Browsing and force-dark strategy 0',{out:hr.stdout,err:hr.stderr});
  }else{
    for(const l of ['E05 redactPathForLog JVM probe matches all 14 null/blank/root/trailing/control-char/Windows cases with no path separators or newlines','E06 redactPathForLog never leaks directory hierarchy names in JVM output','D05 WebViewHardening JVM probe applies hardened settings, textZoom=125, Safe Browsing and force-dark strategy 0'])check(false,l,'compile failed');
  }
}finally{
  if(tmp)try{fs.rmSync(tmp,{recursive:true,force:true});}catch(e){}
}

console.log('round186-fix-contract: passed='+passed+' failed='+failed+' total='+(passed+failed));
if(failed)process.exitCode=1;
