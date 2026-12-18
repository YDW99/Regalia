#!/usr/bin/env node
// Copyright (C) 2026 Regalia
//
// AI-GEN: AI assisted
// This code was AI-assisted and has been reviewed for GPL v3 compliance.
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
// GNU General Public License for more details.
//
// You should have received a copy of the GNU General Public License
// along with this program. If not, see <https://www.gnu.org/licenses/>.

/* Round 114 R-03/R-10/R-11/R-12/R-26/R-27 production-runtime contracts. */
'use strict';
const vm=require('vm'),{execFileSync}=require('child_process');
const H=require('./bundle-harness.js');
const at=process.argv.indexOf('--git-rev'),rev=at>=0?process.argv[at+1]:null;
let passed=0,failed=0;
function check(ok,label,detail){
  if(ok){passed++;console.log('PASS '+label);}
  else{failed++;console.log('FAIL '+label+(detail===undefined?'':' :: '+JSON.stringify(detail)));}
}
function flush(){return new Promise(resolve=>setImmediate(resolve));}

class FakeBlob{constructor(parts){this.text=parts.map(String).join('');}}
class FakeWorker{
  constructor(url,owner){this.url=url;this.owner=owner;this.terminated=false;this.listeners={message:[],error:[]};owner.workers.push(this);}
  addEventListener(type,fn){this.listeners[type].push(fn);}
  removeEventListener(type,fn){const a=this.listeners[type],i=a.indexOf(fn);if(i>=0)a.splice(i,1);}
  postMessage(data){this.last=data;}
  terminate(){this.terminated=true;}
}
function installWorkers(s){
  const owner={workers:[],urls:new Map(),seq:0};s.__workerOwner=owner;
  s.Blob=FakeBlob;
  s.URL={createObjectURL(blob){const id='blob:round114/'+(++owner.seq);owner.urls.set(id,blob);return id;},
    revokeObjectURL(id){owner.urls.delete(id);}};
  s.Worker=class extends FakeWorker{constructor(url){super(url,owner);}};
}

let SOURCE=null;
// round-169 (#102/#103): one revision-aware reader shared by the behaviour
//   fixture and every source assertion; default mode reads the working tree.
function sourceAt(rel){
  return rev?execFileSync('git',['show',rev+':'+rel],{cwd:H.root,encoding:'utf8'})
    :require('fs').readFileSync(require('path').join(H.root,rel),'utf8');
}
function productionSource(){
  if(SOURCE)return SOURCE;
  if(rev){
    const overrides={};
    for(const name of H.MODULES)overrides[name]=sourceAt('src/main/assets/chess.src/'+name);
    SOURCE=H.extractInlineScript(H.assembleBundleHtml(overrides));
  }else{
    // This also enforces committed bundle == source assembly == real builder output.
    SOURCE=H.loadProductionBundle(H.makeSandbox()).source;
  }
  return SOURCE;
}
function load(){
  const s=H.makeSandbox();installWorkers(s);
  let seq=0,now=1000;const timers=new Map();
  s.performance={now:()=>now};
  s.setTimeout=(fn,ms)=>{const id=++seq;timers.set(id,{fn,ms});return id;};
  s.setInterval=(fn,ms)=>{const id=++seq;timers.set(id,{fn,ms,interval:true});return id;};
  s.clearTimeout=s.clearInterval=id=>{timers.delete(id);};
  s.requestAnimationFrame=s.setTimeout;s.cancelAnimationFrame=s.clearTimeout;
  s.__timers=timers;s.__setNow=v=>{now=v;};
  vm.runInContext(productionSource(),s,{filename:rev?'round114.baseline.js':'round114.production.js'});
  run(s,`
    window.__renders=0;window.__evals=0;window.__aiMoves=0;
    // v1.2.4 round-124: keep the production entry points reachable for the B8-08 /
    //   B10-01 contracts below, which must exercise the REAL functions.
    window.__realRequestEngineEval=requestEngineEval;
    window.__realDoAIMove=doAIMove;
    render=function(){__renders++;};
    requestEngineEval=function(){__evals++;};
    doAIMove=function(){__aiMoves++;};
    window.__chess960Mode=false;
    setChess960Mode=function(v){__chess960Mode=!!v;};
    isChess960Mode=function(){return __chess960Mode;};
    window.__newGame=function(){
      dlgPlayerColor='white';dlgChess960=false;dlgChess960SPID=-1;
      dlgBookMoves=false;dlgOpeningId=null;
      dlgTimeControl={type:'off',baseSec:300,incrementSec:0,delaySec:0};
      _startGameImpl();
    };
  `);
  return s;
}
function run(s,code){return vm.runInContext(code,s,{filename:'round114.fixture.js'});}
// v1.2.4 round-168 (A01): workload assertion replaces the wall-clock thresholds. Count the
//   characters scanned by the sandbox's own String primitives; doubling the input must grow
//   the work near-linearly (a quadratic branch grows ~4x and still fails).
function scanWork(s,fnExpr,input){
  run(s,"globalThis.__scanWork=0;globalThis.__scanRestore=(function(){var p=''.__proto__;"
    +"var c=p.charAt,cc=p.charCodeAt,ix=p.indexOf,sl=p.slice,sb=p.substr,su=p.substring;"
    +"p.charAt=function(x){__scanWork++;return c.call(this,x);};"
    +"p.charCodeAt=function(x){__scanWork++;return cc.call(this,x);};"
    +"p.indexOf=function(q,f){var st=(f===undefined||f<0)?0:(f|0);var r=ix.call(this,q,st);__scanWork+=(r>=0?r-st+1:this.length-st+1);return r;};"
    +"p.slice=function(a,b){var r=sl.call(this,a,b);__scanWork+=r.length+1;return r;};"
    +"p.substr=function(a,b){var r=sb.call(this,a,b);__scanWork+=r.length+1;return r;};"
    +"p.substring=function(a,b){var r=su.call(this,a,b);__scanWork+=r.length+1;return r;};"
    +"return function(){p.charAt=c;p.charCodeAt=cc;p.indexOf=ix;p.slice=sl;p.substr=sb;p.substring=su;};})();");
  s.__scanInput=input;
  let out;
  try{ out=run(s,fnExpr+'(__scanInput)'); }
  finally{ run(s,'__scanRestore()'); }
  return {out,work:run(s,'__scanWork')};
}
async function exercise(name,body){
  const s=load();
  try{await body(s);}catch(e){check(false,name+' completes without a production exception');console.log('DETAIL '+name+': '+(e&&e.stack||e));}
  finally{run(s,'for(const id of Array.from(__timers.keys()))clearTimeout(id);if(typeof cancelPGNImport===\'function\')cancelPGNImport();');}
}

(async function main(){
  await exercise('R-03 small-import generation',async s=>{
    run(s,`
      __newGame();
      window.__smallSettled=0;window.__smallResult=null;
      window.__smallGenBefore=_pgnImportGeneration;
      window.__smallPromise=importPGNAsync('[Event "Stale"]\\n[White "Old"]\\n\\n1. e4 e5 *');
      __smallPromise.then(function(v){__smallSettled++;__smallResult=v;});
      window.__smallTimer=Array.from(__timers.entries()).filter(function(x){return x[1].ms===50;}).slice(-1)[0][0];
      window.__smallGenAtImport=_pgnImportGeneration;
      __newGame();
      window.__smallGenAfterReset=_pgnImportGeneration;
      if(__timers.has(__smallTimer)){const t=__timers.get(__smallTimer);__timers.delete(__smallTimer);t.fn();}
    `);
    await flush();await flush();
    check(run(s,'__smallGenAfterReset>__smallGenAtImport'),'R-03 new game bumps the live PGN import generation');
    check(run(s,'__smallSettled===1&&__smallResult===false'),'R-03 superseded small import settles exactly once with false',run(s,'({settled:__smallSettled,result:__smallResult})'));
    check(run(s,'moveRecords.length===0&&gameState.hash===initState().hash'),'R-03 stale parse cannot overwrite the new game',run(s,'({moves:moveRecords.length,hash:gameState.hash,fresh:initState().hash})'));
  });

  await exercise('R-03 worker ownership',async s=>{
    run(s,`
      __newGame();
      window.__largeSettled=0;window.__largeResult=null;
      window.__largePromise=importPGNAsync('[Event "Stale"]\\n'+' '.repeat(65536)+'\\n1. e4 *');
      __largePromise.then(function(v){__largeSettled++;__largeResult=v;});
      window.__largeWorker=__workerOwner.workers[__workerOwner.workers.length-1];
      window.__largeGenAtImport=_pgnImportGeneration;
      __newGame();
      window.__largeGenAfterReset=_pgnImportGeneration;
    `);
    await flush();await flush();
    check(run(s,'__largeGenAfterReset>__largeGenAtImport'),'R-03 new game invalidates the worker request generation');
    check(run(s,'__largeWorker&&__largeWorker.terminated===true'),'R-03 new game terminates the old Worker');
    check(run(s,'_pgnWorkerRequest===null&&_pgnWorker===null&&_pgnWorkerUrl===null'),'R-03 new game releases global Worker and Blob ownership');
    check(run(s,'__workerOwner.urls.size===0'),'R-03 new game revokes the Worker Blob URL');
    check(run(s,'__largeSettled===1&&__largeResult===false&&moveRecords.length===0'),'R-03 cancelled worker import settles false without touching the new game',run(s,'({settled:__largeSettled,result:__largeResult,moves:moveRecords.length})'));
  });

  await exercise('R-10/R-27/P14 setup commit',async s=>{
    run(s,`
      window.__p14Prepare=function(){
        gameState=initState();setupMode=true;
        gameState.posCount=new Map([['stale-position-key',9],[gameState.posKey,4]]);
        moveRecords=[{notation:'old'}];stateHistory=[];_redoStack=[];
        // A STALE value left over from the previous game — it must never leak.
        dlgTimeControl={type:'bronstein',baseSec:180,incrementSec:2,delaySec:3};
        gameClocks={type:'sudden',baseSec:1,white:{remainingSec:1,displayRemainingSec:1,lastMoveTimestamp:1},black:{remainingSec:1,displayRemainingSec:1,lastMoveTimestamp:1}};
        gameClockTimerId=setInterval(_tickGameClock,200);
        toggleSetup=function(){setupMode=false;};
        window.__p14Evals=0;requestEngineEval=function(){__p14Evals++;};
        doAIMove=function(){};
      };
      window.__p14Commit=function(cfg){
        __p14Prepare();
        if(typeof _setupStartCfg!=='undefined')window._setupStartCfg=null;
        _exitSetupImpl();
        window._setupStartCfg=cfg;
        _confirmSetupGameStart();
        window.__setupTimeControl=_buildTimeControlTag();
      };
      window.__p14Prepare();
      _exitSetupImpl();
      window.__p14Before={setupMode:setupMode,moves:moveRecords.length,pending:isSetupStartPending(),evals:__p14Evals,clocks:gameClocks?1:0};
    `);
    check(run(s,'__p14Before.setupMode===true&&__p14Before.moves===1&&__p14Before.pending===false&&__p14Before.evals===0'),'C1-3 opening the setup start dialog leaves setup mode, pieces, history and pending state untouched',run(s,'__p14Before'));
    run(s,"window._setupStartCfg={type:'off',baseSec:300,incrementSec:0,delaySec:0};_confirmSetupGameStart();window.__setupTimeControl=_buildTimeControlTag();");
    check(run(s,'gameState.posCount instanceof Map&&gameState.posCount.size===1&&gameState.posCount.get(gameState.posKey)===1'),'R-10 setup commit retains only the new position with repetition count one',run(s,'Array.from(gameState.posCount.entries())'));
    check(run(s,'stateHistory.length===1&&stateHistory[0].state.posCount.get(gameState.posKey)===1'),'R-10 initial setup history shares the corrected repetition semantics');
    check(run(s,"gameClocks===null&&gameClockTimerId===null&&__setupTimeControl===null"),'P14 a setup commit creates no clock and never inherits the previous time control',run(s,'({clocks:gameClocks,tag:__setupTimeControl})'));
    check(run(s,"gameClocks===null&&isSetupStartPending()===false&&__p14Evals===1&&_buildTimeControlTag()===null"),'P14 choosing untimed starts the game without clocks',run(s,'({clocks:gameClocks,evals:__p14Evals,pending:isSetupStartPending()})'));
    // explicit timed choice — the CHOSEN config, never the stale bronstein 180d3
    run(s,`
      __p14Commit({type:'sudden',baseSec:600,incrementSec:0,delaySec:0});
      window.__setupTimeControl=_buildTimeControlTag();
    `);
    check(run(s,"gameClocks&&gameClocks.type==='sudden'&&gameClocks.baseSec===600&&gameClocks.white.remainingSec===600&&gameClocks.black.remainingSec===600"),'P14 an explicit choice builds both sides from the chosen configuration',run(s,'gameClocks'));
    check(run(s,'gameClockTimerId&&Array.from(__timers.values()).filter(function(x){return x.fn===_tickGameClock&&x.interval;}).length===1'),'P14 the chosen configuration owns exactly one active clock timer');
    check(run(s,'stateHistory[0].clocks&&stateHistory[0].clocks.baseSec===600&&stateHistory[0].clocks.type===\'sudden\''),'P14 the initial undo snapshot carries the chosen clocks',run(s,'stateHistory[0]&&stateHistory[0].clocks'));
    check(run(s,"__setupTimeControl==='[TimeControl \"600\"]'"),'P14 the PGN TimeControl tag follows the chosen configuration, not the stale one',run(s,'__setupTimeControl'));
  });

  await exercise('R-11 terminal promotion gate',async s=>{
    run(s,`
      gameState=initState();gameState.board=Array.from({length:8},function(){return Array(8).fill(null);});
      gameState.board[7][4]={type:'king',color:'white'};gameState.wk={row:7,col:4};
      gameState.board[0][4]={type:'king',color:'black'};gameState.bk={row:0,col:4};
      gameState.board[1][0]={type:'pawn',color:'white'};gameState.currentTurn='white';
      gameOver='draw';_gameOverStatusKey='draw_agreement';pendingPromotion=null;
      moveRecords=[];stateHistory=[];window.__terminalRenders=__renders;
      executeMove({row:1,col:0},{row:0,col:0});
    `);
    check(run(s,'pendingPromotion===null'),'R-11 terminal late bestmove cannot recreate the promotion layer');
    check(run(s,'moveRecords.length===0&&stateHistory.length===0'),'R-11 terminal move attempt cannot mutate game history');
    check(run(s,'__renders===__terminalRenders'),'R-11 rejected terminal move returns before rendering a new layer');
  });

  await exercise('R-12 layered BACK',async s=>{
    run(s,`
      pendingPromotion={from:{row:1,col:0},to:{row:0,col:0},piece:{type:'pawn',color:'white'}};
      showDrawClaimPrompt=true;_drawClaimStatusKey='claim_repetition';
      window.__declines=0;
      _declineDrawClaim=function(){__declines++;showDrawClaimPrompt=false;};
      handleBackPress();
      window.__afterFirst={promotion:pendingPromotion,draw:showDrawClaimPrompt,declines:__declines};
      handleBackPress();
      window.__afterSecond={promotion:pendingPromotion,draw:showDrawClaimPrompt,declines:__declines};
    `);
    check(run(s,'__afterFirst.promotion===null&&__afterFirst.draw===true&&__afterFirst.declines===0'),'R-12 first BACK closes only the higher promotion layer',run(s,'__afterFirst'));
    check(run(s,'__afterSecond.draw===false&&__afterSecond.declines===1'),'R-12 second BACK executes the draw prompt negative choice',run(s,'__afterSecond'));
  });

  await exercise('R-26 blocked selection',async s=>{
    const modes=[
      ['game over',"gameOver='draw';"],
      ['AI thinking',"gameOver=null;isAIThinking=true;"],
      ['pending promotion',"isAIThinking=false;pendingPromotion={from:{row:1,col:0},to:{row:0,col:0}};"],
      ['review mode',"pendingPromotion=null;reviewMode=true;"],
      ['opponent turn',"reviewMode=false;gameState.currentTurn='black';"],
    ];
    for(const [label,setup] of modes){
      run(s,`
        __newGame();selectedSquare=null;legalMvs=[];legalSet=new Set();
        ${setup}
        sqClick(0,0);
        window.__blocked={selected:selectedSquare,legal:legalMvs.length,set:legalSet.size};
      `);
      check(run(s,'__blocked.selected===null&&__blocked.legal===0&&__blocked.set===0'),'R-26 '+label+' leaves no stale board selection',run(s,'__blocked'));
    }
    run(s,`
      __newGame();playerColor='white';gameState.currentTurn='white';gameOver=null;
      isAIThinking=false;pendingPromotion=null;reviewMode=false;
      sqClick(6,4);window.__resumed={selected:selectedSquare,legal:legalMvs.length,set:legalSet.size};
    `);
    check(run(s,'__resumed.selected&&__resumed.selected.row===6&&__resumed.selected.col===4&&__resumed.legal>0&&__resumed.set===__resumed.legal'),'R-26 first legal click after play resumes selects normally',run(s,'__resumed'));
  });

  await exercise('N02 Chess960 castling disambiguation',async s=>{
    run(s,`
      window.__n02Setup=function(fen,rights){
        gameState=fenToState(fen);
        if(rights)Object.assign(gameState.castlingRights,rights);
        syncHash(gameState);gameState.posCount=new Map([[gameState.posKey,1]]);
        gameVariant='chess960';playerColor='white';setupMode=false;reviewMode=false;
        isAIThinking=false;pendingPromotion=null;gameOver=null;_gameOverStatusKey=null;
        moveRecords=[];stateHistory=[];_redoStack=[];
        selectedSquare=null;legalMvs=[];legalSet=new Set();
        window.__dlg=null;
        _r94ShowDialog=function(opts){window.__dlg=opts;return null;};
      };
    `);
    // A. one square, two legal meanings -> explicit choice, never a silent pick
    run(s,"__n02Setup('4k3/8/8/8/8/8/8/5K1R w - - 0 1',{whiteKingside:true,whiteKingsideRookFile:7});sqClick(7,5);");
    check(run(s,"(legalMvs||[]).filter(function(m){return m.row===7&&m.col===6;}).length===2"),'N02 the engine offers BOTH meanings for g1 (ordinary king move + castling)');
    run(s,'sqClick(7,6);');
    check(run(s,'!!window.__dlg&&window.__dlg.buttons.length===3&&window.__dlg.buttons[2].key===\"btn_cancel\"&&!window.__dlg.buttons[2].primary'),'N02 an ambiguous target raises an explicit choice with a non-primary Cancel button');
    run(s,'window.__dlg.buttons[0].action();');
    check(run(s,"gameState.board[7][6]&&gameState.board[7][6].type==='king'&&gameState.board[7][7]&&gameState.board[7][7].type==='rook'&&moveRecords[0].isCastling===false&&moveRecords[0].notation==='Kg1'"),'N02 choosing the ordinary move plays Kg1 and leaves the rook alone',run(s,'moveRecords[0]&&moveRecords[0].notation'));
    // B. the castling meaning
    run(s,"__n02Setup('4k3/8/8/8/8/8/8/5K1R w - - 0 1',{whiteKingside:true,whiteKingsideRookFile:7});sqClick(7,5);sqClick(7,6);window.__dlg.buttons[1].action();");
    check(run(s,"gameState.board[7][6]&&gameState.board[7][6].type==='king'&&gameState.board[7][5]&&gameState.board[7][5].type==='rook'&&moveRecords[0].isCastling===true&&moveRecords[0].notation==='O-O'"),'N02 choosing castling moves the rook to f1 and still notates O-O',run(s,'moveRecords[0]&&moveRecords[0].notation'));
    // C. tapping the participating rook castles through the engine entry
    run(s,"__n02Setup('4k3/8/8/8/8/8/8/5K1R w - - 0 1',{whiteKingside:true,whiteKingsideRookFile:7});sqClick(7,5);sqClick(7,7);");
    check(run(s,"!window.__dlg&&moveRecords.length===1&&moveRecords[0].isCastling===true&&gameState.board[7][5]&&gameState.board[7][5].type==='rook'&&gameState.board[7][6]&&gameState.board[7][6].type==='king'"),'N02 tapping the participating rook castles through the engine entry (no dialog)');
    // D. castling right gone -> the same square is only an ordinary move
    run(s,"__n02Setup('4k3/8/8/8/8/8/8/5K1R w - - 0 1',null);sqClick(7,5);sqClick(7,6);");
    check(run(s,"!window.__dlg&&moveRecords.length===1&&moveRecords[0].isCastling===false&&moveRecords[0].notation==='Kg1'"),'N02 with the castling right gone the square runs directly as an ordinary king move');
    // E. attacked king path -> no castling entry
    run(s,"__n02Setup('4k3/8/8/8/8/8/8/5K1R w - - 0 1',{whiteKingside:true,whiteKingsideRookFile:7});gameState.board[0][6]={type:'rook',color:'black'};syncHash(gameState);gameState.posCount=new Map([[gameState.posKey,1]]);sqClick(7,5);");
    check(run(s,"(legalMvs||[]).filter(function(m){return m&&m.castle;}).length===0"),'N02 a rook attacking the king path removes the castling entry');
    // F. zero-distance king: only the rook moves
    run(s,"__n02Setup('4k3/8/8/8/8/8/8/6KR w - - 0 1',{whiteKingside:true,whiteKingsideRookFile:7});sqClick(7,6);sqClick(7,7);");
    check(run(s,"moveRecords.length===1&&moveRecords[0].isCastling===true&&gameState.board[7][6]&&gameState.board[7][6].type==='king'&&gameState.board[7][5]&&gameState.board[7][5].type==='rook'"),'N02 zero-distance castling (king already on g1) moves only the rook');
    // G. king and rook swap squares
    run(s,"__n02Setup('4k3/8/8/8/8/8/8/5KR1 w - - 0 1',{whiteKingside:true,whiteKingsideRookFile:6});sqClick(7,5);sqClick(7,6);");
    check(run(s,"moveRecords.length===1&&moveRecords[0].isCastling===true&&gameState.board[7][6]&&gameState.board[7][6].type==='king'&&gameState.board[7][5]&&gameState.board[7][5].type==='rook'"),'N02 king-and-rook swap castling still executes as castling');
    // H. rook already on its destination: only the king moves
    run(s,"__n02Setup('4k3/8/8/8/8/8/8/4KR2 w - - 0 1',{whiteKingside:true,whiteKingsideRookFile:5});sqClick(7,4);sqClick(7,5);");
    check(run(s,"moveRecords.length===1&&moveRecords[0].isCastling===true&&gameState.board[7][6]&&gameState.board[7][6].type==='king'&&gameState.board[7][5]&&gameState.board[7][5].type==='rook'"),'N02 castling with the rook already on its destination still moves the king');
    // I. accessible hint text exists in both languages
    // v1.2.4 round-124 (B8-10): length>0 also passes when T() falls back to the other
    //   language or to the key name — compare the expected text in BOTH languages.
    check(run(s,"(_lang='zh',T('castle_rook_hint'))==='可点击这辆车进行易位'&&(_lang='en',T('castle_rook_hint'))==='Tap this rook to castle'"),'B8-10 the castling-rook hint has the expected Chinese and English text');
  });

  await exercise('US delay semantics (round-124)',async s=>{
    run(s,`
      _updateClockDisplay=function(){};
      window.__usDelaySetup=function(type,extra){
        gameClocks=Object.assign({type:type,baseSec:300,incrementSec:0,delaySec:3,delayUsedSec:0,
          white:{remainingSec:300,displayRemainingSec:300,lastMoveTimestamp:_monoNow()},
          black:{remainingSec:300,displayRemainingSec:300,lastMoveTimestamp:_monoNow()}},extra||{});
        gameClockExpired=null;gameOver=null;setupMode=false;reviewMode=false;
        if(typeof window!=='undefined')window._clockPauseStart=null;
        gameState=initState();gameState.currentTurn='white';
      };
      window.__usDelayElapsed=function(sec){gameClocks[gameState.currentTurn].lastMoveTimestamp=_monoNow()-sec*1000;};
    `);
    run(s,'__usDelaySetup("usdelay");__usDelayElapsed(2);_tickGameClock();');
    check(run(s,'gameClocks.white.displayRemainingSec===300'),'US delay: the main clock does not move while the delay is still running');
    run(s,'recordMoveEnd("white");');
    check(run(s,'gameClocks.white.remainingSec===300&&gameClocks.delayUsedSec===0'),'US delay: a move inside the delay costs nothing and the turn ends with a fresh full delay');
    run(s,'__usDelaySetup("usdelay");__usDelayElapsed(5);_tickGameClock();');
    check(run(s,'gameClocks.white.displayRemainingSec===298'),'US delay: only the time beyond the delay is deducted');
    run(s,'recordMoveEnd("white");');
    check(run(s,'gameClocks.white.displayRemainingSec===298&&gameClocks.delayUsedSec===0&&_clockDelayAllowance()===3'),'US delay: the unused delay is neither carried over nor accumulated — the next turn gets the full delay again');
    run(s,'__usDelaySetup("usdelay",{incrementSec:5});__usDelayElapsed(5);recordMoveEnd("white");');
    check(run(s,'gameClocks.white.remainingSec===298'),'US delay: an increment field never adds time to a delay game');
    run(s,'__usDelaySetup("fischer",{incrementSec:5});__usDelayElapsed(2);recordMoveEnd("white");');
    check(run(s,'gameClocks.white.remainingSec===303'),'Fischer: the increment is still credited after the move (delay and increment stay separate)');
    run(s,'__usDelaySetup("usdelay");__usDelayElapsed(2);_pauseGameClock();');
    check(run(s,'gameClocks.delayUsedSec===2&&_clockDelayAllowance()===1'),'US delay: a pause inside the same turn consumes the delay instead of re-granting it');
    run(s,'window.__snapC=_snapshotClocks();_restoreClocks(__snapC);');
    check(run(s,'gameClocks.delayUsedSec===2&&_clockDelayAllowance()===1'),'US delay: undo/redo restores the consumed delay of the same turn');
    check(run(s,'!!__snapC&&__snapC.delayUsedSec===2'),'R139j the clock snapshot itself carries the consumed delay, not only the restored value');
  });

  await exercise('B8-01/B8-08 a pending setup start offers no claim and dispatches no evaluation',async s=>{
    run(s,`
      __newGame();
      gameState=initState();gameState.currentTurn='white';playerColor='white';
      gameOver=null;setupMode=false;reviewMode=false;showDrawClaimPrompt=false;
      setSetupStartPending(true);
      gameState.halfMoveClock=99;
      window.__preMove=_offerPreMoveDrawClaim({row:7,col:6},{row:5,col:5},null);
      gameState.halfMoveClock=100;_cachedStatus=null;_cachedStatusKey='';
      window.__claimStatus=gameStatus(gameState);
      _applyGameOver(__claimStatus);
      window.__promptWhilePending=!!showDrawClaimPrompt;
      window.__dispatches=0;
      AndroidBridge=new Proxy(AndroidBridge,{get:function(t,k){const v=t[k];if(typeof v==='function'&&String(k).indexOf('engineEval')===0){return function(){__dispatches++;};}return v;}});
      requestEngineEval=__realRequestEngineEval;
      onEngineReady();
      window.__readyTimer=Array.from(__timers.entries()).filter(function(x){return x[1].ms===300;}).slice(-1)[0][0];
      const readyTimer=__timers.get(__readyTimer);__timers.delete(__readyTimer);readyTimer.fn();
      window.__dispatchesWhilePending=__dispatches;
    `);
    check(run(s,'__preMove===false'),'B8-01 no pre-move draw claim is offered while the start choice is pending');
    check(run(s,'__promptWhilePending===false'),'B8-01 no draw-claim prompt is raised while the start choice is pending');
    check(run(s,'__dispatchesWhilePending===0'),'B8-08 the engine-ready path dispatches no evaluation while the start choice is pending');
    // v1.2.4 round-154: the positive control goes through the REAL ready path — a
    //   direct __realRequestEngineEval() call would stay green even if onEngineReady's
    //   300 ms callback stopped dispatching anything.
    run(s,'setSetupStartPending(false);_cachedStatus=null;_cachedStatusKey="";window.__st=gameStatus(gameState);_applyGameOver(__st);window.__startedDispatches=__dispatches;window.__beforeReadyTimers=Array.from(__timers.keys());onEngineReady();window.__startedTimer=Array.from(__timers.entries()).filter(function(x){return x[1].ms===300&&__beforeReadyTimers.indexOf(x[0])<0;}).slice(-1)[0];if(__startedTimer){var __stEntry=__startedTimer;window.__startedTimer=__stEntry[0];__timers.delete(__stEntry[0]);__stEntry[1].fn();}else{window.__startedTimer=null;}window.__dispatchesAfterReady=__dispatches;');
    check(run(s,'__startedTimer!==null'),'B8-08 the ready path schedules a new 300 ms timer once the game has started');
    check(run(s,'__st==="claim_50move"&&showDrawClaimPrompt===true'),'B8-01 the claim is offered again once the game has started');
    check(run(s,'__dispatchesAfterReady>__startedDispatches'),'B8-08 the engine-ready callback dispatches the evaluation once the game has started');
  });

  await exercise('B8-14 a new game from a setup position clears the unreplayable marker',async s=>{
    run(s,`
      __newGame();
      gameState.repetitionUnknown=true;gameState.posCount=new Map();
      setupMode=true;
      window._setupStartCfg={type:'off',baseSec:300,incrementSec:0,delaySec:0};
      _exitSetupImpl();
      _confirmSetupGameStart();
      window.__b814={unknown:!!gameState.repetitionUnknown,count:gameState.posCount.get(gameState.posKey)};
    `);
    check(run(s,'__b814.unknown===false&&__b814.count===1'),'B8-14 the setup commit starts a fresh, fully known repetition history');
  });

  await exercise('B9-01 a skipped PGN token refreshes the position key',async s=>{
    run(s,`
      __newGame();
      playerColor='black';
      importPGN('[Event "B9-01"]\\n\\n1. Nf3 Nf6 2. Ng1 Ng8 3. Nf3 Nf6 4. Ng1 Ng8 5. Qa4 *');
      window.__b9={turn:gameState.currentTurn,keyOk:gameState.posKey===_positionKey(gameState),status:gameStatus(gameState)};
    `);
    check(run(s,'__b9.turn==="black"&&__b9.keyOk===true'),'B9-01 the skipped token recomputes the position key for the side now to move');
    check(run(s,'__b9.status!=="claim_repetition"'),'B9-01 no repetition claim is offered to the wrong side after a skipped token');
  });

  await exercise('B9-03 entering setup after a resignation does not charge the wait',async s=>{
    run(s,`
      __newGame();
      dlgTimeControl={type:'sudden',baseSec:300,incrementSec:0,delaySec:0};
      initGameClocks();
      __setNow(2000);
      gameClocks.white.lastMoveTimestamp=2000;gameClocks.black.lastMoveTimestamp=2000;
      _resignGame();
      __setNow(22000);
      window.__before={w:gameClocks.white.remainingSec,b:gameClocks.black.remainingSec};
      toggleSetup();
      window.__after={w:gameClocks.white.remainingSec,b:gameClocks.black.remainingSec,setup:setupMode};
    `);
    check(run(s,'__after.setup===true&&__after.w===__before.w&&__after.b===__before.b'),'B9-03 the wait after a resignation is not charged to the old clock when entering setup');
  });

  await exercise('B9-10 the timed dispatch reads the clock at dispatch time',async s=>{
    run(s,`
      __newGame();
      gameState.currentTurn='black';playerColor='white';
      gameClocks={type:'sudden',baseSec:10,incrementSec:0,delaySec:0,delayUsedSec:0,
        white:{remainingSec:10,displayRemainingSec:10,lastMoveTimestamp:1000},
        black:{remainingSec:10,displayRemainingSec:10,lastMoveTimestamp:1000}};
      window.__go=null;
      AndroidBridge.isEngineReady=function(){return true;};
      AndroidBridge.engineGoTimed=function(fen,level,newGame,wMs,bMs){__go={w:wMs,b:bMs};};
      isEcoBookAllowed=function(){return false;};
      __setNow(1150);
      _requestStockfishMove();
    `);
    check(run(s,'__go&&__go.b===9850'),'B9-10 the side to move is dispatched with the time left at dispatch, not at the last tick');
    check(run(s,'__go&&__go.w===10000'),'B9-10 the side not to move keeps its committed balance');
  });

  await exercise('R129 levels 1-6 span the declared UCI_Elo range evenly',async s=>{
    run(s,`
      window.__m=ELO_MATCH;
      window.__steps=[];for(let i=2;i<=6;i++)__steps.push(__m[i]-__m[i-1]);
    `);
    check(run(s,'__m[1]===1320&&__m[6]===3190'),'R129 level 1 is the declared minimum and level 6 the maximum');
    check(run(s,'__steps.every(function(d){return d===374;})'),'R129 the five gaps between levels 1-6 are equal (374)');
  });

  await exercise('R128 the Elo target input clamps to the engine UCI_Elo range',async s=>{
    run(s,`
      _bridgeCall=function(){};
      renderEngineConfigAndUpdate=function(){};
      engineSettingsData={limitStrength:true,elo:2800,skillLevel:20};
      setConfigElo(500);  window.__a=engineSettingsData.elo;
      setConfigElo(3500); window.__b=engineSettingsData.elo;
      setConfigElo(2000); window.__c=engineSettingsData.elo;
      // v1.2.4 round-131: the commit reads valueAsNumber, exactly like a real
      //   <input type="number"> (parseInt('2e3',10) would give 2).
      window.__d={_v:'900',valueAsNumber:900,get value(){return this._v;},set value(v){this._v=String(v);}};_commitEloInput(__d);
    `);
    check(run(s,'__a===1320'),'R128 a value below the minimum becomes the minimum (1320)');
    check(run(s,'__b===3190'),'R128 a value above the maximum becomes the maximum (3190)');
    check(run(s,'__c===2000'),'R128 an in-range value is kept');
    check(run(s,'engineSettingsData.elo===1320&&__d.value==="1320"'),'R128 the typed field is clamped and written back as the DOM string "1320"');
  });

  await exercise('R127 a manual Elo profile dispatches the effective level, not the stale preset',async s=>{
    run(s,`
      __newGame();
      gameState.currentTurn='black';playerColor='white';
      window.__lv=null;
      AndroidBridge.isEngineReady=function(){return true;};
      AndroidBridge.engineGoNewGame=function(fen,level){__lv=level;};
      AndroidBridge.engineGo=function(fen,level){__lv=level;};
      isEcoBookAllowed=function(){return false;};
      engineSettingsData={limitStrength:true,elo:3500,skillLevel:20};
      // v1.2.4 round-162 (D): assigning engineSettingsData directly stands in for a
      //   completed native hydration, which is the state that marks the strength known.
      _strengthHydrated=true;
      aiLevel=4;
      _requestStockfishMove();
    `);
    check(run(s,'__lv===8'),'R127 a manual Elo (3500, no preset match) dispatches level 8 so the stored pair survives');
    run(s,`engineSettingsData={limitStrength:true,elo:2442,skillLevel:20};_strengthHydrated=true;window.__lv=null;_requestStockfishMove();`);
    check(run(s,'__lv===4'),'R127 a preset Elo still dispatches its own level');
  });

  await exercise('B10-01 a queued AI callback whose request was replaced dispatches nothing',async s=>{
    run(s,`
      __newGame();
      gameState.currentTurn='black';playerColor='white';
      window.__ai=0;
      AndroidBridge.isEngineReady=function(){return true;};
      AndroidBridge.engineGoTimed=function(){__ai++;};
      AndroidBridge.engineGoNewGame=function(){__ai++;};
      AndroidBridge.engineGo=function(){__ai++;};
      isEcoBookAllowed=function(){return false;};
      __realDoAIMove();
      window.__q1=Array.from(__timers.entries()).filter(function(x){return x[1].ms===0;}).slice(-1)[0][0];
      _invalidateAiRequest('engine-ready');
      isAIThinking=false;
      __realDoAIMove();
      window.__q2=Array.from(__timers.entries()).filter(function(x){return x[1].ms===0;}).slice(-1)[0][0];
      __timers.get(__q1).fn();
    `);
    check(run(s,'__ai===0'),'B10-01 the stale queued callback of a replaced request dispatches no search');
    // v1.2.4 round-125: control — a LIVE callback must be visible through one of the three
    //   search entries, otherwise the assertion above could pass while the dispatch moved.
    run(s,'__timers.get(__q2).fn();');
    check(run(s,'__ai===1'),'B10-01 control: the current request dispatches through a recorded search entry');
  });

  await exercise('B10-02/03/05 the PGN file request slot keeps an older read alive',async s=>{
    run(s,`
      __newGame();
      window.__imports=0;window.__started=[];window.__refuse=false;window.__texts=[];
      importPGNAsync=function(t){__imports++;__texts.push(t);return Promise.resolve(true);};
      AndroidBridge.openPGNFilePicker=function(id){__started.push(id);return __refuse?false:true;};
      importPGNFile();window.__a=__started[0];
      importPGNFile();window.__b=__started[1];
      onPGNFileRead('[Event "A"]\\n\\n1. e4 *',__a);
      window.__afterA={imports:__imports};
      onPGNImportCancelled(__b);
      window.__afterCancelB={imports:__imports};
      __imports=0;
      importPGNFile();window.__a2=__started[2];
      importPGNFile();window.__b2=__started[3];
      __refuse=true;
      importPGNFile();window.__c2=__started[4];
      onPGNImportCancelled(__b2);
      onPGNFileRead('[Event "A2"]\\n\\n1. e4 *',__a2);
      window.__afterRefusedC={imports:__imports};
      __imports=0;__refuse=false;__texts=[];
      importPGNFile();window.__a3=__started[5];
      importPGNFile();window.__b3=__started[6];
      onPGNFilePickerStartFailed(__b3);
      onPGNFileRead('[Event "A3"]\\n\\n1. e4 *',__a3);
      window.__afterAsyncFail={imports:__imports};
    `);
    check(run(s,'__afterA.imports===0'),'B10-03 an older read that lands while the newer pick is unconfirmed is kept, not discarded');
    check(run(s,'__afterCancelB.imports===1'),'B10-03 cancelling the newer pick replays the older read');
    check(run(s,'__afterRefusedC.imports===1'),'B10-05 a refused pick restores both request fields, so the earlier read still delivers');
    check(run(s,'__afterAsyncFail.imports===1'),'B10-02 an async start failure hands the previous request back');
    check(run(s,'__texts.length===1')&&String(run(s,'__texts[0]')).indexOf('[Event "A3"]')===0,'R139j the recovered read delivers the PGN text it actually read');
  });

  await exercise('B10-06/B8-06 the setup-start controls have accessible names and show what they hold',async s=>{
    run(s,`
      window.__els=[];
      document.createElement=function(){const e={style:{},classList:{add(){},remove(){},toggle(){},contains(){return false}},
        addEventListener(){},appendChild(){},setAttribute(){},querySelector(){return null},innerHTML:'',focus(){}};__els.push(e);return e;};
      window.__box={innerHTML:''};
      document.getElementById=function(id){return id==='setupStartFields'?__box:null;};
      _openModal=function(){};_closeModal=function(){};
      _askSetupGameStart();
      window.__dlgHtml=__els[1].innerHTML;
      window._setupStartCfg.type='fischer';
      _refreshSetupStartFields();
      window.__fieldsHtml=__box.innerHTML;
    `);
    check(run(s,"__dlgHtml.indexOf('<label for=\"setupStartType\"')>=0&&__dlgHtml.indexOf('id=\"setupStartType\"')>=0"),'B10-06 the time-control selector has a visible label bound by id');
    check(run(s,"__fieldsHtml.indexOf('for=\"setupStartBase\"')>=0&&__fieldsHtml.indexOf('id=\"setupStartBase\"')>=0&&__fieldsHtml.indexOf('for=\"setupStartInc\"')>=0&&__fieldsHtml.indexOf('id=\"setupStartInc\"')>=0"),'B10-06 each numeric input has an id its visible label points at');
    check(run(s,"__fieldsHtml.indexOf('const v=this.valueAsNumber')>=0&&__fieldsHtml.indexOf('this.value=')<0"),'R137c the input parses like the confirm and never rewrites the field — a cleared field stays empty while editing');
    check(run(s,"__fieldsHtml.indexOf('baseSec=v*60')>=0&&__fieldsHtml.indexOf('k*')<0"),'R137b the scaled branch uses the declared value — an undeclared k threw ReferenceError on every base-time edit');
    check(run(s,"(_lang='zh',T('time_control_type'))==='计时方式'&&(_lang='en',T('time_control_type'))==='Time control'"),'B10-06 the selector label has the expected Chinese and English text');
  });

  await exercise('R134 the setup-start range belongs to the confirmed value',async s=>{
    run(s,`
      window.__toasts=[];showToast=function(t){__toasts.push(t);};
      setSetupStartPending(true);
      window.__fields={setupStartBase:{value:'1e3',valueAsNumber:1000,focus(){}}};
      document.getElementById=function(id){return __fields[id]||null;};
      window._setupStartCfg={type:'sudden',baseSec:600,incrementSec:0,delaySec:0};
      _confirmSetupGameStart();
      window.__rejected={cfg:window._setupStartCfg,toasts:__toasts.slice(),pending:isSetupStartPending()};
      window.__fields={setupStartBase:{value:'600',valueAsNumber:600,focus(){}}};
      window._setupStartCfg={type:'sudden',baseSec:36000,incrementSec:0,delaySec:0};
      window.__acceptThrew=null;
      try{_confirmSetupGameStart();}catch(e){__acceptThrew=String(e&&e.message||e);}
      window.__accepted={cfg:window._setupStartCfg,toasts:__toasts.slice(),threw:__acceptThrew};
    `);
    check(run(s,'__rejected.cfg!==null&&__rejected.toasts.length===1&&__rejected.pending===true'),'R134 an out-of-range field keeps the dialog open and starts nothing',run(s,'__rejected'));
    check(run(s,'__accepted.cfg===null&&__accepted.toasts.length===1'),'R134 the boundary value 600 minutes passes the range gate',run(s,'__accepted'));
  });

  await exercise('R136 the setup-start input and the confirm parse the same raw value',async s=>{
    run(s,`
      window.__toasts=[];showToast=function(t){__toasts.push(t);};
      document.getElementById=function(id){return __fields[id]||null;};
      window.__fields={setupStartBase:{value:'2e2',valueAsNumber:200,focus(){}}};
      window._setupStartCfg={type:'sudden',baseSec:300,incrementSec:0,delaySec:0};
      setSetupStartPending(true);
      _confirmSetupGameStart();
      window.__exp={cfg:window._setupStartCfg,pending:isSetupStartPending(),
        clocks:gameClocks?{baseSec:gameClocks.baseSec,white:gameClocks.white&&gameClocks.white.remainingSec,black:gameClocks.black&&gameClocks.black.remainingSec}:null};
      window.__fields={setupStartBase:{value:'599.5',valueAsNumber:599.5,focus(){}}};
      window._setupStartCfg={type:'sudden',baseSec:300,incrementSec:0,delaySec:0};
      setSetupStartPending(true);
      _confirmSetupGameStart();
      window.__frac={cfg:window._setupStartCfg,pending:isSetupStartPending(),toasts:__toasts.slice()};
      window.__fields={setupStartBase:{value:'1e3',valueAsNumber:1000,focus(){}}};
      window._setupStartCfg={type:'sudden',baseSec:300,incrementSec:0,delaySec:0};
      setSetupStartPending(true);
      _confirmSetupGameStart();
      window.__big={cfg:window._setupStartCfg,pending:isSetupStartPending(),toasts:__toasts.slice()};
    `);
    check(run(s,'__exp.cfg===null&&__exp.pending===false'),'R136 2e2 starts a 200-minute game, exactly like 200',run(s,'__exp'));
    check(run(s,'!!__exp.clocks&&__exp.clocks.baseSec===12000&&__exp.clocks.white===12000&&__exp.clocks.black===12000'),'R137b the created clock carries the parsed 200 minutes, not the stale cfg.baseSec',run(s,'__exp'));
    check(run(s,'__frac.cfg!==null&&__frac.pending===true&&__frac.toasts.length===1'),'R136 599.5 is refused by the integer rule alone, inside the range',run(s,'__frac'));
    check(run(s,'__big.cfg!==null&&__big.pending===true&&__big.toasts.length===2'),'R136 1e3 is refused, not clamped into range',run(s,'__big'));
  });

  await exercise('R137c a cleared time field stays empty while editing and is refused at confirm',async s=>{
    run(s,`
      window.__toasts=[];showToast=function(t){__toasts.push(t);};
      document.getElementById=function(id){return __fields[id]||null;};
      window.__fields={setupStartBase:{value:'',valueAsNumber:NaN,focus(){}}};
      window._setupStartCfg={type:'sudden',baseSec:300,incrementSec:0,delaySec:0};
      setSetupStartPending(true);
      _confirmSetupGameStart();
      window.__empty={cfg:window._setupStartCfg,pending:isSetupStartPending(),toasts:__toasts.slice(),field:__fields.setupStartBase.value};
    `);
    check(run(s,'__empty.cfg!==null&&__empty.pending===true&&__empty.toasts.length===1&&__empty.field===""'),'R137c an empty field is refused at confirm and is not refilled',run(s,'__empty'));
  });

  await exercise('R137c the file pre-check keeps the moves before an unclosed brace comment',async s=>{
    check(run(s,"_pgnLooksParseable('1. e4 {unfinished')===true"),'R137c the moves before an unclosed { are kept, like the real parser');
    check(run(s,"_pgnLooksParseable('1. e4 *')===true&&_pgnLooksParseable('{unfinished')===false"),'R137c a normal file still passes and a file with no move is still rejected');
  });

  await exercise('R134 a go-write failure keeps the shared retry budget',async s=>{
    run(s,`
      __newGame();
      gameState.currentTurn='black';playerColor='white';
      AndroidBridge.isEngineReady=function(){return true;};
      _engineReady=true;
      window.__toasts=[];showToast=function(t){__toasts.push(t);};
      window.__dispatches=0;doAIMove=function(){__dispatches++;};
      _goAckRetryCount=0;
      onEngineGoFailed(_aiMoveRequestId);
      window.__after1={dispatches:__dispatches,budget:_goAckRetryCount};
      onEngineGoFailed(_aiMoveRequestId);
      window.__after2={dispatches:__dispatches,budget:_goAckRetryCount};
      onEngineGoFailed(_aiMoveRequestId);
      window.__after3={dispatches:__dispatches,budget:_goAckRetryCount,toasts:__toasts.slice()};
      _goAckRetryCount=0;__dispatches=0;__toasts=[];
      AndroidBridge.isEngineReady=function(){return false;};
      onEngineGoFailed(_aiMoveRequestId);
      window.__afterWait={dispatches:__dispatches,budget:_goAckRetryCount,toasts:__toasts.slice()};
    `);
    check(run(s,'__after1.dispatches===1&&__after1.budget===1'),'R134 the first write failure re-dispatches once and spends one retry',run(s,'__after1'));
    check(run(s,'__after2.dispatches===2&&__after2.budget===2'),'R134 the second failure re-dispatches again',run(s,'__after2'));
    check(run(s,'__after3.dispatches===2'),'R134 the third failure gives up — the invalidation no longer resets the budget',run(s,'__after3'));
    check(run(s,'__afterWait.dispatches===0&&__afterWait.budget===0&&__afterWait.toasts.length===1'),'R134 a turn that cannot re-dispatch shows no retry and spends nothing',run(s,'__afterWait'));
  });

  await exercise('R168 B02 flag-fall invalidates the engine request epoch',async s=>{
    const fixture=[
      "__newGame();",
      "gameState.currentTurn='black';playerColor='white';",
      "AndroidBridge.isEngineReady=function(){return true;};",
      "_engineReady=true;",
      "window.__toasts=[];showToast=function(t){__toasts.push(t);};",
      "window.__dispatches=0;doAIMove=function(){__dispatches++;};",
      "_goAckRetryCount=0;",
      "window.__lateId=_aiMoveRequestId;",
      "window.__epochBefore=_aiMoveRequestId;",
      "gameClocks={type:'sudden',baseSec:300,incrementSec:0,delaySec:0,white:{remainingSec:0,displayRemainingSec:0},black:{remainingSec:300,displayRemainingSec:300}};",
      "_onGameClockExpired('white');",
      "window.__afterFall={epoch:_aiMoveRequestId,over:gameOver,toasts:__toasts.slice()};",
      "onEngineGoFailed(__lateId);",
      "window.__afterLate={toasts:__toasts.slice(),dispatches:__dispatches,over:gameOver};",
      "gameOver=null;_goAckRetryCount=0;__dispatches=0;__toasts=[];",
      "_aiMoveRequestId=__lateId+100;",
      "onEngineGoFailed(_aiMoveRequestId);",
      "window.__liveRetry={dispatches:__dispatches,budget:_goAckRetryCount};",
    ].join('\n');
    run(s,fixture);
    check(run(s,'__afterFall.epoch>__epochBefore'),'B02 flag-fall advances the engine request epoch',run(s,'__afterFall'));
    check(run(s,'__afterLate.toasts.length===__afterFall.toasts.length&&__afterLate.over===__afterFall.over&&__afterLate.dispatches===0'),
      'B02 a late go-write failure after flag-fall cannot rewrite the terminal state or re-dispatch',run(s,'__afterLate'));
    check(run(s,'__liveRetry.dispatches===1&&__liveRetry.budget===1'),
      'B02 a go-write failure in a live game still retries and spends one retry',run(s,'__liveRetry'));
  });

  await exercise('R173 a late go-start ack after flag-fall cannot re-sync the request',async s=>{
    run(s,`
      __newGame();
      gameState.currentTurn='black';playerColor='white';
      AndroidBridge.isEngineReady=function(){return true;};
      _engineReady=true;
      window.__toasts=[];showToast=function(t){__toasts.push(t);};
      window.__dispatches=0;doAIMove=function(){__dispatches++;};
      window.__req=_aiMoveRequestId=77;
      _currentAiRequestId=0;_goAckRetryCount=2;
      _armGoAckWatchdog(__req);
      window.__armedBefore={timer:!!_goAckTimerId,req:_goAckRequestId};
      onEngineGoStarted(__req);
      window.__currentAck={current:_currentAiRequestId,budget:_goAckRetryCount,timer:!!_goAckTimerId,req:_goAckRequestId};
      gameClocks={type:'sudden',baseSec:300,incrementSec:0,delaySec:0,white:{remainingSec:0,displayRemainingSec:0},black:{remainingSec:300,displayRemainingSec:300}};
      _onGameClockExpired('white');
      window.__newEpoch=_aiMoveRequestId;
      _currentAiRequestId=0;_goAckRetryCount=2;
      _armGoAckWatchdog(__newEpoch);
      onEngineGoStarted(__req);
      window.__lateAck={current:_currentAiRequestId,budget:_goAckRetryCount,timer:!!_goAckTimerId,req:_goAckRequestId,epoch:_aiMoveRequestId};
    `);
    check(run(s,'__armedBefore.timer===true&&__currentAck.current===__req&&__currentAck.budget===0&&__currentAck.timer===false'),
      'R173 a go-start ack for the current request syncs the request id and clears the ack watchdog',run(s,'__currentAck'));
    check(run(s,'__newEpoch>__req&&__lateAck.current===0&&__lateAck.budget===2&&__lateAck.timer===true&&__lateAck.req===__newEpoch'),
      'R173 a late go-start ack from before flag-fall cannot re-sync the current request or clear the new watchdog',run(s,'__lateAck'));
  });

  await exercise('R134 cancelling the third pick keeps the request chain',async s=>{
    run(s,`
      __newGame();
      window.__imports=0;window.__started=[];window.__texts=[];
      importPGNAsync=function(t){__imports++;__texts.push(t);return Promise.resolve(true);};
      AndroidBridge.openPGNFilePicker=function(id){__started.push(id);return true;};
      importPGNFile();window.__a=__started[0];
      importPGNFile();window.__b=__started[1];
      importPGNFile();window.__c=__started[2];
      onPGNFileRead('[Event "A"]\\n\\n1. e4 *',__a);
      onPGNImportCancelled(__c);
      onPGNFileReadFailed(__b);
      window.__after={imports:__imports};
    `);
    check(run(s,'__after.imports===1'),'R134 cancelling the newest pick keeps the chain, so the earliest stashed read still delivers',run(s,'__after'));
    check(run(s,'__texts.length===1')&&String(run(s,'__texts[0]')).indexOf('[Event "A"]')===0,'R139j the replayed earliest read delivers its own PGN text');
  });
  await exercise('R139d rollback stamps, drafts and no-op undo',async s=>{
    run(s,`
      window.__stampF=_IMPORT_ROLLBACK_FIELDS.find(function(f){return f[0]==='window._claimPromptOpenedAt';});
      window.__pauseF=_IMPORT_ROLLBACK_FIELDS.find(function(f){return f[0]==='window._clockPauseStart';});
      window._claimPromptOpenedAt=42;window.__stampV=__stampF?__stampF[2]():null;
      if(__stampF)__stampF[3](0);
      window.__stampCleared=window._claimPromptOpenedAt;
      if(__stampF)__stampF[3](__stampV);
      window._clockPauseStart=123;window.__pauseV=__pauseF?__pauseF[2]():null;
      if(__pauseF)__pauseF[3](null);
      window.__pauseCleared=window._clockPauseStart;
      if(__pauseF)__pauseF[3](__pauseV);
    `);
    check(run(s,'!!__stampF&&__stampV===42&&__stampCleared===0&&window._claimPromptOpenedAt===42'),'R139d the claim-prompt open stamp round-trips through the rollback manifest');
    check(run(s,'!!__pauseF&&__pauseV===123&&__pauseCleared===null&&window._clockPauseStart===123'),'R139d the clock pause marker round-trips through the rollback manifest');
    const src=productionSource();
    run(s,`
      window._setupStartIncDraft='7';window.__incDraft=_setupStartDraft('_setupStartIncDraft',0);
      window._setupStartDelayDraft=null;window.__delayDraft=_setupStartDraft('_setupStartDelayDraft',30);
    `);
    check(run(s,'__incDraft==="7"&&__delayDraft===30'),'R139e an unconfirmed increment/delay draft wins over the stored config, an unset draft falls back');
    check(/\b_wireSetupStartDrafts\(box\);/.test(src),'R139e the field refresh wires the draft listeners');
    run(s,`
      window.__declF=_IMPORT_ROLLBACK_FIELDS.find(function(f){return f[0]==='_drawClaimDeclinedHash';});
      if(__declF)__declF[3]('h1|claim_50move');
      window.__declSnap=__declF?__declF[2]():null;
      if(__declF)__declF[3]('');
      window.__declCleared=_drawClaimDeclinedHash;
      if(__declF)__declF[3](__declSnap);
    `);
    check(run(s,'!!__declF&&__declSnap==="h1|claim_50move"&&__declCleared===""&&_isDrawClaimDeclined("h1","claim_50move")'),'R139f the declined-claim records round-trip through the rollback manifest');
    // N76: scope guard/invalidation pairs to their own function bodies; a whole-file
    //   indexOf matched the first occurrence anywhere and let a deleted guard pass.
    const fnBody=sig=>{const a=src.indexOf(sig);if(a<0)return '';const e=src.indexOf('\nfunction ',a+10);return src.slice(a,e>0?e:src.length);};
    const redoBody=fnBody('function redoMove(){');
    const redoGuardAt=redoBody.indexOf('_redoStack.length===0'),redoInvAt=redoBody.indexOf("_invalidateAiRequest('redo')");
    check(redoGuardAt>0&&redoInvAt>redoGuardAt,'R139f a no-op redo leaves the in-flight hint alone');
    const importBody=fnBody('function onSettingsImported(result){');
    check(/getElementById\('_engineConfigOverlay'\)/.test(importBody)&&/id="_engineConfigOverlay"/.test(fnBody('function renderEngineConfig(){')),'R139g the import receipt closes only the engine-settings dialog');
    // v1.2.4 round-139h: the assignment must be found INSIDE the fallback function — the plain
    //   regex also matched the direct handoff function, so deleting the fallback's record
    //   went unnoticed.
    const handoffAt=src.indexOf('function _showStatsPgnHandoffPrompt(pgnText,reqNo)');
    const handoffEnd=handoffAt>0?src.indexOf('\nfunction ',handoffAt+10):-1;
    const handoffBody=handoffAt>0?src.slice(handoffAt,handoffEnd>0?handoffEnd:src.length):'';
    check(handoffAt>0&&/_statsImportBackTakenReq=reqNo/.test(handoffBody),'R139g the fallback handoff prompt records its request number');
    const undoBody=fnBody('function undoMove(){');
    const guardAt=undoBody.indexOf('_undoTail.recoveryBase===true'),invAt=undoBody.indexOf("_invalidateAiRequest('undo')");
    check(guardAt>0&&invAt>guardAt,'R139d a no-op undo leaves the in-flight hint alone');
  });


  // ===================== v1.2.4 round-163 contracts =====================

  await exercise('C1-3 setup start dialog is non-destructive until confirm',async s=>{
    run(s,`
      __newGame();
      setupMode=true;
      window.__c13MovesBefore=JSON.stringify(moveRecords);
      window.__c13BoardBefore=JSON.stringify(gameState.board);
      window.__c13HashBefore=gameState.hash;
      window.__c13ClocksBefore=gameClocks;
      window.__c13Toasts=[];
      showToast=function(m){__c13Toasts.push(String(m));};
      window._setupStartCfg={type:'fischer',baseSec:600,incrementSec:5,delaySec:0};
      window._setupStartBaseDraft='10';window._setupStartIncDraft='5';window._setupStartDelayDraft=null;
      window.__c13ModalClosed=0;
      window._closeModal=function(o){window.__c13ModalClosed++;if(o)o.remove();};
      _exitSetupImpl();
      window.__c13AfterOpen={
        setupMode:setupMode,moves:JSON.stringify(moveRecords),board:JSON.stringify(gameState.board),
        pending:isSetupStartPending(),cfg:JSON.stringify(window._setupStartCfg),
        base:window._setupStartBaseDraft,inc:window._setupStartIncDraft,
        overlay:!!window._setupStartOverlay,clocksSame:gameClocks===__c13ClocksBefore
      };
    `);
    check(run(s,'__c13AfterOpen.setupMode===true&&__c13AfterOpen.moves===__c13MovesBefore&&__c13AfterOpen.board===__c13BoardBefore'),'C1-3 opening the start dialog does not exit setup or touch the pieces');
    check(run(s,'__c13AfterOpen.pending===false&&__c13AfterOpen.overlay===true&&__c13AfterOpen.clocksSame===true'),'C1-3 the start dialog opens without starting clocks, eval or AI');
    check(run(s,'__c13AfterOpen.cfg===JSON.stringify({type:"fischer",baseSec:600,incrementSec:5,delaySec:0})&&__c13AfterOpen.base==="10"&&__c13AfterOpen.inc==="5"'),'C1-3 the chosen time control and drafts are kept while the dialog is open');
    run(s,`
      _cancelSetupGameStart();
      window.__c13AfterCancel={
        setupMode:setupMode,moves:JSON.stringify(moveRecords),board:JSON.stringify(gameState.board),
        pending:isSetupStartPending(),cfg:JSON.stringify(window._setupStartCfg),
        base:window._setupStartBaseDraft,inc:window._setupStartIncDraft,
        overlay:window._setupStartOverlay,clocksSame:gameClocks===__c13ClocksBefore,
        closed:__c13ModalClosed
      };
    `);
    check(run(s,'__c13AfterCancel.setupMode===true&&__c13AfterCancel.moves===__c13MovesBefore&&__c13AfterCancel.board===__c13BoardBefore'),'C1-3 cancelling keeps the setup panel, pieces and move history untouched');
    check(run(s,'__c13AfterCancel.pending===false&&__c13AfterCancel.clocksSame===true&&__c13AfterCancel.overlay===null&&__c13AfterCancel.closed===1'),'C1-3 cancelling closes only the dialog and starts no game');
    check(run(s,'__c13AfterCancel.cfg===__c13AfterOpen.cfg&&__c13AfterCancel.base==="10"&&__c13AfterCancel.inc==="5"'),'C1-3 cancelling preserves the time-control selection and drafts for the next open');
    // Reopen → the select shows the preserved choice instead of defaulting to untimed.
    run(s,`
      window.__c13Htmls=[];const _oc=document.createElement;
      document.createElement=function(tag){const e=_oc(tag);window.__c13Htmls.push(e);return e;};
      _askSetupGameStart();
      document.createElement=_oc;
      window.__c13ReopenHtml=window.__c13Htmls.map(function(e){return e.innerHTML||'';}).join('');
      window.__c13ReopenOverlay=!!window._setupStartOverlay;
      _cancelSetupGameStart();
    `);
    check(run(s,'__c13ReopenOverlay===true&&__c13ReopenHtml.indexOf(\'value="fischer" selected\')>=0'),'C1-3 reopening the dialog restores the selected time-control type',run(s,'__c13ReopenHtml'));
    // Invalid position at confirm: stay in setup, no commit, no clocks, show editor errors.
    run(s,`
      setupMode=true;
      gameState=initState();gameState.board[0][4]=null; // remove black king → invalid setup
      window.__c13BadMoves=JSON.stringify(moveRecords);
      window._setupStartCfg={type:'sudden',baseSec:300,incrementSec:0,delaySec:0};
      if(typeof window._setupStartOverlay==='undefined'||!window._setupStartOverlay)_askSetupGameStart();
      const _ta=__c13Toasts.length;_confirmSetupGameStart();window.__c13BadToast=__c13Toasts.length>_ta;
      window.__c13AfterBad={
        setupMode:setupMode,moves:JSON.stringify(moveRecords),pending:isSetupStartPending(),
        clocks:gameClocks===__c13ClocksBefore,errors:(setupErrors||[]).length,
        overlay:window._setupStartOverlay
      };
    `);
    check(run(s,'__c13AfterBad.setupMode===true&&__c13AfterBad.moves===__c13BadMoves&&__c13AfterBad.pending===false'),'C1-3 confirming an invalid setup does not commit or leave setup');
    check(run(s,'__c13AfterBad.clocks===true&&__c13AfterBad.errors>0&&__c13AfterBad.overlay===null'),'C1-3 an invalid setup shows editor errors and starts no clock');
    // Valid position confirmed with a timed choice commits and starts the clock.
    run(s,`
      setupMode=true;gameState=initState();setupErrors=[];
      _setupFEN=generateFEN(gameState);
      window._setupStartCfg={type:'sudden',baseSec:300,incrementSec:2,delaySec:0};
      window._setupStartOverlay=document.createElement('div');
      _confirmSetupGameStart();
      window.__c13AfterOk={setupMode:setupMode,clocks:gameClocks&&gameClocks.type,base:gameClocks&&gameClocks.baseSec,inc:gameClocks&&gameClocks.incrementSec,pending:isSetupStartPending(),overlay:window._setupStartOverlay};
    `);
    check(run(s,'__c13AfterOk.setupMode===false&&__c13AfterOk.clocks==="sudden"&&__c13AfterOk.base===300&&__c13AfterOk.inc===2&&__c13AfterOk.pending===false'),'C1-3 confirming a valid setup commits the position and starts the chosen clock',run(s,'__c13AfterOk'));
  });

  await exercise('C1-4 continueFromReview uses record-prefix history and branch clocks',async s=>{
    run(s,`
      window.__mkToken=function(n){return {from:{row:n%8,col:1},to:{row:n%8,col:3},promotion:null,isCastling:false,notation:'m'+n};};
      window.__c14Setup=function(records,historySpec,k){
        reviewMode=true;reviewStep=records.length;moveRecords=records.slice();
        stateHistory=historySpec.map(function(h){return {state:initState(),selectedSquare:null,legalMvs:[],moveRecords:h.recs.slice(),lastMove:null,gameOver:null,clocks:h.clocks};});
        reviewStates=records.map(function(){return {state:initState(),lastMove:null};});
        reviewStates.push({state:initState(),lastMove:null});
        reviewBaseState=null;_preReviewSnapshot=null;gameOver=null;_gameOverStatusKey=null;
        window.__order=[];window.__restored=null;
        _teardownReviewSession=function(){reviewMode=false;};
        _deriveReviewBaseState=function(){return initState();};
        _invalidateCachesForUndoneMoves=function(){};
        _resetEvalState=function(){};
        requestEngineEval=function(){};
        doAIMove=function(){};
        gameClocks={type:'sudden',baseSec:120,white:{remainingSec:10,displayRemainingSec:10,lastMoveTimestamp:0},black:{remainingSec:10,displayRemainingSec:10,lastMoveTimestamp:0}};
        window.__origRestore=_restoreClocks;window.__origResume=_resumeGameClock;
        const _rd=__origRestore,_rs=__origResume;
        _restoreClocks=function(snap){__order.push('restore');__restored=snap;return _rd(snap);};
        _resumeGameClock=function(){__order.push('resume');return _rs();};
        window.__c14Result=continueFromReview(k);
      };
    `);
    run(s,`
      window._r0={type:'sudden',baseSec:120,white:{remainingSec:77,displayRemainingSec:76,lastMoveTimestamp:0},black:{remainingSec:88,displayRemainingSec:87,lastMoveTimestamp:0}};
      window._r1={type:'sudden',baseSec:120,white:{remainingSec:70,displayRemainingSec:70,lastMoveTimestamp:0},black:{remainingSec:88,displayRemainingSec:87,lastMoveTimestamp:0}};
      window._r2={type:'sudden',baseSec:120,white:{remainingSec:61,displayRemainingSec:61,lastMoveTimestamp:0},black:{remainingSec:80,displayRemainingSec:80,lastMoveTimestamp:0}};
      window._r3={type:'sudden',baseSec:120,white:{remainingSec:55,displayRemainingSec:55,lastMoveTimestamp:0},black:{remainingSec:74,displayRemainingSec:74,lastMoveTimestamp:0}};
    `);
    // White-first, normal history with clocks at the branch point (step 2).
    run(s,`
      window.__tks=[0,1,2,3].map(__mkToken);
      // v1.2.4 round-169 (#14/#32/#33/#38/#39): the handoff clock lives on the record itself.
      window.__tks[1].turnClocks=_r2;
      // v1.2.4 round-171 (#25): history clocks are deliberately different (999) from the
      //   branch record's turnClocks — the restored clock must come from the branch record.
      const _altHist=function(c){return {type:c.type,baseSec:c.baseSec,white:{remainingSec:999,displayRemainingSec:999,lastMoveTimestamp:0},black:{remainingSec:999,displayRemainingSec:999,lastMoveTimestamp:0}};};
      window.__c14Setup(__tks,[
        {recs:[],clocks:_altHist(_r0)},
        {recs:[__tks[0]],clocks:_altHist(_r1)},
        {recs:[__tks[0],__tks[1]],clocks:_altHist(_r2)},
        {recs:[__tks[0],__tks[1],__tks[2]],clocks:_altHist(_r3)}
      ],2);
      window.__c14A={result:__c14Result,moves:moveRecords.length,hist:stateHistory.length,histLens:stateHistory.map(function(h){return h.moveRecords.length;}),order:__order.slice(),snapId:__restored&&__restored.white.remainingSec,cw:gameClocks.white.remainingSec,cb:gameClocks.black.remainingSec,resumed:window._clockPauseStart===null};
    `);
    check(run(s,'__c14A.result===true&&__c14A.moves===2&&__c14A.hist===2&&JSON.stringify(__c14A.histLens)===JSON.stringify([0,1])'),'C1-4 white-first continuation truncates records and keeps the two pre-branch history entries',run(s,'__c14A'));
    check(run(s,'__c14A.snapId===61&&__c14A.cw===61&&JSON.stringify(__c14A.order)===JSON.stringify(["restore","resume"])'),'C1-4 the branch-point clock snapshot is restored before the clock is rebased',run(s,'__c14A'));
    check(run(s,'__c14A.cb===80'),'C1-4 both sides of the branch-point clock match the landing snapshot (white 61 / black 80)',run(s,'__c14A'));
    // Black-first [null] placeholder: history entries have records [null], [null,b0], ...
    run(s,`
      var b0=__mkToken(20),w0=__mkToken(21),b1=__mkToken(22),w1=__mkToken(23);
      window.__blackTks=[null,b0,w0,b1,w1];
      window.__blackTks[2].turnClocks=_r3;
      window.__c14Setup(__blackTks,[
        {recs:[null],clocks:_r1},
        {recs:[null,b0],clocks:_r2},
        {recs:[null,b0,w0],clocks:_r3}
      ],3);
      window.__c14B={result:__c14Result,moves:moveRecords.length,first:moveRecords[0],second:moveRecords[1]&&moveRecords[1].notation,hist:stateHistory.length,lens:stateHistory.map(function(h){return h.moveRecords.length;}),snap:__restored&&__restored.white.remainingSec};
    `);
    check(run(s,'__c14B.result===true&&__c14B.moves===3&&__c14B.first===null&&__c14B.second==="m20"&&__c14B.hist===2&&JSON.stringify(__c14B.lens)===JSON.stringify([1,2])'),'C1-4 black-first [null] placeholder keeps the matching prefix history instead of clearing it',run(s,'__c14B'));
    check(run(s,'__c14B.snap===55'),'C1-4 black-first continuation restores the exact step-3 clock snapshot',run(s,'__c14B'));
    // Out-of-order / corrupted history without an exact step-3 clock snapshot: a timed
    // continuation is blocked instead of reusing an earlier step's clocks.
    run(s,`
      var a=[0,1,2,3,4].map(__mkToken);
      const bad={from:{row:7,col:7},to:{row:5,col:5},promotion:null,isCastling:false,notation:'bad'};
      window.__c14Setup(a,[
        {recs:[],clocks:_r0},
        {recs:[bad],clocks:null},
        {recs:[a[0],a[1]],clocks:_r2},
        {recs:[a[0]],clocks:_r1}
      ],3);
      window.__c14C={result:__c14Result,moves:moveRecords.length,hist:stateHistory.length,lens:stateHistory.map(function(h){return h.moveRecords.length;}),order:__order.slice()};
    `);
    check(run(s,'__c14C.result===false&&__c14C.moves===5&&__c14C.hist===4&&JSON.stringify(__c14C.order)===JSON.stringify([])'),'C1-4 missing exact clock snapshot blocks timed continuation without mutating history',run(s,'__c14C'));
    // History missing step-0 entry entirely (untimed): synthetic fallback base is built.
    run(s,`
      var a2=[0,1,2].map(__mkToken);
      window.__c14Setup(a2,[],2);
      gameClocks={type:'off'};
      window.__c14D={result:continueFromReview(2),moves:moveRecords.length,hist:stateHistory.length,recs:stateHistory.length?stateHistory[0].moveRecords.map(function(x){return x&&x.notation;}):[]};
    `);
    check(run(s,'__c14D.result===true&&__c14D.moves===2&&__c14D.hist===1&&JSON.stringify(__c14D.recs)===JSON.stringify(["m0","m1"])'),'C1-4 an empty history still yields a safe base undo entry for the kept records',run(s,'__c14D'));
    // A recovery snapshot without a verified replayable baseline is not a continuation base.
    run(s,`
      var a3=[0,1].map(__mkToken);
      window.__c14Setup(a3,[],1);
      gameClocks={type:'off'};
      stateHistory=[{state:initState(),selectedSquare:null,legalMvs:[],moveRecords:[],lastMove:null,gameOver:null,clocks:null,recoveryBase:true}];
      window.__c14Toasts=[];
      showToast=function(m){window.__c14Toasts.push(String(m));};
      window.__c14E={result:continueFromReview(1),hist:stateHistory.length,moves:moveRecords.length,toasts:window.__c14Toasts.length};
    `);
    check(run(s,'__c14E.result===false&&__c14E.hist===1&&__c14E.moves===2&&__c14E.toasts===1'),'C1-4 synthetic recovery base refuses continuation and explains why',run(s,'__c14E'));
  });

  await exercise('C1-5/C1-6 save-then-continue forces variations and refreshes receipt snapshot at build',async s=>{
    run(s,`
      moveRecords=[{from:{row:6,col:4},to:{row:4,col:4},promotion:null,isCastling:false,notation:'e4',variations:[{san:'d5',varMoveNum:1,firstMoveIsWhite:false}]}];
      stateHistory=[{state:initState(),moveRecords:[]}];
      showVariations=false;
      window.__c15Captured=null;window.__c15Cont=0;
      AndroidBridge.openPGNExportFilePicker=function(pgn){window.__c15Captured=pgn;};
      _showPGNExportAnnotationDialog=function(cb){window.__c15AnnCb=cb;};
      _skipPGNSavePrompt=true;
      _pgnExportPendingAction=null;_pgnExportStaleTimer=0;
      _pendingActionAfterSave=function(){window.__c15Cont++;};
      _savePGNYes();
      // round-169 (#105): an earlier normal export's start+success receipts arrive
      //   before THIS annotation answer; they must not bind or settle the pending save.
      onPGNExportStarted('req-old-export');
      _pgnExportReceipt(true,'req-old-export');
      window.__c15Old={cont:__c15Cont,pending:!!_pgnExportPendingAction,id:_pgnExportPendingId,requested:_pgnExportPendingRequested,dialogOpen:!!window.__c15AnnCb};
      // AI moves while the annotation dialog is still open: append a second move.
      moveRecords.push({from:{row:1,col:4},to:{row:3,col:4},promotion:null,isCastling:false,notation:'e5',variations:[]});
      window.__c15BeforeCb={cont:__c15Cont,dialogOpen:!!window.__c15AnnCb,showVar:showVariations};
      __c15AnnCb(true);
    `);
    check(run(s,'__c15BeforeCb.cont===0&&__c15BeforeCb.dialogOpen===true&&__c15BeforeCb.showVar===false'),'C1-5/C1-6 the pending follow-up waits for the export and leaves showVariations off');
    check(run(s,'__c15Old.cont===0&&__c15Old.pending===true&&__c15Old.id===null&&__c15Old.requested===false&&__c15Old.dialogOpen===true'),'C1-5/C1-6 an older export start/success receipt cannot bind or settle the parked save',run(s,'__c15Old'));
    check(run(s,'!!__c15Captured&&__c15Captured.indexOf("e4")>=0&&__c15Captured.indexOf("d5")>=0&&showVariations===false'),'C1-5 save-then-continue PGN contains the variation without changing the global preference',run(s,'__c15Captured'));
    check(run(s,'__c15Captured.indexOf("e5")>=0'),'C1-6 a move played while the dialog is open is included in the built PGN');
    run(s,`
      onPGNExportStarted('req-c15');
      _pgnExportReceipt(true,'req-c15');
      window.__c15AfterReceipt=__c15Cont;
    `);
    check(run(s,'__c15AfterReceipt===1'),'C1-6 the refreshed snapshot accepts the export completed after the pre-build move (no false game-changed rejection)',run(s,'({cont:__c15AfterReceipt,pending:!!_pgnExportPendingAction})'));
    // A move AFTER construction must still reject the follow-up.
    run(s,`
      window.__c15Cont=0;
      moveRecords=[{from:{row:6,col:4},to:{row:4,col:4},promotion:null,isCastling:false,notation:'e4'}];
      _showPGNExportAnnotationDialog=function(cb){window.__c15AnnCb2=cb;};
      _pendingActionAfterSave=function(){window.__c15Cont++;};
      _savePGNYes();
      onPGNExportStarted('req-old-late');
      _pgnExportReceipt(true,'req-old-late');
      window.__c15Old2={runs:__c15Cont,pending:!!_pgnExportPendingAction,id:_pgnExportPendingId,requested:_pgnExportPendingRequested};
      __c15AnnCb2(true);
      moveRecords.push({from:{row:1,col:4},to:{row:3,col:4},promotion:null,isCastling:false,notation:'e5'});
      onPGNExportStarted('req-c15b');
      _pgnExportReceipt(true,'req-c15b');
      window.__c15Late=__c15Cont;
    `);
    check(run(s,'__c15Old2.runs===0&&__c15Old2.pending===true&&__c15Old2.id===null&&__c15Old2.requested===false'),'C1-6 an older export start/success receipt cannot bind or settle the parked save',run(s,'__c15Old2'));
    check(run(s,'__c15Late===0'),'C1-6 a move after PGN construction still rejects the follow-up (validation not relaxed)');
  });

  await exercise('C1-7 doAIMove respects _reviewExitResumeState at entry and delayed dispatch',async s=>{
    run(s,`
      __newGame();
      gameState.currentTurn='black';playerColor='white';reviewMode=false;setupMode=false;gameOver=null;
      isAIThinking=false;_aiRetryCount=0;_aiMoveRequestId=0;
      window.__dispatch=0;_requestStockfishMove=function(){window.__dispatch++;};
      window._reviewExitResumeState=gameState;
      window.__t0=__timers.size;
      __realDoAIMove();
      window.__c17Paused={thinking:isAIThinking,retry:_aiRetryCount,timersAdded:__timers.size-__t0,dispatch:__dispatch};
    `);
    check(run(s,'__c17Paused.thinking===false&&__c17Paused.retry===0&&__c17Paused.timersAdded===0&&__c17Paused.dispatch===0'),'C1-7 a paused old game never enters AI thinking, bumps retries or schedules a dispatch',run(s,'__c17Paused'));
    run(s,`
      window._reviewExitResumeState=null;
      __realDoAIMove();
      window.__c17TimerId=Array.from(__timers.entries()).filter(function(e){return e[1].ms===0;}).slice(-1)[0][0];
      window.__c17BeforeRun={thinking:isAIThinking,dispatch:__dispatch};
      _reviewExitResumeState=gameState; // pause arrives before the queued callback runs
      const _t=__timers.get(__c17TimerId);__timers.delete(__c17TimerId);_t.fn();
      window.__c17AfterPause={dispatch:__dispatch,thinking:isAIThinking};
    `);
    check(run(s,'__c17BeforeRun.thinking===true&&__c17BeforeRun.dispatch===0'),'C1-7 without the pause guard the normal path starts thinking');
    check(run(s,'__c17AfterPause.dispatch===0'),'C1-7 the delayed dispatch also refuses to run while the old game is paused');
    run(s,`
      _reviewExitResumeState=null;isAIThinking=false;_aiMoveRequestId=0;
      window.__dispatch=0;
      __realDoAIMove();
      const _t2=Array.from(__timers.entries()).filter(function(e){return e[1].ms===0;}).slice(-1)[0];
      __timers.delete(_t2[0]);_t2[1].fn();
      window.__c17Normal=__dispatch;
    `);
    check(run(s,'__c17Normal===1'),'C1-7 with no pause obligation the normal AI dispatch still runs');
  });

  await exercise('C2-2 completed steps are decoupled from LRU cache and counted in full',async s=>{
    run(s,`
      reviewMode=true;
      moveRecords=Array.from({length:2005},function(_,i){return {notation:'m'+i};});
      reviewStates=Array.from({length:2006},function(){return {state:initState()};});
      // Fake cache holding only 0..50 resident plus junk keys; records _mutGen supports memo invalidation.
      window.__cacheMap=new Map();for(let i=0;i<=50;i++)__cacheMap.set(i,{eval:0});
      // v1.2.4 round-171 (#24): junk keys in the resident cache must be ignored, not counted.
      __cacheMap.set(-1,{eval:0});__cacheMap.set(1.5,{eval:0});__cacheMap.set(2006,{eval:0});
      window.__cacheGen=0;
      window.__origCache=_reviewEvalCache;
      _reviewEvalCache={
        has:function(k){return __cacheMap.has(k);},
        keys:function(){return __cacheMap.keys();},
        get:function(k){return __cacheMap.get(k);},
        set:function(k,v){__cacheMap.set(k,v);},
        clear:function(){__cacheMap.clear();},
        _mutGen:function(){return __cacheGen;}
      };
      _reviewAnalyzeAllActive=false;_engineReady=false;
      reviewAnalyzeAll();
      window.__c22Start={setSize:_reviewBatchCompletedSteps?_reviewBatchCompletedSteps.size:-1,has0:_reviewBatchCompletedSteps.has(0),has50:_reviewBatchCompletedSteps.has(50),has51:_reviewBatchCompletedSteps.has(51),active:_reviewAnalyzeAllActive};
      _reviewAnalyzeAllActive=false;
      // Simulate the batch analyzing steps 51..2005, then the LRU evicting all but 100 entries.
      for(let i=51;i<=2005;i++)_markReviewBatchStepCompleted(i);
      __cacheMap.clear();for(let i=1906;i<=2005;i++)__cacheMap.set(i,{eval:0});__cacheGen++;
      window.__c22AfterEvict={count:_reviewAnalyzedCount(),done0:_batchStepDone(0),done2005:_batchStepDone(2005),next:_findNextUncachedBatchStep(-1,2005),cacheSize:__cacheMap.size};
      const _before=_reviewAnalyzedCount();
      _markReviewBatchStepCompleted(3); // already present: memo should stay valid but value stable
      _markReviewBatchStepCompleted(9999);_markReviewBatchStepCompleted(-1);_markReviewBatchStepCompleted(1.5);_markReviewBatchStepCompleted(NaN);
      window.__c22Invalid={before:_before,after:_reviewAnalyzedCount(),size:_reviewBatchCompletedSteps.size};
      window.__c22NewSetCount=(function(){_reviewBatchCompletedSteps=new Set([7]);return _reviewAnalyzedCount();})();
      _reviewEvalCache=__origCache;
    `);
    check(run(s,'__c22Start.setSize===51&&__c22Start.has0===true&&__c22Start.has50===true&&__c22Start.has51===false'),'C2-2 a new batch seeds the completed set from valid resident cache keys only',run(s,'__c22Start'));
    check(run(s,'__c22AfterEvict.count===2006&&__c22AfterEvict.done0===true&&__c22AfterEvict.done2005===true&&__c22AfterEvict.next===2006'),'C2-2 completed steps stay done after LRU eviction and the full count includes every analyzed step',run(s,'__c22AfterEvict'));
    check(run(s,'__c22Invalid.before===2006&&__c22Invalid.after===2006&&__c22Invalid.size===2006'),'C2-2 marking rejects invalid/out-of-range steps without corrupting the count',run(s,'__c22Invalid'));
    check(run(s,'__c22NewSetCount===101'),'C2-2 replacing the completed set invalidates the memoized count',run(s,'__c22NewSetCount'));
  });

  await exercise('C2-1 stats completeness bypass is per-call only (no leaked global)',async s=>{
    run(s,`
      __newGame();
      const _mv1=makeMv(gameState,{from:{row:6,col:4},to:{row:4,col:4},piece:gameState.board[6][4]});
      const _mv2=makeMv(_mv1,{from:{row:1,col:4},to:{row:3,col:4},piece:_mv1.board[1][4]});
      stateHistory=[{state:initState(),selectedSquare:null,legalMvs:[],moveRecords:[],lastMove:null,gameOver:null,clocks:null}];
      moveRecords=[{from:{row:6,col:4},to:{row:4,col:4},notation:'e4',san:'e4',color:'white'},{from:{row:1,col:4},to:{row:3,col:4},notation:'e5',san:'e5',color:'black'}];
      gameState=_mv2;reviewMode=true;reviewStates=[{state:initState(),lastMove:null},{state:_mv1,lastMove:null},{state:_mv2,lastMove:null}];
      _reviewEvalCache.clear();_reviewEvalCache.set(0,{kind:'eval',eval:20,wdlW:500,wdlD:0,wdlL:500});
      window.__c21Opened=0;window.__c21Analyze=0;
      AndroidBridge.openStatsPage=function(){__c21Opened++;};
      reviewAnalyzeAll=function(){__c21Analyze++;};
      showToast=function(){};
      window._pendingOpenStats=false;if(window._pendingOpenStatsTimer){clearTimeout(window._pendingOpenStatsTimer);window._pendingOpenStatsTimer=0;}
      openStatsPage();
      window.__c21Manual={opened:__c21Opened,pending:window._pendingOpenStats===true,analyze:__c21Analyze,legacyGlobal:typeof window._statsBatchCompleteBypass};
      if(window._pendingOpenStatsTimer){clearTimeout(window._pendingOpenStatsTimer);window._pendingOpenStatsTimer=0;}
      window._pendingOpenStats=false;
      openStatsPage(true);
      window.__c21Bypass={opened:__c21Opened,analyze:__c21Analyze,pending:!!window._pendingOpenStats};
      if(window._pendingOpenStatsTimer){clearTimeout(window._pendingOpenStatsTimer);window._pendingOpenStatsTimer=0;}
    `);
    check(run(s,'__c21Manual.opened===0&&__c21Manual.pending===true&&__c21Manual.analyze===0&&__c21Manual.legacyGlobal==="undefined"'),'C2-1 a manual stats open still runs the missing-step gate and no global bypass exists',run(s,'__c21Manual'));
    check(run(s,'__c21Bypass.opened===1&&__c21Bypass.analyze===0&&__c21Bypass.pending===false'),'C2-1 an explicit per-call bypass opens stats directly without triggering a batch',run(s,'__c21Bypass'));
    run(s,'if(window._pendingOpenStatsTimer){clearTimeout(window._pendingOpenStatsTimer);window._pendingOpenStatsTimer=0;}_pendingOpenStats=false;');
  });

  await exercise('C2-3 confirmed mate NAG aligns with mate sentinel',async s=>{
    run(s,`
      __newGame();_resetEvalState&&_resetEvalState();
      moveRecords=[{from:{row:6,col:4},to:{row:4,col:4},promotion:null,isCastling:false,notation:'e4'}];
      stateHistory=[{state:initState(),moveRecords:[]}];
      window.__c23Run=function(entries){
        _reviewEvalCache.clear();for(const [k,v] of entries)_reviewEvalCache.set(k,v);
        return _buildPGNString(false,true);
      };
      window.__edgeMate={kind:'mate',eval:0,mate:1,wdlW:1000,wdlD:0,wdlL:0};
      window.__termWin={kind:'terminal',eval:99999,mate:0,result:'1-0',mateConfirmed:true,wdlW:1000,wdlD:0,wdlL:0};
      window.__termLose={kind:'terminal',eval:-99999,mate:0,result:'0-1',mateConfirmed:true,wdlW:0,wdlD:0,wdlL:1000};
      window.__cpBrilliant={kind:'eval',eval:0,mate:0,wdlW:500,wdlD:0,wdlL:500};
      window.__c23a=__c23Run([[0,__edgeMate],[1,__termWin]]);
      window.__c23b=__c23Run([[0,__cpBrilliant],[1,__termWin]]);
    `);
    check(run(s,'__c23a.indexOf("$3")<0&&__c23a.indexOf("$4")<0'),'C2-3 a foreseen conversion mate (mate=1 → confirmed mate) is not mislabelled as a brilliant move',run(s,'__c23a'));
    check(run(s,'__c23b.indexOf("$3")>=0'),'C2-3 an ordinary-eval conversion into a confirmed mate is still tagged $3 (!!)',run(s,'__c23b'));
    run(s,`
      moveRecords=[{from:{row:6,col:4},to:{row:4,col:4},promotion:null,isCastling:false,notation:'e4'},{from:{row:1,col:4},to:{row:3,col:4},promotion:null,isCastling:false,notation:'e5'}];
      stateHistory=[{state:initState(),moveRecords:[]}];
      window.__c23c=__c23Run([[1,{kind:'mate',eval:0,mate:-1,wdlW:0,wdlD:0,wdlL:1000}],[2,__termLose]]);
      window.__c23d=__c23Run([[1,{kind:'eval',eval:100,wdlW:600,wdlD:0,wdlL:400}],[2,__termLose]]);
    `);
    check(run(s,'__c23c.indexOf("$3")<0&&__c23c.indexOf("$4")<0'),'C2-3 black foreseen conversion mate is not mislabelled',run(s,'__c23c'));
    check(run(s,'__c23d.indexOf("$3")>=0'),'C2-3 a Black conversion into a confirmed mate is still tagged $3 (!!)',run(s,'__c23d'));
  });

  await exercise('C3-3 missing engine clears pending restart timer',async s=>{
    run(s,`
      window.__cleared=[];window.__toasts=[];
      showToast=function(m){__toasts.push(String(m));};
      const _ct=clearTimeout;clearTimeout=function(id){__cleared.push(id);return _ct(id);};
      window._engineErrorRestartTimer=4242;
      window._engineUnavailable=false;
      onEngineError('engine_file_missing');
      window.__c33Missing={timer:window._engineErrorRestartTimer,cleared:__cleared.slice(),unavailable:window._engineUnavailable,ready:_engineReady,newTimers:Array.from(__timers.entries()).filter(function(e){return e[1].ms===1500;}).length};
    `);
    check(run(s,'__c33Missing.timer===null&&__c33Missing.cleared.indexOf(4242)>=0&&__c33Missing.unavailable===true&&__c33Missing.ready===false'),'C3-3 engine_file_missing clears the previously queued JS restart timer and marks the engine unavailable',run(s,'__c33Missing'));
    check(run(s,'__c33Missing.newTimers===0'),'C3-3 engine_file_missing schedules no new restart timer',run(s,'__c33Missing'));
    run(s,`
      window._engineErrorTimestamps=[];window.__cleared=[];
      onEngineError('engine_init_failed');
      window.__c33Normal={timer:window._engineErrorRestartTimer,timers:Array.from(__timers.entries()).filter(function(e){return e[1].ms===1500;}).length};
      if(window._engineErrorRestartTimer){clearTimeout(window._engineErrorRestartTimer);window._engineErrorRestartTimer=null;}
    `);
    check(run(s,'__c33Normal.timer!=null&&__c33Normal.timers===1'),'C3-3 a non-missing engine error still arms its normal restart timer',run(s,'__c33Normal'));
  });

  await exercise('D7 missing engine loading text, greyed entry points and persistent banner',async s=>{
    run(s,`
      window.__d7msgs=[];_updateLoadingStatus=function(msg){__d7msgs.push(String(msg));};
      window._engineUnavailable=false;window._engineErrorRestartTimer=null;
      onEngineError('engine_file_missing');
      window.__d7flag=window._engineUnavailable;
      window.__d7zh=__d7msgs.slice();
      _lang='en';window.__d7en=T('engine_file_missing');onEngineError('engine_file_missing');_lang='zh';
      window.__d7enRecorded=__d7msgs[__d7msgs.length-1];
      window.__d7hideTimer=!!window._loadingErrorHideTimer;
      if(window._loadingErrorHideTimer){clearTimeout(window._loadingErrorHideTimer);window._loadingErrorHideTimer=null;}
      window._engineUnavailable=true;
      window.__d7hdr=_renderHeader();
      window.__d7rv=_buildRvAnalyzeBtnHTML();
      window.__d7html=_buildRenderHTML(_computeRenderState()).h;
    `);
    check(run(s,'__d7flag===true'),'D7 engine_file_missing marks the engine unavailable');
    check(run(s,'__d7zh.length>=1&&__d7zh[0]===T("engine_file_missing")&&__d7zh[0].indexOf("未找到引擎文件")>=0&&__d7en.indexOf("Engine file not found")>=0&&__d7enRecorded===__d7en'),'D7 the loading page shows the localized engine_file_missing terminal text in zh and en',run(s,'({zh:__d7zh,en:__d7en,rec:__d7enRecorded})'));
    check(run(s,'__d7hideTimer===true'),'D7 the error loading state arms its fade-out (not "engine ready")');
    check(run(s,'(__d7hdr.match(/class="diff-b[^"]*"[^>]*disabled/g)||[]).length>=5&&__d7hdr.indexOf("cursor:not-allowed")>=0'),'D7 the difficulty selector is greyed and disabled while the engine is unavailable');
    check(run(s,'__d7rv.indexOf("review-analyze-btn")>=0&&__d7rv.indexOf(" disabled")>=0&&__d7rv.indexOf("opacity:.4")>=0'),'D7 the analyze-all button is disabled and greyed while the engine is unavailable',run(s,'__d7rv'));
    check(run(s,'__d7html.indexOf(T("engine_unavailable_banner"))>=0&&__d7html.indexOf("引擎文件缺失")>=0'),'D7 the board renders the persistent missing-engine notice');
  });

  await exercise('B2 empty engine settings shows loading state and refuses fake writes',async s=>{
    run(s,`
      AndroidBridge.getEngineSettings=function(){return null;};
      AndroidBridge.getEngineInfo=function(){return JSON.stringify({name:'Stockfish 19',author:'T'});};
      window.__writes=[];AndroidBridge.saveEngineSettings=function(){__writes.push('save');};
      openEngineConfig();
      window.__cB2a={show:showEngineConfig,settings:engineSettingsData,cached:_cachedMultiPV};
      engineConfigTab='settings';
      window.__cB2html=renderEngineConfig();
      window.__cB2Before=JSON.stringify(engineSettingsData);
      try{toggleLimitElo();setConfigElo(3000);_applyConfigElo();_commitEloInput({value:'3000'});}catch(e){window.__cB2err=String(e);}
      window.__cB2b={writes:__writes.slice(),settings:engineSettingsData,hash:JSON.stringify(engineSettingsData)};
    `);
    check(run(s,'__cB2a.show===true&&__cB2a.settings===null&&__cB2a.cached===1'),'B2 openEngineConfig keeps null settings and MultiPV 1 when native read fails',run(s,'__cB2a'));
    check(run(s,'__cB2html.indexOf(\'cfgEloInput\')<0&&__cB2html.indexOf("2800")<0&&__cB2html.indexOf("…")>=0'),'B2 the settings tab shows a loading state with no fabricated Elo controls',run(s,'__cB2html'));
    check(run(s,'typeof __cB2err==="undefined"&&__cB2b.writes.length===0&&__cB2b.settings===null&&__cB2b.hash===__cB2Before'),'B2 mutators refuse to write a fabricated Elo back to native',run(s,'__cB2b'));
  });

  await exercise('C3-4 settings import preserves uncommitted Elo draft after re-render',async s=>{
    run(s,`
      window.__eloNode={id:'cfgEloInput',value:'2500',focused:0,addEventListener:function(){}};
      document.getElementById=function(id){if(id==='cfgEloInput')return window.__eloNode;return null;};
      showEngineConfig=true;engineSettingsData={elo:2000,multiPV:2,autoConfig:false,threads:2,hash:128,moveOverhead:60};
      window.__hydrated=0;_hydrateStrengthFromNative=function(){window.__hydrated++;};
      _resetStrengthHydrated=function(){};
      renderInternal=function(){window.__eloNode.value='2222';};
      AndroidBridge.getEngineInfo=function(){return JSON.stringify({name:'Stockfish 19',author:'T'});};
      AndroidBridge.getEngineSettings=function(){return JSON.stringify({elo:2222,multiPV:2,autoConfig:false,threads:2,hash:128,moveOverhead:60});};
      showToast=function(){};
      onSettingsImported({success:true});
      window.__c34a={value:window.__eloNode.value,focused:window.__eloNode.focused,hydrated:window.__hydrated,engineElo:engineSettingsData&&engineSettingsData.elo};
    `);
    check(run(s,'__c34a.hydrated>=1&&__c34a.engineElo===2222&&__c34a.value==="2500"'),'C3-4 the uncommitted Elo draft survives the post-import rehydrate/re-render',run(s,'__c34a'));
    run(s,`
      window.__eloNode={id:'cfgEloInput',value:'2000',focused:0,addEventListener:function(){}};
      showEngineConfig=true;engineSettingsData={elo:2000,multiPV:2,autoConfig:false,threads:2,hash:128,moveOverhead:60};
      renderInternal=function(){window.__eloNode.value='2222';};
      AndroidBridge.getEngineSettings=function(){return JSON.stringify({elo:2222,multiPV:2,autoConfig:false,threads:2,hash:128,moveOverhead:60});};
      onSettingsImported({success:true});
      window.__c34b={value:window.__eloNode.value};
    `);
    check(run(s,'__c34b.value==="2222"'),'C3-4 merely focused field equal to old committed Elo is not restored over the imported value',run(s,'__c34b'));
  });

  await exercise('C1-8 stats import-back returns explicit boolean protocol',async s=>{
    run(s,`
      window.__imported=0;window.__toasts=[];showToast=function(m){__toasts.push(String(m));};
      importPGNAsync=function(p){window.__imported++;return Promise.resolve(true);};
      window._statsImportBackTakenReq=null;
      _pgnExportPendingAction=function(){}; // busy save slot
      window.__c18Busy=_showStatsImportBackPrompt('1. e4 *',10);
      window.__c18BusyTaken=window._statsImportBackTakenReq;
      _pgnExportPendingAction=null;_pgnExportStaleTimer=0;
      moveRecords=[];stateHistory=[{state:initState(),moveRecords:[]}];
      window.__c18Ok=_showStatsImportBackPrompt('1. e4 *',11);
      window.__c18Taken=window._statsImportBackTakenReq;
      window.__c18Dup=_showStatsImportBackPrompt('1. e4 *',11);
      window.__c18NoPgn=_showStatsImportBackPrompt('',12);
      window.__c18Counts={imported:__imported,taken:__c18Taken};
    `);
    check(run(s,'__c18Busy===false&&__c18BusyTaken===null'),'C1-8 a busy save slot returns false and does not mark the request taken',run(s,'({v:__c18Busy,t:__c18BusyTaken})'));
    check(run(s,'__c18Ok===true&&__c18Taken===11&&__c18Dup===true&&__c18Counts.imported===1'),'C1-8 a taken request returns true once and duplicate receipts stay true without re-import',run(s,'__c18Counts'));
    check(run(s,'__c18NoPgn===false'),'C1-8 an empty PGN returns false');
    // v1.2.4 round-167 (K89): --git-rev must read the Java from that SAME revision, not the worktree.
    const src=sourceAt('src/main/java/com/Regalia/MainActivity.java');
    run(s,`
      window.__origDialog=_r94ShowDialog;
      _r94ShowDialog=function(){return {id:'fake'};};
      window.__c18Handoff=_showStatsPgnHandoffPrompt('1. e4 *',20);
      window.__c18HandoffTaken=window._statsImportBackTakenReq;
      _r94ShowDialog=function(){return null;};
      _statsImportBackTakenReq=null;
      window.__c18HandoffNull=_showStatsPgnHandoffPrompt('1. e4 *',21);
      window.__c18HandoffNullTaken=window._statsImportBackTakenReq;
      _r94ShowDialog=window.__origDialog;
    `);
    check(run(s,'__c18Handoff===true&&__c18HandoffTaken===20&&__c18HandoffNull===false&&__c18HandoffNullTaken===null'),'C1-8 the handoff prompt returns true only when its dialog actually opened',run(s,'({h:__c18Handoff,t:__c18HandoffTaken,n:__c18HandoffNull,nt:__c18HandoffNullTaken})'));
    check(/return _t===true\?'ok':'not-taken'/.test(src)&&/return _h===true\?'deferred':'not-taken'/.test(src),'C1-8 Java only receives ok/deferred from a strict boolean true result');
  });

  await exercise('R165 P1 control-map/setup/undo/redo contracts',async s=>{
    // P1-03: control-map incremental signatures carry both side counts.
    run(s,`
      setupMode=false;playerColor='white';selectedSquare=null;legalMvs=[];legalSet=new Set();
      gameState=initState();
      window.__r165El={style:{},className:'',innerHTML:''};
      window.__r165Cm1=Array.from({length:8},function(){return Array(8).fill(null);});
      __r165Cm1[4][4]={white:[1,2],black:[]};
      window.__r165Cm2=Array.from({length:8},function(){return Array(8).fill(null);});
      __r165Cm2[4][4]={white:[1,2,3,4,5,6],black:[]};
      _updateSingleSq(__r165El,null,4,4,__r165Cm1,false,null,null);
      window.__r165Bg1=__r165El.style.background;window.__r165Sig1=__r165El._sig;
      _updateSingleSq(__r165El,null,4,4,__r165Cm2,false,null,null);
      window.__r165Bg2=__r165El.style.background;window.__r165Sig2=__r165El._sig;
    `);
    check(run(s,'__r165Bg1==="hsl(220,60%,45%)"&&__r165Bg2==="hsl(220,80%,39%)"&&__r165Sig1!==__r165Sig2'),
      'P1-03 a same-square control-count change rewrites the background',run(s,'({a:__r165Bg1,b:__r165Bg2,s1:__r165Sig1,s2:__r165Sig2})'));
    const uiSrc=sourceAt('src/main/assets/chess.src/ui.js');
    check((uiSrc.match(/white\.length\+'\.'\+.*black\.length/g)||[]).length>=2,
      'P1-03 both incremental signature sites encode white.length.black.length');
    // P1-04: setup markers do not resurrect from rights / enPassantTarget.
    run(s,`
      setupMode=true;
      window.__r165Marks=computeVisibleCastleMarks({setupCastleMarks:new Set(),castlingRights:{whiteKingside:true,whiteQueenside:true,blackKingside:true,blackQueenside:true},board:[],wk:{row:7,col:4},bk:{row:0,col:4}});
      window.__r165Ep=computeVisibleEpMark({setupEpMark:null,enPassantTarget:{row:5,col:0},board:Array.from({length:8},function(){return Array(8).fill(null);}),currentTurn:'black'});
      setupMode=false;
    `);
    check(run(s,'__r165Marks instanceof Set&&__r165Marks.size===0'),'P1-04 an empty setup castle mark set does not fall back to castling rights');
    check(run(s,'__r165Ep===null'),'P1-04 setupEpMark=null does not fall back to enPassantTarget');
    // P1-06: a new branch clears the redo stack.
    run(s,`
      __newGame();window.__aim=0;
      executeMove({row:6,col:4},{row:4,col:4});
      undoMove();
      executeMove({row:6,col:3},{row:5,col:3});
      window.__r165RedoLen=_redoStack.length;
      redoMove();
      window.__r165AfterRedo={redo:_redoStack.length,m:moveRecords.map(function(x){return x.notation;}),h:stateHistory.length};
    `);
    check(run(s,'__r165RedoLen===0&&__r165AfterRedo.redo===0&&__r165AfterRedo.m.join(" ")==="d3"&&__r165AfterRedo.h===2'),
      'P1-06 executeMove after undo clears _redoStack and redoMove is a no-op',run(s,'({len:__r165RedoLen,after:__r165AfterRedo})'));
    // P1-05: undo guards — white new game no-op; black opening AI e4 undo keeps baseline;
    // normal player undo still works; recovery base still protected.
    run(s,`
      // v1.2.4 round-167 (K90): count AI dispatches through the doAIMove() stub in load() —
      //   __aim was never written by anything and could never fail.
      __newGame();window.__aiBefore=__aiMoves;
      window.__r165WhiteBefore={h:stateHistory.length,m:moveRecords.length};
      undoMove();
      window.__r165WhiteAfter={h:stateHistory.length,m:moveRecords.length,redo:_redoStack.length,ai:__aiMoves-__aiBefore};
      dlgPlayerColor='black';dlgChess960=false;dlgChess960SPID=-1;dlgBookMoves=false;dlgOpeningId=null;
      dlgTimeControl={type:'off',baseSec:300,incrementSec:0,delaySec:0};_startGameImpl();
      window.__aiBefore=__aiMoves;executeMove({row:6,col:4},{row:4,col:4});
      window.__r165BlackBefore={h:stateHistory.length,m:moveRecords.length};
      undoMove();
      window.__r165BlackAfter={h:stateHistory.length,m:moveRecords.length,redo:_redoStack.length,ai:__aiMoves-__aiBefore};
    `);
    check(run(s,'__r165WhiteBefore.h===1&&__r165WhiteAfter.h===1&&__r165WhiteAfter.m===0&&__r165WhiteAfter.redo===0&&__r165WhiteAfter.ai===0'),
      'P1-05 a white new game undo is a no-op',run(s,'({b:__r165WhiteBefore,a:__r165WhiteAfter})'));
    check(run(s,'__r165BlackBefore.h===2&&__r165BlackAfter.h===1&&__r165BlackAfter.m===0&&__r165BlackAfter.redo===0&&__r165BlackAfter.ai===1'),
      'P1-05 black-opening AI move undo returns to baseline and restarts AI (no deadlock)',run(s,'({b:__r165BlackBefore,a:__r165BlackAfter})'));
    run(s,`
      playerColor='white';gameState=initState();stateHistory=[{state:cloneS(gameState),selectedSquare:null,legalMvs:[],moveRecords:[],lastMove:null,gameOver:null}];moveRecords=[];gameOver=null;_redoStack=[];window.__aim=0;
      executeMove({row:6,col:4},{row:4,col:4});undoMove();
      window.__r165NormalUndo={h:stateHistory.length,m:moveRecords.length,redo:_redoStack.length};
      stateHistory[0].recoveryBase=true;window.__recoveryUndoBefore=stateHistory.length;undoMove();
      window.__r165Recovery={h:stateHistory.length,redo:_redoStack.length};
    `);
    check(run(s,'__r165NormalUndo.h===1&&__r165NormalUndo.m===0&&__r165NormalUndo.redo===1'),'P1-05 a normal player undo still rewinds one move');
    check(run(s,'__r165Recovery.h===1&&__r165Recovery.redo===1'),'P1-05 a synthetic recoveryBase still blocks undo');
  });

  await exercise('R166 C06a/C07 runtime contracts',async s=>{
    const abSrc=sourceAt('src/main/assets/chess.src/ai-bridge.js');
    const glSrc=sourceAt('src/main/assets/chess.src/game-logic.js');
    const uiSrc=sourceAt('src/main/assets/chess.src/ui.js');
    check(abSrc.indexOf('let _batchWriteMode=false;')>=0&&abSrc.indexOf('let _batchWriteMode=false;')<abSrc.indexOf('let _reviewEvalCache=new function()'),
      'B11 batch-write binding is declared before the eval-cache constructor');
    check(glSrc.includes('const _needNewBeforeTimed=_needNewGameForEngine;')&&glSrc.includes('if(_needNewBeforeTimed){_needNewGameForEngine=false;try{AndroidBridge.engineGoNewGame'),
      'B13 timed-dispatch catch reads the pre-try need-new snapshot so engineGoNewGame fallback is reachable');
    check(uiSrc.includes('if(_olderLocalValid&&_lsRaw&&_lsRaw!==_persisted)_olderLocalRaw=_lsRaw;')&&!uiSrc.includes("localStorage.setItem('Regalia_recovery',_persisted)"),
      'CR15 a persisted recovery copy is not installed over an older local copy before restore');
    check(!glSrc.includes("aiThinkInfo=T('thinking');")&&!glSrc.includes("_aiBarInfo=T('thinking');"),
      'S-01 translated thinking placeholder is no longer persisted in aiThinkInfo/_aiBarInfo');
    run(s,`
      isAIThinking=true;aiThinkInfo='';_aiBarInfo='';_lang='zh';
      _updateAIThinkDisplay();
      window.__s01zh=(_aiBarInfo||'')+'|'+(typeof aiThinkInfo==='string'?aiThinkInfo:'');
      toggleLang();
      window.__s01en=(_aiBarInfo||'')+'|'+(typeof aiThinkInfo==='string'?aiThinkInfo:'');
    `);
    check(run(s,"__s01zh==='|'&&__s01en==='|'&&T('thinking')==='Thinking...'"),'S-01 placeholder state is language-neutral and render resolves the current language',run(s,'({zh:__s01zh,en:__s01en,t:T("thinking")})'));
    run(s,`
      _ecoSearchFocused=true;_ecoBlurTimer=0;
      document.activeElement={id:'other'};
      window.__s03=_saveScrollState().wasEcoFocused;
      document.activeElement={id:'ecoSearch'};
      window.__s03on=_saveScrollState().wasEcoFocused;
    `);
    check(run(s,'__s03===false&&__s03on===true'),'S-03 ECO focus restore requires activeElement to be ecoSearch');
    run(s,`
      window.__hintRenders=__renders;window.__hintCleared=false;
      gameOver='checkmate';isHintLoading=true;_hintBarInfo='stale';hintText='stale';
      onHintMove('e2e4');
      window.__hintAfter={loading:isHintLoading,bar:_hintBarInfo,hint:hintText,renders:__renders-__hintRenders};
      gameOver=null;
    `);
    check(run(s,"__hintAfter.loading===false&&__hintAfter.bar===''&&__hintAfter.hint===''"),'B16 a late hint after game over is discarded and clears loading state',run(s,'__hintAfter'));
    const sixtyNineInvalid='1. '+'zzz '.repeat(70)+'e4 '+'zzz '.repeat(930)+'*';
    check(run(s,'_pgnSkipLimit(1000)===100&&_pgnSkipLimit(50)===15'),'B17 precheck and parser share one consecutive-skip budget helper');
    check(run(s,'_pgnLooksParseable('+JSON.stringify(sixtyNineInvalid)+')===true'),
      'B17 a valid move after the old 64-probe boundary is accepted by the pre-check');
    check(run(s,"_pgnLooksParseable('1. e4 {unfinished')===true&&_pgnLooksParseable('{unfinished')===false"),
      'B17 normal precheck positives/negatives are unchanged');
    // v1.2.4 round-168 (B01): export ONLY encodes; the single decode lives at the import
    //   boundary (_pgnDecodeTagValue). A player-typed name with two backslashes survives
    //   import -> export -> import unchanged.
    const BSL=String.fromCharCode(92);
    const tagRaw='A'+BSL+BSL+'B';                       // player-typed A\\B (two backslashes)
    const tagOnce=run(s,'normalizeTagValue('+JSON.stringify(tagRaw)+')');
    check(tagOnce==='A'+BSL.repeat(4)+'B','B01 a player-typed A\\B (two backslashes) is exported with one escape layer (four backslashes)',tagOnce);
    check(run(s,'_pgnDecodeTagValue('+JSON.stringify(tagOnce)+')')===tagRaw,'B01 the import boundary decodes exactly the exported layer back to the player-typed name');
    const tagPgn='[White "'+tagOnce+'"]\n\n1. e4 *';
    run(s,'__newGame();importPGN('+JSON.stringify(tagPgn)+');');
    check(run(s,'playerWhite')===tagRaw,'B01 importPGN stores the decoded player-typed name, not the escaped PGN text',run(s,'playerWhite'));
    const tagAgain=String(run(s,'_buildPGNString(false,false)'));
    check(tagAgain.indexOf('[White "'+tagOnce+'"]')>=0,'B01 re-export writes the same one-layer escaped [White] tag');
    check(run(s,"window.__r166Dec=_recoveryDecodeState({hash:'bogus',board:initState().board,posCount:[['real-key',2]],repetitionUnknown:false});window.__r166DecKey=Array.from(__r166Dec.posCount.keys())[0];__r166DecKey==='real-key'&&__r166Dec.posCount.get('bogus')===undefined"),
      'C02 snapshot hash is not admitted into the repetition map');
    // v1.2.4 round-166 (C07/R-02): new header scanner must be byte-equivalent to the
    //   old anchored regex on every reported differential sample (incl. backslash-newline).
    s.__r166OldHeaderTags=function(text){
      const tags={};let i=0;const n=text.length;
      const tagRe=/^\[\s*([A-Za-z0-9_]+)\s+(?:"((?:[^"\\]|\\.)*)"\s*|(\S[^\[\]\n]*?))\s*\]/s;
      while(i<n){const c=text.charAt(i);
        if(/\s/.test(c)){i++;continue;}
        if(c==='{'){const e=text.indexOf('}',i+1);if(e<0)break;i=e+1;continue;}
        if(c===';'){const e=text.indexOf('\n',i+1);if(e<0)break;i=e+1;continue;}
        if(c!=='[')break;
        const m=tagRe.exec(text.slice(i));if(!m)break;
        const k=m[1].toLowerCase();
        if(!Object.prototype.hasOwnProperty.call(tags,k))tags[k]=m[2]!==undefined?m[2]:m[3].trim();
        i+=m[0].length;
      }
      return tags;
    };
    const hdrSamples=['[Event "line1\\\nline2"]\n[Site "x"]','[Event "A"]\n[Bad "x" trailing]','[Tag value with [bracket]]','[FEN "abc" ]','[WhiteElo 2400]','[Tag x\n]','[A "x\\\ny"]\n[Z 1]',' {c [X "y"]} [A "b"]','[A [x]\n[Site "B"]\n1. e4'];
    let hdrBad=0;
    for(const t of hdrSamples){
      const a=JSON.stringify(run(s,'_pgnHeaderTags('+JSON.stringify(t)+')'));
      const b=JSON.stringify(s.__r166OldHeaderTags(t));
      if(a!==b)hdrBad++;
    }
    check(hdrBad===0,'R-02 header scanner matches the old regex on every differential sample (continuation, trailing junk, bracket, trim)',hdrBad);
    check(JSON.stringify(run(s,'_pgnHeaderTags(\'[A [x]\\n[Site "B"]\\n1. e4\')'))==='{"a":"[x","site":"B"}',
      'R-02 unquoted value may START with [ (leading \\S allows it) and later tags still parse');
    const longHdrSmall='[A '.repeat(2500);
    const longHdr='[A '.repeat(5000);
    const hdrOut=run(s,'_pgnHeaderTags('+JSON.stringify(longHdr)+')');
    const hdrWorkA=scanWork(s,'_pgnHeaderTags',longHdrSmall).work,hdrWorkB=scanWork(s,'_pgnHeaderTags',longHdr).work;
    check(hdrWorkA>0&&hdrWorkB<=hdrWorkA*3+200&&Object.keys(hdrOut).length===0,'R-02 16k malformed header input stays linear (scan work) and yields no tags',{a:hdrWorkA,b:hdrWorkB});
    check(run(s,"_spaceAfterMoveNumDots('1...a')==='1... a'&&_spaceAfterMoveNumDots('12..b')==='12.. b'&&_spaceAfterMoveNumDots('1... ') === '1... '&&_spaceAfterMoveNumDots('x1..Z')==='x1.. Z'"),
      'R-03 move-number spacing keeps the old regex semantics');
    const bigMove='1'.repeat(16000)+'.'.repeat(100)+'a';
    const bigMoveHalf='1'.repeat(8000)+'.'.repeat(100)+'a';
    const mvOut=run(s,'_spaceAfterMoveNumDots('+JSON.stringify(bigMove)+')');
    const mvWorkA=scanWork(s,'_spaceAfterMoveNumDots',bigMoveHalf).work,mvWorkB=scanWork(s,'_spaceAfterMoveNumDots',bigMove).work;
    check(mvWorkA>0&&mvWorkB<=mvWorkA*3+200&&mvOut.indexOf('a')===bigMove.length&&mvOut.charAt(mvOut.length-2)===' ','R-03 16k-digit move number stays linear (scan work) and inserts one space',{a:mvWorkA,b:mvWorkB});
    // B17 dual entry: the 69-invalid-token sample imports through BOTH the file callback
    //   and the paste entry, not just through _pgnLooksParseable.
    run(s,`
      __newGame();
      window.__r166FileImports=[];window.__r166Toasts=[];
      showToast=function(t){__r166Toasts.push(t);};
      importPGNAsync=function(t){__r166FileImports.push(t);return Promise.resolve(true);};
      setPgnFileRequestActive('r166');
      onPGNFileRead(${JSON.stringify(sixtyNineInvalid)},'r166');
    `);
    check(run(s,'__r166FileImports.length===1&&__r166FileImports[0].indexOf("zzz")>=0'),
      'B17 file entry accepts a move after the old 64-probe boundary');
    run(s,'__newGame();importPGN('+JSON.stringify(sixtyNineInvalid)+');');
    check(run(s,'moveRecords.length>0'),'B17 paste entry imports the same sample that passed the pre-check');
    check(uiSrc.includes('_pgnCacheOpInProgress=true;')&&uiSrc.includes('_reviewBatchCompletedSteps=null;')&&uiSrc.includes('cancelPGNImport()'),
      'B19/CR#05/#12 review branch and analyze-first re-entry guards are present');
  });

  await exercise('R166 C06b/C06a behavior contracts (B13/B18/B19)',async s=>{
    // B13: timed engineGo throws before dispatch; the pre-try need-new snapshot makes
    // the 3-arg engineGoNewGame fallback reachable (old code checked the cleared flag).
    run(s,`
      __newGame();
      gameState.currentTurn='black';playerColor='white';gameOver=null;setupMode=false;reviewMode=false;
      isAIThinking=false;_aiRetryCount=0;gameOver=null;
      gameClocks={type:'fischer',baseSec:300,incrementSec:0,delaySec:0,white:{remainingSec:300,displayRemainingSec:300,lastMoveTimestamp:performance.now()},black:{remainingSec:300,displayRemainingSec:300,lastMoveTimestamp:performance.now()}};
      AndroidBridge.isEngineReady=function(){return true;};
      AndroidBridge.engineGoTimed=function(){throw new Error('timed fixture');};
      window.__fallbackNew=0;window.__fallbackPlain=0;
      AndroidBridge.engineGoNewGame=function(){window.__fallbackNew++;};
      AndroidBridge.engineGo=function(){window.__fallbackPlain++;};
      showToast=function(){};
      _needNewGameForEngine=true;
      __realDoAIMove();
      window.__q0=Array.from(__timers.entries()).filter(function(x){return x[1].ms===0;}).slice(-1)[0][0];
      __timers.get(__q0).fn();
      window.__b13={newGame:__fallbackNew,plain:__fallbackPlain,clocks:gameClocks&&gameClocks.type};
    `);
    check(run(s,'__b13.newGame===1&&__b13.plain===0'),'B13 timed-dispatch catch reaches the engineGoNewGame fallback via the pre-try snapshot',run(s,'__b13'));

    // B18 JS: newer pick wins, older late read/failure cannot overwrite or toast.
    run(s,`
      __newGame();
      window.__imports=0;window.__started=[];window.__texts=[];window.__toasts=[];
      importPGNAsync=function(t){__imports++;__texts.push(t);return Promise.resolve(true);};
      showToast=function(t){__toasts.push(t);};
      AndroidBridge.openPGNFilePicker=function(id){__started.push(id);return true;};
      importPGNFile();window.__a=__started[0];
      importPGNFile();window.__b=__started[1];
      onPGNFileRead('[Event "A"]\\n\\n1. e4 *',__a);
      onPGNFileRead('[Event "B"]\\n\\n1. d4 *',__b);
      window.__afterB={imports:__imports,texts:__texts.slice()};
      onPGNFileRead('[Event "A-late"]\\n\\n1. c4 *',__a);
      onPGNFileReadFailed(__a);
      window.__afterLate={imports:__imports,texts:__texts.slice(),toasts:__toasts.slice()};
      // v1.2.4 round-167 (K91): C must be a real bridge request of its own — __started[2]
      //   was undefined, so this exercised the legacy id-less path instead.
      importPGNFile();window.__c=__started[2];
      window.__cActiveBefore=_pgnFileRequestActive;
      onPGNFileReadFailed(__c);
      window.__afterCurrentFail={toasts:__toasts.slice(),started:__started.slice(),c:__c,before:__cActiveBefore};
    `);
    check(run(s,"__afterB.imports===1&&__afterB.texts.length===1&&__afterB.texts[0].indexOf('B')>=0"),
      'B18 JS two consecutive picks: the newer file wins',run(s,'__afterB'));
    check(run(s,'__afterLate.imports===1&&__afterLate.toasts.length===0'),
      'B18 JS late old read/failure cannot replace the newer import or overwrite feedback',run(s,'__afterLate'));
    check(run(s,'__afterCurrentFail.toasts.length===1&&__afterCurrentFail.started.length===3&&__afterCurrentFail.c===__afterCurrentFail.started[2]&&__afterCurrentFail.c===__afterCurrentFail.before&&__afterCurrentFail.c!==__a&&__afterCurrentFail.c!==__b'),
      'B18 JS a failure for the active request still notifies the user',run(s,'__afterCurrentFail'));

    // B19: while an analyze-first save is pending, save/import re-entry is rejected;
    // the queued post-batch save runs once, saves its own name and releases the guard.
    run(s,`
      __newGame();
      moveRecords=[{from:{row:6,col:4},to:{row:4,col:4},promotion:null,isCastling:false,notation:'e4',time:null}];
      _cachedOriginalPGN='';_reviewEvalCache={size:0,has:function(){return false;},peek:function(){return null;},keys:function(){return [];}};
      _buildPGNString=function(){return '[Event "T"]\\n\\n1. e4 *';};
      window.__saved=[];window.__saves=0;
      AndroidBridge.savePGNCache=function(name,pgn){__saves++;__saved.push({name:name,pgn:pgn});return true;};
      _refreshPGNCacheList=function(){};
      window.__toastLog=[];showToast=function(t){__toastLog.push(t);};
      window.__promptCalls=0;prompt=function(){__promptCalls++;return 'nope';};
      _pendingPGNCacheSave={name:'batch1',includeAnn:false};
      _pgnCacheOpInProgress=true;
      _pgnCacheSaveCurrent();
      _pgnCacheImport('other');
      window.__b19guard={prompts:__promptCalls,busy:_pgnCacheOpInProgress,pending:!!_pendingPGNCacheSave,saves:__saves};
      _triggerPendingPostBatchActions(_pendingPGNCacheSave,false);
      _pendingPGNCacheSave=null;
      window.__pendingTimer=Array.from(__timers.entries()).filter(function(x){return x[1].ms===150;}).slice(-1)[0][0];
      const pt=__timers.get(__pendingTimer);__timers.delete(__pendingTimer);pt.fn();
      window.__b19after={saves:__saves,saved:__saved.map(function(x){return x.name;}),busy:_pgnCacheOpInProgress};
    `);
    check(run(s,'__b19guard.prompts===0&&__b19guard.busy===true&&__b19guard.pending===true&&__b19guard.saves===0'),
      'B19 a source-guarded second save/import during analyze-first is rejected without touching pending state',run(s,'__b19guard'));
    check(run(s,'__b19after.saves===1&&__b19after.saved[0]==="batch1"&&__b19after.busy===false'),
      'B19 the queued post-batch save runs once for its own name and releases the guard',run(s,'__b19after'));

    // B19 acceptance (round-166): if reviewAnalyzeAll throws synchronously from
    // the analyze-first button, the catch must release _pgnCacheOpInProgress;
    // otherwise every later PGN-cache operation is blocked forever.
    run(s,`
      (function(){
        function mk(tag){
          return {tagName:String(tag||'').toUpperCase(),children:[],style:{},onclick:null,
            appendChild:function(c){this.children.push(c);c.parentNode=this;return c;},
            setAttribute:function(){},addEventListener:function(){},
            remove:function(){if(this.parentNode){var a=this.parentNode.children,i=a.indexOf(this);if(i>=0)a.splice(i,1);}}};
        }
        var realCreate=document.createElement.bind(document);
        document.createElement=function(tag){return mk(tag);};
        var realBodyAppend=document.body.appendChild.bind(document.body);
        document.body.appendChild=function(el){window.__b19dlgOverlay=el;};
        window.__b19crashToast=[];showToast=function(t){__b19crashToast.push(t);};
        window.__b19origAnalyze=reviewAnalyzeAll;
        reviewAnalyzeAll=function(){throw new Error('B19 synchronous analyze throw');};
        _pendingPGNCacheSave=null;_pgnCacheOpInProgress=false;
        _pgnCacheShowPartialEvalDialog('batch-crash',false,10,0);
        var btns=[],stack=[window.__b19dlgOverlay];
        while(stack.length){var n=stack.pop();if(!n)continue;if(n.tagName==='BUTTON')btns.push(n);if(n.children&&n.children.length)for(var i=0;i<n.children.length;i++)stack.push(n.children[i]);}
        var target=null;
        for(var bi=0;bi<btns.length;bi++){if(btns[bi].textContent===T('pgn_cache_partial_eval_analyze_first'))target=btns[bi];}
        if(target)target.onclick();
        window.__b19crash={buttons:btns.length,target:!!target,busy:_pgnCacheOpInProgress,pending:!!_pendingPGNCacheSave,toasts:__b19crashToast.slice()};
        reviewAnalyzeAll=window.__b19origAnalyze;
        document.createElement=realCreate;document.body.appendChild=realBodyAppend;
        window.__b19nextSaves=0;
        AndroidBridge.savePGNCache=function(name,pgn){__b19nextSaves++;return true;};
        _pgnCacheSaveCurrentImpl_SkipCoverageCheck('after-crash',false);
        window.__b19next={saves:__b19nextSaves,busy:_pgnCacheOpInProgress};
      })();
    `);
    check(run(s,'__b19crash.buttons===3&&__b19crash.target===true&&__b19crash.busy===false&&__b19crash.pending===false&&__b19crash.toasts.length===2&&__b19crash.toasts[1]===T(\'pgn_cache_save_failed\')'),
      'B19 a synchronous analyze-first failure releases the guard and clears the pending save',run(s,'__b19crash'));
    check(run(s,'__b19next.saves===1&&__b19next.busy===false'),
      'B19 the next PGN-cache save is accepted after the analyze-first failure',run(s,'__b19next'));
  });

  await exercise('R166 CR#07/CR#01 receipt and cancellation behavior contracts',async s=>{
    // CR#12: leaving review clears the completed-step set of the batch.
    run(s,`_reviewBatchCompletedSteps=new Set([1,2]);_teardownReviewSession();window.__c12=String(_reviewBatchCompletedSteps);`);
    check(run(s,'__c12===\'null\''),'CR#12 tearing down the review session clears _reviewBatchCompletedSteps');
    // CR#05: committing a new review branch cancels any pending PGN import first.
    run(s,`
      __newGame();
      reviewMode=true;reviewStep=2;moveRecords=[{from:{row:6,col:4},to:{row:4,col:4},notation:'e4',isCastling:false,promotion:null},{from:{row:1,col:4},to:{row:3,col:4},notation:'e5',isCastling:false,promotion:null}];
      reviewStates=[{state:initState(),lastMove:null},{state:initState(),lastMove:null},{state:initState(),lastMove:null}];
      stateHistory=[{state:initState(),selectedSquare:null,legalMvs:[],moveRecords:[],lastMove:null,gameOver:null,clocks:null}];
      gameClocks=null;render=function(){};requestEngineEval=function(){};doAIMove=function(){};
      _teardownReviewSession=function(){reviewMode=false;};_deriveReviewBaseState=function(){return initState();};
      _invalidateCachesForUndoneMoves=function(){};_resetEvalState=function(){};
      window.__c05Cancel=0;cancelPGNImport=function(){window.__c05Cancel++;};
      window.__c05Result=continueFromReview(1);
    `);
    check(run(s,'__c05Result===true&&__c05Cancel===1'),'CR#05 continueFromReview cancels the pending PGN import before replacing state',run(s,'({r:__c05Result,c:__c05Cancel})'));

    // CR#07: the save-then-continue receipt rejects truncated clock/time/annotation data
    // and a clock/time/eval source that changed after the PGN was constructed.
    run(s,`
      __newGame();
      window.__c7Runs=0;
      showToast=function(){};
      _showPGNExportAnnotationDialog=function(cb){window.__c7AnnCb=cb;};
      AndroidBridge.openPGNExportFilePicker=function(pgn){window.__c7Pgn=pgn;};
      _skipPGNSavePrompt=true;_pgnExportPendingAction=null;_pgnExportStaleTimer=0;
      window.__c7MakeMoves=function(){moveRecords=[{from:{row:6,col:4},to:{row:4,col:4},notation:'e4',isCastling:false,promotion:null,time:null,clockSec:300}];};
      window.__c7Clocks=function(){gameClocks={type:'fischer',baseSec:300,incrementSec:0,delaySec:0,white:{remainingSec:250,displayRemainingSec:250,lastMoveTimestamp:performance.now()},black:{remainingSec:300,displayRemainingSec:300,lastMoveTimestamp:performance.now()}};};
      window.__c7Eval={size:1,keys:function(){return [1];},peek:function(){return {eval:50,mate:0};},has:function(){return true;},clear:function(){this.size=0;},set:function(){},delete:function(){},get:function(){return null;}};
      window.__c7Run=function(pgn,init){
        __c7MakeMoves();__c7Clocks();_reviewEvalCache=__c7Eval;
        // v1.2.4 round-167 (K92/K93): each case configures its own clocks / move time /
        //   eval source AFTER the defaults, instead of mutating state the helper resets.
        if(typeof init==='function')init();
        _buildPGNString=function(){return pgn;};
        __c7Runs=0;_pendingActionAfterSave=function(){__c7Runs++;};
        _savePGNYes();__c7AnnCb(true);
        onPGNExportStarted('req-c7');_pgnExportReceipt(true,'req-c7');
        return {runs:__c7Runs,pending:!!_pgnExportPendingAction,built:window.__c7Pgn,
                timed:!!gameClocks,time:(moveRecords[0]||{}).time||null};
      };
      window.__c7Good=__c7Run('[Event "T"]\\n[%clk 0:05:00]\\n1. e4 {[%clk 0:05:00] [%eval 0.50]} *');
      window.__c7NoClk=__c7Run('[Event "T"]\\n1. e4 {[%eval 0.50]} *');
      window.__c7NoEmt=__c7Run('[Event "T"]\\n1. e4 {[%eval 0.50]} *',function(){gameClocks=null;moveRecords[0].time='3.0';});
      window.__c7NoEval=__c7Run('[Event "T"]\\n1. e4 {[%clk 0:05:00]} *');
      // source change between build and receipt: mutate clockSec after construction
      __c7MakeMoves();__c7Clocks();_reviewEvalCache=__c7Eval;
      _buildPGNString=function(){return '[Event "T"]\\n1. e4 {[%clk 0:05:00] [%eval 0.50]} *';};
      __c7Runs=0;_pendingActionAfterSave=function(){__c7Runs++;};
      _savePGNYes();__c7AnnCb(true);onPGNExportStarted('req-c7e');
      moveRecords[0].clockSec=250;_pgnExportReceipt(true,'req-c7e');
      window.__c7Changed={runs:__c7Runs,pending:!!_pgnExportPendingAction};
      // round-169 (#104): eval-cache-only change between build and receipt
      //   (moves, clocks and request id stay identical).
      __c7MakeMoves();__c7Clocks();
      window.__c7EvalMutable={val:{eval:50,mate:0},size:1,keys:function(){return [1];},
        peek:function(){return __c7EvalMutable.val;},has:function(){return true;},
        clear:function(){this.size=0;},set:function(){},delete:function(){},get:function(){return null;}};
      _reviewEvalCache=__c7EvalMutable;
      _buildPGNString=function(){return '[Event "T"]\\n1. e4 {[%clk 0:05:00] [%eval 0.50]} *';};
      __c7Runs=0;_pendingActionAfterSave=function(){__c7Runs++;};
      _savePGNYes();__c7AnnCb(true);onPGNExportStarted('req-c7eval');
      __c7EvalMutable.val={eval:80,mate:0};
      _pgnExportReceipt(true,'req-c7eval');
      window.__c7EvalChanged={runs:__c7Runs,pending:!!_pgnExportPendingAction};
      // unchanged-eval control with the same fixture
      __c7MakeMoves();__c7Clocks();__c7EvalMutable.val={eval:50,mate:0};
      _reviewEvalCache=__c7EvalMutable;
      __c7Runs=0;_pendingActionAfterSave=function(){__c7Runs++;};
      _savePGNYes();__c7AnnCb(true);onPGNExportStarted('req-c7eval-ok');
      _pgnExportReceipt(true,'req-c7eval-ok');
      window.__c7EvalSame={runs:__c7Runs,pending:!!_pgnExportPendingAction};
    `);
    check(run(s,'__c7Good.runs===1&&__c7Good.pending===false'),'CR#07 a complete timed PGN with clocks/eval annotations is accepted by the receipt',run(s,'__c7Good'));
    check(run(s,'__c7NoClk.runs===0&&__c7NoClk.pending===false'),'CR#07 a PGN truncated of [%clk] data fails the receipt and cancels the follow-up',run(s,'__c7NoClk'));
    check(run(s,'__c7NoEmt.runs===0&&__c7NoEmt.pending===false&&__c7NoEmt.timed===false&&__c7NoEmt.time===\'3.0\''),'CR#07 an untimed PGN truncated of [%emt] data fails the receipt',run(s,'__c7NoEmt'));
    check(run(s,'__c7NoEval.runs===0&&__c7NoEval.pending===false&&__c7NoEval.timed===true'),'CR#07 a PGN truncated of [%eval] annotations fails the receipt',run(s,'__c7NoEval'));
    check(run(s,'__c7Changed.runs===0&&__c7Changed.pending===false'),'CR#07 changing the clock/time source after construction fails the receipt',run(s,'__c7Changed'));
    check(run(s,'__c7EvalChanged.runs===0&&__c7EvalChanged.pending===false'),'CR#07 changing only the eval cache after construction fails the receipt',run(s,'__c7EvalChanged'));
    check(run(s,'__c7EvalSame.runs===1&&__c7EvalSame.pending===false'),'CR#07 an unchanged eval cache still accepts the follow-up exactly once',run(s,'__c7EvalSame'));

    // CR#01: cancel receipts settle the page attempt / pending save immediately.
    run(s,`
      window.__setToasts=[];showToast=function(t){__setToasts.push(t);};
      window.__origBridgeCall=_bridgeCall;
      _bridgeCall=function(fn){fn({exportSettings:function(){return 'engine.threads=1';},openExportFilePicker:function(){}});};
      exportEngineSettings();
      _bridgeCall=window.__origBridgeCall;
      onSettingsExportStarted('setcr1');
      window.__setStart={awaiting:_settingsExportAwaitingStart.length,map:Object.keys(_settingsExportAttempts).length};
      onSettingsExportCancelled('setcr1');
      window.__setAfter={awaiting:_settingsExportAwaitingStart.length,map:Object.keys(_settingsExportAttempts).length};
    `);
    check(run(s,'__setStart.map===1&&__setAfter.map===0&&__setAfter.awaiting===0'),
      'CR#01 settings export cancel releases its request slot immediately',run(s,'({start:__setStart,after:__setAfter})'));
    run(s,`
      __newGame();
      _showPGNExportAnnotationDialog=function(cb){window.__c1AnnCb=cb;};
      AndroidBridge.openPGNExportFilePicker=function(pgn){window.__c1Pgn=pgn;};
      _buildPGNString=function(){return '[Event "T"]\\n\\n1. e4 *';};
      _skipPGNSavePrompt=true;_pgnExportPendingAction=null;_pgnExportStaleTimer=0;
      window.__c1Runs=0;_pendingActionAfterSave=function(){__c1Runs++;};
      _savePGNYes();
      onPGNExportStarted('pgncr-old');
      _pgnExportReceipt(true,'pgncr-old');
      window.__c1Old={runs:__c1Runs,pending:!!_pgnExportPendingAction,id:_pgnExportPendingId,requested:_pgnExportPendingRequested,dialogOpen:!!window.__c1AnnCb};
      __c1AnnCb(true);
      onPGNExportStarted('pgncr1');
      onPGNExportCancelled('pgncr1');
      window.__c1AfterCancel={runs:__c1Runs,pending:!!_pgnExportPendingAction,timer:_pgnExportPendingTimer};
    `);
    check(run(s,'__c1Old.runs===0&&__c1Old.pending===true&&__c1Old.id===null&&__c1Old.requested===false&&__c1Old.dialogOpen===true'),'CR#01 an older export start/success receipt cannot bind or settle the parked save during annotation selection',run(s,'__c1Old'));
    check(run(s,'__c1AfterCancel.runs===0&&__c1AfterCancel.pending===false&&__c1AfterCancel.timer===0'),
      'CR#01 PGN export cancel settles the parked save immediately without running the follow-up',run(s,'__c1AfterCancel'));
  });

  await exercise('PGN header tag edge contracts',async s=>{
    const samples={
      unclosed:'[Event "unterminated\n1. e4 *',
      unclosedThenTag:'[Event "unterminated\n[Site "ok"]\n1. e4 *',
      semicolon:'; [Event "Fake"]\n[Event "Real"]\n[Site "S"]\n1. e4 *',
      duplicate:'[Event "A"]\n[Event "B"]\n1. e4 *',
      escaped:'[Event "a\\"b\\\\c"]\n1. e4 *'
    };
    const raw='a"b\\c';
    const encodedExpected='a\\"b\\\\c';
    run(s,`
      window.__r170Samples=${JSON.stringify(samples)};
      window.__r170Raw=${JSON.stringify(raw)};
      window.__r170EncExpected=${JSON.stringify(encodedExpected)};
      window.__r170Hdr={};
      for(const k in __r170Samples)__r170Hdr[k]=_pgnHeaderTags(__r170Samples[k]);
      __r170Hdr.decoded=_pgnDecodeTagValue(__r170Hdr.escaped.event);
      __r170Hdr.encoded=normalizeTagValue(__r170Raw);
    `);
    check(run(s,'Object.keys(__r170Hdr.unclosed).length===0&&Object.keys(__r170Hdr.unclosedThenTag).length===0'),
      'an unclosed quoted tag line is rejected and does not leak later tags',run(s,'__r170Hdr.unclosedThenTag'));
    check(run(s,'__r170Hdr.semicolon.event==="Real"&&__r170Hdr.semicolon.site==="S"'),
      'a ; comment line before the tag section is skipped whole',run(s,'__r170Hdr.semicolon'));
    check(run(s,'__r170Hdr.duplicate.event==="A"'),
      'duplicate tag names keep the first value',run(s,'__r170Hdr.duplicate'));
    check(run(s,'__r170Hdr.decoded===__r170Raw&&__r170Hdr.encoded===__r170EncExpected'),
      'tag values decode both \\" and \\\\ on import and encode both on export',run(s,'({d:__r170Hdr.decoded,e:__r170Hdr.encoded})'));
  });

  await exercise('recovery keeps an older local snapshot until a newer native restore succeeds',async s=>{
    run(s,`
      gameState=cloneS(initState());moveRecords=[];stateHistory=[];_redoStack=[];
      setupMode=false;reviewMode=false;gameOver=null;_gameOverStatusKey=null;playerColor='white';aiLevel=3;
      executeMove({row:6,col:4},{row:4,col:4});
      window.__r170Snap=JSON.parse(JSON.stringify(_recoveryBuildSnapshot()));
    `);
    const now=Date.now();
    run(s,`
      window.__r170Older=JSON.stringify(Object.assign({},__r170Snap,{timestamp:${now-60000}}));
      window.__r170Newer=JSON.stringify(Object.assign({},__r170Snap,{timestamp:${now-1000}}));
    `);
    const older=run(s,'__r170Older'),newer=run(s,'__r170Newer');
    const seeded=function(){
      const s2=H.makeSandbox();
      let seq=0;const timers=new Map();
      s2.setTimeout=(fn,ms)=>{const id=++seq;timers.set(id,{fn,ms});return id;};
      s2.clearTimeout=id=>timers.delete(id);
      s2.setInterval=(fn,ms)=>{const id=++seq;timers.set(id,{fn,ms,interval:true});return id;};
      s2.clearInterval=id=>timers.delete(id);
      s2.requestAnimationFrame=s2.setTimeout;s2.cancelAnimationFrame=s2.clearTimeout;
      s2.localStorage.setItem('Regalia_recovery',older);
      const persisted={get:0,set:0,remove:0};
      s2.__persisted=persisted;
      s2.AndroidBridge.persistentGet=function(){persisted.get++;return newer;};
      s2.AndroidBridge.persistentSet=function(){persisted.set++;};
      s2.AndroidBridge.persistentRemove=function(){persisted.remove++;};
      vm.runInContext(productionSource(),s2,{filename:'round114.recovery.seeded.js'});
      for(const [id,t] of Array.from(timers)){
        if(t.ms===0){timers.delete(id);try{t.fn();}catch(e){}}
      }
      return {s2,persisted};
    };
    const failCase=seeded();
    check(run(failCase.s2,'window._recovery.active===true&&window._recovery.snapshot&&window._recovery.snapshot.timestamp==='+(now-1000)
      +'&&window._recovery.olderLocalRaw==='+JSON.stringify(older)
      +'&&localStorage.getItem("Regalia_recovery")==='+JSON.stringify(older)),
      'the newer native snapshot is offered while the older local copy stays untouched on disk');
    run(failCase.s2,"_recoveryApplySnapshot=function(){return false;};_recoveryDecision('restore');");
    check(run(failCase.s2,'localStorage.getItem("Regalia_recovery")==='+JSON.stringify(older)
      +'&&__persisted.remove>0&&moveRecords.length===0&&window._recovery.active===false'),
      'a failed restore of the newer native copy drops the native copy, keeps the untouched older local copy and applies nothing',
      run(failCase.s2,'({ls:localStorage.getItem("Regalia_recovery")===null,remove:__persisted.remove,moves:moveRecords.length})'));
    const okCase=seeded();
    run(okCase.s2,"_recoveryDecision('restore');");
    check(run(okCase.s2,'moveRecords.length===1&&localStorage.getItem("Regalia_recovery")===null&&__persisted.remove>0&&window._recovery.active===false'),
      'a successful restore applies the newer native snapshot and clears both copies');
  });

  await exercise('settings import resets strength hydration and cached strength survives read failure',async s=>{
    run(s,`
      __newGame();
      gameState.currentTurn='black';playerColor='white';aiLevel=4;
      AndroidBridge.isEngineReady=function(){return true;};
      window.__lv=null;
      AndroidBridge.engineGoNewGame=function(fen,level){__lv=level;};
      AndroidBridge.engineGo=function(fen,level){__lv=level;};
      isEcoBookAllowed=function(){return false;};
      engineSettingsData={limitStrength:true,elo:2442,skillLevel:20};
      _rememberVerifiedStrength(true,2442);
      _requestStockfishMove();
      window.__before={lv:__lv,known:_isStrengthKnown()};
      AndroidBridge.getEngineSettings=function(){return null;};
      showToast=function(){};render=function(){};showEngineConfig=false;
      onSettingsImported({success:true});
      window.__after={known:_isStrengthKnown(),verified:_verifiedStrength,hydrated:_strengthHydrated};
      __lv=null;_requestStockfishMove();
      window.__afterLv=__lv;
      engineSettingsData={limitStrength:true,elo:2442,multiPV:2};
      _strengthHydrated=false;_verifiedStrength=null;
      AndroidBridge.getEngineSettings=function(){throw new Error('fixture read failure');};
      AndroidBridge.getEngineInfo=function(){return JSON.stringify({name:'Stockfish 19',author:'T'});};
      window.__cachedErr=null;
      try{openEngineConfig();}catch(e){window.__cachedErr=String(e);}
      window.__cached={known:_isStrengthKnown(),settings:engineSettingsData,eff:_getStrengthSettings(),err:__cachedErr};
    `);
    check(run(s,'__before.known===true&&__before.lv===4'),
      'a hydrated strength pair dispatches its own level before the import',run(s,'__before'));
    check(run(s,'__after.known===false&&__after.verified===null&&__after.hydrated===false'),
      'a successful settings import resets hydration and clears the verified strength when native read fails',run(s,'__after'));
    check(run(s,'__afterLv===8'),
      'after a failed re-hydrate the next dispatch uses level 8 instead of falling back to aiLevel 4');
    check(run(s,'__cached.err===null&&__cached.known===true&&__cached.settings===null&&__cached.eff&&__cached.eff.elo===2442'),
      'openEngineConfig keeps the verified strength cached when the native read throws',run(s,'__cached'));
  });

  await exercise('_updateChangedSquares and _updateSingleSq share the control-map signature',async s=>{
    run(s,`
      const els=[];for(let i=0;i<64;i++)els.push({style:{},className:'',innerHTML:'',_sig:null});
      const grid={querySelectorAll:function(sel){return sel==='.sq'?els:[];}};
      document.getElementById=function(id){return id==='board-grid'?grid:null;};
      gameState=cloneS(initState());
      playerColor='white';boardFlipped=false;selectedSquare=null;legalMvs=[];legalSet=new Set([36,44]);
      showCtrlMap=true;
      window.__cm=Array.from({length:8},function(){return Array.from({length:8},function(){return {white:[],black:[]};});});
      window.__cm[4][4]={white:[{piece:{}}],black:[]};
      cachedCtrlMap=__cm;_prevSelSq=null;_prevLegalSet=new Set();
      gameOver=null;reviewMode=false;setupMode=false;isAIThinking=false;
      _updateChangedSquares(null,null,new Set(),new Set([36]));
      window.__els=els;
      window.__sig0=els[36]._sig;
      els[36].innerHTML='SENTINEL';
      _updateSingleSq(els[36],gameState.board[4][4],4,4,__cm,true,null,null);
      window.__skip0=els[36].innerHTML==='SENTINEL';
      __cm[4][4]={white:[{piece:{}},{piece:{}}],black:[]};
      _updateSingleSq(els[36],gameState.board[4][4],4,4,__cm,true,null,null);
      window.__sig1=els[36]._sig;window.__rewrote1=els[36].innerHTML!=='SENTINEL';
      els[36].innerHTML='SENTINEL';
      _updateChangedSquares(null,null,new Set(),new Set([36]));
      window.__sig2=els[36]._sig;
      els[36].innerHTML='SENTINEL';
      _updateSingleSq(els[36],gameState.board[4][4],4,4,__cm,true,null,null);
      window.__skip2=els[36].innerHTML==='SENTINEL';
      __cm[4][4]={white:[{piece:{}},{piece:{}}],black:[{piece:{}}]};
      _updateSingleSq(els[36],gameState.board[4][4],4,4,__cm,true,null,null);
      window.__sig3=els[36]._sig;
    `);
    check(run(s,'__skip0===true&&__sig0.indexOf("|1.0")>0'),
      '_updateChangedSquares writes the same signature _updateSingleSq uses, so an unchanged square is skipped',run(s,'({skip:__skip0,sig:__sig0})'));
    check(run(s,'__rewrote1===true&&__sig1!==__sig0&&__sig1.indexOf("|2.0")>0'),
      'a control-map white-count change invalidates the shared signature and rewrites the square',run(s,'({rewrote:__rewrote1,sig:__sig1})'));
    check(run(s,'__skip2===true&&__sig3!==__sig2&&__sig3.indexOf("|2.1")>0'),
      'both render paths agree after a white-count update and a later black-count change invalidates the signature',run(s,'({skip:__skip2,sig2:__sig2,sig3:__sig3})'));
  });

  await exercise('R173 PGN text-stage helper edge contracts',async s=>{
    const normIn=['\uFEFF[Event "A"]\r\n1. e4\r*','a\u00a0b'];
    const cleanIn={
      tag:'[Event "A"]\n1. e4 *',
      semi:'; [Event "Fake"]\\\n1. e4 *',
      brace:'{ [Event "Fake"] } 1. e4 *',
      cont:'[Event "A"]\\\n1. e4 *',
      zeroTag:'[Event"A"] 1. e4 *',
      unquotedTag:'[Event A] 1. e4 *',
      bracketTag:'[Event "A]B"] 1. e4 *'
    };
    const hdrIn={
      zero:'[Event"A"]\n[FEN"4k3/8/8/8/8/8/8/4K3 w - - 0 1"]\n1. e4 *',
      noSepUnquoted:'[EventA]\n1. e4 *',
      bracket:'[Event "A]B"]\n1. e4 *',
      spaced:'[ Event "A"]\n1. e4 *',
      unquoted:'[Event A]\n1. e4 *'
    };
    const resultIn={
      header:'[Result "0-1"]\n\n1. e4 e5 *',
      body:'1. e4 e5 1-0',
      spaced:'1. e4 e5 1 - 0',
      commentHijack:'1. e4 {[Result "0-1"]} e5 *',
      varHijack:'1. e4 (1. d4 0-1) e5 *',
      semiHijack:'1. e4 ; 0-1\n e5 *',
      unfinished:'[Result "*"]\n\n1. e4 e5 *',
      bodyWins:'1. e4 {[Result "0-1"]} e5 1-0'
    };
    const spaceSamples=['1.e4','1...e4','12..Nf3','1.O-O','1.o-o','1...E4','1...P','1...p','1...x','1...A','1...a','1... ','1...','123','a1.e4','1..2.e4','1.e4 1...e5','x1..Z','1...b','1...R','1...Q','1...B','1...N','1...O'];
    run(s,`
      window.__r173Norm=${JSON.stringify(normIn)}.map(function(x){return _pgnNormalizeText(x);});
      window.__r173CleanIn=${JSON.stringify(cleanIn)};
      window.__r173Clean={};
      for(const k in __r173CleanIn)__r173Clean[k]=_pgnCleanMoveText(__r173CleanIn[k]);
      window.__r173HdrIn=${JSON.stringify(hdrIn)};
      window.__r173Hdr={};
      for(const k in __r173HdrIn)__r173Hdr[k]=_pgnHeaderTags(__r173HdrIn[k]);
      window.__r173ResultIn=${JSON.stringify(resultIn)};
      window.__r173Result={};
      for(const k in __r173ResultIn)__r173Result[k]=_pgnGameResult(__r173ResultIn[k]);
      window.__r173OldSpace=function(x){return x.replace(/(\\d+\\.+)(?=[a-hKQRBNO])/gi,'$1 ');};
      window.__r173SpaceSamples=${JSON.stringify(spaceSamples)};
      window.__r173SpaceBad=__r173SpaceSamples.filter(function(x){return _spaceAfterMoveNumDotsPgn(x)!==__r173OldSpace(x);});
      window.__r173SpaceOut=_spaceAfterMoveNumDotsPgn('1.e4 1...e4 1.O-O 1...P 1...x 1... e4');
    `);
    const expectedNorm=['[Event "A"]\n1. e4\n*','a b'];
    check(run(s,'JSON.stringify(__r173Norm)')===JSON.stringify(expectedNorm),
      'R173 _pgnNormalizeText strips BOM, normalizes CR/CRLF to LF and NBSP to a space',run(s,'__r173Norm'));
    const expectedClean={
      tag:'\n1. e4 *',semi:cleanIn.semi,brace:cleanIn.brace,cont:' 1. e4 *',
      zeroTag:' 1. e4 *',unquotedTag:' 1. e4 *',bracketTag:' 1. e4 *'
    };
    check(run(s,'JSON.stringify(__r173Clean)')===JSON.stringify(expectedClean),
      'R173 _pgnCleanMoveText strips quoted/zero-space/unquoted/bracket tag lines while preserving comments and continuation',run(s,'__r173Clean'));
    check(run(s,"__r173Hdr.zero.event==='A'&&__r173Hdr.zero.fen==='4k3/8/8/8/8/8/8/4K3 w - - 0 1'&&__r173Hdr.bracket.event==='A]B'"),
      'R173 _pgnHeaderTags parses zero-space quoted Event/FEN and ] inside a quoted value',run(s,'__r173Hdr'));
    check(run(s,"Object.keys(__r173Hdr.noSepUnquoted).length===0&&__r173Hdr.spaced.event==='A'&&__r173Hdr.unquoted.event==='A'"),
      'R173 _pgnHeaderTags rejects [EventA] without a separator while accepting spaced and unquoted tags',run(s,'__r173Hdr'));
    check(run(s,"__r173Result.header==='0-1'&&__r173Result.body==='1-0'&&__r173Result.spaced==='1-0'&&__r173Result.bodyWins==='1-0'"),
      'R173 _pgnGameResult resolves header, compact, spaced and body results',run(s,'__r173Result'));
    check(run(s,'__r173Result.commentHijack===null&&__r173Result.varHijack===null&&__r173Result.semiHijack===null&&__r173Result.unfinished===null'),
      'R173 _pgnGameResult ignores results inside comments/variations and the unfinished * marker',run(s,'__r173Result'));
    check(run(s,'__r173SpaceBad.length===0')&&run(s,'__r173SpaceOut')==='1. e4 1... e4 1. O-O 1...P 1...x 1... e4',
      'R173 _spaceAfterMoveNumDotsPgn matches the old SAN regex on every differential sample',run(s,'({bad:__r173SpaceBad,out:__r173SpaceOut})'));
    const swA=scanWork(s,'_spaceAfterMoveNumDotsPgn','1.e4 '.repeat(25000)).work;
    const swB=scanWork(s,'_spaceAfterMoveNumDotsPgn','1.e4 '.repeat(50000)).work;
    check(swA>0&&swB<=swA*3+200,'R173 _spaceAfterMoveNumDotsPgn stays linear on 50k move numbers (scan work)',{a:swA,b:swB});
  });

  await exercise('R176 redo into a draw-claim prompt keeps the clock frozen across decline',async s=>{
    run(s,`
      __newGame();
      playerColor='white';setupMode=false;reviewMode=false;gameOver=null;
      gameState=initState();
      __setNow(5000);
      gameClocks={type:'sudden',baseSec:60,incrementSec:0,delaySec:0,delayUsedSec:0,
        white:{remainingSec:30,displayRemainingSec:30,lastMoveTimestamp:5000},
        black:{remainingSec:30,displayRemainingSec:30,lastMoveTimestamp:5000}};
      if(_settleClockBeforeClaimPrompt())throw new Error('unexpected timeout');
      showDrawClaimPrompt=true;_drawClaimStatusKey='claim_50move';_drawClaimPausedClock=true;
      _restoreClocks(_snapshotClocks());
      window.__r176AfterRestore={marker:window._clockPauseStart,timer:!!gameClockTimerId};
      __setNow(15000);
      _tickGameClock();
      window.__r176DuringPrompt={display:gameClocks.white.displayRemainingSec};
      _declineDrawClaim();
      _tickGameClock();
      window.__r176AfterDecline={marker:window._clockPauseStart,prompt:showDrawClaimPrompt,
        timer:!!gameClockTimerId,remaining:gameClocks.white.remainingSec,
        display:gameClocks.white.displayRemainingSec,lastMove:gameClocks.white.lastMoveTimestamp};
    `);
    check(run(s,'__r176AfterRestore.marker!=null&&__r176AfterRestore.timer===true&&__r176DuringPrompt.display===30'),
      'R176 redo into a claimable position preserves the pause marker and the running tick stays frozen during the prompt',
      run(s,'({afterRestore:__r176AfterRestore,duringPrompt:__r176DuringPrompt})'));
    check(run(s,'__r176AfterDecline.marker===null&&__r176AfterDecline.prompt===false&&__r176AfterDecline.timer===true&&__r176AfterDecline.remaining===30&&__r176AfterDecline.display===30&&__r176AfterDecline.lastMove===15000'),
      'R176 declining the claim prompt after redo resumes the tick without charging the prompt wait to the clock',
      run(s,'__r176AfterDecline'));
  });

  console.log('round114-game-runtime-contract: passed='+passed+' failed='+failed+(rev?' rev='+rev:''));
  if(failed)process.exitCode=1;
})().catch(e=>{console.error(e&&e.stack||e);process.exitCode=1;});
