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

/* Round 114 R-30: deterministic ownership tests for the production PGN worker. */
'use strict';
const fs=require('fs'),path=require('path'),vm=require('vm'),{execFileSync}=require('child_process');
const root=path.resolve(__dirname,'../..'),relative='src/main/assets/chess.src/tablebase.js';
const at=process.argv.indexOf('--git-rev'),rev=at>=0?process.argv[at+1]:null;
const source=rev?execFileSync('git',['show',rev+':'+relative],{cwd:root,encoding:'utf8'}):fs.readFileSync(path.join(root,relative),'utf8');
const start=source.indexOf('const _PGN_WORKER_MIN_BYTES'),end=source.indexOf('function _pgnNotifyMultiGame');
const cancelStart=source.indexOf('function cancelPGNImport()'),cancelEnd=source.indexOf('\n}',cancelStart)+2;
if(start<0||end<0||cancelStart<0||cancelEnd<2)throw new Error('PGN worker production block not found');
const block=source.slice(start,end)+'\n'+source.slice(cancelStart,cancelEnd);
let passed=0,failed=0;
function check(ok,label){if(ok){passed++;console.log('PASS '+label);}else{failed++;console.log('FAIL '+label);}}
const flush=()=>new Promise(resolve=>setImmediate(resolve));

function harness(){
  const h={workers:[],revoked:[],timers:new Map(),timerSeq:0,throwConstruction:false,throwPost:false,warnings:[]};
  class FakeWorker{
    constructor(url){
      if(h.throwConstruction){h.throwConstruction=false;throw new Error('constructor sentinel');}
      this.url=url;this.listeners={message:[],error:[]};this.posted=[];this.terminated=false;h.workers.push(this);
    }
    addEventListener(type,fn){this.listeners[type].push(fn);}
    removeEventListener(type,fn){const a=this.listeners[type],i=a.indexOf(fn);if(i>=0)a.splice(i,1);}
    postMessage(msg){if(h.throwPost)throw new Error('post sentinel');this.posted.push(msg);}
    terminate(){this.terminated=true;}
    emit(type,event){for(const fn of this.listeners[type].slice())fn(event);}
  }
  const sandbox={console:{warn(...a){h.warnings.push(a.join(' '));},error(){}},Promise,JSON,Error,String,Number,Array,Object,
    Blob:class{constructor(parts){this.parts=parts;}},Worker:FakeWorker,
    URL:{createObjectURL(){return 'blob:test/'+(h.workers.length+h.revoked.length+1);},revokeObjectURL(url){h.revoked.push(url);}},
    setTimeout(fn,ms){const id=++h.timerSeq;h.timers.set(id,{fn,ms});return id;},clearTimeout(id){h.timers.delete(id);}};
  vm.createContext(sandbox);vm.runInContext(block,sandbox,{filename:'pgn-worker.production.js'});
  vm.runInContext("_pgnWorkerSource=function(){return 'fake worker source';};",sandbox);
  h.sandbox=sandbox;h.FakeWorker=FakeWorker;
  h.request=()=>vm.runInContext("_pgnParseInWorker('large pgn')",sandbox);
  h.cancel=()=>vm.runInContext('cancelPGNImport()',sandbox);
  h.state=code=>vm.runInContext(code,sandbox);
  return h;
}
function observe(p){const o={settled:0,value:undefined};p.then(v=>{o.settled++;o.value=v;},e=>{o.settled++;o.error=e;});return o;}
function cleanup(h,w,label){
  check(w.terminated===true,label+': worker terminated');
  check(h.revoked.includes(w.url),label+': Blob URL revoked');
  check(w.listeners.message.length===0&&w.listeners.error.length===0,label+': both listeners removed');
  check(h.timers.size===0,label+': timeout cleared');
  check(h.state('_pgnWorker===null&&_pgnWorkerUrl===null'),label+': global worker ownership cleared');
  check(h.state("typeof _pgnWorkerRequest==='undefined'||_pgnWorkerRequest===null"),label+': active request ownership cleared');
}
function success(w){const id=w.posted[0].id;w.emit('message',{data:{id,ok:true,result:{moves:['e4']},len:9,head:'large pg'}});}
(async()=>{
  {
    const h=harness(),p=h.request(),o=observe(p),w=h.workers[0];await flush();
    check(h.timers.size===1&&Array.from(h.timers.values())[0].ms===30000,'one 30-second request timeout is armed');
    w.emit('message',{data:{id:w.posted[0].id+1,ok:true}});await flush();
    check(o.settled===0,'a reply with the wrong request id cannot settle the request');
    success(w);await flush();
    check(o.settled===1&&o.value&&o.value.ok===true&&o.value.result.moves[0]==='e4','successful reply settles once with its own result');
    cleanup(h,w,'success');const before=o.settled;w.emit('error',{message:'late error'});await flush();
    check(o.settled===before,'late events after success are inert');
  }
  {
    const h=harness(),p=h.request(),o=observe(p),w=h.workers[0],timer=Array.from(h.timers.keys())[0];
    h.timers.get(timer).fn();h.timers.delete(timer);await flush();
    check(o.settled===1&&o.value===null,'timeout resolves once for the synchronous fallback');
    cleanup(h,w,'timeout');
    const p2=h.request(),o2=observe(p2),w2=h.workers[1];
    check(w2&&w2!==w&&w2.terminated===false,'the next import receives a fresh worker after timeout');
    if(w2){
      success(w2);await flush();check(o2.settled===1&&o2.value&&o2.value.ok===true,'the next import succeeds without a stale busy worker');
      cleanup(h,w2,'post-timeout success');
    }else{
      check(false,'the next import succeeds without a stale busy worker');
    }
  }
  for(const kind of ['worker-error','parse-error']){
    const h=harness(),p=h.request(),o=observe(p),w=h.workers[0];
    if(kind==='worker-error')w.emit('error',{message:'worker sentinel'});
    else w.emit('message',{data:{id:w.posted[0].id,ok:false,error:'parse sentinel'}});
    await flush();check(o.settled===1&&o.value===null,kind+' resolves once for the synchronous fallback');cleanup(h,w,kind);
  }
  {
    const h=harness(),p=h.request(),o=observe(p),w=h.workers[0];h.cancel();await flush();
    check(o.settled===1&&o.value&&o.value.cancelled===true,'cancel settles the pending parse as cancelled');
    cleanup(h,w,'cancel');success(w);await flush();
    check(o.settled===1,'a late reply cannot settle a cancelled request again');
  }
  {
    const h=harness();h.throwPost=true;const p=h.request(),o=observe(p),w=h.workers[0];await flush();
    check(o.settled===1&&o.value===null,'postMessage failure resolves once for fallback');cleanup(h,w,'post failure');
  }
  {
    const h=harness();h.throwConstruction=true;const p=h.request(),o=observe(p);await flush();
    check(o.settled===1&&o.value===null,'worker construction failure resolves null');
    check(h.revoked.length===1&&h.state('_pgnWorkerSupported===false'),'construction failure revokes its local URL and disables broken worker reuse');
  }
  console.log('round114-pgn-worker-lifecycle: passed='+passed+' failed='+failed);
  if(failed)process.exitCode=1;
})().catch(e=>{console.error(e&&e.stack||e);process.exitCode=1;});
