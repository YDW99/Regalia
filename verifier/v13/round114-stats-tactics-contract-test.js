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
const fs=require('fs'),path=require('path'),vm=require('vm'),{execFileSync,spawnSync}=require('child_process');
const H=require('./bundle-harness.js');
const root=H.root,relative='src/main/assets/stats.html';
const index=process.argv.indexOf('--git-rev'),revision=index>=0?process.argv[index+1]:null;
const html=revision?execFileSync('git',['show',`${revision}:${relative}`],{cwd:root,encoding:'utf8'}):fs.readFileSync(path.join(root,relative),'utf8');
// Extract the project's own inline stats script for the Node vm context.
const scriptSource=_extractFirstInlineScript(html);if(scriptSource===null)throw new Error('stats script missing');
let passed=0,failed=0;function check(ok,label){if(ok){passed++;console.log('PASS '+label);}else{failed++;console.log('FAIL '+label);}}
const sandbox=H.makeSandbox();sandbox.addEventListener=()=>{};sandbox.window.addEventListener=()=>{};
const content=H.makeSandbox().document.createElement();sandbox.document.getElementById=id=>id==='content'?content:null;
vm.runInContext(scriptSource,sandbox,{filename:'stats.html'});
const run=code=>vm.runInContext(code,sandbox,{filename:'stats-tactics-contract.js'});
run('_computeHeatmapStatsAsync=function(){return new Promise(function(){});};');
function render(pgn,lang){
  sandbox._r114Pgn=pgn;run(`_lang=${JSON.stringify(lang)};_payload={pgn:_r114Pgn,moveRecords:null,evals:null,visualAnnotations:null,gameVariant:null};`);
  return run('renderStats(parsePGN(_r114Pgn),[])');
}
function stat(html,label){
  const escaped=label.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  // v1.2.4 round-168 (C03): the coloured stats render class="value white" / "value black";
  //   the old reader matched only class="value", returned null for BOTH sides and the
  //   null===null comparison was a false green. Accept the optional colour class.
  const found=html.match(new RegExp('<div class="label">'+escaped+'</div><div class="value(?: white| black)?">([^<]+)</div>'));
  return found?found[1]:null;
}
// v1.2.4 round-168 (A01/A02): workload assertions replace the wall-clock thresholds that
//   flaked under the 4-way parallel battery. Count the characters scanned by the sandbox's
//   own String primitives (charAt/indexOf/slice/substr/substring) and require a doubled
//   input to grow the work near-linearly; a quadratic branch grows ~4x and still fails.
function scanWork(fnExpr,input){
  // v1.2.4 round-172: charCodeAt joins the instrumented primitives so the linear
  //   seconds-marker scanner's per-character loop is visible to the work counter.
  run("globalThis.__scanWork=0;globalThis.__scanRestore=(function(){var p=''.__proto__;"
    +"var c=p.charAt,cc=p.charCodeAt,ix=p.indexOf,sl=p.slice,sb=p.substr,su=p.substring;"
    +"p.charAt=function(x){__scanWork++;return c.call(this,x);};"
    +"p.charCodeAt=function(x){__scanWork++;return cc.call(this,x);};"
    +"p.indexOf=function(q,f){var st=(f===undefined||f<0)?0:(f|0);var r=ix.call(this,q,st);__scanWork+=(r>=0?r-st+1:this.length-st+1);return r;};"
    +"p.slice=function(a,b){var r=sl.call(this,a,b);__scanWork+=r.length+1;return r;};"
    +"p.substr=function(a,b){var r=sb.call(this,a,b);__scanWork+=r.length+1;return r;};"
    +"p.substring=function(a,b){var r=su.call(this,a,b);__scanWork+=r.length+1;return r;};"
    +"return function(){p.charAt=c;p.charCodeAt=cc;p.indexOf=ix;p.slice=sl;p.substr=sb;p.substring=su;};})();");
  sandbox.__scanInput=input;
  let out;
  try{ out=run(fnExpr+'(__scanInput)'); }
  finally{ run('__scanRestore()'); }
  return {out,work:run('__scanWork')};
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
  // v1.2.4 round-168 (C03): require REAL baseline numbers for both coloured advantage
  //   counters (not null===null) and compare both sides against the sentinel runs.
  const baseW=stat(baseHtml,'W Advantage Ply'),baseB=stat(baseHtml,'B Advantage Ply');
  const termW=stat(termHtml,'W Advantage Ply'),termB=stat(termHtml,'B Advantage Ply');
  const mateW=stat(mateHtml,'W Advantage Ply'),mateB=stat(mateHtml,'B Advantage Ply');
  check(baseW!==null&&baseB!==null&&Number.parseInt(baseW,10)>=0&&Number.parseInt(baseB,10)>=0
    &&Number.parseInt(baseW,10)<1000&&Number.parseInt(baseB,10)<1000,
    'P1-07 White and Black advantage-ply baselines are real bounded numbers',
    JSON.stringify({baseW,baseB}));
  check(termW===baseW&&termB===baseB&&mateW===baseW&&mateB===baseB,
    'P1-07 terminal/mate entries never count as a White or Black advantage ply',
    JSON.stringify({baseW,baseB,termW,termB,mateW,mateB}));
}
// v1.2.4 round-166 (C07/B14): linear FEN scan, suffix helper, time attribution.
{
  const longFenSmall='[FEN '+' '.repeat(4000);
  const longFen='[FEN '+' '.repeat(8000);
  const mtLong=run('extractMoveTimes('+JSON.stringify(longFen)+')');
  const longFenA=scanWork('extractMoveTimes',longFenSmall).work,longFenB=scanWork('extractMoveTimes',longFen).work;
  check(!!mtLong&&longFenA>0&&longFenB<=longFenA*3+200,
    'R-01 long malformed [FEN stays linear (doubling the input grows scan work at most 3x)',{a:longFenA,b:longFenB});
  const fenValue='4k2r/4p3/8/8/8/8/4P3/4K2R b - - 0 23';
  const pgnQuoted='[FEN "'+fenValue+'"]\n\n23... e5 *';
  const pgnUnquoted='[FEN '+fenValue+']\n\n23... e5 *';
  // v1.2.4 round-168 (C04): assert the SCANNER's return directly. Both samples end with a
  //   "23... e5" body that also triggers the body fall-back, so isBlackToMoveStart alone
  //   passed even when the FEN scan failed. The ellipsis-free bodies below prove that the
  //   final flag really comes from the FEN header.
  check(run('_statsFindFenHeader('+JSON.stringify(pgnQuoted)+')')===fenValue
    &&run('_statsFindFenHeader('+JSON.stringify(pgnUnquoted)+')')===fenValue,
    'R-01 the FEN header scanner returns the FEN for the quoted and the unquoted form');
  const pgnQuotedBody='[FEN "'+fenValue+'"]\n\ne5 *';
  const pgnUnquotedBody='[FEN '+fenValue+']\n\ne5 *';
  check(run('extractMoveTimes('+JSON.stringify(pgnQuotedBody)+').isBlackToMoveStart===true')
    &&run('extractMoveTimes('+JSON.stringify(pgnUnquotedBody)+').isBlackToMoveStart===true'),
    'R-01 quoted and unquoted FEN headers set Black-to-move without a 23... ellipsis in the body');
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
    const small=base.slice(0,base.length/2);
    const wa=scanWork('extractMoveTimes',small).work,wb=scanWork('extractMoveTimes',base).work;
    check(wa>0&&wb<=wa*3+200,'R-01 extractMoveTimes stays linear on malformed '+label+' x8000 (scan work)',{a:wa,b:wb});
  }
  // v1.2.4 round-168 (A02): repeated unquoted "[FEN x" without a closing ']' — cached ']' /
  //   newline positions keep the work linear; the old branch rescanned to the end per
  //   candidate (input doubled -> ~4x work).
  for(const base of ['[FEN x'.repeat(4000),'[FEN x]x'.repeat(4000)]) {
    const small=base.slice(0,base.length/2);
    const wa=scanWork('_statsFindFenHeader',small).work,wb=scanWork('_statsFindFenHeader',base).work;
    check(wa>0&&wb<=wa*3+200,'R-01 repeated unquoted [FEN input grows scan work near-linearly',{a:wa,b:wb});
  }
  check(run('_statsFindFenHeader('+JSON.stringify('[FEN x'.repeat(8000))+')')===null,
    'R-01 repeated unquoted [FEN x without ] still yields no FEN');
  // A02 differential: the linearised scanner returns EXACTLY what the previous one returned.
  sandbox.__r168OldFindFen=function(text){
    let i=0;const n=text.length;
    while(i<n){
      const b=text.indexOf('[',i);if(b<0)return null;
      let j=b+1;while(j<n&&/\s/.test(text.charAt(j)))j++;
      if(text.substr(j,3)==='FEN'&&j+3<n&&/\s/.test(text.charAt(j+3))){
        j+=3;while(j<n&&/\s/.test(text.charAt(j)))j++;
        if(text.charAt(j)==='"'){
          let k=j+1,val='',closed=false;
          while(k<n){const c=text.charAt(k);
            if(c==='\\'&&k+1<n){const nx=text.charAt(k+1);if(nx==='\n'||nx==='\r'||nx==='\u2028'||nx==='\u2029')break;val+=c+nx;k+=2;continue;}
            if(c==='"'){closed=true;k++;break;}
            val+=c;k++;
          }
          if(closed){while(k<n&&/\s/.test(text.charAt(k)))k++;if(text.charAt(k)===']')return val;}
        }else{const e=text.indexOf(']',j);if(e>=0){const v=text.slice(j,e);if(v.indexOf('\n')<0)return v;}}
      }
      i=b+1;
    }
    return null;
  };
  const fenDiffSamples=['[FEN "abc"]','[FEN 4k2r/4p3/8/8/8/8/4P3/4K2R b - - 0 23]','x[FEN x','[FEN x]','[FEN "a\\"b"]','[FEN "x\n"]','[ FEN  abc def ]','[FENx]','[FENx 1]','[FEN "unterminated','[FEN "a\\\nb"]','[FEN x\n]','[FEN  abc  ]','[FEN "abc" trailing]','[FEN "4k2r/4p3/8/8/8/8/4P3/4K2R b - - 0 23" trailing]','\n\n[FEN "4k2r/4p3/8/8/8/8/4P3/4K2R b - - 0 23"]\n\n23... e5 *','[FEN x'.repeat(50)];
  let fenDiffBad=0;
  for(const t of fenDiffSamples){
    if(run('_statsFindFenHeader('+JSON.stringify(t)+')')!==run('__r168OldFindFen('+JSON.stringify(t)+')'))fenDiffBad++;
  }
  check(fenDiffBad===0,'R-01 linearised FEN scanner matches the previous implementation on every differential sample',fenDiffBad);
  // v1.2.4 round-189 (post-submission audit): [FEN] / [TimeControl] headers
  //   come only from the opening tag section; comments and tag values must not
  //   hijack side-to-move detection, clock headers or the FEN chip.
  const bogusFen='8/8/8/8/8/8/8/8 b - - 0 1';
  const commentFen='{analysis [FEN "'+bogusFen+'"]} 1. e4 e5 *';
  const semiFen='; [FEN "'+bogusFen+'"]\n1. e4 e5 *';
  check(run('_statsFindFenHeader('+JSON.stringify('[A "[FEN x]"]')+')')===null
      && run('_statsFindFenHeader('+JSON.stringify(commentFen)+')')===null
      && run('_statsFindFenHeader('+JSON.stringify(semiFen)+')')===null,
    'R189 a [FEN] inside a comment or another tag value is not a header',
    {tag:run('_statsFindFenHeader('+JSON.stringify('[A "[FEN x]"]')+')'),
     comment:run('_statsFindFenHeader('+JSON.stringify(commentFen)+')'),
     semi:run('_statsFindFenHeader('+JSON.stringify(semiFen)+')')});
  check(run('extractMoveTimes('+JSON.stringify(commentFen)+').isBlackToMoveStart')===false
      && run('extractMoveTimes('+JSON.stringify(semiFen)+').isBlackToMoveStart')===false,
    'R189 a comment [FEN "... b ..."] does not flip White-start time attribution');
  const badQuotedFen='[FEN "8/8/8/8/8/8/8/8 b - - 0 1" trailing]\n1. e4 e5 *';
  check(run('_statsFindFenHeader('+JSON.stringify('[FEN "abc" trailing]')+')')===null
      && run('_statsFindFenHeader('+JSON.stringify('[FEN "4k2r/4p3/8/8/8/8/4P3/4K2R b - - 0 23" trailing]')+')')===null
      && run('_statsFindFenHeader('+JSON.stringify(badQuotedFen)+')')===null
      && run('extractMoveTimes('+JSON.stringify(badQuotedFen)+').isBlackToMoveStart')===false,
    'R189 a malformed quoted FEN tag with trailing garbage is rejected, not re-read as unquoted',
    {short:run('_statsFindFenHeader('+JSON.stringify('[FEN "abc" trailing]')+')'),
     long:run('_statsFindFenHeader('+JSON.stringify('[FEN "4k2r/4p3/8/8/8/8/4P3/4K2R b - - 0 23" trailing]')+')'),
     black:run('extractMoveTimes('+JSON.stringify(badQuotedFen)+').isBlackToMoveStart')});
  run("_payload={pgn:'[FEN \\\"8/8/8/8/8/8/8/8 b - - 0 1\\\" trailing]\\n\\n1. e4 e5 *',moveRecords:null,evals:null,visualAnnotations:null,gameVariant:null};");
  const chipMalformed=String(run('renderPGNText(parsePGN(_payload.pgn),null,null)'));
  check(!chipMalformed.includes('id="fenChip"'),
    'R189 a malformed quoted FEN tag does not render a FEN chip');
  const realFen='[Event "x"]\n{note}\n[FEN "4k2r/4p3/8/8/8/8/4P3/4K2R b - - 0 23"]\n\n23... e5 *';
  check(run('_statsFindFenHeader('+JSON.stringify(realFen)+')')==='4k2r/4p3/8/8/8/8/4P3/4K2R b - - 0 23'
      && run('extractMoveTimes('+JSON.stringify(realFen)+').isBlackToMoveStart')===true,
    'R189 a real FEN header after a header comment still sets Black-to-move');
  const tcHijack='{ [TimeControl "999+0"] }\n[TimeControl "60+5"]\n1. e4 {[%clk 0:00:55]} e5 {[%clk 0:00:50]} *';
  const tmTc=run('extractMoveTimes('+JSON.stringify(tcHijack)+')');
  check(tmTc.hasTimeControl===true&&tmTc.baseTime===60&&tmTc.increment===5
      &&tmTc.usedTimes[0]===10&&tmTc.usedTimes[1]===15,
    'R189 a comment [TimeControl] does not hijack the real header clock derivation',
    {base:tmTc.baseTime,inc:tmTc.increment,used:tmTc.usedTimes});
  const tcOnlyComment='{ [TimeControl "60+5"] } 1. e4 {[%clk 0:00:55]} e5 {[%clk 0:00:50]} *';
  const tmComment=run('extractMoveTimes('+JSON.stringify(tcOnlyComment)+')');
  check(tmComment.hasTimeControl===false&&tmComment.usedTimes[0]===null&&tmComment.usedTimes[1]===null,
    'R189 a comment-only [TimeControl] does not fabricate increment-derived move times',
    {has:tmComment.hasTimeControl,used:tmComment.usedTimes});
  run("_payload={pgn:'{analysis [FEN \\\"8/8/8/8/8/8/8/8 b - - 0 1\\\"]} 1. e4 e5 *',moveRecords:null,evals:null,visualAnnotations:null,gameVariant:null};");
  const chipComment=String(run('renderPGNText(parsePGN(_payload.pgn),null,null)'));
  check(!chipComment.includes('id="fenChip"'),
    'R189 a comment [FEN] does not render a bogus FEN chip in the PGN panel');
  run("_payload={pgn:'[SetUp \\\"1\\\"]\\n[FEN \\\"4k2r/4p3/8/8/8/8/4P3/4K2R b - - 0 23\\\"]\\n\\n23... e5 *',moveRecords:null,evals:null,visualAnnotations:null,gameVariant:null};");
  const chipReal=String(run('renderPGNText(parsePGN(_payload.pgn),null,null)'));
  check(chipReal.includes('id="fenChip"')&&chipReal.includes('4k2r/4p3/8/8/8/8/4P3/4K2R b - - 0 23'),
    'R189 a real FEN header still renders its FEN chip');
  run("_payload={pgn:'[FEN 4k2r/4p3/8/8/8/8/4P3/4K2R b - - 0 23]\\n\\n23... e5 *',moveRecords:null,evals:null,visualAnnotations:null,gameVariant:null};");
  const chipUnquoted=String(run('renderPGNText(parsePGN(_payload.pgn),null,null)'));
  check(chipUnquoted.includes('id="fenChip"'),
    'R189 an unquoted FEN header parsed by parsePGN also renders its FEN chip');
  const ravTag='[Annotator "[FEN 8/8/8/8/8/8/8/8 b - - 0 35]"]\n1. e4 (1. d4 (1... d5)) e5 *';
  const flatTag=String(run('_flattenNestedRavToParallel('+JSON.stringify(ravTag)+')'));
  const flatMoveLine=flatTag.split('\n').pop();
  check(flatMoveLine.includes('(1.d4)')&&flatMoveLine.includes('(1.d5)')&&!flatMoveLine.includes('35'),
    'R189 a [FEN ...] inside a tag value does not shift flattened variation numbering',flatTag);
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
  const big='e4'+'!'.repeat(100000),bigHalf='e4'+'!'.repeat(50000);
  const sa=scanWork('_splitSanSuffix',bigHalf).work,sb=scanWork('_splitSanSuffix',big).work;
  check(sa>0&&sb<=sa*3+200&&run('_splitSanSuffix('+JSON.stringify(big)+').core')==='e4',
    'R-04 100k annotation suffix stays linear (scan work)',{a:sa,b:sb});
  const big2='e4+'+'#'.repeat(100000),big2Half='e4+'+'#'.repeat(50000);
  const sc=scanWork('_splitSanSuffix',big2Half).work,sd=scanWork('_splitSanSuffix',big2).work;
  check(sc>0&&sd<=sc*3+200&&run('_splitSanSuffix('+JSON.stringify(big2)+').core')==='e4'&&run('_splitSanSuffix('+JSON.stringify(big2)+').suffix').charAt(0)==='+',
    'R-04 100k check suffix stays linear (scan work)',{a:sc,b:sd});
  const emt=run("extractMoveTimes('{ [%emt 0:00:09] } 1. e4 { [%emt 0:00:03] } e5 { [%emt 0:00:02] } 1-0 { [%emt 0:00:05] }')");
  check(emt.usedTimes.length===2&&emt.usedTimes[0]===3&&emt.usedTimes[1]===2,
    'B14 %emt before the first move and after the result is discarded; per-move %emt stays aligned',emt.usedTimes);
  check(emt.usedTimes.reduce((a,b)=>a+b,0)===5,'B14 per-move %emt totals 5s across the two moves');
}
// v1.2.4 round-191: the extracted stats header scanner's '%' escape-line branch
//   and malformed-tag recovery. A '%' in column 0 is a PGN escape line; a fake
//   [FEN]/[TimeControl] there must not hijack the real header, while an indented
//   '%' is ordinary text and ends the opening tag section.
{
  const realFen='4k3/8/8/8/8/8/8/4K3 w - - 0 1';
  const fakeFen='8/8/8/8/8/8/8/8 b - - 0 1';
  const pctBefore='%[FEN "'+fakeFen+'"]\n[FEN "'+realFen+'"]\n1. e4 *';
  const pctOnly='%[FEN "'+fakeFen+'"]\n1. e4 *';
  const pctAfter='[FEN "'+realFen+'"]\n%[FEN "'+fakeFen+'"]\n1. e4 *';
  const pctIndented='  %[FEN "'+fakeFen+'"]\n1. e4 *';
  check(run('_statsFindFenHeader('+JSON.stringify(pctBefore)+')')===realFen
      &&run('_statsFindFenHeader('+JSON.stringify(pctOnly)+')')===null
      &&run('_statsFindFenHeader('+JSON.stringify(pctAfter)+')')===realFen
      &&run('_statsFindFenHeader('+JSON.stringify(pctIndented)+')')===null,
    'R191 a first-column % escape line is skipped whole while an indented % ends the tag section',
    {before:run('_statsFindFenHeader('+JSON.stringify(pctBefore)+')'),
     only:run('_statsFindFenHeader('+JSON.stringify(pctOnly)+')'),
     after:run('_statsFindFenHeader('+JSON.stringify(pctAfter)+')')});
  const pctTc='%[TimeControl "999+0"]\n[TimeControl "60+5"]\n1. e4 {[%clk 0:00:55]} e5 {[%clk 0:00:50]} *';
  const pctTcOnly='%[TimeControl "999+0"]\n1. e4 {[%clk 0:00:55]} e5 {[%clk 0:00:50]} *';
  const tmPct=run('extractMoveTimes('+JSON.stringify(pctTc)+')');
  const tmPctOnly=run('extractMoveTimes('+JSON.stringify(pctTcOnly)+')');
  check(tmPct.hasTimeControl===true&&tmPct.baseTime===60&&tmPct.increment===5
      &&tmPct.usedTimes[0]===10&&tmPct.usedTimes[1]===15
      &&tmPctOnly.hasTimeControl===false&&tmPctOnly.usedTimes[0]===null&&tmPctOnly.usedTimes[1]===null,
    'R191 an escape-line [TimeControl] neither overrides the real clock header nor fabricates move times',
    {base:tmPct.baseTime,inc:tmPct.increment,used:tmPct.usedTimes,only:tmPctOnly.hasTimeControl});
  const badQuoted='[Bad "x" trailing]\n[FEN "'+realFen+'"]\n1. e4 *';
  const badUnquoted='[Bad '+realFen+' b trailing]\n[FEN "'+realFen+'"]\n1. e4 *';
  const badOnly='[FEN "'+fakeFen+'" trailing]\n1. e4 *';
  check(run('_statsFindFenHeader('+JSON.stringify(badQuoted)+')')===realFen
      &&run('_statsFindFenHeader('+JSON.stringify(badUnquoted)+')')===realFen
      &&run('_statsFindFenHeader('+JSON.stringify(badOnly)+')')===null,
    'R191 malformed tags skip to their terminator and parsing resumes at the next real FEN tag',
    {quoted:run('_statsFindFenHeader('+JSON.stringify(badQuoted)+')'),
     unquoted:run('_statsFindFenHeader('+JSON.stringify(badUnquoted)+')'),
     only:run('_statsFindFenHeader('+JSON.stringify(badOnly)+')')});
}
// v1.2.4 round-166 (B15): both import entry points clear the FEN view selection.
{
  // v1.2.4 round-180 (D05): paste now runs through the in-page dialog instead of
  //   window.prompt(). Stub just enough DOM for the dialog wiring, then invoke the
  //   OK button handler with the typed PGN; same payload/render outcome is required.
  sandbox.__b15Content=content;
  run("globalThis.__b15RenderCalls=0;render=function(){__b15RenderCalls++;};document.querySelector=function(){return null;};_haptic=function(){};");
  run("globalThis.__b15OldGE=document.getElementById;globalThis.__b15OldCreate=document.createElement;globalThis.__b15OldBody=document.body;globalThis.__b15Nodes={};"+
      "document.createElement=function(){return {className:'',style:{},attrs:{},parentNode:null,isConnected:true,value:'',dataset:{},"+
      "setAttribute:function(k,v){this.attrs[k]=String(v);},getAttribute:function(k){return Object.prototype.hasOwnProperty.call(this.attrs,k)?this.attrs[k]:null;},"+
      "hasAttribute:function(k){return Object.prototype.hasOwnProperty.call(this.attrs,k);},addEventListener:function(ev,fn){this['_'+ev]=fn;},"+
      "removeEventListener:function(){},appendChild:function(){},querySelector:function(){return null;},querySelectorAll:function(){return [];},"+
      "focus:function(){},remove:function(){}};};"+
      "document.getElementById=function(id){if(id==='content')return __b15Content;if(!__b15Nodes[id])__b15Nodes[id]=document.createElement();return __b15Nodes[id];};"+
      "document.body={appendChild:function(){}};");
  run("_payload={pgn:null,moveRecords:null,evals:null};_fenSelected=true;_selectedMoveIdx=4;");
  run("__b15Nodes.statsPasteText=document.createElement();_statsPastePGN();__b15Nodes.statsPasteText.value='1. d4 d5 *';if(__b15Nodes.statsPasteOk&&typeof __b15Nodes.statsPasteOk._click==='function')__b15Nodes.statsPasteOk._click();");
  check(run("_fenSelected===false&&_selectedMoveIdx===-1&&_payload.pgn==='1. d4 d5 *'&&__b15RenderCalls===1"),
    'B15 paste import clears FEN selection and resets move selection');
  run("document.getElementById=__b15OldGE;document.createElement=__b15OldCreate;document.body=__b15OldBody;delete globalThis.__b15Content;delete globalThis.__b15Nodes;");
  run("_payload={pgn:null,moveRecords:null,evals:null};_fenSelected=true;_selectedMoveIdx=4;_statsSetImportToken('b15-current');");
  run("onStatsPGNFileRead('1. e4 e5 *',false,'b15-current');");
  check(run("_fenSelected===false&&_selectedMoveIdx===-1&&_payload.pgn==='1. e4 e5 *'&&__b15RenderCalls===2"),
    'B15 file import clears FEN selection and resets move selection');
}
// v1.2.4 round-168 (C07): independent click-index mapping samples for the round-167
//   K56/K57/K60/K61 boundaries: newline between number and dots, '*' glued to the SAN,
//   and standalone !/?/!! annotation runs.
{
  const _r168Clicks=function(pgn){
    sandbox._r168Pgn=pgn;
    run("_payload={pgn:_r168Pgn,moveRecords:null,evals:null,visualAnnotations:null,gameVariant:null};");
    const out=String(run('renderPGNText(parsePGN(_payload.pgn),null,null)'));
    const all=[];const re=/selectMove\((\d+)\)/g;let m;
    while((m=re.exec(out)))all.push(m[1]);
    return all.join(',');
  };
  check(_r168Clicks('1. e4 e5*')==='0,1','C07 a result marker glued to the SAN (1. e4 e5*) keeps both moves clickable at 0,1',_r168Clicks('1. e4 e5*'));
  check(_r168Clicks('1. e4 e5 *')==='0,1','C07 the spaced result marker keeps click indexes 0,1');
  check(_r168Clicks('1\n. e4 e5 *')==='0,1','C07 a move number split by a newline keeps click indexes 0,1',_r168Clicks('1\n. e4 e5 *'));
  for(const mark of ['!','?','!!']){
    const pgn='1. e4 '+mark+' e5 2. Nf3 *';
    check(_r168Clicks(pgn)==='0,1,2','C07 a standalone '+mark+' annotation does not consume a move index',_r168Clicks(pgn));
  }
}
// v1.2.4 round-173: the round-171 #53 zero-whitespace quoted FEN header branch and the
//   `_pgmLeadingTagsEnd` tag-boundary branches have no behavior assertion in the stats twin.
{
  const fen='4k2r/4p3/8/8/8/8/4P3/4K2R b - - 0 23';
  const zeroSpace='[FEN"'+fen+'"]\n\ne5 *';
  check(run('_statsFindFenHeader('+JSON.stringify('[FEN"'+fen+'"]')+')')===fen
    &&run('_statsFindFenHeader('+JSON.stringify('[FEN"'+fen+'" ]')+')')===fen,
    'R173 the FEN scanner accepts a quoted value directly after [FEN without whitespace');
  check(run('extractMoveTimes('+JSON.stringify(zeroSpace)+').isBlackToMoveStart===true')
    &&run('_statsFindFenHeader('+JSON.stringify('[FENx'+fen+']')+')')===null
    &&run('_statsFindFenHeader('+JSON.stringify('[FEN"'+fen+']')+')')===null,
    'R173 zero-whitespace quoted FEN keeps Black-to-move while [FENx and an unclosed quote stay rejected');
  check(run("_pgmLeadingTagsEnd('[Event A] 1. e4',0)")===9
    &&run("_pgmLeadingTagsEnd('[ Event \"A\"] 1. e4',0)")===12
    &&run("_pgmLeadingTagsEnd('[Event \"A]B\"] 1. e4',0)")===13
    &&run("_pgmLeadingTagsEnd('[Event\"A\"] 1. e4',0)")===10,
    'R173 _pgmLeadingTagsEnd accepts unquoted, leading-space, ]-inside-quoted and zero-space quoted tags');
  check(run("_pgmLeadingTagsEnd('[EventA] 1. e4',0)")===-1,
    'R173 _pgmLeadingTagsEnd still requires a separator before an unquoted value');
}
// v1.2.4 round-168 (A00 pre-fix, Sonar S8786): the linear _pgmStripTrailingComments must
//   match the former /;.*$/ regex output on every sample and stay linear on a long line.
{
  sandbox.__r168OldStrip2=function(rest){
    let out='',i=0;
    for(;;){
      const b=rest.indexOf('{',i);
      if(b<0){out+=rest.slice(i);break;}
      const e=rest.indexOf('}',b+1);
      if(e<0){out+=rest.slice(i);break;}
      out+=rest.slice(i,b)+' ';i=e+1;
    }
    return out.replace(/;.*$/,' ');
  };
  const strip2Samples=['a;b','a;b\nc;d','a;b\nc',';','x\n;y','a\r;b','a\u2028;b','a\u2029;b','rest','{c};d','a{b}c;d','a;b;c\n','a;b\n',';a\n;b','x'.repeat(100)+';tail','a{b;c}d;e',';','\n;','x;y\r\n;z'];
  let strip2Bad=0;
  for(const tt of strip2Samples){
    if(run('_pgmStripTrailingComments('+JSON.stringify(tt)+')')!==run('__r168OldStrip2('+JSON.stringify(tt)+')'))strip2Bad++;
  }
  check(strip2Bad===0,'A00 _pgmStripTrailingComments linear form matches the old regex on every differential sample',strip2Bad);
  const stripSmall='a;'.repeat(2000)+'\n', stripBig='a;'.repeat(4000)+'\n';
  const sw1=scanWork('_pgmStripTrailingComments',stripSmall).work, sw2=scanWork('_pgmStripTrailingComments',stripBig).work;
  check(sw1>0&&sw2<=sw1*3+200,'A00 _pgmStripTrailingComments stays linear on a long ; line followed by a newline (scan work)',{a:sw1,b:sw2});
  // v1.2.4 round-169: independent watchdog performance comparison. scanWork
  //   instruments String primitives only, so a reintroduced /;.*$/ does its quadratic
  //   backtracking inside the regex engine and still passes those counters. Run the
  //   exact function source in a child node process under a hard wall-clock watchdog
  //   (fail-closed on timeout, spawn error, signal or exception): the old regex must
  //   be rejected by timeout, then the current linear implementation must pass the
  //   same watchdog. The workload gap is several orders of magnitude, so four-way
  //   parallel battery CPU contention cannot flip either verdict.
  sandbox.__r168OldStripRegex=function(rest){return rest.replace(/;.*$/,' ');};
  const perfWatchdog=fnSource=>{
    const script=`
      const fn=(${fnSource});
      const input='a;'.repeat(${150000})+String.fromCharCode(10);
      const out=fn(input);
      if(out!==input){process.stderr.write('wrong output');process.exit(2);}
      process.stdout.write('OK');
    `;
    const res=spawnSync(process.execPath,['-e',script],{
      encoding:'utf8',timeout:1000,killSignal:'SIGKILL',
      stdio:['ignore','pipe','pipe']
    });
    const timedOut=!!(res.error&&res.error.code==='ETIMEDOUT');
    return {ok:!res.error&&res.status===0&&!res.signal&&res.stdout==='OK',timedOut,status:res.status,signal:res.signal};
  };
  const oldPerf=perfWatchdog(run('__r168OldStripRegex.toString()'));
  check(!oldPerf.ok&&oldPerf.timedOut,'A00 independent watchdog rejects the old /;.*$/ implementation by timeout',oldPerf);
  const curPerf=perfWatchdog(run('_pgmStripTrailingComments.toString()'));
  check(curPerf.ok,'A00 independent watchdog accepts the current linear implementation within budget',curPerf);
  sandbox.__r168BrokenStrip=function(){throw new Error('watchdog exception probe');};
  const brokenPerf=perfWatchdog(run('__r168BrokenStrip.toString()'));
  check(!brokenPerf.ok&&!brokenPerf.timedOut&&brokenPerf.status!==0&&brokenPerf.status!==null,'A00 independent watchdog fails closed on a child exception',brokenPerf);
}
// v1.2.4 round-170: the shared 99999 mate scale and truncation contract.
{
  run(`
    window.__r170Eval={
      zero:_statsEvalWhiteValue({eval:0,mate:0}),
      pos:_statsEvalWhiteValue({eval:150.9,mate:0}),
      neg:_statsEvalWhiteValue({eval:-150.9,mate:0}),
      matePos:_statsEvalWhiteValue({eval:0,mate:1}),
      mateNeg:_statsEvalWhiteValue({eval:0,mate:-2}),
      high:_statsEvalWhiteValue({eval:95000,mate:0}),
      low:_statsEvalWhiteValue({eval:-95000,mate:0}),
      nan:_statsEvalWhiteValue({eval:NaN,mate:0}),
      str:_statsEvalWhiteValue({eval:'x',mate:0}),
      missing:_statsEvalWhiteValue(null)
    };
  `);
  check(run('__r170Eval.zero===0&&__r170Eval.pos===150&&__r170Eval.neg===-150'),
    'eval values truncate toward zero without changing sign',run('__r170Eval'));
  check(run('__r170Eval.matePos===99999&&__r170Eval.mateNeg===-99999'),
    'announced mates collapse onto the same +/-99999 scale as delivered mates');
  check(run('__r170Eval.high===99999&&__r170Eval.low===-99999'),
    'cp values at or above the 90000 threshold collapse onto +/-99999');
  check(run('__r170Eval.nan===null&&__r170Eval.str===null&&__r170Eval.missing===null'),
    'non-finite, non-numeric and missing evals return null');
}
// v1.2.4 round-172 (security audit, medium): extractMoveTimes() time-comment parsing must
//   stay linear. The old /(\d+(?:\.\d+)?)s/ regex rescans every start position on a long
//   digit run without a trailing 's' (20k/40k/80k digits measured 0.67/3.15/12.2 s).
{
  const markerOld=/(\d+(?:\.\d+)?)s/;
  const samples=['12s','1.25s','0.5s','12.5.6s','1.23.4s','1.2.3s','1.s','.5s','abc 0.5s e4','D22',
    '0:05:30','[%clk 0:05:30]','','s','12ss','123.456s','12.34.56.78s','a1s','1-0','25...','0s','1..2s'];
  let seed=12345;
  const rnd=()=>{seed=(seed*1103515245+12345)&0x7fffffff;return seed/0x7fffffff;};
  const alphabet=['0','1','2','5','9','.','s','a',' '];
  for(let k=0;k<500;k++){
    const n=Math.floor(rnd()*14);let t='';
    for(let q=0;q<n;q++)t+=alphabet[Math.floor(rnd()*alphabet.length)];
    samples.push(t);
  }
  let markerBad=0;
  for(const t of samples){
    const m=t.match(markerOld);
    const want=m?m[1]:null;
    if(run('_firstSecondsMarker('+JSON.stringify(t)+')')!==want)markerBad++;
  }
  check(markerBad===0,'SEC-172 linear seconds-marker scanner matches the old regex on every sample',markerBad);
  const t125=run("extractMoveTimes('1. e4 {1.25s} e5 {0.5s} 2. Nf3 {12s} Nc6 {D22} *')");
  check(t125.usedTimes[0]===1.25&&t125.usedTimes[1]===0.5&&t125.usedTimes[2]===12&&t125.usedTimes[3]==null,
    'SEC-172 fractional/direct move times parse as before ({1.25s}, {0.5s}, {12s}; {D22} ignored)',t125.usedTimes);
  const tEmbedded=run("extractMoveTimes('1. e4 {abc 0.5s e4} *')");
  check(tEmbedded.usedTimes[0]===0.5,'SEC-172 an embedded <number>s marker is still the FIRST match',tEmbedded.usedTimes);
  const tClk=run("extractMoveTimes('[TimeControl \"300+0\"]\\n[Event \"T\"]\\n\\n1. e4 {[%clk 0:05:00]} e5 {[%clk 0:04:55]} *')");
  check(tClk.clkTimes[0]===300&&tClk.usedTimes[0]===0&&tClk.clkTimes[1]===295&&tClk.usedTimes[1]===5,
    'SEC-172 [%clk] remaining-time parsing is unchanged after the linearisation',JSON.stringify({clk:tClk.clkTimes,used:tClk.usedTimes}));
  const cHalf='1. e4 {'+'1'.repeat(100000)+'} e5 *', cFull='1. e4 {'+'1'.repeat(200000)+'} e5 *';
  const wA=scanWork('extractMoveTimes',cHalf).work,wB=scanWork('extractMoveTimes',cFull).work;
  check(wA>0&&wB<=wA*3+200,'SEC-172 200k-digit comment stays linear in instrumented scan work',{a:wA,b:wB});
  // Independent watchdog (same fail-closed child-process pattern as round-169 A00): the old
  //   regex must be rejected by timeout; the production extractMoveTimes end-to-end on a
  //   200,000-digit comment must finish inside the 1000 ms budget.
  function runChild(script,timeoutMs){
    const res=spawnSync(process.execPath,['-e',script],{
      encoding:'utf8',timeout:timeoutMs,killSignal:'SIGKILL',stdio:['ignore','pipe','pipe']
    });
    const timedOut=!!(res.error&&res.error.code==='ETIMEDOUT');
    return {ok:!res.error&&res.status===0&&!res.signal&&res.stdout==='OK',timedOut,status:res.status,signal:res.signal};
  }
  const oldMarkerRes=runChild(`
    const c='1'.repeat(200000);
    const m=c.match(/(\\d+(?:\\.\\d+)?)s/);
    if(m){process.stdout.write('MATCH');process.exit(3);}
    process.stdout.write('OK');
  `,1000);
  check(!oldMarkerRes.ok&&oldMarkerRes.timedOut,
    'SEC-172 independent watchdog rejects the old quadratic seconds regex by timeout',oldMarkerRes);
  const prodScript=`
    const fs=require('fs'),vm=require('vm');
    const root=${JSON.stringify(root)};
    const H=require(root+'/verifier/v13/bundle-harness.js');
    const html=fs.readFileSync(root+'/src/main/assets/stats.html','utf8');
    const s0=html.indexOf('<script>')+8;
    const e0=html.indexOf('</script>',s0);
    const sb=H.makeSandbox();
    sb.addEventListener=()=>{};sb.window.addEventListener=()=>{};
    const content=H.makeSandbox().document.createElement();
    sb.document.getElementById=id=>id==='content'?content:null;
    vm.runInContext(html.slice(s0,e0),sb,{filename:'stats.html'});
    const pgn='1. e4 {'+String('1').repeat(200000)+'} e5 *';
    const r=vm.runInContext('extractMoveTimes('+JSON.stringify(pgn)+')',sb);
    if(!r||!Array.isArray(r.usedTimes)){process.stderr.write('bad result');process.exit(2);}
    process.stdout.write('OK');
  `;
  const prodRes=runChild(prodScript,1000);
  check(prodRes.ok,'SEC-172 extractMoveTimes finishes a 200,000-digit comment inside the 1000 ms budget',prodRes);
  check(html.indexOf('comment.match(/(\\d+(?:\\.\\d+)?)s/)')<0,
    'SEC-172 stats.html no longer carries the quadratic comment.match(/(\\d+(?:\\.\\d+)?)s/) call');
}
if(failed){console.error(`round114-stats-tactics-contract: passed=${passed} failed=${failed}`);process.exitCode=1;}
else console.log(`round114-stats-tactics-contract: OK passed=${passed}`);
