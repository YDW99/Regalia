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

/* v1.2.4 round-188 (R188-04E) — White-POV numbers, Player-POV report. */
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
const reports = H.run(sandbox, `(function(){
  function r(cp,color){return evalPlayerReport(cp,color);}
  return {wPos:r(151,'white'),wNeg:r(-151,'white'),bPos:r(151,'black'),bNeg:r(-151,'black'),
    zero:r(0,'black'),posEmojiBlack:posEmoji(-151),posEmojiWhite:posEmoji(151)};
})()`);
check(reports.wPos.emoji === '😊' && reports.wPos.descKey === 'advantage',
  'E01 +151 cp reports an advantage for White', reports.wPos);
check(reports.bPos.emoji === '😰' && reports.bPos.descKey === 'disadvantage',
  'E02 the same +151 cp is a disadvantage for Black', reports.bPos);
check(reports.wNeg.emoji === '😰' && reports.wNeg.descKey === 'disadvantage' &&
      reports.bNeg.emoji === '😊' && reports.bNeg.descKey === 'advantage',
  'E03 negative White-POV values flip for the Black player', reports);
check(reports.wPos.playerEvalCp === 151 && reports.bPos.playerEvalCp === -151,
  'E04 only the player report is flipped; the caller keeps the White-POV value');
check(reports.posEmojiWhite === '😊' && reports.posEmojiBlack === '😰',
  'E05 main posEmoji consumes the shared threshold/emoji table');

const model = H.run(sandbox, `(function(){
  playerColor='white';
  const w=_buildReviewEvalViewModel({eval:150,mate:0,kind:'cp'},null,true);
  playerColor='black';
  const b=_buildReviewEvalViewModel({eval:150,mate:0,kind:'cp'},null,true);
  playerColor='white';
  const mw=_buildReviewEvalViewModel({eval:90000,mate:1,kind:'mate'},null,true);
  playerColor='black';
  const mb=_buildReviewEvalViewModel({eval:90000,mate:1,kind:'mate'},null,true);
  playerColor='white';
  return {w:{score:w.score,emoji:w.emoji,desc:w.desc,cp:w.playerEvalCp},
          b:{score:b.score,emoji:b.emoji,desc:b.desc,cp:b.playerEvalCp},
          mw:{score:mw.score,emoji:mw.emoji},mb:{score:mb.score,emoji:mb.emoji}};
})()`);
check(model.w.score === '+1.5' && model.b.score === '+1.5',
  'E06 review score stays White-POV for both player colours', model);
check(model.w.emoji !== model.b.emoji && model.w.desc !== model.b.desc,
  'E07 review emoji/desc flip with the player colour');
check(model.mw.score === '#+1' && model.mb.score === '#+1' &&
      model.mw.emoji !== model.mb.emoji,
  'E08 mate label stays White-POV while the player report flips', model);

// Statistics-page summary uses the same shared model and the payload's colour.
{
  const html = fs.readFileSync(path.join(ROOT, 'src/main/assets/stats.html'), 'utf8');
  const helpers = [
    '_statsPlayerEvalColor',
    '_statsPlayerEvalToggleHtml',
    '_statsPlayerEvalCardHtml',
    '_statsPlayerEvalBodyHtml',
    '_statsPlayerEvalReportOf',
    '_statsPlayerEvalSelectionHtml',
    '_statsPlayerEvalLatestHtml',
    '_statsPlayerEvaluationHtml'
  ].map(name => extractFunction(html, name)).join('\n');
  const context = vm.createContext({
    console,
    T: function (k) { return k; },
    _escFEN: function (s) { return String(s); },
    _payload: { playerColor: 'white' },
    _statsEvalWhiteValue: function (e) { return e.eval; },
    _statsEvalLabel: function () { return '+1.50'; },
    evalPlayerReport: H.run(sandbox, 'evalPlayerReport')
  });
  vm.runInContext(helpers, context);
  const call = vm.runInContext(`(function(){
    const data=[{eval:151,mate:0,kind:'cp'}];
    _payload.playerColor='white';
    const w=_statsPlayerEvaluationHtml({},data);
    _payload.playerColor='black';
    const b=_statsPlayerEvaluationHtml({},data);
    return {w:w,b:b};
  })()`, context);
  check(call.w.includes('😊') && call.w.includes('advantage') && call.b.includes('😰') && call.b.includes('disadvantage'),
    'E09 stats summary reports the selected position for each player colour', call);
  check(call.w.includes('+1.50') && call.b.includes('+1.50') && call.w.includes('white_eval'),
    'E10 stats summary keeps the numeric score White-POV and labels it');
  check(call.w.includes('role="status"') && call.w.includes('aria-label='),
    'E11 stats summary is announced as a status with an accessible label');
}
// v1.2.4 round-191: the shared threshold/emoji/description contract and the
//   generated stats copy must stay identical at every bucket boundary.
{
  const buckets = H.run(sandbox, `(function(){
    const evs=[-601,-600,-599,-351,-350,-349,-151,-150,-149,-51,-50,-49,0,50,51,150,151,350,351,600,601];
    return {
      map: evs.map(function(v){return [v, evalBucketForCp(v)];}),
      emoji: [-4,-3,-2,-1,0,1,2,3,4].map(function(b){return evalPlayerEmoji(b);}),
      desc: [-4,-3,-2,-1,0,1,2,3,4].map(function(b){return evalPlayerDescKey(b);}),
      nonFinite: {
        infW: evalPlayerValue(Infinity,'white'),
        infB: evalPlayerValue(-Infinity,'black'),
        nan: evalPlayerValue(NaN,'black'),
        str: evalPlayerValue('151','white'),
        report: evalPlayerReport(Infinity,'black'),
        bucket: evalPlayerBucket(NaN,'white')
      }
    };
  })()`);
  const expectedMap = {
    '-601':-4,'-600':-4,'-599':-3,'-351':-3,'-350':-3,'-349':-2,
    '-151':-2,'-150':-2,'-149':-1,'-51':-1,'-50':-1,'-49':0,
    '0':0,'50':0,'51':1,'150':1,'151':2,'350':2,'351':3,'600':3,'601':4
  };
  const gotMap = {};
  for (const [ev, bucket] of buckets.map) gotMap[String(ev)] = bucket;
  check(Object.keys(expectedMap).every(k => gotMap[k] === expectedMap[k]),
    'E12 evalBucketForCp keeps the exact positive/negative threshold boundaries', gotMap);
  const emoji = ['💀','😱','😰','😟','😐','🙂','😊','😄','🏆'];
  check(JSON.stringify(buckets.emoji) === JSON.stringify(emoji),
    'E13 every bucket -4..4 maps to its exact player-report emoji', buckets.emoji);
  const desc = ['you_losing','huge_dis','disadvantage','slight_dis','equal_pos',
    'slight_adv','advantage','huge_adv','you_winning'];
  check(JSON.stringify(buckets.desc) === JSON.stringify(desc),
    'E14 every bucket -4..4 maps to its exact description key', buckets.desc);
  check(buckets.nonFinite.infW === null && buckets.nonFinite.infB === null
      && buckets.nonFinite.nan === null && buckets.nonFinite.str === null
      && buckets.nonFinite.report === null && buckets.nonFinite.bucket === null,
    'E15 non-finite and non-numeric eval inputs return null instead of a bucket or report',
    buckets.nonFinite);

  const html = fs.readFileSync(path.join(ROOT, 'src/main/assets/stats.html'), 'utf8');
  const names = ['evalPlayerSign','evalBucketForCp','evalPlayerValue','evalPlayerBucket',
    'evalPlayerEmoji','evalPlayerDescKey','evalPlayerReport'];
  const statsSource = names.map(n => extractFunction(html, n)).join('\n');
  const statsCtx = vm.createContext({});
  vm.runInContext(statsSource, statsCtx);
  const corpus = [-601,-600,-599,-351,-350,-150,-149,-51,-50,-49,0,50,51,150,151,350,351,600,601,
    NaN, Infinity, -Infinity, '151'];
  let parityBad = [];
  for (const v of corpus) {
    for (const color of ['white','black']) {
      const a = H.run(sandbox, 'JSON.stringify(evalPlayerReport(' +
        (Number.isNaN(v) ? 'NaN' : String(v)) + ',' + JSON.stringify(color) + '))');
      const b = vm.runInContext('JSON.stringify(evalPlayerReport(' +
        (Number.isNaN(v) ? 'NaN' : String(v)) + ',' + JSON.stringify(color) + '))', statsCtx);
      if (a !== b) parityBad.push({v: String(v), color, main: a, stats: b});
    }
  }
  check(parityBad.length === 0 && names.every(n => statsSource.includes('function ' + n + '(')),
    'E16 the generated stats.html player-report copy matches the shared module across all boundaries',
    parityBad);
}
console.log('round188-evaluation-pov: passed=' + passed + ' failed=' + failed + ' total=' + (passed + failed));
if (failed) process.exitCode = 1;
