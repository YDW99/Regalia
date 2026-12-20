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

/* v1.2.4 round-113 — one evaluation contract across review and statistics.
 * Loads the real production bundle and the real stats.html inline script. */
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
const fs=require('fs'),path=require('path'),vm=require('vm');
const H=require('./bundle-harness.js');
const root=H.root;
let passed=0,total=0;
function check(ok,label){
  total++;
  if(ok){passed++;console.log('PASS '+label);}
  else{console.log('FAIL '+label);process.exitCode=1;}
}
function plain(value){return JSON.parse(JSON.stringify(value));}

const loaded=H.loadProductionBundle();
const chess=loaded.sandbox;
for(const note of loaded.notes)H.note(note);
const run=code=>H.run(chess,code);
run("gameOver=null;reviewMode=true;setupMode=false;_evalLoading=false;_sfEvalReady=true;playerColor='white';_reviewEvalCache.clear();");

check(run("typeof _buildReviewEvalViewModel")==='function','shared review evaluation view-model exists');

// Keep fixture construction inside the VM so no cross-context prototypes leak.
run("globalThis.entryForR113=function(e,m){return {eval:e,mate:m||0,depth:20};};");
function model(after,before,moverWhite,player='white'){
  run('playerColor='+JSON.stringify(player));
  return plain(run(`_buildReviewEvalViewModel(entryForR113(${after[0]},${after[1]||0}),entryForR113(${before[0]},${before[1]||0}),${moverWhite})`));
}
if(run("typeof _buildReviewEvalViewModel")==='function'){
  let m=model([20,0],[-50,0],true);
  check(m.deltaCp===70&&m.deltaText==='(+0.70)'&&m.moverImprovement===70,'White gain: White-POV +0.70 and mover improvement +70cp');
  m=model([-80,0],[20,0],true);
  check(m.deltaCp===-100&&m.deltaText==='(−1.00)'&&m.moverImprovement===-100,'White loss: White-POV −1.00 and mover improvement −100cp');
  m=model([-80,0],[20,0],false,'black');
  check(m.deltaCp===-100&&m.deltaText==='(−1.00)'&&m.moverImprovement===100,'Black gain stays negative in White-POV regardless of player colour');
  m=model([80,0],[-20,0],false,'white');
  check(m.deltaCp===100&&m.deltaText==='(+1.00)'&&m.moverImprovement===-100,'Black loss stays positive in White-POV');
  m=model([-4,0],[-4,0],false,'black');
  check(m.deltaCp===0&&m.deltaText==='(0.00)'&&!/−0\.00|-0\.00/.test(m.deltaText),'zero delta is visible and never negative zero');
  m=model([-99999,-1],[20,0],false,'black');
  check(m.score==='#-1'&&m.playerEvalCp===90000&&m.deltaCp===null,'#-1 means Black mates in one and favours a Black player');
  check(!/NaN|Infinity|999\.99|900\.00/.test(m.deltaText),'ordinary-to-mate never becomes a sentinel cp delta');
  m=model([99999,1],[20,0],true,'black');
  check(m.score==='#+1'&&m.playerEvalCp===-90000,'#+1 means White mates in one and is losing for a Black player');
  m=model([20,0],[99999,2],false,'white');
  check(m.deltaCp===null&&!/NaN|Infinity|899|900/.test(m.deltaText),'mate-to-ordinary never becomes a sentinel cp delta');
  m=model([0,0],[0,0],true);
  check(m.score==='0.0'&&m.deltaText==='(0.00)','mate:0 retains its no-active-mate meaning');
  m=model([99999,1],[99999,3],true);
  check(m.deltaCp===null&&m.classificationDeltaCp===null&&m.mateStepDelta===2&&m.moverImprovement===2&&m.mateGood===true,'#+3 to #+1 is a real two-move White improvement, never a sentinel cp delta');
  m=model([-99999,-1],[-99999,-3],false,'black');
  check(m.deltaCp===null&&m.mateStepDelta===-2&&m.moverImprovement===2&&m.mateGood===true,'#-3 to #-1 is -2 in White-POV and +2 for the Black mover');
  m=model([-99999,-3],[-99999,-1],false,'black');
  check(m.mateStepDelta===2&&m.moverImprovement===-2&&m.mateGood===false,'#-1 to #-3 correctly reports a Black mover regression');
  m=model([99999,2],[99999,2],true);
  check(m.mateStepDelta===0&&m.moverImprovement===0&&m.mateGood===null,'unchanged mate distance stays neutral rather than inventing a quality gain');
}

// Schema-2 cache entries retain the evaluation domain. Legacy entries migrate;
// malformed and future-version entries fail closed without polluting the cache.
const legacyCp=plain(run("_normaliseReviewEvalEntry({eval:12.9,mate:0,depth:7})"));
check(legacyCp.schema===2&&legacyCp.kind==='cp'&&legacyCp.eval===12&&legacyCp.mate===0,'legacy cp entry migrates to schema 2 with integer cp');
const legacyMate=plain(run("_normaliseReviewEvalEntry({eval:-99999,mate:-3,depth:7})"));
check(legacyMate.schema===2&&legacyMate.kind==='mate'&&legacyMate.mate===-3,'legacy mate entry migrates without becoming ordinary cp');
const terminal=plain(run("_terminalReviewEvalEntry('1/2-1/2',0,0,333,334,333)"));
check(terminal.schema===2&&terminal.kind==='terminal'&&terminal.result==='1/2-1/2'&&terminal.eval===0&&terminal.mate===0,'draw terminal entry has an explicit result and zero display projection');
check(run("[null,{}, {eval:NaN,mate:0}, {kind:'mate',eval:99999,mate:0}, {kind:'terminal',result:'illegal'}, {schema:3,eval:1,mate:0}].every(v=>_normaliseReviewEvalEntry(v)===null)"),'malformed, zero-mate, illegal-terminal and future-schema entries are rejected');
run("_reviewEvalCache.clear();globalThis.cacheRejectResult=_reviewEvalCache.set(0,{kind:'mate',eval:99999,mate:0});");
check(run('cacheRejectResult')===false&&run('_reviewEvalCache.size')===0,'cache.set rejects an invalid entry without inserting it');
run("_reviewEvalCache.set(0,_terminalReviewEvalEntry('1-0',0,0,1000,0,0));_reviewEvalCache.set(1,_terminalReviewEvalEntry('0-1',0,0,0,0,1000));");
check(run("_buildReviewEvalViewModel(_reviewEvalCache.peek(0),_reviewEvalCache.peek(1),true).classificationDeltaCp")===null,'terminal-to-terminal transition never fabricates a cp classification delta');

// Exercise the real constructor-time persisted-array migration, not only the
// normaliser in isolation. The future entry must be absent after rehydration.
const persisted=H.makeSandbox();
persisted.localStorage.setItem('Regalia_reviewEvalCache',JSON.stringify([
  [0,{eval:25,mate:0,depth:9}],
  [1,{eval:99999,mate:2,depth:9}],
  [2,{kind:'terminal',result:'0-1',depth:0}],
  [3,{schema:99,eval:50,mate:0}],
  [4,{kind:'terminal',result:'not-a-result'}]
]));
vm.runInContext(loaded.source,persisted,{filename:'chess.bundle.persisted.js'});
check(H.run(persisted,"_reviewEvalCache.peek(0).kind==='cp'&&_reviewEvalCache.peek(1).kind==='mate'&&_reviewEvalCache.peek(2).kind==='terminal'"),'persisted legacy cp/mate and terminal entries rehydrate into their proper domains');
check(H.run(persisted,"!_reviewEvalCache.has(3)&&!_reviewEvalCache.has(4)&&_reviewEvalCache.size===3"),'persisted future and malformed entries are dropped during cache construction');

function setReview(after,before,step=2,player='black'){
  run(`_reviewEvalCache.clear();reviewStep=${step};playerColor='${player}';_sfEval=7777;_sfMateDistance=0;_sfEvalReady=true;_evalLoading=false;gameOver=null;`);
  run(`_reviewEvalCache.set(${step-1},entryForR113(${before[0]},${before[1]||0}));_reviewEvalCache.set(${step},entryForR113(${after[0]},${after[1]||0}));`);
}
setReview([150,0],[100,0],2,'black');
const formatted=plain(run('formatEval()'));
check(formatted.score==='+1.5'&&formatted.deltaText==='(+0.50)','formatEval score and delta come from the same cached review step');
check(!JSON.stringify(formatted).includes('77.77'),'batch global _sfEval cannot leak into the current review delta');
check(formatted.playerEvalCp===-150&&/ disadvantage|劣势/i.test(formatted.desc),'Black player receives a player-POV disadvantage report beside White-POV score');
const light=documentLight(chess);
run('_updateReviewEvalUI()');
check(light.innerHTML.includes('(+0.50)')&&!light.innerHTML.includes('77.27')&&!light.innerHTML.includes('76.27'),'lightweight review refresh uses the same step and delta');

// Full review rendering must consume the view-model delta, not global _sfEval.
const fullSource=run('_renderReviewMode.toString()');
check(!fullSource.includes('_formatEvalDelta(_sfEval')&&fullSource.includes('_re.delta'),'full review renderer consumes formatEval view-model delta');

run("playerColor='black';moveRecords=[{notation:'e4'},{notation:'e5'}];_rvMvStartOffset=1;_reviewEvalCache.clear();_reviewEvalCache.set(1,entryForR113(100,0));_reviewEvalCache.set(2,entryForR113(40,0));");
const rows=run("_buildReviewMovesInnerHTML(0,2)");
check(rows.includes('(−0.60)'),'review move list shows Black improvement as a negative White-POV delta');
check(!rows.includes('(+0.60)'),'review move list does not flip delta by player or mover colour');

// The main review trend chart must use the same White-POV/mate contract and
// skip malformed samples instead of rendering NaN/Infinity or coercing to zero.
run("reviewStates=[{},{},{}];reviewStep=2;_reviewEvalGlobal=false;_reviewEvalCache.clear();_reviewEvalCache.set(0,entryForR113(100,0));_reviewEvalCache.set(1,{eval:NaN,mate:0});_reviewEvalCache.set(2,entryForR113(-100,0));");
const mainChart=run('_buildEvalTrendSVG(300,120)');
check(mainChart&&!/NaN|Infinity/.test(mainChart),'main eval trend skips non-finite samples without invalid SVG');
check(mainChart.includes('<circle cx="0.0" cy="58.8"')&&mainChart.includes('<circle cx="300.0" cy="69.2"'),'main eval trend keeps White-positive above zero and Black-positive below zero');
run("_reviewEvalCache.clear();_reviewEvalCache.set(0,entryForR113(99999,1));_reviewEvalCache.set(1,entryForR113(0,0));_reviewEvalCache.set(2,entryForR113(-99999,-1));");
const mainMateChart=run('_buildEvalTrendSVG(300,120)');
check(mainMateChart.includes('>#+1</text>')&&mainMateChart.includes('>#-1</text>'),'main eval trend labels White and Black mate-in-one with the shared contract');

// Load stats.html without running its Android init callback.
const statsHtml=fs.readFileSync(path.join(root,'src/main/assets/stats.html'),'utf8');
// Extract the project's own inline stats script for the Node vm context.
const scriptMatch=_extractFirstInlineScript(statsHtml);
if(!scriptMatch)throw new Error('stats inline script not found');
const stats=H.makeSandbox();
stats.addEventListener=()=>{};stats.window.addEventListener=()=>{};
const contentEl=H.makeSandbox().document.createElement();
stats.document.getElementById=id=>id==='content'?contentEl:null;
vm.runInContext(scriptMatch,stats,{filename:'stats.html'});
const sr=code=>vm.runInContext(code,stats,{filename:'stats.html'});
sr("_lang='en';");
const blackStartFEN='rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq - 0 1';
const records=[
  null,
  {from:'e7',to:'e5',piece:{type:'pawn',color:'black'},notation:'e5'},
  {from:'e2',to:'e4',piece:{type:'pawn',color:'white'},notation:'e4'},
  {from:'g8',to:'f6',piece:{type:'knight',color:'black'},notation:'Nf6'}
];
stats._fixtureRecords=records;
sr(`_payload={pgn:'[FEN "${blackStartFEN}"]\\n\\n1... e5 2. e4 Nf6',moveRecords:_fixtureRecords,evals:[null,{eval:50,mate:0},{eval:-40,mate:0},{eval:90,mate:0}],playerColor:'black',lang:'en'};`);
const parsed=plain(sr('parsePGN(_payload.pgn)'));
check(parsed.moves.length===3&&parsed.moves.map(m=>m.tokenIdx).join(',')==='1,2,3','Black-to-move fixture drops only the null placeholder and preserves tokenIdx');
check(sr("typeof _statsMoveEvalPair")==='function'&&sr("typeof _statsEvalDataForMoves")==='function','stats exposes explicit tokenIdx evaluation alignment');
if(sr("typeof _statsMoveEvalPair")==='function'){
  const oneParsed=plain(sr(`parseFromMoveRecords(_fixtureRecords.slice(0,2),${JSON.stringify(blackStartFEN)},{},null)`));
  const one=plain(sr(`_statsMoveEvalPair(parseFromMoveRecords(_fixtureRecords.slice(0,2),${JSON.stringify(blackStartFEN)},{},null),_payload.evals,0)`));
  check(oneParsed.moves.length===1&&oneParsed.moves[0].tokenIdx===1&&one&&one.tokenIdx===1&&one.after&&one.after.eval===50&&one.before===null,'minimal one-real-Black-move mapping uses original tokenIdx');
  const white=plain(sr('_statsMoveEvalPair(parsePGN(_payload.pgn),_payload.evals,1)'));
  const black=plain(sr('_statsMoveEvalPair(parsePGN(_payload.pgn),_payload.evals,2)'));
  check(white.before.eval===50&&white.after.eval===-40,'White move maps to eval steps 1→2, not compressed moves[0]→moves[1]');
  check(black.before.eval===-40&&black.after.eval===90,'Black move maps to eval steps 2→3 after placeholder removal');
  const aligned=plain(sr('_statsEvalDataForMoves(parsePGN(_payload.pgn),_payload.evals)'));
  check(aligned.length===3&&aligned.map(e=>e.eval).join(',')==='50,-40,90','aligned chart series contains real moves only, with no phantom placeholder point');
  const selected=plain(sr('_statsEvalPrefixForMoves(parsePGN(_payload.pgn).moves.slice(0,2),_payload.evals)'));
  check(selected.length===3&&selected[2].eval===-40,'selection prefix retains the original cache through the selected tokenIdx');
  const statsOut=sr('renderStats(parsePGN(_payload.pgn),_payload.evals)');
  check(statsOut.includes('>90</div>')&&statsOut.includes('>130</div>'),'CPL uses correctly attributed White loss 90 and Black loss 130');
  check(statsOut.includes('+1.30')&&!statsOut.includes('900.0 cp'),'key moments use White-POV values without mate sentinel cp output');
}

const chart=sr("renderEvalChart([{eval:100,mate:0},null,{eval:-100,mate:0}])");
check((chart.match(/<polyline/g)||[]).length===2,'eval chart preserves holes as separate segments instead of compressing move positions');
check(chart.includes('20,52')&&chart.includes('580,68'),'eval chart keeps first/last original x positions and White-positive above zero');
// v1.2.4 round-136: a terminal draw carries no cp score — it must stay a hole, not a 0 cp point.
const drawChart=sr("renderEvalChart([{eval:500,mate:0},{eval:0,kind:'terminal',result:'1/2-1/2'}])");
check((drawChart.match(/<polyline/g)||[]).length===1&&!drawChart.includes('580,'),'R136 a terminal draw is a hole in the eval chart, not a 0 cp point');
// v1.2.4 round-139j: the case above catches a draw drawn as 0 cp, but not an implementation that
//   simply DROPS the trailing draw sample — put a real eval after it.
const drawMidChart=sr("renderEvalChart([{eval:100,mate:0},{eval:0,kind:'terminal',result:'1/2-1/2'},{eval:-100,mate:0}])");
check((drawMidChart.match(/<polyline/g)||[]).length===2,'R139j a terminal draw between two evals keeps two segments');
check(drawMidChart.includes('20,')&&drawMidChart.includes('580,'),'R139j the two segments still end at the first and third move positions');
check((drawMidChart.match(/<circle /g)||[]).length===2&&drawMidChart.includes('<circle cx="20" ')&&drawMidChart.includes('<circle cx="580" '),'R139j both sides of the draw breakpoint render a visible dot at their own x');

// Exercise actual selection rendering: the second real move is White and must
// retain evalData[tokenIdx] even though it is moves[1] after placeholder removal.
sr("_selectedMoveIdx=1;_variationMoves=null;_variationMeta=null;_fenSelected=false;_parsedCacheKey=null;_parsedCacheResult=null;render();");
check(contentEl.innerHTML.includes('Move Quality')&&contentEl.innerHTML.includes('>90</div>')&&!contentEl.innerHTML.includes('>130</div>'),'stats selection render retains only the selected White move and its correctly mapped 90cp loss');

// v1.2.4 round-168 (C07): behaviour assertions replace the former source-string regex
//   assertions for the ELO domain (round-165 B03). JS clamp first; the Java side runs in
//   round115-engine-teardown-test.py's host-Java EloClampHarness.
run("engineSettingsData={elo:2800,limitStrength:true};window.__eloSent=[];_bridgeCall=function(f){f({setEngineLimitElo:function(en,elo){window.__eloSent.push(elo);}});};renderEngineConfigAndUpdate=function(){};");
for(const [input,want] of [[0,1320],[500,1320],[1320,1320],[3190,3190],[3500,3190],[2800.7,2800],[NaN,2800],[Infinity,2800]]){
  const lit=Number.isNaN(input)?'NaN':(input===Infinity?'Infinity':String(input));
  // round-169 (#91): reset the bridge log per call and require exactly one new call
  //   with the expected value, so an early return cannot reuse the previous result.
  // v1.2.4 round-171 (#26): start from a non-default value (3190) so the non-finite
  //   fallback cannot pass by accidentally being the initial 2800.
  run('window.__eloSent=[];engineSettingsData.elo=3190;_applyConfigElo('+lit+');window.__r165Calls=__eloSent.slice();');
  check(run('__r165Calls.length===1&&__r165Calls[0]==='+want+'&&engineSettingsData.elo==='+want),
    'B03 JS _applyConfigElo('+lit+') clamps to '+want,run('__r165Calls'));
}
// round-167 (K84): the field goes through _commitEloInput(); emptying it must keep the
//   committed 3190, not fall back to the helper's 2800 default.
// round-169 (#92): a real <input> stores value as a string; model that setter.
run("engineSettingsData={elo:3190,limitStrength:true};window.__eloSent=[];window.__eloInput={_v:'',valueAsNumber:NaN,get value(){return this._v;},set value(v){this._v=String(v);}};");
run("_commitEloInput(window.__eloInput);window.__r167Calls=__eloSent.slice();");
check(run('__eloInput.value')==='3190'&&run('engineSettingsData.elo')===3190&&run('__r167Calls.length===1&&__r167Calls[0]===3190'),
  'K84 _commitEloInput() on an emptied field keeps the committed 3190 in the field, the config and the bridge',run('__r167Calls'));

console.log(`round113-eval-contract: passed=${passed} total=${total}`);
if(passed!==total)process.exitCode=1;

function documentLight(sandbox){
  const el={innerHTML:'',style:{},title:'',onclick:null};
  const old=sandbox.document.getElementById;
  sandbox.document.getElementById=id=>id==='review-eval-bar'?el:old(id);
  return el;
}
