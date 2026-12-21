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

/* Exercise the real eval-cache closure with deterministic in-memory backends. */
const fs=require('fs'),path=require('path'),vm=require('vm');
const root=path.resolve(__dirname,'../..');
const source=fs.readFileSync(path.join(root,'src/main/assets/chess.src/ai-bridge.js'),'utf8');
// Include the production schema normaliser used by the cache constructor.
const start=source.indexOf('const _REVIEW_EVAL_CACHE_SCHEMA=2;');
const endMarker='}();\n// v1.0.4 Round-5 Rev20: Expose';
const end=source.indexOf(endMarker,start);
if(start<0||end<0)throw new Error('cache closure anchors not found');
let closure=source.slice(start,end+4);
closure=closure.replace('let _dirty=false;','let _dirty=false; this._isDirty=()=>_dirty;');
if(!closure.includes('this._isDirty'))throw new Error('dirty instrumentation failed');
let passed=0,total=0;
function check(ok,label){total++;if(!ok){console.log('FAIL '+label);process.exitCode=1;}else{passed++;console.log('PASS '+label);}}
function make(opts={}){
  const timers=new Map();let nextTimer=1;const calls={file:0,legacy:0,local:0};
  const localStorage={getItem:()=>null,setItem:()=>{calls.local++;if(opts.local==='throw')throw new Error('local');}};
  const bridge={loadEvalCacheSync:()=>null,persistentGet:()=>null};
  if(opts.file!==undefined){bridge.saveEvalCacheSync=(json)=>{calls.file++;calls.fileJson=json;if(opts.file==='throw')throw new Error('file');return opts.file;};}
  if(opts.legacy!==undefined){bridge.persistentSetSync=(k,json)=>{calls.legacy++;calls.legacyJson=json;if(opts.legacy==='throw')throw new Error('legacy');return opts.legacy;};}
  if(opts.load!==undefined){bridge.loadEvalCacheSync=()=>opts.load;}
  const ctx=vm.createContext({console:{warn:()=>{}},localStorage,_batchWriteMode:false,_reviewEvalRequestedStep:-1,
    _reviewGameToken:()=>(opts.token===undefined?'':opts.token),
    setTimeout:fn=>{const id=nextTimer++;timers.set(id,fn);return id;},clearTimeout:id=>timers.delete(id)});
  if(opts.bridge!==false)ctx.AndroidBridge=bridge;
  vm.runInContext(closure,ctx,{filename:'ai-bridge-cache.closure.js'});
  const cache=vm.runInContext('_reviewEvalCache',ctx);
  return {cache,calls,timers,set:(name,value)=>{opts[name]=value;},runTimer:()=>{const first=timers.entries().next();if(first.done)return false;const [id,fn]=first.value;timers.delete(id);fn();return true;}};
}
{
  const x=make({file:true,legacy:true});x.cache.clear();check(!x.cache._isDirty(),'file success clears forced dirty');
  // v1.2.4 round-124 (B9): the fallback must carry the SAME record as the primary —
  //   a failed atomic replace then still leaves a readable newer generation.
  check(x.calls.file===1&&x.calls.legacy===1&&x.calls.fileJson===x.calls.legacyJson,'B9 the fallback carries the same record even when the primary succeeds');
  {
    const w=make({file:true,legacy:true});
    w.cache.set(1,{eval:12,mate:0,depth:1,seldepth:1});
    w.cache._flushSync();
    const rec=JSON.parse(w.calls.fileJson);
    check(rec.recordSchema===1&&Number.isFinite(rec.generation)&&rec.generation>=1&&typeof rec.checksum==='number'&&Array.isArray(rec.entries)&&rec.entries.length===1&&typeof rec.token==='string','B9 one record carries schema, generation, checksum, token and entries');
    // A corrupted record is rejected; a valid one loads.
    const good=w.calls.fileJson;
    const bad=JSON.parse(good);bad.checksum=(bad.checksum+1)>>>0;
    const y=make({file:true,legacy:true,load:JSON.stringify(bad)});
    check(y.cache.peek(1)===undefined,'B9 a record whose checksum does not match is rejected');
    const z=make({file:true,legacy:true,load:good});
    check(z.cache.peek(1)!==undefined&&z.cache.recordToken()===rec.token,'B9 a valid record loads with its entries and token');
  }
}
{
  // v1.2.4 round-139j: a non-empty injected token must survive the persistence boundary —
  //   comparing rec.token with itself passes even when the writer drops it or the reader
  //   always returns ''.
  const w=make({file:true,legacy:true,token:'tok-write-r139j'});
  w.cache.set(1,{eval:12,mate:0,depth:1,seldepth:1});
  w.cache._flushSync();
  const rec=JSON.parse(w.calls.fileJson);
  const z=make({file:true,legacy:true,load:w.calls.fileJson,token:'tok-read-r139j'});
  check(rec.token==='tok-write-r139j'&&z.cache.recordToken()==='tok-write-r139j','R139j a non-empty game token survives the write and the reload');
}
{
  const x=make({file:false,legacy:true});x.cache.clear();check(!x.cache._isDirty()&&x.calls.legacy===1,'synchronous legacy success clears after file failure');
}
{
  const x=make({file:'throw',legacy:true});x.cache.clear();check(!x.cache._isDirty(),'legacy success clears after file exception');
}
{
  const x=make({file:false,legacy:false});x.cache.clear();check(x.cache._isDirty(),'all durable backends false retain dirty');
}
{
  const x=make({bridge:false});x.cache.clear();check(x.cache._isDirty()&&x.calls.local===1,'localStorage-only success is not durable');
}
{
  const x=make({file:true,local:'throw'});x.cache.clear();check(!x.cache._isDirty(),'localStorage failure does not negate file success');
}
{
  const x=make({file:false,legacy:false,local:'throw'});x.cache.clear();check(x.cache._isDirty(),'all write failures retain dirty');
}
{
  const x=make({file:1});x.cache.clear();check(x.cache._isDirty(),'truthy non-boolean file result is rejected');
}
{
  const x=make({file:false,legacy:1});x.cache.clear();check(x.cache._isDirty(),'truthy non-boolean legacy result is rejected');
}
{
  const x=make({file:false,legacy:false});x.cache.clear();const before=x.calls.file;x.set('file',true);x.cache._flushSync();check(!x.cache._isDirty()&&x.calls.file===before+1,'later flush retries and clears on durable success');
}
{
  const x=make({file:'throw',legacy:'throw'});x.cache.clear();const writes=x.calls.file;x.cache._flushSync();check(x.cache._isDirty()&&x.calls.file===writes+1,'exceptions are retryable on a later flush');
}
{
  const x=make({file:true});x.cache.set(1,{eval:10});const dirtyBefore=x.cache._isDirty();const ran=x.runTimer();check(dirtyBefore&&ran&&!x.cache._isDirty(),'debounce success clears only after write');
}
{
  const x=make({file:false,legacy:false});x.cache.set(1,{eval:10});x.runTimer();check(x.cache._isDirty(),'debounce failure retains dirty');
}
{
  const x=make({file:true});x.cache._flushSync();check(x.calls.file===0&&x.calls.local===0,'clean flush performs no redundant write');
}
{
  const x=make({file:true});x.cache.set(1,{eval:10});x.cache._flushSync();check(x.calls.file===1&&x.timers.size===0&&!x.cache._isDirty(),'flush cancels timer and writes once');
}
{
  const x=make({legacy:true});x.cache.clear();check(!x.cache._isDirty()&&x.calls.legacy===1,'legacy backend works when file API is absent');
}
{
  const x=make({file:false});x.cache.clear();check(x.cache._isDirty(),'file failure without legacy API retains dirty');
}
{
  const x=make({file:false,legacy:false});x.cache.clear();x.cache.set(2,{eval:20});x.runTimer();check(x.cache._isDirty()&&x.calls.file===2,'a later mutation retries after forced failure');
}
/* --- v1.2.4 round-159 (N35): the review game token must identify the START POSITION.
 * computeHash() is a 32-bit Zobrist hash that ignores the Chess960 rook-file fields, so two
 * different starts could share one token and adopt each other's evals. --- */
{
  const SRC=path.join(root,'src/main/assets/chess.src');
  const MODULES=['position-notation.js','evaluation-report.js','game-logic.js','chess960.js','pgn-standard.js','state-store.js','ai-bridge.js','tablebase.js','eco-data.js','ui-gameflow.js','ui-interactions.js','ui.js'];
  const tctx={console,setTimeout,clearTimeout,setInterval,clearInterval,Date,Math,JSON,Number,String,Array,Object,Boolean,RegExp,Error,Promise,Map,Set,Symbol,parseInt,parseFloat,isNaN,isFinite,encodeURIComponent,decodeURIComponent,TextDecoder,TextEncoder,Uint8Array,Int32Array,Float64Array};
  tctx.window=tctx;tctx.globalThis=tctx;tctx.self=tctx;
  tctx.document={getElementById:()=>null,querySelector:()=>null,querySelectorAll:()=>[],addEventListener(){},createElement:()=>({style:{},setAttribute(){},appendChild(){},addEventListener(){},classList:{add(){},remove(){}},focus(){}}),body:{appendChild(){},removeChild(){}},documentElement:{style:{}},head:{appendChild(){}}};
  tctx.addEventListener=()=>{};tctx.matchMedia=()=>({matches:false});tctx.getComputedStyle=()=>({getPropertyValue:()=>''});
  tctx.innerWidth=1080;tctx.innerHeight=1920;tctx.devicePixelRatio=2;tctx.navigator={userAgent:'node'};
  tctx.localStorage={getItem:()=>null,setItem:()=>{},removeItem:()=>{}};
  tctx.requestAnimationFrame=(cb)=>setTimeout(cb,0);tctx.cancelAnimationFrame=()=>{};
  tctx.performance={now:()=>Number(process.hrtime.bigint())/1e6};
  tctx.crypto={getRandomValues:(a)=>{for(let i=0;i<a.length;i++)a[i]=Math.floor(Math.random()*256);return a;}};
  vm.createContext(tctx);
  let combined='';
  for(const m of MODULES){
    let c=fs.readFileSync(path.join(SRC,m),'utf8');
    c=c.replace(/^export\s*\{[^}]*\}\s*;?\s*$/gm,'').replace(/^export\s+default\s+.*$/gm,'');
    combined+=c+'\n';
  }
  vm.runInContext(combined+'\n;globalThis.__tok={tok:_reviewGameToken,parse:_parseReviewGameToken,key:_positionKey,hash:computeHash,init:initState,setBase:(s)=>{reviewBaseState=s;},setMoves:(m)=>{moveRecords=m;}};',tctx,{filename:'chess.src.js'});
  const T=tctx.__tok;
  const a=T.init(),b=T.init();
  b.castlingRights.whiteKingsideRookFile=5; // Chess960: same pieces, different designated rook
  T.setBase(a);T.setMoves([{notation:'e4'},{notation:'e5'}]);
  const tokA=T.tok(),parsed=T.parse(tokA);
  check(!!parsed&&parsed.start===T.key(a)&&parsed.moves.length===2,'N35 the token round-trips with the canonical position key as its start');
  check(T.hash(a)===T.hash(b)&&T.key(a)!==T.key(b),'N35 two Chess960 starts share one Zobrist hash but not one position key');
  T.setBase(b);
  check(T.tok()!==tokA,'N35 a start that differs only in its designated rook yields a different token');
  const legacy=T.parse(String(T.hash(a))+':1,2');
  check(!!legacy&&typeof legacy.start==='number'&&legacy.moves.length===2,'N35 a pre-round-159 numeric token still parses (upgrade adoption)');
  check(T.parse('not-a-token')===null,'N35 an unrecognised start is rejected');
}
console.log(`eval-persistence passed=${passed} total=${total}`);
