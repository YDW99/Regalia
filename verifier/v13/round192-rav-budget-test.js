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

/* Round 192 V-01: bounded main-page PGN RAV expansion.
 * Loads the shipped bundle, checks the three deterministic budgets, legal-input
 * parity, worker source parity, import notices and result-shape invariants.
 */
'use strict';
const vm=require('vm');
const crypto=require('crypto');
const H=require('./bundle-harness.js');

let passed=0,failed=0;
function check(ok,label,detail){
  if(ok){passed++;console.log('PASS '+label);}
  else{failed++;console.log('FAIL '+label+(detail===undefined?'':' :: '+JSON.stringify(detail)));}
}

function nestedChain(depth,k,tokLen){
  const mk=i=>Array.from({length:k},(_,j)=>String.fromCharCode(97+(i+j)%26)+String(j).padEnd(Math.max(1,tokLen-1),'x'));
  let text='('+mk(depth-1).join(' ')+')';
  for(let i=depth-2;i>=0;i--)text='('+mk(i).join(' ')+' '+text+')';
  return '1. e4 '+text;
}
function depthPayload(n,closed){
  return '1. e4 '+'('.repeat(n)+(closed?')'.repeat(n):'');
}
function variationFacts(t){
  const entries=t&&t.variations?Array.from(t.variations.entries()):[];
  let tokens=0;
  for(const pair of entries)for(const e of pair[1])tokens+=e.sanTokens.length;
  return {size:entries.length,tokens};
}
function parseText(s,pgn){
  return H.run(s,'_parsePGNText('+JSON.stringify(pgn)+')');
}
function snapshot(t){
  return {
    startFEN:t.startFEN,variant:t.variant,mainTokens:t.mainTokens,
    variations:Array.from(t.variations.entries()).map(pair=>[pair[0],pair[1].map(e=>e.sanTokens)]),
    extractedEvals:t.extractedEvals,extractedAnnotations:t.extractedAnnotations,
    extractedComments:t.extractedComments,multiGame:t.multiGame,
    warnings:t.warnings,headerTags:t.headerTags,gameResult:t.gameResult
  };
}

const sandbox=H.makeSandbox();
const loaded=H.loadProductionBundle(sandbox);
if(!loaded.sandbox)throw new Error('bundle-harness did not expose a sandbox');
const s=sandbox||loaded.sandbox;

// A — malicious payloads: deterministic fail-safe, no throw, main line kept.
for(const [label,depth,k] of [['R01 d=1000,k=20',1000,20],['R02a d=2000,k=20',2000,20],
  ['R02b d=3000,k=20',3000,20],['R02c d=6000,k=2',6000,2]]){
  let t=null,err=null;
  try{t=parseText(s,nestedChain(depth,k,2));}catch(e){err=e;}
  const facts=variationFacts(t);
  check(!err&&t!==null,label+': returns non-null without throwing',err?String(err):null);
  check(!!t&&t.overBudget===true,label+': overBudget is true',t&&t.overBudget);
  check(facts.size===0&&facts.tokens===0,label+': variations are discarded all-or-nothing',facts);
  check(!!t&&JSON.stringify(t.mainTokens)===JSON.stringify(['e4']),label+': main line tokens survive',t&&t.mainTokens);
  if(label.startsWith('R01')){
    check(!!t&&Array.isArray(t.warnings)&&t.warnings.length===1&&/RAV/.test(t.warnings[0]),
      'R01: exactly one RAV diagnostic warning is recorded',t&&t.warnings);
  }
}

// B — exact depth, copy-token, copy-char and constant boundaries.
{
  const t1000=parseText(s,depthPayload(1000,true));
  check(t1000&&t1000.overBudget===false,'R03a: 1000 nested empty frames stay within the depth budget',t1000&&t1000.overBudget);
  check(t1000&&Array.isArray(t1000.warnings)&&!t1000.warnings.some(w=>/RAV/.test(w)),'R03a: depth 1000 produces no RAV warning',t1000&&t1000.warnings);
  const t1001=parseText(s,depthPayload(1001,true));
  check(t1001&&t1001.overBudget===true,'R03b: 1001 nested frames exceed the depth budget',t1001&&t1001.overBudget);
  check(variationFacts(t1001).size===0,'R03b: depth overflow leaves variations empty',variationFacts(t1001));
  const unclosed=parseText(s,depthPayload(1500,false));
  check(unclosed&&unclosed.overBudget===true,'R03c: 1500 unclosed opens trigger the depth guard',unclosed&&unclosed.overBudget);
  check(unclosed&&JSON.stringify(unclosed.mainTokens)===JSON.stringify(['e4']),'R03c: unclosed deep input keeps the main line',unclosed&&unclosed.mainTokens);
  check(unclosed&&Array.isArray(unclosed.warnings)&&unclosed.warnings.filter(w=>/RAV/.test(w)).length===1,
    'R03c: unclosed deep input emits one RAV warning',unclosed&&unclosed.warnings);
}
{
  const textFn=H.run(s,'_parsePGNText.toString()');
  const workerSrc=H.run(s,'_pgnWorkerSource()');
  check(/_RAV_DEPTH_BUDGET\s*=\s*1000/.test(textFn),'R04: depth budget constant is 1000 inside _parsePGNText');
  check(/_RAV_COPY_BUDGET\s*=\s*20000/.test(textFn),'R04: copy budget constant is 20000 inside _parsePGNText');
  check(/_RAV_CHAR_BUDGET\s*=\s*200000/.test(textFn),'R04: char budget constant is 200000 inside _parsePGNText');
  check(workerSrc.includes('_RAV_DEPTH_BUDGET=1000')&&workerSrc.includes('_RAV_COPY_BUDGET=20000')&&workerSrc.includes('_RAV_CHAR_BUDGET=200000'),
    'R04: worker source carries the same three budget constants');

  const t140=parseText(s,nestedChain(140,2,3));
  const f140=variationFacts(t140);
  check(t140&&t140.overBudget===false&&f140.size===1&&f140.tokens===10010,
    'R04: d=140,k=2 fits the copy budget with 10010 tokens',{over:t140&&t140.overBudget,facts:f140});
  check(t140&&f140.size===1&&t140.variations.get(0).length===140,
    'R04: d=140,k=2 emits 140 ordered variation entries',t140&&f140);
  const t141=parseText(s,nestedChain(141,2,3));
  const f141=variationFacts(t141);
  check(t141&&t141.overBudget===true&&f141.size===0&&f141.tokens===0,
    'R04: d=141,k=2 crosses the copy budget and discards all variations',{over:t141&&t141.overBudget,facts:f141});
  check(t141&&JSON.stringify(t141.mainTokens)===JSON.stringify(['e4']),'R04: d=141 keeps the main line',t141&&t141.mainTokens);

  const huge='1. e4 ('+'a'.repeat(250000)+')';
  const t250=parseText(s,huge);
  check(t250&&t250.overBudget===true&&variationFacts(t250).size===0,'R05: a 250000-char variation token exceeds the char budget',t250&&t250.overBudget);
  const medium='1. e4 ('+'a'.repeat(150000)+')';
  const t150=parseText(s,medium);
  const f150=variationFacts(t150);
  check(t150&&t150.overBudget===false&&f150.size===1&&f150.tokens===1,
    'R05: a 150000-char single variation token stays within the char budget',{over:t150&&t150.overBudget,facts:f150});
}

// C — legal inputs retain their frozen 0482ea3 text-stage output and order.
const GOLDEN=[
  ['nest3','1. e4 e5 (1... c5 2. Nf3 (2. d4 cxd4 (2... e6 3. Nf3)) 2... Nc6) 2. Nf3 Nc6',
    '{"startFEN":null,"variant":null,"mainTokens":["e4","e5","Nf3","Nc6"],"variations":[[1,[["c5","Nf3","Nc6"],["c5","d4","cxd4"],["c5","d4","e6","Nf3"]]]],"extractedEvals":[],"extractedAnnotations":[],"extractedComments":[],"multiGame":false,"warnings":[],"headerTags":{},"gameResult":null}'],
  ['fen','[SetUp "1"]\n[FEN "r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3"]\n3. Bb5 a6 (3... Nf6 4. O-O) 4. Ba4',
    '{"startFEN":"r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3","variant":null,"mainTokens":["Bb5","a6","Ba4"],"variations":[[1,[["Nf6","O-O"]]]],"extractedEvals":[],"extractedAnnotations":[],"extractedComments":[],"multiGame":false,"warnings":[],"headerTags":{"setup":"1","fen":"r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3"},"gameResult":null}'],
  ['c960','[Variant "Chess960"]\n[FEN "bqnb1rkr/pp3ppp/3ppn2/2p5/5P2/P2P4/NPP1P1PP/BQ1BNKR1 w HFhf - 2 9"]\n9. g3 g6 (9... d5 10. cxd5) 10. Bg2',
    '{"startFEN":"bqnb1rkr/pp3ppp/3ppn2/2p5/5P2/P2P4/NPP1P1PP/BQ1BNKR1 w HFhf - 2 9","variant":"chess960","mainTokens":["g3","g6","Bg2"],"variations":[[1,[["d5","cxd5"]]]],"extractedEvals":[],"extractedAnnotations":[],"extractedComments":[],"multiGame":false,"warnings":[],"headerTags":{"variant":"Chess960","fen":"bqnb1rkr/pp3ppp/3ppn2/2p5/5P2/P2P4/NPP1P1PP/BQ1BNKR1 w HFhf - 2 9"},"gameResult":null}'],
  ['comments','1. e4 {best} e5?! (1... c5! 2. Nf3 {develop} Nc6? (2... e6!? 3. d4)) 2. Nf3',
    '{"startFEN":null,"variant":null,"mainTokens":["e4","e5","Nf3"],"variations":[[1,[["c5","Nf3","Nc6"],["c5","Nf3","e6","d4"]]]],"extractedEvals":[],"extractedAnnotations":[],"extractedComments":[{"moveIdx":0,"comment":"best"},{"moveIdx":1,"comment":"[var] develop"}],"multiGame":false,"warnings":[],"headerTags":{},"gameResult":null}'],
  ['branches','1. e4 c5 2. Nf3 (2. Nc3 Nc6 (2... d6 3. f4) 3. g3) (2. c3 d5 3. exd5 Qxd5) 2... d6 3. d4',
    '{"startFEN":null,"variant":null,"mainTokens":["e4","c5","Nf3","d6","d4"],"variations":[[2,[["Nc3","Nc6","g3"],["Nc3","d6","f4"],["c3","d5","exd5","Qxd5"]]]],"extractedEvals":[],"extractedAnnotations":[],"extractedComments":[],"multiGame":false,"warnings":[],"headerTags":{},"gameResult":null}']
];
for(const [name,pgn,expected] of GOLDEN){
  const t=parseText(s,pgn);
  const got=JSON.stringify(snapshot(t));
  check(got===expected&&t.overBudget===false,'R06 '+name+': legal text-stage output is byte-identical to the frozen expectation',got===expected?null:got);
}
{
  const pgn='1. e4 '+Array.from({length:3000},(_,i)=>i%2?'(1... e5)':'(1... c5)').join(' ');
  const t=parseText(s,pgn);
  const vars=Array.from(t.variations.entries()).map(pair=>[pair[0],pair[1].map(e=>e.sanTokens)]);
  const sha=crypto.createHash('sha256').update(JSON.stringify(vars)).digest('hex');
  check(t.overBudget===false&&t.variations.size===1&&vars[0][1].length===3000&&sha==='7809b00ac6a1ee24501f873a9c590b4a8d453fd19039e69c72790296546d9180',
    'R06 flat3000: 3000 shallow sibling variations preserve order and frozen hash',sha);
}

// D — worker source parity and isolated execution.
{
  const workerSrc=H.run(s,'_pgnWorkerSource()');
  check(workerSrc.includes('function _parsePGNText'),'R07: worker source embeds _parsePGNText');
  check(workerSrc.includes('_RAV_DEPTH_BUDGET')&&workerSrc.includes('_RAV_COPY_BUDGET')&&workerSrc.includes('_RAV_CHAR_BUDGET'),
    'R07: worker source embeds all three RAV budget names');
  check(!workerSrc.includes('showToast('),'R07: worker source does not call showToast');
  check(!workerSrc.includes('document.'),'R07: worker source does not touch document');
  const ctx={self:{},console:{log(){},warn(){}}};
  vm.createContext(ctx);
  vm.runInContext(workerSrc,ctx,{filename:'round192-pgn-worker.js'});
  const t=ctx._parsePGNText(nestedChain(1000,20,2));
  const f=variationFacts(t);
  check(t&&t.overBudget===true,'R07: isolated worker parser marks d=1000,k=20 over budget',t&&t.overBudget);
  check(f.size===0&&f.tokens===0,'R07: isolated worker parser emits no variation tokens on overflow',f);
  check(t&&JSON.stringify(t.mainTokens)===JSON.stringify(['e4']),'R07: isolated worker parser keeps the main line',t&&t.mainTokens);
}

// E — import success notices, i18n, priority and failure isolation.
{
  const i18n=H.run(s,'_i18n');
  const key=i18n&&i18n.pgn_imported_variations_omitted;
  check(!!key&&typeof key.zh==='string'&&key.zh.length>0,'R08: Chinese omitted-variations notice is defined',key);
  check(!!key&&typeof key.en==='string'&&key.en.length>0,'R08: English omitted-variations notice is defined',key);
  const fresh=()=>{
    const sb=H.makeSandbox();
    H.loadProductionBundle(sb);
    const toasts=[];
    sb.showToast=function(msg,duration){toasts.push({msg,duration});};
    H.run(sb,'render=function(){};requestEngineEval=function(){};doAIMove=function(){};openStatsPage=function(){};');
    return {sb,toasts};
  };
  const zh=fresh();
  const zhRes=H.run(zh.sb,'(function(){_lang="zh";const ok=importPGN('+JSON.stringify(nestedChain(141,2,3))+');return {ok:ok,moves:moveRecords.length,expected:T("pgn_imported_variations_omitted")};})()');
  const zhLast=zh.toasts[zh.toasts.length-1]||{};
  check(zhRes.ok===true&&zhRes.moves===1,'R08 zh: over-budget PGN imports the main line',zhRes);
  check(zhLast.msg===zhRes.expected&&/主线/.test(zhLast.msg),'R08 zh: success toast explains that only the main line was kept',zhLast);
  check(zhLast.duration===5000,'R08 zh: omitted-variations toast lasts five seconds',zhLast.duration);

  const en=fresh();
  const enRes=H.run(en.sb,'(function(){_lang="en";const ok=importPGN('+JSON.stringify(nestedChain(141,2,3))+');return {ok:ok,moves:moveRecords.length,expected:T("pgn_imported_variations_omitted")};})()');
  const enLast=en.toasts[en.toasts.length-1]||{};
  check(enRes.ok===true&&enRes.moves===1,'R08 en: over-budget PGN imports the main line',enRes);
  check(enLast.msg===enRes.expected&&/main line kept/i.test(enLast.msg),'R08 en: success toast explains that the main line was kept',enLast);
  check(enLast.duration===5000,'R08 en: omitted-variations toast lasts five seconds',enLast.duration);

  const legal=fresh();
  const legalPgn='1. e4 e5 (1... c5 2. Nf3) (1... c5 2. c3 d5) 2. Nf3 Nc6 *';
  const legalRes=H.run(legal.sb,'(function(){_lang="en";const ok=importPGN('+JSON.stringify(legalPgn)+');return {ok:ok,moves:moveRecords.length,sans:(moveRecords[1]&&moveRecords[1].variations||[]).map(v=>v.san),toast:T("pgn_imported")};})()');
  const legalLast=legal.toasts[legal.toasts.length-1]||{};
  check(legalRes.ok===true&&legalRes.moves===4,'R08 legal: ordinary variation PGN still imports',legalRes);
  check(legalRes.sans.includes('c5 Nf3')&&legalRes.sans.includes('c5 c3 d5'),'R08 legal: legal variations are preserved in order',legalRes.sans);
  check(legalLast.msg===legalRes.toast&&legalLast.msg!==enRes.expected,'R08 legal: ordinary success toast is unchanged',legalLast);

  const f1=fresh();
  const badPgn='1. zzz9 '+nestedChain(141,2,3).replace(/^1\. e4 /,'');
  const failFirst=H.run(f1.sb,'(function(){_lang="zh";return {a:importPGN('+JSON.stringify(badPgn)+'),toast:T("pgn_invalid")};})()');
  const afterFail=f1.toasts[f1.toasts.length-1]||{};
  const failThen=H.run(f1.sb,'(function(){_lang="zh";return {b:importPGN("1. d4 d5 *"),toast:T("pgn_imported"),omitted:T("pgn_imported_variations_omitted")};})()');
  const afterNormal=f1.toasts[f1.toasts.length-1]||{};
  check(!failFirst.a&&afterFail.msg===failFirst.toast,'R08 failure: invalid over-budget PGN is rejected with pgn_invalid',{res:failFirst,after:afterFail});
  check(failThen.b===true&&afterNormal.msg===failThen.toast&&afterNormal.msg!==failThen.omitted,
    'R08 failure: next successful import does not inherit the omitted-variations notice',afterNormal);

  const multi=fresh();
  const multiPgn=nestedChain(141,2,3)+'\n\n[Event "Second"]\n\n1. d4 d5 *';
  const multiRes=H.run(multi.sb,'(function(){_lang="en";const ok=importPGN('+JSON.stringify(multiPgn)+');return {ok:ok,moves:moveRecords.length,multi:T("pgn_imported_multi_game"),omitted:T("pgn_imported_variations_omitted")};})()');
  const multiLast=multi.toasts[multi.toasts.length-1]||{};
  const multiNext=H.run(multi.sb,'(function(){const ok=importPGN("1. c4 e5 *");return {ok:ok,okToast:T("pgn_imported"),omitted:T("pgn_imported_variations_omitted")};})()');
  const multiNextLast=multi.toasts[multi.toasts.length-1]||{};
  check(multiRes.ok===true&&multiRes.moves===1,'R08 multi: over-budget multi-game PGN imports only game one',multiRes);
  check(multiLast.msg===multiRes.multi&&multiLast.msg!==multiRes.omitted,'R08 multi: multi-game notice keeps priority over omitted-variations',multiLast);
  check(multiNext.ok===true&&multiNextLast.msg===multiNext.okToast&&multiNextLast.msg!==multiNext.omitted,
    'R08 multi: multi-game branch also clears the pending omitted-variations flag',multiNextLast);
}

// F — result-shape invariants.
{
  const finalKeys=Array.from(H.run(s,'Object.keys(_parsePGN("1. e4 e5"))'));
  const textKeys=Array.from(H.run(s,'Object.keys(_parsePGNText("1. e4 e5"))'));
  const replayKeys=Array.from(H.run(s,'Object.keys(_replayPGNText(_parsePGNText("1. e4 e5")))'));
  check(JSON.stringify(finalKeys)===JSON.stringify(['moves','startFEN','variations','variant','extractedEvals','extractedAnnotations','extractedComments']),
    'R09: _parsePGN retains its exact seven-key result shape',finalKeys);
  const expectedText=['startFEN','variant','mainTokens','variations','extractedEvals','extractedAnnotations','extractedComments','multiGame','warnings','headerTags','gameResult'];
  check(expectedText.every(k=>textKeys.includes(k)),'R09: _parsePGNText keeps every baseline key',textKeys);
  check(textKeys.length===expectedText.length+1&&textKeys.includes('overBudget'),'R09: _parsePGNText adds only the overBudget text-stage key',textKeys);
  check(JSON.stringify(replayKeys)===JSON.stringify(finalKeys),'R09: _replayPGNText returns the baseline seven-key shape',replayKeys);
  const replayOver=H.run(s,'(function(){const t=_parsePGNText('+JSON.stringify(nestedChain(141,2,3))+');return {keys:Object.keys(_replayPGNText(t)),moves:(_replayPGNText(t).moves||[]).length};})()');
  check(JSON.stringify(Array.from(replayOver.keys))===JSON.stringify(finalKeys)&&replayOver.moves===1,
    'R09: _replayPGNText accepts a text-stage object carrying overBudget',replayOver);
}

// G — no false positives on large main lines and shallow variations.
{
  const main='1. e4 e5 2. Nf3 Nc6 '+'a3 a6 '.repeat(55000)+'{'+'x'.repeat(200000)+'} *';
  const t=parseText(s,main);
  const f=variationFacts(t);
  check(main.length>=524288,'R10 setup: large no-variation fixture exceeds 512 KiB',main.length);
  check(t&&t.overBudget===false,'R10: 512 KiB main line with a large comment stays within budget',t&&t.overBudget);
  check(f.size===0&&f.tokens===0,'R10: no-variation input produces no variation entries',f);
  check(t&&t.mainTokens.length===110004,'R10: large main line keeps every token',t&&t.mainTokens.length);
  const shallow=parseText(s,'1. d4 d5 (1... Nf6 2. c4) 2. c4 e6');
  const sf=variationFacts(shallow);
  check(shallow&&shallow.overBudget===false&&sf.size===1&&sf.tokens===2,'R10: a shallow single variation is never flagged',{over:shallow&&shallow.overBudget,facts:sf});
  check(shallow&&JSON.stringify(Array.from(Array.from(shallow.variations.values())[0][0].sanTokens))===JSON.stringify(['Nf6','c4']),
    'R10: shallow variation tokens remain intact',shallow&&Array.from(Array.from(shallow.variations.values())[0][0].sanTokens));
}

console.log('round192-rav-budget: passed='+passed+' failed='+failed);
if(failed)process.exitCode=1;
