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

/* v1.2.4 round-186 / round-186b M-1 PGN linear-scan regression.
 * Locks the quadratic-scan fix in tablebase.js:_pgnGameResult and stats.html:_slicePGNAtMove.
 * Trigger fixtures MUST use the space-bearing "[A " form; "[A" without the space is the
 * no-branch control. Round-186b adds the quoted-malformed stats fixtures with a trailing
 * space ("[A \" " and "[A \"\\ ") because "[A \"" alone never re-enters the tag branch.
 * The pre-fix implementations are embedded below as differential oracles. */
'use strict';
const fs=require('fs'),path=require('path'),vm=require('vm'),crypto=require('crypto');
const H=require('./bundle-harness.js');
const ROOT=H.root;
let passed=0,failed=0;
function check(ok,label,detail){if(ok){passed++;console.log('PASS '+label);}else{failed++;console.log('FAIL '+label+(detail===undefined?'':' :: '+JSON.stringify(detail)));}}
function read(rel){return fs.readFileSync(path.join(ROOT,rel),'utf8');}
function median(xs){const a=xs.slice().sort((x,y)=>x-y);return a[Math.floor(a.length/2)];}
function timeMs(fn){const t=process.hrtime.bigint();fn();return Number(process.hrtime.bigint()-t)/1e6;}
function trigger(bytes,pat){pat=pat||'[A ';const k=Math.floor(bytes/pat.length);return {k,s:'e4 '+pat.repeat(k)};}

const OLD_GAME_RESULT_SRC="function _pgnGameResult(text){\n  // v1.2.4 round-158 (N42/N43): only a real header tag supplies Result; the body scan\n  //   recognises just the main-line result token.\n  const _hdrRes=_pgnHeaderTags(text).result;\n  const _hdrM=typeof _hdrRes==='string'?/^(1-0|0-1|1\\/2-1\\/2)$/.exec(_hdrRes):null;\n  let _out='',_i=0,_d=0,_tagResult=_hdrM?_hdrM[1]:null;\n  while(_i<text.length){\n    const _c=text.charAt(_i);\n    if(_c==='{'){const _e=text.indexOf('}',_i+1);_i=_e<0?text.length:_e+1;_out+=' ';}\n    else if(_c===';'){const _n=text.indexOf('\\n',_i);_i=_n<0?text.length:_n;_out+='\\n';}\n    else if(_c==='('){_d++;_i++;_out+=' ';}\n    else if(_c===')'){_d=Math.max(0,_d-1);_i++;_out+=' ';}\n    else if(_d===0&&_c==='['){\n      // v1.2.4 round-155 (N28/N29): tags obey tag syntax \u2014 a '(' or '{' in a tag\n      //   value is literal, not a variation/comment. Read tags before the body scan.\n      let _j=_i+1;\n      while(_j<text.length&&/\\s/.test(text.charAt(_j)))_j++;\n      const _ns=_j;\n      while(_j<text.length&&/[A-Za-z0-9_]/.test(text.charAt(_j)))_j++;\n      let _tagOk=false;\n      if(_j>_ns&&_j<text.length&&(/\\s/.test(text.charAt(_j))||text.charAt(_j)==='\"')){\n        while(_j<text.length&&/\\s/.test(text.charAt(_j)))_j++;\n        if(text.charAt(_j)==='\"'){\n          let _k=_j+1,_closed=false;\n          while(_k<text.length){\n            const _q=text.charAt(_k);\n            if(_q==='\\\\'&&_k+1<text.length){_k+=2;continue;}\n            if(_q==='\"'){_closed=true;_k++;break;}\n            _k++;\n          }\n          if(_closed){\n            while(_k<text.length&&/\\s/.test(text.charAt(_k)))_k++;\n            if(text.charAt(_k)===']'){_j=_k+1;_tagOk=true;}\n          }\n        }else{\n          const _e=text.indexOf(']',_j);\n          const _n=text.indexOf('\\n',_j);\n          if(_e>=0&&(_n<0||_e<_n)){_j=_e+1;_tagOk=true;}\n        }\n        if(_tagOk){_i=_j;_out+=' ';continue;}\n      }\n      _out+=_c;_i++;\n    }\n    else{if(_d===0)_out+=_c;_i++;}\n  }\n  // v1.2.4 round-161 (N17): the movetext cleaner already accepts spaced terminators\n  //   (\"1 - 0\", \"0 - 1\", \"1/2 - 1/2\"), so the result scanner must accept them too \u2014\n  //   a game without a [Result] tag replayed fine but its result was never recorded.\n  //   The captured value is normalised to the canonical hyphen form.\n  const _m=/(?:^|\\s)(1-0|0-1|1\\/2-1\\/2|1\\s+-\\s+0|0\\s+-\\s+1|1\\/2\\s+-\\s+1\\/2)\\s*$/.exec(_out);\n  return _tagResult||(_m?_m[1].replace(/\\s+/g,''):null);\n}\n";
const OLD_SLICE_SRC="function _slicePGNAtMove(pgnText, moveCount){\n  if(moveCount<=0||!pgnText)return pgnText;\n  const len=pgnText.length;\n  let i=0;\n  let mainCount=0;\n  let varDepth=0;\n  let braceDepth=0;\n  let lastMoveEnd=-1;\n  // v1.2.3 round-48 (PERF-1): sticky ('y') regexes anchored via lastIndex\n  //   replace pgnText.slice(i).match(/^.../) \u2014 identical matches without an\n  //   O(n) slice per token. _nagSticky is shared by both NAG sites (lastIndex\n  //   is set before every exec, so reuse is safe).\n  const _tagSticky=/\\[([A-Za-z]\\w*)\\s+/y;\n  const _nagSticky=/\\$\\d+/y;\n  const _numSticky=/\\d+\\.+/y;\n  const _resSticky=/(1-0|0-1|1\\/2-1\\/2|\\*)/y;\n  const _tokSticky=/[^\\s(){};\\]]+/y;\n  while(i<len){\n    const ch=pgnText[i];\n    // Skip tag pairs [TagName \"value\"] when not inside a comment or variation\n    if(ch==='['&&braceDepth===0&&varDepth===0){\n      _tagSticky.lastIndex=i;\n      const tagM=_tagSticky.exec(pgnText);\n      if(tagM){\n        // v1.2.3 round-49 (F5): find the closing ']' honoring quoted tag\n        //   values \u2014 a ']' inside \"...\" (e.g. [Event \"a]b\"]) does NOT close\n        //   the tag. Previously indexOf(']',i) closed early and the residue\n        //   (b\"]) fell into the token branch below, where its letters were\n        //   mis-counted as a mainline move (annotation cut-off one ply early).\n        let j=i+1,inQ=false;\n        while(j<len){const cj=pgnText[j];if(cj==='\"'){inQ=!inQ;}else if(cj===']'&&!inQ){break;}j++;}\n        if(j<len){i=j+1;continue;}\n      }else{\n        // v1.2.3 round-49 (F5): malformed '[' that is not a \"[Tag<space>\"\n        //   pair (bare [%csl ...]/[%eval ...] outside a comment, \"[Tag]\"\n        //   with no space) \u2014 skip to the closing ']' instead of letting the\n        //   construct fall into the token branch (same off-by-one miscount).\n        const close=pgnText.indexOf(']',i);\n        if(close>=0){i=close+1;continue;}\n      }\n    }\n    // round-100 (T-33): PGN escape line (PGN standard 8.2.5) \u2014 a '%' in the\n    //   FIRST COLUMN starts a line that carries NO moves. The parse layer\n    //   (parsePGN) ignores escape lines, so this slice boundary must do the\n    //   same; otherwise the annotation count is cut at the wrong move.\n    // v1.2.4 round-171 (#1): skip the whole % line BEFORE the brace-depth\n    //   bookkeeping \u2014 the parse layer deletes such lines first, so a '{'/'}'\n    //   inside an escape line must never move the annotation brace depth.\n    if(ch==='%'&&(i===0||pgnText.charAt(i-1)==='\\n')){\n      const nl=pgnText.indexOf('\\n',i);\n      if(nl>=0){i=nl+1;continue;}else{break;}\n    }\n    // Track brace comment depth\n    if(ch==='{'){braceDepth++;i++;continue;}\n    if(ch==='}'){braceDepth=Math.max(0,braceDepth-1);i++;continue;}\n    if(braceDepth>0){i++;continue;}\n    // Track variation depth\n    if(ch==='('){varDepth++;i++;continue;}\n    if(ch===')'){varDepth=Math.max(0,varDepth-1);i++;continue;}\n    if(varDepth>0){i++;continue;}\n    // Semicolon comments (rest of line)\n    if(ch===';'){\n      const nl=pgnText.indexOf('\\n',i);\n      if(nl>=0){i=nl+1;continue;}else{break;}\n    }\n    // NAGs\n    if(ch==='$'){\n      _nagSticky.lastIndex=i;\n      const nagM=_nagSticky.exec(pgnText);\n      if(nagM){i+=nagM[0].length;continue;}\n    }\n    // Move numbers (e.g., 1., 2..., 12.)\n    _numSticky.lastIndex=i;\n    const numM=_numSticky.exec(pgnText);\n    if(numM){i+=numM[0].length;continue;}\n    // Whitespace\n    if(/\\s/.test(ch)){i++;continue;}\n    // Result tokens\n    _resSticky.lastIndex=i;\n    const resM=_resSticky.exec(pgnText);\n    if(resM){i+=resM[0].length;continue;}\n    // SAN move token: read non-whitespace, non-delimiter chars\n    _tokSticky.lastIndex=i;\n    const tokM=_tokSticky.exec(pgnText);\n    if(!tokM){i++;continue;}\n    const tok=tokM[0];\n    const tokEnd=i+tok.length;\n    // Validate as SAN: must contain at least one letter (e4, Nf3, O-O, etc.)\n    const cleanTok=tok.replace(/[!?+#]+$/g,'');\n    if(!/[A-Za-z]/.test(cleanTok)){i=tokEnd;continue;}\n    // Count this as a mainline move\n    mainCount++;\n    // Find the end of this move's \"block\" \u2014 include any immediately following\n    // {...} comment and/or $N NAG (skipping whitespace between them).\n    let blockEnd=tokEnd;\n    let j=blockEnd;\n    while(j<len){\n      while(j<len&&/\\s/.test(pgnText[j]))j++;\n      if(j>=len)break;\n      if(pgnText[j]==='{'){\n        const close=pgnText.indexOf('}',j);\n        if(close>=0){blockEnd=close+1;j=blockEnd;continue;}else{blockEnd=len;break;}\n      }\n      _nagSticky.lastIndex=j;\n      const nagM2=_nagSticky.exec(pgnText);\n      if(nagM2){blockEnd=j+nagM2[0].length;j=blockEnd;continue;}\n      break;\n    }\n    lastMoveEnd=blockEnd;\n    if(mainCount>=moveCount){\n      return pgnText.slice(0,lastMoveEnd);\n    }\n    i=blockEnd;\n  }\n  return pgnText;\n}";
const tb=read('src/main/assets/chess.src/tablebase.js');
const statsSrc=read('src/main/assets/stats.html');
check(tb.includes('v1.2.4 round-186 (M-1)')&&tb.includes('_findClose')&&tb.includes('_findNl')&&tb.includes('_quoteExhausted'),
  'P01 tablebase _pgnGameResult carries the round-186 monotonic scan caches');
check(statsSrc.includes('v1.2.4 round-186 (M-1)')&&statsSrc.includes('let noTagClose=false;')
  &&statsSrc.includes('&&!noTagClose')&&(statsSrc.match(/noTagClose=true/g)||[]).length>=2,
  'P02 stats _slicePGNAtMove carries the noTagClose exhaustion flag');
check(statsSrc.includes('v1.2.4 round-186b (M-1)')&&statsSrc.includes('let _tagIdx=null')
  &&statsSrc.includes('_buildTagIdx')&&statsSrc.includes('_findTagClose')
  &&statsSrc.includes('new Uint8Array(len+1)')&&statsSrc.includes('new Int32Array(n0)'),
  'P19 stats _slicePGNAtMove carries the round-186b lazy quote-parity tag index');

const sb=H.makeSandbox();H.loadProductionBundle(sb);
const run=c=>H.run(sb,c);
const oldCtx={};vm.createContext(oldCtx);
vm.runInContext(H.run(sb,'_pgnHeaderTags.toString()')+'\nconst _pgnGameResult='+OLD_GAME_RESULT_SRC+';\nglobalThis.oldGameResult=_pgnGameResult;',oldCtx);
function oldGame(s){return oldCtx.oldGameResult(s);}
function newGame(s){return JSON.parse(run('JSON.stringify(_pgnGameResult('+JSON.stringify(s)+'))'));}
function looksParseable(s){return run('_pgnLooksParseable('+JSON.stringify(s)+')');}

// ---- looksParseable must stay true on the trigger (no prefilter cheat) ----
{
  const sizes=[96*1024,768*1024,4*1024*1024];
  let all=true;
  for(const n of sizes){if(!looksParseable(trigger(n).s))all=false;}
  check(all,'P03 _pgnLooksParseable still accepts the [A  trigger at 96KB/768KB/4MB');
}
// ---- fixed semantic oracle corpus (old implementation vs production bundle) ----
{
  const corpus=[
    ['plain-body-result','1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 1-0'],
    ['valid-tags-result','[Event "Test"]\n[Result "1-0"]\n\n1. e4 e5 2. Nf3 1-0'],
    ['result-tag-only','[Result "0-1"]\n1. e4 e5 *'],
    ['bracket-inside-quoted-value','[Event "a]b"]\n1. e4 {c} e5 1/2-1/2'],
    ['escaped-quote-in-tag','[Event "a\\"b]c"]\n1. e4 e5 0-1'],
    ['unclosed-bracket-after-quote','[A "x" 1. e4'],
    ['unclosed-bracket-with-brace','[A "x]y"] 1. e4 {comment [Result "1-0"]} *'],
    ['unclosed-quote-multi-tag','[A "x [B "y] 1. e4'],
    ['unclosed-quote-escaped-tail','[A "x\\'],
    ['newline-terminated-tag','[A x\n1. e4'],
    ['space-terminated-tag-without-close','[A x y 1. e4 e5 1-0'],
    ['unquoted-tag','[A x] 1. e4 e5 1-0'],
    ['nested-comments-variations','e4 {c {nested} } (1. d4 (1... d5)) e5 ; line\n 1-0'],
    ['result-inside-variation','e4 (1. d4 [Result "0-1"]) e5 0-1'],
    ['spaced-terminal','1. e4 e5 1 - 0'],
    ['spaced-draw','1. e4 e5 1/2 - 1/2'],
    ['repeated-trigger-4','e4 [A [A [A [A 1-0'],
    ['repeated-quote-trigger','e4 [A " [A " [A " 1-0'],
    ['tag-name-without-space-control','e4 [A[A[A[A 1-0'],
    ['bracket-literal-body','1. e4 {[Result "1-0"]} e5 *'],
  ];
  const bad=[];
  for(const [label,s] of corpus){
    const a=oldGame(s),b=newGame(s);
    if(a!==b)bad.push({label,old:a,now:b});
  }
  check(bad.length===0,'P04 fixed corpus: new _pgnGameResult matches the old scanner on '+corpus.length+' edge cases',bad);
  // 800 deterministic pseudo-random malformed inputs; same oracle.
  const alpha=['[',']','"','\\','\n','A',' ','1','-','0','/','{','}','(',')',';','2','x','*'];
  let seed=0x18618618;const rnd=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
  let fuzzBad=0;
  for(let t=0;t<800;t++){
    const len=1+Math.floor(rnd()*70);let s='';
    for(let i=0;i<len;i++)s+=alpha[Math.floor(rnd()*alpha.length)];
    if(oldGame(s)!==newGame(s)){fuzzBad++;break;}
  }
  check(fuzzBad===0,'P05 800-case deterministic malformed-PGN fuzz matches the old scanner');
}
// ---- production bundle performance: linear scaling + 4 MB bound ----
{
  const sizes=[96,192,384,768,1536].map(k=>k*1024);
  timeMs(()=>newGame(trigger(96*1024).s)); // warm-up
  const med=[];
  for(const n of sizes){
    const s=trigger(n).s;
    const samples=[];for(let i=0;i<5;i++)samples.push(timeMs(()=>newGame(s)));
    const m=median(samples);med.push(m);
    console.log('M1 gameResult '+Math.round(n/1024)+'KB median='+m.toFixed(2)+'ms samples='+samples.map(x=>x.toFixed(1)).join(','));
  }
  const ratios=[];for(let i=1;i<med.length;i++)ratios.push(med[i]/med[i-1]);
  check(ratios.every(r=>r<=3.5),'P06 _pgnGameResult 96KB..1536KB adjacent doubling ratios stay <=3.5x',ratios.map(r=>Number(r.toFixed(2))));
  const big=trigger(4*1024*1024).s;
  const bsample=[];for(let i=0;i<5;i++)bsample.push(timeMs(()=>newGame(big)));
  const bm=median(bsample);
  console.log('M1 gameResult 4MB median='+bm.toFixed(2)+'ms samples='+bsample.map(x=>x.toFixed(1)).join(','));
  check(bm<3000,'P07 4MB _pgnGameResult median < 3000ms in host Node (old baseline ~31.46s)',bm);
  // _parsePGNText calls _pgnGameResult; check it scales linearly too.
  timeMs(()=>run('_parsePGNText('+JSON.stringify(trigger(96*1024).s)+')'));
  const pmed=[];
  for(const n of [96,192,384,768,1536]){
    const s=trigger(n*1024).s;
    timeMs(()=>run('_parsePGNText('+JSON.stringify(s)+')')); // warm-up; best-of-9 filters scheduler/GC jitter, 3.5x threshold unchanged
    const samples=[];for(let i=0;i<9;i++)samples.push(timeMs(()=>run('_parsePGNText('+JSON.stringify(s)+')')));
    const m=Math.min(...samples);pmed.push(m);
    console.log('M1 parsePGNText '+n+'KB best='+m.toFixed(2)+'ms samples='+samples.map(x=>x.toFixed(1)).join(','));
  }
  const pratios=[];for(let i=1;i<pmed.length;i++)pratios.push(pmed[i]/pmed[i-1]);
  check(pratios.every(r=>r<=3.5),'P08 _parsePGNText 96KB..1536KB adjacent doubling ratios stay <=3.5x',pratios.map(r=>Number(r.toFixed(2))));
}
// ---- control group and unclosed-quote variant ----
{
  const c96=trigger(96*1024,'[A').s;
  const a=oldGame(c96),b=newGame(c96);
  check(a===b,'P09 no-space [A control output still equals the old scanner at 96KB');
  timeMs(()=>newGame(c96));
  const c768=trigger(768*1024,'[A').s;
  const cm=median([0,1,2].map(()=>timeMs(()=>newGame(c768))));
  console.log('M1 control [A 768KB median='+cm.toFixed(2)+'ms');
  check(cm<500,'P10 no-space [A 768KB control stays fast (<500ms)',cm);
  for(const pat of ['[A "','[A "\\']){
    timeMs(()=>newGame(trigger(96*1024,pat).s));
    const med=[];for(const n of [96,192,384,768]){
      const s=trigger(n*1024,pat).s;
      med.push(median([0,1,2].map(()=>timeMs(()=>newGame(s)))));
    }
    const ratios=[];for(let i=1;i<med.length;i++)ratios.push(med[i]/med[i-1]);
    check(ratios.every(r=>r<=3.5),'P11 quote variant '+JSON.stringify(pat)+' 96KB..768KB stays linear (<=3.5x)',{med:med.map(x=>Number(x.toFixed(1))),ratios:ratios.map(r=>Number(r.toFixed(2)))});
  }
}

// ---- stats.html:_slicePGNAtMove ----
function extractStatsSlice(src){
  // round-196: _slicePGNAtMove is hoisted to top level (2-space nested fallback kept for older baselines).
  const topMarker='function _slicePGNAtMove(pgnText, moveCount){';
  let a=src.indexOf('\n'+topMarker);
  const isTop=a>=0;
  if(isTop)a+=1;
  if(!isTop)a=src.indexOf('  '+topMarker);
  if(a<0)return '';
  const open=src.indexOf('{',a);
  // round-197 (R197-07): skip // line and /* */ block comments before testing quotes
  // so an unmatched apostrophe/quote inside a comment cannot swallow later code.
  let depth=0,quote=null,line=false,block=false,esc=false,endPos=-1;
  for(let p=open;p<src.length;p++){
    const c=src[p],n=src[p+1];
    if(line){if(c==='\n')line=false;continue;}
    if(block){if(c==='*'&&n==='/'){block=false;p++;}continue;}
    if(quote){if(esc)esc=false;else if(c==='\\')esc=true;else if(c===quote)quote=null;continue;}
    if(c==='/'&&n==='/'){line=true;p++;continue;}
    if(c==='/'&&n==='*'){block=true;p++;continue;}
    if(c==='\''||c==='"'||c==='`'){quote=c;continue;}
    if(c==='{')depth++;
    else if(c==='}'){depth--;if(depth===0){endPos=p+1;break;}}
  }
  if(endPos<0)return '';
  const sliceSrc=src.slice(a,endPos);
  return isTop?sliceSrc:sliceSrc.split('\n').map(line=>line.startsWith('  ')?line.slice(2):line).join('\n');
}
function loadSlice(code){const ctx={};vm.createContext(ctx);vm.runInContext(code+';globalThis.slicePGN=_slicePGNAtMove;',ctx);return ctx.slicePGN;}
{
  const newSliceSrc=extractStatsSlice(statsSrc);
  check(newSliceSrc.length>500,'P12 production stats.html exposes _slicePGNAtMove for extraction',newSliceSrc.length);
  const newSlice=loadSlice(newSliceSrc);
  const oldSlice=loadSlice(OLD_SLICE_SRC);
  const normal=[
    '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 1-0',
    '[Event "Test"]\n[Result "1-0"]\n\n1. e4 {comment} e5 $1 2. Nf3 1-0',
    '[Event "a]b"]\n1. e4 e5 (1. d4 d5) 2. Nf3 1/2-1/2',
    '[A "foo ] [B x] 1. e4 e5 2. Nf3',
    '[A "foo [B x] y"] 1. e4 e5 2. Nf3',
    '[bad [B x] 1. e4 e5',
  ];
  let diff=0;
  for(const s of normal)for(const n of [0,1,2,3,4,1e9])if(oldSlice(s,n)!==newSlice(s,n))diff++;
  check(diff===0,'P13 _slicePGNAtMove output matches the old implementation on normal and malformed slices',diff);

  const bytes=96*1024;const {s:trig}=trigger(bytes,'[A ');
  // warm up both size and JIT
  for(let i=0;i<2;i++)newSlice(trig,1e9);
  const med=[];
  for(const kb of [12,24,48,96]){
    const {s}=trigger(kb*1024,'[A ');
    const samples=[];for(let i=0;i<5;i++)samples.push(timeMs(()=>{for(let j=0;j<5;j++)newSlice(s,1e9);})/5);
    const m=median(samples);med.push(m);
    console.log('M1 stats.slice '+kb+'KB median='+m.toFixed(3)+'ms');
  }
  const ratios=[];for(let i=1;i<med.length;i++)ratios.push(med[i]/med[i-1]);
  check(ratios.every(r=>r<=3.5),'P14 stats _slicePGNAtMove 12KB..96KB adjacent doubling ratios stay <=3.5x',ratios.map(r=>Number(r.toFixed(2))));
  const s96=trigger(96*1024,'[A ').s;
  const m96=median([0,1,2].map(()=>timeMs(()=>newSlice(s96,1e9))));
  console.log('M1 stats.slice 96KB single median='+m96.toFixed(2)+'ms');
  check(m96<500,'P15 stats 96KB _slicePGNAtMove median < 500ms (old baseline ~3.66s)',m96);
  // control no-space + quote variant should stay fast and equal old
  const ctl=trigger(96*1024,'[A').s;
  check(oldSlice(ctl,1e9)===newSlice(ctl,1e9),'P16 stats no-space [A 96KB control output equals old');
  const ctlMs=median([0,1,2].map(()=>timeMs(()=>newSlice(ctl,1e9))));
  check(ctlMs<500,'P17 stats no-space [A 96KB control stays fast',ctlMs);
  const q=trigger(96*1024,'[A "').s;
  const qOld=oldSlice(q,1e9),qNew=newSlice(q,1e9);
  check(qOld===qNew,'P18 stats quote variant output equals old') ;

  // round-186b: quoted malformed tags that actually re-enter the tag branch.
  // A later tag can legitimately close a ']' that the first tag saw while inQ=true
  // (old per-start quote parity), so output equivalence is checked before timing.
  const quoteSemantics=[
    '[A " [B ! ] 1. e4',
    '[A " [B ! ] [C "] [D ! ] 1. e4',
    '[A "x] [B "] [C ] e5',
    '[A "x" [B ] 1. e4 e5',
    '[A " [B " [C " [D ] 1-0',
    'e4 [A " [A " [A " 1-0',
    '[A "x\\ [B ] 1. e4',
  ];
  let quoteDiff=0;
  for(const s of quoteSemantics)for(const n of [0,1,2,3,4,1e9])if(oldSlice(s,n)!==newSlice(s,n))quoteDiff++;
  check(quoteDiff===0,'P20 _slicePGNAtMove quote-state corpus matches old scanner across moveCounts',quoteDiff);
  // Deterministic malformed fuzz (1200 cases); each sample uses a varying moveCount.
  let sliceSeed=0x186b186b;const sliceRnd=()=>{sliceSeed=(Math.imul(sliceSeed,1664525)+1013904223)>>>0;return sliceSeed/4294967296;};
  const sliceAlpha=['[',']','"','\\','A','B',' ','!','1','-','0','/','{','}','(',')',';','e4','%','\n'];
  let sliceFuzzBad=0;
  for(let t=0;t<1200;t++){
    const slen=1+Math.floor(sliceRnd()*90);let s='';
    for(let k=0;k<slen;k++)s+=sliceAlpha[Math.floor(sliceRnd()*sliceAlpha.length)];
    const n=[1e9,1,2,3,4][t%5];
    if(oldSlice(s,n)!==newSlice(s,n)){sliceFuzzBad++;break;}
  }
  check(sliceFuzzBad===0,'P21 1200-case deterministic malformed-PGN fuzz matches old _slicePGNAtMove');
  for(const [idx,pat] of ['[A " ','[A "\\ '].entries()){
    // output equality on a small seed avoids paying the old implementation's quadratic time at 96KB
    const seed=trigger(12*1024,pat).s;
    const eq=oldSlice(seed,1e9)===newSlice(seed,1e9);
    const med=[];
    for(const kb of [12,24,48,96]){
      const s=trigger(kb*1024,pat).s;
      for(let w=0;w<2;w++)newSlice(s,1e9);
      const samples=[];for(let i=0;i<5;i++)samples.push(timeMs(()=>newSlice(s,1e9)));
      med.push(median(samples));
      console.log('M1 stats quoted '+JSON.stringify(pat)+' '+kb+'KB median='+med[med.length-1].toFixed(3)+'ms');
    }
    const ratios=[];for(let i=1;i<med.length;i++)ratios.push(med[i]/med[i-1]);
    const tag='P'+(22+idx*2);
    check(eq&&ratios.every(r=>r<=3.5),tag+' stats quoted '+JSON.stringify(pat)+' 12KB..96KB linear (<=3.5x) and output equals old',
      {eq,med:med.map(x=>Number(x.toFixed(2))),ratios:ratios.map(r=>Number(r.toFixed(2)))});
    const s96=trigger(96*1024,pat).s;
    const m96=median([0,1,2].map(()=>timeMs(()=>newSlice(s96,1e9))));
    check(m96<500,tag.replace(/^P(\d+)$/,(_,n)=>'P'+(Number(n)+1))+' stats quoted '+JSON.stringify(pat)+' 96KB median < 500ms',m96);
  }
}
// ---- v1.2.5 round-194: standalone SAN suffix tokens must not consume a ply ----
{
  const parseNotes = pgn => JSON.parse(run('JSON.stringify((function(){const p=_parsePGN('+JSON.stringify(pgn)+');return p?p.moves.map(m=>m.notation):null;})())'));
  const detached = parseNotes('1. e4 e5 + 2. Nf3 *');
  check(Array.isArray(detached)&&detached.length===3&&detached[0]==='e4'&&detached[1]==='e5'&&detached[2]==='Nf3',
    'P26 a standalone "+" token consumes no ply and does not drop/corrupt following moves',detached);
  const mixed = parseNotes('1. e4 e5 2. Nf3 +!? Nc6 *');
  check(Array.isArray(mixed)&&mixed.length===4&&mixed[3]==='Nc6',
    'P27 a standalone mixed suffix run (+!?) keeps the following move',mixed);
  const attached = parseNotes('1. e4+ e5 2. Nf3 *');
  check(Array.isArray(attached)&&attached.length===3&&attached[0]==='e4'&&attached[2]==='Nf3',
    'P28 attached check suffixes still parse normally (negative control)',attached);
}
// round-197 (R197-07): extractor stops at _slicePGNAtMove and ignores comment quotes
{
  const realSlice=extractStatsSlice(statsSrc);
  check(realSlice.length>500&&realSlice.indexOf('function renderStats')<0&&realSlice.trim().endsWith('}')&&!realSlice.includes('function _rsOpening'),
    'P29 R197-07 extractStatsSlice stops at _slicePGNAtMove without trailing functions',{len:realSlice.length});
  const fakeSrc='\nfunction _slicePGNAtMove(pgnText, moveCount){\n  // has \' and " and /* unbalanced quote "\' */\n  if(pgnText){return pgnText;}\n}\nfunction afterTarget(){return 42;}\n';
  const fakeSlice=extractStatsSlice(fakeSrc);
  check(fakeSlice.includes('return pgnText;')&&fakeSlice.indexOf('afterTarget')<0&&fakeSlice.trim().endsWith('}')&&loadSlice(fakeSlice)('abc',1)==='abc',
    'P30 R197-07 extractor ignores unpaired quotes inside line and block comments');
}
console.log('round186-pgn-linear: passed='+passed+' total='+(passed+failed));
if(failed)process.exitCode=1;
