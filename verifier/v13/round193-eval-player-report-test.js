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

/* Round 193 — White-POV scores & chart, Player-POV reports everywhere.
 * Functional/behavioural contracts only (version-number and bundle-SHA pins are
 * owned by source-gate.py and round185 so the two-batch delivery stays green).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const H = require('./bundle-harness.js');

const root = H.root;
let passed = 0, failed = 0;
function check(ok, label, detail) {
  if (ok) { passed++; console.log('PASS ' + label); }
  else { failed++; console.log('FAIL ' + label + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail))); }
}
function group(name, fn) {
  try { fn(); }
  catch (err) {
    check(false, name + ': group completed without uncaught exception', String(err && (err.stack || err.message) || err));
  }
}
function plain(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }

function extractFirstInlineScript(html) {
  const source = String(html || '');
  const lower = source.toLowerCase();
  let cursor = 0;
  while (cursor < lower.length) {
    const open = lower.indexOf('<script', cursor);
    if (open < 0) return null;
    const boundary = lower.charAt(open + 7);
    if (boundary && !' \t\r\n\f>/'.includes(boundary)) { cursor = open + 7; continue; }
    const tagEnd = lower.indexOf('>', open + 7);
    if (tagEnd < 0) return null;
    const attrs = lower.slice(open + 7, tagEnd).replace(/\s+/g, '');
    if (attrs.includes('src=')) { cursor = tagEnd + 1; continue; }
    const close = lower.indexOf('</script', tagEnd + 1);
    if (close < 0) return null;
    return source.slice(tagEnd + 1, close);
  }
  return null;
}

const chessHtml = fs.readFileSync(path.join(root, 'src/main/assets/chess.html'), 'utf8');
const statsHtml = fs.readFileSync(path.join(root, 'src/main/assets/stats.html'), 'utf8');
const tplSource = fs.readFileSync(path.join(root, 'src/main/assets/chess.src/index.html.tpl'), 'utf8');
const gameLogicSource = fs.readFileSync(path.join(root, 'src/main/assets/chess.src/game-logic.js'), 'utf8');

const loaded = H.loadProductionBundle();
const s = loaded.sandbox;
for (const note of loaded.notes) H.note(note);
const run = code => H.run(s, code);

const statsScriptText = extractFirstInlineScript(statsHtml);
const stats = H.makeSandbox();
stats.addEventListener = () => {};
stats.window.addEventListener = () => {};
const contentEl = stats.document.createElement();
stats.document.getElementById = id => (id === 'content' ? contentEl : null);
vm.runInContext(statsScriptText, stats, { filename: 'stats.html' });
const sr = code => vm.runInContext(code, stats, { filename: 'stats.html' });
sr("_lang='zh'; _statsViewColor=null;");

// =====================================================================
// A — shared report contract and Player-POV matrices
// =====================================================================
group('A', () => {
  const r1 = plain(run("({w:evalPlayerReport(151,'white'),b:evalPlayerReport(151,'black'),wn:evalPlayerReport(-151,'white'),bn:evalPlayerReport(-151,'black')})"));
  check(r1.w.emoji === '😊' && r1.w.descKey === 'advantage' && r1.b.emoji === '😰' && r1.b.descKey === 'disadvantage',
    'A01 +151cp is advantage for White player and disadvantage for Black player', r1);
  check(r1.wn.emoji === '😰' && r1.bn.emoji === '😊' && r1.bn.descKey === 'advantage',
    'A02 -151cp flips for player colours', r1);
  check(run("[evalPlayerBucket(50,'white'),evalPlayerBucket(51,'white'),evalPlayerBucket(150,'white'),evalPlayerBucket(151,'white'),evalPlayerBucket(600,'white'),evalPlayerBucket(601,'white')].join(',')") === '0,1,1,2,3,4',
    'A03 strict threshold boundaries unchanged');
  check(run("typeof evalPlayerEntryReport==='function'&&evalPlayerReport(NaN,'white')===null&&evalPlayerReport(Infinity,'black')===null&&evalPlayerEntryReport({eval:NaN},'white')===null&&evalPlayerEntryReport(null,'white')===null") === true,
    'A04 non-finite inputs return null on both report paths');
  const mateW = plain(run("(function(){if(typeof evalPlayerEntryWhiteValue!=='function'||typeof evalPlayerMateReport!=='function')return {wv:null,wp:{},wm:{}};return {wv:evalPlayerEntryWhiteValue({kind:'mate',eval:10,mate:1}),wp:evalPlayerMateReport(1,'white'),wm:evalPlayerMateReport(-1,'white')};})()"));
  check(mateW.wv === 90000 && mateW.wp.emoji === '🏆' && mateW.wm.emoji === '💀',
    'A05 mate sign overrides small cp: #+1 is winning for White player and losing against White', mateW);
  const mateB = plain(run("(function(){if(typeof evalPlayerMateReport!=='function')return {bp:{},bm:{}};return {bp:evalPlayerMateReport(1,'black'),bm:evalPlayerMateReport(-1,'black')};})()"));
  check(mateB.bp.emoji === '💀' && mateB.bm.emoji === '🏆',
    'A06 #+1 is losing for Black player (💀) and #-1 is winning (🏆)', mateB);
  const td = plain(run("(function(){if(typeof evalPlayerEntryReport!=='function')return {w:{},b:{}};return {w:evalPlayerEntryReport({kind:'terminal',result:'1/2-1/2',eval:0},'white'),b:evalPlayerEntryReport({kind:'terminal',result:'1/2-1/2',eval:0},'black')};})()"));
  check(td.w.emoji === '🤝' && td.b.emoji === '🤝' && td.w.isDraw === true && td.w.descKey === 'draw_game',
    'A07 terminal draw reports 🤝 regardless of player colour', td);
  const t10 = plain(run("(function(){if(typeof evalPlayerEntryReport!=='function')return {w:{},b:{}};return {w:evalPlayerEntryReport({kind:'terminal',result:'1-0',eval:90000},'white'),b:evalPlayerEntryReport({kind:'terminal',result:'1-0',eval:90000},'black')};})()"));
  check(t10.w.emoji === '🏆' && t10.b.emoji === '💀' && t10.w.isTerminal === true && t10.b.isTerminal === true,
    'A08 1-0 terminal gives player win 🏆 / loss 💀 by colour', t10);
  const t01 = plain(run("(function(){if(typeof evalPlayerEntryReport!=='function')return {w:{},b:{}};return {w:evalPlayerEntryReport({kind:'terminal',result:'0-1',eval:-90000},'white'),b:evalPlayerEntryReport({kind:'terminal',result:'0-1',eval:-90000},'black')};})()"));
  check(t01.w.emoji === '💀' && t01.b.emoji === '🏆',
    'A09 0-1 terminal gives Black player 🏆 and White player 💀', t01);
  run("_lang='zh';");
  check(run("[T('player_win'),T('player_loss'),T('player_eval'),T('white_eval')].join('|')") === '你赢了|你输了|玩家评估|白方评估',
    'A10 main i18n registers Chinese player_win/player_loss/player_eval/white_eval');
  run("_lang='en';");
  const enKeys = run("[T('player_win'),T('player_loss')].join('|')");
  run("_lang='zh';");
  check(enKeys === 'You won|You lost', 'A11 main i18n registers English player_win/player_loss', enKeys);
  check(sr("_lang='zh';[T('player_win'),T('player_loss'),T('player_eval')].join('|')") === '你赢了|你输了|玩家评估',
    'A12 stats i18n has player_win/player_loss/player_eval labels');
});

// =====================================================================
// B — main bundle review terminal report, bar params and a11y
// =====================================================================
group('B', () => {
  run("reviewMode=true;gameOver=null;setupMode=false;_evalLoading=false;_sfEvalReady=true;playerColor='white';_lang='zh';_reviewEvalCache.clear();");
  const drawVm = plain(run("(function(){const e=_terminalReviewEvalEntry('1/2-1/2',0,0,100,0,0);playerColor='white';const w=_buildReviewEvalViewModel(e,null,true);playerColor='black';const b=_buildReviewEvalViewModel(e,null,true);playerColor='white';return {w:{emoji:w.emoji,desc:w.desc,score:w.score},b:{emoji:b.emoji,desc:b.desc,score:b.score}};})()"));
  check(drawVm.w.emoji === '🤝' && drawVm.b.emoji === '🤝' && drawVm.w.score === '½–½',
    'B01 review terminal draw view-model uses 🤝 for both colours', drawVm);
  const w10 = plain(run("(function(){const e={kind:'terminal',result:'1-0',mateConfirmed:false,eval:90000,mate:0};playerColor='white';const w=_buildReviewEvalViewModel(e,null,true);playerColor='black';const b=_buildReviewEvalViewModel(e,null,true);return {w:{emoji:w.emoji,score:w.score},b:{emoji:b.emoji,score:b.score}};})()"));
  check(w10.w.emoji === '🏆' && w10.b.emoji === '💀' && w10.w.score === '1-0' && w10.b.score === '1-0',
    'B02 unconfirmed decisive terminal 1-0 keeps White-POV result and flips player emoji', w10);
  const w01m = plain(run("(function(){const e={kind:'terminal',result:'0-1',mateConfirmed:true,eval:-99999,mate:0};playerColor='black';const b=_buildReviewEvalViewModel(e,null,false);playerColor='white';const w=_buildReviewEvalViewModel(e,null,false);return {w:{emoji:w.emoji,score:w.score},b:{emoji:b.emoji,score:b.score}};})()"));
  check(w01m.b.emoji === '🏆' && w01m.w.emoji === '💀' && w01m.w.score === '#-' && w01m.b.score === '#-',
    'B03 confirmed #- mate keeps #- for both players while emoji flips', w01m);
  const np = plain(run("playerColor='white';_buildReviewEvalViewModel({eval:150,mate:0,kind:'cp'},null,true)"));
  check(np.score === '+1.5' && np.emoji === '🙂',
    'B04 non-terminal review score/emoji unchanged (+150 strict bucket 1)', np);

  const barHtml = run("_buildRvEvalBarHTML({emoji:'🤝',desc:'和棋',score:'½–½',gameResult:''},'','','','')");
  check(barHtml.includes('id="review-eval-bar"') && barHtml.includes('role="status"') && barHtml.includes('aria-label='),
    'B05 full review bar carries role=status and aria-label');

  run("(function(){globalThis.__oldGid=document.getElementById;globalThis.__barStub={innerHTML:'',attrs:{},setAttribute(k,v){this.attrs[k]=v;},getAttribute(k){return this.attrs[k]||null;}};document.getElementById=id=>id==='review-eval-bar'?globalThis.__barStub:globalThis.__oldGid(id);})()");
  run("_reviewEvalCache.clear();reviewStep=2;playerColor='white';_sfDepth=33;_sfSeldepth=44;_reviewEvalCache.set(1,{eval:0,mate:0,depth:5,wdlW:0,wdlD:1000,wdlL:0});_reviewEvalCache.set(2,{eval:100,mate:0,depth:18,seldepth:25,wdlW:800,wdlD:100,wdlL:100});_updateReviewEvalUI();");
  const lightHtml = run("__barStub.innerHTML");
  const lightAria = run("__barStub.attrs['aria-label']||''");
  check(lightHtml.includes('D18') && !lightHtml.includes('D33') && lightAria.includes('玩家评估'),
    'B06 lightweight review refresh uses cached D18 (not global D33) and sets aria-label', { lightHtml, lightAria });
  check(lightHtml.includes('胜80%') || lightHtml.includes('80%W'),
    'B07 lightweight review WDL uses cached step WDL (80% player win)', lightHtml);
  run("(function(){globalThis.__barStub2={innerHTML:'',attrs:{},setAttribute(k,v){this.attrs[k]=v;}};document.getElementById=id=>id==='review-eval-bar'?globalThis.__barStub2:globalThis.__oldGid(id);playerColor='black';_updateReviewEvalUI();document.getElementById=globalThis.__oldGid;playerColor='white';})()");
  const lightBlackWdl = run("__barStub2.innerHTML");
  check(lightBlackWdl.includes('胜10%') || lightBlackWdl.includes('10%W'),
    'B08 Black player sees their own win probability from cached White WDL (10% not 80%)', lightBlackWdl);

  run("_sfDepth=29;_sfSeldepth=31;_sfWdlW=10;_sfWdlD=10;_sfWdlL=980;_evalLoading=false;_lastProgressNodes=12345;_lang='zh';");
  const bOpts = run("_buildEvalHTML({emoji:'🙂',desc:'略优',score:'+0.8',gameResult:''},{depth:11,seldepth:19,wdl:{w:600,d:200,l:200}})");
  check(bOpts.includes('D11') && bOpts.includes('SD19') && !bOpts.includes('D29'),
    'B09 _buildEvalHTML opts.depth/seldepth take precedence over globals', bOpts);
  const bOmit = run("_buildEvalHTML({emoji:'🙂',desc:'略优',score:'+0.8'},{omitWdl:true,depth:11})");
  check(!/\d+%/.test(bOmit) && !/胜|和|负|WDL|%W|%D|%L/.test(bOmit),
    'B10 opts.omitWdl suppresses global WDL fallback (no WDL percentage output)', bOmit);
  const bDefaultWdl = run("_buildEvalHTML({emoji:'🙂',desc:'略优',score:'+0.8'},{depth:11})");
  check(/\d+%/.test(bDefaultWdl) && (bDefaultWdl.includes('胜1%') || bDefaultWdl.includes('1%W')) &&
    (bDefaultWdl.includes('负98%') || bDefaultWdl.includes('98%L')),
    'B10b default path (omitWdl unset) still outputs win/draw/loss percentages', bDefaultWdl);
  check(!run("_buildEvalHTML({emoji:'🙂',desc:'略优',score:'+0.8'},{})").includes('12K'),
    'B11 default _buildEvalHTML without opts.progress hides throughput ticker');

  run("(function(){globalThis.__evalDisp={innerHTML:'',attrs:{},style:{},setAttribute(k,v){this.attrs[k]=v;}};globalThis.__oldGid2=document.getElementById;document.getElementById=id=>id==='eval-disp'?globalThis.__evalDisp:globalThis.__oldGid2(id);})()");
  run("reviewMode=false;isAIThinking=false;_evalLoading=false;_sfEvalReady=true;_sfEval=150;_sfMateDistance=0;playerColor='black';_updateEvalDisplay();");
  const dispAria = run("__evalDisp.attrs['aria-label']||''");
  check(dispAria.includes('玩家评估') && (dispAria.includes('+1.5') || dispAria.includes('劣势')),
    'B12 #eval-disp exposes settled Player-POV report aria-label for Black player', dispAria);
  run("_evalLoading=true;_updateEvalDisplay();_evalLoading=false;document.getElementById=globalThis.__oldGid2;reviewMode=true;");
  const dispLoadingAria = run("__evalDisp.attrs['aria-label']||''");
  check(!dispLoadingAria.includes('+1.5'),
    'B13 #eval-disp aria-label does not claim settled score while loading', dispLoadingAria);

  run("gameOver='Draw';reviewMode=false;_gameOverStatusKey='stalemate';");
  const gOverDraw = plain(run('formatEval()'));
  run("gameOver=null;reviewMode=true;_gameOverStatusKey='';");
  check(gOverDraw.emoji === '🤝' && gOverDraw.score === '0.0',
    'B14 main non-review draw keeps 🤝 and 0.0 format (D-2)', gOverDraw);
  check(run("T('loading_title')")==='Regalia v1.2.5' && chessHtml.includes('<title>Regalia v1.2.5</title>'),
    'B15 loading_title and chess.html <title> use v1.2.5');
});

// =====================================================================
// C — review trend chart White-POV, holes and player summary
// =====================================================================
group('C', () => {
  run("reviewMode=true;playerColor='white';reviewStates=[{},{},{},{},{}];reviewStep=4;_reviewEvalGlobal=true;_reviewEvalCache.clear();");
  run("_reviewEvalCache.set(0,{eval:100,mate:0});_reviewEvalCache.set(1,{eval:200,mate:0});_reviewEvalCache.set(2,_terminalReviewEvalEntry('1/2-1/2',0,0,10,0,0));_reviewEvalCache.set(3,{eval:-100,mate:0});_reviewEvalCache.set(4,{eval:-200,mate:0});");
  const holeSvg = run('_buildEvalTrendSVG(300,120)');
  const thickLines = (holeSvg.match(/<line [^>]*stroke-width="1\.5"/g) || []).length;
  const interpDots = (holeSvg.match(/<circle [^>]*r="1" /g) || []).length;
  const dataDots = (holeSvg.match(/<circle [^>]*r="2\.5"/g) || []).length;
  check(thickLines === 2 && interpDots === 0 && dataDots === 4,
    'C01 draw terminal at step 2 is a hole: no cross-hole line, no interpolated dots, 4 data dots', { thickLines, interpDots, dataDots });
  check(!holeSvg.includes('½–½</text>'),
    'C02 terminal draw never rendered as ½–½ point label on trend line');

  const unconfirmedHole = plain(run("(function(){_reviewEvalCache.clear();_reviewEvalCache.set(0,{eval:100,mate:0});_reviewEvalCache.set(1,{kind:'terminal',result:'1-0',mateConfirmed:false,eval:99999,mate:0});_reviewEvalCache.set(2,{kind:'terminal',result:'0-1',mateConfirmed:true,eval:-99999,mate:0});_reviewEvalGlobal=false;const svg=_buildEvalTrendSVG(300,120);return {svg:svg,dots:(svg.match(/r=\"2.5\"/g)||[]).length};})()"));
  check(unconfirmedHole.dots === 2 && unconfirmedHole.svg.includes('#-</text>'),
    'C03 unconfirmed result excluded, confirmed mate terminal kept and labelled #-', { dots: unconfirmedHole.dots });

  run("_reviewEvalCache.clear();_reviewEvalCache.set(0,{eval:99999,mate:1});_reviewEvalCache.set(1,{eval:0,mate:0});_reviewEvalCache.set(2,{eval:-99999,mate:-1});reviewStates=[{},{},{}];reviewStep=2;_reviewEvalGlobal=false;");
  const mSvg = run('_buildEvalTrendSVG(300,120)');
  check(mSvg.includes('>#+1</text>') && mSvg.includes('>#-1</text>'),
    'C04 mate preview keeps #+1 and #-1 labels');

  run("_reviewEvalCache.clear();_reviewEvalCache.set(0,{eval:100,mate:0});_reviewEvalCache.set(1,_terminalReviewEvalEntry('1/2-1/2',0,0,10,0,0));_reviewEvalCache.set(2,{eval:-100,mate:0});reviewStates=[{},{},{}];reviewStep=1;");
  const holeCurSvg = run('_buildEvalTrendSVG(300,120)');
  check(!holeCurSvg.includes('r="4"'), 'C05 current-position marker omitted when current step is a draw hole');
  run("reviewStep=2;");
  const curOkSvg = run('_buildEvalTrendSVG(300,120)');
  check(curOkSvg.includes('r="4"') && run('_buildEvalTrendCurrentMarker.toString()').includes('.peek(') && !run('_buildEvalTrendCurrentMarker.toString()').includes('.get('),
    'C06 drawable current step keeps r=4 marker and marker uses .peek()');

  check(curOkSvg.includes('role="img"') && curOkSvg.includes('aria-label=') && curOkSvg.includes('<title>'),
    'C07 trend SVG has role=img, aria-label and <title>');
  run("reviewStep=2;playerColor='white';_reviewEvalGlobal=false;");
  const chartWrapW = run('_buildRvChartHTML(120,300,_buildEvalTrendSVG(300,120))');
  run("playerColor='black';");
  const chartWrapB = run('_buildRvChartHTML(120,300,_buildEvalTrendSVG(300,120))');
  run("playerColor='white';");
  check(!chartWrapW.includes('id="eval-trend-player-summary"') && !chartWrapB.includes('id="eval-trend-player-summary"') &&
    !chartWrapW.includes('data-player-report-summary') && !chartWrapB.includes('data-player-report-summary') &&
    chartWrapW.includes('class="review-chart"') && chartWrapW.includes('<svg'),
    'C08 round-194b: duplicate below-trend player summary strip removed while review chart SVG remains');

  run("(function(){globalThis.__chartBox={innerHTML:'',clientWidth:300,clientHeight:120};globalThis.__gidCalls194b=[];globalThis.__oldQS=document.querySelector;globalThis.__oldGid3=document.getElementById;document.querySelector=sel=>sel==='.review-chart'?globalThis.__chartBox:globalThis.__oldQS(sel);document.getElementById=id=>{globalThis.__gidCalls194b.push(id);return globalThis.__oldGid3(id);};})()");
  run("playerColor='black';_refreshEvalTrendChart();");
  const gidCalls = plain(run('__gidCalls194b'));
  run("document.querySelector=globalThis.__oldQS;document.getElementById=globalThis.__oldGid3;playerColor='white';");
  const uiSrc194b = fs.readFileSync(path.join(root, 'src/main/assets/chess.src/ui.js'), 'utf8');
  check(run('__chartBox.innerHTML').includes('<svg') && !gidCalls.includes('eval-trend-player-summary') &&
    !uiSrc194b.includes('_buildEvalTrendPlayerSummaryHTML') && !uiSrc194b.includes('eval-trend-player-summary'),
    'C09 round-194b: _refreshEvalTrendChart refreshes only the chart SVG and never touches the removed summary strip', { gidCalls });
});

// =====================================================================
// D — review move rows and MultiPV badges
// =====================================================================
group('D', () => {
  run("moveRecords=[{notation:'e4'},{notation:'e5'},{notation:'Nf3'}];reviewCritical=[];showVariations=false;reviewStep=1;_reviewEvalCache.clear();_reviewEvalCache.set(1,{eval:80,mate:0});playerColor='white';");
  const rowW = run('_buildReviewMovesInnerHTML(0,1)');
  run("playerColor='black';");
  const rowB = run('_buildReviewMovesInnerHTML(0,1)');
  run("playerColor='white';");
  check(rowW.includes('🙂') && rowB.includes('😟'),
    'D01 first review move (no predecessor eval) still shows Player-POV badge flipped by colour', { rowW: rowW.slice(-260), rowB: rowB.slice(-260) });
  run("_reviewEvalCache.set(1,_terminalReviewEvalEntry('1/2-1/2',0,0,10,0,0));");
  check(run('_buildReviewMovesInnerHTML(0,1)').includes('🤝'),
    'D02 move row with draw terminal eval shows 🤝 report badge');

  run("playerColor='black';moveRecords=[{notation:'e4'},{notation:'e5'}];_reviewEvalCache.clear();_reviewEvalCache.set(1,{eval:100,mate:0});_reviewEvalCache.set(2,{eval:40,mate:0});");
  const rowsR113 = run('_buildReviewMovesInnerHTML(0,2)');
  check(rowsR113.includes('(−0.60)') && !rowsR113.includes('(+0.60)'),
    'D03 White-POV move delta (−0.60) preserved under Player-POV badge addition');
  run("playerColor='white';showVariations=false;");

  run("gameState.currentTurn='white';_multiPVLines=[{index:1,scoreCp:80,pv:''}];playerColor='white';");
  const mpW = run('_multiPVInfoBarHtml()');
  run("playerColor='black';");
  const mpB = run('_multiPVInfoBarHtml()');
  check(mpW.includes('+0.8') && mpB.includes('+0.8') && mpW.includes('🙂') && mpB.includes('😟'),
    'D04 MultiPV keeps White-POV +0.8 score and shows flipped Player-POV emoji', { mpW, mpB });
  run("_multiPVLines=[{index:1,scoreMate:1,pv:''}];playerColor='white';");
  const mpMW = run('_multiPVInfoBarHtml()');
  run("playerColor='black';");
  const mpMB = run('_multiPVInfoBarHtml()');
  check(mpMW.includes('#+1') && mpMW.includes('🏆') && mpMB.includes('#+1') && mpMB.includes('💀'),
    'D05 MultiPV #+1 (White to move) gives 🏆 to White player and 💀 to Black player');
  run("gameState.currentTurn='black';_multiPVLines=[{index:1,scoreMate:1,pv:''}];playerColor='black';");
  const mpBB = run('_multiPVInfoBarHtml()');
  run("playerColor='white';");
  const mpBW = run('_multiPVInfoBarHtml()');
  check(mpBB.includes('#-1') && mpBB.includes('🏆') && mpBW.includes('#-1') && mpBW.includes('💀'),
    'D06 MultiPV #+1 side-to-move for Black renders White-POV #-1 and flips emoji correctly');
  check(run("_multiPVScoreText({scoreCp:150},false)==='+1.5'&&_multiPVScoreText({scoreMate:2},true)==='#-2'") === true,
    'D07 _multiPVScoreText untouched contract');
  run("_multiPVLines=[{index:1,scoreMate:'abc',scoreCp:200,pv:''}];playerColor='white';");
  const mpBad = run('_multiPVInfoBarHtml()');
  check(!mpBad.includes('🏆') && !mpBad.includes('💀') && !mpBad.includes('😊'),
    'D08 malformed MultiPV mate score produces no fabricated badge');
  run("_multiPVLines=[];gameState.currentTurn='white';");
});

// =====================================================================
// E — R1 unhandledrejection defence and R2 CSP note
// =====================================================================
group('E', () => {
  const m = gameLogicSource.match(/window\.addEventListener\('unhandledrejection',function\(e\)\{[\s\S]*?\n\}\);/);
  check(!!m, 'E01 unhandledrejection handler block found in game-logic.js');
  if (m) {
    const winObj = { addEventListener(type, fn) { this.fn = fn; } };
    let errLogged = false;
    const sb = { window: winObj, console: { error() { errLogged = true; } }, showToast() { throw new Error('toast boom'); }, T(k) { return k; } };
    vm.runInNewContext(m[0], sb);
    const evilReason = Object.create(null, { message: { get() { throw new Error('getter boom'); } } });
    let listenerThrew = false, toastThrew = false;
    try { winObj.fn({ reason: evilReason }); } catch (e) { listenerThrew = true; }
    try { winObj.fn({ reason: { message: 'plain' } }); } catch (e) { toastThrew = true; }
    check(!listenerThrew && !toastThrew && errLogged,
      'E02 throwing reason getter / throwing showToast inside unhandledrejection are caught safely', { listenerThrew, toastThrew, errLogged });
  }
  const cspLine = tplSource.split('\n').find(l => l.includes('Content-Security-Policy')) || '';
  check(cspLine.includes("script-src 'unsafe-inline' blob:") && tplSource.includes('round-112') && tplSource.includes('blob:'),
    'E04 R2 documents round-112 blob: worker dependency without removing CSP directive');
});

// =====================================================================
// F — statistics player card, view toggle, key moments, classification
// =====================================================================
group('F', () => {
  sr("_payload={playerColor:'white'};_statsViewColor=null;");
  const setupStats = (pgn, evals, playerColor) => {
    sr(`_payload={pgn:${JSON.stringify(pgn)},moveRecords:null,evals:${JSON.stringify(evals)},playerColor:${JSON.stringify(playerColor || 'white')},visualAnnotations:null,gameVariant:null};_parsedCacheKey=null;_parsedCacheResult=null;_selectedMoveIdx=-1;_variationMoves=null;_variationMeta=null;_fenSelected=false;_statsViewColor=null;_lang='zh';`);
  };
  const lastDraw = [{ eval: 200, mate: 0 }, { eval: 0, kind: 'terminal', result: '1/2-1/2' }];
  const dWhite = sr(`_statsPlayerEvaluationHtml({},${JSON.stringify(lastDraw)})`);
  check(dWhite.includes('🤝') && dWhite.includes('draw_game') === false && dWhite.includes('和棋') && dWhite.includes('role="status"') && dWhite.includes('aria-label='),
    'F01 default stats player card renders 🤝/和棋 for draw terminal', dWhite.slice(0, 200));

  const tm = { eval: 99999, kind: 'terminal', result: '1-0', mateConfirmed: true, mate: 0 };
  sr("_payload.playerColor='white';_statsViewColor=null;");
  const tmW = sr(`_statsPlayerEvaluationHtml({},${JSON.stringify([tm])})`);
  sr("_payload.playerColor='black';");
  const tmB = sr(`_statsPlayerEvaluationHtml({},${JSON.stringify([tm])})`);
  sr("_payload.playerColor='white';");
  check(tmW.includes('🏆') && tmB.includes('💀') && tmW.includes('#+') && tmB.includes('#+'),
    'F02 confirmed terminal mate uses _statsEvalLabel (#+) and flips player emoji');

  // View toggle state.
  sr("_payload={playerColor:'black'};_statsViewColor=null;");
  const v0 = sr('_statsPlayerViewColor()');
  const btnHtml = sr("_statsPlayerEvaluationHtml({},[{eval:100,mate:0}])");
  sr("_statsToggleViewColor();");
  const v1 = sr('_statsPlayerViewColor()');
  sr("_statsToggleViewColor();");
  const v2 = sr('_statsPlayerViewColor()');
  check(v0 === 'black' && v1 === 'white' && v2 === 'black' && btnHtml.includes('aria-pressed') && btnHtml.includes('_statsToggleViewColor'),
    'F03 _statsViewColor follows _payload.playerColor and toggles via _statsToggleViewColor button', { v0, v1, v2 });

  // Selection exactness with rejected token hole.
  const selPgn = '1. e4 zzz e5 *';
  stats.__selPgn = selPgn;
  const pParsed = plain(sr(`(function(){const p=parsePGN(globalThis.__selPgn);return {n:p?p.moves.length:-1,toks:p?p.moves.map(m=>m.tokenIdx):[]};})()`));
  check(pParsed.n === 2 && pParsed.toks[1] === 2, 'F04 setup: rejected SAN occupies tokenIdx slot 1', pParsed);
  const evalsWithHole = [{ eval: 150, mate: 0 }, null, { eval: -250, mate: 0 }];
  setupStats(selPgn, evalsWithHole, 'white');
  sr('_selectedMoveIdx=0;_fenSelected=false;_variationMoves=null;render();');
  const cardMove0 = contentEl.innerHTML;
  sr('_selectedMoveIdx=1;render();');
  const cardMove1 = contentEl.innerHTML;
  check(cardMove0.includes('+1.50') && !cardMove0.includes('−2.50') && cardMove1.includes('−2.50') && !cardMove1.includes('+1.50'),
    'F05 main selection card shows exact move tokenIdx eval (move0 +1.50 vs move2 −2.50), not last eval');
  // A selected position whose eval slot is empty must show honest empty state.
  const evalsOnlyFirst = [{ eval: 150, mate: 0 }, null, null];
  setupStats(selPgn, evalsOnlyFirst, 'white');
  sr('_selectedMoveIdx=1;_fenSelected=false;render();');
  check(contentEl.innerHTML.includes('data-player-eval-empty="1"') && contentEl.innerHTML.includes('data-eval-source="main-none"') && !contentEl.innerHTML.includes('+1.50</span>'),
    'F06 selected main move without its own eval shows honest empty state instead of borrowing latest score');

  setupStats(selPgn, evalsWithHole, 'white');
  sr('_fenSelected=true;render();');
  check(contentEl.innerHTML.includes('data-eval-source="initial"') && contentEl.innerHTML.includes('data-player-eval-empty="1"'),
    'F07 initial-position selection shows honest no-cached-eval state');

  const varPgn = '1. e4 e5 (1... c5) 2. Nf3 *';
  setupStats(varPgn, [{ eval: 100, mate: 0 }, { eval: 200, mate: 0 }, { eval: 150, mate: 0 }], 'white');
  sr('_variations=[];renderPGNText(parsePGN(_payload.pgn),null,null);selectVariationMove(0,0);');
  check(contentEl.innerHTML.includes('data-eval-source="variation-none"') && contentEl.innerHTML.includes('data-player-eval-empty="1"'),
    'F08 variation selection never borrows mainline score — reports honest variation no-eval card');

  // View toggle flips explicit main selection report.
  setupStats(selPgn, evalsWithHole, 'white');
  sr("_selectedMoveIdx=0;_statsViewColor='black';render();");
  const selBlackCard = contentEl.innerHTML;
  sr("_statsViewColor=null;render();");
  check(selBlackCard.includes('😰') && !selBlackCard.includes('data-player-eval-empty="1"'),
    'F09 explicit main selection card honours _statsViewColor override (Black player sees 😰 on +1.50)');

  // Key moments player-report column + perspective hint.
  sr(`(function(){const p=parsePGN('1. e4 e5 2. Nf3 *');const ev=[{eval:0,mate:0},{eval:250,mate:0},{eval:50,mate:0}];_payload.playerColor='black';_statsViewColor=null;globalThis.__km=renderStats(p,ev);})()`);
  const km = sr('__km');
  check(km.includes('<th>玩家评估</th>') && (km.includes('😰') || km.includes('😱')),
    'F10 key moments table has 5th Player-POV report column');
  // Classification thresholds aligned with main bundle + summary counts.
  const cls = plain(sr("[classifyMove(220,true).cls,classifyMove(350,true).cls,classifyMove(60,true).cls,classifyMove(20,true).cls,classifyMove(160,true).cls,classifyMove(80,false).cls,classifyMove(20,false).cls,classifyMove(-90000,false).cls]"));
  check(JSON.stringify(cls) === JSON.stringify(['great', 'brilliant', 'good', 'book', 'great', 'inaccuracy', 'book', 'brilliant']),
    'F11 classifyMove thresholds aligned with main _classifyMove (220->great, 60->good, <50->book)', cls);
  sr(`(function(){const p=parsePGN('1. e4 e5 2. Nf3 Nc6 3. Bc4 *');const ev=[{eval:0,mate:0},{eval:220,mate:0},{eval:0,mate:0},{eval:0,mate:0},{eval:0,mate:0},{eval:0,mate:0}];globalThis.__mq=renderStats(p,ev);})()`);
  const mq = sr('__mq');
  check(mq.includes('classification great') && !/\d\s*NaN/.test(mq) && !/:\s*NaN/.test(mq),
    'F12 move quality summary includes great/book buckets without NaN counts');
});

// =====================================================================
// G — stats B-2 invalid FEN, B-5 %emt, R-1 heatmap pending, R-2 dialog, F-2 time hint
// =====================================================================
group('G', () => {
  sr(`_payload={pgn:'[FEN "not-a-valid-fen"]\\n\\n1. e4 e5 *',moveRecords:null,evals:null,playerColor:'white'};_parsedCacheKey=null;_parsedCacheResult=null;_fenSelected=false;_variationMoves=null;_selectedMoveIdx=-1;render();`);
  const badFenHtml = contentEl.innerHTML;
  check(badFenHtml.includes('data-invalid-fen-fallback="1"') && badFenHtml.includes('not-a-valid-fen') && sr("parsePGN(_payload.pgn)===null"),
    'G01 invalid FEN header renders structured degraded fallback while parsePGN still returns null');
  sr(`_payload={pgn:'[FEN "<img src=x onerror=1>"]\\n\\n1. e4 *',moveRecords:null,evals:null};_parsedCacheKey=null;_parsedCacheResult=null;render();`);
  check(!contentEl.innerHTML.includes('<img src=x') && contentEl.innerHTML.includes('&lt;img'),
    'G02 invalid FEN fallback HTML-escapes raw PGN/FEN text');

  // B-5 %emt must not overwrite explicit direct time on the same move.
  const b5 = plain(sr("extractMoveTimes('1. e4 {[%emt 0:00:09] 2.5s} e5 {[%emt 0:00:03]} *').usedTimes"));
  check(b5[0] === 2.5 && b5[1] === 3, 'B-5 %emt fills only empty usedTimes slots (direct 2.5s preserved over %emt 9s)', b5);

  // R-1 heatmap pending placeholder.
  sr("(function(){globalThis.__oldHm=_computeHeatmapStatsAsync;_computeHeatmapStatsAsync=function(){return new Promise(function(){});};_heatmapCacheKey=null;_heatmapCacheResult=null;_heatmapFailedKey=null;_heatmapLatestRequest=null;_payload={pgn:'1. e4 e5 2. Nf3 Nc6 *',moveRecords:null,evals:null,playerColor:'white'};_parsedCacheKey=null;_parsedCacheResult=null;_fenSelected=false;_variationMoves=null;_selectedMoveIdx=-1;render();_computeHeatmapStatsAsync=globalThis.__oldHm;_heatmapLatestRequest=null;})()");
  check(contentEl.innerHTML.includes('data-heatmap-pending="1"') && contentEl.innerHTML.includes('role="status"') && contentEl.innerHTML.includes('正在计算热力图'),
    'R-1 pending heatmap renders section heading and visible computing placeholder');

  // R-2 dialog closing targets triggering dialog, not first in DOM.
  sr(`(function(){globalThis.__otherDlg={id:'other',parentNode:null};globalThis.__impDlg={id:'imp',dataDlg:'stats-import',parentNode:null,getAttribute(k){return k==='data-dlg'?'stats-import':null;}};globalThis.__closedList=[];globalThis.__oldClose=closeDialog;closeDialog=function(o){globalThis.__closedList.push(o&&o.id);};globalThis.__oldQSAll=document.querySelectorAll;document.querySelectorAll=function(sel){return sel.includes('.dov')?[globalThis.__otherDlg,globalThis.__impDlg]:[];};globalThis.__oldQSD=document.querySelector;document.querySelector=function(sel){if(sel.includes('data-dlg'))return globalThis.__impDlg;if(sel==='.dov[role="dialog"]')return globalThis.__otherDlg;return globalThis.__oldQSD(sel);};document.activeElement={closest:function(sel){return globalThis.__impDlg;}};globalThis.__oldPaste=_showStatsPasteDialog;_showStatsPasteDialog=function(){};globalThis.__oldBridgePick=AndroidBridge.statsSelectPGNFile;AndroidBridge.statsSelectPGNFile=function(){};})()`);
  sr('_statsPastePGN();_statsSelectPGNFile();');
  const closedList = plain(sr('__closedList'));
  sr("closeDialog=globalThis.__oldClose;document.querySelectorAll=globalThis.__oldQSAll;document.querySelector=globalThis.__oldQSD;_showStatsPasteDialog=globalThis.__oldPaste;AndroidBridge.statsSelectPGNFile=globalThis.__oldBridgePick;delete document.activeElement;");
  check(closedList.length === 2 && closedList[0] === 'imp' && closedList[1] === 'imp',
    'R-2 paste and file import close the triggering import dialog (imp), never the first unrelated dialog', closedList);

  // F-2 time mean coverage hint.
  sr(`_payload={pgn:'1. e4 {1.2s} e5 *',moveRecords:null,evals:null,playerColor:'white'};_parsedCacheKey=null;_parsedCacheResult=null;_selectedMoveIdx=-1;_fenSelected=false;render();`);
  check(contentEl.innerHTML.includes('data-time-coverage="1/2"') && (contentEl.innerHTML.includes('已识别') || contentEl.innerHTML.includes('Time recorded')),
    'F-2 time mean card shows visible recorded-moves coverage 1/2');
});

// =====================================================================
// H — RAV anchors, navigation bounds, legacy fallback, parseFromMoveRecords
// =====================================================================
group('H', () => {
  const ravCase = (pgn, vid, idx) => {
    stats.__ravCaseArgs = {pgn: pgn, vid: vid, idx: idx};
    return sr(`(function(){const _a=globalThis.__ravCaseArgs;_payload={pgn:_a.pgn,moveRecords:null,evals:null,playerColor:'white'};_parsedCacheKey=null;_parsedCacheResult=null;_selectedMoveIdx=-1;_variationMoves=null;_variationMeta=null;_fenSelected=false;_variations=[];const p=parsePGN(_payload.pgn);renderPGNText(p,null,null);selectVariationMove(_a.vid,_a.idx);const seq=(_variationMoves||[]).map(m=>m.notation);const meta=_variationMeta?{vc:_variationMeta.varClickedIdx,pvc:_variationMeta.playedVarCount}:null;return {seq:seq,meta:meta,v:(typeof _variations!=='undefined'&&_variations[_a.vid])?_variations[_a.vid]:null};})()`);
  };
  const c1 = plain(ravCase('1. e4 e5 (1... c5) 2. Nf3', 0, 0));
  check(JSON.stringify(c1.seq) === JSON.stringify(['e4', 'c5']), 'H01 RAV 1. e4 e5 (1... c5): anchor is black alternative before e5 → [e4,c5]', c1.seq);
  const c2 = plain(ravCase('1. e4 (1... c5) 2. Nf3', 0, 0));
  check(JSON.stringify(c2.seq) === JSON.stringify(['e4', 'c5']), 'H02 RAV 1. e4 (1... c5): insert after e4 on black turn → [e4,c5]', c2.seq);
  const c3 = plain(ravCase('1. e4 e5 (2. Bc4) 2. Nf3', 0, 0));
  check(JSON.stringify(c3.seq) === JSON.stringify(['e4', 'e5', 'Bc4']), 'H03 RAV 1. e4 e5 (2. Bc4): insert after e5 on white turn → [e4,e5,Bc4]', c3.seq);
  const c4 = plain(ravCase('10. Nf3 (10... d5) 11. Nc3', 0, 0));
  check(JSON.stringify(c4.seq) === JSON.stringify(['Nf3', 'd5']) && c4.v.sideAtStart === 'black' && c4.v.startTurn === 'black',
    'H04 RAV 10. Nf3 (10... d5): prefix preserved and startTurn/sideAtStart both black', c4);
  const c5 = plain(ravCase('1. e4 e5 2. Nf3 (2. Bc4) Nc6', 0, 0));
  check(JSON.stringify(c5.seq) === JSON.stringify(['e4', 'e5', 'Bc4']), 'H05 classic explicit white alternative (2. Bc4) replaces 2. Nf3 → [e4,e5,Bc4]', c5.seq);

  const badTail = plain(ravCase('1. e4 e5 (1... c5 Qd8) 2. Nf3', 0, 1));
  const navBad = plain(sr(`(function(){statsNavNext();const a=_variationMeta.varClickedIdx;statsNavLast();const b=_variationMeta.varClickedIdx;return {afterNext:a,afterLast:b};})()`));
  check(JSON.stringify(badTail.seq) === JSON.stringify(['e4', 'c5']) && badTail.meta.vc === 0 && navBad.afterNext === 0 && navBad.afterLast === 0,
    'B-4/H06 illegal variation tail clamps varClickedIdx to replayed moves and navNext/navLast respect bound', { seq: badTail.seq, meta: badTail.meta, navBad });

  // Toggle off same variation click (clean two-click sequence).
  sr('_variationMoves=null;_variationMeta=null;selectVariationMove(0,0);selectVariationMove(0,0);');
  check(sr('_variationMoves===null&&_variationMeta===null') === true, 'H07 clicking same variation move twice toggles selection off');

  // Legacy _variations entry fallback (round114 B9-06 compatibility).
  sr("_payload={pgn:'1... e5 (1... d5) 2. e4 *',moveRecords:null,evals:null};_parsedCacheKey=null;_parsedCacheResult=null;_variations=[{mainIdxBefore:0,moves:['d5'],sideAtStart:'black'}];_variationMoves=null;_variationMeta=null;selectVariationMove(0,0);");
  check(sr("_variationMoves&&_variationMoves.length===1&&_variationMoves[0].notation==='d5'") === true,
    'H08 legacy _variations entries without anchor metadata keep legacy B9-06 replay');
  sr("_variationMoves=null;_variationMeta=null;_selectedMoveIdx=-1;");

  // parseFromMoveRecords rejected executeMove records.
  const recRes = plain(sr(`(function(){const recs=[null,{from:'e7',to:'e5',piece:{type:'pawn',color:'black'},notation:'e5'},{from:'d4',to:'d5',piece:{type:'pawn',color:'white'},notation:'d5'},{from:'e2',to:'e4',piece:{type:'pawn',color:'white'},notation:'e4'}];const p=parseFromMoveRecords(recs,null,{},null,true);return {moves:p.moves.map(m=>m.notation),rej:Array.isArray(p.rejectedSan)?p.rejectedSan:null};})()`));
  check(JSON.stringify(recRes.moves) === JSON.stringify(['e5', 'e4']) && Array.isArray(recRes.rej) && recRes.rej.length === 1 && recRes.rej[0].san === 'd5' && typeof recRes.rej[0].tokenIdx === 'number',
    'F-1 parseFromMoveRecords collects failed executeMove SAN into rejectedSan without inflating moves[]', recRes);
});

// =====================================================================
// I — HTML export CSP, view perspective, XSS and fail-loud replacement
// =====================================================================
group('I', () => {
  sr("_payload={pgn:'1. e4 e5 *',moveRecords:null,evals:[{eval:100,mate:0},{eval:120,mate:0}],playerColor:'white'};_lang='zh';_statsViewColor='black';render();");
  sr("(function(){globalThis.__expHtml=null;AndroidBridge.exportStatsHTML=function(h){globalThis.__expHtml=h;};globalThis.__oldQSE=document.querySelector;document.querySelector=function(sel){if(sel==='script')return {textContent:globalThis.__scriptOverride||" + JSON.stringify(statsScriptText) + "};if(sel==='style')return {textContent:'body{color:#fff}'};if(sel.indexOf('Content-Security-Policy')>=0)return {getAttribute:function(k){return k==='content'?\"default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline'; img-src data:; worker-src blob:; connect-src 'none'; base-uri 'self'; form-action 'none'; object-src 'none'\":null;}};return globalThis.__oldQSE(sel);};})()");
  sr('_exportFullHTML();');
  const fullHtml = sr('__expHtml');
  check(typeof fullHtml === 'string' && fullHtml.includes('http-equiv="Content-Security-Policy"') && fullHtml.includes("script-src 'unsafe-inline' blob:") && fullHtml.includes("object-src 'none'"),
    'I01 full interactive export includes strict source CSP meta');
  const openIdx = fullHtml.indexOf('<script>');
  const closeIdx = fullHtml.lastIndexOf('</script>');
  check(openIdx >= 0 && closeIdx > openIdx, 'I02 full export contains one extractable inline script block');
  let compiledOk = false, payloadColor = null, pwned = false, renderThrew = false, roundTripPgn = null;
  if (openIdx >= 0 && closeIdx > openIdx) {
    const body = fullHtml.slice(openIdx + 8, closeIdx);
    try { new vm.Script(body); compiledOk = true; } catch (e) { compiledOk = false; }
    const sb = H.makeSandbox();
    sb.window.addEventListener = () => {};
    sb.addEventListener = () => {};
    const cEl = sb.document.createElement();
    sb.document.getElementById = id => (id === 'content' ? cEl : null);
    try { vm.runInContext(body, sb, { filename: 'exported-full.html' }); } catch (e) { renderThrew = true; }
    try {
      payloadColor = vm.runInContext('_payload && _payload.playerColor', sb);
      vm.runInContext('render();', sb);
    } catch (e) { renderThrew = true; }
    pwned = !!sb.__pwn;
  }
  check(compiledOk && payloadColor === 'black' && !renderThrew,
    'I03 exported script compiles, runs, renders, and carries current _statsViewColor into _payload.playerColor', { compiledOk, payloadColor, renderThrew });

  // XSS </script> breakout defence.
  const xssPgn = '1. e4 {</script><script>globalThis.__pwn=1</script>} e5 *';
  sr(`_payload={pgn:${JSON.stringify(xssPgn)},playerColor:'white'};_statsViewColor=null;_exportFullHTML();`);
  const xssHtml = sr('__expHtml');
  const xo = xssHtml.indexOf('<script>'), xc = xssHtml.lastIndexOf('</script>');
  let xssCompiled = false, xssPwn = false, xssPgnBack = null;
  if (xo >= 0 && xc > xo) {
    const sb2 = H.makeSandbox();
    sb2.window.addEventListener = () => {}; sb2.addEventListener = () => {};
    sb2.document.getElementById = () => ({ innerHTML: '' });
    try { vm.runInContext(xssHtml.slice(xo + 8, xc), sb2); xssCompiled = true; } catch (e) { xssCompiled = false; }
    xssPwn = !!sb2.__pwn;
    try { xssPgnBack = vm.runInContext('_payload.pgn', sb2); } catch (e) {}
  }
  check(!xssHtml.includes('</script><script>globalThis.__pwn') && xssCompiled && !xssPwn && xssPgnBack === xssPgn,
    'I04 </script> inside PGN is encoded as \\u003c and round-trips without XSS execution');

  // Fail-loud single-line anchor replacement when declaration appears twice.
  sr("globalThis.__errCount=0;globalThis.__oldConsoleErr=console.error;console.error=function(){globalThis.__errCount++;};globalThis.__scriptOverride=" + JSON.stringify(statsScriptText + '\nlet _payload=null;\n') + ";_exportFullHTML();globalThis.__scriptOverride=null;console.error=globalThis.__oldConsoleErr;");
  const dupHtml = sr('__expHtml');
  const dupErrCount = sr('__errCount');
  let dupCompiled = false;
  if (dupHtml) {
    const a = dupHtml.indexOf('<script>'), b = dupHtml.lastIndexOf('</script>');
    try { new vm.Script(dupHtml.slice(a + 8, b)); dupCompiled = true; } catch (e) { dupCompiled = false; }
  }
  check(dupErrCount >= 1 && dupCompiled,
    'I05 duplicate let _payload declaration triggers fail-loud console.error and still yields compilable script', { dupErrCount, dupCompiled });

  // Static export CSP (script-src 'none') and no script tags.
  sr("(function(){globalThis.__fakeContent={cloneNode:function(){return {innerHTML:'<div class=\"stat-item\">ok</div>',querySelectorAll:function(){return {forEach:function(){}};}};}};globalThis.__oldGID4=document.getElementById;document.getElementById=function(id){return id==='content'?globalThis.__fakeContent:null;};_exportStaticHTML();document.getElementById=globalThis.__oldGID4;})()");
  const staticHtml = sr('__expHtml');
  check(staticHtml.includes('http-equiv="Content-Security-Policy"') && staticHtml.includes("script-src 'none'") && staticHtml.includes("object-src 'none'") && !staticHtml.includes('<script'),
    'I06 static export carries tightened script-src none CSP meta and contains no scripts');
  sr("document.querySelector=globalThis.__oldQSE;AndroidBridge.exportStatsHTML=function(){};");
});

// =====================================================================
// R195 — fixes for the round-195 review items
// =====================================================================
group('R195', () => {
  // R195-01: rejected mainline SAN tokens must not shift the displayed ply
  // of an explicit-anchor variation move.
  const r195Var = (pgn, vid, idx) => {
    stats.__r195 = {pgn: pgn, vid: vid, idx: idx};
    return plain(sr(`(function(){_payload={pgn:globalThis.__r195.pgn,moveRecords:null,evals:null,playerColor:'white'};_parsedCacheKey=null;_parsedCacheResult=null;_selectedMoveIdx=-1;_variationMoves=null;_variationMeta=null;_fenSelected=false;_variations=[];const p=parsePGN(_payload.pgn);renderPGNText(p,null,null);selectVariationMove(globalThis.__r195.vid,globalThis.__r195.idx);const m=_variationMoves[_variationMoves.length-1];return {displayPly:m&&m.displayPly,mainIdxReplaced:_variationMeta&&_variationMeta.mainIdxReplaced,html:document.getElementById('content').innerHTML};})()`));
  };
  const r195_1 = r195Var('1. zzz zzz 2. e4 e5 (2... c5)', 0, 0);
  check(r195_1.displayPly === 3 && r195_1.mainIdxReplaced === 3 && r195_1.html.indexOf('第 2步（黑方）') >= 0,
    'R195-01 skipped rejected SAN keeps variation move display ply (c5 shows 2... c5)', r195_1);
  const r195_1b = r195Var('1. e4 e5 (2. Nf3 Nc6) *', 0, 0);
  check(r195_1b.displayPly === 2 && r195_1b.html.indexOf('第 2步（白方）') >= 0,
    'R195-01b continuation variation starts at the ply after the anchor (Nf3 shows 2. Nf3)', r195_1b);
  const r195_1c = r195Var('1. e4 + e5 (2. Nf3 Nc6) *', 0, 1);
  check(r195_1c.displayPly === 3 && r195_1c.html.indexOf('第 2步（黑方）') >= 0,
    'R195-01c standalone check suffix does not advance the anchor SAN ordinal (Nc6 shows 2... Nc6)', r195_1c);

  // R195-01d: legacy entries without anchor metadata keep the old fallback.
  const r195_1d = plain(sr(`(function(){_payload={pgn:'1... e5 (1... d5) 2. e4 *',moveRecords:null,evals:null};_parsedCacheKey=null;_parsedCacheResult=null;_selectedMoveIdx=-1;_variationMoves=null;_variationMeta=null;_fenSelected=false;_variations=[{mainIdxBefore:0,moves:['d5'],sideAtStart:'black'}];selectVariationMove(0,0);return {displayPly:_variationMoves[0]&&_variationMoves[0].displayPly,mainIdxReplaced:_variationMeta&&_variationMeta.mainIdxReplaced};})()`));
  check(r195_1d.displayPly === 0 && r195_1d.mainIdxReplaced === 0,
    'R195-01d legacy entries without anchor metadata keep fallback displayPly/mainIdxReplaced', r195_1d);

  // R195-02: live depth/seldepth snapshot is independent of navigation cache
  // and only applies to the viewed step in batch and manual eval.
  const r195_2 = plain(run(`(function(){reviewMode=true;playerColor='white';_reviewEvalCache.clear();reviewStep=2;
    _reviewAnalyzeAllActive=true;_evalRequestBatchGen=1;_reviewAnalyzeStep=2;_evalLoading=false;
    onEngineProgress(18,1000,2000,0,0,0,0,0,25);
    const batchCur=_reviewEvalBarExtraOpts();
    _sfDepth=22;_sfSeldepth=40;
    const batchAfterNav=_reviewEvalBarExtraOpts();
    _reviewAnalyzeStep=1;const batchOther=_reviewEvalBarExtraOpts();
    _reviewAnalyzeAllActive=false;_evalRequestBatchGen=0;_evalLoading=true;_reviewEvalRequestedStep=2;
    _evalRequestGen=7;_evalLastDispatchedGen=7;
    _reviewLiveDepth={batch:false,gen:7,step:2,depth:0,seldepth:0};
    onEngineProgress(12,500,900,0,0,0,0,0,19);
    _sfDepth=33;_sfSeldepth=44;
    const manualCur=_reviewEvalBarExtraOpts();
    reviewStep=5;onEngineProgress(20,700,1200,0,0,0,0,0,22);
    const manualOtherView=_reviewEvalBarExtraOpts();
    reviewStep=2;const manualBack=_reviewEvalBarExtraOpts();
    reviewStep=3;_reviewEvalRequestedStep=3;_evalRequestGen=8;
    onEngineProgress(21,700,1200,0,0,0,0,0,24);
    const manualStale=_reviewEvalBarExtraOpts();
    const snap={step:_reviewLiveDepth.step,gen:_reviewLiveDepth.gen,depth:_reviewLiveDepth.depth};
    _reviewEvalRequestedStep=1;const manualOther=_reviewEvalBarExtraOpts();
    reviewStep=2;_evalLoading=false;_reviewEvalRequestedStep=-1;_reviewAnalyzeStep=-1;_reviewLiveDepth={batch:false,gen:-1,step:-1,depth:0,seldepth:0};_sfDepth=0;_sfSeldepth=0;_evalRequestGen=0;_evalLastDispatchedGen=0;
    return {batchCur:batchCur,batchAfterNav:batchAfterNav,batchOther:batchOther,manualCur:manualCur,manualOtherView:manualOtherView,manualBack:manualBack,manualStale:manualStale,snap:snap,manualOther:manualOther};})()`));
  check(r195_2.batchCur.depth === 18 && r195_2.batchCur.seldepth === 25 &&
    r195_2.batchAfterNav.depth === 18 && r195_2.batchAfterNav.seldepth === 25 &&
    r195_2.batchOther.depth === 0 && r195_2.batchOther.seldepth === 0 &&
    r195_2.manualCur.depth === 12 && r195_2.manualCur.seldepth === 19 &&
    r195_2.manualOtherView.depth === 0 && r195_2.manualBack.depth === 20 && r195_2.manualBack.seldepth === 22 &&
    r195_2.manualStale.depth === 0 && r195_2.manualStale.seldepth === 0 &&
    r195_2.snap.step === 2 && r195_2.snap.gen === 7 && r195_2.snap.depth === 20 &&
    r195_2.manualOther.depth === 0,
    'R195-02 batch/manual live snapshot survives navigation and records off-view progress; debounce-era progress from the old search is not mislabeled', r195_2);

  // R195-03: the FEN-specific fallback warning follows parsePGN's own header
  // rules (quoted or unquoted, CR newlines, tags sharing a line) and never
  // fires for a generic parse failure.
  const r195_3html = pgn => {
    stats.__r195pgn = pgn;
    sr("_lang='zh';_payload={pgn:globalThis.__r195pgn,moveRecords:null,evals:null};_parsedCacheKey=null;_parsedCacheResult=null;render();");
    return sr("document.getElementById('content').innerHTML");
  };
  const r195_3empty = r195_3html('');
  const r195_3fen = r195_3html('[FEN "not a fen"]\n*');
  const r195_3unquoted = r195_3html('[FEN not-a-fen]\n*');
  const r195_3cr = r195_3html('[FEN "not a fen"]\r*');
  const r195_3sameline = r195_3html('[Event "x"] [FEN "not a fen"]\n*');
  const r195_3crlines = r195_3html('[Event "x"]\r[FEN "not a fen"]\r*');
  const r195_3multiline = r195_3html('[Event "Club\nFinal"] [FEN "invalid"] *');
  const r195_3escape = r195_3html('[Event "Club \\"Final\\""] [Site "Club"] [FEN "invalid"] *');
  const r195_3comment = r195_3html('[Event "A"] {note}\n%esc\n[Site "Club"] ;one\n[FEN "invalid"] *');
  check(r195_3empty.indexOf('PGN 解析失败') >= 0 && r195_3empty.indexOf('data-invalid-fen-warn') < 0 &&
    r195_3fen.indexOf('data-invalid-fen-warn') >= 0 &&
    r195_3unquoted.indexOf('data-invalid-fen-warn') >= 0 &&
    r195_3cr.indexOf('data-invalid-fen-warn') >= 0 &&
    r195_3sameline.indexOf('data-invalid-fen-warn') >= 0 &&
    r195_3crlines.indexOf('data-invalid-fen-warn') >= 0 &&
    r195_3sameline.indexOf('<th>FEN</th>') >= 0 &&
    r195_3crlines.indexOf('<th>FEN</th>') >= 0 &&
    r195_3multiline.indexOf('<th>Event</th><td>Club\nFinal</td>') >= 0 &&
    r195_3multiline.indexOf('<th>FEN</th>') >= 0 &&
    r195_3escape.indexOf('<th>Event</th>') >= 0 &&
    r195_3escape.indexOf('<th>Site</th>') >= 0 &&
    r195_3escape.indexOf('<th>FEN</th>') >= 0 &&
    r195_3comment.indexOf('<th>Site</th>') >= 0 &&
    r195_3comment.indexOf('<th>FEN</th>') >= 0,
    'R195-03 invalid-FEN warning is FEN-header specific and follows parsePGN header rules (incl. same-line tags, CR, multi-line/escaped values and comment gaps)',
    { empty: r195_3empty, fen: r195_3fen, unquoted: r195_3unquoted, cr: r195_3cr, sameline: r195_3sameline, crlines: r195_3crlines, multiline: r195_3multiline, escape: r195_3escape, comment: r195_3comment });

  // R195-04: the perspective toggle keeps keyboard focus across the re-render
  // without destroying the move-list roving cursor.
  const r195_4key = sr("(function(){return _statsA11yMoveKey({dataset:{viewColorToggle:'1'},getAttribute:function(){return null;},id:''});})()");
  const r195_4focus = plain(sr(`(function(){const orig=document.getElementById;let got=null;const btn={getAttribute:function(){return null;},setAttribute:function(){},focus:function(){got='viewcolor';}};const root={querySelector:function(sel){return sel==='[data-view-color-toggle]'?btn:null;}};document.getElementById=function(id){return id==='content'?root:null;};_statsAfterRender('viewcolor');document.getElementById=orig;return got;})()`));
  sr(`_a11yMoveKey='main:1';_payload={pgn:'1. e4 e5 *',moveRecords:null,evals:null,playerColor:'white'};_statsViewColor='white';document.activeElement={dataset:{viewColorToggle:'1'},getAttribute:function(){return null;},id:''};_parsedCacheKey=null;_parsedCacheResult=null;render();document.activeElement=null;`);
  const r195_4cursor = sr('_a11yMoveKey');
  check(r195_4key === 'viewcolor' && r195_4focus === 'viewcolor' && r195_4cursor === 'main:1',
    'R195-04 perspective toggle has a focus key, focus is restored and the move-list cursor is preserved',
    { key: r195_4key, focus: r195_4focus, cursor: r195_4cursor });

  // R195-05: the static export path actually removes the perspective toggle.
  const r195_5 = plain(sr(`(function(){
    let labelText=null;
    const toggle={textContent:'黑方视角',getAttribute:function(){return null;},parentNode:{replaceChild:function(node,old){labelText=node.textContent;}}};
    const clone={
      querySelectorAll:function(sel){
        if(sel==='[data-view-color-toggle]')return {forEach:function(fn){fn(toggle);}};
        return {forEach:function(){}};
      },
      get innerHTML(){return (labelText!==null?'<span class="pov-static-label">'+labelText+'</span>':'<button data-view-color-toggle="1">'+toggle.textContent+'</button>')+'<div class="stat-item">ok</div>';}
    };
    const oldQS=document.querySelector,oldGID=document.getElementById,oldExp=AndroidBridge.exportStatsHTML;
    globalThis.__exp195=null;
    document.querySelector=function(sel){ if(sel==='style')return {textContent:''}; return null; };
    document.getElementById=function(id){ return id==='content'?{cloneNode:function(){return clone;}}:null; };
    AndroidBridge.exportStatsHTML=function(h){globalThis.__exp195=h;};
    _exportStaticHTML();
    document.querySelector=oldQS;document.getElementById=oldGID;AndroidBridge.exportStatsHTML=oldExp;
    return {labelText:labelText,html:globalThis.__exp195};
  })()`));
  check(r195_5 && r195_5.labelText === '黑方视角' && typeof r195_5.html === 'string' &&
    r195_5.html.indexOf('data-view-color-toggle') < 0 && r195_5.html.indexOf('pov-static-label') >= 0 &&
    r195_5.html.indexOf('黑方视角') >= 0 && r195_5.html.indexOf('stat-item') >= 0,
    'R195-05 static export replaces [data-view-color-toggle] with a non-interactive current-view label', r195_5);
});

// =====================================================================
// R197 — round-197 review fixes (R197-01..06)
// =====================================================================
group('R197', () => {
  // R197-01a: malformed tag recovery is linear (no repeated rescan to EOF).
  {
    const measure = (n) => sr(`(function(){
      const s='[FEN "bad"]\\n'+'[A '.repeat(${n});
      const samples=[];
      for(let k=0;k<5;k++){
        const t0=performance.now();
        _statsPgnHeaderMap(s);
        samples.push(performance.now()-t0);
      }
      samples.sort((a,b)=>a-b);
      return samples[0];
    })()`);
    measure(20000); // warm-up
    const t1 = measure(40000), t2 = measure(80000), t4 = measure(160000);
    const r1 = t2 / Math.max(t1, 1), r2 = t4 / Math.max(t2, 1);
    check(r1 <= 3.5 && r2 <= 3.5,
      'R197-01 header recovery on unclosed [A runs scales linearly (<=3.5x per doubling)', { t1, t2, t4, r1, r2 });
  }

  // R197-01b: comment gaps are skipped during recovery and recovery semantics match.
  {
    const res = plain(sr(`({
      injected:_statsPgnHeaderMap('[Event "E"]\\n[FEN "unclosed\\n{[White "Injected"]}\\n[Site "RealSite"]\\n1. e4 *'),
      semi:_statsPgnHeaderMap('[Event "E"]\\n[FEN "unclosed\\n; [White "SemiInj"]\\n[Site "SemiSite"]\\n1. e4 *'),
      pct:_statsPgnHeaderMap('[Event "E"]\\n[FEN "unclosed\\n% [White "PctInj"]\\n[Site "PctSite"]\\n1. e4 *'),
      unquoted:_statsPgnHeaderMap('[FEN invalid]\\n[Event "Club"]\\n\\n1. e4'),
      unclosed:_statsPgnHeaderMap('[FEN invalid without close\\n[Event "Club"]\\n\\n1. e4'),
      movetext:_statsPgnHeaderMap('1. e4 {[White "Injected"]} e5')
    })`));
    check(res.injected.Event === 'E' && res.injected.Site === 'RealSite' && res.injected.White === undefined &&
      res.semi.Site === 'SemiSite' && res.semi.White === undefined &&
      res.pct.Site === 'PctSite' && res.pct.White === undefined &&
      res.unquoted.Event === 'Club' && res.unquoted.FEN === 'invalid' &&
      res.unclosed.Event === 'Club' && res.movetext.White === undefined,
      'R197-01 recovery skips {} / ; / % comment fake tags and preserves R196-04 recovery semantics', res);
  }

  // R197-01c (PR#119 CR 5114833643): recovery stops at ']' and never reads movetext fake tags.
  {
    const r = plain(sr(`({
      fake:_statsPgnHeaderMap('[FEN "invalid"] [Bad] 1. e4 [White "Fake"]'),
      fake2:_statsPgnHeaderMap('[FEN "invalid"] [Bad] 1. e4 ; comment [White "C"]' + String.fromCharCode(10) + ' [Result "1-0"]')
    })`));
    check(r.fake.White === undefined && r.fake2.White === undefined,
      'R197-01c header recovery stops at ] and never extracts [White] tokens from movetext', r);
  }

  // R197-02a: renderer skips pure suffix tokens (+!+, +!?, +) keeping main:0/1/2 clicks & colors.
  {
    const renderCase = (pgn) => plain(sr(`(function(){
      _payload={pgn:${JSON.stringify(pgn)},moveRecords:null,evals:null,playerColor:'white'};
      _parsedCacheKey=null;_parsedCacheResult=null;_variations=[];_selectedMoveIdx=-1;_variationMoves=null;
      const p=parsePGN(_payload.pgn);
      const html=renderPGNText(p,null,null);
      const spans=[];
      const chunks=html.split('<span');
      for(let ci=1;ci<chunks.length;ci++){
        const openTag='<span'+chunks[ci].slice(0,chunks[ci].indexOf('>'))+'>';
        if(openTag.indexOf('class="move"')<0)continue;
        const dm=/data-move-idx="main:([0-9]+)"/.exec(openTag);
        const after=chunks[ci]+'__SPAN__'+(chunks[ci+1]||'');
        const whitePiece=after.indexOf('piece-white')>=0, blackPiece=after.indexOf('piece-black')>=0;
        spans.push({idx:dm?+dm[1]:null, disabled:openTag.indexOf('aria-disabled="true"')>=0, whitePiece, blackPiece});
      }
      return {moves:p.moves.map(m=>({n:m.notation,pc:m.piece.color})), spans:spans};
    })()`));
    const okAll = ['1. e4 +!+ e5 2. Nf3 *', '1. e4 +!? e5 2. Nf3 *', '1. e4 + e5 2. Nf3 *'].every((pgn) => {
      const r = renderCase(pgn);
      return r.moves.length === 3 && r.spans.length === 3 &&
        r.spans[0].idx === 0 && r.spans[1].idx === 1 && r.spans[2].idx === 2 &&
        r.spans.every(s => !s.disabled) &&
        r.spans[0].whitePiece && r.spans[1].blackPiece && r.spans[2].whitePiece;
    });
    check(okAll, 'R197-02a renderPGNText skips +!+ / +!? / + pure suffix tokens so e5 and Nf3 map to main:1 / main:2 with correct colours');
  }

  // R197-02b: _parsePGNText comment scan ignores move-number-suffix tokens (10...+), keeps castling 0-0.
  {
    const r = plain(run(`({
      suffix:_parsePGNText('1. e4 10...+ e5 {[%eval 0.25]} 2. Nf3 *').extractedEvals.map(e=>({reviewStep:e.reviewStep,eval:e.eval})),
      plain:_parsePGNText('1. e4 e5 {[%eval 0.25]} 2. Nf3 *').extractedEvals.map(e=>({reviewStep:e.reviewStep,eval:e.eval})),
      castle:_parsePGNText('1. O-O {[%eval 0.3]} e5 *').extractedEvals.map(e=>({reviewStep:e.reviewStep,eval:e.eval})),
      castle0:_parsePGNText('1. 0-0 {[%eval 0.3]} e5 *').extractedEvals.map(e=>({reviewStep:e.reviewStep,eval:e.eval}))
    })`));
    check(r.suffix.length === 1 && r.suffix[0].reviewStep === 2 && r.suffix[0].eval === 25 &&
      r.plain.length === 1 && r.plain[0].reviewStep === 2 &&
      r.castle.length === 1 && r.castle[0].reviewStep === 1 &&
      r.castle0.length === 1 && r.castle0[0].reviewStep === 1,
      'R197-02b _parsePGNText attaches [%eval 0.25] after 10...+ to reviewStep 2 and keeps 0-0 castling counting', r);
  }

  // R197-02c (PR#119 CR 5114833641): NAG glued to SAN ($1e5) counts e5 so eval attaches after e5.
  {
    const r = plain(run(`({
      nagGlue:_parsePGNText('1. e4 $1e5 {[%eval -0.25]} 2. Nf3 *').extractedEvals.map(e=>({reviewStep:e.reviewStep,eval:e.eval})),
      nagSpaced:_parsePGNText('1. e4 $1 e5 {[%eval -0.25]} 2. Nf3 *').extractedEvals.map(e=>({reviewStep:e.reviewStep,eval:e.eval})),
      suffixKeep:_parsePGNText('1. e4 10...+ e5 {[%eval 0.25]} 2. Nf3 *').extractedEvals.map(e=>({reviewStep:e.reviewStep,eval:e.eval}))
    })`));
    check(r.nagGlue.length === 1 && r.nagGlue[0].reviewStep === 2 && r.nagGlue[0].eval === -25 &&
      r.nagSpaced.length === 1 && r.nagSpaced[0].reviewStep === 2 &&
      r.suffixKeep.length === 1 && r.suffixKeep[0].reviewStep === 2,
      'R197-02c _parsePGNText treats NAG $1 as token boundary so $1e5 counts e5 (eval at reviewStep 2) while 10...+ stays skipped', r);
  }

  // R197-02d (PR#119 CR 5115126830): unrecognized token Xf3 consumes one ordinal matching mainTokens.
  {
    const r = plain(run(`(function(){
      const p=_parsePGNText('1. e4 Xf3 e5 {[%eval 0.20] 黑方注释} *');
      return {mainTokens:p.mainTokens, comments:p.extractedComments.map(c=>({moveIdx:c.moveIdx,comment:c.comment})), evals:p.extractedEvals.map(e=>({reviewStep:e.reviewStep,eval:e.eval}))};
    })()`));
    check(r.mainTokens.join(',') === 'e4,Xf3,e5' &&
      r.comments.length === 1 && r.comments[0].moveIdx === 2 && r.comments[0].comment === '黑方注释' &&
      r.evals.length === 1 && r.evals[0].reviewStep === 3 && r.evals[0].eval === 20,
      'R197-02d _parsePGNText counts full token Xf3 like mainTokens so comment moveIdx=2 and eval reviewStep=3', r);
  }

  // R197-02e (PR#119 round-3 CR 5115459470 / 5115609347): bare move numbers (1 e4) and spaced results (1 - 0).
  {
    const r = plain(run(`({
      bare:_parsePGNText('1 e4 e5 {[%eval 0.20] 注释} *').extractedEvals.map(e=>e.reviewStep),
      dotted:_parsePGNText('1. e4 e5 {[%eval 0.20] 注释} *').extractedEvals.map(e=>e.reviewStep),
      note:_parsePGNText('1 e4 {[%eval 0.20] note} e5 *').extractedEvals.map(e=>({s:e.reviewStep,v:e.eval})),
      sp1:_parsePGNText('1. e4 1 - 0 {final note}').extractedComments.map(c=>c.moveIdx),
      sp2:_parsePGNText('1. e4 1 - 0 {[%eval 0.2] note}').extractedEvals.map(e=>e.reviewStep),
      mt1:_parsePGNText('1. e4 1 - 0 {final note}').mainTokens,
      mt2:_parsePGNText('1 e4 {[%eval 0.20] note} e5 *').mainTokens
    })`));
    check(r.bare.length === 1 && r.bare[0] === 2 && r.dotted.length === 1 && r.dotted[0] === 2 &&
      r.note.length === 1 && r.note[0].s === 1 && r.note[0].v === 20 && r.mt2.join(',') === 'e4,e5',
      'R197-02e bare move number "1 e4" is normalised/skipped identically to "1. e4" (comment moveIdx/reviewStep aligned with mainTokens)', r);
    check(r.mt1.join(',') === 'e4' && r.sp1.length === 1 && r.sp1[0] === 0 &&
      r.sp2.length === 1 && r.sp2[0] === 1,
      'R197-02e spaced result "1 - 0" is skipped as a whole so trailing comment moveIdx=0 and eval reviewStep=1', r);
  }

  // R197-02f (PR#119 round-3 CR 5115609355 / 5115609361 / 5115667095): NAG-glue, result+suffix and non-digit $ boundaries.
  {
    const r = plain(run(`({
      nagIn:_parsePGNText('1. e4 N$1f3 {[%eval 0.2] note} *').extractedEvals.map(e=>({s:e.reviewStep,v:e.eval})),
      nagMt:_parsePGNText('1. e4 N$1f3 {[%eval 0.2] note} *').mainTokens,
      nagPre:_parsePGNText('1. e4 $1e5 {[%eval -0.25]} 2. Nf3 *').extractedEvals.map(e=>e.reviewStep),
      resSufMt:_parsePGNText('1. e4 e5 1-0! {[%eval 0.2] note}').mainTokens,
      resSufC:_parsePGNText('1. e4 e5 1-0! {[%eval 0.2] note}').extractedComments.map(c=>c.moveIdx),
      resSufE:_parsePGNText('1. e4 e5 1-0! {[%eval 0.2] note}').extractedEvals.map(e=>e.reviewStep),
      dolMt:_parsePGNText('1. e4$abc {[%eval 0.2] note} e5 *').mainTokens,
      dolC:_parsePGNText('1. e4$abc {[%eval 0.2] note} e5 *').extractedComments.map(c=>c.moveIdx),
      dolE:_parsePGNText('1. e4$abc {[%eval 0.2] note} e5 *').extractedEvals.map(e=>e.reviewStep)
    })`));
    check(r.nagMt.join(',') === 'e4,Nf3' && r.nagIn.length === 1 && r.nagIn[0].s === 2 && r.nagIn[0].v === 20 &&
      r.nagPre.length === 1 && r.nagPre[0] === 2,
      'R197-02f N$1f3 counts as one token (eval at reviewStep 2) while spaced $1e5 also stays correct', r);
    check(r.resSufMt.join(',') === 'e4,e5' && r.resSufC.length === 1 && r.resSufC[0] === 1 &&
      r.resSufE.length === 1 && r.resSufE[0] === 2 &&
      r.dolMt.join(',') === 'e4$abc,e5' && r.dolC.length === 1 && r.dolC[0] === 0 && r.dolE.length === 1 && r.dolE[0] === 1,
      'R197-02f "1-0!" result+suffix and non-digit "$" (e4$abc) follow Phase 3 rules (no extra plies)', r);
  }

  // R197-03: MultiPV scoreMate:0 badge direction matches #+0/#-0 across all 4 (isBTM x playerColor) combinations.
  {
    const prevColor = run('playerColor');
    const matrix = plain(run(`(function(){
      const prevPc=playerColor;
      const out=[];
      try{
        for(const btm of [true,false])for(const pc of ['white','black']){
          playerColor=pc;
          const m0={scoreMate:0};
          const m3={scoreMate:3}, mn3={scoreMate:-3}, cp={scoreCp:120};
          const r0=_multiPVPlayerReportFor(m0,btm), r3=_multiPVPlayerReportFor(m3,btm), rn3=_multiPVPlayerReportFor(mn3,btm), rcp=_multiPVPlayerReportFor(cp,btm);
          out.push({btm:btm,pc:pc,scoreText:_multiPVScoreText(m0,btm),desc0:r0&&r0.descKey,rep0:r0&&r0.playerEvalCp,wv0:r0&&r0.whiteValue,
            d3:r3&&r3.descKey,dn3:rn3&&rn3.descKey,dcp:rcp&&rcp.descKey,score3:_multiPVScoreText(m3,btm)});
        }
      }finally{playerColor=prevPc;}
      return out;
    })()`));
    run('playerColor=' + JSON.stringify(prevColor));
    // PR#119 CR (5114833647): assert scoreText from btm independently first,
    // then verify whiteValue / desc0 against the independently expected sign.
    const scoreTextOk = matrix.every(c => c.scoreText === (c.btm ? '#+0' : '#-0'));
    const m0ok = matrix.every((c) => {
      if (c.desc0 === 'equal_pos') return false;
      const whiteWinning = c.desc0 === 'you_winning';
      const whiteLosing = c.desc0 === 'you_losing';
      if (c.btm) {
        // btm=true (black to move, mated) -> White wins (#+0)
        return c.wv0 > 0 && (c.pc === 'white' ? whiteWinning : whiteLosing);
      }
      // btm=false (white to move, mated) -> Black wins (#-0)
      return c.wv0 < 0 && (c.pc === 'black' ? whiteWinning : whiteLosing);
    });
    check(matrix.length === 4 && scoreTextOk && m0ok &&
      matrix.every((c, i) => {
        // scoreMate +3: isBTM=true -> wM=-3 (#-3); isBTM=false -> wM=+3 (#+3)
        const expScore3 = c.btm ? '#-3' : '#+3';
        return c.score3 === expScore3 && c.d3 !== 'equal_pos' && c.dn3 !== 'equal_pos' && c.dcp !== 'equal_pos';
      }),
      'R197-03 MultiPV mate 0 reports winning side matching #+0/#-0 for all 4 combinations; ±3 and cp unchanged', matrix);
  }

  // R197-04b (PR#119 CR 5115126835): explicit N... continuation variation keeps mismatched-color Nf3 and replays Nc6.
  {
    const r = plain(sr(`(function(){
      const recE4={from:'e2',to:'e4',notation:'e4',piece:{type:'pawn',color:'white'}};
      const recNf3={from:'g1',to:'f3',notation:'Nf3',piece:{type:'knight',color:'white'}};
      _payload={pgn:'1. e4 2. Nf3 (2... Nc6) *',moveRecords:[recE4,null,recNf3],evals:null,playerColor:'white'};
      _parsedCacheKey=null;_parsedCacheResult=null;_selectedMoveIdx=-1;_variationMoves=null;_variationMeta=null;_fenSelected=false;_variations=[];
      renderPGNText('1. e4 2. Nf3 (2... Nc6) *');
      const hasExplicitFlag=_variations[0]&&_variations[0].hasExplicitSide===true;
      selectVariationMove(0,0);
      return {hasExplicitFlag, seq:(_variationMoves||[]).map(m=>m.notation), playedCount:_variationMeta&&_variationMeta.playedVarCount};
    })()`));
    check(r.hasExplicitFlag && r.seq.join(',') === 'e4,Nf3,Nc6' && r.playedCount === 1,
      'R197-04b explicit N... variation (2... Nc6) keeps anchor Nf3 and replays Nc6', r);
  }

  // R197-04: anchor color mismatch ([e4,null,Nf3]) lets (d4) replay instead of being dropped.
  {
    const r = plain(sr(`(function(){
      const recE4={from:'e2',to:'e4',notation:'e4',piece:{type:'pawn',color:'white'}};
      const recNf3={from:'g1',to:'f3',notation:'Nf3',piece:{type:'knight',color:'white'}};
      _payload={pgn:'1. e4 2. Nf3 (d4)',moveRecords:[recE4,null,recNf3],evals:null,playerColor:'white'};
      _parsedCacheKey=null;_parsedCacheResult=null;_selectedMoveIdx=-1;_variationMoves=null;_variationMeta=null;_fenSelected=false;_variations=[];
      renderPGNText('1. e4 2. Nf3 (d4)');
      const gp=_getParsed();
      selectVariationMove(0,0);
      return {mainMoves:gp.moves.map(m=>m.notation), seq:(_variationMoves||[]).map(m=>m.notation),
        playedCount:_variationMeta&&_variationMeta.playedVarCount, lastPly:_variationMoves.length?_variationMoves[_variationMoves.length-1].displayPly:null};
    })()`));
    check(r.seq[r.seq.length - 1] === 'd4' && r.seq.join(',') === 'e4,d4' &&
      r.playedCount === 1 && r.lastPly === 1,
      'R197-04 anchor color mismatch cuts mismatched Nf3 slot and replays (d4) with correct ply', r);
  }

  // R197-05: time summary helpers have no free `parsed` in PartA, <=8 formal params and byte-identical time HTML.
  {
    const goldenA = "<div class=\"stats-grid\"><div class=\"stat-item\"><div class=\"label\">\u603b\u7528\u65f6</div><div class=\"value\">1m 23s</div></div><div class=\"stat-item\"><div class=\"label\">\u767d\u65b9\u7528\u65f6</div><div class=\"value white\">1m 20s</div></div><div class=\"stat-item\"><div class=\"label\">\u9ed1\u65b9\u7528\u65f6</div><div class=\"value black\">3.0\u79d2</div></div><div class=\"stat-item\"><div class=\"label\">\u5e73\u5747\u6bcf\u6b65</div><div class=\"value\">16.7\u79d2</div></div><div class=\"stat-item\"><div class=\"label\">\u767d\u65b9\u5e73\u5747</div><div class=\"value white\">26.8\u79d2</div></div><div class=\"stat-item\"><div class=\"label\">\u9ed1\u65b9\u5e73\u5747</div><div class=\"value black\">1.5\u79d2</div></div></div>";
    const goldenB = "<div class=\"time-coverage-hint\" data-time-coverage=\"5/5\" style=\"font-size:.75rem;color:var(--muted);margin-top:6px\">\u5df2\u8bc6\u522b 5/5 \u6b65\u7528\u65f6</div><div class=\"stats-grid\" style=\"margin-top:10px\"><div class=\"stat-item\"><div class=\"label\">\u6700\u957f\u7528\u65f6\u6b65</div><div class=\"value\">3.<br><span style=\"font-size:.85rem\">1m 5s</span></div></div><div class=\"stat-item\"><div class=\"label\">\u6700\u77ed\u7528\u65f6\u6b65</div><div class=\"value\">2...<br><span style=\"font-size:.85rem\">0.8\u79d2</span></div></div><div class=\"stat-item\"><div class=\"label\">\u7528\u65f6\u6ce2\u52a8</div><div class=\"value\">\u6807\u51c6\u5dee: 24.5\u79d2</div></div><div class=\"stat-item\"><div class=\"label\">\u957f\u8003\u6b65\u6570 (>10s)</div><div class=\"value\">2</div></div><div class=\"stat-item\"><div class=\"label\">\u79d2\u8d70\u6b65\u6570 (<1s)</div><div class=\"value\">1</div></div></div><div style=\"margin-top:14px\"><h3 style=\"font-size:.85rem;color:var(--accent);margin-bottom:6px\">\u5404\u9636\u6bb5\u7528\u65f6\u5360\u6bd4</h3><div class=\"stats-grid\"><div class=\"stat-item\"><div class=\"label\">\u5f00\u5c40 (5 \u6b65)</div><div class=\"value\">1m 23s<br><span style=\"font-size:.8rem\">100%</span></div></div></div></div>";
    const r = plain(sr(`(function(){
      const params=(fn)=>{const s=fn.toString();const sub=s.slice(s.indexOf('(')+1,s.indexOf(')'));return sub.trim()?sub.split(',').map(x=>x.trim()):[];};
      const aP=params(_rsTimeSummaryPartA), bP=params(_rsTimeSummaryPartB), b1P=params(_rsTimePartB1);
      const aSrc=_rsTimeSummaryPartA.toString();
      const bodyOnly=aSrc.slice(aSrc.indexOf(')')+1);
      _payload={pgn:'1. e4 {[%emt 0:00:03.5]} e5 {[%emt 0:00:02.2]} 2. Nf3 {[%emt 0:00:12]} Nc6 {[%emt 0:00:00.8]} 3. Bb5 {[%emt 0:01:05]} *',moveRecords:null,evals:null,playerColor:'white'};
      _parsedCacheKey=null;_parsedCacheResult=null;
      const p=parsePGN(_payload.pgn);
      const times=_rsTimeAlignTimes(p.moves,_getMoveTimes(_statsFirstGameText(_payload.pgn)));
      const agg=_rsTimeAggLoop(times,p.moves,p);
      const stdDev=_rsTimeStdDev(agg.allVals,agg.total);
      const pa=_rsTimeSummaryPartA(agg);
      const pb=_rsTimeSummaryPartB(agg,p,p.moves,stdDev);
      _payload=null;_parsedCacheKey=null;_parsedCacheResult=null;
      return {aN:aP.length,bN:bP.length,b1N:b1P.length,aFreeParsed:bodyOnly.indexOf('parsed')>=0,pa:pa,pb:pb};
    })()`));
    check(r.aN <= 8 && r.bN <= 8 && r.b1N <= 8 && !r.aFreeParsed &&
      r.pa === goldenA && r.pb === goldenB,
      'R197-05 _rsTimeSummaryPartA/B have <=8 params, no free parsed, and byte-identical PartA/PartB HTML', { aN: r.aN, bN: r.bN, b1N: r.b1N, eqA: r.pa === goldenA, eqB: r.pb === goldenB });
  }

  // R197-06: static export removes the fallback Import button and preserves view-color static label.
  {
    const r = plain(sr(`(function(){
      const fbHtml=_renderInvalidFenFallback(true);
      // Minimal DOM-like clone model for querySelectorAll([data-...]) + replaceChild + innerHTML
      const removed=[];
      const replaced=[];
      const mkList=(arr)=>({forEach:function(fn){arr.slice().forEach(fn);}});
      const importBtn={removed:false,remove:function(){this.removed=true;removed.push('import');}};
      const navEl={remove:function(){removed.push('nav');}};
      const toggle={textContent:'白方视角',parentNode:{replaceChild:function(node,old){replaced.push(node.className);}}};
      const clone={
        querySelectorAll:function(sel){
          if(sel==='[data-fallback-import]')return mkList([importBtn]);
          if(sel==='[data-stats-nav]')return mkList([navEl]);
          if(sel==='[data-view-color-toggle]')return mkList([toggle]);
          return mkList([]);
        },
        get innerHTML(){
          let h='';
          if(!importBtn.removed)h+='<button data-fallback-import="1">Import</button>';
          h+=(replaced.length?'<span class="'+replaced[0]+'">'+toggle.textContent+'</span>':'<button data-view-color-toggle="1">'+toggle.textContent+'</button>');
          h+='<div class="stat-item">ok</div>';
          return h;
        }
      };
      const oldQS=document.querySelector,oldGID=document.getElementById,oldExp=AndroidBridge.exportStatsHTML;
      globalThis.__expR197=null;
      document.querySelector=function(sel){ if(sel==='style')return {textContent:''}; return null; };
      document.getElementById=function(id){ return id==='content'?{cloneNode:function(){return clone;}}:null; };
      AndroidBridge.exportStatsHTML=function(h){globalThis.__expR197=h;};
      _exportStaticHTML();
      document.querySelector=oldQS;document.getElementById=oldGID;AndroidBridge.exportStatsHTML=oldExp;
      return {fbHasMarker:fbHtml.indexOf('data-fallback-import="1"')>=0, removed:removed, exported:globalThis.__expR197};
    })()`));
    check(r.fbHasMarker && r.removed.indexOf('import') >= 0 &&
      r.exported.indexOf('data-fallback-import') < 0 && r.exported.indexOf('pov-static-label') >= 0 &&
      r.exported.indexOf('白方视角') >= 0,
      'R197-06 static export removes fallback Import button while keeping perspective static label', { removed: r.removed });
  }
});

// =====================================================================
// R196 — review fixes: SAN suffix tokens, rejected-anchor ply, progress, headers
// =====================================================================
group('R196', () => {
  // R196-01: standalone suffix tokens (e.g. !+) must not consume a SAN ordinal.
  const r196_1 = plain(sr(`(function(){
    _payload={pgn:'1. e4 !+ e5 2. Nf3',moveRecords:null,evals:null,playerColor:'white'};
    _parsedCacheKey=null;_parsedCacheResult=null;_selectedMoveIdx=-1;_variationMoves=null;_variationMeta=null;_fenSelected=false;_variations=[];
    const p=parsePGN(_payload.pgn);
    const html=renderPGNText(p,null,null);
    const spans=[];
    const chunks=html.split('<span');
    for(let ci=1;ci<chunks.length;ci++){
      const openTag='<span'+chunks[ci].slice(0,chunks[ci].indexOf('>'));
      if(openTag.indexOf('class="move')<0)continue;
      if(openTag.indexOf('data-move-idx="main:')<0&&openTag.indexOf('aria-disabled="true"')<0)continue;
      const dm=/data-move-idx="main:([0-9]+)"/.exec(openTag);
      spans.push({openTag:openTag,disabled:openTag.indexOf('aria-disabled="true"')>=0,idx:dm?+dm[1]:null});
    }
    return {tokenIdxs:p.moves.map(m=>m.tokenIdx), rejected:p.rejectedSan.length, spans:spans};
  })()`));
  const r196_1_ok = r196_1.tokenIdxs.length===3 &&
    r196_1.tokenIdxs[0]===0 && r196_1.tokenIdxs[1]===1 && r196_1.tokenIdxs[2]===2 &&
    r196_1.rejected===0 &&
    r196_1.spans.length===3 &&
    r196_1.spans.every(s=>!s.disabled) &&
    r196_1.spans[0].idx===0 && r196_1.spans[1].idx===1 && r196_1.spans[2].idx===2 &&
    r196_1.spans[0].openTag.indexOf('data-move-idx="main:0"')>=0 && r196_1.spans[1].openTag.indexOf('data-move-idx="main:1"')>=0 && r196_1.spans[2].openTag.indexOf('data-move-idx="main:2"')>=0;
  check(r196_1_ok, 'R196-01 parser skips standalone !+ token without shifting SAN ordinals or disabling e5/Nf3 clicks', r196_1);

  // R196-02: rejected anchor token keeps its own ply for display without dropping leftMove from replay.
  const r196_2a = plain(sr(`(function(){
    _payload={pgn:'1. e4 zzz (1... c5)',moveRecords:null,evals:null,playerColor:'white'};
    _parsedCacheKey=null;_parsedCacheResult=null;_selectedMoveIdx=-1;_variationMoves=null;_variationMeta=null;_fenSelected=false;_variations=[];
    const p=parsePGN(_payload.pgn);renderPGNText(p,null,null);
    selectVariationMove(0,0);
    const m=_variationMoves[_variationMoves.length-1];
    return {synth:_variationMoves.map(x=>x.notation),displayPly:m&&m.displayPly,mainIdxReplaced:_variationMeta&&_variationMeta.mainIdxReplaced,startTurn:_variations[0].startTurn};
  })()`));
  const r196_2b = plain(sr(`(function(){
    _payload={pgn:'1. e4 zzz (c5)',moveRecords:null,evals:null,playerColor:'white'};
    _parsedCacheKey=null;_parsedCacheResult=null;_selectedMoveIdx=-1;_variationMoves=null;_variationMeta=null;_fenSelected=false;_variations=[];
    const p=parsePGN(_payload.pgn);renderPGNText(p,null,null);
    selectVariationMove(0,0);
    const m=_variationMoves[_variationMoves.length-1];
    return {synth:_variationMoves.map(x=>x.notation),displayPly:m&&m.displayPly,startTurn:_variations[0].startTurn};
  })()`));
  // Existing R195-01 / 01b / 01c contracts must remain untouched:
  const r196_2c = plain(sr(`(function(){
    _payload={pgn:'1. e4 e5 (2. Nf3 Nc6) *',moveRecords:null,evals:null,playerColor:'white'};
    _parsedCacheKey=null;_parsedCacheResult=null;_selectedMoveIdx=-1;_variationMoves=null;_variationMeta=null;_fenSelected=false;_variations=[];
    const p=parsePGN(_payload.pgn);renderPGNText(p,null,null);
    selectVariationMove(0,0);
    const m=_variationMoves[_variationMoves.length-1];
    return {displayPly:m&&m.displayPly};
  })()`));
  check(r196_2a.synth.join(',')==='e4,c5' && r196_2a.displayPly===1 && r196_2a.mainIdxReplaced===1 &&
    r196_2b.startTurn==='black' && r196_2b.displayPly===1 && r196_2b.synth.join(',')==='e4,c5' &&
    r196_2c.displayPly===2,
    'R196-02 rejected anchor ply decoupled from prefix cut: c5 shows 1..., replay keeps e4, unnumbered variation infers black', { a: r196_2a, b: r196_2b, c: r196_2c });

  // R196-03: progress / omitProgress follow liveStep only, preserving cached depth & WDL.
  const r196_3 = plain(run(`(function(){
    const _origCache=_reviewCachedEntry, _origLN=_lastProgressNodes, _origNps=_lastProgressNps;
    try{
      reviewMode=true;_lastProgressNodes=12345;_lastProgressNps=9876;
      const ce={kind:'cp',eval:20,depth:15,seldepth:20,wdlW:40,wdlD:30,wdlL:30};
      globalThis.__r196ce=ce;
      _reviewCachedEntry=function(){return globalThis.__r196ce;};
      // A: batch analyzing step 2 while viewing cached step 5
      _evalLoading=false;_reviewAnalyzeAllActive=true;_evalRequestBatchGen=10;_reviewAnalyzeStep=2;reviewStep=5;
      const oA=_reviewEvalBarExtraOpts(), bA=_evalBarExtrasHTML(oA);
      // B: manual loading on requested step 3 while viewing cached step 5
      _evalLoading=true;_reviewAnalyzeAllActive=false;_reviewEvalRequestedStep=3;reviewStep=5;
      const oB=_reviewEvalBarExtraOpts(), bB=_evalBarExtrasHTML(oB);
      // C: viewing the live step itself (no cache) during manual loading
      globalThis.__r196ce=null;
      _evalLoading=true;_reviewAnalyzeAllActive=false;_reviewEvalRequestedStep=5;reviewStep=5;
      const _genSaved=_evalLastDispatchedGen, _reqSaved=_evalRequestGen;
      _evalLastDispatchedGen=_evalRequestGen;
      _reviewLiveDepth={batch:false,gen:_evalRequestGen,step:5,depth:8,seldepth:12};
      const oC=_reviewEvalBarExtraOpts(), bC=_evalBarExtrasHTML(oC);
      _evalLastDispatchedGen=_genSaved;_evalRequestGen=_reqSaved;
      return {
        A:{progress:oA.progress,omitProgress:oA.omitProgress,depth:oA.depth,seldepth:oA.seldepth,wdl:oA.wdl,progStr:bA.progressStr,depthStr:bA.depthStr,wdlStr:bA.wdlStr},
        B:{progress:oB.progress,omitProgress:oB.omitProgress,progStr:bB.progressStr},
        C:{progress:oC.progress,omitProgress:oC.omitProgress,progStr:bC.progressStr}
      };
    }finally{
      _reviewCachedEntry=_origCache;_lastProgressNodes=_origLN;_lastProgressNps=_origNps;
      _reviewAnalyzeAllActive=false;_evalLoading=false;
    }
  })()`));
  check(r196_3.A.progress===false && r196_3.A.omitProgress===true && r196_3.A.progStr==='' &&
    r196_3.A.depth===15 && r196_3.A.seldepth===20 && r196_3.A.wdl && r196_3.A.wdl.w===40 && r196_3.A.wdlStr.indexOf('%')>=0 &&
    r196_3.B.progress===false && r196_3.B.omitProgress===true && r196_3.B.progStr==='' &&
    r196_3.C.progress===true && r196_3.C.omitProgress===false && r196_3.C.progStr.length>0,
    'R196-03 eval bar progress only follows liveStep; cached depth/WDL preserved without cross-step nodes/NPS', r196_3);

  // R196-04: header map accepts unquoted values and recovers past malformed tags.
  const r196_4 = plain(sr(`({
    unquoted:_statsPgnHeaderMap('[FEN invalid]\\n[Event "Club"]\\n\\n1. e4'),
    unclosed:_statsPgnHeaderMap('[FEN invalid without close\\n[Event "Club"]\\n\\n1. e4'),
    injected:_statsPgnHeaderMap('1. e4 {[White "Injected"]} e5')
  })`));
  check(r196_4.unquoted.Event==='Club' && r196_4.unquoted.FEN==='invalid' &&
    r196_4.unclosed.Event==='Club' &&
    r196_4.injected.White===undefined && r196_4.injected.Event===undefined,
    'R196-04 header map accepts unquoted values, recovers after unclosed tags, and never extracts tags from movetext comments', r196_4);
});

console.log('round193-eval-player-report: passed=' + passed + ' failed=' + failed);
if (failed) process.exitCode = 1;
