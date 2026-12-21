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

/* v1.2.4 round-184 static fix contracts (review findings F-01..F-12).
 * A: persistence-failure invariant; B: start() failure boundaries, BOM, getFilesDir();
 * C: lifecycle flush token + EngineService lock/sequence; D: force-dark + log redaction;
 * E: zero-reference bridge surface cleanup; F: difficulty dedup + HapticManager cache. */
'use strict';
const fs=require('fs'),path=require('path');
const ROOT=path.resolve(__dirname,'../..');
let passed=0,failed=0;
function check(ok,label,detail){
  if(ok){passed++;console.log('PASS '+label);}
  else{failed++;console.log('FAIL '+label+(detail===undefined?'':' :: '+JSON.stringify(detail)));}
}
function read(rel){return fs.readFileSync(path.join(ROOT,rel),'utf8');}
function extractBlock(src,marker){
  const i=src.indexOf(marker);
  if(i<0)return '';
  const start=src.indexOf('{',i);
  if(start<0)return '';
  let depth=0,inStr=null,inLine=false,inBlock=false,esc=false;
  for(let p=start;p<src.length;p++){
    const ch=src[p],nx=src[p+1];
    if(inLine){if(ch==='\n')inLine=false;continue;}
    if(inBlock){if(ch==='*'&&nx==='/'){inBlock=false;p++;}continue;}
    if(inStr){if(esc){esc=false;continue;}if(ch==='\\'){esc=true;continue;}if(ch===inStr)inStr=null;continue;}
    if(ch==='/'&&nx==='/'){inLine=true;p++;continue;}
    if(ch==='/'&&nx==='*'){inBlock=true;p++;continue;}
    if(ch==='\''||ch==='"'||ch==='`'){inStr=ch;continue;}
    if(ch==='{')depth++;
    else if(ch==='}'){depth--;if(depth===0)return src.slice(i,p+1);}
  }
  return '';
}
function method(src,signature){return extractBlock(src,signature);}
const cfg=read('src/main/java/com/Regalia/EngineConfigHelper.java');
const settings=read('src/main/java/com/Regalia/EngineSettingsHelper.java');
const fileIo=read('src/main/java/com/Regalia/FileIoHelper.java');
const bridge=read('src/main/java/com/Regalia/JsBridgeGateway.java');
const saf=read('src/main/java/com/Regalia/SafPickerHelper.java');
const stock=read('src/main/java/com/Regalia/StockfishNative.java');
const mainAct=read('src/main/java/com/Regalia/MainActivity.java');
const engineSvc=read('src/main/java/com/Regalia/EngineService.java');
const statsAct=read('src/main/java/com/Regalia/StatsActivity.java');
const webHardening=read('src/main/java/com/Regalia/WebViewHardening.java');
const haptic=read('src/main/java/com/Regalia/HapticManager.java');

// ---------------------------------------------------------------- 184-A
{
  const setAuto=method(cfg,'public void setAutoConfig(boolean enabled)');
  const early='if (!persistField(callbacks.setAutoConfigField(enabled), "autoConfig")) return;';
  const iAuto=setAuto.indexOf(early);
  const iLog=setAuto.indexOf('Log.i(TAG, "Auto config "');
  const iDetect=setAuto.indexOf('detectHardwareAndConfigureAsync();');
  const iThread=setAuto.indexOf('new Thread(');
  check(iAuto>=0&&iAuto<iLog&&iAuto<iDetect&&iAuto<iThread,
    'A01 setAutoConfig aborts before log/detection/restore when the switch save is refused',
    {iAuto,iLog,iDetect,iThread});
  const diff=method(cfg,'public void setGameDifficulty(int level)');
  const iElse=diff.indexOf('} else {');
  const elsePart=iElse>=0?diff.slice(iElse):'';
  const reOff=/if \(!persistField\(callbacks\.setLimitEloField\(false\), PREF_LIMIT_ELO\)\) \{\s*invalidateDifficultyLocked\(\);\s*return;\s*\}/;
  const mOff=reOff.exec(elsePart);
  const iOff=mOff?mOff.index:-1;
  const iUci=elsePart.indexOf('UCI_LimitStrength value false');
  const iReceipt=elsePart.indexOf('callbacks.postJsCallback("onGameDifficultyChanged"');
  // v1.2.4 round-186 (F-02): the dedup early-return now posts a receipt before the
  // refusal block, so check the refusal block itself contains no UCI/receipt send.
  const refusedBlock=mOff?mOff[0]:'';
  const afterRefusal=iOff>=0?elsePart.slice(iOff+refusedBlock.length):'';
  check(iOff>=0&&!refusedBlock.includes('UCI_LimitStrength')&&!refusedBlock.includes('postJsCallback')
    &&afterRefusal.includes('UCI_LimitStrength value false')&&afterRefusal.includes('callbacks.postJsCallback("onGameDifficultyChanged"'),
    'A02 setGameDifficulty else branch returns on a refused limitElo-off save before UCI/receipt',
    {iOff,iUci,iReceipt});
  check((diff.match(/synchronized \(_engineOptionSendLock\)/g)||[]).length===3&&!diff.includes('_autoConfigLock'),
    'A03 setGameDifficulty keeps exactly 3 _engineOptionSendLock blocks and never takes _autoConfigLock');
  check(/return persistField\(callbacks\.setAutoConfigField\(enabled\), "autoConfig"\);/.test(method(cfg,'public boolean setAutoConfigFromImport(boolean enabled)')),
    'A04 setAutoConfigFromImport still returns the persist result directly');
  check(cfg.includes("T('engine_config_save_failed')")&&cfg.includes("'Failed to save engine settings'"),
    'A05 persistField refusal still surfaces the save-failed toast (existing contract preserved)');
}

// ---------------------------------------------------------------- 184-B
{
  const detect=method(cfg,'private void detectHardwareAndConfigureAsync()');
  const startIdx=detect.indexOf('t.start();');
  const tryIdx=detect.indexOf('try {');
  const catchIdx=detect.indexOf('catch (RuntimeException | OutOfMemoryError');
  const body=detect.slice(catchIdx,detect.length);
  check(startIdx>tryIdx&&tryIdx>=0&&catchIdx>startIdx&&body.includes('_detectInFlight.set(false);')
    &&body.includes('Log.w(TAG, "hardware detection thread failed to start", startError);'),
    'B01 detection thread start is guarded and the catch resets _detectInFlight with a static log');
  const setAuto=method(cfg,'public void setAutoConfig(boolean enabled)');
  const restoreCatch=setAuto.indexOf('catch (RuntimeException | OutOfMemoryError');
  const restoreTry=setAuto.indexOf('try {',setAuto.indexOf('t.setDaemon(true);\n            t.start();')>=0?setAuto.indexOf('t.setDaemon(true);\n            t.start();')-10:setAuto.indexOf('if (_restoreManual)'));
  check(restoreCatch>0&&setAuto.slice(restoreCatch).includes('Log.w(TAG, "autoConfig OFF manual restore thread failed to start", startError);')
    &&setAuto.slice(0,restoreCatch).includes('t.start();')&&restoreTry>0,
    'B02 autoConfig restore thread start is guarded by try/catch RuntimeException|OutOfMemoryError');
  const imp=method(saf,'public void handleImportResult(final Intent data)');
  const iStart=imp.indexOf('settingsReadThread.start();');
  const iTry=imp.lastIndexOf('try {',iStart);
  const iCatch=imp.indexOf('catch (RuntimeException | OutOfMemoryError',iStart);
  const catchBlock=iCatch>=0?imp.slice(iCatch):'';
  check(iStart>iTry&&iTry>=0&&iCatch>iStart&&catchBlock.includes('onSettingsImportReadFailed(')
    &&catchBlock.includes('callbacks.escapeJsString(failedMsg)')
    &&catchBlock.includes('Failed to read settings file')
    &&catchBlock.includes('handleImportResult failed to start'),
    'B03 settings-read thread start failure reuses the onSettingsImportReadFailed receipt',
    {iTry,iStart,iCatch});
  check(catchBlock.includes('gen != _settingsImportGen.get()')&&catchBlock.includes('if (callbacks == null)'),
    'B04 settings-read start failure honours the generation and null-callback guards');
  const pgn=method(saf,'public void handlePGNImportResult(final Intent data)');
  const pStart=pgn.indexOf('readWorker.start();');
  const pTry=pgn.lastIndexOf('try {',pStart);
  const pCatch=pgn.indexOf('catch (RuntimeException | OutOfMemoryError',pStart);
  const pCatchBlock=pCatch>=0?pgn.slice(pCatch):'';
  check(pStart>pTry&&pTry>=0&&pCatch>pStart&&pCatchBlock.includes('notifyPgnReadFailed(requestId, readGeneration)')
    &&pCatchBlock.includes('synchronized (_pgnRequestLock)')&&pCatchBlock.includes('_pgnReadThread = null')
    &&pCatchBlock.includes('handlePGNImportResult thread failed to start'),
    'B05 PGN read thread start failure clears _pgnReadThread and reuses notifyPgnReadFailed');
  check(/settingsReadThread\.setDaemon\(true\);\s*try \{\s*settingsReadThread\.start\(\);/.test(imp)
    &&/readWorker\.setDaemon\(true\);\s*try \{\s*readWorker\.start\(\);/.test(pgn)
    &&/t\.setDaemon\(true\);\s*try \{\s*t\.start\(\);/.test(detect),
    'B06 daemon flag stays immediately before every newly guarded Thread.start()');
  // B2: BOM strip before split in validateSettings
  const val=method(settings,'private List<PendingSetting> validateSettings(String txtContent)');
  const iBom=val.indexOf("charAt(0) == '\\uFEFF'");
  const iSub=val.indexOf('txtContent = txtContent.substring(1);');
  const iSplit=val.indexOf('split("\\\\r\\\\n|\\\\r|\\\\n")');
  check(iBom>=0&&iSub>iBom&&iSplit>iSub,
    'B07 validateSettings strips a leading UTF-8 BOM before splitting lines',{iBom,iSub,iSplit});
  // B3: getFilesDir() null guards
  const exp=method(fileIo,'public String getExportPath()');
  check(exp.includes('File filesDir = context.getFilesDir();')&&exp.includes('if (filesDir == null)')
    &&exp.includes('getExportPath: getFilesDir() returned null')&&exp.includes('return "";')
    &&exp.includes('new File(filesDir, "export")'),
    'B08 getExportPath null-guards getFilesDir() and keeps the normal filesDir/export path');
  const rw=method(bridge,'public String resolveWritablePathInSandbox(String path)');
  check(rw.includes('File baseFilesDir = context.getFilesDir();')&&rw.includes('if (baseFilesDir == null) return null;')
    &&rw.includes('File filesDir = baseFilesDir.getCanonicalFile();')&&rw.includes('new File(filesDir, "export")'),
    'B09 resolveWritablePathInSandbox rejects when getFilesDir() is null');
  const rp=method(bridge,'public String resolvePathInSandbox(String path)');
  check(rp.includes('File rawFilesDir = context.getFilesDir();')&&rp.includes('File rawCacheDir = context.getCacheDir();')
    &&rp.includes('rawFilesDir == null && rawCacheDir == null')&&rp.includes('underFiles')&&rp.includes('underCache'),
    'B10 resolvePathInSandbox null-guards both filesDir and cacheDir');
  const rootM=method(bridge,'public File getSandboxRoot()');
  const cacheM=method(bridge,'public File getCacheRoot()');
  check(rootM.includes('context.getFilesDir()')&&rootM.includes('context.getCacheDir()')
    &&cacheM.includes('context.getCacheDir()')&&cacheM.includes('context.getFilesDir()'),
    'B11 sandbox/cache root getters fall back to the sibling directory instead of returning null');
  const load=method(stock,'public String loadEvalCacheSync()');
  check(load.includes('File filesDir = context.getFilesDir();')&&load.includes('if (filesDir == null)')
    &&load.includes('loadEvalCacheSync skipped: getFilesDir() returned null')&&load.includes('new File(filesDir, EVAL_CACHE_FILE)'),
    'B12 loadEvalCacheSync skips cleanly when getFilesDir() is null');
}

// ---------------------------------------------------------------- 184-C
{
  check(method(mainAct,'public void onSaveInstanceState(Bundle outState)').includes('flushAllStateForced("saveInstanceState");'),
    'C01 onSaveInstanceState uses the non-consuming forced flush entry');
  check(method(mainAct,'public void onTrimMemory(int level)').includes('flushAllStateForced("trimMemory");'),
    'C02 onTrimMemory uses the non-consuming forced flush entry');
  const pause=method(mainAct,'public void onPause()');
  const stop=method(mainAct,'public void onStop()');
  const leave=method(mainAct,'public void onUserLeaveHint()');
  check(pause.includes('flushAllState("pause");')&&stop.includes('flushAllState("stop");')
    &&leave.includes('flushAllState("userLeaveHint");'),
    'C03 pause/stop/userLeaveHint keep the deduplicating background flush entry');
  check(method(mainAct,'public void onDestroy()').includes('flushAllStateForced("destroy");'),
    'C04 onDestroy keeps an unconditional final flush');
  const flush=method(mainAct,'private void flushAllState(final String reason, boolean force, boolean markFlushed)');
  const dedup=method(mainAct,'private void flushAllState(String reason)');
  const forced=method(mainAct,'private void flushAllStateForced(String reason)');
  check(dedup.includes('flushAllState(reason, false, true);')&&forced.includes('flushAllState(reason, true, false);')
    &&flush.includes('if (markFlushed)')&&flush.includes('flushedSinceResume = true;')
    &&(mainAct.match(/^\s*flushedSinceResume = false;/gm)||[]).length===1
    &&method(mainAct,'public void onResume()').includes('flushedSinceResume = false;'),
    'C05 flushedSinceResume is cleared only in onResume and set only through the dedup entry');
  const onCreate=method(engineSvc,'public void onCreate()');
  const lockAt=onCreate.indexOf('synchronized (serviceOwnerLock)');
  let onCreateLock='';
  if(lockAt>=0){const b=onCreate.indexOf('{',lockAt);let d=0;for(let p=b;p<onCreate.length;p++){if(onCreate[p]==='{')d++;else if(onCreate[p]==='}'){d--;if(d===0){onCreateLock=onCreate.slice(b,p+1);break;}}}}
  check(onCreateLock.includes('publishServiceRunning(true);')&&onCreateLock.includes('acquireEngineWakeLock(this);')
    &&onCreateLock.indexOf('serviceStopping || serviceOwner == null')>=0,
    'C06 EngineService.onCreate re-checks, publishes running and acquires the wake lock in one serviceOwnerLock section');
  const pub=method(engineSvc,'private static void publishServiceRunning(boolean running)');
  check(!engineSvc.includes('static synchronized void publishServiceRunning')
    &&pub.includes('synchronized (serviceOwnerLock)')&&pub.includes('serviceGeneration++;')
    &&pub.includes('lastDeliveredSeq = 0L;'),
    'C07 publishServiceRunning uses serviceOwnerLock (not the class monitor) and resets the delivery sequence');
  const update=method(engineSvc,'public static boolean updateNotification(Context context, String info)');
  const iSeq=update.indexOf('mySeq = notificationSequence.incrementAndGet();');
  const iLock=update.indexOf('synchronized (serviceOwnerLock)');
  const iLockEnd=update.indexOf('}',iSeq);
  check(engineSvc.includes('AtomicLong notificationSequence')&&engineSvc.includes('private static long lastDeliveredSeq')
    &&iLock>=0&&iSeq>iLock&&iSeq<iLockEnd&&update.includes('deliverNotification(nm, notification, info, genAtCall, mySeq)'),
    'C08 updateNotification snapshots a monotonic sequence under serviceOwnerLock and passes it to delivery');
  const deliver=method(engineSvc,'private static boolean deliverNotification(android.app.NotificationManager nm,');
  check(deliver.includes('if (mySeq < lastDeliveredSeq) return false;')
    &&deliver.includes('&& mySeq >= lastDeliveredSeq')&&deliver.includes('lastDeliveredSeq = mySeq;')
    &&deliver.includes('lastStatusInfo = info;'),
    'C09 deliverNotification rejects stale sequences and writes lastStatusInfo only for the latest sequence');
  check(deliver.includes('nm.cancel(NOTIFICATION_ID)')&&deliver.includes('if (genAtCall == serviceGeneration)')
    &&deliver.includes('if (mySeq < lastDeliveredSeq) return false;'),
    'C10 deliverNotification keeps the generation-scoped late-cancel semantics without cancelling a newer delivery');
}

// ---------------------------------------------------------------- 184-D
{
  // v1.2.4 round-186 (P3-1): both Activities delegate to the single shared helper.
  const mainApply=(mainAct.match(/WebViewHardening\.apply\(/g)||[]).length;
  const statsApply=(statsAct.match(/WebViewHardening\.apply\(/g)||[]).length;
  check(webHardening.includes('static void apply(WebSettings settings, float fontScale, String tag)')
    &&webHardening.includes('WebSettings.FORCE_DARK_OFF')&&webHardening.includes('"setForceDarkStrategy"')
    &&webHardening.includes('"setForceDarkBehavior"')&&webHardening.includes('Build.VERSION_CODES.Q')
    &&webHardening.includes('Build.VERSION_CODES.TIRAMISU')
    &&webHardening.includes('setSafeBrowsingEnabled(true)')&&webHardening.includes('LOAD_DEFAULT')
    &&mainApply===1&&statsApply===1
    &&!mainAct.includes('"setForceDarkStrategy"')&&!statsAct.includes('"setForceDarkStrategy"'),
    'D01 WebViewHardening.apply is the single force-dark + Safe Browsing implementation and both Activities delegate once',
    {mainApply,statsApply});
  const statsBridge=method(statsAct,'public void openUrlInBrowser(String url)');
  const statsLogLines=statsBridge.split('\n').filter(l=>/Log\.(w|e|i)\(/.test(l));
  check(statsLogLines.length>=4&&statsLogLines.every(l=>l.includes('redactUrlForLog(trimmed)'))
    &&statsBridge.includes('openUrlInBrowser rejected non-http(s) URL: " + FileIoHelper.redactUrlForLog(trimmed)')
    &&statsBridge.includes('openUrlInBrowser failed for: " + FileIoHelper.redactUrlForLog(trimmed), e')
    &&statsLogLines.every(l=>l.includes('mobsf-ignore: android_logging')),
    'D02 StatsActivity bridge URL logs use the redaction helper and keep mobsf-ignore',{count:statsLogLines.length});
  check(statsAct.includes('Failed to open external URL from stats WebView: " + FileIoHelper.redactUrlForLog(url)')
    &&!statsAct.includes('"Failed to open external URL from stats WebView: " + url'),
    'D03 StatsActivity WebViewClient failure log redacts the URL');
  const stockOpen=method(stock,'public void openUrlInBrowser(String url)');
  const stockLogLines=stockOpen.split('\n').filter(l=>/Log\.(w|e|i)\(/.test(l));
  check(stockOpen.includes('openUrlInBrowser rejected non-http(s) URL: " + FileIoHelper.redactUrlForLog(trimmed)')
    &&stockOpen.includes('Opened external URL in browser: " + FileIoHelper.redactUrlForLog(trimmed)')
    &&stockOpen.includes('openUrlInBrowser failed for: " + FileIoHelper.redactUrlForLog(trimmed), e')
    &&stockLogLines.every(l=>!l.includes('" + trimmed')&&l.includes('redactUrlForLog(trimmed)')),
    'D04 StockfishNative openUrlInBrowser logs redact the URL and keep message prefixes',{count:stockLogLines.length});
  const writeUri=method(saf,'private void writeContentToUri(Uri uri, String content) throws Throwable');
  check(writeUri.includes('"Exported via SAF to: " + FileIoHelper.redactUrlForLog(uri.toString())')
    &&!writeUri.includes('"Exported via SAF to: " + uri.toString()')
    &&writeUri.includes('mobsf-ignore: android_logging'),
    'D05 SafPickerHelper SAF export log redacts the document URI');
  const helper=method(fileIo,'public static String redactUrlForLog(String raw)');
  check(helper.includes('java.net.URI')&&helper.includes('getScheme()')&&helper.includes('getHost()')
    &&helper.includes('"://"')&&helper.includes('len=')&&helper.includes('raw == null'),
    'D06 FileIoHelper.redactUrlForLog keeps scheme://host and falls back to length for malformed URLs');
}

// ---------------------------------------------------------------- 184-E
{
  const removed=['requestMultiPV','getMultiPVResult','isAutoConfig','deletePGNCache','getPGNCacheTags','setHapticEnabled'];
  const stillDeclared=removed.filter(n=>new RegExp('@JavascriptInterface\\s+public\\s+[\\w<>\\[\\]]+\\s+'+n+'\\s*\\(').test(stock));
  check(stillDeclared.length===0,'E01 the six zero-reference @JavascriptInterface methods are removed',stillDeclared);
  check(['setShowWDL','setLimitStrength','setElo','deletePGNCaches','getPGNCache','listPGNCaches']
    .every(n=>new RegExp('@JavascriptInterface\\s+public\\s+[\\w<>\\[\\]]+\\s+'+n+'\\s*\\(').test(stock)),
    'E02 retained bridge methods (incl. plural deletePGNCaches) are untouched');
  check(!stock.includes('_lastMultiPVJson'),'E03 the write-only _lastMultiPVJson field and its assignment are removed');
  check(/@JavascriptInterface\s+public\s+void setAutoConfig\(boolean enabled\)/.test(stock)
    &&/@JavascriptInterface\s+public\s+void performHaptic\(String type\)/.test(stock),
    'E04 retained auto-config and haptic bridge entry points remain declared');
}

// ---------------------------------------------------------------- 184-F
{
  check(cfg.includes('private boolean _difficultyApplied = false;')&&cfg.includes('private boolean _lastDifficultyLimitElo')
    &&cfg.includes('private int _lastDifficultyElo')&&cfg.includes('private int _lastDifficultySkill')
    &&cfg.includes('private boolean difficultyMatchesLocked(boolean targetLimit, int targetElo, int targetSkill)')
    &&cfg.includes('private void recordDifficultyLocked(boolean limitElo, int elo, int skillLevel)')
    &&cfg.includes('private void invalidateDifficultyLocked()'),
    'F01 difficulty dedup record fields and helpers exist');
  const clear=method(cfg,'public void clearLastApplied()');
  const apply=method(cfg,'public boolean applySettings()');
  const skill=method(cfg,'public int setEngineSkillLevel(int level)');
  const lim=method(cfg,'public int setEngineLimitElo(boolean enabled, int elo)');
  const elo=method(cfg,'public void setElo(int elo)');
  check(clear.includes('invalidateDifficultyLocked();')&&apply.includes('invalidateDifficultyLocked();')
    &&skill.includes('invalidateDifficultyLocked();')&&lim.includes('invalidateDifficultyLocked();')
    &&elo.includes('invalidateDifficultyLocked();'),
    'F02 clearLastApplied/applySettings/explicit strength setters invalidate the difficulty record');
  const diff=method(cfg,'public void setGameDifficulty(int level)');
  check((diff.match(/difficultyMatchesLocked\(/g)||[]).length===3
    &&(diff.match(/recordDifficultyLocked\(/g)||[]).length===3
    &&diff.indexOf('difficultyMatchesLocked(')<diff.indexOf('recordDifficultyLocked('),
    'F03 setGameDifficulty checks the dedup record in all three branches and records after dispatch');
  const hapCache=/\b_cachedVibrator\b/.test(haptic)&&/\b_vibratorChecked\b/.test(haptic)&&/\b_vibratorAvailable\b/.test(haptic);
  const resolve=method(haptic,'private android.os.Vibrator resolveVibrator()');
  check(hapCache&&resolve.includes('Build.VERSION.SDK_INT >= 31')&&resolve.includes('VibratorManager')
    &&resolve.includes('Context.VIBRATOR_SERVICE')&&resolve.includes('hasVibrator()')
    &&/_vibratorChecked = true;/.test(resolve),
    'F04 HapticManager caches the Vibrator instance and hasVibrator() result for both API branches');
  const perf=method(haptic,'public void performHaptic(String type)').split('\n').filter(l=>!l.trim().startsWith('//')).join('\n');
  check(perf.includes('android.os.Vibrator vibrator = resolveVibrator();')&&!perf.includes('getSystemService')
    &&!perf.includes('hasVibrator()'),
    'F05 performHaptic resolves the cached Vibrator without per-call getSystemService/hasVibrator');
}

console.log('round184-fix-contract: passed='+passed+' failed='+failed+' total='+(passed+failed));
if(failed)process.exitCode=1;