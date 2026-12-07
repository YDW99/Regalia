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

  await exercise('R-10/R-27 setup commit',async s=>{
    run(s,`
      gameState=initState();setupMode=true;
      gameState.posCount=new Map([[424242,9],[gameState.hash,4]]);
      moveRecords=[{notation:'old'}];stateHistory=[];_redoStack=[];
      dlgTimeControl={type:'bronstein',baseSec:180,incrementSec:2,delaySec:3};
      gameClocks={type:'sudden',baseSec:1,white:{remainingSec:1,displayRemainingSec:1,lastMoveTimestamp:1},black:{remainingSec:1,displayRemainingSec:1,lastMoveTimestamp:1}};
      gameClockTimerId=setInterval(_tickGameClock,200);
      toggleSetup=function(){setupMode=false;};
      _exitSetupImpl();
      window.__setupTimeControl=_buildTimeControlTag();
    `);
    check(run(s,'gameState.posCount instanceof Map&&gameState.posCount.size===1&&gameState.posCount.get(gameState.hash)===1'),'R-10 setup commit retains only the new position with repetition count one',run(s,'Array.from(gameState.posCount.entries())'));
    check(run(s,'stateHistory.length===1&&stateHistory[0].state.posCount.get(gameState.hash)===1'),'R-10 initial setup history shares the corrected repetition semantics');
    check(run(s,'gameClocks&&gameClocks.type===\'bronstein\'&&gameClocks.baseSec===180&&gameClocks.incrementSec===2&&gameClocks.delaySec===3'),'R-27 setup commit rebuilds the selected clock configuration');
    check(run(s,'gameClocks&&gameClocks.white.remainingSec===180&&gameClocks.black.remainingSec===180'),'R-27 both sides restart from the configured base time');
    check(run(s,'gameClockTimerId&&Array.from(__timers.values()).filter(function(x){return x.fn===_tickGameClock&&x.interval;}).length===1'),'R-27 setup commit owns exactly one active clock timer');
    check(run(s,'stateHistory[0].clocks&&stateHistory[0].clocks.baseSec===180&&stateHistory[0].clocks.delaySec===3'),'R-27 initial undo snapshot includes the rebuilt clocks');
    check(run(s,'__setupTimeControl===\'[TimeControl "180d3"]\''),'R-27 PGN export preserves the configured TimeControl tag',run(s,'__setupTimeControl'));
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

  console.log('round114-game-runtime-contract: passed='+passed+' failed='+failed+(rev?' rev='+rev:''));
  if(failed)process.exitCode=1;
})().catch(e=>{console.error(e&&e.stack||e);process.exitCode=1;});
