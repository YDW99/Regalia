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

/* Round 114 R-18: deterministic fault injection for the production notification block. */
'use strict';
const fs=require('fs'),path=require('path'),vm=require('vm'),{execFileSync}=require('child_process');
const root=path.resolve(__dirname,'../..');
const relative='src/main/assets/chess.src/ai-bridge.js';
const revIndex=process.argv.indexOf('--git-rev');
const revision=revIndex>=0?process.argv[revIndex+1]:null;
const source=revision?execFileSync('git',['show',`${revision}:${relative}`],{cwd:root,encoding:'utf8'}):fs.readFileSync(path.join(root,relative),'utf8');
const start=source.indexOf("let _lastNotificationInfo='';");
const end=source.indexOf('// Unified AndroidBridge call wrapper',start);
if(start<0||end<0)throw new Error('production notification block not found');
const production=source.slice(start,end);
let passed=0,failed=0;
function check(ok,label){if(ok){passed++;console.log('PASS '+label);}else{failed++;console.log('FAIL '+label);}}
function harness(){
  let nextTimer=1;
  const timers=new Map();
  const sandbox={console:{warn(){},error(){}},Math,JSON,
    setTimeout(fn){const id=nextTimer++;timers.set(id,fn);return id;},
    clearTimeout(id){timers.delete(id);},
    AndroidBridge:{attempts:[],delivered:[],failures:0,rejects:0,explicitTrue:false,
      updateEngineNotification(text){this.attempts.push(text);if(this.failures>0){this.failures--;throw new Error('injected native failure');}if(this.rejects>0){this.rejects--;return false;}this.delivered.push(text);if(this.explicitTrue)return true;}}
  };
  sandbox.globalThis=sandbox;vm.createContext(sandbox);
  vm.runInContext(production,sandbox,{filename:'ai-bridge-notification.js'});
  const run=code=>vm.runInContext(code,sandbox,{filename:'notification-contract.js'});
  function tick(){const entry=timers.entries().next().value;if(entry){timers.delete(entry[0]);entry[1]();}}
  return {sandbox,run,tick,timers};
}
{
  const h=harness(),b=h.sandbox.AndroidBridge;
  h.run("_updateEngineNotification('Ready');_updateEngineNotification('Ready');");
  check(b.attempts.length===1&&b.delivered[0]==='Stockfish 19 · Ready','successful update is delivered once and deduplicated');
  check(h.run('_lastNotificationInfo')==='Ready','successful update commits the delivery cache');
  h.tick();h.run("_updateEngineNotification('Ready');");
  check(b.attempts.length===1,'same delivered info stays deduplicated after the throttle window');
}
{
  const h=harness(),b=h.sandbox.AndroidBridge;
  h.run("_updateEngineNotification('A');_updateEngineNotification('B');_updateEngineNotification('C');");
  check(b.attempts.length===1&&h.run('_pendingNotificationInfo')==='C','throttle retains only the newest pending value');
  h.tick();
  check(b.attempts.length===2&&b.delivered[1]==='Stockfish 19 · C'&&h.run('_lastNotificationInfo')==='C','throttle flush delivers the newest value');
  check(h.run("_pendingNotificationInfo")==='','throttle flush consumes its pending slot');
}
{
  const h=harness(),b=h.sandbox.AndroidBridge;b.failures=1;
  h.run("_updateEngineNotification('Ready');");
  check(h.run('_lastNotificationInfo')==='','a throwing bridge does not commit the delivery cache');
  h.tick();h.run("_updateEngineNotification('Ready');");
  check(b.attempts.length===2&&b.delivered.length===1,'identical info retries after a bridge exception');
  check(h.run('_lastNotificationInfo')==='Ready','successful retry commits the cache');
}
{
  // The native method now reports the delivery outcome: false means the
  //   notification was NOT posted, so the JS side must neither cache it nor
  //   treat it as delivered — the identical info has to stay retryable.
  const h=harness(),b=h.sandbox.AndroidBridge;b.rejects=1;
  h.run("_updateEngineNotification('Ready');");
  check(h.run('_lastNotificationInfo')==='','a bridge reporting a failed delivery does not commit the delivery cache');
  h.tick();h.run("_updateEngineNotification('Ready');");
  check(b.attempts.length===2&&b.delivered.length===1,'identical info is retried after the bridge reported a failed delivery');
  check(h.run('_lastNotificationInfo')==='Ready','the successful retry commits the cache');
}
{
  // v1.2.4 round-139j: a native method that reports the outcome with an explicit TRUE must be
  //   treated as success too — a regression that only accepts `undefined` would never commit
  //   the cache and keep re-posting the same info.
  const h=harness(),b=h.sandbox.AndroidBridge;b.explicitTrue=true;
  h.run("_updateEngineNotification('Ready');");
  check(h.run('_lastNotificationInfo')==='Ready'&&b.delivered.length===1,'an explicit true receipt commits the delivery cache');
  h.tick();h.run("_updateEngineNotification('Ready');");
  check(b.attempts.length===1,'an explicit true receipt deduplicates the identical info');
  b.rejects=1;
  h.run("_updateEngineNotification('Busy');");
  check(h.run('_lastNotificationInfo')==='Ready','a false receipt still does not commit the cache');
  h.tick();h.run("_updateEngineNotification('Busy');");
  check(b.delivered.filter(function(x){return x.endsWith(' · Busy');}).length===1&&h.run('_lastNotificationInfo')==='Busy','false then true commits on the retry');
}
{
  // round-169 (#112): explicit true receipt must also dedup a pending value that
  //   returns to the already-delivered state during the throttle window.
  const h=harness(),b=h.sandbox.AndroidBridge;b.explicitTrue=true;
  h.run("_updateEngineNotification('Ready');_updateEngineNotification('Busy');_updateEngineNotification('Ready');");
  check(b.attempts.length===1&&b.delivered.length===1&&b.delivered[0].endsWith(' · Ready'),
    'explicit true: Ready -> Busy -> Ready during throttle delivers only the first Ready');
  h.tick();
  check(b.attempts.length===1&&b.delivered.length===1&&b.delivered[0].endsWith(' · Ready')&&h.run('_pendingNotificationInfo')==='',
    'explicit true: flush drops the stale Busy and consumes the pending slot');
}
{
  const h=harness(),b=h.sandbox.AndroidBridge;b.failures=1;
  h.run("_updateEngineNotification('Ready');_updateEngineNotification('Ready');");
  check(h.run('_pendingNotificationInfo')==='Ready','same failed info can enter the pending retry slot during throttle');
  h.tick();
  check(b.attempts.length===2&&b.delivered.length===1,'timer flush retries the failed value rather than dropping it');
}
{
  const h=harness(),b=h.sandbox.AndroidBridge;
  h.sandbox.AndroidBridge=undefined;
  h.run("_updateEngineNotification('Late bridge');");
  check(h.run('_lastNotificationInfo')===''&&b.attempts.length===0,'absent bridge is not recorded as delivered');
  h.tick();h.sandbox.AndroidBridge=b;h.run("_updateEngineNotification('Late bridge');");
  check(b.delivered.length===1,'identical info is delivered when the bridge becomes available');
}
{
  const h=harness(),b=h.sandbox.AndroidBridge;
  h.run("_updateEngineNotification('A');_updateEngineNotification('B');");
  b.failures=1;h.tick();
  check(h.run('_lastNotificationInfo')==='A','failed pending update preserves the last actually delivered value');
  h.run("_updateEngineNotification('B');");h.tick();
  check(b.delivered.filter(x=>x.endsWith(' · B')).length===1,'failed pending update remains retryable until success');
}
{
  const h=harness(),b=h.sandbox.AndroidBridge;b.failures=1;
  h.run("_updateEngineNotification('Once');");h.tick();
  check(b.attempts.length===1&&h.timers.size===0,'failure does not create an unbounded automatic retry loop');
  h.run("_updateEngineNotification('');_updateEngineNotification(null);");
  check(b.attempts.length===1,'empty notification values remain ignored');
}
if(failed){console.error(`round114-notification-contract: passed=${passed} failed=${failed}`);process.exitCode=1;}
else console.log(`round114-notification-contract: OK passed=${passed}`);
