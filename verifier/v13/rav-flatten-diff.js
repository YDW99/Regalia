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

/* v1.2.4 round-87 (T-27) — the statistics page's RAV flattening.
 *
 * The flattener turns the nested RAVs of an imported PGN into PARALLEL ones
 * (PGN Standard 8.2.5). The guardrail pins the behaviour that matters:
 *   - a NON-nested PGN is returned BYTE-IDENTICALLY (the statistics page
 *     must not re-format a PGN it did not have to touch);
 *   - a nested RAV becomes a parallel RAV that replays the parent chain up
 *     to the replaced move;
 *   - a `;` rest-of-line comment is a comment, not a move sequence;
 *   - a `!?` annotation survives;
 *   - a main-line comment between two same-anchor RAVs is NOT swallowed.
 *
 * round-90: a `}` INSIDE a `;` comment must not close anything. round-89
 *   rewrote `;` comments as `{...}`; the boundary changed from "end of line"
 *   to "next }", so `{} Nf6}` leaked `Nf6` back as a clickable move. The
 *   flattener now emits the `;` comment verbatim with its terminating line
 *   end, and `stripComments()` below removes ALL PGN comment syntaxes before
 *   the guardrail looks for a phantom move.
 *
 * The negative space: a flattener WITHOUT the `;` branch turns the comment
 * text into phantom moves — the guardrail must go red on it. */
const fs=require('fs'),path=require('path');
const root=path.resolve(__dirname,'../..');
const statsPath=path.join(root,'src/main/assets/stats.html');
const source=fs.readFileSync(statsPath,'utf8');

let passed=0,total=0;
function check(ok,label){total++;if(!ok){console.log('FAIL '+label);process.exitCode=1;}else{passed++;console.log('PASS '+label);}}

function loadFlattener(src){
  const start=src.indexOf('function _pgnTokenizeBody(body){');
  const end=src.indexOf('let _flatPgnCacheKey=null');
  if(start<0||end<0)throw new Error('the flattener anchors are not found');
  const body=src.slice(start,end);
  // eslint-disable-next-line no-new-func
  return new Function(body+'; return _flattenNestedRavToParallel;')();
}

const flatten=loadFlattener(source);

// round-90 (companion to the stats.html fix): PGN has three comment syntaxes.
//   `{...}` ends at the next `}`; `;` ends at the LINE END; a first-column `%`
//   escape line ends at the line end too. Strip ALL of them before looking for
//   a phantom move, otherwise the CORRECT `; Nf6` output is mistaken for the
//   defective one. Line comments go first: a `;` may itself contain a `{` that
//   must not be treated as a brace-comment start.
function stripComments(s){
  return String(s)
    .replace(/;[^\n]*/g,'')
    .replace(/(^|\n)%[^\n]*/g,'$1')
    .replace(/\{[^}]*\}/g,'');
}

const CASES=[
  {
    name:'a non-nested PGN is returned byte-identically',
    pgn:'[Event "x"]\n\n1. e4 e5 2. Nf3 Nc6 *',
    expect:(out)=>out==='[Event "x"]\n\n1. e4 e5 2. Nf3 Nc6 *',
  },
  {
    name:'a nested RAV becomes a parallel RAV',
    pgn:'[Event "x"]\n\n1. e4 (1. d4 d5 (1... Nf6)) e5',
    expect:(out)=>out==='[Event "x"]\n\n1. e4 (1.d4 d5) (1.d4 Nf6) e5',
  },
  {
    name:'a nested RAV on the black side replays the parent chain',
    pgn:'[Event "x"]\n\n1. e4 e5 2. Nf3 (2. Nc3 (2... Nf6) Nc6) 2... d6 *',
    expect:(out)=>out==='[Event "x"]\n\n1. e4 e5 2. Nf3 (2.Nc3 Nc6) (2.Nf6) 2... d6 *',
  },
  {
    name:'a ";" rest-of-line comment is not a move sequence',
    pgn:'[Event "x"]\n\n1. e4 e5 ; Nf6 is not a move',
    expect:(out)=>out==='[Event "x"]\n\n1. e4 e5 ; Nf6 is not a move',
  },
  {
    name:'a ";" comment next to a nested RAV keeps its line end',
    pgn:'[Event "x"]\n\n1. e4 (1. d4 d5 (1... Nf6)) e5 ; Nc3 is a comment',
    expect:(out)=>out.includes('(1.d4 d5) (1.d4 Nf6)')
              &&out.includes('; Nc3 is a comment')
              &&out.indexOf('; Nc3 is a comment')>out.indexOf('e5'),
  },
  {
    name:'a "}" inside a ";" comment cannot leak its text as moves (round-90)',
    pgn:'[Event "x"]\n\n1. e4 (1. d4; } Nf6\n1... d5 (1... c5)) e5 *',
    expect:(out)=>out.includes('; } Nf6\n')
              &&!out.includes('{} Nf6}')
              &&(out.match(/;/g)||[]).length===2
              &&!/\bNf6\b/.test(stripComments(out)),
  },
  {
    name:'a "!? " annotation survives the flattening',
    pgn:'[Event "x"]\n\n1. e4!? e5?! (1. d4 d5 (1... Nf6))',
    expect:(out)=>out.includes('e4!?')&&out.includes('e5?!')&&out.includes('(1...d4 Nf6)'),
  },
  {
    name:'a main-line comment between two same-anchor RAVs is not swallowed',
    pgn:'[Event "x"]\n\n1. e4 (1. d4 d5 (1... Nf6)) {main note} (1... c5) 2. Nf3',
    expect:(out)=>out.includes('{main note}')&&out.includes('(1.d4 Nf6)'),
  },
  {
    name:'a FEN-started PGN keeps its move numbering',
    pgn:'[FEN "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"]\n\n1. e4 (1. d4 d5 (1... Nf6)) e5',
    expect:(out)=>out.includes('(1.d4 d5) (1.d4 Nf6)'),
  },
  {
    name:'a Black-to-move start numbers its RAVs as Black moves (round-124 B9-08)',
    pgn:'[Event "x"]\n\n1... e5 (1... d5 (1... c5)) 2. e4 *',
    expect:(out)=>out.includes('(1...d5)')&&out.includes('(1...c5)')&&!out.includes('1.d5')&&!out.includes('1.c5'),
  },
];

for(const c of CASES){
  let out=null,err=null;
  try{out=flatten(c.pgn);}catch(e){err=e;}
  check(err===null&&c.expect(out),c.name+(err?(' ('+err.message+')'):('')));
}

// v1.2.4 round-124 (B9-09): the flattened RAV of a frame must not re-walk its parent
//   chain — 2,000 nested levels cost ~2M parent visits on the synchronous first render.
check(source.indexOf('while(top.parent&&top.parent!==root)top=top.parent')===-1&&source.indexOf('var top=fr.top;')>=0,'B9-09 the flattener carries the top-level frame instead of re-walking every parent chain');

// ---- the negative space: without the ";" branch the comment becomes moves --
{
  // v1.2.4 round-166: the PGN Worker source near the top of stats.html now also
  //   contains `if(c===';'){...continue;\n...}`. Mutating the whole file would
  //   hit that embedded copy and leave the real flattener untouched, turning the
  //   negative-space assertion into a false alarm. Anchor the mutation inside
  //   the extracted flattener slice only.
  const _tokStart=source.indexOf('function _pgnTokenizeBody(body){');
  const mutated=_tokStart<0?source:(source.slice(0,_tokStart)+source.slice(_tokStart).replace(
    /if\(c===';'\)\{[\s\S]*?continue;\n(\s*)\}/,
    'if(false){/* the ";" branch was removed */}'));
  if(mutated===source){
    check(false,'NEGATIVE SPACE: the ";" branch could be removed (the mutation did not apply)');
  }else{
    let broken=null;
    try{broken=loadFlattener(mutated);}catch(e){broken=null;}
    // The PGN must carry a NESTED RAV: without one the flattener returns
    //   the text untouched (the short-circuit at the top), so the `;` branch
    //   would never be reached and the mutation would prove nothing.
    // round-89 (CodeRabbit 03:30, Minor): comparing the mutated output with
    //   the ORIGINAL INPUT proved nothing -- normal flattening also changes
    //   this text. Compare the NORMAL and MUTATED outputs on the specific
    //   comment requirement instead.
    const probe='[Event "x"]\n\n1. e4 (1. d4; Nf6\n1... d5 (1... c5)) e5 *';
    const normal=flatten(probe);
    let out=null;
    try{out=broken?broken(probe):null;}catch(e){out=null;}
    // round-90: comment text is NEVER a move. The flattener now keeps `;`
    //   comments verbatim, so the baseline assertion must strip `;` (and
    //   first-column `%`) line comments as well as `{...}`; otherwise the
    //   correct normal output is rejected. The mutated output has NO comment
    //   at all -- `Nf6` became a move token -- so it must still turn red.
    check(normal!==null&&!/\bNf6\b/.test(stripComments(normal)),
      'NEGATIVE SPACE baseline: the ";" comment is NOT a move');
    check(out!==null&&/\bNf6\b/.test(stripComments(out)),
      'NEGATIVE SPACE: without the ";" branch the comment text becomes phantom moves');
  }
}

console.log(`rav-flatten-diff passed=${passed} total=${total}`);
