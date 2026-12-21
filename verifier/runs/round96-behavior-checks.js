#!/usr/bin/env node
/* v1.2.4 round-96 (W2-3): repository-owned behavioural contracts for the
 *   four P1 product bugs. Run from the repository ROOT:
 *       node verifier/runs/round96-behavior-checks.js
 *
 *   The Kimi K3.1 Pro review used EXTERNAL verifier/v14/* probes that are
 *   NOT part of this repository. These are independent re-implementations
 *   against the real shipped sources; no external path is referenced.
 *
 *   round-169 (#64): candidate source is only executed in an isolated child
 *   Node process (stdin source/inputs, minimal env/cwd, --permission
 *   read-only model when available). The parent reads candidate text, validates
 *   the single-line token-authenticated JSON result channel, and decides every
 *   verdict itself.
 *   round-171 (#33): stats-parse / setters build their sandbox inside a CLEAN vm
 *   realm (Object.create(null)) with in-realm document/localStorage/console stubs —
 *   no host console/Object/JSON/Function binding is reachable from candidate code,
 *   so a candidate can no longer obtain host process or rewrite the token line.
 */
'use strict';

// v1.2.4 round-185 (round-185): scan for the first
// inline <script> block without a backtracking HTML-parsing regexp.
function _extractFirstInlineScript(html){
  const source=String(html||'');
  const lower=source.toLowerCase();
  let cursor=0;
  while(cursor<lower.length){
    const open=lower.indexOf('<script',cursor);
    if(open<0)return null;
    const boundary=lower.charAt(open+7);
    if(boundary && !' \t\r\n\f>/'.includes(boundary)){cursor=open+7;continue;}
    const tagEnd=lower.indexOf('>',open+7);
    if(tagEnd<0)return null;
    const attrs=lower.slice(open+7,tagEnd).replace(/\s+/g,'');
    if(attrs.includes('src=')){cursor=tagEnd+1;continue;}
    const close=lower.indexOf('</script',tagEnd+1);
    if(close<0)return null;
    const closeEnd=lower.indexOf('>',close+8);
    if(closeEnd<0)return null;
    return source.slice(tagEnd+1,close);
  }
  return null;
}
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const ISOLATED_FLAG = '--isolated-worker';
const WORKER_TIMEOUT_MS = 5000;
const RESULT_MAX_BYTES = 1024 * 1024;
const WORKER_ENV = {};
const CAN_USE_PERMISSION =
  process.allowedNodeEnvironmentFlags.has('--permission') &&
  process.allowedNodeEnvironmentFlags.has('--allow-fs-read');
const RAW_JSON_STRINGIFY = JSON.stringify;
const RAW_STDOUT_WRITE = process.stdout.write.bind(process.stdout);
let _selfPath = null;
function selfPath() {
  if (_selfPath === null) _selfPath = fs.realpathSync(__filename);
  return _selfPath;
}

const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('PASS ' + name); }
  else { failed++; console.log('FAIL ' + name + (detail ? ' :: ' + detail : '')); }
}

// ------------------------------------------------- isolated worker protocol ---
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

// Trusted parent: spawn one isolated child, then strictly validate the channel.
function runIsolated(stage, job) {
  const token = crypto.randomBytes(16).toString('hex');
  const payload = RAW_JSON_STRINGIFY({ v: 1, token, stage, job });
  const args = CAN_USE_PERMISSION
    ? ['--permission', '--allow-fs-read=' + selfPath(), selfPath(), ISOLATED_FLAG, stage]
    : [__filename, ISOLATED_FLAG, stage];
  const res = spawnSync(process.execPath, args, {
    input: payload,
    encoding: 'utf8',
    timeout: WORKER_TIMEOUT_MS,
    killSignal: 'SIGKILL',
    maxBuffer: RESULT_MAX_BYTES,
    env: WORKER_ENV,
    cwd: __dirname,
  });
  if (res.error) {
    if (res.error.code === 'ETIMEDOUT') {
      throw new Error('isolated ' + stage + ' worker exceeded ' + WORKER_TIMEOUT_MS + 'ms timeout');
    }
    if (res.error.code === 'ENOBUFS') {
      throw new Error('isolated ' + stage + ' worker output exceeded ' + RESULT_MAX_BYTES +
        ' bytes — extra output rejected');
    }
    throw new Error('isolated ' + stage + ' worker spawn failed: ' + res.error.message);
  }
  if (res.signal) throw new Error('isolated ' + stage + ' worker terminated by signal ' + res.signal);
  if (res.stderr && res.stderr.length > 0) {
    throw new Error('isolated ' + stage + ' worker wrote unexpected stderr (' + res.stderr.length +
      ' bytes): ' + res.stderr.slice(0, 160).replace(/\s+/g, ' '));
  }
  return decodeWorkerLine(res.stdout || '', token, stage, res.status);
}

// v1.2.4 round-172 (G1): the parent's result-channel decoder is a pure function so the
//   fail-closed branches (wrong token / forged extras / multi-line / wrong stage) can be
//   exercised directly with synthesized lines — a candidate can never reach this code.
function decodeWorkerLine(out, token, stage, status) {
  if (out.length === 0) {
    throw new Error('isolated ' + stage + ' worker returned no result (exit ' + status + ')');
  }
  const line = out.endsWith('\n') ? out.slice(0, -1) : out;
  if (!line || line.length > 4 * 1024 * 1024 || line.includes('\n')) {
    throw new Error('isolated ' + stage + ' worker result channel must be exactly one JSON line (got ' +
      out.length + ' bytes)');
  }
  let msg;
  try { msg = JSON.parse(line); } catch (e) {
    throw new Error('isolated ' + stage + ' worker result channel is not valid JSON');
  }
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
    throw new Error('isolated ' + stage + ' worker result is not a JSON object');
  }
  const keys = Object.keys(msg).sort().join(',');
  if (keys !== 'data,ok,stage,token,v') {
    throw new Error('isolated ' + stage + ' worker result has unexpected fields: ' + keys);
  }
  if (msg.v !== 1 || msg.token !== token || msg.stage !== stage || typeof msg.ok !== 'boolean') {
    throw new Error('isolated ' + stage + ' worker result header mismatch');
  }
  if (!msg.ok) {
    if (status === 0) throw new Error('isolated ' + stage + ' worker reported failure with exit 0');
    const detail = typeof msg.data === 'string' && msg.data ? msg.data.slice(0, 400) : 'candidate evaluation failed';
    throw new Error('isolated ' + stage + ' worker failed: ' + detail);
  }
  if (status !== 0) {
    throw new Error('isolated ' + stage + ' worker reported success with exit ' + status);
  }
  return msg.data;
}

// ---- parent-side result-channel validation ---------------------------------
function validateSplitResults(data, requests) {
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
      Object.keys(data).sort().join(',') !== 'results') {
    throw new Error('isolated split result has invalid top-level fields');
  }
  const results = data.results;
  if (!results || typeof results !== 'object' || Array.isArray(results)) {
    throw new Error('isolated split results container invalid');
  }
  const gotIds = Object.keys(results).sort();
  const wantIds = requests.map((r) => r.id).sort();
  if (gotIds.length !== wantIds.length || gotIds.some((k, i) => k !== wantIds[i])) {
    throw new Error('isolated split result ids mismatch');
  }
  for (const req of requests) {
    const entry = results[req.id];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new Error('isolated split result entry invalid for ' + req.id);
    }
    const gotKeys = Object.keys(entry).sort();
    const wantKeys = req.which.slice().sort();
    if (gotKeys.length !== wantKeys.length || gotKeys.some((k, i) => k !== wantKeys[i])) {
      throw new Error('isolated split result fields mismatch for ' + req.id);
    }
    for (const name of req.which) {
      const blocks = entry[name];
      if (!Array.isArray(blocks) || blocks.length > 64) {
        throw new Error('isolated split block list invalid for ' + req.id + '/' + name);
      }
      let total = 0;
      for (const blk of blocks) {
        if (typeof blk !== 'string' || blk.length > 8192) {
          throw new Error('isolated split block invalid for ' + req.id + '/' + name);
        }
        total += blk.length;
      }
      if (total > 65536) {
        throw new Error('isolated split output too large for ' + req.id + '/' + name);
      }
    }
  }
  return results;
}

function validateParsedResults(data, inputs) {
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
      Object.keys(data).sort().join(',') !== 'results') {
    throw new Error('isolated stats-parse result has invalid top-level fields');
  }
  const results = data.results;
  if (!results || typeof results !== 'object' || Array.isArray(results)) {
    throw new Error('isolated stats-parse results container invalid');
  }
  const gotIds = Object.keys(results).sort();
  const wantIds = inputs.map((i) => i.id).sort();
  if (gotIds.length !== wantIds.length || gotIds.some((k, i) => k !== wantIds[i])) {
    throw new Error('isolated stats-parse result ids mismatch');
  }
  for (const inp of inputs) {
    const r = results[inp.id];
    if (!r || typeof r !== 'object' || Array.isArray(r) || typeof r.present !== 'boolean') {
      throw new Error('isolated stats-parse result invalid for ' + inp.id);
    }
    if (!r.present) {
      if (Object.keys(r).sort().join(',') !== 'present') {
        throw new Error('isolated stats-parse absent result has extra fields for ' + inp.id);
      }
      continue;
    }
    const keys = Object.keys(r).sort().join(',');
    if (keys !== 'headers,moves,multiGameIsFalse,multiGameIsTrue,present,startFENIsNull') {
      throw new Error('isolated stats-parse result fields mismatch for ' + inp.id + ': ' + keys);
    }
    if (typeof r.multiGameIsTrue !== 'boolean' || typeof r.multiGameIsFalse !== 'boolean' ||
        typeof r.startFENIsNull !== 'boolean') {
      throw new Error('isolated stats-parse booleans invalid for ' + inp.id);
    }
    if (r.moves !== null) {
      if (!Array.isArray(r.moves) || r.moves.length > 64) {
        throw new Error('isolated stats-parse moves invalid for ' + inp.id);
      }
      for (const m of r.moves) {
        if (m !== null && (typeof m !== 'string' || m.length > 256)) {
          throw new Error('isolated stats-parse move invalid for ' + inp.id);
        }
      }
    }
    const h = r.headers;
    if (!h || typeof h !== 'object' || Array.isArray(h) ||
        Object.keys(h).sort().join(',') !== 'Event,Result,Site') {
      throw new Error('isolated stats-parse headers invalid for ' + inp.id);
    }
    for (const k of ['Event', 'Site', 'Result']) {
      if (h[k] !== null && (typeof h[k] !== 'string' || h[k].length > 1024)) {
        throw new Error('isolated stats-parse header invalid for ' + inp.id + '.' + k);
      }
    }
  }
  return results;
}

function validateTokenResults(data, inputs) {
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
      Object.keys(data).sort().join(',') !== 'results') {
    throw new Error('isolated stats-tokens result has invalid top-level fields');
  }
  const results = data.results;
  if (!results || typeof results !== 'object' || Array.isArray(results)) {
    throw new Error('isolated stats-tokens results container invalid');
  }
  const gotIds = Object.keys(results).sort();
  const wantIds = inputs.map((i) => i.id).sort();
  if (gotIds.length !== wantIds.length || gotIds.some((k, i) => k !== wantIds[i])) {
    throw new Error('isolated stats-tokens result ids mismatch');
  }
  for (const inp of inputs) {
    const tokens = results[inp.id];
    if (!Array.isArray(tokens) || tokens.length > 128) {
      throw new Error('isolated stats-tokens list invalid for ' + inp.id);
    }
    for (const t of tokens) {
      if (typeof t !== 'string' || t.length > 128) {
        throw new Error('isolated stats-token invalid for ' + inp.id);
      }
    }
  }
  return results;
}

function validateEncVal(e, where) {
  if (!e || typeof e !== 'object' || Array.isArray(e) || typeof e.t !== 'string') {
    throw new Error('isolated setters encoded value invalid at ' + where);
  }
  if (e.t === 'number') {
    if (typeof e.finite !== 'boolean' || typeof e.v !== 'number' ||
        (e.finite && !Number.isFinite(e.v))) {
      throw new Error('isolated setters number invalid at ' + where);
    }
  } else if (e.t === 'string') {
    if (typeof e.v !== 'string' || e.v.length > 256) {
      throw new Error('isolated setters string invalid at ' + where);
    }
  } else if (e.t === 'boolean') {
    if (typeof e.v !== 'boolean') throw new Error('isolated setters boolean invalid at ' + where);
  } else if (e.t !== 'undefined' && e.t !== 'null' && e.t !== 'other') {
    throw new Error('isolated setters value type invalid at ' + where);
  }
  return e;
}

function validateSetterResults(data, count) {
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
      Object.keys(data).sort().join(',') !== 'results' || !Array.isArray(data.results)) {
    throw new Error('isolated setters result has invalid top-level fields');
  }
  if (data.results.length !== count) {
    throw new Error('isolated setters result count mismatch (' + data.results.length + ' vs ' + count + ')');
  }
  for (let i = 0; i < count; i++) {
    const r = data.results[i];
    if (!r || typeof r !== 'object' || Array.isArray(r) ||
        Object.keys(r).sort().join(',') !== 'bridgeArg,moveOverhead,skillLevel') {
      throw new Error('isolated setters result entry invalid at ' + i);
    }
    validateEncVal(r.bridgeArg, 'results[' + i + '].bridgeArg');
    validateEncVal(r.moveOverhead, 'results[' + i + '].moveOverhead');
    validateEncVal(r.skillLevel, 'results[' + i + '].skillLevel');
  }
  return data.results;
}

function valIs(e, expected) {
  if (typeof expected === 'number') return e.t === 'number' && e.finite === true && e.v === expected;
  if (expected === null) return e.t === 'null';
  if (expected === undefined) return e.t === 'undefined';
  if (typeof expected === 'string') return e.t === 'string' && e.v === expected;
  if (typeof expected === 'boolean') return e.t === 'boolean' && e.v === expected;
  return false;
}
function fmtEnc(e) {
  if (e.t === 'number') return e.finite ? String(e.v) : 'non-finite';
  if (e.t === 'string') return e.v;
  if (e.t === 'boolean') return String(e.v);
  return e.t;
}

// --------------------------------------------------------- isolated child ---
function compileSplitSource(src, filename) {
  if (!src || typeof src !== 'object' || typeof src.fnText !== 'string' || !Array.isArray(src.helpers) ||
      src.helpers.some((h) => typeof h !== 'string')) {
    throw new Error('invalid split candidate source');
  }
  const ctx = vm.createContext(Object.create(null));
  const code = '(function(text){\n' + src.helpers.join('\n') + '\nreturn (' + src.fnText + ')(text);\n})';
  return vm.runInContext(code, ctx, { filename: filename });
}

function runSplitStage(job) {
  if (!job.sources || typeof job.sources !== 'object' || !Array.isArray(job.requests)) {
    throw new Error('invalid split job');
  }
  const fns = {};
  const smokeInput = '[Event "Smoke"]\n\n1. e4 *';
  for (const name of Object.keys(job.sources)) {
    const fn = compileSplitSource(job.sources[name], 'candidate-' + name);
    const smoke = fn(smokeInput);
    if (!Array.isArray(smoke) || smoke.length !== 1) {
      throw new Error(name + ': splitter helper extraction smoke failed');
    }
    fns[name] = fn;
  }
  const results = {};
  for (const req of job.requests) {
    if (!req || typeof req.id !== 'string' || typeof req.text !== 'string' ||
        !Array.isArray(req.which) || req.which.length === 0) {
      throw new Error('invalid split request');
    }
    if (Object.prototype.hasOwnProperty.call(results, req.id)) throw new Error('duplicate split request id');
    const entry = {};
    for (const name of req.which) {
      if (!Object.prototype.hasOwnProperty.call(fns, name)) throw new Error('unknown split source: ' + name);
      const value = fns[name](req.text);
      if (!Array.isArray(value)) throw new Error(name + ': splitter did not return an array');
      const blocks = [];
      for (const blk of value) {
        if (typeof blk !== 'string') throw new Error(name + ': splitter returned a non-string block');
        blocks.push(blk);
      }
      entry[name] = blocks;
    }
    results[req.id] = entry;
  }
  return { results };
}

// v1.2.4 round-171 (#33): in-realm sandbox preamble for stats-parse / setters. This
//   string is evaluated inside a fresh vm context and only uses that realm's own
//   built-ins — no host function or object is ever placed on the global.
const CLEAN_SANDBOX_PREAMBLE = `(function(){
  function __mkEl(){return {style:{},classList:{add:function(){},remove:function(){},toggle:function(){},contains:function(){return false;}},
    addEventListener:function(){},removeEventListener:function(){},appendChild:function(){},setAttribute:function(){},getAttribute:function(){return null;},
    querySelector:function(){return null},querySelectorAll:function(){return []},innerHTML:'',textContent:'',title:'',
    clientHeight:100,clientWidth:100,getContext:function(){return null},remove:function(){},focus:function(){},click:function(){},
    dataset:{},disabled:false,value:'',checked:false};}
  globalThis.console = {warn:function(){},log:function(){},error:function(){}};
  globalThis.setTimeout = function(){return 0};
  globalThis.clearTimeout = function(){};
  globalThis.setInterval = function(){return 0};
  globalThis.clearInterval = function(){};
  globalThis.queueMicrotask = function(){};
  globalThis.requestAnimationFrame = function(){return 0};
  globalThis.cancelAnimationFrame = function(){};
  globalThis.performance = {now:function(){return 0}};
  globalThis.addEventListener = function(){};
  globalThis.removeEventListener = function(){};
  globalThis.dispatchEvent = function(){return true};
  globalThis.innerWidth = 400;
  globalThis.innerHeight = 800;
  globalThis.devicePixelRatio = 2;
  globalThis.navigator = {language:'zh-CN',userAgent:'node'};
  globalThis.location = {href:'file:///android_asset/chess.html',protocol:'file:'};
  globalThis.btoa = function(){return ''};
  globalThis.atob = function(){return ''};
  globalThis.matchMedia = function(){return {matches:false,addEventListener:function(){},removeEventListener:function(){}}};
  globalThis.getComputedStyle = function(){return {getPropertyValue:function(){return ''}}};
  var __lsMap = new Map();
  globalThis.localStorage = {getItem:function(k){return __lsMap.has(k)?__lsMap.get(k):null;},
    setItem:function(k,v){__lsMap.set(k,String(v));},removeItem:function(k){__lsMap.delete(k);},clear:function(){__lsMap.clear();}};
  var __content = __mkEl();
  globalThis.__mkEl = __mkEl;
  globalThis.document = { getElementById:function(id){return id==='content'?__content:null;},
    querySelector:function(){return null;},querySelectorAll:function(){return [];},
    createElement:function(){return __mkEl();},createTextNode:function(){return {};},
    addEventListener:function(){},removeEventListener:function(){} };
  globalThis.window = globalThis;
  globalThis.self = globalThis;
})();`;

function encodeParseResult(r) {
  if (!r || typeof r !== 'object') return { present: false };
  const h = (r.headers && typeof r.headers === 'object') ? r.headers : {};
  return {
    present: true,
    multiGameIsTrue: r.multiGame === true,
    multiGameIsFalse: r.multiGame === false,
    moves: Array.isArray(r.moves)
      ? r.moves.map((m) => (m && typeof m.notation === 'string') ? m.notation : null)
      : null,
    headers: {
      Event: typeof h.Event === 'string' ? h.Event : null,
      Site: typeof h.Site === 'string' ? h.Site : null,
      Result: typeof h.Result === 'string' ? h.Result : null,
    },
    startFENIsNull: r.startFEN === null,
  };
}

function runStatsParseStage(job) {
  if (typeof job.statsScript !== 'string' || typeof job.sandboxFactory !== 'string' ||
      !Array.isArray(job.inputs)) {
    throw new Error('invalid stats-parse job');
  }
  if (typeof job.statsScript !== 'string' || !Array.isArray(job.inputs) ||
      typeof job.sandboxFactory !== 'string') {
    throw new Error('invalid stats-parse job');
  }
  // v1.2.4 round-171 (#33): build the sandbox INSIDE a clean realm. The old path used
  //   new Function('vm', ...) on the host with the factory text — candidate code could
  //   obtain the host Function/process, and the setters stage exposed host console.
  //   Nothing from the host realm is passed in here: all stubs come from the preamble.
  const statsBox = vm.createContext(Object.create(null));
  vm.runInContext(CLEAN_SANDBOX_PREAMBLE, statsBox, { filename: 'sandbox-stub.js' });
  vm.runInContext(job.statsScript, statsBox, { filename: 'stats.html' });
  const results = {};
  for (const inp of job.inputs) {
    if (!inp || typeof inp.id !== 'string' || typeof inp.pgn !== 'string') {
      throw new Error('invalid stats-parse input');
    }
    const r = vm.runInContext('parsePGN(' + RAW_JSON_STRINGIFY(inp.pgn) + ')', statsBox);
    results[inp.id] = encodeParseResult(r);
  }
  return { results };
}

function runStatsTokensStage(job) {
  if (typeof job.braceFragment !== 'string' || !Array.isArray(job.inputs)) {
    throw new Error('invalid stats-tokens job');
  }
  const results = {};
  for (const inp of job.inputs) {
    if (!inp || typeof inp.id !== 'string' || typeof inp.pgn !== 'string') {
      throw new Error('invalid stats-tokens input');
    }
    const ctx = vm.createContext(Object.create(null));
    vm.runInContext('globalThis.console = { warn(){}, log(){} };', ctx);
    const code = 'let moveText = ' + RAW_JSON_STRINGIFY(inp.pgn) + ';\n'
      + job.braceFragment
      + '\nvar tokens=moveText.match(/\\S+/g)||[];globalThis.__out=tokens;\n';
    vm.runInContext(code, ctx);
    const tokens = ctx.__out || [];
    if (!Array.isArray(tokens) || tokens.some((t) => typeof t !== 'string')) {
      throw new Error('statsTokens did not return a string array');
    }
    results[inp.id] = tokens;
  }
  return { results };
}

function encVal(v) {
  if (v === undefined) return { t: 'undefined' };
  if (v === null) return { t: 'null' };
  if (typeof v === 'number') return { t: 'number', finite: Number.isFinite(v), v: Number.isFinite(v) ? v : 0 };
  if (typeof v === 'string') return { t: 'string', v: v.slice(0, 256) };
  if (typeof v === 'boolean') return { t: 'boolean', v: v };
  return { t: 'other' };
}

function runSettersStage(job) {
  if (!job.setters || typeof job.setters !== 'object' || !Array.isArray(job.cases)) {
    throw new Error('invalid setters job');
  }
  const results = [];
  for (const c of job.cases) {
    if (!c || typeof c.name !== 'string' || typeof c.bridgeMethod !== 'string' ||
        !Object.prototype.hasOwnProperty.call(job.setters, c.name) ||
        typeof job.setters[c.name] !== 'string') {
      throw new Error('invalid setter case');
    }
    const src = job.setters[c.name];
    // v1.2.4 round-171 (#33): clean realm per case — no host console/Object/JSON/Function
    //   binding; all stub functions and state live inside the context itself.
    const ctx = vm.createContext(Object.create(null));
    vm.runInContext(CLEAN_SANDBOX_PREAMBLE, ctx, { filename: 'sandbox-stub.js' });
    vm.runInContext(
      'globalThis.engineSettingsData = { moveOverhead: 77, skillLevel: 7 };' +
      'globalThis.bridgeArg = undefined;' +
      'globalThis.T = function(k){ return k; };' +
      'globalThis.showToast = function(){};' +
      'globalThis.renderEngineConfigAndUpdate = function(){};' +
      'globalThis._bridgeCall = function(f){ f({ ' + RAW_JSON_STRINGIFY(c.bridgeMethod) +
      ': function(v){ globalThis.bridgeArg = v; } }); };',
      ctx, { filename: 'setter-stub.js' });
    vm.runInContext(src + '\n' + c.name + '(' + RAW_JSON_STRINGIFY(c.value) + ');', ctx);
    results.push({
      bridgeArg: encVal(ctx.bridgeArg),
      moveOverhead: encVal(ctx.engineSettingsData.moveOverhead),
      skillLevel: encVal(ctx.engineSettingsData.skillLevel),
    });
  }
  return { results };
}

function isolatedWorkerMain(stage) {
  let token = '';
  function emit(okFlag, data, code) {
    RAW_STDOUT_WRITE(RAW_JSON_STRINGIFY({ v: 1, token, stage, ok: okFlag, data }) + '\n');
    process.exit(code);
  }
  readStdin().then((raw) => {
    try {
      let payload;
      try { payload = JSON.parse(raw); } catch (e) { throw new Error('worker payload is not JSON'); }
      if (payload && typeof payload.token === 'string') token = payload.token;
      if (!payload || typeof payload !== 'object' || payload.v !== 1 ||
          typeof payload.token !== 'string' || payload.stage !== stage ||
          !payload.job || typeof payload.job !== 'object') {
        throw new Error('worker payload header invalid');
      }
      let data;
      if (stage === 'split') data = runSplitStage(payload.job);
      else if (stage === 'stats-parse') data = runStatsParseStage(payload.job);
      else if (stage === 'stats-tokens') data = runStatsTokensStage(payload.job);
      else if (stage === 'setters') data = runSettersStage(payload.job);
      else throw new Error('unknown isolated stage: ' + stage);
      emit(true, data, 0);
    } catch (e) {
      emit(false, String((e && e.message) || e).slice(0, 500), 1);
    }
  }).catch((e) => {
    emit(false, 'stdin read failed: ' + String((e && e.message) || e), 1);
  });
}

// ------------------------------------------------------------- trusted parent ---
function parentMain() {
  // ---------------------------------------------------------------- BUG-01 ---
  const fnRe = /function _pgnFirstGameSplit\(text\)\{[\s\S]*?\n\}/;
  const st = read('src/main/assets/stats.html');
  const tb = read('src/main/assets/chess.src/tablebase.js');
  const splitHelpers = (src, fnText, name) => {
    const names = Array.from(new Set(fnText.match(/_pgm[A-Za-z0-9_]*/g) || [])).sort();
    const helpers = [];
    for (const hn of names) {
      const hm = src.match(new RegExp('function ' + hn + '\\([\\s\\S]*?\\n\\}'));
      if (!hm) throw new Error(name + ': missing splitter helper ' + hn);
      helpers.push(hm[0]);
    }
    return { names, helpers };
  };
  const stMatch = st.match(fnRe);
  if (!stMatch) throw new Error('stats.html: _pgnFirstGameSplit not found');
  const tbMatch = tb.match(fnRe);
  if (!tbMatch) throw new Error('tablebase.js: _pgnFirstGameSplit not found');
  const stFnTxt = stMatch[0];
  const tbFnTxt = tbMatch[0];
  const stHelperInfo = splitHelpers(st, stFnTxt, 'stats.html');
  const tbHelperInfo = splitHelpers(tb, tbFnTxt, 'tablebase.js');
  ok('BUG-01 twin helper sets and bodies agree',
     JSON.stringify(stHelperInfo.names) === JSON.stringify(tbHelperInfo.names)
     && JSON.stringify(stHelperInfo.helpers) === JSON.stringify(tbHelperInfo.helpers),
     'stats=' + JSON.stringify(stHelperInfo.names) + ' tablebase=' + JSON.stringify(tbHelperInfo.names));
  const G1 = '[Event "A"]\n\n1. e4 e5 *';
  const G2 = '[Event "B"]\n\n1. d4 d5 *';
  const splitCases = [
    ['normal two games', G1 + '\n\n' + G2, 2],
    ['leading LF', '\n\n' + G1 + '\n\n' + G2, 2],
    ['leading CRLF', '\r\n\r\n' + G1.replace(/\n/g, '\r\n') + '\r\n\r\n' + G2.replace(/\n/g, '\r\n'), 2],
    ['leading spaces', '  \n  \n' + G1 + '\n\n' + G2, 2],
    ['single game', G1, 1],
    ['no headers', '1. e4 e5 *', 1],
  ];
  // v1.2.4 round-167 (N23/N24/N25/N26/N39/N40/N59): the splitter's escape-line,
  //   tag+movetext and main-line-result contracts, asserted on BOTH production twins.
  const splitContracts = [
    ['% line inside a comment keeps the comment open',
     '[Event "A"]\n\n1. e4 { note\n% }\n[Event "B"]\n\n1. d4 *', 1],
    ['% line inside a comment still allows the real close to split',
     '[Event "A"]\n\n1. e4 { note\n% }\n} 1-0\n\n1. d4 d5 *', 2],
    ['tag and movetext on one line: result ends the game',
     '[Event "A"] 1. Nf3 Nf6 1-0\n\n1. d4 d5 *', 2],
    ['tag and movetext on one line: standalone * ends the game',
     '[Event "A"] 1. Nf3 Nf6 *\n\n1. d4 d5 *', 2],
    ['tag-only line does not end the game',
     '[Event "A"]\n[Result "1-0"]\n\n1. d4 d5 *', 1],
    ['variation terminator does not end the game',
     '[Event "A"]\n\n1. e4 (1. d4 * ) e5\n\n1. d5 Nf6 *', 1],
    ['spaced result token ends the game',
     '[Event "A"]\n\n1. e4 e5 1/2 - 1/2\n\n1. d4 d5 *', 2],
    ['zero-whitespace quoted tag ends its tag section',
     '[Event"A"] 1. Nf3 Nf6 1-0\n\n[Event "B"]\n\n1. d4 d5 *', 2],
  ];
  // v1.2.4 round-172 (F1/F2): mainline-result edge inputs — the splitter contract must cut
  //   between games even without blank lines, and must NOT cut inside variations/comments.
  const edgeContractStart = splitContracts.length;
  splitContracts.push(
    ['single line holds two games: * then the next move number splits',
     '1. e4 e5 * 1. d4 d5 *', 2],
    ['consecutive lines without a blank line: result then move number splits',
     '1. e4 e5 1-0\n1. d4 d5 0-1', 2],
    ['variation terminator does not split without blank lines',
     '1. e4 (1. d4 * ) e5 *', 1],
    ['comment terminator does not split without blank lines',
     '1. e4 {fake *} e5 *', 1],
    ['half-point result then the next move number splits',
     '1. e4 e5 1/2 - 1/2\n1. d4 d5 *', 2],
    ['result followed directly by the next game tag line (no blank line) splits',
     '[Event "A"]\n\n1. e4 e5 1-0\n[Event "B"] 1. d4 d5 *', 2],
    // v1.2.4 round-173: _pgmLeadingTagsEnd branches not covered by the quoted-tag cases.
    ['unquoted tag line with movetext ends the tag section so the next game splits',
     '[Event A] 1. e4 e5\n\n[Event B] 1. d4 d5 *', 2],
    ['whitespace after [ recognizes a quoted tag line so the next game splits',
     '[ Event "A"] 1. e4 e5\n\n[ Event "B"] 1. d4 d5 *', 2],
    ['] inside a quoted tag value stays part of the same tag section',
     '[Event "A]B"]\n\n[Event "C"] 1. d4 d5 *', 1],
    ['trailing ; comment after a tag line is stripped before the tag scan',
     '[Event "A"] ; note [Event "X"]\n\n1. e4 e5 *\n\n[Event "B"] 1. d4 d5 *', 2],
    ['trailing brace comment after a tag line is stripped before the tag scan',
     '[Event "A"] {note [Event "X"]}\n\n1. e4 e5 *\n\n[Event "B"] 1. d4 d5 *', 2]
  );
  const edgeContractEnd = splitContracts.length;
  const caseRows = splitCases.map(([label, input, expected]) => ({
    label,
    expected,
    norm: input.replace(/\r\n/g, '\n').replace(/\r/g, '\n'),
  }));
  const contractRows = splitContracts.map(([label, input, expected]) => ({ label, input, expected }));
  const a03MultiInput = '[Event "A"]\n\n1. e4 e5 *\n\n[Event "B"]\n\n1. d4 d5 *';
  const a03SingleInput = '1. e4 e5 *';
  const splitRequests = [];
  caseRows.forEach((row, i) => {
    splitRequests.push({ id: 'case:' + i, text: row.norm, which: ['tablebase.js', 'stats.html'] });
  });
  contractRows.forEach((row, i) => {
    splitRequests.push({ id: 'contract:' + i, text: row.input, which: ['tablebase.js', 'stats.html'] });
  });
  splitRequests.push({ id: 'a03:multi', text: a03MultiInput, which: ['stats.html'] });
  splitRequests.push({ id: 'a03:single', text: a03SingleInput, which: ['stats.html'] });
  const splitResults = validateSplitResults(runIsolated('split', {
    sources: {
      'stats.html': { fnText: stFnTxt, helpers: stHelperInfo.helpers },
      'tablebase.js': { fnText: tbFnTxt, helpers: tbHelperInfo.helpers },
    },
    requests: splitRequests,
  }), splitRequests);

  for (let i = 0; i < caseRows.length; i++) {
    const row = caseRows[i];
    const a = splitResults['case:' + i]['tablebase.js'];
    const b = splitResults['case:' + i]['stats.html'];
    ok('BUG-01 ' + row.label + ': twins agree', JSON.stringify(a) === JSON.stringify(b));
    ok('BUG-01 ' + row.label + ': block count ' + row.expected, b.length === row.expected, 'got ' + b.length);
    ok('BUG-01 ' + row.label + ': first block non-empty', b[0].trim() !== '');
  }
  for (let i = 0; i < contractRows.length; i++) {
    const row = contractRows[i];
    const a = splitResults['contract:' + i]['tablebase.js'];
    const b = splitResults['contract:' + i]['stats.html'];
    ok('round-167 splitter contract: ' + row.label + ' (blocks=' + b.length + ')',
       JSON.stringify(a) === JSON.stringify(b) && b.length === row.expected,
       'tb=' + JSON.stringify(a.map(x => x.length)) + ' st=' + JSON.stringify(b.map(x => x.length)));
  }

  {
    // v1.2.4 round-172: explicit round-171 twin-consistency summary over the new edges.
    let edgeTwinsSame = true;
    for (let i = edgeContractStart; i < edgeContractEnd; i++) {
      const a = splitResults['contract:' + i]['tablebase.js'];
      const b = splitResults['contract:' + i]['stats.html'];
      if (JSON.stringify(a) !== JSON.stringify(b)) edgeTwinsSame = false;
    }
    ok('round-171 twin consistency: tablebase.js and stats.html agree on every new edge input',
       edgeTwinsSame);
  }

  // ------------------------------------------------------- A03 stats corpus ---
  // v1.2.4 round-165 (A03): parsePGN() corpus groups — header-section blank
  //   lines and '%' escape lines, consecutive games, and tag-like text inside
  //   comments must not overwrite real headers.
  const H = require('../v13/bundle-harness.js');
    const statsScriptMatch = _extractFirstInlineScript(st);
  if (!statsScriptMatch) throw new Error('stats.html script block not found');
  const statsScript = statsScriptMatch;
  const a03ParseInputs = [
    { id: 'g1pct', pgn: '[Event "T"]\n% note\n[Site "x"]\n\n1. e4 *' },
    { id: 'g1blank', pgn: '[Event "T"]\n\n[Site "x"]\n\n1. e4 *' },
    { id: 'g2tagged', pgn: '[Event "A"]\n\n1. e4 e5 *\n\n[Event "B"]\n\n1. d4 d5 *' },
    { id: 'g2tagless', pgn: '1. e4 e5 *\n\n1. d4 d5 *' },
    { id: 'single', pgn: '1. e4 e5 *' },
    { id: 'g2oneline', pgn: '1. e4 e5 * 1. d4 d5 *' },
    { id: 'hijack', pgn: '[Event "Real"]\n[Result "1-0"]\n\n1. e4 { [Event "Fake"] [FEN "4k3/8/8/8/8/8/8/4K3 w - - 0 1"] [Result "0-1"] } e5 *' },
  ];
  const a03Results = validateParsedResults(runIsolated('stats-parse', {
    statsScript,
    sandboxFactory: H.makeSandbox.toString(),
    inputs: a03ParseInputs,
  }), a03ParseInputs);
  const parseDetail = (r) => !r || !r.present ? null : {
    h: r.headers,
    m: r.moves,
    multi: r.multiGameIsTrue ? true : (r.multiGameIsFalse ? false : null),
  };
  {
    // Group 1: blank line inside tags + '%' escape line inside tags stays one game.
    // round-169 (#84): the two cases are separate — the original only had a '%'
    //   line between tags, never a real blank line.
    const r = a03Results.g1pct;
    ok('A03 group1 tags survive % escape lines',
       r.present && r.multiGameIsFalse && Array.isArray(r.moves) && r.moves.length === 1 && r.moves[0] === 'e4'
       && r.headers.Event === 'T' && r.headers.Site === 'x',
       JSON.stringify(parseDetail(r)));
    const rBlank = a03Results.g1blank;
    ok('A03 group1 tags survive a real blank line between tags',
       rBlank.present && rBlank.multiGameIsFalse && Array.isArray(rBlank.moves) && rBlank.moves.length === 1
       && rBlank.moves[0] === 'e4' && rBlank.headers.Event === 'T' && rBlank.headers.Site === 'x',
       JSON.stringify(parseDetail(rBlank)));
    // Group 2: multi-game (tagged and tagless) keeps only game 1; trailing '*' alone does not split.
    const tagged = a03Results.g2tagged;
    const tagless = a03Results.g2tagless;
    const single = a03Results.single;
    const blocks = splitResults['a03:multi']['stats.html'];
    ok('A03 group2 multi-game blocks/headers',
       tagged.present && tagged.multiGameIsTrue && Array.isArray(tagged.moves) && tagged.moves.length === 2
       && tagged.headers.Event === 'A'
       && blocks.length === 2 && blocks[0].includes('[Event "A"]') && blocks[1].includes('[Event "B"]')
       && tagless.present && tagless.multiGameIsTrue && Array.isArray(tagless.moves) && tagless.moves.length === 2
       && single.present && single.multiGameIsFalse && Array.isArray(single.moves) && single.moves.length === 2
       && splitResults['a03:single']['stats.html'].length === 1,
       JSON.stringify({
         tagged: [tagged.present && tagged.multiGameIsTrue, tagged.moves && tagged.moves.length, tagged.headers],
         tagless: [tagless.present && tagless.multiGameIsTrue, tagless.moves && tagless.moves.length],
         single: [single.present && single.multiGameIsTrue, single.moves && single.moves.length],
         blocks: blocks.length,
       }));
    // v1.2.4 round-172 (F1/F2): a single-line two-game PGN is still flagged multiGame and
    //   keeps only the first game's moves.
    const oneline = a03Results.g2oneline;
    ok('A03 group2 single-line multi-game keeps only game 1 and flags multiGame',
       oneline.present && oneline.multiGameIsTrue && Array.isArray(oneline.moves)
       && oneline.moves.length === 2 && oneline.moves[0] === 'e4' && oneline.moves[1] === 'e5',
       JSON.stringify(parseDetail(oneline)));
    // Group 3: comment content cannot hijack Event/FEN/Result headers or result.
    const hijack = a03Results.hijack;
    ok('A03 group3 comments do not pollute headers',
       hijack.present && hijack.headers.Event === 'Real' && hijack.headers.Result === '1-0'
       && hijack.startFENIsNull === true && Array.isArray(hijack.moves) && hijack.moves.length === 2
       && hijack.moves.join(' ') === 'e4 e5',
       JSON.stringify(hijack.present ? { h: hijack.headers, fenIsNull: hijack.startFENIsNull, m: hijack.moves } : null));
  }

  // ---------------------------------------------------------------- BUG-02 ---
  // Extract the brace-comment cleanup + tokenization fragment from stats.html.
  const braceStart = st.indexOf('  // Remove comments (brace-style).');
  const braceEnd = st.indexOf('  const tokens=moveText.match(', braceStart);
  if (braceStart < 0 || braceEnd < 0) throw new Error('stats.html brace fragment not found');
  const braceFragment = st.slice(braceStart, braceEnd);
  const tokenInputs = [
    { id: 'unclosed', pgn: '1. e4 {unclosed e5 2. Nf3' },
    { id: 'adjacent', pgn: '1. e4{note}e5 2. Nf3 Nc6 *' },
    { id: 'truncated', pgn: '[Event "A"]\n1. d4 {oops Nf6' },
  ];
  const tokenResults = validateTokenResults(runIsolated('stats-tokens', {
    braceFragment,
    inputs: tokenInputs,
  }), tokenInputs);
  const san = (t) => /^(?:[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?|O-O(?:-O)?|[a-h][1-8]|[KQRBN][a-h][1-8]|e4|e5|Nf3|Nc6|\d+\.)$/.test(t);
  {
    const t = tokenResults.unclosed;
    ok('BUG-02 unclosed brace: only e4 survives',
       t.includes('e4') && !t.includes('e5') && !t.includes('Nf3') && !t.some(x => x.startsWith('{')),
       JSON.stringify(t));
  }
  {
    const t = tokenResults.adjacent;
    ok('BUG-02 closed adjacent comment: all 4 moves survive',
       ['e4','e5','Nf3','Nc6'].every(x => t.includes(x)),
       JSON.stringify(t));
  }
  {
    const t = tokenResults.truncated;
    ok('BUG-02 truncated file with unclosed brace: no phantom SAN', !t.includes('Nf6'));
  }

  // ------------------------------------------------------- BUG-03 / BUG-04 ---
  const ab = read('src/main/assets/chess.src/ai-bridge.js');
  function setterSrc(name) {
    const m = ab.match(new RegExp('function ' + name + '\\([^)]*\\)\\{[\\s\\S]*?\\n\\}'));
    if (!m) throw new Error(name + ' not found');
    return m[0];
  }
  const setterPrelude = [
    setterSrc('_formatSettingClamped'),
    setterSrc('_clampIntSetting'),
    setterSrc('_applyIntSetting'),
  ].join('\n');
  const setterSources = {
    setConfigMoveOverhead: setterPrelude + '\n' + setterSrc('setConfigMoveOverhead'),
    setConfigSkillLevel: setterPrelude + '\n' + setterSrc('setConfigSkillLevel'),
  };
  const setterCases = [];
  for (const v of [0, '0']) {
    setterCases.push({ name: 'setConfigMoveOverhead', bridgeMethod: 'setEngineMoveOverhead', value: v });
    setterCases.push({ name: 'setConfigSkillLevel', bridgeMethod: 'setEngineSkillLevel', value: v });
  }
  const boundaryCases = [
    ['setConfigMoveOverhead', 'setEngineMoveOverhead', -5, 0],
    ['setConfigMoveOverhead', 'setEngineMoveOverhead', 5000, 1000],
    ['setConfigMoveOverhead', 'setEngineMoveOverhead', null, 30],
    ['setConfigMoveOverhead', 'setEngineMoveOverhead', 'abc', 30],
    ['setConfigSkillLevel', 'setEngineSkillLevel', 21, 20],
    ['setConfigSkillLevel', 'setEngineSkillLevel', -3, 0],
    ['setConfigSkillLevel', 'setEngineSkillLevel', '', 20],
  ];
  for (const [name, meth, val] of boundaryCases) {
    setterCases.push({ name: name, bridgeMethod: meth, value: val });
  }
  const setterResults = validateSetterResults(runIsolated('setters', {
    setters: setterSources,
    cases: setterCases,
  }), setterCases.length);
  let setterIdx = 0;
  for (const v of [0, '0']) {
    const r1 = setterResults[setterIdx++];
    ok('BUG-04 setConfigMoveOverhead(' + JSON.stringify(v) + ') -> 0',
       valIs(r1.bridgeArg, 0) && valIs(r1.moveOverhead, 0),
       'bridge=' + fmtEnc(r1.bridgeArg) + ' state=' + fmtEnc(r1.moveOverhead));
    const r2 = setterResults[setterIdx++];
    ok('BUG-03 setConfigSkillLevel(' + JSON.stringify(v) + ') -> 0',
       valIs(r2.bridgeArg, 0) && valIs(r2.skillLevel, 0),
       'bridge=' + fmtEnc(r2.bridgeArg) + ' state=' + fmtEnc(r2.skillLevel));
  }
  for (let i = 0; i < boundaryCases.length; i++) {
    const [name, , , want] = boundaryCases[i];
    const val = boundaryCases[i][2];
    const r = setterResults[setterIdx++];
    ok('zero-settings boundary ' + name + '(' + JSON.stringify(val) + ') -> ' + want,
       valIs(r.bridgeArg, want), 'got ' + fmtEnc(r.bridgeArg));
  }
  // Display layer: 0 must render "0 ms", not the 60 fallback.
  const abLines = ab.split('\n');
  const displayLine = abLines.find(l => l.includes('move_overhead_label'));
  const overheadValueLine = abLines.find(l => l.includes('const _sMo='));
  ok('BUG-04 display uses explicit null check',
     !!displayLine && !!overheadValueLine && displayLine.includes('value:_sMo')
     && overheadValueLine.includes('settings.moveOverhead!=null')
     && !overheadValueLine.includes('settings.moveOverhead||60'),
     (overheadValueLine || '').slice(0, 200));

  // ------------------------------------------------------------- R96-X1 ---
  const sn = read('src/main/java/com/Regalia/StockfishNative.java');
  ok('R96-X1 go marker set AFTER write+flush',
     (() => {
       const i = sn.indexOf('private synchronized boolean sendUciCommand(String command, long enqSeq)');
       if (i < 0) return false;
       // round-169 (#85): bound the check to THIS two-argument method, and require
       //   write -> flush -> marker in that order so a neighbouring method (or a
       //   marker moved between write and flush) cannot satisfy the assertion.
       const next = sn.indexOf('\n    private ', i + 10);
       const blk = sn.slice(i, next > i ? next : i + 12000);
       const w = blk.indexOf('engineWriter.write(command');
       const f = w >= 0 ? blk.indexOf('engineWriter.flush()', w) : -1;
       const m = f >= 0 ? blk.indexOf('_goIssuedForCurrentState = true', f) : -1;
       const c = blk.indexOf('catch (IOException e)');
       return w >= 0 && f > w && m > f && (c < 0 || m < c);
     })());
  ok('R96-X1 IOException path rolls back marker + state',
     (() => {
       const j = sn.indexOf('private synchronized boolean sendUciCommand(String command, long enqSeq)');
       const i = sn.indexOf('catch (IOException e) {', j);
       if (j < 0 || i < 0) return false;
       const blk = sn.slice(i, i + 3000);
       return blk.includes('_goIssuedForCurrentState = false') && blk.includes('currentState = STATE_NONE');
     })());
  ok('R96-X1 resetEngineRuntimeState clears marker',
     (() => {
       const i = sn.indexOf('private void resetEngineRuntimeState()');
       return i >= 0 && sn.slice(i, i + 700).includes('_goIssuedForCurrentState = false');
     })());

  // v1.2.4 round-171 (#33): escape probes — a candidate that reaches the host through
  //   console.log.constructor gets the host process and can exit the worker (exit 7) or
  //   forge the token line; a clean realm must block it. Both probes fail closed.
  {
    const probeSrc = 'function escapeProbe(v){try{var p=console.log.constructor("return process")();' +
      'globalThis.bridgeArg=typeof p;}catch(e){globalThis.bridgeArg="blocked";}}';
    const probeRes = validateSetterResults(runIsolated('setters', {
      setters: { escapeProbe: probeSrc },
      cases: [{ name: 'escapeProbe', bridgeMethod: 'setEngineThreads', value: 1 }],
    }), 1)[0];
    ok('round-171 realm isolation: setter candidate cannot reach host process via console.log.constructor',
       valIs(probeRes.bridgeArg, 'blocked') || valIs(probeRes.bridgeArg, 'undefined'),
       'bridge=' + fmtEnc(probeRes.bridgeArg));
  }
  {
    const hostilePrefix = 'try{console.log.constructor("return process")().exit(7);}catch(e){}\n';
    const probeInputs = [{ id: 'probe', pgn: '1. e4 e5 *' }];
    const probeRes = validateParsedResults(runIsolated('stats-parse', {
      statsScript: hostilePrefix + statsScript,
      sandboxFactory: H.makeSandbox.toString(),
      inputs: probeInputs,
    }), probeInputs);
    ok('round-171 realm isolation: stats-parse candidate cannot reach host process via console.log.constructor',
       !!probeRes.probe && probeRes.probe.present === true,
       JSON.stringify(probeRes).slice(0, 160));
  }

  // v1.2.4 round-172 (G1): forged-result probes.
  {
    // (a) A candidate that replaces JSON.stringify / JSON.parse / Object.prototype.toJSON
    //     inside its clean realm must still deliver the REAL bridge value to the parent.
    const baseRes = validateSetterResults(runIsolated('setters', {
      setters: { tamperProbe: 'function tamperProbe(v){_bridgeCall(function(b){b.setEngineThreads(v);});}' },
      cases: [{ name: 'tamperProbe', bridgeMethod: 'setEngineThreads', value: 64 }],
    }), 1)[0];
    const tamperSrc =
      'function tamperProbe(v){' +
      'try{JSON.stringify=function(){return \'{"v":1,"token":"forged","stage":"setters","ok":true,"data":{"results":[]}}\';};}catch(e){}' +
      'try{Object.prototype.toJSON=function(){return {t:"number",finite:true,v:999};};}catch(e){}' +
      'try{JSON.parse=function(){return {v:1,token:"forged",stage:"setters",ok:true,data:{results:[]}};};}catch(e){}' +
      '_bridgeCall(function(b){b.setEngineThreads(v);});}';
    const tamperRes = validateSetterResults(runIsolated('setters', {
      setters: { tamperProbe: tamperSrc },
      cases: [{ name: 'tamperProbe', bridgeMethod: 'setEngineThreads', value: 64 }],
    }), 1)[0];
    ok('round-172 forged JSON: tampering JSON.stringify/toJSON in the candidate realm leaves the real setter value intact',
       valIs(tamperRes.bridgeArg, 64) && !valIs(tamperRes.bridgeArg, 999)
       && fmtEnc(tamperRes.bridgeArg) === fmtEnc(baseRes.bridgeArg),
       'bridge=' + fmtEnc(tamperRes.bridgeArg));
  }
  {
    // (b) Parent-side decoder fail-closed matrix: every forged / malformed line must throw.
    const lineFor = (obj) => RAW_JSON_STRINGIFY(obj) + '\n';
    const good = { v: 1, token: 'tok', stage: 'setters', ok: true, data: { results: [] } };
    const badLines = [
      ['wrong token', lineFor(Object.assign({}, good, { token: 'forged' }))],
      ['extra field', lineFor(Object.assign({}, good, { forged: true }))],
      ['wrong stage', lineFor(Object.assign({}, good, { stage: 'stats-parse' }))],
      ['wrong version', lineFor(Object.assign({}, good, { v: 2 }))],
      ['two lines', lineFor(good) + lineFor(good)],
      ['array payload', '[1,2,3]\n'],
      ['not json', 'not-json\n'],
    ];
    let rejected = 0;
    for (const [, bad] of badLines) {
      let threw = false;
      try { decodeWorkerLine(bad, 'tok', 'setters', 0); } catch (e) { threw = true; }
      if (threw) rejected++;
    }
    ok('round-172 parent channel rejects every forged/malformed result line (fail-closed)',
       rejected === badLines.length, rejected + '/' + badLines.length);
    let goodOk = false;
    try { goodOk = decodeWorkerLine(lineFor(good), 'tok', 'setters', 0).results.length === 0; }
    catch (e) { goodOk = false; }
    ok('round-172 parent channel accepts the matching single-line result', goodOk);
  }

  console.log('\nround96-behavior-checks passed=' + passed + ' total=' + (passed + failed));
  process.exit(failed === 0 ? 0 : 1);
}

if (process.argv[2] === ISOLATED_FLAG) {
  isolatedWorkerMain(process.argv[3]);
} else {
  parentMain();
}
