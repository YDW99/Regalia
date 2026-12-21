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

/* v1.2.4 round-112 (F-05a / F-05b) — the MultiPV display must follow the
 * current setting and the current hint.
 *
 * F-05a: getHint() cleared _multiPVLines / _multiPVResult but NOT the display
 *        cache, so a first progress carrying the SAME signature reported
 *        "nothing changed" and the bar stayed on "思考中...".
 * F-05b: setConfigMultiPV() only cleared the lines when the setting dropped
 *        to <= 1, so an 8 -> 4 downgrade kept lines 5..8 as phantom lines.
 *
 * Assertions: prune on every downgrade (in-progress lines), prune the final
 * result too, an upgrade must not drop anything, entries without an index
 * survive, _clearMultiPVDisplayCache empties the cache, and getHint() really
 * calls it. 7 assertions. */
const fs=require('fs'),path=require('path'),vm=require('vm');
const root=path.resolve(__dirname,'../..');
const SRC=path.join(root,'src/main/assets/chess.src');
// build-chess.py order; ai-bridge.js / ui-interactions.js carry the MultiPV state.
const MODULES=['position-notation.js','evaluation-report.js','game-logic.js','chess960.js','pgn-standard.js','state-store.js',
               'ai-bridge.js','tablebase.js','eco-data.js','ui-gameflow.js',
               'ui-interactions.js','ui.js'];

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
vm.runInContext(combined+
  '\n;globalThis.__api={setConfigMultiPV,onMultiPVProgress,_pruneMultiPVLines,_clearMultiPVDisplayCache,'+
  'getLines:()=>_multiPVLines,setLines:(v)=>{_multiPVLines=v;},'+
  'getResult:()=>_multiPVResult,setResult:(v)=>{_multiPVResult=v;},'+
  'getCached:()=>_cachedMultiPV,getDisplayCache:()=>_multiPVDisplayCache,'+
  'setDisplayCache:(v)=>{_multiPVDisplayCache=v;},'+
  'setEngineSettings:(v)=>{engineSettingsData=v;},importSettings:(r)=>onSettingsImported(r),'+
  'stubUi:()=>{showToast=function(){};render=function(){};renderInternal=function(){};}};',ctx,{filename:'chess.src.js'});
const G=ctx.__api;

function eightLines(){const a=[];for(let i=1;i<=8;i++)a.push({index:i,scoreCp:i*10,pv:'e2e4'});return a;}

/* --- F-05b: every downgrade prunes the in-progress lines --- */
G.setConfigMultiPV(8);
G.setLines(eightLines());
check(G.getCached()===8,'setup: MultiPV is 8');
G.setConfigMultiPV(4);
const kept=(G.getLines()||[]).map(p=>p.index);
check(kept.length===4&&kept.every(i=>i<=4),'8 -> 4 prunes the in-progress lines to index <= 4','kept='+JSON.stringify(kept));

/* --- F-05b: the final result is pruned too --- */
G.setConfigMultiPV(8);
G.setResult(eightLines());
G.setConfigMultiPV(3);
const keptRes=(G.getResult()||[]).map(p=>p.index);
check(keptRes.length===3&&keptRes.every(i=>i<=3),'8 -> 3 prunes the final result too','kept='+JSON.stringify(keptRes));

/* --- F-05b: an upgrade must not drop anything --- */
G.setConfigMultiPV(2);
G.setLines(eightLines());
G.setConfigMultiPV(8);
check((G.getLines()||[]).length===8,'an upgrade keeps every line');

/* --- F-05b: entries without an index cannot be attributed and must survive --- */
const mixed=[{index:1},{scoreCp:5},{index:9}];
check(G._pruneMultiPVLines(mixed,4).length===2,'entries without an index survive the prune');

/* --- round-117 (R117-04): a LATE progress from a larger MultiPV must not
   re-enter the store after a downgrade. The lightweight hint path already
   filtered this; the store and the full render did not. --- */
G.setConfigMultiPV(8);
G.setLines(eightLines());
G.setConfigMultiPV(4);
G.onMultiPVProgress({index:8,scoreCp:80,pv:'e2e4'});
check(!(G.getLines()||[]).some(p=>p.index===8),'a late index above the current cap is rejected','lines='+JSON.stringify((G.getLines()||[]).map(p=>p.index)));
G.onMultiPVProgress({index:2,scoreCp:77,pv:'d2d4'});
const line2=(G.getLines()||[]).find(p=>p.index===2);
check(!!line2&&line2.scoreCp===77&&line2.pv==='d2d4','an in-range index is stored AND replaces the previous value');
// v1.2.4 round-139j: an index exactly AT the cap must still refresh — with only index 2 covered,
//   a callback that wrote `index >= cap` instead of `index > cap` would pass.
G.onMultiPVProgress({index:4,scoreCp:66,pv:'g1f3'});
const line4=(G.getLines()||[]).find(p=>p.index===4);
check(!!line4&&line4.scoreCp===66&&line4.pv==='g1f3','R139j an index exactly at the cap is stored AND replaces the previous value');
G.onMultiPVProgress({scoreCp:5,pv:'e2e4'});
check((G.getLines()||[]).some(p=>p.index==null),'an entry without an index still survives');

/* --- F-05a: clearing the display cache really empties it --- */
G.setDisplayCache({['1|white|20|0|e2e4']:{html:'x'}});
G._clearMultiPVDisplayCache();
const dc=G.getDisplayCache();
check(!dc||Object.keys(dc).length===0,'_clearMultiPVDisplayCache empties the display cache');

/* --- F-05a: getHint() must call it --- */
const hintSrc=fs.readFileSync(path.join(SRC,'ui-interactions.js'),'utf8');
const start=hintSrc.indexOf('function getHint(');
const end=hintSrc.indexOf('\nfunction ',start+1);
const body=hintSrc.slice(start,end>start?end:start+4000);
check(body.indexOf('_clearMultiPVDisplayCache(')!==-1,'getHint() calls _clearMultiPVDisplayCache()');

/* --- v1.2.4 round-159 (N38/N39), round-160 (N36): an IMPORTED cap must prune through the real
   onSettingsImported() path — the info bar renders _multiPVLines with no cap filter, and a
   source-text match alone could sit in dead code. --- */
G.stubUi();
G.setConfigMultiPV(8);
G.setLines(eightLines());
G.setResult(eightLines());
G.setEngineSettings({multiPV:1});
G.importSettings({success:true,keys:[]});
const keptN39=(G.getLines()||[]).map(p=>p.index),resultN39=(G.getResult()||[]).map(p=>p.index);
check(keptN39.length===0&&resultN39.length===1&&resultN39[0]===1,'N39 an imported MultiPV cap of 1 drops every in-progress line and the result keeps only index 1','lines='+JSON.stringify(keptN39)+' result='+JSON.stringify(resultN39));
G.setConfigMultiPV(8);
G.setLines(eightLines());
G.setResult(eightLines());
G.setEngineSettings({multiPV:4});
G.importSettings({success:true,keys:[]});
const keptImp=(G.getLines()||[]).map(p=>p.index),keptResult=(G.getResult()||[]).map(p=>p.index);
check(keptImp.length===4&&keptImp.every(i=>i>=1&&i<=4)&&keptResult.length===4&&keptResult.every(i=>i>=1&&i<=4),'N36 an imported MultiPV cap of 4 keeps only indices 1..4','lines='+JSON.stringify(keptImp)+' result='+JSON.stringify(keptResult));
console.log('multipv-display-test passed='+passed+' total='+total);
