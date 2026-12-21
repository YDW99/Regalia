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

/* v1.2.4 round-187 — X-FEN castling rights.
 *
 * In X-FEN, K/Q/k/q name the castling side, not a literal h/a-file rook:
 * K/k select the outermost rook on the king's kingside, Q/q the outermost
 * rook on the queenside. Chess960 tools (including python-chess) emit
 * positions such as "bbqnnrkr/... w KQkq -" whose rooks are not on a/h.
 * Treating K/Q as file h/a silently dropped the castling rights on import
 * and made legal O-O / O-O-O tokens fail to replay. Explicit file letters
 * (Shredder-FEN) must still select that exact rook, including an inner rook
 * when several rooks share a side of the king.
 *
 * The production bundle is loaded from chess.html; no source-module copy is
 * tested here. */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const H = require('./bundle-harness.js');
const ROOT = path.resolve(__dirname, '../..');

let passed = 0, failed = 0;
function check(ok, label, detail) {
  if (ok) {
    passed++;
    console.log('PASS ' + label);
  } else {
    failed++;
    console.log('FAIL ' + label + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail)));
  }
}

const sandbox = H.makeSandbox();
H.loadProductionBundle(sandbox);

function extractFunction(src, name) {
  const marker = 'function ' + name + '(';
  const start = src.indexOf(marker);
  if (start < 0) return '';
  const open = src.indexOf('{', start);
  if (open < 0) return '';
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

// Every Chess960 starting position round-trips through the production parser
// under both X-FEN KQkq and Shredder file-letter notation.
{
  const result = H.run(sandbox, `(function(){
    function boardFen(board){
      const p={pawn:'p',knight:'n',bishop:'b',rook:'r',queen:'q',king:'k'};
      const rows=[];
      for(let r=0;r<8;r++){
        let s='',empty=0;
        for(let c=0;c<8;c++){
          const x=board[r][c];
          if(!x){empty++;continue;}
          if(empty){s+=empty;empty=0;}
          const ch=p[x.type];
          s+=(x.color==='white'?ch.toUpperCase():ch);
        }
        if(empty)s+=empty;
        rows.push(s);
      }
      return rows.join('/');
    }
    const flags=[];
    for(const color of ['white','black']){
      for(const side of ['Kingside','Queenside']){
        flags.push(color+side);
      }
    }
    function sameRights(parsed,expected){
      if(!parsed||!parsed.castlingRights)return false;
      for(const flag of flags){
        if(parsed.castlingRights[flag]!==expected[flag])return false;
        if(parsed.castlingRights[flag+'RookFile']!==expected[flag+'RookFile'])return false;
      }
      return true;
    }
    function parseFen(board,cr){
      return fenToState(boardFen(board)+' w '+cr+' - 0 1');
    }
    const xfenBad=[],shredderBad=[];
    for(let spid=0;spid<960;spid++){
      const start=initChess960State(spid);
      if(!sameRights(parseFen(start.board,'KQkq'),start.castlingRights))xfenBad.push(spid);
      const shredder=toShredderCastling(start.castlingRights,start.board);
      if(!sameRights(parseFen(start.board,shredder),start.castlingRights))shredderBad.push(spid);
    }
    return {xfenBad:xfenBad.slice(0,8),xfenCount:xfenBad.length,
            shredderBad:shredderBad.slice(0,8),shredderCount:shredderBad.length};
  })()`);
  check(result.xfenCount === 0, 'A01 all 960 starting positions restore both castling sides from X-FEN KQkq', result);
  check(result.shredderCount === 0, 'A02 all 960 starting positions keep Shredder file-letter parsing', result);
}

// Mixed X-FEN + Shredder notation: White rooks a1/h1, Black rooks f8/h8.
{
  const r = H.run(sandbox, `(function(){
    const s=fenToState('bbqnnrkr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQhf - 0 1');
    return s?s.castlingRights:null;
  })()`);
  check(!!r && r.whiteKingside && r.whiteQueenside && r.blackKingside && r.blackQueenside
      && r.whiteKingsideRookFile === 7 && r.whiteQueensideRookFile === 0
      && r.blackKingsideRookFile === 7 && r.blackQueensideRookFile === 5,
    'A03 mixed KQhf maps White standard rooks and Black f/h rooks independently', r);
}

// X-FEN selects the OUTERMOST rook on that side; an explicit file letter can
// select an inner rook instead (four white rooks b1/f1/h1 with king e1).
{
  const r = H.run(sandbox, `(function(){
    const outer=fenToState('4k3/8/8/8/8/8/8/1R2KR1R w KQ - 0 1');
    const inner=fenToState('4k3/8/8/8/8/8/8/1R2KR1R w FQ - 0 1');
    const wrongK=fenToState('4k3/8/8/8/8/8/8/R3K3 w K - 0 1');
    const wrongQ=fenToState('4k3/8/8/8/8/8/8/4K2R w Q - 0 1');
    const missing=fenToState('4k3/8/8/8/8/8/8/4K2R w F - 0 1');
    return {
      outer:outer&&outer.castlingRights,
      inner:inner&&inner.castlingRights,
      wrongK:wrongK&&wrongK.castlingRights,
      wrongQ:wrongQ&&wrongQ.castlingRights,
      missing:missing&&missing.castlingRights
    };
  })()`);
  check(!!r.outer && r.outer.whiteKingsideRookFile === 7 && r.outer.whiteQueensideRookFile === 1,
    'A04 K/Q choose the outermost rook on each side of the king (h1/b1)', r.outer);
  check(!!r.inner && r.inner.whiteKingsideRookFile === 5 && r.inner.whiteQueensideRookFile === 1,
    'A05 explicit file letter F selects the inner kingside rook f1 while Q still selects b1', r.inner);
  check(!!r.wrongK && !r.wrongK.whiteKingside,
    'A06 K with no rook to the right of the king does not invent an h-file right', r.wrongK);
  check(!!r.wrongQ && !r.wrongQ.whiteQueenside,
    'A07 Q with no rook to the left of the king does not invent an a-file right', r.wrongQ);
  check(!!r.missing && !r.missing.whiteKingside,
    'A08 an explicit file letter without that rook still drops the right', r.missing);
}

// Real Chess960 positions from python-chess (default FEN notation, KQkq) in
// which O-O / O-O-O is legal. The PGN carries only that final game, so a
// dropped castling right turns the only move into a skipped token and fails
// the import (it previously did exactly that).
{
  const cases = [
    {spid: 0, san: 'O-O',
     fen: 'bb1qn1kr/ppppp2p/5r2/5PpP/3n4/1PPPN3/P3PP1R/BB1QNRK1 b Qk - 2 10',
     board: 'bb1qnrk1/ppppp2p/5r2/5PpP/3n4/1PPPN3/P3PP1R/BB1QNRK1'},
    {spid: 1, san: 'O-O',
     fen: 'q1nbnrkr/p1pppp1p/6p1/1N6/P7/3bP2P/1PP2P2/BQNB2KR w Kkq - 0 8',
     board: 'q1nbnrkr/p1pppp1p/6p1/1N6/P7/3bP2P/1PP2P2/BQNB1RK1'},
    {spid: 0, san: 'O-O-O',
     fen: 'bb1nnr1r/1p6/1N2qP1k/p1ppP1pp/4PP1P/8/PPP1Q1N1/BB3RKR w KQ - 3 16',
     board: 'bb1nnr1r/1p6/1N2qP1k/p1ppP1pp/4PP1P/8/PPP1Q1N1/BBKR3R'},
    {spid: 2, san: 'O-O-O',
     fen: 'N1qr1bk1/p1p1p1pr/1p3p2/4n2p/nP1pP1P1/3P4/NBP2PBP/1Q2R1KR w KQ - 0 20',
     board: 'N1qr1bk1/p1p1p1pr/1p3p2/4n2p/nP1pP1P1/3P4/NBP2PBP/1QKR3R'}
  ];
  const outcome = H.run(sandbox, `(function(cases){
    function boardFen(board){
      const p={pawn:'p',knight:'n',bishop:'b',rook:'r',queen:'q',king:'k'};
      const rows=[];
      for(let r=0;r<8;r++){
        let s='',empty=0;
        for(let c=0;c<8;c++){
          const x=board[r][c];
          if(!x){empty++;continue;}
          if(empty){s+=empty;empty=0;}
          const ch=p[x.type];
          s+=(x.color==='white'?ch.toUpperCase():ch);
        }
        if(empty)s+=empty;
        rows.push(s);
      }
      return rows.join('/');
    }
    return cases.map(function(c){
      const pgn='[Event "X-FEN castle"]\\n[Variant "Chess960"]\\n[SetUp "1"]\\n'
        +'[FEN "'+c.fen+'"]\\n\\n1. '+c.san+' *';
      const text=_parsePGNText(pgn);
      const parsed=text&&_replayPGNText(text);
      const last=parsed&&parsed.moves&&parsed.moves[parsed.moves.length-1];
      return {spid:c.spid,san:c.san,parsed:!!parsed,
              moves:parsed?parsed.moves.length:0,
              skipped:!!(last&&last.skipped),
              notation:last&&last.notation,
              board:last&&last.state?boardFen(last.state.board):null,
              expected:c.board,
              variant:text?text.variant:null};
    });
  })(${JSON.stringify(cases)})`);
  cases.forEach(function(c, i) {
    const got = outcome[i];
    check(got.parsed && !got.skipped && got.moves === 1 && got.notation === c.san
        && got.board === c.board && got.variant === 'chess960',
      'A' + String(9 + i).padStart(2, '0') + ' X-FEN Chess960 PGN imports ' + c.san + ' (SP-ID ' + c.spid + ')', got);
  });
}

// stats.html has its own standalone FEN parser (it must mirror the main app).
// The same X-FEN bug existed there; verify both pages agree on every starting
// position and on the mixed/outermost/inner-rook cases.
{
  const statsHtml = fs.readFileSync(path.join(ROOT, 'src/main/assets/stats.html'), 'utf8');
  const fnSource = extractFunction(statsHtml, 'fenToState');
  check(fnSource.length > 0, 'B01 stats.html defines its standalone fenToState');
  // v1.2.4 round-188: the Statistics page delegates its FEN/X-FEN parsing to
  // the shared Position Notation implementation. Load those two functions in
  // the same context; the page's own attack checker is stubbed because this
  // section exercises castling rights, not check legality.
  const parseSource = extractFunction(statsHtml, 'positionNotationParseFEN');
  const castlingSource = extractFunction(statsHtml, 'positionNotationParseCastling');
  let statsFenToState = null;
  if (fnSource && parseSource && castlingSource) {
    const statsContext = vm.createContext({
      console, OPP_COLOR: { white: 'black', black: 'white' },
      _sqAttacked: function () { return false; }
    });
    vm.runInContext(castlingSource + '\n' + parseSource, statsContext);
    statsFenToState = vm.runInContext('(' + fnSource + ')', statsContext);
  }
  const starts = H.run(sandbox, `(function(){
    function boardFen(board){
      const p={pawn:'p',knight:'n',bishop:'b',rook:'r',queen:'q',king:'k'};
      const rows=[];
      for(let r=0;r<8;r++){
        let s='',empty=0;
        for(let c=0;c<8;c++){
          const x=board[r][c];
          if(!x){empty++;continue;}
          if(empty){s+=empty;empty=0;}
          const ch=p[x.type];
          s+=(x.color==='white'?ch.toUpperCase():ch);
        }
        if(empty)s+=empty;
        rows.push(s);
      }
      return rows.join('/');
    }
    const out=[];
    for(let spid=0;spid<960;spid++){
      const start=initChess960State(spid);
      out.push({spid:spid,board:boardFen(start.board),
        shredder:toShredderCastling(start.castlingRights,start.board),
        rights:start.castlingRights});
    }
    return out;
  })()`);
  function same(parsed, expected) {
    if (!parsed || !parsed.castlingRights) return false;
    return ['whiteKingside', 'whiteQueenside', 'blackKingside', 'blackQueenside'].every(function (flag) {
      return parsed.castlingRights[flag] === expected[flag]
          && parsed.castlingRights[flag + 'RookFile'] === expected[flag + 'RookFile'];
    });
  }
  const badKq = [], badShredder = [];
  for (const start of starts) {
    if (!statsFenToState) { badKq.push(start.spid); badShredder.push(start.spid); continue; }
    if (!same(statsFenToState(start.board + ' w KQkq - 0 1'), start.rights)) badKq.push(start.spid);
    if (!same(statsFenToState(start.board + ' w ' + start.shredder + ' - 0 1'), start.rights)) badShredder.push(start.spid);
  }
  check(badKq.length === 0, 'B02 stats.html parses X-FEN KQkq for all 960 starting positions',
    {count: badKq.length, sample: badKq.slice(0, 8)});
  check(badShredder.length === 0, 'B03 stats.html keeps Shredder file-letter parsing for all 960 starts',
    {count: badShredder.length, sample: badShredder.slice(0, 8)});
  const custom = [
    ['bbqnnrkr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQhf - 0 1',
     {whiteKingside: true, whiteQueenside: true, blackKingside: true, blackQueenside: true,
      whiteKingsideRookFile: 7, whiteQueensideRookFile: 0,
      blackKingsideRookFile: 7, blackQueensideRookFile: 5}],
    ['4k3/8/8/8/8/8/8/1R2KR1R w KQ - 0 1',
     {whiteKingside: true, whiteQueenside: true, blackKingside: false, blackQueenside: false,
      whiteKingsideRookFile: 7, whiteQueensideRookFile: 1,
      blackKingsideRookFile: null, blackQueensideRookFile: null}],
    ['4k3/8/8/8/8/8/8/1R2KR1R w FQ - 0 1',
     {whiteKingside: true, whiteQueenside: true, blackKingside: false, blackQueenside: false,
      whiteKingsideRookFile: 5, whiteQueensideRookFile: 1,
      blackKingsideRookFile: null, blackQueensideRookFile: null}]
  ];
  const statsCustomBad = [];
  for (const item of custom) {
    if (!same(statsFenToState ? statsFenToState(item[0]) : null, item[1])) statsCustomBad.push(item[0]);
  }
  check(statsCustomBad.length === 0,
    'B04 stats.html maps mixed KQhf and outermost/inner-rook flags like the main page', statsCustomBad);
}

// v1.2.4 round-189 (post-submission audit): a Shredder-FEN right whose
// designated rook is NOT on the a/h corner must make the main page emit
// Shredder letters (F/B) instead of relocating the right to the corner rook.
{
  const r = H.run(sandbox, `(function(){
    const inner=fenToState('4k3/8/8/8/8/8/8/4KR1R w F - 0 1');
    const corner=fenToState('4k3/8/8/8/8/8/8/RR2K3 w B - 0 1');
    const std=fenToState('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
    return {
      innerNeeds:inner?_needsShredderFEN(inner):null,
      innerFen:inner?generateFEN(inner):null,
      cornerNeeds:corner?_needsShredderFEN(corner):null,
      cornerFen:corner?generateFEN(corner):null,
      stdNeeds:std?_needsShredderFEN(std):null,
      stdFen:std?generateFEN(std):null
    };
  })()`);
  check(r.innerNeeds === true && r.innerFen && r.innerFen.split(' ')[2] === 'F',
    'C01 main _needsShredderFEN detects a designated inner kingside rook and generateFEN keeps file F', r);
  check(r.cornerNeeds === true && r.cornerFen && r.cornerFen.split(' ')[2] === 'B',
    'C02 generateFEN keeps the designated inner b1 rook right as B instead of relocating it to Q', r);
  check(r.stdNeeds === false && r.stdFen && r.stdFen.split(' ')[2] === 'KQkq',
    'C03 a standard KQkq starting position still emits plain KQkq', r);
}

// v1.2.4 round-189: stats executeMove must apply the same designated-rook
// precedence as the main app for BOTH a moved rook and a captured rook.
{
  const statsHtml = fs.readFileSync(path.join(ROOT, 'src/main/assets/stats.html'), 'utf8');
  const scriptStart = statsHtml.indexOf('<script>') + 8;
  const scriptEnd = statsHtml.indexOf('</script>', scriptStart);
  const statsSandbox = H.makeSandbox();
  statsSandbox.addEventListener = () => {};
  statsSandbox.window.addEventListener = () => {};
  const content = H.makeSandbox().document.createElement();
  statsSandbox.document.getElementById = id => id === 'content' ? content : null;
  vm.runInContext(statsHtml.slice(scriptStart, scriptEnd), statsSandbox, { filename: 'stats.html' });
  const out = vm.runInContext(`(function(){
    function move(s, from, to, notation){
      const r = executeMove(s, { from: from, to: to, notation: notation });
      return r ? r.postState : null;
    }
    const right = fenToState('4k3/8/8/8/8/8/8/4KR1R w F - 0 1');
    const otherMoved = move(right, { row: 7, col: 7 }, { row: 6, col: 7 }, 'Rh2');
    if (otherMoved) otherMoved.currentTurn = 'white';
    const castled = otherMoved ? applySANMove(otherMoved, 'O-O') : null;
    const designated = move(right, { row: 7, col: 5 }, { row: 6, col: 5 }, 'Rf2');
    const capturedOther = move(fenToState('4k3/8/8/8/8/8/7r/4KR1R b F - 0 1'),
      { row: 6, col: 7 }, { row: 7, col: 7 }, 'Rxh1');
    const capturedDesignated = move(fenToState('4k3/8/8/8/8/8/5r2/4KR1R b F - 0 1'),
      { row: 6, col: 5 }, { row: 7, col: 5 }, 'Rxf1');
    const standard = move(fenToState('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'),
      { row: 7, col: 7 }, { row: 6, col: 7 }, 'Rh2');
    // v1.2.4 round-189 review followup: symmetric black-side and queenside
    // designated-inner-rook cases (same precedence rule, both colours/sides).
    const whiteQ = fenToState('4k3/8/8/8/8/8/8/RR2K3 w B - 0 1');
    const whiteQOther = move(whiteQ, { row: 7, col: 0 }, { row: 6, col: 0 }, 'Ra2');
    const whiteQDesignated = move(whiteQ, { row: 7, col: 1 }, { row: 6, col: 1 }, 'Rb2');
    const blackK = fenToState('4kr1r/8/8/8/8/8/8/4K3 b f - 0 1');
    const blackKOther = move(blackK, { row: 0, col: 7 }, { row: 1, col: 7 }, 'Rh7');
    const blackKDesignated = move(blackK, { row: 0, col: 5 }, { row: 1, col: 5 }, 'Rf7');
    const blackQ = fenToState('rr2k3/8/8/8/8/8/8/4K3 b b - 0 1');
    const blackQOther = move(blackQ, { row: 0, col: 0 }, { row: 1, col: 0 }, 'Ra7');
    const blackQDesignated = move(blackQ, { row: 0, col: 1 }, { row: 1, col: 1 }, 'Rb7');
    return {
      otherRights: otherMoved && otherMoved.castlingRights,
      castleNotation: castled && castled.notation,
      designatedRights: designated && designated.castlingRights,
      capturedOtherRights: capturedOther && capturedOther.castlingRights,
      capturedDesignatedRights: capturedDesignated && capturedDesignated.castlingRights,
      standardRights: standard && standard.castlingRights,
      whiteQOtherRights: whiteQOther && whiteQOther.castlingRights,
      whiteQDesignatedRights: whiteQDesignated && whiteQDesignated.castlingRights,
      blackKOtherRights: blackKOther && blackKOther.castlingRights,
      blackKDesignatedRights: blackKDesignated && blackKDesignated.castlingRights,
      blackQOtherRights: blackQOther && blackQOther.castlingRights,
      blackQDesignatedRights: blackQDesignated && blackQDesignated.castlingRights
    };
  })()`, statsSandbox);
  check(out.otherRights && out.otherRights.whiteKingside === true
      && out.otherRights.whiteKingsideRookFile === 5,
    'C04 stats moving the non-designated h1 rook keeps the designated F kingside right', out);
  check(out.castleNotation === 'O-O',
    'C05 after that move stats can still castle with the designated f1 rook (O-O)', out);
  check(out.designatedRights && out.designatedRights.whiteKingside === false
      && out.designatedRights.whiteKingsideRookFile === null,
    'C06 moving the designated f1 rook clears the kingside right and its file', out);
  check(out.capturedOtherRights && out.capturedOtherRights.whiteKingside === true,
    'C07 capturing the non-designated h1 rook keeps the designated F right', out);
  check(out.capturedDesignatedRights && out.capturedDesignatedRights.whiteKingside === false
      && out.capturedDesignatedRights.whiteKingsideRookFile === null,
    'C08 capturing the designated f1 rook clears the kingside right', out);
  check(out.standardRights && out.standardRights.whiteKingside === false,
    'C09 standard chess moving h1 still clears whiteKingside', out);
  check(out.whiteQOtherRights && out.whiteQOtherRights.whiteQueenside === true
      && out.whiteQOtherRights.whiteQueensideRookFile === 1,
    'C10 stats moving the non-designated a1 rook keeps the designated B queenside right', out);
  check(out.whiteQDesignatedRights && out.whiteQDesignatedRights.whiteQueenside === false
      && out.whiteQDesignatedRights.whiteQueensideRookFile === null,
    'C11 moving the designated b1 rook clears the queenside right and its file', out);
  check(out.blackKOtherRights && out.blackKOtherRights.blackKingside === true
      && out.blackKOtherRights.blackKingsideRookFile === 5,
    'C12 stats moving the non-designated h8 rook keeps the designated f kingside right', out);
  check(out.blackKDesignatedRights && out.blackKDesignatedRights.blackKingside === false
      && out.blackKDesignatedRights.blackKingsideRookFile === null,
    'C13 moving the designated f8 rook clears the black kingside right and its file', out);
  check(out.blackQOtherRights && out.blackQOtherRights.blackQueenside === true
      && out.blackQOtherRights.blackQueensideRookFile === 1,
    'C14 stats moving the non-designated a8 rook keeps the designated b queenside right', out);
  check(out.blackQDesignatedRights && out.blackQDesignatedRights.blackQueenside === false
      && out.blackQDesignatedRights.blackQueensideRookFile === null,
    'C15 moving the designated b8 rook clears the black queenside right and its file', out);
}

console.log('round187-xfen-castling: passed=' + passed + ' failed=' + failed + ' total=' + (passed + failed));
if (failed) process.exitCode = 1;
