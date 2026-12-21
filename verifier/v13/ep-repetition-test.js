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

/* v1.2.4 round-112 (F-01) — the repetition hash must not split one FIDE
 * position into two.
 *
 * FIDE 9.2.2: two positions are the same when the side to move, the pieces,
 * the castling rights AND the set of possible moves are the same. An
 * en-passant target therefore only makes a position different when the
 * en-passant capture is actually LEGAL. The old code XORed the en-passant
 * zobrist component for EVERY position carrying an enPassantTarget, so a
 * PINNED en-passant target produced a second hash for what is one FIDE
 * position, and the threefold/fivefold counters under-counted.
 *
 * Assertions: pinned EP collapses to the no-EP hash (2), a legal EP still
 * distinguishes the position (2), the legality trial never touches posCount
 * (1), incremental and full hashes agree (1), unmakeMv restores the exact
 * hash (1), the generator still excludes the illegal EP capture (1), and a
 * real 4-ply repetition cycle still reaches claim_repetition then
 * draw_5fold (2). 11 assertions. */
const fs=require('fs'),path=require('path'),vm=require('vm');
const root=path.resolve(__dirname,'../..');
const SRC=path.join(root,'src/main/assets/chess.src');
const MODULES=['position-notation.js','evaluation-report.js','game-logic.js','chess960.js','pgn-standard.js','state-store.js','tablebase.js'];

let passed=0,total=0;
function check(ok,label,extra){total++;if(!ok){console.log('FAIL '+label+(extra?'  '+extra:''));process.exitCode=1;}else{passed++;console.log('PASS '+label+(extra?'  '+extra:''));}}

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
vm.runInContext(combined+'\n;globalThis.__api={fenToState,allLegalMoves,makeMv,makeMvInPlace,unmakeMv,gameStatus,computeHash,initState,_repetitionEpKey};',ctx,{filename:'chess.src.js'});
const G=ctx.__api;

function moveBy(s,fr,fc,tr,tc){
  return G.allLegalMoves(s).find(m=>m.from&&m.from.row===fr&&m.from.col===fc&&m.to&&m.to.row===tr&&m.to.col===tc);
}

/* --- A. pinned en passant: the EP right exists on paper only --- */
const pinned=G.fenToState('3rk3/4p3/8/3P4/3K4/8/8/8 b - - 0 1');
const push=moveBy(pinned,1,4,3,4);
check(!!push,'pinned setup: e7-e5 is available');
const afterPush=structuredClone(pinned);
G.makeMvInPlace(afterPush,push);
check(G._repetitionEpKey(afterPush)===null,'pinned EP -> _repetitionEpKey returns null');
const noEp=structuredClone(afterPush);
noEp.enPassantTarget=null;
check(G.computeHash(afterPush)===G.computeHash(noEp),
  'pinned EP: hash WITH ep == hash WITHOUT ep',
  'with='+G.computeHash(afterPush)+' without='+G.computeHash(noEp));
check(!G.allLegalMoves(afterPush).some(m=>m.to&&m.to.row===2&&m.to.col===4),
  'pinned EP: the generator still excludes d5xe6');

/* --- B. legal en passant must keep distinguishing the position --- */
const free=G.fenToState('4k3/4p3/8/3P4/8/8/8/4K3 b - - 0 1');
const freePush=moveBy(free,1,4,3,4);
const afterFree=structuredClone(free);
G.makeMvInPlace(afterFree,freePush);
check(G._repetitionEpKey(afterFree)!==null,'legal EP -> _repetitionEpKey returns an index');
const freeNoEp=structuredClone(afterFree);
freeNoEp.enPassantTarget=null;
check(G.computeHash(afterFree)!==G.computeHash(freeNoEp),'legal EP: hash WITH ep != hash WITHOUT ep');
// v1.2.4 round-118 (R118-04): the stored-hash assertions further down use a plain
//   king move, so an incremental update that forgets the en-passant term would
//   still pass them. Assert the STORED hash on the EP-creating push and after the
//   EP right is gone.
check(afterPush.hash===G.computeHash(afterPush),'the EP-creating push stores the hash it computed');
check(afterFree.hash===G.computeHash(afterFree),'the EP-creating double push stores the hash it computed');
// v1.2.4 round-119 (R119-01): afterFree is the state right after the black double
//   push, so white STILL holds the en-passant right — the previous label claimed
//   "EP right gone" without ever performing that transition, so an incremental
//   update that forgets to REMOVE the stale EP term went undetected. Make a quiet
//   white move (not the EP capture) and assert the stored hash there.
const epLost=structuredClone(afterFree);
const epTarget=afterFree.enPassantTarget;
const quietMove=(G.allLegalMoves(epLost)||[]).find(m=>m&&m.from&&m.to
  &&!(epTarget&&epTarget.row!=null&&m.to.row===epTarget.row&&m.to.col===epTarget.col));
check(!!quietMove,'a non-EP-capture white move exists after the double push');
if(quietMove){
  G.makeMvInPlace(epLost,quietMove);
  check(G._repetitionEpKey(epLost)===null,'the EP right is really gone after the quiet move');
  check(epLost.hash===G.computeHash(epLost),'losing the EP right stores the hash it computed');
}

/* --- C. the legality trial must be pure --- */
const before=JSON.stringify([...(afterPush.posCount||new Map())]);
for(let i=0;i<50;i++)G._repetitionEpKey(afterPush);
check(before===JSON.stringify([...(afterPush.posCount||new Map())]),'trial does not pollute posCount');

/* --- D. incremental == full, and unmakeMv is exact --- */
// round-169 (#87): clone afterFree (the real en-passant-right state produced by
//   the double push); the old fixture wrote a non-existent epTarget field.
const s2=structuredClone(afterFree);
check(G._repetitionEpKey(s2)!==null,'D fixture carries a legal en-passant right');
const mv=G.allLegalMoves(s2)[0];
const h0=G.computeHash(s2);
const undo=G.makeMvInPlace(s2,mv);
const hInc=G.computeHash(s2);
const ns=G.makeMv(structuredClone(afterFree),mv);
check(hInc===G.computeHash(ns),'makeMvInPlace hash == makeMv hash');
// v1.2.4 round-117 (R117-13): the assertions above compare RECOMPUTED hashes, so
//   a wrong incremental value stored in s2.hash would still pass them — and
//   game-logic.js updates posCount from s.hash, so that error would silently
//   change repetition detection. Assert the STORED value as well.
check(s2.hash===G.computeHash(s2),'makeMvInPlace stores the hash it computed');
check(ns.hash===G.computeHash(ns),'makeMv stores the hash it computed');
G.unmakeMv(s2,undo);
check(G.computeHash(s2)===h0,'unmakeMv restores the exact hash');
check(s2.hash===h0,'unmakeMv restores the stored hash, not only the recomputed one');

/* --- E. the repetition thresholds must still fire in a real cycle --- */
const st=G.fenToState('k7/p7/8/8/8/8/P7/K7 w - - 0 1');
let claimSeen=false,fivefoldSeen=false;
const CYCLE=[[7,0,7,1],[0,0,0,1],[7,1,7,0],[0,1,0,0]];
for(let cycle=0;cycle<5;cycle++){
  for(const [fr,fc,tr,tc] of CYCLE){
    const m=moveBy(st,fr,fc,tr,tc);
    if(!m)break;
    G.makeMvInPlace(st,m);
    const status=String(G.gameStatus(st));
    if(/claim/i.test(status))claimSeen=true;
    if(/5fold|five/i.test(status))fivefoldSeen=true;
  }
}
check(claimSeen,'threefold claim threshold still fires');
check(fivefoldSeen,'fivefold threshold still fires','final='+G.gameStatus(st));

console.log('ep-repetition-test passed='+passed+' total='+total);
