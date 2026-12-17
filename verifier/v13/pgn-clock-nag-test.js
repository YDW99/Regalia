#!/usr/bin/env node
// Copyright (C) 2026 Regalia
//
// AI-GEN: AI assisted
// This code has been AI-assisted and has been reviewed for AGPL v3 compliance.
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

/* v1.2.4 round-112 (WORK-02 + O-09) -- the [%clk] resolution contract and
 * the NAG range contract.
 *
 * WORK-02: the nested ternary that resolved the [%clk] value of a move
 *   record became a named helper (_resolveClkSec) with an explicit
 *   contract. The behaviour must NOT change:
 *     - a numeric clockSec wins (including the numeric 0 -- the player
 *       just flagged);
 *     - a legacy record without clockSec only falls back to the live
 *       clock for the LAST move;
 *     - every other legacy record is exported without a [%clk] tag;
 *     - untimed games are not affected at all.
 *
 * O-09: formatNagToken() accepts the STANDARD range (0..139) for
 *   numeric input but keeps the EXTENSION range for text input (so
 *   PGNs written by other tools still import). Both behaviours are
 *   pinned here.
 *
 * The gate runs against the PRODUCTION BUNDLE (see bundle-harness.js).
 */
'use strict';
const H=require('./bundle-harness.js');

const {sandbox,notes}=H.loadProductionBundle();
notes.forEach(n=>H.note(n));
const R=(code)=>H.run(sandbox,code);

function inBundle(parts){
 try{
  return R('(function(){'+parts.join('')+'})()');
 }catch(e){
  return {__error:(e&&e.message)||String(e)};
 }
}
const ok=(res)=>!!res&&!res.__error;

// ------------------------------------------------------------- WORK-02
const helper=inBundle([
 'const W=100,B=200;',
 'return {',
 ' own:_resolveClkSec({clockSec:42},0,3,"white",W,B),',
 ' zero:_resolveClkSec({clockSec:0},0,3,"white",W,B),',
 ' ownZero:_resolveClkSec({clockSec:0},0,3,"black",W,B),',
 ' legacyFirst:_resolveClkSec({},0,3,"white",W,B),',
 ' legacyMiddle:_resolveClkSec({},1,3,"black",W,B),',
 ' legacyLastWhite:_resolveClkSec({},2,3,"white",W,B),',
 ' legacyLastBlack:_resolveClkSec({},2,3,"black",W,B),',
 ' nullClockSec:_resolveClkSec({clockSec:null},2,3,"white",W,B),',
 ' stringClockSec:_resolveClkSec({clockSec:"42"},0,3,"white",W,B)',
 '};',
]);
console.log('resolveClkSec probe: '+JSON.stringify(helper));
H.check(ok(helper),'the _resolveClkSec probe ran without an error'+(helper.__error?(' ('+helper.__error+')'):''));
H.check(ok(helper)&&helper.own===42,'a numeric clockSec wins over the fallback');
H.check(ok(helper)&&helper.zero===0,'the numeric 0 clockSec is kept (the player just flagged)');
H.check(ok(helper)&&helper.ownZero===0,'the numeric 0 clockSec is kept for Black as well');
H.check(ok(helper)&&helper.legacyFirst===null,'a legacy record that is not the last move gets no [%clk]');
H.check(ok(helper)&&helper.legacyMiddle===null,'a legacy record in the middle gets no [%clk]');
H.check(ok(helper)&&helper.legacyLastWhite===100,'the last legacy record falls back to the white clock');
H.check(ok(helper)&&helper.legacyLastBlack===200,'the last legacy record falls back to the black clock');
H.check(ok(helper)&&helper.nullClockSec===100,'a null clockSec is treated as missing (the last move still falls back)');
H.check(ok(helper)&&helper.stringClockSec===null,'a non-numeric clockSec is treated as missing');

// End to end: the exported PGN of a TIMED game.
const timed=inBundle([
 'moveRecords=[{notation:"e4",clockSec:100},{notation:"e5"},{notation:"Nf3"}];',
 'gameClocks={white:{remainingSec:300},black:{remainingSec:280}};',
 'const pgn=_buildPGNString(false,false);',
 'const tags=pgn.split("[%clk").slice(1).map(t=>"[%clk"+t.split("]")[0]+"]");',
 'return {pgn:pgn,clkTags:tags,clkCount:tags.length};',
]);
console.log('timed PGN probe: '+JSON.stringify(timed));
H.check(ok(timed),'the timed PGN probe ran without an error'+(timed.__error?(' ('+timed.__error+')'):''));
H.check(ok(timed)&&timed.clkCount===2,'the timed game exports exactly 2 [%clk] tags (move 1 and the last move), not 3');
H.check(ok(timed)&&timed.clkTags[0]==='[%clk 0:01:40]','the first move exports its own [%clk 0:01:40]');
H.check(ok(timed)&&timed.clkTags[1]==='[%clk 0:05:00]','the last (legacy) move falls back to the white clock [%clk 0:05:00]');

// End to end: an UNTIMED game must not gain any [%clk] tag.
const untimed=inBundle([
 'moveRecords=[{notation:"e4",time:"12.5"},{notation:"e5",time:"13.5"}];',
 'gameClocks=null;',
 'const pgn=_buildPGNString(false,false);',
 'const tags=pgn.split("[%clk").slice(1).map(t=>"[%clk"+t.split("]")[0]+"]");',
 'const emt=pgn.split("[%emt").slice(1).map(t=>"[%emt"+t.split("]")[0]+"]");',
 'return {pgn:pgn,clkTags:tags,clkCount:tags.length,emtTags:emt,emtCount:emt.length};',
]);
console.log('untimed PGN probe: '+JSON.stringify(untimed));
H.check(ok(untimed),'the untimed PGN probe ran without an error'+(untimed.__error?(' ('+untimed.__error+')'):''));
H.check(ok(untimed)&&untimed.clkCount===0,'an untimed game exports no [%clk] tag');
H.check(ok(untimed)&&untimed.emtCount===2,'an untimed game still exports the [%emt] tags');

// --------------------------------------------------------------- O-09
const nag=inBundle([
 'return {',
 ' n1:formatNagToken(1),n139:formatNagToken(139),n140:formatNagToken(140),nNeg:formatNagToken(-1),nZero:formatNagToken(0),',
 ' s1:formatNagToken("$1"),s139:formatNagToken("$139"),s140:formatNagToken("$140"),s999:formatNagToken("$999"),',
 ' sym:formatNagToken("!!"),sym2:formatNagToken("?!"),bogus:formatNagToken("nope"),bad:formatNagToken("$x"),',
 ' obj:formatNagToken({}),undef:formatNagToken(undefined)',
 '};',
]);
console.log('NAG probe: '+JSON.stringify(nag));
H.check(ok(nag),'the NAG probe ran without an error'+(nag.__error?(' ('+nag.__error+')'):''));
H.check(ok(nag)&&nag.n1==='$1','the numeric NAG 1 becomes $1');
H.check(ok(nag)&&nag.n139==='$139','the numeric NAG 139 (the last standard NAG) becomes $139');
H.check(ok(nag)&&nag.n140==='','the numeric NAG 140 is rejected (the standard range ends at 139)');
H.check(ok(nag)&&nag.nNeg==='','a negative numeric NAG is rejected');
H.check(ok(nag)&&nag.nZero==='','the numeric NAG 0 is rejected by the existing empty check (unchanged)');
H.check(ok(nag)&&nag.s1==='$1','the text NAG $1 is kept');
H.check(ok(nag)&&nag.s139==='$139','the text NAG $139 is kept');
H.check(ok(nag)&&nag.s140==='$140','the EXTENSION text NAG $140 is kept -- the extension support must not be dropped');
H.check(ok(nag)&&nag.s999==='$999','the EXTENSION text NAG $999 is kept');
H.check(ok(nag)&&nag.sym==='$3','the symbolic NAG !! is converted to $3');
H.check(ok(nag)&&nag.sym2==='$6','the symbolic NAG ?! is converted to $6');
H.check(ok(nag)&&nag.bogus==='','an unknown symbolic NAG is dropped');
H.check(ok(nag)&&nag.bad==='','a malformed $ token is dropped');
H.check(ok(nag)&&nag.obj===''&&nag.undef==='','a non-number/non-string NAG is dropped');


// ------------------------------------------------- round-163 (A1 + C2-4)
// A1: formatCalTag() filters a BLUE arrow only when the same directed pair is
// already drawn by a non-blue arrow; duplicates of an identical arrow keep the
// first occurrence; the input arrays are never mutated and %csl is untouched.
const a1=inBundle([
 'const mk=(c,f,t)=>({color:c,from:f,to:t});',
 'const out=(arr)=>formatCalTag(arr);',
 'const one=_filterDuplicateBlueArrows([mk("Y","f6","d8"),mk("B","f6","d8")]);',
 'const two=_filterDuplicateBlueArrows([mk("B","f6","d8"),mk("Y","f6","d8")]);',
 'const three=_filterDuplicateBlueArrows([mk("Y","f6","d8"),mk("B","f6","d8"),mk("B","f6","f7")]);',
 'const red=_filterDuplicateBlueArrows([mk("R","f2","e1"),mk("B","f2","e1")]);',
 'const green=_filterDuplicateBlueArrows([mk("G","f2","e1"),mk("B","f2","e1")]);',
 'const dir=_filterDuplicateBlueArrows([mk("Y","f6","d8"),mk("B","d8","f6")]);',
 'const dup=_filterDuplicateBlueArrows([mk("B","f6","d8"),mk("B","f6","d8")]);',
 'const both=_filterDuplicateBlueArrows([mk("B","f6","d8"),mk("B","f6","f7")]);',
 'const yr=_filterDuplicateBlueArrows([mk("Y","f6","d8"),mk("R","f6","d8"),mk("B","f6","d8")]);',
 'const illegal=_filterDuplicateBlueArrows([mk("X","f6","d8"),mk("B","z9","d8"),mk("B","f6","f6"),mk("B","f6","d8")]);',
 'const src=[mk("Y","f6","d8"),mk("B","f6","d8")];const srcSnap=JSON.stringify(src);const filtered=_filterDuplicateBlueArrows(src);',
 'const cache={0:src};const cacheSnap=JSON.stringify(cache);',
 'const csl=formatCslTag([{color:"G",square:"f6"},{color:"R",square:"d8"},{color:"B",square:"f6"}]);',
 'return {',
 '  one:one.map(a=>a.color+a.from+a.to).join(","),',
 '  two:two.map(a=>a.color+a.from+a.to).join(","),',
 '  three:three.map(a=>a.color+a.from+a.to).join(","),',
 '  red:red.map(a=>a.color+a.from+a.to).join(","),',
 '  green:green.map(a=>a.color+a.from+a.to).join(","),',
 '  dir:dir.map(a=>a.color+a.from+a.to).join(","),',
 '  dup:dup.map(a=>a.color+a.from+a.to).join(","),',
 '  both:both.map(a=>a.color+a.from+a.to).join(","),',
 '  yr:yr.map(a=>a.color+a.from+a.to).join(","),',
 '  illegal:illegal.map(a=>a.color+a.from+a.to).join(","),',
 '  mutated:JSON.stringify(src)!==srcSnap||JSON.stringify(cache)!==cacheSnap||filtered.length!==1,',
 '  calEmpty:formatCalTag([]),csl:csl,cslRed:formatCslTag([{color:"R",square:"f6"}])',
 '};'
]);
console.log('A1 cal probe: '+JSON.stringify(a1));
H.check(ok(a1),'A1 the cal formatting probe ran without an error'+(a1.__error?(' ('+a1.__error+')'):''));
H.check(ok(a1)&&a1.one==='Yf6d8','A1 Yf6d8,Bf6d8 exports only Yf6d8');
H.check(ok(a1)&&a1.two==='Yf6d8','A1 Bf6d8,Yf6d8 is order-independent and exports only Yf6d8');
H.check(ok(a1)&&a1.three==='Yf6d8,Bf6f7','A1 Yf6d8,Bf6d8,Bf6f7 keeps the unrelated blue arrow');
H.check(ok(a1)&&a1.red==='Rf2e1'&&a1.green==='Gf2e1','A1 red/green arrows suppress the same directed blue arrow');
H.check(ok(a1)&&a1.dir==='Yf6d8,Bd8f6','A1 the opposite directed blue arrow is kept (direction sensitive)');
H.check(ok(a1)&&a1.dup==='Bf6d8'&&a1.both==='Bf6d8,Bf6f7','A1 identical arrows keep only the first occurrence');
H.check(ok(a1)&&a1.yr==='Yf6d8,Rf6d8','A1 two non-blue arrows on the same pair both survive, blue is dropped');
H.check(ok(a1)&&a1.illegal==='Bf6d8','A1 illegal color/square/zero-length arrows are still discarded');
H.check(ok(a1)&&a1.mutated===false&&a1.calEmpty==='','A1 the filter is pure and an empty arrow list still exports empty');
H.check(ok(a1)&&a1.csl==='[%csl Gf6,Rd8,Bf6]'&&a1.cslRed==='[%csl Rf6]','A1 %csl formatting is unchanged');

// Uploaded-PGN shape: both annotations carry Yf6d8 + Bf6d8 (plus other blue
// arrows). Export must drop only Bf6d8 and keep Yf6d8, %csl untouched, and a
// second export must be byte-identical.
const roundtrip=inBundle([
 'const pgn=\'[Event "A1"]\\n\\n1. e4 {[%cal Yd8f6,Yg7f6,Yf6d8,Bf6d8,Bf6f7,Bf6g7,Bf6c6][%csl Gf6,Rd8]} e5 {[%cal Rf2e1,Ge1d2,Ge1e2,Ge1f2,Ge1d1,Yd8f6,Yf6d8,Yg7f6,Bf6d8,Bf6f7,Bf6g7,Bf6c6][%csl Rf2]} 2. Nf3 *\';',
 'const imported=importPGN(pgn);',
 // round-167 (K81): an export that deleted a blue arrow IN PLACE would still make the
 //   second export identical, so snapshot the live cache before and after each export.
 'const snap=function(){const a=[];_visualAnnotationsCache.forEach(function(v,k){',
 '  a.push(String(k)+":"+v.csl.map(x=>x.color+x.square).join(",")+"|"+v.cal.map(x=>x.color+x.from+x.to).join(",")+"|"+v.imported);});',
 '  return a.join(";");};',
 'const snap0=snap();',
 'const out1=_buildPGNString(false,true);',
 'const snap1=snap();',
 'const out2=_buildPGNString(false,true);',
 'const snap2=snap();',
 'return {imported:imported,out1:out1,out2:out2,snap0:snap0,snap1:snap1,snap2:snap2,',
 '  cal1:(out1.match(/\\[%cal [^\\]]*\\]/g)||[]),',
 '  csl1:(out1.match(/\\[%csl [^\\]]*\\]/g)||[]) };'
]);
console.log('A1 import/export probe: '+JSON.stringify(roundtrip&&{imported:roundtrip.imported,cal1:roundtrip.cal1,csl1:roundtrip.csl1}).slice(0,1000));
H.check(ok(roundtrip)&&roundtrip.imported===true,'A1 the annotated PGN imports successfully'+(roundtrip.__error?(' ('+roundtrip.__error+')'):''));
H.check(ok(roundtrip)&&roundtrip.cal1.length===2,'A1 the re-export still has both move annotations');
H.check(ok(roundtrip)&&roundtrip.cal1[0]==='[%cal Yd8f6,Yg7f6,Yf6d8,Bf6f7,Bf6g7,Bf6c6]','A1 move 1 drops exactly Bf6d8 and keeps Yf6d8 and the other blue arrows',roundtrip&&roundtrip.cal1&&roundtrip.cal1[0]);
H.check(ok(roundtrip)&&roundtrip.cal1[1]==='[%cal Rf2e1,Ge1d2,Ge1e2,Ge1f2,Ge1d1,Yd8f6,Yf6d8,Yg7f6,Bf6f7,Bf6g7,Bf6c6]','A1 move 2 drops exactly Bf6d8 and keeps order',roundtrip&&roundtrip.cal1&&roundtrip.cal1[1]);
H.check(ok(roundtrip)&&roundtrip.csl1[0]==='[%csl Gf6,Rd8]'&&roundtrip.csl1[1]==='[%csl Rf2]','A1 %csl annotations are unchanged',roundtrip&&roundtrip.csl1);
H.check(ok(roundtrip)&&roundtrip.out1===roundtrip.out2,'A1 re-exporting the filtered PGN is idempotent');
H.check(ok(roundtrip)&&roundtrip.snap0===roundtrip.snap2&&roundtrip.snap0===roundtrip.snap1&&roundtrip.snap0.indexOf('Bf6d8')>=0&&roundtrip.snap0.indexOf('Yf6d8')>=0,
 'A1 exporting twice leaves the live annotation cache byte-identical (the filtered blue arrow is not deleted in place)');

// C2-4: numeric NAGs must be integers; existing ranges/text stay unchanged.
const nagint=inBundle([
 'return {frac:formatNagToken(1.5),nan:formatNagToken(NaN),inf:formatNagToken(Infinity),ninf:formatNagToken(-Infinity),str:formatNagToken("x"),bool:formatNagToken(true),n139:formatNagToken(139)};'
]);
console.log('NAG integer probe: '+JSON.stringify(nagint));
H.check(ok(nagint)&&nagint.frac===''&&nagint.nan===''&&nagint.inf===''&&nagint.ninf===''&&nagint.str===''&&nagint.bool===''&&nagint.n139==='$139','C2-4 non-integer / NaN / Infinity / non-number NAGs fall back safely while 139 still exports $139');

H.summary('pgn-clock-nag');
process.stdout.write('',()=>process.exit(process.exitCode||0));