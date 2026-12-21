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

/* v1.2.4 round-188 (F-02/F-14) — shared strict Position Notation. */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const H = require('./bundle-harness.js');
const ROOT = path.resolve(__dirname, '../..');
const sandbox = H.makeSandbox();
H.loadProductionBundle(sandbox);
let passed = 0, failed = 0;
function check(ok, label, detail) {
  if (ok) { passed++; console.log('PASS ' + label); }
  else { failed++; console.log('FAIL ' + label + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail))); }
}
function extractFunction(src, name) {
  const start = src.indexOf('function ' + name + '(');
  if (start < 0) return '';
  const open = src.indexOf('{', start);
  let depth = 0, quote = null, line = false, block = false, escape = false;
  for (let p = open; p < src.length; p++) {
    const ch = src[p], next = src[p + 1];
    if (line) { if (ch === '\n') line = false; continue; }
    if (block) { if (ch === '*' && next === '/') { block = false; p++; } continue; }
    if (quote) {
      if (escape) { escape = false; continue; }
      if (ch === '\\') { escape = true; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '/' && next === '/') { line = true; p++; continue; }
    if (ch === '/' && next === '*') { block = true; p++; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { quote = ch; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (depth === 0) return src.slice(start, p + 1); }
  }
  return '';
}
const mainResults = H.run(sandbox, `(function(){
  const K=fenToState('4k3/8/8/8/8/8/8/R3K3 w K - 0 1');
  const Q=fenToState('4k3/8/8/8/8/8/8/R3K3 w Q - 0 1');
  const wrongQ=fenToState('4k3/8/8/8/8/8/8/4K2R w Q - 0 1');
  const four=fenToState('4k3/8/8/8/8/8/8/1R2KR1R w KQ - 0 1');
  const two=fenToState('4k3/8/8/8/8/8/8/4K3 w');
  const badKings=fenToState('4k3/8/8/8/8/8/8/3K1K2 w - - 0 1');
  const badPawn=fenToState('4k3/8/8/8/8/8/8/P3K3 w - - 0 1');
  const badSide=fenToState('4k3/8/8/8/8/8/8/4K3 x - - 0 1');
  const badClock=fenToState('4k3/8/8/8/8/8/8/4K3 w - - 12x 1');
  const badEp=fenToState('4k3/8/8/8/8/8/8/4K3 w - e3 0 1');
  const goodEp=fenToState('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1');
  const missingAdapter=positionNotationParseFEN('4k3/8/8/8/8/8/8/4K3 w - - 0 1');
  const pick=(s)=>s&&s.castlingRights;
  return {K:pick(K),Q:pick(Q),wrongQ:pick(wrongQ),four:pick(four),two:!!two,
    badKings:!!badKings,badPawn:!!badPawn,badSide:!!badSide,badClock:!!badClock,
    badEp:!!badEp,goodEp:!!goodEp,missingAdapter:!!missingAdapter};
})()`);
check(mainResults.K && mainResults.K.whiteKingside === false && mainResults.K.whiteQueenside === false,
  'P01 K with only an a-file rook invents no right on either side', mainResults.K);
check(mainResults.Q && mainResults.Q.whiteQueenside === true && mainResults.Q.whiteQueensideRookFile === 0,
  'P02 Q with an a-file rook grants the queenside right', mainResults.Q);
check(mainResults.wrongQ && mainResults.wrongQ.whiteQueenside === false,
  'P03 Q with only an h-file rook invents no queenside right', mainResults.wrongQ);
check(mainResults.four && mainResults.four.whiteKingside && mainResults.four.whiteQueenside &&
      mainResults.four.whiteKingsideRookFile === 7 && mainResults.four.whiteQueensideRookFile === 1,
  'P04 KQ select the outermost rook on each side and record the files', mainResults.four);
check(mainResults.two, 'P05 a legal two-field FEN is accepted');
for (const key of ['badKings', 'badPawn', 'badSide', 'badClock', 'badEp']) {
  check(mainResults[key] === false, 'P06 strict parser rejects ' + key + ' fixture', mainResults[key]);
}
check(mainResults.goodEp === true, 'P07 a structurally valid en-passant target is accepted', mainResults.goodEp);
check(mainResults.missingAdapter === false, 'P08 missing inCheck adapter fails closed');

// The Statistics page wrapper must agree with the main page on the same
// fixtures. It is evaluated from the generated stats.html, not a source copy.
{
  const html = fs.readFileSync(path.join(ROOT, 'src/main/assets/stats.html'), 'utf8');
  const fn = extractFunction(html, 'fenToState');
  const parse = extractFunction(html, 'positionNotationParseFEN');
  const castling = extractFunction(html, 'positionNotationParseCastling');
  const ctx = vm.createContext({
    console, OPP_COLOR: { white: 'black', black: 'white' },
    _sqAttacked: function () { return false; }
  });
  vm.runInContext(castling + '\n' + parse, ctx);
  const statsFen = vm.runInContext('(' + fn + ')', ctx);
  const sK = statsFen('4k3/8/8/8/8/8/8/R3K3 w K - 0 1');
  const sTwo = statsFen('4k3/8/8/8/8/8/8/4K3 w');
  const sBadKings = statsFen('4k3/8/8/8/8/8/8/3K1K2 w - - 0 1');
  const sBadPawn = statsFen('4k3/8/8/8/8/8/8/P3K3 w - - 0 1');
  check(!!sK && sK.castlingRights.whiteKingside === false && sK.castlingRights.whiteQueenside === false,
    'P09 stats wrapper has the same F-02 result', sK && sK.castlingRights);
  check(!!sTwo && !sBadKings && !sBadPawn,
    'P10 stats wrapper accepts two fields and rejects illegal kings/pawn like the main page');
}

// Every page wrapper must call the shared implementation, not a private copy.
{
  const tb = fs.readFileSync(path.join(ROOT, 'src/main/assets/chess.src/tablebase.js'), 'utf8');
  const html = fs.readFileSync(path.join(ROOT, 'src/main/assets/stats.html'), 'utf8');
  check(/positionNotationParseFEN\(fen/.test(tb) && /positionNotationParseFEN\(fen/.test(html),
    'P11 main and stats FEN entry points both delegate to Position Notation');
  check(/positionNotationParseCastling/.test(fs.readFileSync(path.join(ROOT, 'src/main/assets/chess.src/chess960.js'), 'utf8')),
    'P12 chess960 parseShredderCastling delegates to the shared castling parser');
}
console.log('round188-position-notation: passed=' + passed + ' failed=' + failed + ' total=' + (passed + failed));
if (failed) process.exitCode = 1;
