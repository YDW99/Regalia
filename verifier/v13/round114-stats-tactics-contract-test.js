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
// v1.2.4 round-136: a PGN with clock comments must render the per-move time chart — render()
//   used to pass an undefined _timesByMove and threw before the page updated.
run('_variationMoves=null;_variations=[];');
const timed=render('1. e4 {3s} e5 {2s} *','en');
check(/time-chart-bar/.test(timed),'R136 a PGN with clock comments renders the per-move time chart');
// v1.2.4 round-136: a castling move whose rook path/destination is blocked is rejected, never
//   applied with the rook overwriting an unrelated piece (the bishop still on f1).
run("window.__c1=parsePGN('1. e4 e5 2. Nf3 Nc6 3. d4 exd4 4. O-O *');");
check(run('__c1.moves.length')===6&&run('__c1.rejectedSan.length')===1&&run("__c1.moves[5].state.board[7][5]&&__c1.moves[5].state.board[7][5].type")==='bishop','R136 a blocked castling is rejected and the piece on the rook square survives');
// v1.2.4 round-136: a leading comment must not hide the Black-to-move marker.
run("window.__c2=parsePGN('; start\\n1 ... e5 2. e4 *');");
check(run('__c2.isBlackToMoveStart')===true&&run("__c2.moves[0].piece.color")==='black','R136 a leading comment does not hide a Black-to-move start');
// v1.2.4 round-136: a rejected SAN token still occupies its ply, so the next move keeps its number.
run("window.__c3=parsePGN('1. zzz zzz 2. e4 *');");
check(run('moveNumDisplay(0,__c3)')==='2.','R136 rejected leading tokens do not shift the displayed move number');
// v1.2.4 round-136: the move panel numbers a spaced "1 ..." token like the parser does.
run("_payload={pgn:'1 ... e5 2. e4 *',moveRecords:null,evals:null,visualAnnotations:null,gameVariant:null};window.__c4=renderPGNText(parsePGN(_payload.pgn),null,null);");
check(run("__c4.includes('<span class=\"move-num\">1 ...</span>')"),'R136 the move panel numbers a spaced "1 ..." token');
// v1.2.4 round-136: a 2000-deep RAV nesting returns the original text (depth budget) instead of
//   recursing without a bound in the frame walk.
run("window.__c5='1. e4 '+'(1. d5 '.repeat(2000)+')'.repeat(2000)+' *';window.__c6=_flattenNestedRavToParallel(__c5);");
check(run('__c6===__c5'),'R136 a 2000-deep RAV nesting returns the original text');
// v1.2.4 round-136: a FEN that starts with Black adds NO placeholder token — the ply offset
//   stays 0 even though isBlackToMoveStart is true.
run("_payload={pgn:'[FEN \"4k2r/4p3/8/8/8/8/4P3/4K2R b - - 0 23\"]\\n\\n23... e5 24. e4 *',moveRecords:[{from:'e7',to:'e5',piece:{type:'pawn',color:'black'},notation:'e5'},{from:'e2',to:'e4',piece:{type:'pawn',color:'white'},notation:'e4'}],evals:null,visualAnnotations:null,gameVariant:null};window.__c7=parsePGN(_payload.pgn);");
check(run('__c7.tokenIdxBase')===0&&run('moveNumDisplay(0,__c7)')==='23...'&&run('moveNumDisplay(1,__c7)')==='24.','R136 a FEN Black start without a placeholder keeps the ply offset at 0');
// v1.2.4 round-165 (P1-07): terminal and mate sentinels must not enter the
//   game-complexity volatility series; the series stays bounded and unchanged.
function renderWithEvals(pgn,evals){
  sandbox._r165Pgn=pgn;sandbox._r165Evals=evals;
  run("_lang='en';_payload={pgn:_r165Pgn,moveRecords:null,evals:_r165Evals,visualAnnotations:null,gameVariant:null};");
  return run('renderStats(parsePGN(_r165Pgn),_r165Evals)');
}
{
  const baseEv=[{eval:0},{eval:100},{eval:100},{eval:0}];
  const baseHtml=renderWithEvals('1. e4 e5 2. Nf3 Nc6 *',baseEv);
  const baseVol=stat(baseHtml,'Volatility');
  const termHtml=renderWithEvals('1. e4 e5 2. Nf3 Nc6 *',baseEv.concat([{eval:99999,mate:0,kind:'terminal'}]));
  const mateHtml=renderWithEvals('1. e4 e5 2. Nf3 Nc6 *',baseEv.concat([{eval:99999,mate:1}]));
  const termVol=stat(termHtml,'Volatility'),mateVol=stat(mateHtml,'Volatility');
  check(baseVol!==null&&Number.parseFloat(baseVol)<1000&&termVol===baseVol&&mateVol===baseVol,
    'P1-07 terminal/mate entries are filtered so volatility stays bounded and unchanged',
    JSON.stringify({baseVol,termVol,mateVol}));
  check(stat(termHtml,'W Advantage Ply')===stat(baseHtml,'W Advantage Ply')
    &&stat(mateHtml,'W Advantage Ply')===stat(baseHtml,'W Advantage Ply'),
    'P1-07 terminal/mate entries never count as a White or Black advantage ply');
}
// v1.2.4 round-166 (C07/B14): linear FEN scan, suffix helper, time attribution.
{
  const t0=Date.now();
  const longFen='[FEN '+' '.repeat(8000);
  const mtLong=run('extractMoveTimes('+JSON.stringify(longFen)+')');
  check(!!mtLong&&Date.now()-t0<1500,'R-01 long malformed [FEN stays linear without timeout');
  const pgnQuoted='[FEN "4k2r/4p3/8/8/8/8/4P3/4K2R b - - 0 23"]\n\n23... e5 *';
  const pgnUnquoted='[FEN 4k2r/4p3/8/8/8/8/4P3/4K2R b - - 0 23]\n\n23... e5 *';
  check(run('extractMoveTimes('+JSON.stringify(pgnQuoted)+').isBlackToMoveStart===true')
    &&run('extractMoveTimes('+JSON.stringify(pgnUnquoted)+').isBlackToMoveStart===true'),
    'R-01 quoted/escaped and unquoted FEN header both keep Black-to-move semantics');
  const sp=run("_splitSanSuffix('O-O#!')");
  check(sp.core==='O-O'&&sp.suffix==='#','R-04 suffix helper preserves core and check suffix',sp);
  check(run("_splitSanSuffix('e4!?').core==='e4'&&_splitSanSuffix('e4+').suffix==='+'"),'R-04 NAG and check suffix combinations stay equivalent');
  const tm=run("extractMoveTimes('{9s} 1. e4 {3s} e5 {2s} 1-0 {5s}')");
  check(tm.usedTimes.length===2&&tm.usedTimes[0]===3&&tm.usedTimes[1]===2,
    'B14 leading/trailing time comments are discarded and per-move times stay aligned',tm.usedTimes);
}
// v1.2.4 round-166 (C07 step exits): R-01 differentials/timing, R-04 matrix, B14 %emt.
{
  sandbox.__r166OldStrip=function(t){return t.replace(/\[\s*[A-Za-z]\w*\s+(?:"(?:[^"\\]|\\.)*"\s*|\S[^\]\n]*?)\]/g,'');};
  const stripSamples=['[WhiteElo 2400]\n1. e4 *','[Bad "x" trailing]\n1. e4 *','[Tag value [bracket]] 1. e4 *','[A  x  ] 1. e4 *','[A x\n] 1. e4 *','{[Event "In"]} 1. e4 *','[A "x\\\ny"] 1. e4 *'];
  let stripBad=0;
  for(const t of stripSamples){if(run('_statsStripLegacyTags('+JSON.stringify(t)+')')!==sandbox.__r166OldStrip(t))stripBad++;}
  check(stripBad===0,'R-01 linear tag stripper matches the old regex on every differential sample',stripBad);
  for(const [label,base] of [['[A ', '[A '.repeat(8000)],['[FEN "x','[FEN "x'.repeat(8000)]]){
    const t0=Date.now();run('extractMoveTimes('+JSON.stringify(base)+')');
    check(Date.now()-t0<1500,'R-01 extractMoveTimes stays linear on malformed '+label+' x8000');
  }
  const oldCore=x=>x.replace(/[!?]+$/,'').replace(/[+#]+$/,'');
  const oldSuf=x=>(x.replace(/[!?]+$/,'').match(/[+#]+$/)||[''])[0];
  const oldRaw=x=>(x.match(/[+#]+$/)||[''])[0];
  const chars=['!','?','+','#'];
  const combos=[''];
  for(const a of chars)combos.push(a);
  for(const a of chars)for(const b of chars)combos.push(a+b);
  for(const a of chars)for(const b of chars)for(const c of chars)combos.push(a+b+c);
  let sufBad=0;
  for(const combo of combos){
    const x='e4'+combo;const r=run('_splitSanSuffix('+JSON.stringify(x)+')');
    if(r.core!==oldCore(x)||r.suffix!==oldSuf(x)||r.rawSuffix!==oldRaw(x))sufBad++;
  }
  check(sufBad===0,'R-04 suffix helper matches the old regex outputs for every +/-/!/? combination up to length 3',sufBad);
  check(run("_splitSanSuffix('e4+!').core==='e4'&&_splitSanSuffix('e4+!').suffix==='+'&&_splitSanSuffix('e4+!').rawSuffix===''"),'R-04 e4+! keeps the token suffix + while the raw fallback suffix stays empty like the old regex');
  const big='e4'+'!'.repeat(100000);const t0=Date.now();run('_splitSanSuffix('+JSON.stringify(big)+')');
  check(Date.now()-t0<500,'R-04 100k annotation suffix stays under the time bound');
  const big2='e4+'+'#'.repeat(100000);const t1=Date.now();run('_splitSanSuffix('+JSON.stringify(big2)+')');
  check(Date.now()-t1<500,'R-04 100k check suffix stays under the time bound');
  const emt=run("extractMoveTimes('{ [%emt 0:00:09] } 1. e4 { [%emt 0:00:03] } e5 { [%emt 0:00:02] } 1-0 { [%emt 0:00:05] }')");
  check(emt.usedTimes.length===2&&emt.usedTimes[0]===3&&emt.usedTimes[1]===2,
    'B14 %emt before the first move and after the result is discarded; per-move %emt stays aligned',emt.usedTimes);
  check(emt.usedTimes.reduce((a,b)=>a+b,0)===5,'B14 per-move %emt totals 5s across the two moves');
}
// v1.2.4 round-166 (B15): both import entry points clear the FEN view selection.
{
  run("globalThis.__b15RenderCalls=0;render=function(){__b15RenderCalls++;};prompt=function(){return '1. d4 d5 *';};document.querySelector=function(){return null;};_haptic=function(){};");
  run("_payload={pgn:null,moveRecords:null,evals:null};_fenSelected=true;_selectedMoveIdx=4;");
  run("_statsPastePGN();");
  check(run("_fenSelected===false&&_selectedMoveIdx===-1&&_payload.pgn==='1. d4 d5 *'&&__b15RenderCalls===1"),
    'B15 paste import clears FEN selection and resets move selection');
  run("_payload={pgn:null,moveRecords:null,evals:null};_fenSelected=true;_selectedMoveIdx=4;_statsSetImportToken('b15-current');");
  run("onStatsPGNFileRead('1. e4 e5 *',false,'b15-current');");
  check(run("_fenSelected===false&&_selectedMoveIdx===-1&&_payload.pgn==='1. e4 e5 *'&&__b15RenderCalls===2"),
    'B15 file import clears FEN selection and resets move selection');
}
if(failed){console.error(`round114-stats-tactics-contract: passed=${passed} failed=${failed}`);process.exitCode=1;}
else console.log(`round114-stats-tactics-contract: OK passed=${passed}`);
