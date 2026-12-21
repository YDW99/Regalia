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

/* v1.2.4 round-176 regression contracts.
 * Loads the real production bundle and the real stats.html inline script.
 * Each block pins one round-176 repair (B-02/B-03/B-04/B-05/B-07/B-08/B-09/B-10/
 * B-13/B-14/B-15/B-17/B-20 and SEC-001/003/004) against the shipped bytes. */
'use strict';

// v1.2.4 round-185 (round-185): scan for the first
// inline <script> block without a backtracking HTML-parsing regexp.
function _extractFirstInlineScript(html){
  const source=String(html||'');
  const lower=source.toLowerCase();
  let cursor=0;
  while(cursor<lower.length){
    const open=lower.indexOf('<script',cursor);
    if(open<0)return null;
    const boundary=lower.charAt(open+7);
    if(boundary && !' \t\r\n\f>/'.includes(boundary)){cursor=open+7;continue;}
    const tagEnd=lower.indexOf('>',open+7);
    if(tagEnd<0)return null;
    const attrs=lower.slice(open+7,tagEnd).replace(/\s+/g,'');
    if(attrs.includes('src=')){cursor=tagEnd+1;continue;}
    const close=lower.indexOf('</script',tagEnd+1);
    if(close<0)return null;
    const closeEnd=lower.indexOf('>',close+8);
    if(closeEnd<0)return null;
    return source.slice(tagEnd+1,close);
  }
  return null;
}
const fs=require('fs'),path=require('path'),vm=require('vm');
const H=require('./bundle-harness.js');
const ROOT=H.root;

let passed=0,failed=0;
function check(ok,label,detail){
  if(ok){passed++;console.log('PASS '+label);}
  else{failed++;console.log('FAIL '+label+(detail===undefined?'':' :: '+JSON.stringify(detail)));}
}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

function statsSandbox(options){
  const html=fs.readFileSync(path.join(ROOT,'src/main/assets/stats.html'),'utf8');
  const scriptText=_extractFirstInlineScript(html)||'';
  if(!scriptText)throw new Error('stats inline script not found');
  const sb=H.makeSandbox();
  const contentEl=H.makeSandbox().document.createElement();
  sb.document.getElementById=id=>id==='content'?contentEl:null;
  sb.addEventListener=()=>{};sb.window.addEventListener=()=>{};
  const timers=new Map();
  if(options&&options.fakeTimers){
    let seq=0;
    sb.setTimeout=(fn,ms)=>{const id=++seq;timers.set(id,{fn,ms});return id;};
    sb.clearTimeout=id=>timers.delete(id);
  }
  class FakeWorker{
    constructor(url){this.url=url;this.terminated=false;this.posted=[];this.onmessage=null;this.onerror=null;}
    postMessage(d){this.posted.push(d);}
    terminate(){this.terminated=true;}
  }
  sb.Worker=FakeWorker;
  sb.Blob=class{constructor(parts){this.parts=parts;}};
  const revoked=[];
  sb.URL={createObjectURL(){return 'blob:r176/1';},revokeObjectURL(u){revoked.push(u);}};
  vm.runInContext(scriptText,sb,{filename:'stats.html'});
  return {sb,revoked,timers,run:code=>vm.runInContext(code,sb,{filename:'round176-stats.js'})};
}

function touchSandbox(){
  const sb=H.makeSandbox();
  const listeners={};
  sb.document.addEventListener=(type,fn)=>{(listeners[type]=listeners[type]||[]).push(fn);};
  const timers=new Map();let seq=0;
  sb.setTimeout=(fn,ms)=>{const id=++seq;timers.set(id,{fn,ms});return id;};
  sb.clearTimeout=id=>timers.delete(id);
  H.loadProductionBundle(sb);
  timers.clear();
  const fireTimer=id=>{const t=timers.get(id);timers.delete(id);t.fn();};
  const fire=(type,ev)=>{(listeners[type]||[]).forEach(fn=>fn(ev));};
  return {sb,timers,fire,fireTimer};
}

(async()=>{
  const loaded=H.loadProductionBundle();
  const chess=loaded.sandbox;
  const run=code=>H.run(chess,code);
  for(const n of loaded.notes)H.note?.(n);

  // ---------- B-02: discarded onEngineEval branches settle _evalLoading + timer ----------
  {
    const r=run(`(function(){
      gameOver=null; reviewMode=false; setupMode=false; playerColor='white';
      _evalLoading=true; _evalSafetyTimerId=setTimeout(function(){},9999);
      _evalRequestGen=1; _evalLastDispatchedGen=2; _evalLastDispatchedFen='fenA';
      onEngineEval(30,0,12,500,300,200,0,'fenB'); // fen mismatch branch
      return JSON.stringify({loading:_evalLoading,timer:_evalSafetyTimerId});
    })()`);
    const o=JSON.parse(r);
    check(o.loading===false&&o.timer===null,
      'B-02 fen-mismatch discard clears _evalLoading and disarms the eval watchdog',o);

    const r2=run(`(function(){
      gameOver=null; reviewMode=false; setupMode=false; playerColor='white';
      _evalLoading=true; _evalSafetyTimerId=setTimeout(function(){},9999);
      _evalRequestGen=1; _evalLastDispatchedGen=2; _evalLastDispatchedFen=null;
      onEngineEval(30,0,12,500,300,200,0,null); // gen mismatch branch (no fen identity)
      return JSON.stringify({loading:_evalLoading,timer:_evalSafetyTimerId});
    })()`);
    const o2=JSON.parse(r2);
    check(o2.loading===false&&o2.timer===null,
      'B-02 gen-mismatch discard clears _evalLoading and disarms the eval watchdog',o2);

    const r3=run(`(function(){
      gameOver=null; reviewMode=true; setupMode=false; playerColor='white';
      reviewStates=[{state:initState()}]; reviewStep=0; _reviewAnalyzeStep=0;
      _reviewAnalyzeAllActive=true; _evalRequestBatchGen=7; _reviewAnalyzeGen=7; _evalRequestReviewMode=true;
      _evalRequestGen=1; _evalLastDispatchedGen=1; _evalLastDispatchedFen='f';
      _evalLoading=true; _evalSafetyTimerId=setTimeout(function(){},9999);
      _batchLastDispatched={gen:99,step:0,fen:'other'};
      onEngineEval(20,0,10,500,300,200,0,'xfen'); // batch guard mismatch branch
      var out={loading:_evalLoading,timer:_evalSafetyTimerId};
      _reviewAnalyzeAllActive=false;
      return JSON.stringify(out);
    })()`);
    const o3=JSON.parse(r3);
    check(o3.loading===false&&o3.timer===null,
      'B-02 stale batch guard clears _evalLoading and disarms the eval watchdog',o3);
  }

  // ---------- P1-08: a pre-reset eval callback cannot paint the new position ----------
  {
    const r=run(`(function(){
      gameOver=null; reviewMode=false; setupMode=false; playerColor='white';
      _evalRequestReviewMode=false;
      _evalRequestGen=5; _evalLastDispatchedGen=5; _evalLastDispatchedFen=null;
      _evalStaleGen=6; // _resetEvalState() advanced the epoch
      _sfEval=42; _sfEvalReady=true;
      _evalLoading=true; _evalSafetyTimerId=setTimeout(function(){},9999);
      onEngineEval(30,0,12,500,0,500,0,null);
      return JSON.stringify({eval:_sfEval,ready:_sfEvalReady,loading:_evalLoading,timer:_evalSafetyTimerId});
    })()`);
    const o=JSON.parse(r);
    check(o.eval===42&&o.ready===true&&o.loading===false&&o.timer===null,
      'P1-08 an eval callback from before _resetEvalState cannot overwrite the new position display',o);
  }

  // ---------- B-03: token must not outrun a failed cache flush ----------
  {
    const r=run(`(function(){
      var origSave=AndroidBridge.saveEvalCacheSync;
      var origPT=AndroidBridge.persistentSetSync;
      var pt=null;
      AndroidBridge.saveEvalCacheSync=function(){return false;};
      var origLS=localStorage.setItem; localStorage.setItem=function(){ throw new Error('quota'); };
      AndroidBridge.persistentSetSync=function(k,v){ pt=pt||{}; pt[k]=v; return false; };
      _reviewEvalCache.set(0,{kind:'eval',eval:20,wdlW:500,wdlD:0,wdlL:500});
      var res=_reviewEvalCacheWriteToken('newtoken|h0:1,2');
      var out={res:res, tokenKey:pt&&pt['Regalia_reviewEvalCacheGame']||null};
      AndroidBridge.saveEvalCacheSync=function(){return true;};
      var res2=_reviewEvalCacheWriteToken('tok2|h0:1,2');
      out.res2=res2; out.tokenKey2=pt&&pt['Regalia_reviewEvalCacheGame']||null;
      AndroidBridge.saveEvalCacheSync=origSave;
      AndroidBridge.persistentSetSync=origPT;
      localStorage.setItem=origLS;
      return JSON.stringify(out);
    })()`);
    const o=JSON.parse(r);
    check(o.res===false&&o.tokenKey===null,
      'B-03 failed flush leaves the persisted game token on the old game (never advances it)',o);
    check(o.res2===true&&o.tokenKey2==='tok2|h0:1,2',
      'B-03 a successful flush advances the persisted game token',o);
  }

  // ---------- B-04: touch guards (behaviour through the real listeners) ----------
  {
    const uiSrc=fs.readFileSync(path.join(ROOT,'src/main/assets/chess.src/ui.js'),'utf8');
    check(/const t=e\.touches\[0\];\s*\n\s*if\(!t\)return;/.test(uiSrc),
      'B-04 touchmove ignores a touch event whose touchlist is empty');
    check(/_suppressReleaseTimer/.test(uiSrc)&&/touchcancel[\s\S]{0,260}_suppressNextBoardClick=false;/.test(uiSrc),
      'B-04 touchcancel clears the stale click-suppression flag and its fallback timer');

    const ts=touchSandbox();
    const board={closest:s=>s==='.bgrid'?{}:null};
    ts.sb._suppressNextBoardClick=false;
    ts.sb.reviewMode=false;
    ts.fire('touchstart',{touches:[{clientX:10,clientY:10}],target:board});
    let threw=false,prevented=0;
    try{ts.fire('touchmove',{touches:[],preventDefault(){prevented++;}});}catch(e){threw=true;}
    check(!threw&&prevented===0,
      'B-04 a touchmove whose touchlist became empty after the last finger lifted is a safe no-op');
    // Long-press -> touchend arms the suppression flag and its 300 ms fallback.
    ts.timers.clear();
    ts.fire('touchstart',{touches:[{clientX:10,clientY:10}],target:board});
    const lp=[...ts.timers.entries()].find(x=>x[1].ms===500);
    if(lp)ts.fireTimer(lp[0]);
    ts.fire('touchend',{touches:[{clientX:10,clientY:10}]});
    const armed=ts.sb._suppressNextBoardClick===true;
    const fallback=[...ts.timers.entries()].find(x=>x[1].ms===300);
    if(fallback)ts.fireTimer(fallback[0]);
    check(armed&&ts.sb._suppressNextBoardClick===false,
      'B-04 a long-press suppresses the following click and the 300 ms fallback releases it');
    // touchcancel cancels both the armed flag and the pending fallback timer.
    ts.fire('touchstart',{touches:[{clientX:10,clientY:10}],target:board});
    const lp2=[...ts.timers.entries()].find(x=>x[1].ms===500);
    if(lp2)ts.fireTimer(lp2[0]);
    ts.fire('touchend',{touches:[{clientX:10,clientY:10}]});
    const beforeCancel=ts.sb._suppressNextBoardClick===true&&[...ts.timers.entries()].some(x=>x[1].ms===300);
    ts.fire('touchcancel',{});
    check(beforeCancel&&ts.sb._suppressNextBoardClick===false&&![...ts.timers.entries()].some(x=>x[1].ms===300),
      'B-04 touchcancel clears the suppression flag and the pending fallback timer together');
  }

  // ---------- B-05: resign invalidates the AI request epoch and watchdog ----------
  {
    const r=run(`(function(){
      gameOver=null; reviewMode=false; setupMode=false; playerColor='white';
      _engineReady=false;
      _aiSafetyTimerId=setTimeout(function(){},9999);
      _resignGame();
      return JSON.stringify({timer:_aiSafetyTimerId,over:!!gameOver});
    })()`);
    const o=JSON.parse(r);
    check(o.timer===null&&o.over===true,
      'B-05 resign clears the AI safety timer and still records game over',o);

    const r2=run(`(function(){
      gameOver=null; reviewMode=false; setupMode=false; playerColor='white'; _engineReady=false;
      _aiMoveRequestId=7; _currentAiRequestId=7;
      _goAckTimerId=setTimeout(function(){},9999); _goAckRequestId=7;
      _aiSafetyTimerId=setTimeout(function(){},9999);
      moveRecords=[]; stateHistory=[];
      window.__toasts=[]; showToast=function(t){__toasts.push(t);};
      render=function(){};
      _resignGame();
      var after={req:_aiMoveRequestId,current:_currentAiRequestId,goAck:_goAckTimerId,safety:_aiSafetyTimerId,over:!!gameOver};
      onBestMove('e2e4',7);
      onEngineGoFailed(7);
      return JSON.stringify({after:after,moves:moveRecords.length,over:!!gameOver,toasts:__toasts.length});
    })()`);
    const o2=JSON.parse(r2);
    check(o2.after.req===8&&o2.after.current===7&&o2.after.goAck===null&&o2.after.safety===null&&o2.after.over===true,
      'B-05 resign advances the AI request epoch and clears both the go-ack watchdog and safety timer',o2);
    check(o2.moves===0&&o2.over===true&&o2.toasts===0,
      'B-05 a late bestmove or go-failure for the resigned request is discarded without touching the finished game',o2);
  }

  // ---------- B-07: importPGN null-move branch keeps arrays aligned ----------
  {
    const r=run(`(function(){
      _resetSkippedMoveRecordIdx();
      var real=_parsePGN('1. e4 e5 2. Nf3 Nc6 *');
      var bad=real.moves.slice(0,2);
      bad.push({notation:'xx', move:{from:null,to:null}, state:real.moves[1].state, mainTokenIdx:2});
      bad.push(real.moves[2]); bad.push(real.moves[3]);
      var rr={startFEN:real.startFEN,variant:real.variant,variations:real.variations||{},
        extractedEvals:[],extractedAnnotations:[],extractedComments:{},moves:bad};
      var origParse=_parsePGN, origRender=render, origClock=typeof startClockIfNeeded==='function'?startClockIfNeeded:undefined;
      _parsePGN=function(){return rr;};
      render=function(){};
      if(typeof startClockIfNeeded==='function')startClockIfNeeded=function(){};
      try{ importPGN('x'); }finally{ _parsePGN=origParse; render=origRender; if(origClock)startClockIfNeeded=origClock; }
      return JSON.stringify({mr:moveRecords.length,hist:stateHistory.length,
        shape:moveRecords.map(function(x){return x?1:0;}),
        skip:_skippedMoveRecordIdx.has(2), turn:gameState.currentTurn, fmn:gameState.fullMoveNumber});
    })()`);
    const o=JSON.parse(r);
    check(o.mr===5&&o.hist===5&&o.shape.join(',')==='1,1,0,1,1',
      'B-07 a null-from/to move pushes a placeholder in BOTH moveRecords and stateHistory',o);
    check(o.skip===true&&o.turn==='black'&&o.fmn===3,
      'B-07 the skipped move is registered as skipped and its side-to-move advance stays in sync',o);

    run(`window.__r176ForgeImport=function(makeBad){
      _resetSkippedMoveRecordIdx();
      var real=_parsePGN('1. e4 e5 2. Nf3 Nc6 *');
      var bad=real.moves.slice(0,2);
      bad.push(makeBad(real.moves[1].state));
      bad.push(real.moves[2]); bad.push(real.moves[3]);
      var rr={startFEN:real.startFEN,variant:real.variant,variations:real.variations||{},
        extractedEvals:[],extractedAnnotations:[],extractedComments:{},moves:bad};
      var origParse=_parsePGN, origRender=render, origClock=typeof startClockIfNeeded==='function'?startClockIfNeeded:undefined;
      _parsePGN=function(){return rr;};
      render=function(){};
      if(typeof startClockIfNeeded==='function')startClockIfNeeded=function(){};
      try{ importPGN('x'); }finally{ _parsePGN=origParse; render=origRender; if(origClock)startClockIfNeeded=origClock; }
      return JSON.stringify({mr:moveRecords.length,hist:stateHistory.length,
        shape:moveRecords.map(function(x){return x?1:0;}),
        skip:_skippedMoveRecordIdx.has(2),turn:gameState.currentTurn,fmn:gameState.fullMoveNumber,
        repUnknown:!!gameState.repetitionUnknown});
    };`);
    const badCoords=JSON.parse(run("__r176ForgeImport(function(st){return {notation:'xx',move:{from:{row:'0',col:0},to:{row:4,col:4}},state:st,mainTokenIdx:2};})"));
    check(badCoords.mr===5&&badCoords.hist===5&&badCoords.shape.join(',')==='1,1,0,1,1'
      &&badCoords.skip===true&&badCoords.turn==='black'&&badCoords.fmn===3&&badCoords.repUnknown===true,
      'B-07 a move with non-numeric from/to gets the same placeholder, skip marker and turn advance',badCoords);
    const diverged=JSON.parse(run("__r176ForgeImport(function(st){return {notation:'xx',move:{from:{row:3,col:3},to:{row:4,col:3}},state:st,mainTokenIdx:2};})"));
    check(diverged.mr===5&&diverged.hist===5&&diverged.shape.join(',')==='1,1,0,1,1'
      &&diverged.skip===true&&diverged.turn==='black'&&diverged.fmn===3&&diverged.repUnknown===true,
      'B-07 a diverged replay (empty from-square) gets the same placeholder and turn advance',diverged);
  }

  // ---------- B-08: stats worker rejects every parked task on crash/timeout ----------
  {
    const st=statsSandbox();
    const r=await st.run(`(async function(){
      _statsWorkerSupported=true; _statsWorker=null;
      var w=_getStatsWorker();
      var p1=_computeHeatmapStatsAsync([[[]]]).catch(function(e){return 'ERR:'+e.message;});
      var p2=_computeHeatmapStatsAsync([[[]]]).catch(function(e){return 'ERR:'+e.message;});
      var pendingBefore=Object.keys(w._pending).length;
      w.onerror(new Error('crash'));
      var after=Object.keys(w._pending).length;
      var a=await p1, b=await p2;
      return JSON.stringify({pendingBefore:pendingBefore,after:after,a:a,b:b,term:w.terminated});
    })()`);
    const o=JSON.parse(r);
    check(o.pendingBefore===2&&o.after===0&&o.a==='ERR:Worker crashed'&&o.b==='ERR:Worker crashed'&&o.term===true,
      'B-08 worker onerror rejects every task parked on that worker (not just one)',o);

    const st2=statsSandbox({fakeTimers:true});
    st2.sb.__fireTimerByMs=function(ms){
      const entry=[...st2.timers.entries()].find(x=>x[1].ms===ms);
      if(!entry)return false;
      st2.timers.delete(entry[0]);
      entry[1].fn();
      return true;
    };
    const r2=await st2.run(`(async function(){
      _statsWorkerSupported=true; _statsWorker=null;
      var w=_getStatsWorker();
      w.postMessage=function(){};
      var states=[null,null];
      var p1=_computeHeatmapStatsAsync([[[]]]);
      var p2=_computeHeatmapStatsAsync([[[]]]);
      p1.then(function(){states[0]='OK';},function(e){states[0]='ERR:'+e.message;});
      p2.then(function(){states[1]='OK';},function(e){states[1]='ERR:'+e.message;});
      var pendingBefore=Object.keys(w._pending).length;
      var fired=__fireTimerByMs(30000);
      for(var i=0;i<6;i++)await Promise.resolve();
      return JSON.stringify({pendingBefore:pendingBefore,fired:fired,after:Object.keys(w._pending).length,
        states:states,term:w.terminated,url:w._url,globalNull:_statsWorker===null});
    })()`);
    const o2=JSON.parse(r2);
    check(o2.pendingBefore===2&&o2.fired===true&&o2.after===0
      &&o2.states[0]==='ERR:Heatmap worker timeout (30s)'&&o2.states[1]==='ERR:Heatmap worker timeout (30s)'
      &&o2.term===true&&o2.url===null&&o2.globalNull===true&&st2.revoked.length===1,
      'B-08 a heatmap worker timeout rejects every task parked on that worker and terminates it',o2);
  }

  // ---------- B-09: selectMove rejects out-of-range index ----------
  {
    const st=statsSandbox();
    const r=st.run(`(function(){
      _payload={pgn:'1. e4 e5 *',moveRecords:null,evals:null,visualAnnotations:null,gameVariant:null};
      var calls=0; render=function(){calls++;};
      _selectedMoveIdx=3;
      selectMove(99);
      return JSON.stringify({sel:_selectedMoveIdx,calls:calls});
    })()`);
    const o=JSON.parse(r);
    check(o.sel===-1&&o.calls===1,
      'B-09 an out-of-range selectMove index is rejected and resets the selection',o);

    const r2=st.run(`(function(){
      _payload={pgn:'1. e4 e5 *',moveRecords:null,evals:null,visualAnnotations:null,gameVariant:null};
      var calls=0; render=function(){calls++;};
      _selectedMoveIdx=1; selectMove(-1);
      var neg=_selectedMoveIdx;
      _selectedMoveIdx=1; selectMove(NaN);
      var nan=_selectedMoveIdx;
      _selectedMoveIdx=0; selectMove(1);
      var lastIdx=_selectedMoveIdx;
      selectMove(1);
      var toggled=_selectedMoveIdx;
      _selectedMoveIdx=0; selectMove(2);
      var pastEnd=_selectedMoveIdx;
      return JSON.stringify({neg:neg,nan:nan,lastIdx:lastIdx,toggled:toggled,pastEnd:pastEnd,calls:calls});
    })()`);
    const o2=JSON.parse(r2);
    check(o2.neg===-1&&o2.nan===-1&&o2.pastEnd===-1,
      'B-09 negative, NaN and past-the-end indexes are all rejected',o2);
    check(o2.lastIdx===1&&o2.toggled===-1,
      'B-09 the last valid move index is accepted and toggles back off on a second click',o2);
  }

  // ---------- B-10: tablebase callback checks position key (in-place moves) ----------
  {
    const r=run(`(function(){
      window.__tbProbe=probeTablebase;
      probeTablebase=function(){ return new Promise(function(res){ window.__tbRes=res; }); };
      isTbOffline=function(){return false;};
      window.__tbRender=render; render=function(){};
      window.__autoSel=0;
      autoSelectTablebaseMove=function(){ window.__autoSel++; };
      _tbLoading=false; _tbLoadingOwner=null;
      gameState=initState(); playerColor='white';
      _triggerTbQuery();
      window.__tbRes({category:'win',dtz:1,moves:[{uci:'e2e4',category:'loss',dtz:-1}]});
      return 'unc';
    })()`);
    await sleep(60);
    const unchanged=run('window.__autoSel');
    check(unchanged===1,
      'B-10 an unchanged position still auto-selects the tablebase move',unchanged);

    run(`(function(){
      _tbLoading=false; _tbLoadingOwner=null;
      _triggerTbQuery();
      var mv={from:{row:6,col:4},to:{row:4,col:4},piece:gameState.board[6][4]};
      makeMvInPlace(gameState,mv); // same board array, different position
      window.__autoSel=0;
      window.__tbRes({dtz:1,moves:[{uci:'e7e5'}]});
    })()`);
    await sleep(60);
    const mutated=run('window.__autoSel');
    check(mutated===0,
      'B-10 an in-place move invalidates the tablebase auto-select even with the same board array',mutated);
    run('probeTablebase=window.__tbProbe;render=window.__tbRender;');
  }

  // ---------- B-13: startGame / exitSetup honour the refused save-check ----------
  {
    const r=run(`(function(){
      _pgnExportPendingAction=function(){}; _pgnExportStaleTimer=1;
      var runs=[0,0];
      var realImpl=_startGameImpl, realExit=_exitSetupImpl;
      _startGameImpl=function(){ runs[0]++; };
      _exitSetupImpl=function(){ runs[1]++; };
      setupErrors=[]; validateSetupPosition=function(){return [];};
      window._setupEntrySnap=null; setupMode=false;
      startGame();
      exitSetup();
      _startGameImpl=realImpl; _exitSetupImpl=realExit;
      _pgnExportPendingAction=null; _pgnExportStaleTimer=0;
      return JSON.stringify(runs);
    })()`);
    check(r==='[0,0]',
      'B-13 a refused save-check keeps startGame and exitSetup from running their destructive impls',r);

    const r2=run(`(function(){
      var calls=[0,0,0];
      var origWith=_withPGNSaveCheck, origPrompt=window.prompt, origImportFEN=importFEN, origImportFile=importPGNFile;
      _withPGNSaveCheck=function(cb){return false;};
      window.prompt=function(){calls[0]++;return '';};
      importFEN=function(){calls[1]++;};
      importPGNFile=function(){calls[2]++;};
      _doPastePGN(); _importFENWithSaveCheck(); _importPGNFileWithSaveCheck();
      var refused=calls.slice();
      _withPGNSaveCheck=function(cb){cb();return true;};
      _doPastePGN(); _importFENWithSaveCheck(); _importPGNFileWithSaveCheck();
      var allowed=calls.slice();
      _withPGNSaveCheck=origWith; window.prompt=origPrompt; importFEN=origImportFEN; importPGNFile=origImportFile;
      return JSON.stringify({refused:refused,allowed:allowed});
    })()`);
    const o2=JSON.parse(r2);
    check(o2.refused.join(',')==='0,0,0'&&o2.allowed.join(',')==='1,1,1',
      'B-13 paste, FEN and PGN-file wrappers also honour a refused save-check and run when accepted',o2);
  }

  // ---------- B-14: id-less receipt with no parked action is a no-op ----------
  {
    const r=run(`(function(){
      _pgnExportPendingAction=null;
      _pgnExportPendingTimer=12345; _pgnExportStaleTimer=67890;
      _pgnExportPendingToken=5;
      _pgnExportReceipt(true, undefined);
      var o={timer:_pgnExportPendingTimer,stale:_pgnExportStaleTimer,token:_pgnExportPendingToken};
      _pgnExportPendingTimer=0; _pgnExportStaleTimer=0;
      return JSON.stringify(o);
    })()`);
    const o=JSON.parse(r);
    check(o.timer===12345&&o.stale===67890&&o.token===5,
      'B-14 an id-less export receipt cannot clear timers armed by another flow',o);

    const r2=run(`(function(){
      var ran=0;
      _pgnExportPendingAction=function(){ran++;};
      _pgnExportPendingTimer=111; _pgnExportStaleTimer=222; _pgnExportPendingToken=5;
      window.__b14Toasts=[]; showToast=function(t){__b14Toasts.push(t);};
      _pgnExportReceipt(false, undefined);
      var out={ran:ran,action:_pgnExportPendingAction===null,timer:_pgnExportPendingTimer,
        stale:_pgnExportStaleTimer,token:_pgnExportPendingToken,toasts:__b14Toasts.length};
      _pgnExportPendingTimer=0; _pgnExportStaleTimer=0;
      return JSON.stringify(out);
    })()`);
    const o2=JSON.parse(r2);
    check(o2.ran===0&&o2.action===true&&o2.timer===0&&o2.stale===0&&o2.token===6&&o2.toasts===1,
      'B-14 an id-less receipt still settles a parked save-then-continue action',o2);
  }

  // ---------- B-15: renameHumanPlayer sanitises control chars and quotes ----------
  {
    const r=run(`(function(){
      showToast=function(){}; render=function(){};
      playerColor='white';
      window.prompt=function(){return ' "Q"\\\\x\\u0001y ';};
      _renameHumanPlayer();
      return JSON.stringify(_humanPlayerName);
    })()`);
    check(JSON.parse(r)==="'Q''xy",
      'B-15 a renamed player value is stripped of PGN-unsafe quotes/backslashes/control chars',r);

    const r2=run(`(function(){
      showToast=function(){}; render=function(){};
      playerColor='white';
      window.prompt=function(){return '  '+'a'.repeat(35)+'\\u007f  ';};
      _renameHumanPlayer();
      return JSON.stringify(_humanPlayerName);
    })()`);
    const renamed=JSON.parse(r2);
    check(typeof renamed==='string'&&renamed.length===30&&/^a{30}$/.test(renamed),
      'B-15 the stored player name drops DEL and is capped at 30 characters',renamed);
  }

  // ---------- B-17: invalid bestmove clears ponder/MultiPV state ----------
  {
    const r=run(`(function(){
      gameOver=null; reviewMode=false; setupMode=false; playerColor='white';
      _aiMoveRequestId=3; _currentAiRequestId=3; _aiSafetyTimerId=null;
      _ponderGen=5; _ponderMoveSAN='x'; _ponderBarInfo='y'; _pendingPonderMoveUCI='e2e4'; _multiPVLines=[1,2];
      isAIThinking=true; _aiBarInfo='info';
      window.__doAIMoveCalls=0; doAIMove=function(){window.__doAIMoveCalls++;};
      onBestMove('badmove',3);
      return JSON.stringify({gen:_ponderGen,san:_ponderMoveSAN,bar:_ponderBarInfo,pv:_multiPVLines.length,
        pending:_pendingPonderMoveUCI,calls:window.__doAIMoveCalls,thinking:isAIThinking});
    })()`);
    const o=JSON.parse(r);
    check(o.gen>5&&o.san===''&&o.bar===''&&o.pv===0&&o.pending===null&&o.calls===0&&o.thinking===false,
      'B-17 an unparseable bestmove resets ponder/MultiPV display state before retrying',o);

    const noPiece=JSON.parse(run(`(function(){
      gameOver=null; reviewMode=false; setupMode=false; playerColor='white';
      gameState=initState();
      _aiMoveRequestId=4; _currentAiRequestId=4; _aiSafetyTimerId=null;
      _ponderGen=5; _ponderMoveSAN='x'; _ponderBarInfo='y'; _pendingPonderMoveUCI='e2e4'; _multiPVLines=[1,2];
      isAIThinking=true; _aiBarInfo='info';
      window.__doAIMoveCalls=0; doAIMove=function(){__doAIMoveCalls++;};
      onBestMove('d4d5',4); // d4 is empty on the initial board
      return JSON.stringify({gen:_ponderGen,san:_ponderMoveSAN,bar:_ponderBarInfo,pv:_multiPVLines.length,
        pending:_pendingPonderMoveUCI,thinking:isAIThinking,over:!!gameOver});
    })()`));
    check(noPiece.gen>5&&noPiece.san===''&&noPiece.bar===''&&noPiece.pv===0&&noPiece.pending===null
      &&noPiece.thinking===false&&noPiece.over===false,
      'B-17 a bestmove with no piece on its from-square resets ponder/MultiPV state',noPiece);

    const noneNonTerminal=JSON.parse(run(`(function(){
      gameOver=null; reviewMode=false; setupMode=false; playerColor='white';
      gameState=initState();
      _aiMoveRequestId=4; _currentAiRequestId=4; _aiSafetyTimerId=setTimeout(function(){},9999);
      _ponderGen=5; _ponderMoveSAN='x'; _ponderBarInfo='y'; _pendingPonderMoveUCI='e2e4'; _multiPVLines=[1,2];
      isAIThinking=true; _aiBarInfo='info';
      try{ onBestMove('(none)',4); }catch(e){ window.__noneErr=String(e&&e.message||e); }
      var out={gen:_ponderGen,san:_ponderMoveSAN,pv:_multiPVLines.length,thinking:isAIThinking,
        timerArmed:_aiSafetyTimerId!==null,err:window.__noneErr||null};
      if(_aiSafetyTimerId){clearTimeout(_aiSafetyTimerId);_aiSafetyTimerId=null;}
      return JSON.stringify(out);
    })()`));
    check(noneNonTerminal.err===null&&noneNonTerminal.gen>5&&noneNonTerminal.san===''
      &&noneNonTerminal.pv===0&&noneNonTerminal.thinking===true&&noneNonTerminal.timerArmed===true,
      'B-17 a spurious (none) on a live position clears ponder state while keeping the retry armed',noneNonTerminal);

    const noneTerminal=JSON.parse(run(`(function(){
      gameOver=null; reviewMode=false; setupMode=false; playerColor='white';
      var p=_parsePGN('1. f3 e5 2. g4 Qh4#');
      gameState=p.moves[3].state;
      _aiMoveRequestId=4; _currentAiRequestId=4; _aiSafetyTimerId=setTimeout(function(){},9999);
      _ponderGen=5; _ponderMoveSAN='x'; _ponderBarInfo='y'; _pendingPonderMoveUCI='e2e4'; _multiPVLines=[1,2];
      isAIThinking=true; _aiBarInfo='info';
      render=function(){};
      onBestMove('(none)',4);
      return JSON.stringify({gen:_ponderGen,san:_ponderMoveSAN,pv:_multiPVLines.length,thinking:isAIThinking,
        timer:_aiSafetyTimerId,over:!!gameOver,status:_gameOverStatusKey||null});
    })()`));
    check(noneTerminal.gen>5&&noneTerminal.san===''&&noneTerminal.pv===0&&noneTerminal.thinking===false
      &&noneTerminal.timer===null&&noneTerminal.over===true,
      'B-17 a genuine terminal (none) applies game over, clears timers and clears ponder state',noneTerminal);
  }

  // ---------- B-20: #0 / M0 %eval is rejected ----------
  {
    const r=run(`(function(){
      var t0=_parsePGNText('1. e4 { [%eval #0] } e5 *');
      var t1=_parsePGNText('1. e4 { [%eval M0] } e5 *');
      var t2=_parsePGNText('1. e4 { [%eval #3] } e5 *');
      return JSON.stringify({
        none0:t0&&t0.extractedEvals?t0.extractedEvals.length:-1,
        none1:t1&&t1.extractedEvals?t1.extractedEvals.length:-1,
        mate3:t2&&t2.extractedEvals?t2.extractedEvals.length:-1,
        mateVal:t2&&t2.extractedEvals&&t2.extractedEvals[0]?t2.extractedEvals[0].mate:null});
    })()`);
    const o=JSON.parse(r);
    check(o.none0===0&&o.none1===0&&o.mate3===1&&o.mateVal===3,
      'B-20 #0 and M0 are not stored as mate evaluations while #3 still is',o);
  }

  // ---------- P1-06: redo landing on a terminal position restores game over ----------
  {
    const r=run(`(function(){
      playerColor='white'; reviewMode=false; setupMode=false;
      var p=_parsePGN('1. f3 e5 2. g4 Qh4#');
      gameState=cloneS(p.moves[2].state);
      moveRecords=p.moves.slice(0,3).map(function(m){return {notation:m.notation};});
      stateHistory=[{state:cloneS(p.moves[2].state),moveRecords:[],lastMove:null,selectedSquare:null,clocks:null}];
      _redoStack=[{state:cloneS(p.moves[3].state),moveRecords:moveRecords.concat([{notation:p.moves[3].notation}]),
        lastMove:null,selectedSquare:null,clocks:null}];
      gameOver=null; _gameOverStatusKey=null; gameClockTimerId=null;
      render=function(){}; requestEngineEval=function(){}; HapticManager.fire=function(){};
      redoMove();
      return JSON.stringify({over:!!gameOver,key:_gameOverStatusKey,stack:_redoStack.length,
        moves:moveRecords.length,hist:stateHistory.length,timer:gameClockTimerId});
    })()`);
    const o=JSON.parse(r);
    check(o.over===true&&o.key==='checkmate'&&o.stack===0&&o.moves===4&&o.hist===2&&o.timer===null,
      'P1-06 redo that lands on checkmate re-applies game over before restoring clocks',o);
  }

  // ---------- P1-07: missing review game identity must not purge the eval cache ----------
  {
    const r=run(`(function(){
      var origGet=AndroidBridge.persistentGet, origSet=AndroidBridge.persistentSetSync;
      var calls=[];
      AndroidBridge.persistentGet=function(k){calls.push('get:'+k);return 'oldtoken';};
      AndroidBridge.persistentSetSync=function(k,v){calls.push('set:'+k);return true;};
      reviewBaseState=null;
      _reviewEvalCache.set(0,{eval:12,mate:0,depth:1,seldepth:1});
      var tok=_reviewGameToken();
      _reviewEvalCacheBindGame();
      var missing={tok:tok,has:_reviewEvalCache.has(0),calls:calls.length};
      var origTokFn=_reviewGameToken;
      _reviewGameToken=function(){return '0:';};
      calls.length=0;
      _reviewEvalCacheBindGame();
      var sentinel={has:_reviewEvalCache.has(0),calls:calls.length};
      _reviewGameToken=origTokFn;
      AndroidBridge.persistentGet=origGet; AndroidBridge.persistentSetSync=origSet;
      return JSON.stringify({missing:missing,sentinel:sentinel});
    })()`);
    const o=JSON.parse(r);
    check(o.missing.tok===null&&o.missing.has===true&&o.missing.calls===0,
      'P1-07 a missing review base yields no game token and bind leaves the cache/token untouched',o);
    check(o.sentinel.has===true&&o.sentinel.calls===0,
      'P1-07 the legacy parseable 0: sentinel is treated as no identity (no purge/write)',o);
  }

  // ---------- P1-09: PGN cache save releases its guard after an exception and skips null records ----------
  {
    const r=run(`(function(){
      _pgnCacheOpInProgress=false; _pendingPGNCacheSave=null; _pgnPartialEvalDialogActive=false;
      window.prompt=function(){return 'safeName';};
      _showPGNExportAnnotationDialog=function(cb){cb(true);};
      _pgnCacheSaveCurrentImpl=function(){throw new Error('boom');};
      window.__p19Toasts=[]; showToast=function(t){__p19Toasts.push(t);};
      _pgnCacheSaveCurrent();
      var exc={busy:_pgnCacheOpInProgress,toasts:__p19Toasts.length};
      _reviewEvalCache.clear();
      moveRecords=[{time:null},null,{time:null}];
      _cachedOriginalPGN='1. e4 *'; reviewMode=false;
      var ctx={threw:false,useOriginal:false};
      try{ var c=_pgnCacheBuildSaveContext(false); ctx.useOriginal=!!c.useOriginal; }catch(e){ ctx.threw=true; }
      return JSON.stringify({exc:exc,ctx:ctx});
    })()`);
    const o=JSON.parse(r);
    check(o.exc.busy===false&&o.exc.toasts>=1,
      'P1-09 an exception inside the annotation callback still releases _pgnCacheOpInProgress',o);
    check(o.ctx.threw===false&&o.ctx.useOriginal===true,
      'P1-09 the save context tolerates null placeholder and skipped PGN records',o);
  }

  // ---------- P1-10: cancelling the tag prompt keeps tags; an empty string clears them ----------
  {
    const r=run(`(function(){
      _pgnCacheList=[{name:'n',tags:['keep']}];
      _pgnCacheOpInProgress=false;
      var calls=[];
      AndroidBridge.setPGNCacheTags=function(n,j){calls.push(j);return true;};
      _refreshPGNCacheList=function(){}; render=function(){}; showToast=function(){};
      HapticManager.fire=function(){};
      window.prompt=function(){return null;};
      _pgnCacheEditTags('n');
      var cancel={busy:_pgnCacheOpInProgress,calls:calls.length};
      window.prompt=function(){return '';};
      _pgnCacheEditTags('n');
      var empty={busy:_pgnCacheOpInProgress,last:calls[calls.length-1]};
      return JSON.stringify({cancel:cancel,empty:empty});
    })()`);
    const o=JSON.parse(r);
    check(o.cancel.busy===false&&o.cancel.calls===0,
      'P1-10 cancelling the PGN-cache tag prompt performs no save and leaves the guard released',o);
    check(o.empty.busy===false&&o.empty.last==='[]',
      'P1-10 an explicit empty string still saves an empty tag array (distinct from cancel)',o);
  }

  // ---------- SEC-001/003/004: Java logs stay content-free ----------
  {
    const javaRoot=path.join(ROOT,'src/main/java/com/Regalia');
    const stock=fs.readFileSync(path.join(javaRoot,'StockfishNative.java'),'utf8');
    check(/Error processing engine line \(len=" \+ \(line == null \? 0 : line\.length\(\)\) \+ "\)"/.test(stock)
      && !/Error processing engine line: " \+ line/.test(stock),
      'SEC-001 engine-line error log reports length, not the line text');
    const wvc=fs.readFileSync(path.join(javaRoot,'ChessWebViewClient.java'),'utf8');
    check(/Opened external URL via WebViewClient: " \+ scheme \+ ":\/\/" \+ parsed\.getHost\(\)/.test(wvc)
      && /Failed to open external URL: " \+ scheme \+ ":\/\/" \+ parsed\.getHost\(\)/.test(wvc)
      && /Blocked non-asset, non-http\(s\) URL scheme=" \+ Uri\.parse\(url\)\.getScheme\(\)/.test(wvc)
      && !/Opened external URL via WebViewClient: " \+ url\b/.test(wvc)
      && !/Failed to open external URL: " \+ url\b/.test(wvc)
      && !/Blocked non-asset, non-http\(s\) URL: " \+ url\b/.test(wvc),
      'SEC-003 WebView URL logs report scheme/host only, never the full URL');
    const fio=fs.readFileSync(path.join(javaRoot,'FileIoHelper.java'),'utf8');
    check(/File written \(" \+ tag \+ "\): " \+ new File\(path\)\.getName\(\)/.test(fio)
      && (fio.match(/writeTextFile " \+ tag \+ " failed: " \+ new File\(path\)\.getName\(\)/g)||[]).length===2
      && !/File written \(" \+ tag \+ "\): " \+ path\b/.test(fio)
      && !/writeTextFile " \+ tag \+ " failed: " \+ path\b/.test(fio),
      'SEC-004 file-write logs report the basename only, never the absolute path');
  }

  if(failed){console.log(`round176-fix-contract: passed=${passed} failed=${failed}`);process.exitCode=1;}
  else console.log(`round176-fix-contract: passed=${passed} total=${passed}`);
})().catch(e=>{console.error(e);process.exitCode=1;});
