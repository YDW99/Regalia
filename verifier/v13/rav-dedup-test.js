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

/* v1.2.4 round-87 (T-27, work package B) — the variation de-duplication.
 *
 * The identity of a variation line is its FINAL RAV TEXT. `group` is a
 * provenance marker, not part of the identity: a route imported as 'pgn' and
 * the same route derived by the engine as 'multipv' denote the SAME line and
 * must be emitted once.
 *
 * The guardrail pins:
 *   - the same RAV text from two different groups collapses to one line;
 *   - two different RAV texts stay two lines;
 *   - the 'analysis' and 'ponder' groups are skipped entirely;
 *   - the same line at a DIFFERENT move number is a different line;
 *   - the write boundary (the producer guard) uses the SAME key as the output
 *     boundary.
 *
 * The negative space: a key that ignores the move number would collapse two
 * genuinely different lines — the guardrail must go red on it. */
const fs=require('fs'),path=require('path');
const root=path.resolve(__dirname,'../..');
const source=fs.readFileSync(path.join(root,'src/main/assets/chess.src/ai-bridge.js'),'utf8');

let passed=0,total=0;
function check(ok,label){total++;if(!ok){console.log('FAIL '+label);process.exitCode=1;}else{passed++;console.log('PASS '+label);}}

function loadApi(src){
  const start=src.indexOf('const _VARIATION_SKIP_GROUPS=');
  const end=src.indexOf('function _formatVariationGroups(');
  if(start<0||end<0)throw new Error('the variation-key anchors are not found');
  const body=src.slice(start,end);
  // eslint-disable-next-line no-new-func
  return new Function(body+'; return {_variationKey,_normalizedVariations,_formatSANAsRAV};')();
}

const api=loadApi(source);

const CTX={vmnFallback:5,fiwFallback:false};

// 1) the same RAV text from two different groups collapses to one line
{
  const vars=[
    {group:'pgn',san:'Nf3 Nc6',varMoveNum:5,firstMoveIsWhite:true},
    {group:'multipv',san:'Nf3 Nc6',varMoveNum:5,firstMoveIsWhite:true},
  ];
  const out=api._normalizedVariations(vars,CTX);
  check(out.length===1,'the same line from two groups collapses to one');
  // The key is the RAV CONTENT (the move text with its number prefix); the
  // surrounding parentheses are added by the writer that renders the line.
  check(out[0].san==='5.Nf3 Nc6','the surviving line carries the final RAV content ('+out[0].san+')');
}

// 2) two different lines stay two lines
{
  const vars=[
    {group:'pgn',san:'Nf3 Nc6',varMoveNum:5,firstMoveIsWhite:true},
    {group:'multipv',san:'Nf3 Nc6',varMoveNum:5,firstMoveIsWhite:true},
    {group:'multipv',san:'d4 d5',varMoveNum:5,firstMoveIsWhite:true},
  ];
  const out=api._normalizedVariations(vars,CTX);
  check(out.length===2,'two different lines stay two lines');
}

// 3) the 'analysis' and 'ponder' groups are skipped
{
  const vars=[
    {group:'analysis',san:'Nf3',varMoveNum:5,firstMoveIsWhite:true},
    {group:'ponder',san:'Nf3',varMoveNum:5,firstMoveIsWhite:true},
    {group:'multipv',san:'Nc3',varMoveNum:5,firstMoveIsWhite:true},
  ];
  const out=api._normalizedVariations(vars,CTX);
  check(out.length===1,'the analysis and ponder groups are skipped');
  check(out[0].san==='5.Nc3','only the engine group survives');
}

// 4) the same line at a different move number is a different line
{
  const vars=[
    {group:'pgn',san:'Nf3 Nc6',varMoveNum:5,firstMoveIsWhite:true},
    {group:'pgn',san:'Nf3 Nc6',varMoveNum:9,firstMoveIsWhite:true},
  ];
  const out=api._normalizedVariations(vars,CTX);
  check(out.length===2,'the same line at a different move number stays two lines');
}

// 5) the white/black prefix is part of the identity
{
  const vars=[
    {group:'pgn',san:'Nf3',varMoveNum:5,firstMoveIsWhite:true},
    {group:'pgn',san:'Nf3',varMoveNum:5,firstMoveIsWhite:false},
  ];
  const out=api._normalizedVariations(vars,CTX);
  check(out.length===2,'the same move for the other side is a different line');
}

// 6) the prefixEllipsis form is part of the identity
{
  const vars=[
    {group:'pgn',san:'Nf3',varMoveNum:5,firstMoveIsWhite:true,prefixEllipsis:true,prefixEllipsisNum:7},
    {group:'pgn',san:'Nf3',varMoveNum:5,firstMoveIsWhite:true},
  ];
  const out=api._normalizedVariations(vars,CTX);
  check(out.length===2,'an ellipsis-prefixed line is a different line');
}

// 7) the write boundary uses the SAME key as the output boundary
{
  const imported={group:'pgn',san:'Nf3 Nc6',varMoveNum:5,firstMoveIsWhite:true};
  const derived ={group:'multipv',san:'Nf3 Nc6',varMoveNum:5,firstMoveIsWhite:true};
  const keyOf=(v)=>api._variationKey(v,CTX.vmnFallback,CTX.fiwFallback);
  check(keyOf(imported)===keyOf(derived),
    'the producer guard and the output boundary compute the same key');
  const different={group:'multipv',san:'d4 d5',varMoveNum:5,firstMoveIsWhite:true};
  check(keyOf(imported)!==keyOf(different),
    'a genuinely different line has a different key');
}

// 8) the negative space: a key that ignores the move number collapses
//    two lines that must stay apart
{
  const mutated=source.replace(
    "const vmn=(v.varMoveNum!=null)?v.varMoveNum:vmnFallback;",
    "const vmn=vmnFallback;");
  if(mutated===source){
    check(false,'NEGATIVE SPACE: the key could be mutated (the mutation did not apply)');
  }else{
    const broken=loadApi(mutated);
    const vars=[
      {group:'pgn',san:'Nf3 Nc6',varMoveNum:5,firstMoveIsWhite:true},
      {group:'pgn',san:'Nf3 Nc6',varMoveNum:9,firstMoveIsWhite:true},
    ];
    const out=broken._normalizedVariations(vars,CTX);
    check(out.length<2,'NEGATIVE SPACE: a key that ignores the move number collapses two lines');
  }
}

console.log(`rav-dedup passed=${passed} total=${total}`);
