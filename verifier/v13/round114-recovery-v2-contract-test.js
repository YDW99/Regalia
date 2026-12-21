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

/* Round 114: execute the production crash-recovery schema v2 and legacy paths. */
'use strict';
const vm=require('vm'),{execFileSync}=require('child_process');
const H=require('./bundle-harness.js');
const at=process.argv.indexOf('--git-rev'),rev=at>=0?process.argv[at+1]:null;
let passed=0,failed=0;
function check(ok,label,detail){if(ok){passed++;console.log('PASS '+label);}else{failed++;console.log('FAIL '+label+(detail===undefined?'':' :: '+JSON.stringify(detail)));}}
function run(s,code){return vm.runInContext(code,s,{filename:'recovery.production.js'});}
function load(){
  const s=H.makeSandbox();
  let seq=0,now=5000;
  const intervals=new Map(),timeouts=new Map();
  s.performance={now:()=>now};
  s.setInterval=(fn,ms)=>{const id=++seq;intervals.set(id,{fn,ms});return id;};
  s.clearInterval=id=>{intervals.delete(id);};
  s.setTimeout=(fn,ms)=>{const id=++seq;timeouts.set(id,{fn,ms});return id;};
  s.clearTimeout=id=>{timeouts.delete(id);};
  s.requestAnimationFrame=s.setTimeout;s.cancelAnimationFrame=s.clearTimeout;
  s.__intervals=intervals;s.__timeouts=timeouts;s.__setNow=v=>{now=v;};
  if(rev){
    const old=execFileSync('git',['show',rev+':src/main/assets/chess.src/ui.js'],{cwd:H.root,encoding:'utf8'});
    const html=H.assembleBundleHtml({'ui.js':old});
    vm.runInContext(H.extractInlineScript(html),s,{filename:'recovery.baseline.js'});
  }else H.loadProductionBundle(s);
  run(s,"window.__renders=0;window.__evals=0;render=function(){__renders++;};requestEngineEval=function(){__evals++;};doAIMove=function(){};");
  return s;
}
function exercise(name,body){
  try{body(load());}
  catch(e){check(false,name+' completes without a production exception');console.log('DETAIL '+name+': '+(e&&e.stack||e));}
}

exercise('chess960 recovery pushes UCI_Chess960 before any dispatch',s=>{
  run(s,`
    window.__c960=[];window.__order=[];
    setChess960Mode=function(v){__c960.push(!!v);__order.push('chess960');};
    requestEngineEval=function(){__evals++;__order.push('eval');};
    doAIMove=function(){__order.push('ai');};
    const snap=_recoveryBuildSnapshot();
    snap.gameVariant='chess960';
    window.__applied=_recoveryApplySnapshot(snap);
  `);
  check(run(s,'__applied===true'),'a chess960 snapshot applies');
  check(run(s,'__c960.length===1&&__c960[0]===true'),'recovery pushes UCI_Chess960=true');
  check(run(s,'__order.length>1&&__order[0]==="chess960"&&__order[1]==="eval"'),'UCI_Chess960 is pushed before any eval/search dispatch',run(s,'__order'));
});

exercise('schema v2 round trip',s=>{
  run(s,`
    gameState=cloneS(initState());
    gameState.hash=9001;gameState.currentTurn='black';
    gameState.posCount=new Map([[9001,2],[9002,1]]);
    gameState.setupCastleMarks=new Set(['a1','h8']);
    gameState.chess960=true;gameState.spid=518;
    moveRecords=[{notation:'e4',san:'e4',color:'white',fen:'fixture-fen'}];
    const h0=cloneS(initState());h0.hash=8000;h0.posCount=new Map([[8000,1]]);
    const h1=cloneS(gameState);h1.hash=8001;h1.posCount=new Map([[8001,3]]);h1.setupCastleMarks=new Set(['e1']);
    const r0=cloneS(initState());r0.hash=7000;r0.posCount=new Map([[7000,4]]);
    stateHistory=[{state:h0,selectedSquare:null,legalMvs:[],moveRecords:[],lastMove:null,gameOver:null,clocks:null},
      {state:h1,selectedSquare:{row:6,col:4},legalMvs:[],moveRecords:moveRecords,lastMove:{from:{row:6,col:4},to:{row:4,col:4}},gameOver:null,clocks:null}];
    _redoStack=[{state:r0,selectedSquare:null,legalMvs:[],moveRecords:[],lastMove:null,gameOver:null,clocks:null}];
    playerColor='black';aiLevel=7;gameOver=null;_gameOverStatusKey=null;
    lastMove={from:{row:1,col:4},to:{row:3,col:4}};
    _setSetupFEN('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
    _importedStartMoveNum=42;
    dlgTimeControl={type:'bronstein',baseSec:600,incrementSec:5,delaySec:3};
    gameClocks={type:'bronstein',baseSec:600,incrementSec:5,delaySec:3,
      white:{remainingSec:321.25,displayRemainingSec:320.5,lastMoveTimestamp:100},
      black:{remainingSec:222.75,displayRemainingSec:221.7,lastMoveTimestamp:200}};
    if(gameClockTimerId){clearInterval(gameClockTimerId);gameClockTimerId=null;}
    gameClockTimerId=setInterval(_tickGameClock,200);
    gameVariant='chess960';gameSPID=518;playerWhite='Alice';playerBlack='Bob';
    // v1.2.4 round-123 (R123-14): _snapshotClocks() derives the side to move's
    //   effective balance from ONE clock read at now=4450 (ts 200 + 4250 ms):
    //   222.75 - max(0, 4.25 - 3) = 221.5. round-169 (#114): the last displayed
    //   tick is deliberately 221.7 (an earlier tick), so a regression that copies
    //   displayRemainingSec instead of recomputing the saved balance is caught.
    __setNow(4450);
    window.__snap=JSON.parse(JSON.stringify(_recoveryBuildSnapshot()));
  `);
  check(run(s,'__snap.schemaVersion===3&&__snap.review===null'),'snapshot declares schema v3 (review=null outside review)');
  check(run(s,"Array.isArray(__snap.gameState.posCount)&&__snap.gameState.posCount.length===2&&__snap.gameState.posCount[0][0]===9001"),'live repetition Map is explicitly encoded');
  check(run(s,"Array.isArray(__snap.gameState.setupCastleMarks)&&__snap.gameState.setupCastleMarks.join(',')==='a1,h8'"),'live castling-marker Set is explicitly encoded');
  check(run(s,'__snap.stateHistory.length===2&&__snap.redoStack.length===1&&Array.isArray(__snap.stateHistory[1].state.posCount)&&Array.isArray(__snap.redoStack[0].state.posCount)'),'history and redo Maps survive JSON serialization');
  check(run(s,"__snap.gameClocks.white.remainingSec===321.25&&__snap.gameClocks.black.displayRemainingSec===221.5&&__snap.timeControl.type==='bronstein'"),'snapshot includes exact clocks and time-control configuration');
  check(run(s,"__snap.setupFEN.indexOf('rnbqkbnr/')===0&&__snap.importedStartMoveNum===42&&__snap.gameVariant==='chess960'&&__snap.gameSPID===518"),'snapshot includes setup, import, variant and SP-ID fields');
  check(run(s,"__snap.playerWhite==='Alice'&&__snap.playerBlack==='Bob'&&__snap.lastMove.to.row===3"),'snapshot includes player names and last move');
  run(s,`
    gameState=cloneS(initState());gameState.hash=1;moveRecords=[];stateHistory=[];_redoStack=[];
    playerColor='white';aiLevel=1;gameOver='stale';_gameOverStatusKey='stale';lastMove=null;
    _setSetupFEN(null);_importedStartMoveNum=1;gameVariant=null;gameSPID=null;
    playerWhite='stale';playerBlack='stale';dlgTimeControl={type:'off',baseSec:1,incrementSec:0,delaySec:0};
    gameClocks=null;__setNow(12345);window.__applied=_recoveryApplySnapshot(__snap);
  `);
  check(run(s,'__applied===true'),'valid schema v2 snapshot applies successfully');
  check(run(s,'gameState.hash===9001&&gameState.currentTurn===\'black\'&&gameState.repetitionUnknown===true&&gameState.posCount instanceof Map&&gameState.posCount.size===0&&gameStatus(gameState)!==\'claim_repetition\''),'B7 an unreplayable snapshot is marked unknown instead of trusting its repetition map');
  check(run(s,"gameState.setupCastleMarks instanceof Set&&gameState.setupCastleMarks.has('a1')&&gameState.setupCastleMarks.has('h8')"),'live castling markers are restored as a Set');
  check(run(s,'moveRecords.length===1&&moveRecords[0].notation===\'e4\'&&playerColor===\'black\'&&aiLevel===7&&lastMove.to.col===4&&gameOver===null'),'move records, side, difficulty, last move and game-over state are restored');
  check(run(s,'stateHistory.length===2&&stateHistory[0].state.posCount.get(_positionKey(stateHistory[0].state))===1&&stateHistory[1].state.repetitionUnknown===true&&stateHistory[1].state.posCount.size===0'),'B7 history prefixes are rebuilt by replay; an unreplayable prefix is marked unknown');
  check(run(s,"stateHistory[1].state.setupCastleMarks instanceof Set&&stateHistory[1].state.setupCastleMarks.has('e1')&&stateHistory[1].selectedSquare.row===6"),'history-only Sets and interaction metadata are restored');
  check(run(s,'_redoStack.length===1&&_redoStack[0].state.posCount.get(_positionKey(_redoStack[0].state))===1&&_redoStack[0].state.repetitionUnknown===false'),'B7 redo stack repetition map is rebuilt by replay');
  check(run(s,'gameClocks.type===\'bronstein\'&&gameClocks.baseSec===600&&gameClocks.incrementSec===5&&gameClocks.delaySec===3'),'clock mode and timing parameters are restored');
  check(run(s,'gameClocks.white.remainingSec===321.25&&gameClocks.white.displayRemainingSec===320.5&&gameClocks.black.remainingSec===221.5&&gameClocks.black.displayRemainingSec===221.5'),'R120-12 the side to move resumes from its live value and the other side keeps its committed value');
  check(run(s,'gameClocks.white.lastMoveTimestamp===12345&&gameClocks.black.lastMoveTimestamp===12345'),'both clock timestamps are rebased to monotonic restore time');
  check(run(s,'gameClockTimerId&&Array.from(__intervals.values()).filter(x=>x.fn===_tickGameClock).length===1&&__intervals.get(gameClockTimerId)&&__intervals.get(gameClockTimerId).ms===200'),'an active recovered clock owns exactly one 200 ms timer');
  check(run(s,'dlgTimeControl.type===\'bronstein\'&&dlgTimeControl.baseSec===600&&dlgTimeControl.incrementSec===5&&dlgTimeControl.delaySec===3'),'dialog time-control settings match the recovered clock');
  check(run(s,"_setupFEN.indexOf('rnbqkbnr/')===0&&_importedStartMoveNum===42&&gameVariant==='chess960'&&gameSPID===518"),'setup FEN, imported move number, variant and SP-ID are restored');
  check(run(s,"playerWhite==='Alice'&&playerBlack==='Bob'"),'imported player names survive the reset-then-restore sequence');
  check(run(s,'reviewBaseState.state===undefined&&reviewBaseState.hash===8000'),'the true pre-move review base is restored');
  check(run(s,'__renders===1&&__evals===1'),'recovery renders and schedules evaluation exactly once');
  check(run(s,'__snap.stateHistory[0].state.posCount[0][1]=99;stateHistory[0].state.posCount.get(_positionKey(stateHistory[0].state))===1'),'B7 rebuilt Maps do not alias the serialized snapshot');
});

exercise('legacy fallback',s=>{
  run(s,`
    const legacy=cloneS(initState());legacy.hash=6060;legacy.chess960=true;legacy.spid=77;
    window.__legacy={gameState:JSON.parse(JSON.stringify(legacy)),moveRecords:[{notation:'d4'}],
      playerColor:'white',aiLevel:3,gameOver:null,gameClocks:{type:'sudden',baseSec:300,incrementSec:0,delaySec:0,
      white:{remainingSec:100,displayRemainingSec:99,lastMoveTimestamp:1},black:{remainingSec:200,displayRemainingSec:199,lastMoveTimestamp:2}}};
    __setNow(20000);window.__legacyApplied=_recoveryApplySnapshot(__legacy);
  `);
  check(run(s,'__legacyApplied===true'),'legacy snapshot without schema v2 fields applies');
  check(run(s,'gameState.repetitionUnknown===true&&gameState.posCount instanceof Map&&gameState.posCount.size===0&&gameStatus(gameState)!==\'claim_repetition\''),'B7 missing legacy repetition data is marked unknown, never a fabricated count of one');
  // v1.2.4 round-124 (B8-02): the fallback entry is SYNTHETIC (current position, empty
  //   move list) — it must NOT seed a replay, or that position is counted twice and the
  //   player can claim a threefold repetition one occurrence early.
  check(run(s,'stateHistory.length===1&&stateHistory[0].state.hash===6060&&stateHistory[0].recoveryBase===true&&stateHistory[0].state.repetitionUnknown===true&&stateHistory[0].state.posCount.size===0'),'B8-02 missing history still gets a playable base-state fallback that seeds no repetition count');
  check(run(s,'_redoStack.length===0'),'missing redo data falls back to an empty stack');
  check(run(s,'gameClocks.white.remainingSec===99&&gameClocks.white.displayRemainingSec===99&&gameClocks.black.remainingSec===200&&gameClocks.white.lastMoveTimestamp===20000'),'R120-12 legacy clocks rebase timestamps and the side to move resumes from its live value');
  check(run(s,'dlgTimeControl.type===\'sudden\'&&dlgTimeControl.baseSec===300&&dlgTimeControl.incrementSec===0&&dlgTimeControl.delaySec===0'),'missing legacy timeControl is derived from the clock snapshot');
  check(run(s,'_setupFEN===null&&_importedStartMoveNum===1&&gameVariant===\'chess960\'&&gameSPID===77'),'legacy setup/import defaults and state-derived Chess960 identity are safe');
  check(run(s,'reviewBaseState.hash===6060&&__renders===1'),'legacy review base and rendering are initialized');
});

exercise('terminal and corrupt-entry handling',s=>{
  run(s,`
    const terminal=cloneS(initState());terminal.hash=3030;
    const valid=cloneS(initState());valid.hash=3031;
    window.__terminal={schemaVersion:2,gameState:JSON.parse(JSON.stringify(terminal)),
      stateHistory:[null,{state:{board:'bad'}},{state:JSON.parse(JSON.stringify(valid))}],
      redoStack:[null,{state:{board:'bad'}}],gameOver:'checkmate',gameOverStatusKey:'status_checkmate',
      gameClocks:{type:'sudden',baseSec:60,white:{remainingSec:10,displayRemainingSec:9},black:{remainingSec:20,displayRemainingSec:19}}};
    window.__terminalApplied=_recoveryApplySnapshot(__terminal);
  `);
  check(run(s,'__terminalApplied===true&&gameOver===\'checkmate\'&&_gameOverStatusKey===\'status_checkmate\''),'terminal result and stable status key are restored');
  check(run(s,'stateHistory.length===1&&stateHistory[0].state.hash===3031&&_redoStack.length===0'),'malformed history and redo entries are skipped');
  check(run(s,'gameClocks&&gameClockTimerId===null&&Array.from(__intervals.values()).filter(x=>x.fn===_tickGameClock).length===0'),'a recovered terminal game never restarts its clock');
});

exercise('R-04 export, undo/redo and repetition after recovery',s=>{
  run(s,`
    const startFEN='4k2r/8/8/8/8/8/8/4K2R w - - 0 7';
    gameState=fenToState(startFEN);gameState.posCount=new Map([[gameState.posKey,1]]);
    window.__initialHash=gameState.hash;window.__initialKey=gameState.posKey;
    moveRecords=[];_redoStack=[];playerColor='white';aiLevel=5;
    gameOver=null;_gameOverStatusKey=null;lastMove=null;
    gameVariant=null;gameSPID=null;_setSetupFEN(startFEN);_importedStartMoveNum=7;
    dlgTimeControl={type:'fischer',baseSec:300,incrementSec:2,delaySec:0};
    initGameClocks();
    stateHistory=[{state:cloneS(gameState),selectedSquare:null,legalMvs:[],moveRecords:[],lastMove:null,gameOver:null,clocks:_snapshotClocks()}];
    reviewBaseState=cloneS(gameState);
    executeMove({row:7,col:7},{row:7,col:5});
    executeMove({row:0,col:7},{row:0,col:5});
    window.__afterTwoHash=gameState.hash;
    executeMove({row:7,col:5},{row:7,col:7});
    executeMove({row:0,col:5},{row:0,col:7});
    window.__beforeRecovery={moves:moveRecords.length,history:stateHistory.length,repetition:gameState.posCount.get(__initialKey)};
    window.__integratedSnap=JSON.parse(JSON.stringify(_recoveryBuildSnapshot()));
    // Simulate a fresh process: only the serialized snapshot may supply state.
    gameState=initState();moveRecords=[];stateHistory=[];_redoStack=[];
    gameClocks=null;dlgTimeControl={type:'off',baseSec:1,incrementSec:0,delaySec:0};
    _setSetupFEN(null);_importedStartMoveNum=1;reviewBaseState=null;
    __setNow(54321);window.__integratedApplied=_recoveryApplySnapshot(__integratedSnap);
    window.__integratedPGN=_buildPGNString(false,false);
    window.__integratedMoveText=__integratedPGN.replace(/\{[^}]*\}/g,'').replace(/\\s+/g,' ');
    window.__afterRestore={moves:moveRecords.length,history:stateHistory.length,
      repetition:gameState.posCount instanceof Map?gameState.posCount.get(__initialKey):null};
    undoMove();window.__afterUndo={moves:moveRecords.length,history:stateHistory.length,hash:gameState.hash,redo:_redoStack.length};
    redoMove();redoMove();
    window.__afterRedo={moves:moveRecords.length,hash:gameState.hash,repetition:gameState.posCount instanceof Map?gameState.posCount.get(__initialKey):null};
    window.__cycleError='';window.__claimStatus='';
    try{
      executeMove({row:7,col:7},{row:7,col:5});executeMove({row:0,col:7},{row:0,col:5});
      executeMove({row:7,col:5},{row:7,col:7});executeMove({row:0,col:5},{row:0,col:7});
      __claimStatus=gameStatus(gameState);
    }catch(e){__cycleError=String(e&&e.message||e);}
  `);
  check(run(s,'__beforeRecovery.moves===4&&__beforeRecovery.history===5&&__beforeRecovery.repetition===2'),'R-04 real move fixture reaches the repeated start position twice');
  check(run(s,'__integratedApplied===true&&__afterRestore.moves===4&&__afterRestore.history===5'),'R-04 recovery restores playable moves and full undo history');
  check(run(s,'__afterRestore.repetition===2'),'R-04 recovery preserves the accumulated repetition count');
  check(run(s,'__integratedPGN.includes(\'[SetUp "1"]\')&&__integratedPGN.includes(\'[FEN "4k2r/8/8/8/8/8/8/4K2R w - - 0 7"]\')'),'R-04 recovered export retains the true FEN start anchor');
  check(run(s,'__integratedPGN.includes(\'[TimeControl "300+2"]\')&&__integratedMoveText.includes(\'7. Rf1 Rf8 8. Rh1 Rh8 *\')'),'R-04 recovered export retains timing and FEN move numbering',run(s,'__integratedPGN'));
  check(run(s,'__afterUndo.moves===2&&__afterUndo.history===3&&__afterUndo.hash===__afterTwoHash&&__afterUndo.redo===2'),'R-04 undo after recovery rewinds one full turn and preserves redo');
  check(run(s,'__afterRedo.moves===4&&__afterRedo.hash===__initialHash&&__afterRedo.repetition===2'),'R-04 redo after recovery restores the exact position and repetition state');
  check(run(s,'__cycleError===\'\'&&gameState.hash===__initialHash&&gameState.posCount.get(__initialKey)===3&&__claimStatus===\'claim_repetition\''),'R-04 the next repeated cycle produces the third occurrence and a claimable repetition',run(s,'({error:__cycleError,status:__claimStatus})'));
});

exercise('R120-06 an unfinished setup snapshot is restored into setup mode',s=>{
  run(s,`
    gameState=cloneS(initState());gameState.hash=4100;
    moveRecords=[];stateHistory=[];_redoStack=[];gameOver=null;_gameOverStatusKey=null;
    // The user deleted the white king while arranging pieces, then the crash hit.
    gameState.board[7][4]=null;gameState.wk=null;
    setupMode=true;
    window.__setupSnap=JSON.parse(JSON.stringify(_recoveryBuildSnapshot()));
    window.__setupApplied=_recoveryApplySnapshot(__setupSnap);
  `);
  check(run(s,'__setupSnap.setupMode===true'),'R120-06 the snapshot records that it was captured in setup mode');
  check(run(s,'__setupApplied===true&&setupMode===true&&gameState.wk===null&&gameState.board[7][4]===null'),'R120-06 a setup snapshot restores into setup mode with the edited board intact');
  check(run(s,"setupPiece==='pawn'&&setupErrors.length===0&&Array.isArray(setupHistory)&&setupHistory.length===0&&setupMarkerMode===null"),'R120-06 the restored session starts with a clean setup tool state');
  check(run(s,'__renders===1&&__evals===0'),'R120-06 a restored setup session renders but dispatches no evaluation');
});

exercise('R120-06 a snapshot that cannot be a live game is refused before the reset',s=>{
  run(s,`
    gameState=cloneS(initState());gameState.hash=4200;
    const legacy=JSON.parse(JSON.stringify(gameState));
    legacy.board[7][4]=null;legacy.wk=null;
    window.__liveRef=gameState;
    window.__bad={gameState:legacy,moveRecords:[{notation:'e4'}],playerColor:'white',aiLevel:3,gameOver:null};
    window.__badApplied=_recoveryApplySnapshot(__bad);
  `);
  check(run(s,'__badApplied===false'),'R120-06 a king-less snapshot without the setup flag is refused');
  check(run(s,"gameState===__liveRef&&gameState.board[7][4]&&gameState.board[7][4].type==='king'"),'R120-06 the refusal happens before the live game is reset');
});

exercise('R120-10 undo refuses the synthetic recovery base',s=>{
  run(s,`
    const st=cloneS(initState());st.hash=4300;
    window.__legacy2={gameState:JSON.parse(JSON.stringify(st)),
      moveRecords:[{notation:'e4',san:'e4',color:'white'},{notation:'e5',san:'e5',color:'black'}],
      playerColor:'white',aiLevel:3,gameOver:null};
    window.__legacy2Applied=_recoveryApplySnapshot(__legacy2);
    window.__baseLen=stateHistory.length;
    undoMove();
    window.__afterUndo={moves:moveRecords.length,history:stateHistory.length,hash:gameState.hash,redo:_redoStack.length};
  `);
  check(run(s,'__legacy2Applied===true&&__baseLen===1&&stateHistory[0].recoveryBase===true'),'R120-10 a snapshot without history gets a marked synthetic base');
  check(run(s,'__afterUndo.moves===2&&__afterUndo.history===1&&__afterUndo.redo===0&&__afterUndo.hash===4300'),'R120-10 undo refuses the synthetic base and keeps every restored move');
});

exercise('B8-02 the synthetic recovery base never seeds a repetition replay',s=>{
  run(s,`
    // The pieces are back on their squares but White has lost the kingside castling
    // right — the B8-02 shape: an old snapshot that kept only the post-move position
    // plus the four records, with no stateHistory.
    // v1.2.4 round-126: h2 is EMPTY and White keeps the kingside castling right, so all
    //   four moves are legal and really commit; the rook's return drops the right.
    gameState=fenToState('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPP1/RNBQKBNR w KQkq - 0 1');
    gameState.posCount=new Map([[gameState.posKey,1]]);
    moveRecords=[];stateHistory=[];_redoStack=[];playerColor='white';aiLevel=3;
    gameOver=null;_gameOverStatusKey=null;lastMove=null;
    executeMove({row:7,col:7},{row:6,col:7});
    executeMove({row:0,col:1},{row:2,col:2});
    executeMove({row:6,col:7},{row:7,col:7});
    executeMove({row:2,col:2},{row:0,col:1});
    window.__b8Before={moves:moveRecords.length,castle:gameState.castlingRights.whiteKingside};
    const snap=JSON.parse(JSON.stringify(_recoveryBuildSnapshot()));
    delete snap.stateHistory;
    gameState=initState();moveRecords=[];stateHistory=[];_redoStack=[];gameClocks=null;
    window.__b8Applied=_recoveryApplySnapshot(snap);
  `);
  check(run(s,'__b8Before.moves===4&&__b8Before.castle===false'),'B8-02 all four moves commit and the castling right is gone before the snapshot');
  check(run(s,'__b8Applied===true&&stateHistory.length===1&&stateHistory[0].recoveryBase===true'),'B8-02 a snapshot without history still gets its marked synthetic base');
  check(run(s,'gameState.repetitionUnknown===true&&gameState.posCount.size===0'),'B8-02 the synthetic base seeds no replay — the repetition history stays unknown');
});

exercise('B9-04 skipped tokens keep the restored history unverifiable',s=>{
  run(s,`
    const start=cloneS(initState());
    const cur=cloneS(initState());
    window.__b9={schemaVersion:2,gameState:JSON.parse(JSON.stringify(cur)),moveRecords:[null,null],
      stateHistory:[{state:JSON.parse(JSON.stringify(start)),selectedSquare:null,legalMvs:[],moveRecords:[],lastMove:null,gameOver:null,clocks:null}],
      playerColor:'white',aiLevel:3,gameOver:null};
    window.__b9Applied=_recoveryApplySnapshot(__b9);
  `);
  check(run(s,'__b9Applied===true'),'B9-04 a snapshot whose records are two skipped tokens applies');
  check(run(s,'gameState.repetitionUnknown===true&&gameState.posCount.size===0'),'B9-04 two consecutive skipped tokens keep the history unverifiable although the final key matches');
});

exercise('B8-09 a snapshot taken before the start choice restores as not started',s=>{
  run(s,`
    const st=cloneS(initState());st.hash=4500;
    window.__asked=0;
    _askSetupGameStart=function(){__asked++;};
    window.__b89={gameState:JSON.parse(JSON.stringify(st)),moveRecords:[],stateHistory:[],redoStack:[],
      playerColor:'white',aiLevel:3,gameOver:null,setupStartPending:true,
      gameClocks:{type:'sudden',baseSec:300,incrementSec:0,delaySec:0,
        white:{remainingSec:300,displayRemainingSec:300,lastMoveTimestamp:1},
        black:{remainingSec:300,displayRemainingSec:300,lastMoveTimestamp:1}}};
    window.__b89Applied=_recoveryApplySnapshot(__b89);
  `);
  check(run(s,'__b89Applied===true&&isSetupStartPending()===true'),'B8-09 the pending start state is restored');
  check(run(s,'gameClocks===null&&__evals===0&&__asked===1'),'B8-09 no clock is built, nothing is dispatched and the start choice is asked again');
});

exercise('exit and lifecycle flushes write the recovery snapshot',s=>{
  run(s,`
    window.__persisted=[];
    AndroidBridge.persistentSet=function(k,v){__persisted.push([k,v]);};
    gameState=cloneS(initState());moveRecords=[];stateHistory=[];_redoStack=[];
    setupMode=false;reviewMode=false;gameOver=null;_gameOverStatusKey=null;playerColor='white';aiLevel=3;
    window._recovery.cancelled=false;window._recovery.applying=false;
    localStorage.removeItem('Regalia_recovery');
    window._saveRecoverySnapshot();
    window.__empty=localStorage.getItem('Regalia_recovery');
    executeMove({row:6,col:4},{row:4,col:4});
    window._saveRecoverySnapshot();
    window.__saved=localStorage.getItem('Regalia_recovery');
    window.__persistedCount=__persisted.length;
    localStorage.removeItem('Regalia_recovery');
    window._recovery.applying=true;
    window._saveRecoverySnapshot();
    window.__duringApply=localStorage.getItem('Regalia_recovery');
    window._recovery.applying=false;
  `);
  check(run(s,'__empty===null'),'exit save: an untouched game writes no snapshot');
  check(run(s,'!!__saved&&JSON.parse(__saved).moveRecords.length===1&&__persistedCount===1&&__persisted[0][0]==="Regalia_recovery"&&__persisted[0][1]===__saved'),'exit save: a game in progress is written to localStorage and the Java store');
  check(run(s,'__duringApply===null'),'exit save: no snapshot is captured while a restore is being applied');
});

exercise('R137b a game undone back to its start still saves its redo stack',s=>{
  run(s,`
    gameState=cloneS(initState());moveRecords=[];stateHistory=[];_redoStack=[];
    setupMode=false;reviewMode=false;gameOver=null;_gameOverStatusKey=null;playerColor='white';aiLevel=3;
    window._recovery.cancelled=false;window._recovery.applying=false;
    localStorage.removeItem('Regalia_recovery');
    window._saveRecoverySnapshot();
    window.__untouched=localStorage.getItem('Regalia_recovery');
    _redoStack=[{state:cloneS(initState()),moveRecords:[],lastMove:null,clocks:null}];
    window._saveRecoverySnapshot();
    window.__redoOnly=localStorage.getItem('Regalia_recovery');
    _redoStack=[];
  `);
  check(run(s,'__untouched===null'),'R137b an untouched game still writes no snapshot');
  check(run(s,'!!__redoOnly&&JSON.parse(__redoOnly).redoStack.length===1'),'R137b a game whose only content is a redo stack is saved');
});

exercise('R137c an accepted draw claim survives a snapshot restore',s=>{
  run(s,`
    gameState=cloneS(initState());moveRecords=[];stateHistory=[];_redoStack=[];
    setupMode=false;reviewMode=false;gameOver=null;_gameOverStatusKey=null;playerColor='white';aiLevel=3;
    _setAcceptedDrawClaim('FIXTURE-KEY','draw_repetition',3);
    const snap=_recoveryBuildSnapshot();
    window.__snapClaim=snap.acceptedDrawClaim||null;
    _setAcceptedDrawClaim(null,null);
    window.__applied=_recoveryApplySnapshot(snap);
    window.__claim=(typeof _getAcceptedDrawClaim==='function')?_getAcceptedDrawClaim():null;
  `);
  check(run(s,'!!__snapClaim&&__snapClaim.key==="FIXTURE-KEY"&&__snapClaim.status==="draw_repetition"&&__snapClaim.count===3'),'R137c the accepted claim is written into the snapshot');
  // v1.2.4 round-138b: this snapshot has no replayable history, so the counts cannot be verified —
  //   the claim is re-installed for the POSITION KEY alone (gameStatus() falls back the same way).
  check(run(s,'__applied===true&&!!__claim&&__claim.key==="FIXTURE-KEY"&&__claim.status==="draw_repetition"&&__claim.count===null'),'R138b an unverifiable history re-installs the claim by position key alone',run(s,'__claim'));
});

exercise('R138b a verifiable history keeps the accepted claim count',s=>{
  run(s,`
    gameState=cloneS(initState());moveRecords=[];
    stateHistory=[{state:cloneS(initState()),moveRecords:[],clocks:null}];_redoStack=[];
    setupMode=false;reviewMode=false;gameOver=null;_gameOverStatusKey=null;playerColor='white';aiLevel=3;
    _setAcceptedDrawClaim('FIXTURE-KEY','draw_repetition',3);
    const snap=_recoveryBuildSnapshot();
    _setAcceptedDrawClaim(null,null);
    window.__applied2=_recoveryApplySnapshot(snap);
    window.__claim2=(typeof _getAcceptedDrawClaim==='function')?_getAcceptedDrawClaim():null;
    window.__unknown2=(typeof gameState!=='undefined'&&gameState)?gameState.repetitionUnknown:null;
  `);
  check(run(s,'__applied2===true&&__unknown2===false&&!!__claim2&&__claim2.key==="FIXTURE-KEY"&&__claim2.count===3'),'R138b a verifiable history keeps the count',run(s,'({claim:__claim2,unknown:__unknown2})'));
});

exercise('R137c accepting a draw claim marks the terminal step in the eval cache',s=>{
  run(s,`
    gameState=cloneS(initState());moveRecords=[{notation:'e4',san:'e4',from:{row:6,col:4},to:{row:4,col:4}}];stateHistory=[];_redoStack=[];
    setupMode=false;reviewMode=false;gameOver=null;_gameOverStatusKey=null;playerColor='white';
    window.__cache=new Map();
    _reviewEvalCache={set(k,v){__cache.set(k,v);},get(k){return __cache.get(k);},peek(k){return __cache.get(k);},has(k){return __cache.has(k);},size:0};
    _drawClaimStatusKey='claim_repetition';showDrawClaimPrompt=true;_drawClaimPreMove=true;
    _applyGameOver=function(st){window.__over=st;};
    _acceptDrawClaim();
    window.__n=moveRecords.length;
    window.__entry=__cache.get(moveRecords.length)||null;
  `);
  check(run(s,'__n===1&&__over==="draw_repetition"&&!!__entry&&__entry.kind==="terminal"&&__entry.result==="1/2-1/2"'),'R137c the terminal step carries a terminal eval entry',run(s,'__entry'));
});


// v1.2.4 round-163 (B1): schema v3 saves the review position (step k) and restores it
// without dispatching an eval / AI move for the live position.
exercise('round-163 B1 review step survives save/restore; v2 snapshots stay compatible',s=>{
  run(s,`
    window.__ai=0;window.__liveEvals=0;doAIMove=function(){__ai++;};requestEngineEval=function(){__evals++;if(reviewMode!==true)__liveEvals++;};
    gameState=cloneS(initState());playerColor='black';aiLevel=5;setupMode=false;reviewMode=false;
    gameOver=null;_gameOverStatusKey=null;lastMove=null;gameClocks=null;
    _setSetupFEN(generateFEN(initState()));_importedStartMoveNum=1;
    const _m1=makeMv(gameState,{from:{row:6,col:4},to:{row:4,col:4},piece:gameState.board[6][4]});
    const _m2=makeMv(_m1,{from:{row:1,col:4},to:{row:3,col:4},piece:_m1.board[1][4]});
    stateHistory=[{state:cloneS(initState()),selectedSquare:null,legalMvs:[],moveRecords:[],lastMove:null,gameOver:null,clocks:null}];
    moveRecords=[{from:{row:6,col:4},to:{row:4,col:4},notation:'e4',san:'e4',color:'white'},{from:{row:1,col:4},to:{row:3,col:4},notation:'e5',san:'e5',color:'black'}];
    gameState=_m2;_redoStack=[];
    window.__liveFen=generateFEN(gameState);
    enterReview();reviewGoTo(1);
    window.__reviewFen=generateFEN(reviewStates[1].state);
    // v1.2.4 round-167 (K98): save through the REAL entry point and read the serialized
    //   record, so a save that writes the review board as the live board cannot hide
    //   behind a direct _recoveryBuildSnapshot() call.
    window.__saveResult=window._saveRecoverySnapshot(true);
    window.__snapReview=JSON.parse(localStorage.getItem('Regalia_recovery')||'null');
    exitReview();
    reviewMode=false;reviewStep=undefined;reviewStates=[];
    window.__evalsBefore=__liveEvals;window.__aiBefore=__ai;
    // v1.2.4 round-168 (C02): the ready state is EXPLICIT. Without it doAIMove()'s
    //   _engineReady guard masked a restore that dispatched the live position before review.
    _engineReady=true;
    window.__appliedReview=_recoveryApplySnapshot(__snapReview);
    window.__afterReview={mode:reviewMode,step:reviewStep,fens:reviewStates&&reviewStates.length?generateFEN(gameState):'',liveFen:generateFEN(gameState),evals:__liveEvals-__evalsBefore,ai:__ai-__aiBefore};
  `);
  check(run(s,'__snapReview.schemaVersion===3&&__snapReview.review&&__snapReview.review.active===true&&__snapReview.review.step===1'),'B1 a review at step 1 saves schema v3 with review.active/step',run(s,'__snapReview.review'));
  check(run(s,'__appliedReview===true&&__afterReview.mode===true&&__afterReview.step===1&&__afterReview.liveFen===__reviewFen'),'B1 restore re-enters review at the saved step k',run(s,'__afterReview'));
  check(run(s,'__afterReview.evals===0&&__afterReview.ai===0'),'B1 review restore does not dispatch a live-position eval or AI move',run(s,'__afterReview'));
  check(run(s,'__saveResult.attempted===true&&__saveResult.localOk===true&&__snapReview.exitSave===true'),'B1 the real save entry point wrote the exit snapshot',run(s,'({save:__saveResult,exitSave:__snapReview&&__snapReview.exitSave})'));
  check(run(s,'_engineReady===true'),'C02 the review-restore fixture ran with the engine READY (not masked by the guard)');
  run(s,`exitReview();window.__afterRestoreExit=generateFEN(gameState);`);
  check(run(s,'__afterRestoreExit===__liveFen'),'B1 leaving the restored review returns to the live position after 1... e5',run(s,'({got:__afterRestoreExit,want:__liveFen})'));
  // v2 compatibility: a snapshot without schemaVersion/review restores as a live game.
  run(s,`
    window.__snapV2=JSON.parse(JSON.stringify(__snapReview));delete __snapV2.schemaVersion;delete __snapV2.review;
    reviewMode=false;window.__aiBeforeV2=__ai;_engineReady=true;window.__appliedV2=_recoveryApplySnapshot(__snapV2);
    window.__v2Mode=reviewMode;window.__v2Step=reviewStep;window.__aiAfterV2=__ai-__aiBeforeV2;
  `);
  check(run(s,'__appliedV2===true&&__v2Mode===false&&(__v2Step===undefined||__v2Step===0)'),'B1 a legacy schema v2 snapshot applies as a live game (no review restore)',run(s,'({applied:__appliedV2,mode:__v2Mode,step:__v2Step})'));
  // v1.2.4 round-168 (C02) control: with the SAME position, colour and ready state, a
  //   non-review restore DOES dispatch one AI move — so the review case's __ai===0 is real.
  check(run(s,'__aiAfterV2===1'),'C02 control: the same live position without a review restore dispatches exactly one AI move',run(s,'({ai:__aiAfterV2})'));
  // round-169 (#113): explicit schemaVersion: 2 (no review field) is the documented
  //   compatibility shape; it must restore as a live game and dispatch one AI move too.
  run(s,`
    window.__snapV2Explicit=JSON.parse(JSON.stringify(__snapReview));
    __snapV2Explicit.schemaVersion=2;delete __snapV2Explicit.review;
    reviewMode=false;window.__aiBeforeV2E=__ai;_engineReady=true;
    window.__appliedV2E=_recoveryApplySnapshot(__snapV2Explicit);
    window.__v2EMode=reviewMode;window.__v2EStep=reviewStep;window.__aiAfterV2E=__ai-__aiBeforeV2E;
  `);
  check(run(s,'__appliedV2E===true&&__v2EMode===false&&(__v2EStep===undefined||__v2EStep===0)'),'B1 an explicit schemaVersion 2 snapshot applies as a live game',run(s,'({applied:__appliedV2E,mode:__v2EMode,step:__v2EStep})'));
  check(run(s,'__aiAfterV2E===1'),'C02 control: the explicit schemaVersion 2 restore dispatches exactly one AI move',run(s,'({ai:__aiAfterV2E})'));
});

console.log('round114-recovery-v2-contract: passed='+passed+' failed='+failed+(rev?' rev='+rev:''));
if(failed)process.exitCode=1;
