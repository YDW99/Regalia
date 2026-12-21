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

/* v1.2.4 round-112 (O-07) — the crash-recovery flow must be an EXPLICIT,
 * USER-CONFIRMED restore.
 *
 * The baseline (v1.2.1 round-9) parsed the crash snapshot, deliberately did
 * NOT apply it and dropped it after 5s. O-07 turns that silent discard into
 * a bilingual confirm dialog: only an explicit confirmation applies the
 * snapshot; a refusal, a timeout, or the user taking over discards it and
 * clears the storage key.
 *
 * The load pattern follows verifier/v13/perft-test.js and the round-112
 * bundle harness: the production bundle (every chess.src module concatenated
 * in build-chess.py order) is evaluated in a vm sandbox with a DOM stub, and
 * a CONTROLLABLE clock drives every setTimeout.
 *
 * Assertions (56):
 *   no snapshot (4)          -> no dialog, nothing applied, nothing stored
 *   invalid snapshot (9)     -> corrupt / no gameState / stale are discarded
 *                               silently, never prompt, never apply
 *   valid + confirm (10)     -> the dialog offers two buttons, the snapshot is
 *                               applied, the state + move records + player
 *                               colour + AI level match the snapshot, and the
 *                               storage key (both stores) is cleared
 *   valid + confirm (3)      -> a Chess960 snapshot restores its variant flag
 *                               and its start position id
 *   corrupt board (3)        -> the restore is refused, the live state stays
 *                               untouched, the snapshot is discarded
 *   valid + refuse (6)       -> NOT applied, both stores cleared, the dialog
 *                               is closed, no recovery state is left
 *   valid + timeout (6)      -> NOT applied, both stores cleared, the dialog
 *                               is closed, no recovery state is left
 *   new game while pending(4)-> the prompt is dismissed, the snapshot is
 *                               dropped, a late confirm cannot resurrect it
 *   new game BEFORE prompt(3)-> the prompt never appears at all
 *   A/B against HEAD (8)     -> the baseline never prompts and never applies;
 *                               the new build prompts but still never applies
 *                               without a confirmation; both end without a
 *                               stale snapshot
 */
'use strict';
const fs=require('fs'),path=require('path'),vm=require('vm');
const {spawnSync}=require('child_process');
const root=path.resolve(__dirname,'../..');
const SRC=path.join(root,'src/main/assets/chess.src');
// build-chess.py module order (must match exactly).
const MODULES=['position-notation.js','evaluation-report.js','game-logic.js','chess960.js','pgn-standard.js','state-store.js',
  'ai-bridge.js','tablebase.js','eco-data.js','ui-gameflow.js','ui-interactions.js','ui.js'];

let passed=0,total=0;
function check(ok,label,extra){
  total++;
  if(ok){passed++;console.log('PASS '+label+(extra?'  '+extra:''));}
  else{console.log('FAIL '+label+(extra?'  '+extra:''));process.exitCode=1;}
  return !!ok;
}
function note(msg){console.log('NOTE '+msg);}

/* ------------------------------------------------------------------ */
/* bundle assembly                                                     */
/* ------------------------------------------------------------------ */
function stripExports(content,name){
  let c=content.replace(/^export\s*\{[^}]*\}\s*;?\s*$/gm,'').replace(/^export\s+default\s+.*$/gm,'');
  if(/^\s*export\s/m.test(c))throw new Error('residual export in '+name);
  return c;
}
/** The production bundle HTML, with ui.js optionally replaced. */
function assemble(uiSource){
  const tpl=fs.readFileSync(path.join(SRC,'index.html.tpl'),'utf8');
  const parts=[];
  for(const m of MODULES){
    const src=(m==='ui.js'&&uiSource!=null)?uiSource:fs.readFileSync(path.join(SRC,m),'utf8');
    parts.push(stripExports(src,m));
  }
  const ph='/* __MODULE_SCRIPTS__ */';
  const n=tpl.split(ph).length-1;
  if(n!==1)throw new Error('placeholder found '+n+' time(s), expected exactly 1');
  return tpl.replace(ph,()=>parts.join('\n'));
}
/** Locate the inline <script> body (template-derived anchors). */
function extractInlineScript(html){
  const tpl=fs.readFileSync(path.join(SRC,'index.html.tpl'),'utf8');
  const ph='/* __MODULE_SCRIPTS__ */';
  const phIdx=tpl.indexOf(ph);
  const head=tpl.slice(0,phIdx);
  const tail=tpl.slice(phIdx+ph.length);
  const anchor=head.slice(-96);
  const start=html.indexOf(anchor);
  if(start<0)throw new Error('the inline <script> anchor was not found');
  const bodyStart=start+anchor.length;
  const endAnchor=tail.slice(0,32);
  const bodyEnd=html.indexOf(endAnchor,bodyStart);
  if(bodyEnd<0)throw new Error('the inline </script> anchor was not found');
  return html.slice(bodyStart,bodyEnd);
}

/* ------------------------------------------------------------------ */
/* controllable clock                                                  */
/* ------------------------------------------------------------------ */
function makeClock(){
  let now=0,seq=0;
  const timers=new Map();
  return {
    now:()=>now,
    setTimeout(fn,delay){const id=++seq;timers.set(id,{fn,at:now+(Number(delay)||0),seq:id,rep:null});return id;},
    setInterval(fn,delay){const id=++seq;timers.set(id,{fn,at:now+(Number(delay)||0),seq:id,rep:Number(delay)||0});return id;},
    clearTimeout(id){timers.delete(id);},
    clearInterval(id){timers.delete(id);},
    pendingCount:()=>timers.size,
    advance(ms){
      const target=now+(Number(ms)||0);
      for(let guard=0;guard<200000;guard++){
        let next=null;
        for(const t of timers.values()){
          if(t.at>target)continue;
          if(!next||t.at<next.at||(t.at===next.at&&t.seq<next.seq))next=t;
        }
        if(!next)break;
        now=next.at;
        if(next.rep!==null)next.at=now+next.rep;else timers.delete(next.seq);
        try{next.fn();}catch(e){console.error('timer callback threw:',e&&e.message?e.message:e);}
      }
      now=target;
    }
  };
}

/* ------------------------------------------------------------------ */
/* DOM stub                                                            */
/* ------------------------------------------------------------------ */
function makeEl(tag){
  const el={
    tagName:String(tag||'div').toUpperCase(),
    style:{},className:'',id:'',attrs:{},children:[],dataset:{},
    _html:'',_btns:{},_listeners:{},parentNode:null,
    clientHeight:100,clientWidth:100,scrollTop:0,scrollHeight:0,
    disabled:false,value:'',checked:false,
    setAttribute(k,v){this.attrs[k]=String(v);},
    getAttribute(k){return Object.prototype.hasOwnProperty.call(this.attrs,k)?this.attrs[k]:null;},
    removeAttribute(k){delete this.attrs[k];},
    appendChild(c){this.children.push(c);c.parentNode=this;return c;},
    insertBefore(c){return this.appendChild(c);},
    removeChild(c){const i=this.children.indexOf(c);if(i>=0)this.children.splice(i,1);c.parentNode=null;return c;},
    remove(){if(this.parentNode)this.parentNode.removeChild(this);},
    addEventListener(t,fn){(this._listeners[t]=this._listeners[t]||[]).push(fn);},
    removeEventListener(t,fn){const a=this._listeners[t]||[];const i=a.indexOf(fn);if(i>=0)a.splice(i,1);},
    dispatch(t,ev){(this._listeners[t]||[]).slice().forEach(fn=>{try{fn(ev||{target:this,type:t});}catch(e){console.error('listener threw:',e&&e.message?e.message:e);}});},
    click(){this.dispatch('click',{target:this,type:'click'});},
    focus(){},blur(){},
    querySelector(sel){return this._query(sel);},
    querySelectorAll(){return [];},
    get innerHTML(){return this._html;},
    set innerHTML(v){this._html=String(v);this._parse();},
    get textContent(){return this._html;},
    set textContent(v){this._html=String(v);},
    getContext(){return null;},
    getBoundingClientRect(){return {top:0,left:0,width:100,height:100};}
  };
  // The shared r94 dialog builds its buttons as an innerHTML string and then
  // resolves them with querySelector('[data-r94="N"]'). The stub parses the
  // data-r94 markers out of the HTML so the buttons are really clickable.
  el._parse=function(){
    this._btns={};
    const re=/data-r94="(\d+)"/g;let m;
    while((m=re.exec(this._html))){
      const i=m[1];
      if(this._btns[i])continue;
      const b=makeEl('button');
      b.setAttribute('data-r94',i);
      this._btns[i]=b;
    }
  };
  el._query=function(sel){
    const m=/\[data-r94="(\d+)"\]/.exec(String(sel));
    if(m)return this._btns[m[1]]||null;
    return null;
  };
  return el;
}

/* ------------------------------------------------------------------ */
/* sandbox                                                             */
/* ------------------------------------------------------------------ */
function makeSandbox(opts){
  opts=opts||{};
  const clock=makeClock();
  const store=new Map();
  if(opts.snapshot!=null)store.set('Regalia_recovery',String(opts.snapshot));
  const persistent=new Map();
  if(opts.persistentSnapshot!=null)persistent.set('Regalia_recovery',String(opts.persistentSnapshot));
  const byId={};
  if(opts.boardPresent)byId['board-grid']=makeEl('div');
  const document={
    byId,
    getElementById(id){return Object.prototype.hasOwnProperty.call(this.byId,id)?this.byId[id]:null;},
    querySelector(){return null;},
    querySelectorAll(){return [];},
    createElement(tag){return makeEl(tag);},
    createTextNode(){return makeEl('#text');},
    addEventListener(){},removeEventListener(){},
    body:makeEl('body'),
    documentElement:makeEl('html'),
    head:makeEl('head'),
    hidden:false,visibilityState:'visible'
  };
  const sandbox={
    console,Date,Math,JSON,Number,String,Array,Object,Boolean,RegExp,Error,Promise,Map,Set,Symbol,
    parseInt,parseFloat,isNaN,isFinite,encodeURIComponent,decodeURIComponent,Intl,
    TextDecoder,TextEncoder,Uint8Array,Int32Array,Float64Array,
    setTimeout:clock.setTimeout,clearTimeout:clock.clearTimeout,
    setInterval:clock.setInterval,clearInterval:clock.clearInterval,
    queueMicrotask:(fn)=>{try{fn();}catch(e){console.error('microtask threw:',e&&e.message?e.message:e);}},
    performance:{now:()=>Date.now()},
    requestAnimationFrame:(fn)=>clock.setTimeout(fn,0),
    cancelAnimationFrame:(id)=>clock.clearTimeout(id),
    localStorage:{
      getItem(k){return store.has(k)?store.get(k):null;},
      setItem(k,v){store.set(k,String(v));},
      removeItem(k){store.delete(k);},
      clear(){store.clear();}
    },
    navigator:{language:'zh-CN',userAgent:'node'},
    location:{href:'file:///android_asset/chess.html',protocol:'file:'},
    document,
    AndroidBridge:{
      isEngineReady(){return !!opts.engineReady;},
      initEngine(){},
      isPondering(){return false;},stopPonder(){},engineEval(){},engineEvalDeep(){},
      engineEvalDeepBeginBatch(){},engineEvalDeepEndBatch(){},updateEngineNotification(){},
      hapticFeedback(){},isHapticEnabled(){return false;},showToast(){},
      getSetting(){return null;},setSetting(){},exitApp(){},keepScreenOn(){},logD(){},
      persistentGet(k){return persistent.has(k)?persistent.get(k):null;},
      persistentSet(k,v){persistent.set(k,String(v));},
      persistentRemove(k){persistent.delete(k);}
    },
    AudioContext:undefined,webkitAudioContext:undefined,Worker:undefined,Image:function(){return {};},
    fetch:undefined,addEventListener(){},removeEventListener(){},dispatchEvent(){return true;},
    matchMedia(){return {matches:false,addEventListener(){},removeEventListener(){}};},
    getComputedStyle(){return {getPropertyValue(){return '';}}},
    innerWidth:400,innerHeight:800,devicePixelRatio:2,
    btoa(s){return Buffer.from(s,'binary').toString('base64');},
    atob(s){return Buffer.from(s,'base64').toString('binary');}
  };
  sandbox.window=sandbox;sandbox.self=sandbox;sandbox.globalThis=sandbox;
  vm.createContext(sandbox);
  sandbox.__clock=clock;
  sandbox.__store=store;
  sandbox.__persistent=persistent;
  return sandbox;
}
function loadBundle(uiSource,opts){
  const source=extractInlineScript(assemble(uiSource));
  const sandbox=makeSandbox(opts);
  vm.runInContext(source,sandbox,{filename:'chess.bundle.js'});
  return sandbox;
}
function run(sandbox,code){
  return vm.runInContext(code,sandbox,{filename:'chess.bundle.js'});
}

/* ------------------------------------------------------------------ */
/* fixtures                                                            */
/* ------------------------------------------------------------------ */
function startBoard(){
  const back=['rook','knight','bishop','queen','king','bishop','knight','rook'];
  return [
    back.map(t=>({type:t,color:'black'})),
    Array.from({length:8},()=>({type:'pawn',color:'black'})),
    [null,null,null,null,null,null,null,null],
    [null,null,null,null,null,null,null,null],
    [null,null,null,null,null,null,null,null],
    [null,null,null,null,null,null,null,null],
    Array.from({length:8},()=>({type:'pawn',color:'white'})),
    back.map(t=>({type:t,color:'white'}))
  ];
}
function demoBoard(){
  const b=startBoard();
  b[6][4]=null;                       // e2 pawn played
  b[1][4]=null;                       // e7 pawn played
  b[5][2]={type:'knight',color:'white'};  // Nf3
  b[4][0]={type:'pawn',color:'white'};    // a4
  b[3][1]={type:'knight',color:'black'};  // Nc6
  b[2][3]={type:'pawn',color:'black'};    // d5
  return b;
}
/** A crash snapshot of a middlegame (clearly different from the start). */
function makeSnapshot(ts){
  return {
    gameState:{
      board:demoBoard(),
      currentTurn:'white',
      castlingRights:{whiteKingside:true,whiteQueenside:true,blackKingside:true,blackQueenside:true,
        whiteKingsideRookFile:7,whiteQueensideRookFile:0,blackKingsideRookFile:7,blackQueensideRookFile:0},
      enPassantTarget:null,
      halfMoveClock:4,
      fullMoveNumber:7,
      moveHistory:['e2e4','e7e5','g1f3','b8c6','d2d4'],
      posCount:{},
      wk:{row:7,col:4},
      bk:{row:0,col:4},
      hash:987654321
    },
    moveRecords:[
      {san:'e4',color:'white',from:{row:7,col:4},to:{row:4,col:4}},
      {san:'e5',color:'black',from:{row:1,col:4},to:{row:3,col:4}},
      {san:'Nf3',color:'white',from:{row:7,col:6},to:{row:5,col:2}},
      {san:'Nc6',color:'black',from:{row:0,col:1},to:{row:3,col:1}},
      {san:'d4',color:'white',from:{row:6,col:3},to:{row:4,col:3}}
    ],
    playerColor:'white',
    aiLevel:3,
    timestamp:(ts==null?Date.now():ts)
  };
}
const SNAP=makeSnapshot();
const SNAP_JSON=JSON.stringify(SNAP);

/**
 * The recovery overlay. It is identified by its aria-label (the shared r94
 * framework sets it to the resolved dialog title), NOT by its position in
 * the body: other body-appended overlays (e.g. the engine-bridge dialog)
 * may be on screen at the same time.
 */
function recoveryOverlay(sandbox){
  let title=null;
  try{title=run(sandbox,"T('recovery_prompt_title')");}catch(e){return null;}
  if(!title)return null;
  return sandbox.document.body.children.find(ov=>ov.getAttribute('aria-label')===title)||null;
}
/** The recovery dialog's buttons (index 0 = restore, 1 = discard). */
function recoveryButtons(sandbox){
  const ov=recoveryOverlay(sandbox);
  if(!ov||!ov.children[0])return null;
  return ov.children[0]._btns||null;
}
function liveGameState(sandbox){return JSON.stringify(run(sandbox,'gameState'));}
function liveMoveRecords(sandbox){return JSON.stringify(run(sandbox,'moveRecords'));}
const SNAP_RECORDS_JSON=JSON.stringify(SNAP.moveRecords);
// v1.2.4 round-124 (B7/N03): a restored state is no longer byte-identical to
//   the snapshot — the repetition counts are rebuilt by replay (or the state is
//   marked unknown) and the canonical position key is recomputed. Compare the
//   POSITION identity instead; the repetition contract is asserted explicitly
//   at the confirm site.
const SNAP_POSITION_JSON=JSON.stringify({board:SNAP.gameState.board,currentTurn:SNAP.gameState.currentTurn,
  castlingRights:SNAP.gameState.castlingRights,enPassantTarget:SNAP.gameState.enPassantTarget,
  halfMoveClock:SNAP.gameState.halfMoveClock,fullMoveNumber:SNAP.gameState.fullMoveNumber,
  moveHistory:SNAP.gameState.moveHistory,wk:SNAP.gameState.wk,bk:SNAP.gameState.bk});
function livePosition(sandbox){
  return JSON.stringify(run(sandbox,"(function(){const s=gameState;return {board:s.board,currentTurn:s.currentTurn,castlingRights:s.castlingRights,enPassantTarget:s.enPassantTarget,halfMoveClock:s.halfMoveClock,fullMoveNumber:s.fullMoveNumber,moveHistory:s.moveHistory,wk:s.wk,bk:s.bk};})()"));
}
function isApplied(sandbox){return livePosition(sandbox)===SNAP_POSITION_JSON;}

/* ================================================================== */
/* 1. no snapshot                                                     */
/* ================================================================== */
{
  const sb=loadBundle(null,{snapshot:null});
  sb.__clock.advance(1);
  check(recoveryOverlay(sb)===null,'no snapshot: no recovery dialog is shown');
  check(sb.localStorage.getItem('Regalia_recovery')===null,'no snapshot: no recovery key exists');
  check(run(sb,'gameState.moveHistory.length')===0,'no snapshot: the live game state is untouched');
  check(run(sb,'window._recovery.active')===false,'no snapshot: the recovery flow stays inactive');
}

/* ================================================================== */
/* 2-4. invalid / corrupt / stale snapshots are discarded silently    */
/* ================================================================== */
{
  const variants=[
    ['corrupt JSON','{not json'],
    ['no gameState',JSON.stringify({foo:1,timestamp:Date.now()})],
    ['stale (> 1h)',JSON.stringify({gameState:SNAP.gameState,timestamp:Date.now()-7200000})]
  ];
  for(const [label,payload] of variants){
    const sb=loadBundle(null,{snapshot:payload,boardPresent:true});
    sb.__clock.advance(1);
    check(recoveryOverlay(sb)===null,'invalid snapshot ('+label+'): no recovery dialog is shown');
    check(!isApplied(sb),'invalid snapshot ('+label+'): nothing is applied');
    sb.__clock.advance(5001);
    check(sb.localStorage.getItem('Regalia_recovery')===null,
      'invalid snapshot ('+label+'): the stale key is cleared after 5s');
  }
}

/* ================================================================== */
/* 5-6. valid snapshot + explicit confirmation                         */
/* ================================================================== */
{
  const sb=loadBundle(null,{snapshot:SNAP_JSON});
  sb.__clock.advance(1);
  const btns=recoveryButtons(sb);
  check(!!btns&&!!btns['0']&&!!btns['1'],'valid snapshot: the recovery dialog offers a restore and a discard button');
  check(sb.localStorage.getItem('Regalia_recovery')!==null,'valid snapshot: the snapshot is still stored while the prompt is open');
  if(btns&&btns['0'])btns['0'].click();   // the user CONFIRMS
  check(isApplied(sb),'confirm: the crash snapshot is applied');
  check(run(sb,'gameState.repetitionUnknown===true&&gameState.posCount instanceof Map&&gameState.posCount.size===0&&typeof gameState.posKey==="string"&&gameState.posKey===_positionKey(gameState)'),'confirm: B7 an unreplayable crash snapshot is marked and its repetition counts are rebuilt, never copied');
  check(liveMoveRecords(sb)===SNAP_RECORDS_JSON,'confirm: the restored move records match the snapshot');
  check(run(sb,'playerColor')===SNAP.playerColor,'confirm: the restored player colour matches the snapshot');
  check(run(sb,'aiLevel')===SNAP.aiLevel,'confirm: the restored AI level matches the snapshot');
  check(sb.localStorage.getItem('Regalia_recovery')===null,'confirm: the recovery key is cleared after the restore');
  check(sb.__persistent.has('Regalia_recovery')===false,'confirm: the Java persistent snapshot is cleared after the restore');
  check(run(sb,'window._recovery.active')===false&&run(sb,'window._recovery.snapshot')===null,
    'confirm: no recovery state is left behind');
}

/* ================================================================== */
/* 5b. a Chess960 crash snapshot restores its variant flag             */
/* ================================================================== */
{
  const c96=makeSnapshot();
  c96.gameState.chess960=true;
  c96.gameState.spid=518;
  const sb=loadBundle(null,{snapshot:JSON.stringify(c96)});
  sb.__clock.advance(1);
  const btns=recoveryButtons(sb);
  if(btns&&btns['0'])btns['0'].click();
  check(run(sb,'gameState.chess960')===true,'confirm (Chess960): the restored state keeps its chess960 flag');
  check(run(sb,'gameVariant')==='chess960','confirm (Chess960): the game variant flag is restored');
  check(run(sb,'gameSPID')===518,'confirm (Chess960): the start position id is restored');
}

/* ================================================================== */
/* 6b. a snapshot whose board is corrupt is refused at APPLY time      */
/* ================================================================== */
{
  const bad=makeSnapshot();
  bad.gameState.board=bad.gameState.board.slice(0,4);   // a truncated board
  const sb=loadBundle(null,{snapshot:JSON.stringify(bad)});
  sb.__clock.advance(1);
  const btns=recoveryButtons(sb);
  check(!!btns,'corrupt board: the prompt is still offered (the load-time validation is unchanged)');
  const before=liveGameState(sb);
  if(btns&&btns['0'])btns['0'].click();
  check(liveGameState(sb)===before,'corrupt board: the restore is refused, the live game state stays untouched');
  check(sb.localStorage.getItem('Regalia_recovery')===null,'corrupt board: the snapshot is discarded');
}

/* ================================================================== */
/* 7. valid snapshot + refusal                                        */
/* ================================================================== */
{
  const sb=loadBundle(null,{snapshot:SNAP_JSON});
  sb.__clock.advance(1);
  const btns=recoveryButtons(sb);
  check(!!btns,'valid snapshot: the recovery dialog is shown');
  if(btns&&btns['1'])btns['1'].click();   // the user REFUSES
  check(!isApplied(sb),'refuse: the crash snapshot is NOT applied');
  check(sb.localStorage.getItem('Regalia_recovery')===null,'refuse: the recovery key is cleared');
  check(sb.__persistent.has('Regalia_recovery')===false,'refuse: the Java persistent snapshot is cleared');
  check(recoveryOverlay(sb)===null,'refuse: the recovery dialog is closed');
  check(run(sb,'window._recovery.active')===false,'refuse: the recovery flow is reset');
}

/* ================================================================== */
/* 8-9. valid snapshot + timeout                                      */
/* ================================================================== */
{
  const sb=loadBundle(null,{snapshot:SNAP_JSON});
  sb.__clock.advance(1);
  check(!!recoveryButtons(sb),'valid snapshot: the recovery dialog is shown (timeout case)');
  sb.__clock.advance(30001);               // the user does not answer
  check(!isApplied(sb),'timeout: the crash snapshot is NOT applied');
  check(sb.localStorage.getItem('Regalia_recovery')===null,'timeout: the recovery key is cleared');
  check(sb.__persistent.has('Regalia_recovery')===false,'timeout: the Java persistent snapshot is cleared');
  check(recoveryOverlay(sb)===null,'timeout: the recovery dialog is closed');
  check(run(sb,'window._recovery.active')===false&&run(sb,'window._recovery.snapshot')===null,
    'timeout: no recovery state is left behind');
}

/* ================================================================== */
/* 10-12. the user takes over (new game / PGN import)                 */
/* ================================================================== */
{
  const sb=loadBundle(null,{snapshot:SNAP_JSON});
  sb.__clock.advance(1);
  const btns=recoveryButtons(sb);
  check(!!btns,'valid snapshot: the recovery dialog is shown (takeover case)');
  // _resetGameUIState() is the funnel of EVERY game-start entry point
  // (_startGameImpl / quickFreeOpening / _exitSetupImpl / _applyImportedFEN /
  // importPGN) — the documented "the user took over" hook.
  run(sb,'_resetGameUIState()');
  check(recoveryOverlay(sb)===null,'takeover: the pending recovery prompt is dismissed');
  check(sb.localStorage.getItem('Regalia_recovery')===null,'takeover: the crash snapshot is discarded');
  if(btns&&btns['0'])btns['0'].click();   // a late click on the detached button
  check(!isApplied(sb),'takeover: a late confirm cannot resurrect the snapshot');
}
{
  const sb=loadBundle(null,{snapshot:SNAP_JSON});
  run(sb,'_resetGameUIState()');          // BEFORE the prompt is created
  sb.__clock.advance(1);
  check(recoveryOverlay(sb)===null,'takeover before the prompt: the recovery prompt never appears');
  check(sb.localStorage.getItem('Regalia_recovery')===null,'takeover before the prompt: the crash snapshot is discarded');
  check(!isApplied(sb),'takeover before the prompt: nothing is applied');
}

/* ================================================================== */
/* 13-19. A/B against the HEAD baseline                               */
/* ================================================================== */
{
  const baselineRef=process.env.REGALIA_R112_BASELINE||'5d2fdce4a12449397c58654e26110840ce1df01f';
  const baseRes=spawnSync('git',['show',baselineRef+':src/main/assets/chess.src/ui.js'],{cwd:root,encoding:'utf8'});
  if(baseRes.status!==0||!baseRes.stdout){
    console.log('SKIPPED: fixed pre-round-112 recovery baseline '+baselineRef+' is unavailable; the required A/B gate cannot run.');
    process.exit(process.exitCode || 78);
  }else{
    const baseSrc=baseRes.stdout;
    const sbB=loadBundle(baseSrc,{snapshot:SNAP_JSON,boardPresent:true});
    sbB.__clock.advance(1);
    check(recoveryOverlay(sbB)===null,'A/B baseline: the baseline never shows a recovery dialog');
    check(!isApplied(sbB),'A/B baseline: the baseline never applies the snapshot');
    sbB.__clock.advance(5001);
    check(sbB.localStorage.getItem('Regalia_recovery')===null,'A/B baseline: the baseline clears the snapshot after 5s');

    const sbN=loadBundle(null,{snapshot:SNAP_JSON,boardPresent:true});
    sbN.__clock.advance(1);
    check(recoveryOverlay(sbN)!==null,'A/B new: the recovery prompt is shown (the intended difference)');
    check(!isApplied(sbN),'A/B new: without a confirmation nothing is applied (baseline-equivalent)');
    sbN.__clock.advance(30001);
    check(sbN.localStorage.getItem('Regalia_recovery')===null,'A/B new: the prompt timeout clears the snapshot');

    // The equivalence that matters: the DEFAULT path (no user confirmation)
    // leaves the live game exactly as the baseline left it.
    check(!isApplied(sbB)&&!isApplied(sbN),'A/B equivalence: neither version applies the snapshot without a confirmation');
    check(sbB.localStorage.getItem('Regalia_recovery')===null&&sbN.localStorage.getItem('Regalia_recovery')===null,
      'A/B equivalence: both versions end with no stale recovery snapshot');
  }
}

console.log('o07-recovery-prompt-test passed='+passed+' total='+total);
