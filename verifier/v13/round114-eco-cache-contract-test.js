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

/* Round 114 R-31: execute the production ECO IndexedDB write implementation. */
'use strict';
const fs=require('fs'),path=require('path'),vm=require('vm'),{execFileSync}=require('child_process');
const root=path.resolve(__dirname,'../..'),relative='src/main/assets/chess.src/eco-data.js';
const at=process.argv.indexOf('--git-rev'),rev=at>=0?process.argv[at+1]:null;
const source=rev?execFileSync('git',['show',rev+':'+relative],{cwd:root,encoding:'utf8'}):fs.readFileSync(path.join(root,relative),'utf8');
const start=source.indexOf('let _ecoDb'),end=source.indexOf('function _loadEcoFromCache');
if(start<0||end<0)throw new Error('ECO cache production block not found');
const block=source.slice(start,end);
let passed=0,failed=0;
const unhandled=[];
// A legacy baseline may reject its internal open() promise and return no
// promise to await. Capture that defect without aborting the remaining matrix.
process.on('unhandledRejection',function(reason){unhandled.push(reason);});
function check(ok,label){if(ok){passed++;console.log('PASS '+label);}else{failed++;console.log('FAIL '+label);}}
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function harness(db){
  const warnings=[];
  const sandbox={console:{warn(...args){warnings.push(args.map(String).join(' '));},error(){}},Promise,Map,Set,Array,Object,Error,JSON};
  vm.createContext(sandbox);vm.runInContext(block,sandbox,{filename:'eco-data.production.js'});
  sandbox.__db=db;vm.runInContext('_openEcoDB=function(){return Promise.resolve(__db);};',sandbox);
  return {sandbox,warnings};
}
function transaction(db,putImpl){
  const tx={oncomplete:null,onerror:null,onabort:null,objectStore(name){db.storeNames.push(name);return {put(value,key){db.puts.push({value,key});if(putImpl)putImpl();}};}};
  db.transactions.push(tx);return tx;
}
function dbWith(putImpl,failTransaction){
  const db={storeNames:[],puts:[],transactions:[],transaction(name,mode){db.mode=mode;db.store=name;if(failTransaction)throw failTransaction;return transaction(db,putImpl);}};
  return db;
}
function save(h){return vm.runInContext("_saveEcoToCache([{id:'A00',name:'test'}])",h.sandbox);}
(async()=>{
  {
    const db=dbWith(),h=harness(db);let state='pending',value;
    const result=save(h);
    check(result&&typeof result.then==='function','save returns an awaitable transaction result');
    if(result&&typeof result.then==='function')result.then(v=>{state='settled';value=v;});
    await flush();
    check(db.mode==='readwrite'&&db.store==='openings'&&db.puts.length===1&&db.puts[0].key==='eco_openings','write uses the production store, mode and key');
    check(state==='pending','put queueing alone does not report a committed save');
    const tx=db.transactions[0];check(typeof tx.oncomplete==='function'&&typeof tx.onerror==='function'&&typeof tx.onabort==='function','commit, error and abort handlers are installed');
    if(tx.oncomplete)tx.oncomplete({target:tx});await flush();
    check(state==='settled'&&value===true,'transaction completion resolves true');
    check(h.warnings.length===0,'successful commit stays quiet');
  }
  for(const kind of ['error','abort']){
    const db=dbWith(),h=harness(db),result=save(h);await flush();const tx=db.transactions[0];
    const handler=kind==='error'?tx.onerror:tx.onabort;
    check(typeof handler==='function','transaction '+kind+' has a completion observer');
    if(handler)handler({target:{error:new Error(kind+' sentinel')}});await flush();
    const value=result&&typeof result.then==='function'?await result:'not-a-promise';
    check(value===false,'transaction '+kind+' resolves false rather than pretending success');
    check(h.warnings.some(x=>x.includes(kind+' sentinel')),'transaction '+kind+' is logged with its cause');
  }
  {
    const db=dbWith(()=>{throw new Error('put sentinel');}),h=harness(db),result=save(h);
    const value=result&&typeof result.then==='function'?await result:'not-a-promise';
    check(value===false&&h.warnings.some(x=>x.includes('put sentinel')),'synchronous put failure is observable and resolves false');
  }
  {
    const db=dbWith(null,new Error('transaction setup sentinel')),h=harness(db),result=save(h);
    const value=result&&typeof result.then==='function'?await result:'not-a-promise';
    check(value===false&&h.warnings.some(x=>x.includes('transaction setup sentinel')),'transaction creation failure is observable and resolves false');
  }
  {
    const h=harness(null),result=save(h),value=result&&typeof result.then==='function'?await result:'not-a-promise';
    check(value===false,'unavailable IndexedDB resolves false without throwing');
  }
  {
    const h=harness(null);vm.runInContext("_openEcoDB=function(){return Promise.reject(new Error('open sentinel'));};",h.sandbox);
    const result=save(h),value=result&&typeof result.then==='function'?await result:'not-a-promise';
    check(value===false&&h.warnings.some(x=>x.includes('open sentinel')),'an open-stage rejection is contained and logged');
  }
  {
    const db=dbWith(),h=harness(db),result=save(h);await flush();const tx=db.transactions[0];
    if(tx.oncomplete)tx.oncomplete({target:tx});if(tx.onabort)tx.onabort({target:{error:new Error('late abort')}});await flush();
    const value=result&&typeof result.then==='function'?await result:'not-a-promise';
    check(value===true&&h.warnings.length===0,'late events cannot change a committed result or add a false failure');
  }
  await flush();
  check(unhandled.length===0,'no IndexedDB rejection escapes the production containment boundary');
  console.log('round114-eco-cache-contract: passed='+passed+' failed='+failed);
  if(failed)process.exitCode=1;
})().catch(e=>{console.error(e&&e.stack||e);process.exitCode=1;});
