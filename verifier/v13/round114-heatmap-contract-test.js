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

/* Round 114 R-19: out-of-order heatmap completion against the real stats renderer. */
'use strict';

// v1.2.4 round-185 (round-185): scan for the first
// inline <script> block without a backtracking HTML-parsing regexp.
function _extractFirstInlineScript(html){
  const source=String(html||'');
  const lower=source.toLowerCase();
  let cursor=0;
  while(cursor<lower.length){
    const open=lower.indexOf('<script',cursor);
    if(open<0)return null;
    const boundary=lower.charAt(open+7);
    if(boundary && !' \t\r\n\f>/'.includes(boundary)){cursor=open+7;continue;}
    const tagEnd=lower.indexOf('>',open+7);
    if(tagEnd<0)return null;
    const attrs=lower.slice(open+7,tagEnd).replace(/\s+/g,'');
    if(attrs.includes('src=')){cursor=tagEnd+1;continue;}
    const close=lower.indexOf('</script',tagEnd+1);
    if(close<0)return null;
    const closeEnd=lower.indexOf('>',close+8);
    if(closeEnd<0)return null;
    return source.slice(tagEnd+1,close);
  }
  return null;
}
const fs=require('fs'),path=require('path'),vm=require('vm'),{execFileSync}=require('child_process');
const H=require('./bundle-harness.js');
const root=H.root,relative='src/main/assets/stats.html';
const revIndex=process.argv.indexOf('--git-rev');
const revision=revIndex>=0?process.argv[revIndex+1]:null;
const html=revision?execFileSync('git',['show',`${revision}:${relative}`],{cwd:root,encoding:'utf8'}):fs.readFileSync(path.join(root,relative),'utf8');
// Extract the project's own inline stats script for the Node vm context.
const scriptSource=_extractFirstInlineScript(html);
if(scriptSource===null)throw new Error('stats inline script not found');
let passed=0,failed=0;
function check(ok,label){if(ok){passed++;console.log('PASS '+label);}else{failed++;console.log('FAIL '+label);}}
function harness(){
  const sandbox=H.makeSandbox();
  sandbox.addEventListener=()=>{};sandbox.window.addEventListener=()=>{};
  const contentEl=H.makeSandbox().document.createElement();
  sandbox.document.getElementById=id=>id==='content'?contentEl:null;
  vm.runInContext(scriptSource,sandbox,{filename:'stats.html'});
  const run=code=>vm.runInContext(code,sandbox,{filename:'heatmap-contract.js'});
  run("globalThis._r114Requests=[];globalThis._r114RenderCalls=0;render=function(){_r114RenderCalls++;};_computeHeatmapStatsAsync=function(boards){return new Promise(function(resolve,reject){_r114Requests.push({boards:boards,resolve:resolve,reject:reject});});};");
  function renderPgn(pgn){
    sandbox._r114Pgn=pgn;
    run('_payload={pgn:_r114Pgn,moveRecords:null,evals:null,visualAnnotations:null,gameVariant:null};renderStats(parsePGN(_r114Pgn),[]);');
  }
  return {sandbox,run,renderPgn,requests:sandbox._r114Requests};
}
const flush=()=>new Promise(resolve=>setImmediate(resolve));
const A='1. e4 e5 2. Nf3 Nc6',B='1. d4 d5 2. c4 e6';
(async()=>{
  {
    const h=harness();h.renderPgn(A);h.renderPgn(A);
    check(h.requests.length===1,'same key re-render shares its in-flight computation');
    h.renderPgn(B);check(h.requests.length===2,'selecting a different variation starts exactly one new computation');
    h.requests[0].resolve({result:{owner:'old-A'}});await flush();
    check(h.run('_heatmapCacheResult')===null&&h.run('_r114RenderCalls')===0,'late old-key success cannot overwrite the new selection or re-render it');
    h.requests[1].resolve({result:{owner:'current-B'}});await flush();
    check(h.run("_heatmapCacheResult&&_heatmapCacheResult.owner")==='current-B'&&h.run('_r114RenderCalls')===1,'only the newest selection commits its result and re-renders once');
  }
  {
    const h=harness();h.renderPgn(A);h.renderPgn(B);h.renderPgn(A);
    check(h.requests.length===3,'A→B→A creates a new request identity for the return to A');
    h.requests[0].resolve({result:{owner:'first-A'}});await flush();
    check(h.run('_heatmapCacheResult')===null&&h.run('_r114RenderCalls')===0,'first A completion is stale even though its key matches the final A selection');
    h.requests[2].resolve({result:{owner:'latest-A'}});await flush();
    check(h.run("_heatmapCacheResult&&_heatmapCacheResult.owner")==='latest-A','latest A request wins the A→B→A race');
  }
  {
    const h=harness();h.renderPgn(A);h.renderPgn(B);
    h.requests[0].reject(new Error('old A failed'));await flush();
    check(h.run('_heatmapFailedKey')===null&&h.run('_r114RenderCalls')===0,'stale failure cannot mark or re-render the current selection');
    h.requests[1].reject(new Error('current B failed'));await flush();
    check(h.run('_heatmapFailedKey')===h.run('_heatmapRequestedKey')&&h.run('_r114RenderCalls')===1,'current failure alone records its key and requests the failure rendering');
  }
  {
    const h=harness();
    check(h.run("typeof _invalidateHeatmapCache")==='function','PGN invalidation has one generation-aware production helper');
    if(h.run("typeof _invalidateHeatmapCache")==='function'){
      h.renderPgn(A);const generation=h.run('_heatmapGeneration');const before=h.requests.length;
      // round-153: the current file-import path always carries a token — a foreign one must be
      //   dropped before it can touch the PGN or the heatmap generation.
      const importedBefore=h.run('_statsImportedPGN');
      // round-169 (#107): give the previous game real records/evals so the stale
      //   token check can prove they survive, and the matching token clears them.
      h.run("_payload.moveRecords=[{notation:'old-move'}];_payload.evals=[{eval:42}];");
      h.run("_statsSetImportToken('r153-current');onStatsPGNFileRead('1. c4 e5 *','','r153-stale');");
      check(h.run('_payload.pgn')===A&&h.run('_heatmapGeneration')===generation,'a result carrying a foreign import token changes neither the PGN nor the heatmap generation');
      check(h.run('_statsImportedPGN')===importedBefore,'a result carrying a foreign import token leaves the return-to-game PGN untouched');
      check(h.run("_payload.moveRecords&&_payload.moveRecords.length===1&&_payload.moveRecords[0].notation==='old-move'&&_payload.evals&&_payload.evals.length===1&&_payload.evals[0].eval===42"),
        'a result carrying a foreign import token leaves the previous moveRecords and evals untouched');
      h.run("onStatsPGNFileRead('1. d4 d5 *','','r153-current')");
      // v1.2.4 round-154: check the import RESULT before renderPgn(A) rebuilds _payload —
      //   a token-matching read that no longer writes the PGN would otherwise stay green.
      check(h.run('_payload.pgn')==='1. d4 d5 *','a token-matching import commits its PGN to the payload');
      check(h.run('_payload.moveRecords===null&&_payload.evals===null'),
        'a token-matching import clears the previous moveRecords and evals');
      check(h.run('_statsImportedPGN')==='1. d4 d5 *','a token-matching import commits the same PGN to the return-to-game path');
      h.run('_r114RenderCalls=0');h.renderPgn(A);
      check(h.requests.length===before+1&&h.run('_heatmapGeneration')===generation+1,'new PGN generation restarts the same content key without reusing its old task');
      h.requests[0].resolve({result:{owner:'pre-import'}});await flush();
      check(h.run('_heatmapCacheResult')===null&&h.run('_r114RenderCalls')===0,'pre-import completion is invalid even when content key is unchanged');
      h.requests[1].resolve({result:{owner:'post-import'}});await flush();
      check(h.run("_heatmapCacheResult&&_heatmapCacheResult.owner")==='post-import','post-import request remains valid');
    }
  }
  {
    // round-169 (#106): a foreign-token file receipt must not cancel the current
    //   heatmap task; the current task still commits and re-renders once.
    const h=harness();h.renderPgn(A);
    h.run("_statsSetImportToken('r153-current');onStatsPGNFileRead('1. c4 e5 *','','r153-stale');");
    h.requests[0].resolve({result:{owner:'still-current'}});await flush();
    check(h.run("_heatmapCacheResult&&_heatmapCacheResult.owner")==='still-current'&&h.run('_r114RenderCalls')===1,
      'a foreign import token does not cancel the in-flight heatmap task');
  }
  {
    const h=harness();h.renderPgn(A);h.renderPgn('*');
    check(h.run('_heatmapRequestedKey')===null,'empty selection disowns the prior heatmap request');
    h.requests[0].resolve({result:{owner:'empty-selection-stale'}});await flush();
    check(h.run('_heatmapCacheResult')===null&&h.run('_r114RenderCalls')===0,'completion after selecting zero moves cannot restore stale cache');
  }
  if(failed){console.error(`round114-heatmap-contract: passed=${passed} failed=${failed}`);process.exitCode=1;}
  else console.log(`round114-heatmap-contract: OK passed=${passed}`);
})().catch(error=>{console.error(error);process.exitCode=1;});
