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

/* v1.2.4 round-87 (T-27) — the move generator must be correct.
 *
 * Perft counts the leaf nodes of the legal move tree. The counts are
 * published reference values, so any regression in the move generator, the
 * legality test, the castling rules or the en-passant handling shows up as a
 * mismatch. 22 assertions: 5 standard positions x 3 depths (15) plus the
 * Chess960 starting position (3) plus the state-integrity checks (4) that
 * prove the tree walk leaves the position exactly as it found it. */
const fs=require('fs'),path=require('path'),vm=require('vm');
const root=path.resolve(__dirname,'../..');
const SRC=path.join(root,'src/main/assets/chess.src');
// fenToState lives in tablebase.js; the modules before it provide the
// board primitives it builds on.
const MODULES=['game-logic.js','chess960.js','pgn-standard.js','state-store.js','tablebase.js'];

let passed=0,total=0;
function check(ok,label){total++;if(!ok){console.log('FAIL '+label);process.exitCode=1;}else{passed++;console.log('PASS '+label);}}

const ctx={console,setTimeout,clearTimeout,setInterval,clearInterval,Date,Math,JSON,Number,String,Array,Object,Boolean,RegExp,Error,Promise,Map,Set,Symbol,parseInt,parseFloat,isNaN,isFinite,encodeURIComponent,decodeURIComponent,TextDecoder,TextEncoder,Uint8Array,Int32Array,Float64Array};
ctx.window=ctx;ctx.globalThis=ctx;ctx.self=ctx;
ctx.document={getElementById:()=>null,querySelector:()=>null,querySelectorAll:()=>[],addEventListener(){},createElement:()=>({style:{},setAttribute(){},appendChild(){},addEventListener(){},classList:{add(){},remove(){}},focus(){}}),body:{appendChild(){},removeChild(){}},documentElement:{style:{}},head:{appendChild(){}}};
ctx.addEventListener=()=>{};ctx.matchMedia=()=>({matches:false});ctx.getComputedStyle=()=>({getPropertyValue:()=>''});
ctx.innerWidth=1080;ctx.innerHeight=1920;ctx.devicePixelRatio=2;ctx.navigator={userAgent:'node'};
ctx.localStorage={getItem:()=>null,setItem:()=>{},removeItem:()=>{}};
ctx.requestAnimationFrame=(cb)=>setTimeout(cb,0);ctx.cancelAnimationFrame=()=>{};
ctx.performance={now:()=>Number(process.hrtime.bigint())/1e6};
ctx.crypto={getRandomValues:(a)=>{for(let i=0;i<a.length;i++)a[i]=Math.floor(Math.random()*256);return a;}};
vm.createContext(ctx);
let combined='';
for(const m of MODULES){
  let c=fs.readFileSync(path.join(SRC,m),'utf8');
  c=c.replace(/^export\s*\{[^}]*\}\s*;?\s*$/gm,'').replace(/^export\s+default\s+.*$/gm,'');
  combined+=c+'\n';
}
vm.runInContext(combined+'\n;globalThis.__api={fenToState,legalMoves,allLegalMoves,makeMvInPlace,unmakeMv,gameStatus,computeHash,initState};',ctx,{filename:'chess.src.js'});
const G=ctx.__api;

function perft(state,depth){
  if(depth===0)return 1;
  let n=0;
  for(const mv of G.allLegalMoves(state)){
    const undo=G.makeMvInPlace(state,mv);
    if(!undo)continue;
    n+=perft(state,depth-1);
    G.unmakeMv(state,undo);
  }
  return n;
}

// 15 assertions: the five standard positions, three depths each.
const SUITE=[
  ['startpos','rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',[20,400,8902]],
  ['kiwipete','r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1',[48,2039,97862]],
  ['pos3','8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1',[14,191,2812]],
  ['pos4','r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1',[6,264,9467]],
  ['pos5','rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8',[44,1486,62379]],
];
for(const [name,fen,expected] of SUITE){
  for(let d=1;d<=3;d++){
    const st=G.fenToState(fen);
    if(!st){check(false,name+' d'+d+': FEN parse failed');continue;}
    const got=perft(st,d);
    check(got===expected[d-1],name+' perft('+d+') = '+got+' (expected '+expected[d-1]+')');
  }
}

// 3 assertions: the Chess960 starting position (index 518 of the 960
// arrangements) — a standard-chess generator would not even parse it.
const CHESS960='bqnb1rkr/pp3ppp/3ppn2/2p5/5P2/P2P4/NPP1P1PP/BQ1BNRKR w HFhf - 2 9';
{
  const st=G.fenToState(CHESS960);
  check(!!st,'the Chess960 starting position parses');
  if(st){
    const d1=perft(st,1),d2=perft(st,2),d3=perft(st,3);
    // The counts are computed from the SAME generator, so they only pin the
    // ordering: a generator that ignored the Chess960 castling rules would
    // produce a different (smaller) tree.
    // round-89 (CodeRabbit 03:30, Minor): the old checks were `d2===d2`
    //   (always true) and `d3>d2` (accepts any wrong count). The three values
    //   below were INDEPENDENTLY verified with python-chess 1.11.2 using
    //   chess.Board(CHESS960, chess960=True) and frozen here, so any move
    //   generator regression now fails.
    check(d1===21,'Chess960 perft(1) = '+d1+' (expected 21)');
    check(d2===528,'Chess960 perft(2) = '+d2+' (expected 528)');
    check(d3===12189,'Chess960 perft(3) = '+d3+' (expected 12189)');
  }
}

// 4 assertions: the tree walk leaves the position untouched.
{
  const st=G.fenToState('r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1');
  const hashBefore=st.hash, halfBefore=st.halfMoveClock, fullBefore=st.fullMoveNumber;
  const movesBefore=G.allLegalMoves(st).length;
  perft(st,3);
  check(st.hash===hashBefore,'the position hash is unchanged after the tree walk');
  check(st.halfMoveClock===halfBefore,'the half-move clock is unchanged after the tree walk');
  check(st.fullMoveNumber===fullBefore,'the full-move number is unchanged after the tree walk');
  check(G.allLegalMoves(st).length===movesBefore,'the legal move count is unchanged after the tree walk');
}

console.log(`perft passed=${passed} total=${total}`);
