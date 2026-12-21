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

/* v1.2.4 round-188 (F-01) — Tablebase WDL perspective.
 *
 * The Lichess top-level category is from the side to move; every moves[]
 * category is from the opponent (the side to move after the candidate move).
 * A child "win" is therefore NEVER a winning choice for the current player.
 * The selector must respect the top-level WDL bucket, use the child category
 * only inside that bucket, and use DTZ only as a secondary order.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const H = require('./bundle-harness.js');
const ROOT = path.resolve(__dirname, '../..');
const fixtures = JSON.parse(fs.readFileSync(path.join(__dirname, 'round188-tablebase-fixtures.json'), 'utf8'));
const sandbox = H.makeSandbox();
H.loadProductionBundle(sandbox);
let passed = 0, failed = 0;
function check(ok, label, detail) {
  if (ok) { passed++; console.log('PASS ' + label); }
  else { failed++; console.log('FAIL ' + label + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail))); }
}
const pick = (data) => H.run(sandbox, `_pickBestTablebaseMove(${JSON.stringify(data)})`);

{
  const response = fixtures.draw_rook.response;
  const chosen = pick(response);
  check(chosen && chosen.category === 'draw' && chosen.uci !== 'a1b1',
    'D01 real draw fixture never chooses a child-win move', chosen);
}
{
  const response = fixtures.win_promotion.response;
  const chosen = pick(response);
  check(chosen && chosen.category === 'loss',
    'D02 real winning fixture chooses the child-loss promotion, not a child win/draw', chosen);
}
{
  const r = H.run(sandbox, `(function(){
    function p(data){const m=_pickBestTablebaseMove(data);return m?m.uci:null;}
    return {
      win:p({category:'win',moves:[
        {uci:'a',category:'loss',dtz:-14},{uci:'b',category:'loss',dtz:-3},
        {uci:'c',category:'win',dtz:0},{uci:'d',category:'draw',dtz:0}]}),
      draw:p({category:'draw',moves:[
        {uci:'a',category:'win',dtz:-1},{uci:'b',category:'draw',dtz:0},
        {uci:'c',category:'loss',dtz:1}]}),
      loss:p({category:'loss',moves:[
        {uci:'a',category:'win',dtz:3},{uci:'b',category:'win',dtz:17},
        {uci:'c',category:'draw',dtz:0}]}),
      blessed:p({category:'blessed loss',moves:[
        {uci:'win',category:'win',dtz:2},{uci:'cursed',category:'cursed win',dtz:2}]}),
      cursed:p({category:'cursed win',moves:[
        {uci:'bl',category:'blessed loss',dtz:4},{uci:'loss',category:'loss',dtz:9}]}),
      missingDtz:p({category:'win',moves:[
        {uci:'first',category:'loss'},{uci:'second',category:'loss',dtz:-1}]}),
      missingCat:p({category:'draw',moves:[{uci:'a'},{uci:'b'}]}),
      unknownTop:p({category:'maybe',moves:[{uci:'a',category:'loss',dtz:1}]}),
      empty:p({category:'draw',moves:[]}),
      nul:_pickBestTablebaseMove(null)===null,
      obj:_pickBestTablebaseMove({})===null
    };
  })()`);
  check(r.win === 'b', 'D03 winning top prefers child loss and shortest |DTZ|', r);
  check(r.draw === 'b', 'D04 drawn top chooses only a child draw', r);
  check(r.loss === 'b', 'D05 lost top chooses child win with longest resistance', r);
  check(r.blessed === 'cursed', 'D06 blessed loss prefers child cursed win over clean win', r);
  check(r.cursed === 'bl', 'D07 cursed win chooses the child loss/blessed-loss bucket', r);
  check(r.missingDtz === 'second', 'D08 a known DTZ orders a same-bucket candidate ahead of an unknown one', r);
  check(r.missingCat === null && r.unknownTop === null,
    'D09 unknown or missing categories fail closed instead of guessing', r);
  check(r.empty === null && r.nul && r.obj,
    'D10 empty/missing payloads return null', r);
}
{
  const source = H.loadProductionBundle(H.makeSandbox()).source;
  check(/topBucket==='win'/.test(source) && /category:'win'/.test(source) === false &&
        /top='draw'/.test(source) === false,
    'D11 production source carries the top-level perspective selector');
  check(/child \"loss\"/.test(source) || /A child \"loss\"/.test(source),
    'D12 production comments document the child perspective');
}
console.log('round188-tablebase-wdl: passed=' + passed + ' failed=' + failed + ' total=' + (passed + failed));
if (failed) process.exitCode = 1;
