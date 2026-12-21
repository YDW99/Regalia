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

/* v1.2.4 round-112 (O-04) — the PGN parse really runs in a Web Worker.
 *
 * Before O-04, importPGNAsync() was a setTimeout() plus a SYNCHRONOUS parse:
 * the old worker round-trip (worker-pool.js) had its result discarded in BOTH
 * branches, so the UI thread blocked on the parse of a large PGN.
 *
 * O-04 splits the parse into a pure TEXT stage (_parsePGNText) and a REPLAY
 * stage (_replayPGNText). The text stage runs in a Web Worker; the replay
 * stays on the main thread because it produces the live post-move states.
 *
 * This verifier proves, against the PRODUCTION bundle:
 *   1. the worker source is SELF-CONTAINED (it runs in a context with no DOM,
 *      no showToast and no T) — the worker is the real thing, not a stub;
 *   2. the worker path and the synchronous path produce FIELD-BY-FIELD
 *      EQUAL parse results for every fixture;
 *   3. the synchronous path is BYTE-IDENTICAL to the pre-O-04 baseline
 *      (git show HEAD:src/main/assets/chess.src/tablebase.js) — the A/B check;
 *   4. a failed import still rolls the game back COMPLETELY — through the
 *      synchronous path AND through the worker path;
 *   5. a superseded (stale-generation) import is DISCARDED, and a cancelled
 *      import never reaches the game;
 *   6. when the worker is unavailable or fails, the import still succeeds
 *      through the synchronous fallback.
 *
 * The worker is simulated the way a browser really runs it: the production
 * code mints a Blob URL and hands it to `new Worker(url)`; the fake Worker
 * below fetches the Blob's source back and evaluates it in a SEPARATE vm
 * context that has no DOM at all. The code under test is therefore the
 * production code path, byte for byte.
 */
'use strict';
const fs=require('fs'),path=require('path'),vm=require('vm');
const {spawnSync}=require('child_process');
const H=require('./bundle-harness.js');

const SRC=H.SRC;

// ---------------------------------------------------------------------------
// A fake Blob + Worker environment.
//
// The production code does:
//     const blob = new Blob([src], {type:'application/javascript'});
//     const url  = URL.createObjectURL(blob);
//     const w    = new Worker(url);
// The fake Blob keeps the source text, createObjectURL() hands out a handle
// and the fake Worker evaluates that source in its own vm context — a context
// with NO document, NO showToast and NO T, exactly like a real worker.
// ---------------------------------------------------------------------------
const _blobRegistry=new Map();
let _blobSeq=0;

class FakeBlob{
  constructor(parts,opts){
    this.parts=parts;
    this.type=(opts&&opts.type)||'';
    this._text=parts.map(p=>String(p)).join('');
  }
  text(){return Promise.resolve(this._text);}
}

const NodeURL=require('url').URL;
class SandboxURL extends NodeURL{}
SandboxURL.createObjectURL=function(blob){
  const id='blob:regalia-fake/'+(++_blobSeq);
  _blobRegistry.set(id,blob&&typeof blob._text==='string'?blob._text:'');
  return id;
};
SandboxURL.revokeObjectURL=function(id){_blobRegistry.delete(id);};

// The worker context deliberately gets NO DOM and NO app globals.
const WORKER_GLOBALS={console,setTimeout,clearTimeout,queueMicrotask,Date,Math,JSON,
  Number,String,Array,Object,Map,Set,Promise,RegExp,Error,Symbol,Boolean,
  parseInt,parseFloat,isNaN,isFinite,encodeURIComponent,decodeURIComponent,Intl};

class FakeWorker{
  constructor(url){
    const src=_blobRegistry.get(url);
    if(src===undefined)throw new Error('FakeWorker: unknown blob URL '+url);
    this._messageListeners=[];
    this._errorListeners=[];
    this._terminated=false;
    this.url=url;
    this.posted=[];
    FakeWorker.instances.push(this);
    const self={};
    const ctx=Object.assign({},WORKER_GLOBALS);
    ctx.self=self;
    ctx.globalThis=ctx;
    self.postMessage=(msg)=>{
      if(this._terminated)return;
      let cloned;
      try{cloned=structuredClone(msg);}catch(e){cloned=msg;}
      setTimeout(()=>{
        if(this._terminated)return;
        this._emit('message',{data:cloned});
      },0);
    };
    vm.createContext(ctx);
    vm.runInContext(src,ctx,{filename:'pgn-worker.js'});
    this._ctx=ctx;
    FakeWorker.lastContext=ctx;
  }
  addEventListener(type,fn){
    if(type==='message')this._messageListeners.push(fn);
    else if(type==='error')this._errorListeners.push(fn);
  }
  removeEventListener(type,fn){
    const list=type==='message'?this._messageListeners:this._errorListeners;
    const i=list.indexOf(fn);
    if(i>=0)list.splice(i,1);
  }
  postMessage(msg){
    if(this._terminated)return;
    if(HARNESS.workerPostError)throw new Error(HARNESS.workerPostError);
    let cloned;
    try{cloned=structuredClone(msg);}catch(e){cloned=msg;}
    this.posted.push(cloned);
    if(HARNESS.workerManual)return;
    setTimeout(()=>{
      if(this._terminated)return;
      const handler=this._ctx.self&&this._ctx.self.onmessage;
      if(typeof handler==='function')handler({data:cloned});
      else this._emit('error',{message:'the worker has no onmessage handler'});
    },0);
  }
  deliverPosted(){
    const cloned=this.posted[this.posted.length-1];
    const handler=this._ctx.self&&this._ctx.self.onmessage;
    if(typeof handler==='function')handler({data:cloned});
    else this._emit('error',{message:'the worker has no onmessage handler'});
  }
  terminate(){this._terminated=true;}
  _emit(type,ev){
    const list=(type==='message'?this._messageListeners:this._errorListeners).slice();
    for(const fn of list){try{fn(ev);}catch(e){/* a listener must not break the worker */}}
  }
}
// HARNESS lets a test make the worker fail on demand, or hold its reply while
// cancellation, timeout and resource ownership are exercised deterministically.
const HARNESS={workerPostError:null,workerManual:false};
FakeWorker.instances=[];
FakeWorker.lastContext=null;

// ---------------------------------------------------------------------------
// Bundle loading (same algorithm as build-chess.py — see bundle-harness.js).
// ---------------------------------------------------------------------------
function assembleWith(overrides){
  const tpl=fs.readFileSync(path.join(SRC,'index.html.tpl'),'utf8');
  const parts=[];
  for(const m of H.MODULES){
    const raw=overrides&&Object.prototype.hasOwnProperty.call(overrides,m)
      ?overrides[m]
      :fs.readFileSync(path.join(SRC,m),'utf8');
    parts.push(H.stripExports(raw,m));
  }
  const ph='/* __MODULE_SCRIPTS__ */';
  if(tpl.split(ph).length-1!==1)throw new Error('the template placeholder is missing');
  // A function replacer is mandatory: String.replace() would interpret
  // "$&"/"$`"/"$'" inside the module sources.
  return tpl.replace(ph,()=>parts.join('\n'));
}

/**
 * Load the bundle into a fresh sandbox.
 * @param {object|null} overrides  module name -> source (used for the baseline)
 * @param {boolean} withWorker     install the fake Blob/Worker environment
 */
function loadBundle(overrides,withWorker){
  const sandbox=H.makeSandbox();
  if(withWorker){
    sandbox.Blob=FakeBlob;
    sandbox.URL=SandboxURL;
    sandbox.Worker=FakeWorker;
  }
  const html=assembleWith(overrides);
  const source=H.extractInlineScript(html);
  vm.runInContext(source,sandbox,{filename:'chess.bundle.js'});
  return sandbox;
}

/** Replace the DOM-bound helpers with recorders, so the import can run headless. */
function stubUi(sandbox){
  const toasts=[];
  sandbox.showToast=function(msg){toasts.push(msg);};
  sandbox.render=function(){};
  sandbox.doAIMove=function(){};
  sandbox.openStatsPage=function(){};
  sandbox._toasts=toasts;
  return toasts;
}

/** A stable, order-sensitive rendering of any value (Map/Set/Array/Object).
 *  v1.2.4 round-124 (B7/N03): the optional `skip` set omits object keys that
 *  carry the repetition identity (posKey / posCount) so an A/B comparison
 *  against the frozen pre-round-112 baseline can stay byte-exact everywhere
 *  else. */
function canon(v,skip){
  const seen=new Set();
  const walk=(x)=>{
    if(x===null)return 'null';
    const t=typeof x;
    if(t==='undefined')return 'undefined';
    if(t==='number')return Number.isNaN(x)?'NaN':(Object.is(x,-0)?'-0':String(x));
    if(t==='string')return JSON.stringify(x);
    if(t==='boolean')return x?'true':'false';
    if(t==='function')return '[fn '+(x.name||'')+']';
    if(t==='symbol')return x.toString();
    if(t!=='object')return String(x);
    if(seen.has(x))return '[cycle]';
    seen.add(x);
    const tag=Object.prototype.toString.call(x);
    let out;
    if(Array.isArray(x)){out='['+x.map(walk).join(',')+']';}
    else if(tag==='[object Map]'){
      out='{Map:['+Array.from(x.entries()).map(([k,val])=>walk(k)+'=>'+walk(val)).join(',')+']}';
    }else if(tag==='[object Set]'){
      out='{Set:['+Array.from(x.values()).map(walk).join(',')+']}';
    }else{
      const keys=Object.keys(x).sort().filter(function(k){return !(skip&&skip.has(k));});
      out='{'+keys.map(k=>JSON.stringify(k)+':'+walk(x[k])).join(',')+'}';
    }
    seen.delete(x);
    return out;
  };
  return walk(v);
}

// ---------------------------------------------------------------------------
// The fixtures. 12 of them — one per behaviour the parser must keep.
// ---------------------------------------------------------------------------
const FEN_960='bqnb1rkr/pp3ppp/3ppn2/2p5/5P2/P2P4/NPP1P1PP/BQ1BNRKR w HFhf - 2 9';

const FIXTURES=[
  {name:'single game',pgn:
'[Event "Solo"]\n[Site "Local"]\n[Date "2026.01.01"]\n[White "Alice"]\n[Black "Bob"]\n[Result "1-0"]\n\n'+
'1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 1-0\n'},

  {name:'two games',pgn:
'[Event "First"]\n[Result "1-0"]\n\n1. e4 e5 2. Nf3 Nc6 1-0\n\n'+
'[Event "Second"]\n[Result "0-1"]\n\n1. d4 d5 2. c4 e6 0-1\n'},

  {name:'FEN header',pgn:
'[Event "FEN"]\n[SetUp "1"]\n[FEN "r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3"]\n\n'+
'3. Bc4 Nf6 4. d3 Be7 *\n'},

  {name:'Chess960 variant',pgn:
'[Event "960"]\n[Variant "Chess960"]\n[SetUp "1"]\n[FEN "'+FEN_960+'"]\n\n'+
'1. f5 Nh5 2. e3 Nc6 3. d4 *\n'},

  {name:'%eval tags',pgn:
'[Event "Eval"]\n\n1. e4 {[%eval 0.35]} e5 {[%eval -0.12]} 2. Nf3 {[%eval #5]} 3. Bb5 {[%eval -M3]} *\n'},

  {name:'%clk tag',pgn:
'[Event "Clk"]\n\n1. e4 {[%clk 0:05:00]} e5 {[%clk 0:04:59]} 2. Nf3 {[%clk 0:04:57]} *\n'},

  {name:'escape line in the tag block',pgn:
'%an escape line\n[Event "Esc"]\n%another escape line\n[Site "X"]\n\n1. e4 e5 2. Nf3 *\n'},

  {name:'escape line followed by a blank line in the tag block',pgn:
'%an escape line\n[Event "Esc2"]\n%another escape line\n\n[Site "X"]\n\n1. e4 e5 2. Nf3 *\n'},

  {name:'blank line inside the tag block',pgn:
'[Event "Blank"]\n\n[Site "X"]\n[White "W"]\n\n1. e4 e5 2. Nf3 *\n'},

  {name:'variations',pgn:
'[Event "Rav"]\n\n1. e4 e5 (1... c5 2. Nf3 (2. c3 d5)) 2. Nf3 3. Bb5 *\n'},

  {name:'csl/cal annotations',pgn:
'[Event "Anno"]\n\n1. e4 {[%cal Ge2e4][%csl Ge4]} e5 {[%csl Re7]} *\n'},

  {name:'unclosed comment',pgn:
'[Event "Broken"]\n\n1. e4 e5 {this comment never closes 2. Nf3\n'},

  {name:'single line',pgn:
'[Event "OneLine"] [Site "X"] [White "W"] [Black "B"] 1. e4 e5 2. Nf3 Nc6 *\n'},
];

// A PGN big enough to take the worker path (> 64 KiB).
const BIG_PGN=(function(){
  const parts=[];
  for(let i=0;i<800;i++){
    parts.push('[Event "Big '+i+'"]\n[White "W'+i+'"]\n[Black "B'+i+'"]\n[Result "*"]\n\n'+
      '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6 8. c3 O-O *\n');
  }
  return parts.join('\n');
})();
FIXTURES.push({name:'huge multi-game PGN',pgn:BIG_PGN});

// ---------------------------------------------------------------------------
// Load the production bundle (with the worker environment) and the pre-O-04
// baseline bundle (git show HEAD:.../tablebase.js).
// ---------------------------------------------------------------------------
const sandbox=loadBundle(null,true);
stubUi(sandbox);
// v1.2.4 round-124 (B7-07): the A/B comparison below SKIPS posKey/posCount, so
//   the new identity contract needs its own fixture — an empty Map, or a Map
//   still keyed by numeric hashes, would pass the field-type check, and the sync
//   and worker paths share the replay logic, so their agreement cannot catch it.
//   Placed BEFORE the baseline probe so it also runs without the fixed baseline.
{
  // round-167 (K80): _replayPGNText() hands back the SAME mutated state object for every
  //   move, so sampling repMoves[].state proved nothing about the individual steps. The
  //   review path in importPGN() pushes an independent cloneS() snapshot per move —
  //   sample those: initial position, the position after 1. Nf3, and the final return.
  sandbox.importPGN('1. Nf3 Nf6 2. Ng1 Ng8 3. Nf3 Nf6 4. Ng1 Ng8 *');
  const review=vm.runInContext(`(function(){
    const hist=stateHistory.map(function(h){return h&&h.state;});
    return {keys:hist.map(function(s){return s?s.posKey:null;}),
      distinct:new Set(hist).size,
      finalKey:gameState.posKey,
      finalCount:gameState.posCount.get(gameState.posKey)};
  })()`,sandbox);
  const repKeys=review.keys||[];
  const keysOk=repKeys.length===8&&review.distinct===8&&
    repKeys.every(function(k){return typeof k==='string'&&k.length>0;});
  console.log('B7-07 review keys: distinct='+review.distinct+' finalCount='+review.finalCount);
  H.check(keysOk&&repKeys[0]===review.finalKey&&repKeys[1]!==repKeys[0]&&review.finalCount===3,
    'B7-07 the initial, post-Nf3 and final positions carry distinct canonical keys and the repeat is counted once per occurrence');
}
const baselineRef=process.env.REGALIA_R112_BASELINE||'5d2fdce4a12449397c58654e26110840ce1df01f';
const baselineSource=spawnSync('git',['show',baselineRef+':src/main/assets/chess.src/tablebase.js'],
  {cwd:H.root,encoding:'utf8'});
const HAVE_BASELINE=baselineSource.status===0&&baselineSource.stdout.length>0;
if(!HAVE_BASELINE){
  console.log('SKIPPED: fixed pre-round-112 tablebase baseline '+baselineRef+' is unavailable; the required A/B gate cannot run.');
  process.exit(78);
}
const baselineSandbox=loadBundle({'tablebase.js':baselineSource.stdout},false);

const S=sandbox;
const B=baselineSandbox;

console.log('== O-04 PGN worker verification ==');
console.log('NOTE the bundle under test is the freshly assembled production build of the current sources');


// ---------------------------------------------------------------------------
// 1. The worker source is self-contained.
// ---------------------------------------------------------------------------
{
  const src=S._pgnWorkerSource();
  H.check(typeof src==='string'&&src.length>1000,'the worker source is a non-trivial string ('+String(src).length+' bytes)');
  H.check(src.indexOf('function _parsePGNText')>=0,'the worker source carries the LIVE _parsePGNText source text');
  H.check(src.indexOf('function _pgnFirstGameSplit')>=0,'the worker source carries the LIVE _pgnFirstGameSplit source text');
  H.check(src.indexOf('showToast(')===-1,'the worker source never CALLS showToast (it cannot run in a worker)');
  H.check(src.indexOf('document.')===-1,'the worker source does not touch the DOM');
  // The source really is the same code the main thread runs.
  H.check(src.indexOf(S._parsePGNText.toString())>=0,'the worker source embeds the main-thread _parsePGNText verbatim');
  H.check(src.indexOf(S._pgnFirstGameSplit.toString())>=0,'the worker source embeds the main-thread _pgnFirstGameSplit verbatim');
}

// ---------------------------------------------------------------------------
// 2. + 3.  Worker path vs synchronous path, and A/B vs the pre-O-04 baseline.
// ---------------------------------------------------------------------------
function compareTextStage(syncText,workerText,label){
  if(!syncText||!workerText){
    H.check(syncText===workerText,label+': both paths agree on "no parse result"');
    return;
  }
  H.check(syncText.startFEN===workerText.startFEN,label+': startFEN');
  H.check(syncText.variant===workerText.variant,label+': variant');
  H.check(canon(syncText.mainTokens)===canon(workerText.mainTokens),label+': mainTokens');
  H.check(canon(syncText.variations)===canon(workerText.variations),label+': variations');
  H.check(canon(syncText.extractedEvals)===canon(workerText.extractedEvals),label+': extractedEvals');
  H.check(canon(syncText.extractedAnnotations)===canon(workerText.extractedAnnotations),label+': extractedAnnotations');
  H.check(canon(syncText.extractedComments)===canon(workerText.extractedComments),label+': extractedComments');
  H.check(syncText.multiGame===workerText.multiGame,label+': multiGame flag');
  H.check(canon(syncText.warnings)===canon(workerText.warnings),label+': warnings');
}

(async function main(){
  for(const fx of FIXTURES){
    const label=fx.name;
    const syncText=S._parsePGNText(fx.pgn);
    // --- the worker path -------------------------------------------------
    const workerReply=await S._pgnParseInWorker(fx.pgn);
    H.check(!!workerReply&&workerReply.ok===true,label+': the worker returned a parse result');
    if(workerReply&&workerReply.ok){
      compareTextStage(syncText,workerReply.result,label+' [worker vs sync]');
      H.check(workerReply.len===fx.pgn.length,label+': the worker echoes the text length');
      H.check(workerReply.head===fx.pgn.slice(0,256),label+': the worker echoes the text head');
      // The full parse must be identical too: the worker result is fed
      // through the same replay stage the synchronous path uses.
      const syncFull=S._parsePGN(fx.pgn);
      const workerFull=S._importPGNParse(fx.pgn,workerReply);
      H.check(canon(syncFull)===canon(workerFull),label+' [worker vs sync]: the full parse result is identical');
    }
    // --- the A/B check against the pre-O-04 baseline ----------------------
    if(HAVE_BASELINE){
      const baseFull=B._parsePGN(fx.pgn);
      const curFull=S._parsePGN(fx.pgn);
      // v1.2.4 round-124 (B7/N03): the parse result now carries the canonical
      //   position key and keys posCount by it, so it is no longer byte-identical
      //   to the baseline. Compare every other field byte-exactly and assert the
      //   new identity separately.
      const REPETITION_IDENTITY=new Set(['posKey','posCount']);
      H.check(canon(baseFull,REPETITION_IDENTITY)===canon(curFull,REPETITION_IDENTITY),label+' [A/B vs fixed pre-round-112 object]: the parse result is byte-identical to the baseline outside the repetition identity');
      const _st=curFull&&curFull.moves&&curFull.moves.length?curFull.moves[0].state:null;
      H.check(!!_st&&typeof _st.posKey==='string'&&_st.posKey.length>0&&_st.posCount instanceof Map,'B7 the current parse carries the canonical position key and a key-keyed repetition map');
    }
  }


  // The worker really runs WITHOUT the DOM: its context has no document, no
  // showToast and no T — the two globals the old parser used to touch.
  {
    const wc=FakeWorker.lastContext;
    H.check(!!wc,'a worker context was created');
    if(wc){
      H.check(vm.runInContext('typeof document',wc)==='undefined','the worker context has no document');
      H.check(vm.runInContext('typeof showToast',wc)==='undefined','the worker context has no showToast');
      H.check(vm.runInContext('typeof T',wc)==='undefined','the worker context has no T (i18n)');
      H.check(vm.runInContext('typeof _parsePGNText',wc)==='function','the worker context carries the parser');
      H.check(vm.runInContext('typeof _pgnFirstGameSplit',wc)==='function','the worker context carries the game splitter');
    }
  }

  // -------------------------------------------------------------------------
  // 4. A failed import still rolls the game back COMPLETELY.
  // -------------------------------------------------------------------------
  const SNAPSHOT_EXPR='(()=>{'+
    'const g=(n)=>(typeof n===\'undefined\'?null:n);'+
    'return {'+
    'moveRecords:moveRecords.map(r=>r?{notation:r.notation||null,from:r.from||null,to:r.to||null,piece:r.piece||null}:null),'+
    'fen:generateFEN(gameState),'+
    'gameOver:g(gameOver),setupMode:g(setupMode),reviewMode:g(reviewMode),'+
    'stateHistoryLen:stateHistory.length,lastMove:g(lastMove),hintText:g(hintText),'+
    'gameVariant:g(gameVariant),gameSPID:g(gameSPID),aiBar:g(_aiBarInfo),'+
    'selectedSquare:g(selectedSquare),legalMvsLen:(legalMvs&&legalMvs.length)||0,'+
    'cachedOriginalPGN:g(_cachedOriginalPGN),isAIThinking:g(isAIThinking)'+
    '};})()';

  function snapshot(){return vm.runInContext(SNAPSHOT_EXPR,S);}

  for(const mode of ['sync','worker']){
    // A good import first, so there is a game worth protecting.
    S.importPGN(FIXTURES[0].pgn);
    const before=snapshot();
    const beforeLen=before.moveRecords.length;
    H.check(beforeLen>0,'['+mode+'] the fixture game was imported ('+beforeLen+' moves)');
    // Inject a failure AFTER the destructive state swap: _resetGameUIState()
    // runs immediately after gameState=startState.
    const origReset=S._resetGameUIState;
    let armed=true;
    S._resetGameUIState=function(){
      if(armed){armed=false;throw new Error('injected import failure');}
      return origReset.apply(this,arguments);
    };
    let threw=false;
    try{
      if(mode==='sync')S.importPGN(FIXTURES[2].pgn);
      else{
        const reply=await S._pgnParseInWorker(FIXTURES[2].pgn);
        S.importPGN(FIXTURES[2].pgn,reply);
      }
    }catch(e){threw=true;}
    S._resetGameUIState=origReset;
    H.check(!threw,'['+mode+'] the injected failure was caught by importPGN (not thrown out)');
    const after=snapshot();
    H.check(canon(before)===canon(after),'['+mode+'] the failed import rolled the game back completely');
    H.check(after.moveRecords.length===beforeLen,'['+mode+'] the move list was restored ('+after.moveRecords.length+' moves)');
    const restoredText=vm.runInContext("T('pgn_import_failed_restored')",S);
    H.check(S._toasts.indexOf(restoredText)>=0,
      '['+mode+'] the user was told the game was restored (toasts: '+JSON.stringify(S._toasts.slice(-3))+')');
  }

  // -------------------------------------------------------------------------
  // 5. A superseded import is DISCARDED (the generation guard).
  // -------------------------------------------------------------------------
  {
    S.importPGN(FIXTURES[0].pgn);
    // Start two large imports back to back: the first one becomes stale.
    const p1=S.importPGNAsync(BIG_PGN);
    const p2=S.importPGNAsync(FIXTURES[3].pgn);
    const r1=await p1;
    const r2=await p2;
    H.check(r1===false,'a superseded import resolves false');
    H.check(r2===true,'the newest import resolves true');
    const moved=vm.runInContext('moveRecords.length',S);
    H.check(moved>0&&moved<400,'the stale import was NOT applied (move list has '+moved+' moves, not 400)');
  }

  // -------------------------------------------------------------------------
  // 6. Cancelling an in-flight import keeps the game untouched.
  // -------------------------------------------------------------------------
  {
    S.importPGN(FIXTURES[0].pgn);
    const before=snapshot();
    const p=S.importPGNAsync(BIG_PGN);
    S.cancelPGNImport();
    const r=await p;
    H.check(r===false,'a cancelled import resolves false');
    const after=snapshot();
    H.check(canon(before)===canon(after),'a cancelled import left the game exactly as it was');
  }

  // -------------------------------------------------------------------------
  // 6b. The pre-existing user cancel (the "save PGN?" prompt) still works.
  // -------------------------------------------------------------------------
  {
    S.importPGN(FIXTURES[0].pgn);
    let ran=false;
    S._withPGNSaveCheck(function(){ran=true;});
    H.check(vm.runInContext('showSavePGNPrompt',S)===true,'the save prompt was raised for a game with moves');
    S._savePGNCancel();
    H.check(ran===false,'the save prompt CANCEL discards the pending import');
    H.check(vm.runInContext('showSavePGNPrompt',S)===false,'the save prompt was dismissed');
  }

  // -------------------------------------------------------------------------
  // 6c. The FEN rejection path still works (importPGN's first-line heuristic
  //      was rewritten in O-04: indexOf/slice instead of split('\n')[0]).
  // -------------------------------------------------------------------------
  {
    S.importPGN(FIXTURES[0].pgn);
    const before=snapshot();
    S._toasts.length=0;
    const fenText='8/8/8/8/8/8/8/8 w - - 0 1';
    const r=S.importPGN(fenText);
    H.check(r!==true,'a FEN-only input is rejected');
    H.check(S._toasts.indexOf(vm.runInContext("T('pgn_fen_rejected')",S))>=0,
      'the user is told the input is a FEN (toasts: '+JSON.stringify(S._toasts)+')');
    const after=snapshot();
    H.check(canon(before)===canon(after),'the rejected FEN left the game untouched');
    // A PGN whose first line merely CONTAINS a slash is NOT a FEN.
    S._toasts.length=0;
    const ok=S.importPGN('[Event "a/b"]\n\n1. e4 e5 *\n');
    H.check(ok===true,'a PGN whose first line contains a slash still imports');
    H.check(S._toasts.indexOf(vm.runInContext("T('pgn_fen_rejected')",S))===-1,
      'a PGN whose first line contains a slash is not mistaken for a FEN');
  }

  // -------------------------------------------------------------------------
  // 7. No worker available -> the synchronous fallback still imports.
  // -------------------------------------------------------------------------
  {
    const noWorker=loadBundle(null,false);
    stubUi(noWorker);
    const ok=noWorker.importPGN(FIXTURES[0].pgn);
    H.check(ok===true,'without a Worker the synchronous import still succeeds');
    const noWorkerAsync=await noWorker.importPGNAsync(BIG_PGN);
    H.check(noWorkerAsync===true,'without a Worker a large PGN still imports (synchronous fallback)');
  }

  // -------------------------------------------------------------------------
  // 8. A failing worker -> the synchronous fallback still imports.
  // -------------------------------------------------------------------------
  {
    HARNESS.workerPostError='injected worker failure';
    const p=S.importPGNAsync(BIG_PGN);
    const ok=await p;
    HARNESS.workerPostError=null;
    H.check(ok===true,'a failing worker falls back to the synchronous parser and the import succeeds');
  }

  // -------------------------------------------------------------------------
  // 9. The small-PGN fast path never starts a worker, and agrees with it.
  // -------------------------------------------------------------------------
  {
    let workerCalls=0;
    let lastReply=null;
    let replayArg=null;
    const origWorker=S._pgnParseInWorker;
    const origReplay=S._replayPGNText;
    S._pgnParseInWorker=function(){
      workerCalls++;
      const p=origWorker.apply(this,arguments);
      return p.then(function(r){lastReply=r;return r;});
    };
    S._replayPGNText=function(t){replayArg=t;return origReplay.apply(this,arguments);};
    const ok=await S.importPGNAsync(FIXTURES[0].pgn);
    H.check(ok===true,'the small-PGN fast path imports successfully');
    H.check(workerCalls===0,'the small-PGN fast path does not start a worker');
    const ok2=await S.importPGNAsync(BIG_PGN);
    H.check(ok2===true,'the large-PGN worker path imports successfully');
    H.check(workerCalls===1,'a large PGN is parsed in the worker');
    // The identity check: the object the worker produced is the one the
    // replay stage consumes — the worker result is not parsed a second time.
    H.check(!!lastReply&&lastReply.ok===true,'the worker reply carries a parse result');
    H.check(replayArg===lastReply.result,'the worker result object is the one that gets replayed');
    S._pgnParseInWorker=origWorker;
    S._replayPGNText=origReplay;
  }

  // -------------------------------------------------------------------------
  // 9b. The same generation guard on the synchronous fast path.
  // -------------------------------------------------------------------------
  {
    S.importPGN(FIXTURES[0].pgn);
    const p1=S.importPGNAsync(FIXTURES[1].pgn);
    const p2=S.importPGNAsync(FIXTURES[2].pgn);
    const r1=await p1;
    const r2=await p2;
    H.check(r1===false,'a superseded small import resolves false');
    H.check(r2===true,'the newest small import resolves true');
    const fen=vm.runInContext('generateFEN(gameState)',S);
    H.check(fen!=='','the newest small import was applied');
  }

  // -------------------------------------------------------------------------
  // v1.2.4 round-124 (B8-07 / B9-02): the tag section ends at the last REAL tag
  //   pair. A trailing comment is not movetext, and a ']' inside a comment is
  //   not the end of the tags.
  // -------------------------------------------------------------------------
  {
    const split=vm.runInContext('_pgnFirstGameSplit',S);
    const a=split('[Event "A"] 1. Nf3 Nf6 2. Ng1 Ng8 * ; [%eval 0.00]\n\n[Event "B"]\n\n1. e4 *');
    H.check(a.length===2,'B8-07 movetext followed by a "; [%eval ...]" comment still starts the next game');
    const b=split('[Event "A"] ; note\n[Site "S"]\n\n1. e4 *');
    H.check(b.length===1,'B9-02 a trailing "; note" after a tag is not movetext');
    const c=split('[Event "A"] {note} 1. e4 *\n\n[Event "B"]\n\n1. d4 *');
    H.check(c.length===2,'B9-02 a brace comment after the tags does not hide the movetext on the same line');
  }

  H.summary('o04-pgn-worker-test');
})().catch(e=>{
  console.error('o04-pgn-worker-test: ERROR',e&&e.stack?e.stack:e);
  process.exitCode=1;
});
