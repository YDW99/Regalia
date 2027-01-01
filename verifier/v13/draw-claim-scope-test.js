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

/* v1.2.4 round-87 (T-01, IN-05 Critical) — draw-claim state must live at
 * MODULE scope.
 *
 * The round-86 code declared `showDrawClaimPrompt`, `_drawClaimStatusKey` and
 * `_drawClaimPausedClock` with `let` INSIDE `_renderReviewMode()`. That made
 * them function locals:
 *   - the module-scope binding was never created, so `_applyGameOver()`'s
 *     bare read of `showDrawClaimPrompt` threw
 *     "ReferenceError: showDrawClaimPrompt is not defined" the first time a
 *     FIDE 9.2 / 9.3 claim was detected — the board render broke;
 *   - inside `_renderReviewMode()` the locals shadowed the real state, so the
 *     prompt could never be observed there.
 *
 * The guardrail loads the REAL bundle and asserts the module-scope bindings
 * exist and that `_applyGameOver('claim_50move')` succeeds; then it re-loads a
 * MUTATED bundle (the three declarations moved back into the review renderer)
 * and asserts the mutation is caught — i.e. the gate is RED on the regression,
 * not merely absent. */
const fs=require('fs'),path=require('path'),vm=require('vm');
const root=path.resolve(__dirname,'../..');
const SRC=path.join(root,'src/main/assets/chess.src');
const MODULES=['position-notation.js','evaluation-report.js','game-logic.js','chess960.js','pgn-standard.js','state-store.js',
  'ai-bridge.js','tablebase.js','eco-data.js','ui-gameflow.js','ui-interactions.js','ui.js'];

let passed=0,total=0;
function check(ok,label){total++;if(!ok){console.log('FAIL '+label);process.exitCode=1;}else{passed++;console.log('PASS '+label);}}

function readModules(){
  let combined='';
  for(const m of MODULES){
    let c=fs.readFileSync(path.join(SRC,m),'utf8');
    c=c.replace(/^export\s*\{[^}]*\}\s*;?\s*$/gm,'').replace(/^export\s+default\s+.*$/gm,'');
    if(/^\s*export\s/m.test(c))throw new Error('residual export in '+m);
    combined+=c+'\n';
  }
  return combined;
}

// The module-scope block that round-87 moved out of _renderReviewMode.
const MODULE_BLOCK=/^let showDrawClaimPrompt=false;[^\n]*\nlet _drawClaimStatusKey='';[^\n]*\nlet _drawClaimPausedClock=false;[^\n]*\n/m;
const REVIEW_ANCHOR=/(function _renderReviewMode\(h, flip\)\{\n)/;

function mutateToFunctionLocal(combined){
  if(!MODULE_BLOCK.test(combined))throw new Error('module-scope draw-claim block not found');
  const stripped=combined.replace(MODULE_BLOCK,'');
  if(!REVIEW_ANCHOR.test(stripped))throw new Error('_renderReviewMode anchor not found');
  const block=combined.match(MODULE_BLOCK)[0];
  return stripped.replace(REVIEW_ANCHOR,(_,head)=>head+block);
}

function makeSandbox(){
  const elStub=()=>({style:{},classList:{add(){},remove(){},toggle(){},contains(){return false}},
    addEventListener(){},removeEventListener(){},appendChild(){},setAttribute(){},getAttribute(){return null},
    querySelector(){return null},querySelectorAll(){return []},innerHTML:'',textContent:'',title:'',
    clientHeight:100,clientWidth:100,getContext(){return null},remove(){},focus(){},click(){},
    dataset:{},disabled:false,value:'',checked:false});
  const sandbox={console,setTimeout,clearTimeout,setInterval,clearInterval,queueMicrotask,
    Date,Math,JSON,Number,String,Array,Object,Map,Set,Promise,RegExp,Error,Symbol,
    parseInt,parseFloat,isNaN,isFinite,encodeURIComponent,decodeURIComponent,Intl,
    performance:{now:()=>Date.now()},requestAnimationFrame:(fn)=>setTimeout(fn,0),cancelAnimationFrame:()=>{},
    localStorage:{_m:new Map(),getItem(k){return this._m.has(k)?this._m.get(k):null},
      setItem(k,v){this._m.set(k,String(v))},removeItem(k){this._m.delete(k)},clear(){this._m.clear()}},
    navigator:{language:'zh-CN',userAgent:'node'},
    location:{href:'file:///android_asset/chess.html',protocol:'file:'},
    document:{getElementById(){return null},querySelector(){return null},querySelectorAll(){return []},
      createElement(){return elStub()},createTextNode(){return {}},addEventListener(){},removeEventListener(){},
      body:elStub(),documentElement:elStub(),head:elStub(),hidden:false,visibilityState:'visible'},
    AndroidBridge:{isEngineReady(){return true},isPondering(){return false},stopPonder(){},
      engineEval(){},engineEvalDeep(){},engineEvalDeepBeginBatch(){},engineEvalDeepEndBatch(){},
      updateEngineNotification(){},hapticFeedback(){},isHapticEnabled(){return false},showToast(){},
      getSetting(){return null},setSetting(){},exitApp(){},keepScreenOn(){},logD(){}},
    AudioContext:undefined,webkitAudioContext:undefined,Worker:undefined,Image:function(){return {}},
    fetch:undefined,addEventListener(){},removeEventListener(){},dispatchEvent(){return true},
    matchMedia(){return{matches:false,addEventListener(){},removeEventListener(){}}},
    getComputedStyle(){return{getPropertyValue(){return ''}}},
    innerWidth:400,innerHeight:800,devicePixelRatio:2,
    btoa(s){return Buffer.from(s,'binary').toString('base64')},
    atob(s){return Buffer.from(s,'base64').toString('binary')}};
  sandbox.window=sandbox;sandbox.self=sandbox;sandbox.globalThis=sandbox;
  vm.createContext(sandbox);
  return sandbox;
}

function load(combined){
  const sandbox=makeSandbox();
  vm.runInContext(combined,sandbox,{filename:'bundle.js'});
  return sandbox;
}

// --- 1) the real bundle ---------------------------------------------------
const real=readModules();
const sandbox=load(real);
const run=(code)=>vm.runInContext(code,sandbox);

check(run("typeof showDrawClaimPrompt")==='boolean','draw-claim prompt flag is a module-scope binding');
check(run("typeof _drawClaimStatusKey")==='string','draw-claim status key is a module-scope binding');
check(run("typeof _drawClaimPausedClock")==='boolean','draw-claim clock flag is a module-scope binding');

// The bare read that used to throw.
let threw=null;
try{run("_applyGameOver('claim_50move')");}catch(e){threw=e;}
check(threw===null,"_applyGameOver('claim_50move') does not throw"+
  (threw?(' ('+threw.message+')'):''));
check(run('showDrawClaimPrompt')===true,'claim prompt is raised for a claimable status');
check(run("gameOver===null"),'a claimable status does NOT end the game');
run("_declineDrawClaim();");
check(run('showDrawClaimPrompt')===false,'declining clears the claim prompt');
check(run("String(_drawClaimDeclinedHash).length>0"),'declining records the declined position');

// v1.2.4 round-117 (PR#68 Major): FIDE 9.2 / 9.3 — the claim prompt must NOT be
//   raised while it is the engine's turn, and the game must continue.
run("gameState.currentTurn='black';playerColor='white';showDrawClaimPrompt=false;_applyGameOver('claim_repetition');");
check(run('showDrawClaimPrompt')===false,'no claim prompt while it is the engine to move');
check(run("gameOver===null"),'the game continues while it is the engine to move');
run("gameState.currentTurn='white';_applyGameOver('claim_repetition');");
check(run('showDrawClaimPrompt')===true,'the claim prompt is raised again on the player to move');
check(run("gameOver===null"),'the claim prompt on the player to move does NOT end the game');
// v1.2.4 round-118 (R118-35): the same contract with the player as BLACK, so a
//   "black to move -> no prompt" regression cannot hide behind the default colour.
run("playerColor='black';gameState.currentTurn='white';showDrawClaimPrompt=false;gameOver=null;_applyGameOver('claim_repetition');");
check(run('showDrawClaimPrompt')===false,'player black: no claim prompt while white (engine) is to move');
check(run("gameOver===null"),'player black: the game continues while white is to move');
run("gameState.currentTurn='black';_applyGameOver('claim_repetition');");
check(run('showDrawClaimPrompt')===true,'player black: the claim prompt is raised on the player to move');
check(run("gameOver===null"),'player black: the claim prompt does NOT end the game');

// v1.2.4 round-137b: an accepted claim belongs to the occurrence that ENDED the game — an
//   earlier occurrence of the same position must stay analysable in review.
{
  const sb=load(real);
  const res=vm.runInContext(`
    gameState=initState();moveRecords=[];stateHistory=[];_redoStack=[];playerColor='white';
    let s=cloneS(gameState);const states=[cloneS(s)];
    const plies=[['g1','f3'],['g8','f6'],['f3','g1'],['f6','g8'],['g1','f3'],['g8','f6'],['f3','g1'],['f6','g8']];
    for(const p of plies){
      const from=algPos(p[0]),to=algPos(p[1]);
      const ns=makeMv(s,{from,to,piece:s.board[from.row][from.col],promotion:null});
      if(!ns)throw new Error('makeMv failed for '+p);
      s=ns;states.push(cloneS(s));
    }
    const pk=_positionKey(s);
    const step=states.length-1;
    _setAcceptedDrawClaim(pk,'draw_repetition',s.posCount.get(pk)||0,step);
    ({step0:gameStatus(states[0]),mid:gameStatus(states[4]),last:gameStatus(states[states.length-1]),live:gameStatus(s)})
  `,sb);
  check(!!res&&res.step0==='ongoing'&&res.mid==='ongoing','R137b an earlier occurrence of the accepted position is NOT terminal',res);
  check(!!res&&res.last==='draw_repetition'&&res.live==='draw_repetition','R137b the occurrence that ended the game still reports the accepted draw',res);
}

// --- 2) the mutation must be caught ---------------------------------------
let mutant=null,mutantThrew=null;
try{mutant=load(mutateToFunctionLocal(real));}catch(e){mutantThrew=e;}
check(mutantThrew===null&&mutant!==null,'mutated bundle (declarations moved back into the renderer) still loads');
if(mutant){
  let mThrew=null;
  try{vm.runInContext("_applyGameOver('claim_50move')",mutant);}catch(e){mThrew=e;}
  // The error is constructed inside the vm realm, so `instanceof ReferenceError`
  // is a cross-realm comparison that is ALWAYS false — match on the name.
  check(!!mThrew&&mThrew.name==='ReferenceError',
    'NEGATIVE SPACE: the regression throws ReferenceError and is therefore caught'+
    (mThrew?(' ('+mThrew.name+': '+mThrew.message+')'):' (no error raised)'));
}


// --- 3) round-194b: draw-claim modal emoji labels (FIDE 9.2 / 9.3 prompt) --
{
  const sb=load(real);
  const modal=vm.runInContext(`(function(){
    _drawClaimPreMove=false;_drawClaimStatusKey='claim_50move';
    const oldLang=_lang;
    _lang='zh';const zh50=_renderDrawClaimDialog('');
    _drawClaimStatusKey='claim_repetition';const zhRep=_renderDrawClaimDialog('');
    _drawClaimPreMove=true;const zhPre=_renderDrawClaimDialog('');
    _lang='en';_drawClaimPreMove=false;const en50=_renderDrawClaimDialog('');
    _lang=oldLang;
    return {zh50:zh50,zhRep:zhRep,zhPre:zhPre,en50:en50,
      tZhTitle:T('draw_claim_title')};
  })()`,sb);
  const runZh=vm.runInContext(`(function(){_lang='zh';return [_i18n.draw_claim_title.zh,_i18n.draw_claim_continue.zh,_i18n.draw_claim_accept.zh];})()`,sb);
  const runEn=vm.runInContext(`(function(){_lang='en';return [_i18n.draw_claim_title.en,_i18n.draw_claim_continue.en,_i18n.draw_claim_accept.en];})()`,sb);
  check(runZh[0]==='🫲🏻 可以申领和棋'&&runZh[1]==='🤜🏻 继续对局'&&runZh[2]==='🫱🏻 接受和棋',
    'R194b zh i18n labels match exact emoji strings (🫲🏻 可以申领和棋 / 🤜🏻 继续对局 / 🫱🏻 接受和棋)');
  check(runEn[0]==='🫲🏻 Draw Claim Available'&&runEn[1]==='🤜🏻 Continue Playing'&&runEn[2]==='🫱🏻 Claim Draw',
    'R194b en i18n labels carry the same emoji prefixes');
  const codePts=s=>Array.from(s.split(' ')[0]).map(c=>'U+'+c.codePointAt(0).toString(16).toUpperCase()).join(' ');
  check(codePts(runZh[0])==='U+1FAF2 U+1F3FB'&&codePts(runZh[1])==='U+1F91C U+1F3FB'&&codePts(runZh[2])==='U+1FAF1 U+1F3FB',
    'R194b emoji code points preserve skin-tone modifier U+1F3FB and exact hand directions');
  const orderOk=html=>{
    const iCont=html.indexOf('>🤜🏻 继续对局</button>'),iAcc=html.indexOf('>🫱🏻 接受和棋</button>');
    const byLabel={};
    const btnRe=/<button\b[^>]*\bonclick="([^"]*)"[^>]*>([\s\S]*?)<\/button>/g;
    let m=null;
    while((m=btnRe.exec(html))!==null)byLabel[m[2].trim()]=m[1];
    const contOnclick=byLabel['🤜🏻 继续对局']||'';
    const accOnclick=byLabel['🫱🏻 接受和棋']||'';
    // R195-10: the handler must be bound to its OWN button, not merely both
    // handler strings appearing somewhere in the modal plus the label order.
    const contOk=/(?:^|;)\s*_declineDrawClaim\(\)\s*$/.test(contOnclick);
    const accOk=/(?:^|;)\s*_acceptDrawClaim\(\)\s*$/.test(accOnclick);
    return html.includes('<h2>🫲🏻 可以申领和棋</h2>')&&html.includes('aria-label="🫲🏻 可以申领和棋"')&&
      contOk&&accOk&&iCont>0&&iAcc>iCont;
  };
  check(orderOk(modal.zh50)&&orderOk(modal.zhRep)&&orderOk(modal.zhPre),
    'R194b 50-move, repetition and pre-move zh modals render exact emoji h2/aria-label and continue-before-accept button order');
  check(modal.en50.includes('<h2>🫲🏻 Draw Claim Available</h2>')&&
    modal.en50.indexOf('>🤜🏻 Continue Playing</button>')>0&&
    modal.en50.indexOf('>🫱🏻 Claim Draw</button>')>modal.en50.indexOf('>🤜🏻 Continue Playing</button>'),
    'R194b en modal renders matching emoji title and button labels');
}

console.log(`draw-claim-scope passed=${passed} total=${total}`);
