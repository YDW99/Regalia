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

H.summary('pgn-clock-nag');
process.stdout.write('',()=>process.exit(process.exitCode||0));