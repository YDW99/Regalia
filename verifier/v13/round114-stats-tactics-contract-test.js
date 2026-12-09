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
// v1.2.4 round-124 (B9-07 / B10-07): the displayed move number comes from the ply
//   RELATIVE to the first move, plus the black-first offset and the FEN start move.
sandbox._r124Pgn='[FEN "4k2r/4p3/8/8/8/8/4P3/4K2R b - - 0 23"]\n\n23... e5 24. e4 *';
run('window.__p1=parsePGN(_r124Pgn);');
check(run('moveNumDisplay(0,__p1)')==='23...'&&run('moveNumDisplay(1,__p1)')==='24.','B9-07 a standalone FEN-started Black-to-move PGN shows 23... and 24.');
run("window.__p2={moves:[{tokenIdx:1},{tokenIdx:2}],isBlackToMoveStart:true,startFEN:null};");
check(run('moveNumDisplay(0,__p2)')==='1...'&&run('moveNumDisplay(1,__p2)')==='2.','B9-07 the main-app handoff with its black-first placeholder shows 1... and 2.');
run("window.__p3={moves:[{tokenIdx:1},{tokenIdx:2},{tokenIdx:-1}],isBlackToMoveStart:true,startFEN:null};");
check(run('moveNumDisplay(2,__p3)')==='2...','B10-07 a variation move without a token index is numbered by its own display order');
// v1.2.4 round-124 (B10-08): a draw terminal carries no cp score.
run("window.__draw={eval:0,kind:'terminal',result:'1/2-1/2'};");
check(run('_statsEvalLabel(__draw)')==='½–½','B10-08 a draw terminal is labelled ½–½, never a numeric 0.00');
// v1.2.4 round-125: a terminal draw NEVER carries a cp classification — a mate chance
//   that was played into a stalemate must not be re-admitted as a mistake or a key
//   turning point (the old assertion demanded the re-admission).
check(run('_statsPairHasNoCpClass({before:{eval:800},after:__draw})')===true&&run('_statsPairHasNoCpClass({before:{eval:99999,mate:1},after:__draw})')===true,'B10-08 a draw terminal has no cp classification, not even after a mate chance');
sandbox._r124Pgn2='1. e4 e5 2. Nf3';
run("_payload={pgn:_r124Pgn2,moveRecords:null,evals:[{eval:800},{eval:800},{eval:0,kind:'terminal',result:'1/2-1/2'}],visualAnnotations:null,gameVariant:null};_lang='en';");
const drawHtml=run('renderStats(parsePGN(_r124Pgn2),_payload.evals)');
check(drawHtml.includes('<span class="classification blunder">Blunder: 0</span>'),'B10-08 a draw terminal is not counted as a blunder');
// v1.2.4 round-124 (B9-06): a variation of a Black-to-move game replays from the
//   initial position the MAINLINE parse used (initState with black to move).
run("_payload={pgn:'1... e5 (1... d5) 2. e4 *',moveRecords:null,evals:null,visualAnnotations:null,gameVariant:null};_variations=[{mainIdxBefore:0,moves:['d5'],sideAtStart:'black'}];render=function(){};selectVariationMove(0,0);");
check(run("_variationMoves&&_variationMoves.length===1&&_variationMoves[0].notation==='d5'"),'B9-06 a variation of a Black-to-move game is replayed from the mainline initial position');
if(failed){console.error(`round114-stats-tactics-contract: passed=${passed} failed=${failed}`);process.exitCode=1;}
else console.log(`round114-stats-tactics-contract: OK passed=${passed}`);
