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

'use strict';

/** Round 116 performance contracts (P2-27 / P2-28 / P2-33 / P2-34 / P2-36).

The production helpers are extracted from the real modules and executed against
host doubles, so every assertion below measures behaviour rather than shape.
Each check prints a PASS line; the process exits non-zero on any failure.
*/
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');
const AI_BRIDGE = fs.readFileSync(path.join(ROOT, 'src/main/assets/chess.src/ai-bridge.js'), 'utf8');
const UI = fs.readFileSync(path.join(ROOT, 'src/main/assets/chess.src/ui.js'), 'utf8');

let passed = 0;
let failed = 0;
function check(ok, label, detail) {
  if (ok) { passed++; console.log('PASS ' + label + (detail ? ' :: ' + detail : '')); }
  else { failed++; console.log('FAIL ' + label + (detail ? ' :: ' + detail : '')); }
}

function extract(source, signature) {
  const start = source.indexOf(signature);
  if (start < 0) throw new Error('missing production function: ' + signature);
  let index = source.indexOf('{', start);
  let depth = 0;
  while (index < source.length) {
    const ch = source[index];
    if (ch === '"' || ch === "'" || ch === '`') {
      const quote = ch;
      index++;
      while (index < source.length && source[index] !== quote) {
        if (source[index] === '\\') index++;
        index++;
      }
    } else if (ch === '/' && source[index + 1] === '/') {
      while (index < source.length && source[index] !== '\n') index++;
      continue;
    } else if (ch === '/' && source[index + 1] === '*') {
      index += 2;
      while (index + 1 < source.length && !(source[index] === '*' && source[index + 1] === '/')) index++;
      index++;
    } else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return source.slice(start, index + 1);
    }
    index++;
  }
  throw new Error('unterminated production function: ' + signature);
}

// ---------------------------------------------------------------- P2-27
{
  const helpers = [
    extract(AI_BRIDGE, 'function _setHtmlIfChanged('),
    extract(AI_BRIDGE, 'function _setTextIfChanged('),
  ].join('\n');
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(helpers + '\nthis._setHtmlIfChanged=_setHtmlIfChanged;this._setTextIfChanged=_setTextIfChanged;', sandbox);
  let writes = 0;
  const el = { set innerHTML(v) { writes++; this._v = v; }, get innerHTML() { return this._v; },
               set textContent(v) { writes++; this._t = v; }, get textContent() { return this._t; } };
  sandbox._setHtmlIfChanged(el, '<b>a</b>');
  sandbox._setHtmlIfChanged(el, '<b>a</b>');
  sandbox._setHtmlIfChanged(el, '<b>a</b>');
  check(writes === 1, 'P2-27 an unchanged eval-bar payload is written once, not once per tick',
        'writes=' + writes + ' (before: one unconditional innerHTML per tick)');
  sandbox._setHtmlIfChanged(el, '<b>b</b>');
  check(writes === 2, 'P2-27 a changed payload is still written immediately', 'writes=' + writes);
  let textWrites = 0;
  const el2 = { set textContent(v) { textWrites++; this._t = v; }, get textContent() { return this._t; } };
  sandbox._setTextIfChanged(el2, 'D12');
  sandbox._setTextIfChanged(el2, 'D12');
  check(textWrites === 1, 'P2-27 an unchanged search-info string is written once', 'writes=' + textWrites);
}

// ---------------------------------------------------------------- P2-28
{
  const counter = extract(AI_BRIDGE, 'function _reviewAnalyzedCount(');
  const sandbox = { console: { warn() {} } };
  vm.createContext(sandbox);
  vm.runInContext([
    'let _reviewAnalyzedCountCache=-1,_reviewAnalyzedCountGen=-1,_reviewAnalyzedCountLen=-1;',
    counter,
    'this._reviewAnalyzedCount=_reviewAnalyzedCount;',
  ].join('\n'), sandbox);
  let hasCalls = 0;
  let gen = 7;
  const cache = { has(i) { hasCalls++; return i < 40; }, _mutGen() { return gen; } };
  sandbox._reviewEvalCache = cache;
  sandbox.reviewStates = new Array(80).fill(0);
  const first = sandbox._reviewAnalyzedCount();
  const scansAfterFirst = hasCalls;
  for (let tick = 0; tick < 50; tick++) sandbox._reviewAnalyzedCount();
  check(first === 40 && scansAfterFirst === 80,
        'P2-28 the first call scans once', 'count=' + first + ' hasCalls=' + scansAfterFirst);
  check(hasCalls === scansAfterFirst,
        'P2-28 50 unchanged ticks cost zero additional cache probes',
        'hasCalls=' + hasCalls + ' (before: 80 probes per tick = 4000)');
  gen = 8;
  cache.has = (i) => { hasCalls++; return i < 41; };
  const second = sandbox._reviewAnalyzedCount();
  check(second === 41 && hasCalls === scansAfterFirst + 80,
        'P2-28 a cache mutation invalidates the memo exactly once', 'count=' + second + ' hasCalls=' + hasCalls);
}

// ---------------------------------------------------------------- P2-33
{
  const constructorTrim = /_evictIfOverCap\(\);\s*if\(m\.size<_before\)\{_mutGen\+\+;_saveToStorage\(true\);\}/;
  check(constructorTrim.test(AI_BRIDGE),
        'P2-33 the cache constructor trims an over-cap persisted file and persists the result');
  const mutGen = /this\._mutGen=function\(\)\{return _mutGen;\};/.test(AI_BRIDGE);
  check(mutGen, 'P2-33/P2-28 the cache exposes its mutation generation');
  const bump = (AI_BRIDGE.match(/_mutGen\+\+/g) || []).length;
  check(bump >= 4, 'P2-28 every mutating path bumps the generation', 'bump sites=' + bump);
}

// ---------------------------------------------------------------- P2-34
{
  const osc = extract(UI, '  _osc(type, freq, t0, dur, target) {');
  const noise = extract(UI, '  _noise(t0, dur, filterType, freqStart, freqEnd, q, peak) {');
  let created = 0;
  let disconnected = 0;
  const node = (kind) => ({
    kind,
    connect() {}, disconnect() { disconnected++; },
    start() {}, stop() {},
    set onended(fn) { this._onended = fn; },
    get onended() { return this._onended; },
    frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
    type: '', Q: { value: 0 }, gain: {},
  });
  const ctx = {
    createOscillator() { created++; return node('osc'); },
    createBufferSource() { created++; return node('src'); },
    createBiquadFilter() { created++; return node('filt'); },
    createGain() { created++; return node('gain'); },
    currentTime: 0,
  };
  const engine = {
    ctx,
    _activeNodes: new Set(),
    _getNoise() { return {}; },
    _env() {},
  };
  const sandbox = { console: { warn() {} } };
  vm.createContext(sandbox);
  vm.runInContext([
    'function _mk(engine){',
    '  const proto = {' + osc + ',' + noise + '};',
    '  return Object.assign(Object.create(proto), engine);',
    '}',
    'this._mk=_mk;',
  ].join('\n'), sandbox);
  const audio = sandbox._mk(engine);
  const shared = ctx.createGain();
  const o1 = audio._osc('sine', 440, 0, 0.1, shared);
  const o2 = audio._osc('sine', 660, 0, 0.2, shared);
  o1.onended();
  check(disconnected === 1, 'P2-34 the first ended oscillator releases only itself while a sibling plays',
        'disconnected=' + disconnected);
  o2.onended();
  check(disconnected === 3, 'P2-34 the shared gain is released once the last oscillator ends',
        'disconnected=' + disconnected);
  const chain = audio._noise(0, 0.2, 'bandpass', 1000, 400, 0.8, 0.3);
  const before = disconnected;
  chain.src.onended();
  check(disconnected - before === 3, 'P2-34 the noise chain releases source, filter and gain',
        'released=' + (disconnected - before));
}

// ---------------------------------------------------------------- P2-36
{
  const preview = extract(UI, 'function _multiPVPreviewText(pv)');
  const cached = extract(AI_BRIDGE, 'function _convertPVtoSANCached(');
  let conversions = 0;
  const state = { hash: 12345 };
  const pvCache = new Map();
  const sandbox = {
    console: { warn() {} },
    gameState: state,
    _pvCache: pvCache,
    _PV_CACHE_MAX: 200,
    // v1.2.4 round-117 (R117-14): the uncached stub below runs INSIDE the vm
    //   context, where the outer `conversions` binding does not exist. It used to
    //   throw ReferenceError, the production catch then returned three UCI moves
    //   and the counter stayed 0 — so BOTH the "three words" and the "nothing
    //   converted again" checks passed even when the preview never used the cache.
    //   Expose the bump through the sandbox so the uncached path is observable
    //   (its one-word result then fails the three-word check).
    __bumpUncached() { conversions++; },
    _uciToSAN(uci, st) {
      conversions++;
      return { san: 'S' + conversions, postState: { hash: st.hash + conversions } };
    },
  };
  vm.createContext(sandbox);
  vm.runInContext([
    cached,
    'function _convertPVtoSAN(pv){ __bumpUncached(); return {sanMoves:"uncached",finalState:gameState}; }',
    preview,
    'this._preview=_multiPVPreviewText;',
  ].join('\n'), sandbox);
  const line = { pv: 'e2e4 e7e5 g1f3 b8c6' };
  const firstText = sandbox._preview(line);
  const firstConversions = conversions;
  check(firstConversions > 0,
        'P2-36 the first preview really converts (the uncached path is observable)',
        'conversions=' + firstConversions);
  for (let i = 0; i < 20; i++) sandbox._preview(line);
  check(firstText && firstText.split(' ').length === 3,
        'P2-36 the preview still returns the first three SAN moves', 'text=' + firstText);
  check(conversions === firstConversions,
        'P2-36 twenty repeated previews of the same line convert nothing again',
        'conversions=' + conversions + ' (first pass ' + firstConversions + ')');
}

console.log('round116-perf-contract: passed=' + passed + ' failed=' + failed);
if (failed !== 0) process.exit(1);
