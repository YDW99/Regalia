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
function productionSource(){
  if(SOURCE)return SOURCE;
  if(rev){
    const overrides={};
    for(const name of ['ui.js','ui-interactions.js']){
      overrides[name]=execFileSync('git',['show',rev+':src/main/assets/chess.src/'+name],{cwd:H.root,encoding:'utf8'});
    }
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
      window.__p14Commit=function(){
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
        _exitSetupImpl();
        window.__setupTimeControl=_buildTimeControlTag();
      };
      __p14Commit();
    `);
    check(run(s,'gameState.posCount instanceof Map&&gameState.posCount.size===1&&gameState.posCount.get(gameState.posKey)===1'),'R-10 setup commit retains only the new position with repetition count one',run(s,'Array.from(gameState.posCount.entries())'));
    check(run(s,'stateHistory.length===1&&stateHistory[0].state.posCount.get(gameState.posKey)===1'),'R-10 initial setup history shares the corrected repetition semantics');
    check(run(s,"gameClocks===null&&gameClockTimerId===null&&__setupTimeControl===null"),'P14 a setup commit creates no clock and never inherits the previous time control',run(s,'({clocks:gameClocks,tag:__setupTimeControl})'));
    check(run(s,'isSetupStartPending()===true&&__p14Evals===0'),'P14 the game has not started until the time control is chosen',run(s,'({pending:isSetupStartPending(),evals:__p14Evals})'));
    // explicit untimed choice
    run(s,"window._setupStartCfg={type:'off',baseSec:300,incrementSec:0,delaySec:0};_confirmSetupGameStart();");
    check(run(s,"gameClocks===null&&isSetupStartPending()===false&&__p14Evals===1&&_buildTimeControlTag()===null"),'P14 choosing untimed starts the game without clocks',run(s,'({clocks:gameClocks,evals:__p14Evals})'));
    // explicit timed choice — the CHOSEN config, never the stale bronstein 180d3
    run(s,`
      __p14Commit();
      window._setupStartCfg={type:'sudden',baseSec:600,incrementSec:0,delaySec:0};
      _confirmSetupGameStart();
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
    check(run(s,'gameClocks.white.remainingSec===298&&gameClocks.delayUsedSec===0&&_clockDelayAllowance()===3'),'US delay: the unused delay is neither carried over nor accumulated — the next turn gets the full delay again');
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
      _exitSetupImpl();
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
      window.__d={value:'900',valueAsNumber:900};_commitEloInput(__d);
    `);
    check(run(s,'__a===1320'),'R128 a value below the minimum becomes the minimum (1320)');
    check(run(s,'__b===3190'),'R128 a value above the maximum becomes the maximum (3190)');
    check(run(s,'__c===2000'),'R128 an in-range value is kept');
    check(run(s,'engineSettingsData.elo===1320&&__d.value===1320'),'R128 the typed field is clamped and written back');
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

  console.log('round114-game-runtime-contract: passed='+passed+' failed='+failed+(rev?' rev='+rev:''));
  if(failed)process.exitCode=1;
})().catch(e=>{console.error(e&&e.stack||e);process.exitCode=1;});
