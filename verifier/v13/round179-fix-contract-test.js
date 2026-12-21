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

/* v1.2.4 round-179 regression contracts.
 * Loads the real production bundle and pins both the JS-side repairs
 * (B-01/B-02/B-05/A-04) through behaviour and the Java-side repairs
 * (A-01/A-02/A-03/B-03/B-04/B-06/B-08/B-09/B-10/B-11/B-12) through the
 * shipped source text. */
'use strict';
const fs=require('fs'),path=require('path');
const H=require('./bundle-harness.js');
const ROOT=H.root;
const JAVA=path.join(ROOT,'src/main/java/com/Regalia');

let passed=0,failed=0;
function check(ok,label,detail){
  if(ok){passed++;console.log('PASS '+label);}
  else{failed++;console.log('FAIL '+label+(detail===undefined?'':' :: '+JSON.stringify(detail)));}
}

function loadJava(name){return fs.readFileSync(path.join(JAVA,name),'utf8');}
function methodBody(src,signature,endMarker){
  const start=src.indexOf(signature);
  if(start<0)return '';
  const tail=src.slice(start+signature.length);
  const end=tail.indexOf(endMarker||'\n    }\n');
  return end<0?tail:tail.slice(0,end);
}

const loaded=H.loadProductionBundle();
const chess=loaded.sandbox;
const run=code=>H.run(chess,code);

// ---- B-02: imported-result whitelist, rollback setter, eval HTML escaping ----
{
  const out=run(`JSON.stringify([
    _normalizeImportedResult('1-0'),_normalizeImportedResult('0-1'),_normalizeImportedResult('1/2-1/2'),
    _normalizeImportedResult('*'),_normalizeImportedResult('<img src=x onerror=1>'),_normalizeImportedResult(null),
    _normalizeImportedResult('1-0 ')
  ])`);
  let r=[];try{r=JSON.parse(out);}catch(e){}
  check(r.length===7&&r[0]==='1-0'&&r[1]==='0-1'&&r[2]==='1/2-1/2'&&r[3]===null&&r[4]===null&&r[5]===null&&r[6]===null,
    'B-02 _normalizeImportedResult keeps only the three PGN result literals',r);
}
{
  const out=run(`(function(){
    var field=null;
    for(var i=0;i<_IMPORT_ROLLBACK_FIELDS.length;i++){
      if(_IMPORT_ROLLBACK_FIELDS[i][0]==='_importedGameResult')field=_IMPORT_ROLLBACK_FIELDS[i];
    }
    if(!field)return 'NOFIELD';
    field[3]('<img src=x>');
    var hostile=window._importedGameResult;
    field[3]('1-0');
    var valid=window._importedGameResult;
    return JSON.stringify({hostile:hostile,valid:valid});
  })()`);
  let r={};try{r=JSON.parse(out);}catch(e){}
  check(r.hostile===null&&r.valid==='1-0','B-02 _importedGameResult rollback setter normalizes on restore',r);
}
{
  const out=run(`(function(){
    try{return _buildEvalHTML({emoji:'',desc:'',score:0,gameResult:'<img src=x onerror=1>'},{});}
    catch(e){return 'ERR:'+e.message;}
  })()`);
  check(typeof out==='string'&&out.includes('&lt;img')&&!out.includes('<img src=x'),
    'B-02 _buildEvalHTML HTML-escapes gameResult');
}

// ---- B-05: PGN tag-value control characters stripped, quotes escaped ----
{
  const out=run(`JSON.stringify({
    ctl:normalizeTagValue('A\\u0000B\\u000bC\\u007fD'),
    esc:normalizeTagValue('a"b\\\\c'),
    ws:normalizeTagValue('x\\r\\n\\ty')
  })`);
  let r={};try{r=JSON.parse(out);}catch(e){}
  check(r.ctl==='ABCD'&&r.esc==='a\\"b\\\\c'&&r.ws==='x y',
    'B-05 normalizeTagValue strips C0/DEL and escapes backslash/quote',r);
}

// ---- A-04: failed stats handoff shows a toast and never writes the clipboard ----
{
  const out=run(`(function(){
    var toast=null,clip=0;
    var oldToast=showToast,oldClip=safeCopyToClipboard;
    showToast=function(t){toast=t;};
    safeCopyToClipboard=function(){clip++;return Promise.resolve(true);};
    try{onStatsOpenFailed();}finally{showToast=oldToast;safeCopyToClipboard=oldClip;}
    return JSON.stringify({toast:toast,want:T('stats_open_failed'),clip:clip});
  })()`);
  let r={};try{r=JSON.parse(out);}catch(e){}
  check(r.toast===r.want&&r.clip===0,'A-04 onStatsOpenFailed toasts stats_open_failed without clipboard write',r);
}
{
  const ok=run(`openStatsPage.toString().indexOf('safeCopyToClipboard')<0
    && onStatsOpenFailed.toString().indexOf('safeCopyToClipboard')<0
    && typeof copyMoveHistory==='function' && typeof copyReviewPGN==='function'`);
  check(ok===true,'A-04 stats handoff paths carry no auto-copy; explicit copy controls remain');
}

// ---- B-01: failed castle-disambiguation dialog closes the move, no auto-move ----
{
  const out=run(`(function(){
    var calls={exec:0,toast:null};
    var oldExec=executeMove,oldDlg=_r94ShowDialog,oldToast=showToast;
    executeMove=function(){calls.exec++;};
    _r94ShowDialog=function(){return null;};
    showToast=function(t){calls.toast=t;};
    try{
      _askCastleDisambiguation(4,6,[{from:4,to:6,castle:true},{from:4,to:6,castle:false}]);
      return JSON.stringify({exec:calls.exec,toast:calls.toast,want:T('dialog_close_first'),node:window._castleDisambigNode});
    }finally{executeMove=oldExec;_r94ShowDialog=oldDlg;showToast=oldToast;}
  })()`);
  let r={};try{r=JSON.parse(out);}catch(e){}
  check(r.exec===0&&r.toast===r.want&&(r.node===null||r.node===undefined),
    'B-01 _askCastleDisambiguation aborts with dialog_close_first toast and no move',r);
}
{
  const ok=run(`T('dialog_close_first').length>0 && T('dialog_close_first')!=='dialog_close_first'`);
  check(ok===true,'B-01 dialog_close_first has a bilingual translation');
}

// ---- Java-side contracts pinned against shipped source ----
{
  const gw=loadJava('JsBridgeGateway.java');
  const body=methodBody(gw,'public String resolveWritablePathInSandbox(String path)','\n    /**\n     * 验证路径是否在应用沙箱内');
  check(body.includes('resolvePathInSandbox(path)')
    && /lower\.endsWith\("\.so"\)/.test(body)
    && /new File\(filesDir, "export"\)/.test(body)
    && /canonical\.startsWith\(exportPath \+ File\.separator\)/.test(body),
    'A-01 JsBridgeGateway write gate allows only filesDir/export and rejects .so');
}
{
  const stock=loadJava('StockfishNative.java');
  const wbody=methodBody(stock,'public boolean writeTextFile(String path, String content)','\n    @JavascriptInterface');
  const rbody=methodBody(stock,'public String readTextFile(String path)','\n    @JavascriptInterface');
  check(wbody.includes('resolveWritablePathInSandbox(path)')&&!wbody.includes('resolvePathInSandbox(path)'),
    'A-01 StockfishNative.writeTextFile uses the writable-path gate');
  check(rbody.includes('resolvePathInSandbox(path)')&&!rbody.includes('resolveWritablePathInSandbox(path)'),
    'B-07 StockfishNative.readTextFile keeps the read sandbox resolver');
}
{
  const stock=loadJava('StockfishNative.java');
  const body=methodBody(stock,'private boolean shouldVerifyCachedEngine()','\n    /**');
  check(/catch\s*\(\s*Throwable\s+\w+\s*\)\s*\{[\s\S]*?return true;\s*\}/.test(body)
    && !/catch\s*\([^)]*\)\s*\{[\s\S]*?return false;\s*\}/.test(body),
    'A-02 shouldVerifyCachedEngine fails closed (returns true) when root detection throws');
}
{
  const epm=loadJava('EngineProcessManager.java');
  check(epm.includes('replace("\'", "\'\\\\\'\'")')&&epm.includes('"chmod 700 " + quotedPath'),
    'A-03 EngineProcessManager single-quote-escapes the chmod path');
}
{
  const svc=loadJava('EngineService.java');
  const start=svc.indexOf('public static void retryStartIfPending(Context context)');
  const body=start<0?'':svc.slice(start,svc.indexOf('\n    }',start)+6);
  const syncEnd=body.indexOf('}\n        // v1.2.4 round-179 (B-03');
  const ipc=body.indexOf('startForegroundService(intent)');
  const post=body.indexOf('if (serviceStopping && serviceOwner == null)',ipc);
  check(syncEnd>0&&ipc>syncEnd&&post>ipc&&body.includes('publishDeferredStartFailure()'),
    'B-03 retryStartIfPending moves startForegroundService out of serviceOwnerLock with post-IPC stop check');
}
{
  const stock=loadJava('StockfishNative.java');
  const ui=stock.indexOf('uiActivity.runOnUiThread(new Runnable()');
  const body=ui<0?'':stock.slice(ui,stock.indexOf('} else',ui)>0?Math.max(ui,stock.indexOf('postJsCallback(STATS_OPEN_FAILED_JS)',ui)+80):ui+3000);
  check(ui>0&&body.includes('uiActivity.isFinishing()')
    && body.includes('MainActivity.isActivityDestroyed(uiActivity)')
    && body.includes('postJsCallback(STATS_OPEN_FAILED_JS)'),
    'B-04 openStatsPage re-checks finishing/destroyed inside the UI runnable');
}
{
  const wvc=loadJava('ChessWebViewClient.java');
  const body=methodBody(wvc,'private static boolean isAssetUrl(String url)','\n    @Override');
  check(/stripQueryFragment\(url\)\.equals\("file:\/\/\/android_asset\/chess\.html"\)/.test(body)
    && !body.includes('startsWith("file:///android_asset/")')
    && methodBody(wvc,'private static String stripQueryFragment(String url)','\n    }\n').includes('url.indexOf(\'?\')'),
    'B-06 ChessWebViewClient.isAssetUrl is an exact chess.html match (query/fragment stripped)');
}
{
  const wvc=loadJava('ChessWebViewClient.java');
  const st=loadJava('StatsActivity.java');
  check(methodBody(st,'if (_clean.equals("file:///android_asset/stats.html"))','\n')/*truthy guard*/!==''&&
    /_clean\.equals\("file:\/\/\/android_asset\/stats\.html"\)/.test(st)
    && /stripQueryFragment\(url\)\.equals\("file:\/\/\/android_asset\/chess\.html"\)/.test(wvc)
    && /Opened external URL via WebViewClient: " \+ scheme/.test(wvc),
    'B-06 both WebView handlers use exact asset equality and keep scheme-only logging');
}
{
  const stock=loadJava('StockfishNative.java');
  const body=methodBody(stock,'public void openUrlInBrowser(String url)', '\n    // v1.2.1 round-10');
  check(body.includes('intent.addCategory(Intent.CATEGORY_BROWSABLE)'),
    'B-08 openUrlInBrowser adds Intent.CATEGORY_BROWSABLE');
}
{
  const pgn=loadJava('PgnCacheManager.java');
  check(pgn.includes('MAX_TAGS_FILE_BYTES = 1024L * 1024')
    && pgn.includes('long serializedBytes = utf8ByteLength(serialized);')
    && !pgn.includes('serialized.getBytes(')
    && pgn.includes('serializedBytes > MAX_TAGS_FILE_BYTES'),
    'B-09 PgnCacheManager.setTags caps UTF-8 byte length via shared counter');
}
{
  const app=loadJava('ChessApp.java');
  const appCode=app.replace(/\/\*[\s\S]*?\*\//g,'').replace(/\/\/[^\n]*/g,'');
  const _cStart=appCode.indexOf('crash/last-bg-exception.txt');
  const crash=appCode.slice(_cStart,appCode.indexOf('defaultHandler.uncaughtException(thread, throwable)',_cStart));
  check(crash.indexOf('getMessage(')<0&&crash.indexOf('printStackTrace(w)')<0
    && crash.includes('w.println("thread=" + threadName)')
    && crash.includes('w.println("type=" + excType)')
    && /_i\s*<\s*3/.test(crash)
    && /getClassName\(\)/.test(crash)
    && /lastIndexOf\('\.'\)/.test(crash)
    && crash.includes('_fe.getMethodName()'),
    'B-11 background crash file redacts messages and keeps only three short frames');
  check(app.includes('android.os.Process.killProcess(android.os.Process.myPid())')
    && app.includes('System.exit(10)'),
    'B-10 ChessApp terminates when defaultHandler is null on the main thread');
  check(/w\.println\("at " \+ _cn \+ "\." \+ _fe\.getMethodName\(\)/.test(app),
    'B-11 crash frames use simple class names (no package path)');
}
{
  const stock=loadJava('StockfishNative.java');
  const setBody=methodBody(stock,'public void persistentSet(String key, String value)','\n    @JavascriptInterface');
  const syncBody=methodBody(stock,'public boolean persistentSetSync(String key, String value)','\n    @JavascriptInterface');
  check(stock.includes('MAX_PERSISTENT_KEYS = 200')
    && stock.includes('MAX_PERSISTENT_KEY_LENGTH = 128')
    && stock.includes('MAX_PERSISTENT_VALUE_CHARS = 2 * 1024 * 1024')
    && setBody.includes('persistentKeyRejected(key, value)')
    && syncBody.includes('persistentKeyRejected(key, value)'),
    'B-12 persistent stores enforce key-count/length/value caps in both setters');
}

if(failed){console.log(`round179-fix-contract: passed=${passed} failed=${failed}`);process.exitCode=1;}
else console.log(`round179-fix-contract: passed=${passed} total=${passed}`);
