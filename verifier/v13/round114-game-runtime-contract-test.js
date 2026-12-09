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
      ['opponent turn',"reviewMode=false;gameState.currentTurn='black';"]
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
    check(run(s,'!!window.__dlg&&window.__dlg.buttons.length===2'),'N02 an ambiguous target raises an explicit choice instead of picking silently');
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
    check(run(s,"(_lang='zh',T('castle_rook_hint').length>0)&&(_lang='en',T('castle_rook_hint').length>0)"),'N02 the castling-rook hint has Chinese and English text');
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
  });

  console.log('round114-game-runtime-contract: passed='+passed+' failed='+failed+(rev?' rev='+rev:''));
  if(failed)process.exitCode=1;
})().catch(e=>{console.error(e&&e.stack||e);process.exitCode=1;});
