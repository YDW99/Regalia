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

/* v1.2.4 round-188 (F-04) — statistics variation fallback linearisation. */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const H = require('./bundle-harness.js');
const ROOT = H.root;
let passed = 0, failed = 0;
function check(ok, label, detail) {
  if (ok) { passed++; console.log('PASS ' + label); }
  else { failed++; console.log('FAIL ' + label + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail))); }
}
const html = fs.readFileSync(path.join(ROOT, 'src/main/assets/stats.html'), 'utf8');
const match = html.match(/<script\b[^>]*>([\s\S]*?)<\/\s*script\s*>/i);
if (!match) { console.log('FAIL stats inline script missing'); process.exit(1); }
const sandbox = H.makeSandbox();
sandbox.addEventListener = () => {};
sandbox.window.addEventListener = () => {};
sandbox.document.getElementById = () => sandbox.document.createElement();
vm.runInContext(match[1], sandbox, { filename: 'stats.html' });
function render(n) {
  const digits = '1234567890'.repeat(Math.ceil(n / 10)).slice(0, n);
  const pgn = '1. e4 (1. d4 ' + digits + ') e5 *';
  sandbox.__p = pgn;
  vm.runInContext('_payload={pgn:__p,moveRecords:null,evals:null,visualAnnotations:null,gameVariant:null};', sandbox);
  const started = process.hrtime.bigint();
  const out = vm.runInContext('renderPGNText(parsePGN(__p),null,null)', sandbox);
  return { ms: Number(process.hrtime.bigint() - started) / 1e6, out, digits };
}
{
  const r = render(20000);
  check(r.out.includes(r.digits), 'V01 the generated HTML contains the complete unknown digit run');
  check(html.includes("variationText[vi]>='0'&&variationText[vi]<='9'"),
    'V02 the variation fallback consumes a complete digit run');
  check(html.includes("movetext[i]>='0'&&movetext[i]<='9'"),
    'V03 the mainline fallback is linearised the same way');
}
{
  render(5000);
  const med = (n) => {
    const samples = [];
    for (let i = 0; i < 5; i++) samples.push(render(n).ms);
    samples.sort((a, b) => a - b);
    return samples[Math.floor(samples.length / 2)];
  };
  const a = med(5000), b = med(10000), c = med(20000);
  // 4x input should stay near 4x work (allow host jitter); the old fallback grew
  // quadratically and is additionally caught by V02.
  check(c / Math.max(a, 0.01) <= 8, 'V05 5KB..20KB render time stays bounded',
    { ms: [a, b, c], ratio: c / Math.max(a, 0.01) });
}
console.log('round188-stats-variation-linear: passed=' + passed + ' failed=' + failed + ' total=' + (passed + failed));
if (failed) process.exitCode = 1;
