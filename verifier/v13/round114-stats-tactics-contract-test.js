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

/* Round 114 R-24: real SAN-to-statistics rendering for checks and checkmates. */
'use strict';
const fs=require('fs'),path=require('path'),vm=require('vm'),{execFileSync}=require('child_process');
const H=require('./bundle-harness.js');
const root=H.root,relative='src/main/assets/stats.html';
const index=process.argv.indexOf('--git-rev'),revision=index>=0?process.argv[index+1]:null;
const html=revision?execFileSync('git',['show',`${revision}:${relative}`],{cwd:root,encoding:'utf8'}):fs.readFileSync(path.join(root,relative),'utf8');
// codeql[js/bad-html-filtering-regexp] this extracts the project's OWN inline
//   script from stats.html into a Node vm context; there is no HTML sink to XSS.
const match=html.match(/<script>([\s\S]*?)<\/script>/);if(!match)throw new Error('stats script missing');
let passed=0,failed=0;function check(ok,label){if(ok){passed++;console.log('PASS '+label);}else{failed++;console.log('FAIL '+label);}}
const sandbox=H.makeSandbox();sandbox.addEventListener=()=>{};sandbox.window.addEventListener=()=>{};
const content=H.makeSandbox().document.createElement();sandbox.document.getElementById=id=>id==='content'?content:null;
vm.runInContext(match[1],sandbox,{filename:'stats.html'});
const run=code=>vm.runInContext(code,sandbox,{filename:'stats-tactics-contract.js'});
run('_computeHeatmapStatsAsync=function(){return new Promise(function(){});};');
function render(pgn,lang){
  sandbox._r114Pgn=pgn;run(`_lang=${JSON.stringify(lang)};_payload={pgn:_r114Pgn,moveRecords:null,evals:null,visualAnnotations:null,gameVariant:null};`);
  return run('renderStats(parsePGN(_r114Pgn),[])');
}
function stat(html,label){
  const escaped=label.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const found=html.match(new RegExp('<div class="label">'+escaped+'</div><div class="value">([^<]+)</div>'));
  return found?found[1]:null;
}
for(const [lang,checksLabel,matesLabel] of [['zh','将军','将杀'],['en','Checks','Checkmates']]){
  const mate=render('1. f3 e5 2. g4 Qh4#',lang);
  check(stat(mate,checksLabel)==='1',`${lang}: checkmate SAN # counts exactly once as a check`);
  check(stat(mate,matesLabel)==='1',`${lang}: computed checkmate count is visible`);
  const checkOnly=render('1. e4 e5 2. Qh5 Nc6 3. Qxf7+',lang);
  check(stat(checkOnly,checksLabel)==='1'&&stat(checkOnly,matesLabel)==='0',`${lang}: nonmate SAN + is a check but not a checkmate`);
  const quiet=render('1. e4 e5 2. Nf3 Nc6',lang);
  check(stat(quiet,checksLabel)==='0'&&stat(quiet,matesLabel)==='0',`${lang}: quiet game displays zero for both counters`);
}
run("_lang='zh';");check(run("T('checkmates')")==='将杀','Chinese checkmate label resolves through production i18n');
run("_lang='en';");check(run("T('checkmates')")==='Checkmates','English checkmate label resolves through production i18n');
if(failed){console.error(`round114-stats-tactics-contract: passed=${passed} failed=${failed}`);process.exitCode=1;}
else console.log(`round114-stats-tactics-contract: OK passed=${passed}`);
