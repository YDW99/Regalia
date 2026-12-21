#!/usr/bin/env node
// r67-bench.js — round-67 (T6/T7/T9): adversarial benchmark gate for the two
// linearized PGN parsers. Linearity is a BEHAVIORAL property — the v3 text
// sentinels (V3-45) are tripwires against regression to the known-bad forms;
// this harness makes the time bound itself executable. It extracts the
// SHIPPED implementations verbatim from the tree, checks the isomorphic-twin
// invariant (tablebase.js and stats.html must carry byte-identical
// _pgnFirstGameSplit bodies), and fails (exit 1) when any adversarial case
// exceeds BOUND_MS. Run by r62-negative-tests.sh as gate N8; also runnable
// standalone: node verifier/runs/r67-bench.js
//
// round-68 hardening (T1/T2/T3, CodeRabbit r67 outside-diff #1/#2):
//   T1 — the round-67 case-1 input was the escaping accident `' \\n'` (space,
//        backslash, letter n): NO real newline, so the case exercised nothing
//        and the gate was green for a case that tested nothing (false green).
//        Fixed to `' \n'`, and every case now carries an input SPEC whose
//        invariants are asserted by a meta check BEFORE benching (a case
//        whose declared class requires real newlines fails loudly when its
//        input contains none) — the benchmark's own inputs are guarded.
//   T2 — the round-67 harness called fn() synchronously and only checked
//        BOUND_MS after it returned: a regressed parser that ran for minutes
//        stalled the gate for minutes, and one that never returned made the
//        gate pass forever. Each case now runs in a CHILD process
//        (--case <name>); the parent spawns children serially with a hard
//        timeout (BOUND_MS*3), SIGKILLs the offender, reports the case name,
//        and fails the gate. Verdict = exit code + success marker (dual
//        proof, same as the r62 gate's N8 wiring).
//   T3 — the r62-negative-tests.sh gates N8a/N8b prove this harness RED on
//        the known-bad forms (round-66 lookbehind splitter, per-candidate
//        ']' rescan scanner); N8c proves the meta check fires on the
//        escaping accident; N8d proves the parent kills a dead-loop case.
//   round-169 (isolation): the parent only reads candidate source; each case
//        child receives that source via stdin, executes it in a minimal vm
//        context under Node's --permission read-only model when available,
//        and returns one token-authenticated JSON line that the trusted parent
//        validates (extra output / timeout / malformed results fail closed).
//        BOUND_MS and HARD_TIMEOUT_MS semantics are unchanged.
//
// Bound rationale (round67-audit.md §T8): worst observed case in the round-67
// sandbox was ~294ms ([FEN + 10MB spaces]); BOUND_MS = 1000ms keeps >3x
// headroom for slower machines while still failing ANY quadratic regression —
// the round-66 forms cost minutes at these exact input sizes (N8a/N8b make
// that claim executable instead of remembered).
//
// Copyright (C) 2026 Regalia
//
// AI-GEN: AI assisted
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
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const vm = require('vm');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const BOUND_MS = 1000;
const HARD_TIMEOUT_MS = BOUND_MS * 3; // parent kills a hung/regressed case
const N = 200000; // ~1.6-3.2MB adversarial inputs
const RESULT_MAX_BYTES = 64 * 1024;
const WORKER_ENV = {}; // minimal environment for the isolated candidate worker
const CAN_USE_PERMISSION =
  process.allowedNodeEnvironmentFlags.has('--permission') &&
  process.allowedNodeEnvironmentFlags.has('--allow-fs-read');
const RAW_JSON_STRINGIFY = JSON.stringify;
const RAW_STDOUT_WRITE = process.stdout.write.bind(process.stdout);
const HRTIME_BIGINT = process.hrtime.bigint.bind(process.hrtime);
let _selfPath = null;
function selfPath() {
  if (_selfPath === null) _selfPath = fs.realpathSync(__filename);
  return _selfPath;
}

let failures = 0;
function ok(msg) { console.log('ok: ' + msg); }
function fail(msg) { failures++; console.log('FAIL: ' + msg); }

function readTree(rel) {
  const f = path.join(ROOT, rel);
  if (!fs.existsSync(f)) { fail('missing file: ' + rel); return ''; }
  return fs.readFileSync(f, 'utf8');
}

// ---- case table -----------------------------------------------------------
// spec = the input-class invariants each case DECLARES about its own input;
// metaCheck() asserts them before benching (T1). A case whose class requires
// real newlines but whose built input contains none (the `' \\n'` escaping
// accident) fails the meta check and the gate — the benchmark input itself
// is guarded, not assumed.
const CASES = [
  // Splitter (r66-#2/#3 quadratic classes). Case 1 is the round-67 escaping
  // accident, fixed round-68: 100k space-blank LINES (space + real newline).
  { name: 'split: 100k space-blank pairs, no [', kind: 'split',
    spec: { realNewline: true, bracket: false },
    build: () => ' \n'.repeat(100000) },
  { name: 'split: 1M newlines', kind: 'split',
    spec: { realNewline: true },
    build: () => '\n'.repeat(1000000) },
  { name: 'split: 10MB single line', kind: 'split',
    spec: { realNewline: false },
    build: () => 'a'.repeat(10 * 1024 * 1024) },
  { name: 'split: 50k real games', kind: 'split',
    spec: { realNewline: true, bracket: true },
    build: () => '[Event "x"]\n\n'.repeat(50000) },
  // Header scanner (r66-#4 quadratic classes).
  { name: 'scan: [Event x x' + N + ' (no ])', kind: 'scan',
    spec: { closeBracket: false },
    build: () => '[Event x'.repeat(N) },
  { name: 'scan: [Event x\\n x' + N + ' + ]', kind: 'scan',
    spec: { realNewline: true, closeBracket: true },
    build: () => ('[Event x\n'.repeat(N)) + ']' },
  { name: 'scan: [A x' + N + ' + \\n + 1M spaces + ]', kind: 'scan',
    spec: { realNewline: true, closeBracket: true },
    build: () => ('[A '.repeat(N)) + '\n' + ' '.repeat(1000000) + ']' },
  { name: 'scan: quote-heavy x' + N, kind: 'scan',
    spec: { closeBracket: false },
    build: () => '"[E "a'.repeat(N) },
  { name: 'scan: [FEN + 10MB spaces (no ])', kind: 'scan',
    spec: { closeBracket: false },
    build: () => '[FEN ' + ' '.repeat(10 * 1024 * 1024) },
  { name: 'scan: 10MB single-line mixed tags', kind: 'scan',
    spec: { realNewline: false, bracket: true, closeBracket: true },
    build: () => '[Event "a"] [Site "b"] '.repeat(280000) },
];
// CASES-END (N8d negative anchor: a dead-loop case is inserted right before
// this marker in a mutated copy — do not move or delete this comment)

// Input meta check (T1): assert the built input satisfies the invariants the
// case's class declares. Failing this is a GATE failure, not a skip.
function metaCheck(c, input) {
  if (c.spec.realNewline === true && input.indexOf('\n') === -1) {
    return 'meta ' + c.name + ': input class requires real newlines but the built input contains none (escaping accident, e.g. \' \\n\' vs \' \n\'?)';
  }
  if (c.spec.realNewline === false && input.indexOf('\n') !== -1) {
    return 'meta ' + c.name + ': input class is newline-free but the built input contains a real newline';
  }
  if (c.spec.bracket === true && input.indexOf('[') === -1) {
    return 'meta ' + c.name + ': input class requires a \'[\' but the built input contains none';
  }
  if (c.spec.bracket === false && input.indexOf('[') !== -1) {
    return 'meta ' + c.name + ': input class must be \'[\'-free but the built input contains one';
  }
  if (c.spec.closeBracket === false && input.indexOf(']') !== -1) {
    return 'meta ' + c.name + ': input class must be \']\'-free but the built input contains one';
  }
  // round-69 (CodeRabbit PR#57 Minor): the mirror branch — a case declaring
  //   closeBracket: true must actually CONTAIN a ']'. Without this check a
  //   build() that drops the closing bracket (e.g. an escaping accident in
  //   the repeat literal) silently changed the case's input CLASS, and the
  //   benchmark then measured the wrong input while metaCheck reported the
  //   spec as satisfied.
  if (c.spec.closeBracket === true && input.indexOf(']') === -1) {
    return 'meta ' + c.name + ': input class requires a \']\' but the built input contains none';
  }
  return null;
}

// ---- verbatim extraction (read-only; never writes the tree) ---------------
// Isomorphic-twin invariant (V3-45 pins the same property textually; this is
// the runtime re-check on the extracted bodies).
// round-169 (#82): extract a function by its brace range (strings, template
//   literals, regex literals and comments are skipped) instead of relying on a
//   closing brace at column 0; a one-line helper must still be found intact.
function _braceEnd(src, open) {
  let depth = 0, i = open, n = src.length, prev = '';
  while (i < n) {
    const c = src[i];
    if (c === "'" || c === '"') {
      const q = c;
      i++;
      while (i < n && src[i] !== q) { if (src[i] === '\\') i++; i++; }
      i++;
      prev = q;
      continue;
    }
    if (c === '`') {
      i++;
      while (i < n && src[i] !== '`') { if (src[i] === '\\') i++; i++; }
      i++;
      prev = '`';
      continue;
    }
    if (c === '/' && src[i + 1] === '/') {
      while (i < n && src[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      i += 2;
      while (i + 1 < n && !(src[i] === '*' && src[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    if (c === '/' && /[=(:,![{;?&|+\-*%^~<>]/.test(prev || '')) {
      i++;
      let inClass = false;
      while (i < n) {
        const rc = src[i];
        if (rc === '\\') { i += 2; continue; }
        if (rc === '[') inClass = true;
        else if (rc === ']') inClass = false;
        else if (rc === '/' && !inClass) { i++; break; }
        else if (rc === '\n') break;
        i++;
      }
      prev = '/';
      continue;
    }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return i; }
    if (!/\s/.test(c)) prev = c;
    i++;
  }
  return -1;
}
function extractFunction(src, name) {
  const re = new RegExp('function\\s+' + name + '\\s*\\(');
  const m = re.exec(src);
  if (!m) return null;
  const open = src.indexOf('{', m.index + m[0].length);
  if (open < 0) return null;
  const end = _braceEnd(src, open);
  return end < 0 ? null : src.slice(m.index, end + 1);
}
// The header scanner block: from the cache decls to the "Extract FEN" anchor.
const scanRe = /  let _hs=0;\n  let _nb=text\.indexOf\('\]'\),_nbFrom=0,_nbWs=-1;[\s\S]*?\n  \}\n(?=  \/\/ Extract FEN if present)/;

function splitHelpers(src, fnText) {
  const names = Array.from(new Set(fnText.match(/_pgm[A-Za-z0-9_]*/g) || [])).sort();
  const helpers = [];
  for (const name of names) {
    const fn = extractFunction(src, name);
    if (!fn) { fail('splitter helper ' + name + ' not found'); return null; }
    helpers.push(fn);
  }
  return { names, helpers };
}
// ---- isolated candidate execution -----------------------------------------
// round-169 (#64): the parent never compiles or calls candidate code. The
// child reads its payload from stdin (no tree access), executes the candidate
// source inside a fresh minimal vm context, and reports one token-authenticated
// JSON line; the parent validates that line and decides pass/fail.
function compileCandidate(source) {
  if (!source || typeof source !== 'object') throw new Error('missing candidate source');
  const ctx = vm.createContext(Object.create(null));
  if (source.kind === 'split') {
    if (typeof source.fnText !== 'string' || !Array.isArray(source.helpers) ||
        source.helpers.some((h) => typeof h !== 'string')) throw new Error('bad split candidate source');
    const code = '(function(text){\n' + source.helpers.join('\n') + '\nreturn (' + source.fnText + ')(text);\n})';
    return vm.runInContext(code, ctx, { filename: 'candidate-tablebase.js' });
  }
  if (source.kind === 'scan') {
    if (typeof source.block !== 'string') throw new Error('bad scan candidate source');
    const code = '(function(text){\nconst headers={};\n' + source.block + '\nreturn headers;\n})';
    return vm.runInContext(code, ctx, { filename: 'candidate-stats.js' });
  }
  throw new Error('unknown candidate source kind');
}

function readStdin() {
  return new Promise((resolve, reject) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      data += chunk;
      if (data.length > 16 * 1024 * 1024) reject(new Error('worker payload too large'));
    });
    process.stdin.on('end', () => resolve(data));
    process.stdin.on('error', (e) => reject(e));
  });
}

function emitWorkerResult(token, caseName, body, exitCode) {
  const msg = { v: 1, token, case: caseName, ok: body.ok };
  if (body.ok) msg.ms = body.ms;
  else { msg.kind = body.kind; msg.message = body.message; }
  RAW_STDOUT_WRITE(RAW_JSON_STRINGIFY(msg) + '\n');
  process.exit(exitCode);
}

// ---- child mode: run ONE case, enforce the bound locally too --------------
async function runChildMain(name) {
  let token = '';
  try {
    const raw = await readStdin();
    let payload;
    try { payload = JSON.parse(raw); } catch (e) { throw new Error('worker payload is not JSON'); }
    if (!payload || typeof payload !== 'object' || payload.v !== 1 ||
        typeof payload.token !== 'string' || typeof payload.case !== 'string') {
      throw new Error('worker payload header invalid');
    }
    token = payload.token;
    if (payload.case !== name) throw new Error('worker payload case mismatch');
    const c = CASES.find((x) => x.name === name);
    if (!c) {
      emitWorkerResult(token, name, { ok: false, kind: 'error', message: 'no such case: ' + name }, 1);
      return;
    }
    let input;
    try {
      input = c.build();
    } catch (e) {
      emitWorkerResult(token, name, { ok: false, kind: 'error', message: 'bench ' + c.name + ': input build threw: ' + ((e && e.message) || String(e)) }, 1);
      return;
    }
    const metaErr = metaCheck(c, input);
    if (metaErr) {
      emitWorkerResult(token, name, { ok: false, kind: 'meta', message: metaErr }, 1);
      return;
    }
    const fn = compileCandidate(payload.source);
    const t0 = HRTIME_BIGINT();
    fn(input);
    const ms = Number(HRTIME_BIGINT() - t0) / 1e6;
    if (!Number.isFinite(ms) || ms < 0) throw new Error('non-finite candidate timing');
    if (ms >= BOUND_MS) {
      emitWorkerResult(token, name, { ok: false, kind: 'bound', message: 'bench ' + c.name + ': ' + ms.toFixed(1) + 'ms >= bound ' + BOUND_MS + 'ms' }, 1);
      return;
    }
    emitWorkerResult(token, name, { ok: true, ms }, 0);
  } catch (e) {
    emitWorkerResult(token, name, { ok: false, kind: 'error', message: 'bench ' + name + ': ' + ((e && e.message) || String(e)) }, 1);
  }
}

// ---- parent mode -----------------------------------------------------------
function spawnCase(c, source) {
  const token = crypto.randomBytes(16).toString('hex');
  const payload = RAW_JSON_STRINGIFY({ v: 1, token, case: c.name, source });
  const args = CAN_USE_PERMISSION
    ? ['--permission', '--allow-fs-read=' + selfPath(), selfPath(), '--case', c.name]
    : [__filename, '--case', c.name];
  // spawnSync is intentional: the trusted parent blocks until the child ends
  // or the hard timeout kills it (SIGKILL), and the child never shares the
  // parent's environment or working-directory reach.
  const res = spawnSync(process.execPath, args, {
    input: payload,
    encoding: 'utf8',
    timeout: HARD_TIMEOUT_MS,
    killSignal: 'SIGKILL',
    maxBuffer: RESULT_MAX_BYTES,
    env: WORKER_ENV,
    cwd: __dirname,
  });
  const label = 'bench ' + c.name;
  if (res.error) {
    if (res.error.code === 'ETIMEDOUT') {
      fail(label + ': child exceeded ' + HARD_TIMEOUT_MS +
           'ms hard timeout — killed (parser regression to a super-linear/hanging form?)');
    } else if (res.error.code === 'ENOBUFS') {
      fail(label + ': child output exceeded ' + RESULT_MAX_BYTES + ' bytes — extra output rejected');
    } else {
      fail(label + ': child spawn failed: ' + res.error.message);
    }
    return false;
  }
  if (res.signal) { fail(label + ': child terminated by signal ' + res.signal); return false; }
  if (res.stderr && res.stderr.length > 0) {
    fail(label + ': child wrote unexpected stderr (' + res.stderr.length + ' bytes): ' +
         res.stderr.slice(0, 160).replace(/\s+/g, ' '));
    return false;
  }
  const out = res.stdout || '';
  if (out.length === 0) {
    fail(label + ': child returned no result (exit ' + res.status + ')');
    return false;
  }
  const line = out.endsWith('\n') ? out.slice(0, -1) : out;
  if (!line || line.length > 4096 || line.includes('\n')) {
    fail(label + ': result channel must be exactly one JSON line (got ' + out.length + ' bytes)');
    return false;
  }
  let msg;
  try { msg = JSON.parse(line); } catch (e) {
    fail(label + ': result channel is not valid JSON');
    return false;
  }
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
    fail(label + ': result channel is not a JSON object');
    return false;
  }
  const keys = Object.keys(msg).sort().join(',');
  if (msg.v !== 1 || msg.token !== token || msg.case !== c.name || typeof msg.ok !== 'boolean') {
    fail(label + ': result channel header mismatch (version/token/case/ok)');
    return false;
  }
  if (msg.ok) {
    if (keys !== 'case,ms,ok,token,v' || !Number.isFinite(msg.ms) || msg.ms < 0 || msg.ms >= BOUND_MS) {
      fail(label + ': result channel reported invalid success payload');
      return false;
    }
    if (res.status !== 0) {
      fail(label + ': result channel ok=true but child exit=' + res.status);
      return false;
    }
    console.log('ok: ' + label + ': ' + msg.ms.toFixed(1) + 'ms (bound ' + BOUND_MS + 'ms)');
    return true;
  }
  if (keys !== 'case,kind,message,ok,token,v' ||
      !['meta', 'bound', 'error'].includes(msg.kind) ||
      typeof msg.message !== 'string' || msg.message.length === 0 || msg.message.length > 1000) {
    fail(label + ': result channel reported invalid failure payload');
    return false;
  }
  if (res.status === 0) {
    fail(label + ': result channel ok=false but child exit=0');
    return false;
  }
  fail(msg.message);
  return false;
}

async function main() {
  const argIdx = process.argv.indexOf('--case');
  if (argIdx !== -1) {
    await runChildMain(process.argv[argIdx + 1]);
    return;
  }

  // Parent: structural checks first (fail-closed before any timing run).
  // The parent reads candidate text only; candidate code is compiled and run
  // exclusively inside the isolated child process.
  const tb = readTree('src/main/assets/chess.src/tablebase.js');
  const st = readTree('src/main/assets/stats.html');
  const tbFn = extractFunction(tb, '_pgnFirstGameSplit');
  const stFn = extractFunction(st, '_pgnFirstGameSplit');
  let splitSource = null;
  if (!tbFn || !stFn) {
    fail('_pgnFirstGameSplit not found in ' + (!tbFn ? 'tablebase.js' : 'stats.html'));
  } else if (tbFn !== stFn) {
    fail('twin _pgnFirstGameSplit bodies differ between tablebase.js and stats.html');
  } else {
    ok('twin _pgnFirstGameSplit bodies byte-identical (' + tbFn.length + ' chars)');
    const tbH = splitHelpers(tb, tbFn);
    const stH = splitHelpers(st, stFn);
    if (tbH && stH && JSON.stringify(tbH.names) === JSON.stringify(stH.names) &&
        JSON.stringify(tbH.helpers) === JSON.stringify(stH.helpers)) {
      ok('twin splitter helper sets identical (' + tbH.names.join(',') + ')');
      splitSource = { kind: 'split', fnText: tbFn, helpers: tbH.helpers };
    } else if (tbH && stH && JSON.stringify(tbH.names) === JSON.stringify(stH.names)) {
      fail('twin splitter helper bodies differ (' + tbH.names.join(',') + ')');
    } else {
      fail('twin splitter helper sets differ');
    }
  }
  let scanSource = null;
  const stScan = st.match(scanRe);
  if (!stScan) {
    fail('monotonic-cache header scanner block not found in stats.html');
  } else if (!/const _nextClose=\(from\)=>\{/.test(stScan[0]) || !/const _nextNl=\(from\)=>\{/.test(stScan[0])) {
    fail('scanner block is missing the monotonic cache helpers');
  } else {
    ok('monotonic-cache scanner block extracted verbatim from stats.html');
    scanSource = { kind: 'scan', block: stScan[0] };
  }
  if (failures > 0) {
    console.log('R67-BENCH FAILED: ' + failures);
    process.exit(1);
  }

  // Serial isolated children — one case per process, each under the parent's
  // hard timeout (T2). A hung child is killed and NAMED; the gate cannot be
  // stalled past HARD_TIMEOUT_MS per case, and can never hang forever.
  for (const c of CASES) {
    spawnCase(c, c.kind === 'split' ? splitSource : scanSource);
  }

  console.log(failures === 0 ? 'R67-BENCH OK' : 'R67-BENCH FAILED: ' + failures);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => { fail('harness error: ' + (e && e.stack || e)); process.exit(1); });
