#!/usr/bin/env node
/* v1.2.4 round-96 (W2-3): repository-owned behavioural contracts for the
 *   four P1 product bugs. Run from the repository ROOT:
 *       node verifier/runs/round96-behavior-checks.js
 *
 *   The Kimi K3.1 Pro review used EXTERNAL verifier/v14/* probes that are
 *   NOT part of this repository. These are independent re-implementations
 *   against the real shipped sources; no external path is referenced.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('PASS ' + name); }
  else { failed++; console.log('FAIL ' + name + (detail ? ' :: ' + detail : '')); }
}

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
const mkSplit = (src, name) => {
  const m = src.match(fnRe);
  if (!m) throw new Error(name + ': _pgnFirstGameSplit not found');
  const h = splitHelpers(src, m[0], name);
  const fn = (new Function(h.helpers.join('\n') + '\nreturn (' + m[0] + ')'))();
  // minimal smoke: a one-game input must produce one block
  if (!Array.isArray(fn('[Event "Smoke"]\n\n1. e4 *')) || fn('[Event "Smoke"]\n\n1. e4 *').length !== 1) {
    throw new Error(name + ': splitter helper extraction smoke failed');
  }
  return fn;
};
const fSt = mkSplit(st, 'stats.html');
const fTb = mkSplit(tb, 'tablebase.js');
const stFnTxt = st.match(fnRe)[0];
const tbFnTxt = tb.match(fnRe)[0];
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
for (const [label, input, expected] of splitCases) {
  const norm = input.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const a = fTb(norm), b = fSt(norm);
  ok('BUG-01 ' + label + ': twins agree', JSON.stringify(a) === JSON.stringify(b));
  ok('BUG-01 ' + label + ': block count ' + expected, b.length === expected, 'got ' + b.length);
  ok('BUG-01 ' + label + ': first block non-empty', b[0].trim() !== '');
}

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
for (const [label, input, expected] of splitContracts) {
  const a = fTb(input), b = fSt(input);
  ok('round-167 splitter contract: ' + label + ' (blocks=' + b.length + ')',
     JSON.stringify(a) === JSON.stringify(b) && b.length === expected,
     'tb=' + JSON.stringify(a.map(x => x.length)) + ' st=' + JSON.stringify(b.map(x => x.length)));
}

// ------------------------------------------------------- A03 stats corpus ---
// v1.2.4 round-165 (A03): parsePGN() corpus groups — header-section blank
//   lines and '%' escape lines, consecutive games, and tag-like text inside
//   comments must not overwrite real headers.
const H = require('../v13/bundle-harness.js');
const statsScript = st.match(/<script>([\s\S]*?)<\/script>/)[1];
const statsBox = H.makeSandbox();
statsBox.addEventListener = () => {};
statsBox.window.addEventListener = () => {};
const statsContent = H.makeSandbox().document.createElement();
statsBox.document.getElementById = (id) => id === 'content' ? statsContent : null;
vm.runInContext(statsScript, statsBox, { filename: 'stats.html' });
const parseStats = (pgn) => vm.runInContext('parsePGN(' + JSON.stringify(pgn) + ')', statsBox);
{
  // Group 1: blank line inside tags + '%' escape line inside tags stays one game.
  const r = parseStats('[Event "T"]\n% note\n[Site "x"]\n\n1. e4 *');
  ok('A03 group1 tags survive blank/% lines',
     !!r && r.multiGame === false && r.moves.length === 1 && r.moves[0].notation === 'e4'
     && r.headers.Event === 'T' && r.headers.Site === 'x',
     JSON.stringify(r && { h: r.headers, m: r.moves.map(x => x.notation), multi: r.multiGame }));
  // Group 2: multi-game (tagged and tagless) keeps only game 1; trailing '*' alone does not split.
  const tagged = parseStats('[Event "A"]\n\n1. e4 e5 *\n\n[Event "B"]\n\n1. d4 d5 *');
  const tagless = parseStats('1. e4 e5 *\n\n1. d4 d5 *');
  const single = parseStats('1. e4 e5 *');
  const blocks = fSt('[Event "A"]\n\n1. e4 e5 *\n\n[Event "B"]\n\n1. d4 d5 *');
  ok('A03 group2 multi-game blocks/headers',
     !!tagged && tagged.multiGame === true && tagged.moves.length === 2 && tagged.headers.Event === 'A'
     && blocks.length === 2 && blocks[0].includes('[Event "A"]') && blocks[1].includes('[Event "B"]')
     && !!tagless && tagless.multiGame === true && tagless.moves.length === 2
     && !!single && single.multiGame === false && single.moves.length === 2
     && fSt('1. e4 e5 *').length === 1,
     JSON.stringify({ tagged: [tagged && tagged.multiGame, tagged && tagged.moves.length, tagged && tagged.headers],
       tagless: [tagless && tagless.multiGame, tagless && tagless.moves.length],
       single: [single && single.multiGame, single && single.moves.length], blocks: blocks.length }));
  // Group 3: comment content cannot hijack Event/FEN/Result headers or result.
  const hijack = parseStats('[Event "Real"]\n[Result "1-0"]\n\n1. e4 { [Event "Fake"] [FEN "4k3/8/8/8/8/8/8/4K3 w - - 0 1"] [Result "0-1"] } e5 *');
  ok('A03 group3 comments do not pollute headers',
     !!hijack && hijack.headers.Event === 'Real' && hijack.headers.Result === '1-0'
     && hijack.startFEN === null && hijack.moves.length === 2
     && hijack.moves.map(m => m.notation).join(' ') === 'e4 e5',
     JSON.stringify(hijack && { h: hijack.headers, fen: hijack.startFEN, m: hijack.moves.map(x => x.notation) }));
}

// ---------------------------------------------------------------- BUG-02 ---
// Extract the brace-comment cleanup + tokenization fragment from stats.html.
const braceStart = st.indexOf('  // Remove comments (brace-style).');
const braceEnd = st.indexOf('  const tokens=moveText.match(', braceStart);
if (braceStart < 0 || braceEnd < 0) throw new Error('stats.html brace fragment not found');
const braceFragment = st.slice(braceStart, braceEnd);
function statsTokens(pgn) {
  const ctx = { console: { warn() {}, log() {} } };
  vm.createContext(ctx);
  const code = 'let moveText = ' + JSON.stringify(pgn) + ';\n'
    + braceFragment
    + '\nvar tokens=moveText.match(/\\S+/g)||[];globalThis.__out=tokens;\n';
  vm.runInContext(code, ctx);
  return ctx.__out || [];
}
const san = (t) => /^(?:[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?|O-O(?:-O)?|[a-h][1-8]|[KQRBN][a-h][1-8]|e4|e5|Nf3|Nc6|\d+\.)$/.test(t);
ok('BUG-02 unclosed brace: only e4 survives',
   (() => {
     const t = statsTokens('1. e4 {unclosed e5 2. Nf3');
     return t.includes('e4') && !t.includes('e5') && !t.includes('Nf3') && !t.some(x => x.startsWith('{'));
   })(), JSON.stringify(statsTokens('1. e4 {unclosed e5 2. Nf3')));
ok('BUG-02 closed adjacent comment: all 4 moves survive',
   (() => {
     const t = statsTokens('1. e4{note}e5 2. Nf3 Nc6 *');
     return ['e4','e5','Nf3','Nc6'].every(x => t.includes(x));
   })(), JSON.stringify(statsTokens('1. e4{note}e5 2. Nf3 Nc6 *')));
ok('BUG-02 truncated file with unclosed brace: no phantom SAN',
   (() => {
     const t = statsTokens('[Event "A"]\n1. d4 {oops Nf6');
     return !t.includes('Nf6');
   })());

// ------------------------------------------------------- BUG-03 / BUG-04 ---
const ab = read('src/main/assets/chess.src/ai-bridge.js');
function setterSrc(name) {
  const m = ab.match(new RegExp('function ' + name + '\\(v\\)\\{[\\s\\S]*?\\n\\}'));
  if (!m) throw new Error(name + ' not found');
  return m[0];
}
function runSetter(name, bridgeMethod, value) {
  const ctx = {
    engineSettingsData: { moveOverhead: 0, skillLevel: 0 },
    bridgeArg: undefined,
    _bridgeCall(f) { f({ [bridgeMethod]: (v) => { ctx.bridgeArg = v; } }); },
    renderEngineConfigAndUpdate() {},
    console,
  };
  vm.createContext(ctx);
  vm.runInContext(setterSrc(name) + '\n' + name + '(' + JSON.stringify(value) + ');', ctx);
  return ctx;
}
for (const v of [0, '0']) {
  const r1 = runSetter('setConfigMoveOverhead', 'setEngineMoveOverhead', v);
  ok('BUG-04 setConfigMoveOverhead(' + JSON.stringify(v) + ') -> 0',
     r1.bridgeArg === 0 && r1.engineSettingsData.moveOverhead === 0,
     'bridge=' + r1.bridgeArg + ' state=' + r1.engineSettingsData.moveOverhead);
  const r2 = runSetter('setConfigSkillLevel', 'setEngineSkillLevel', v);
  ok('BUG-03 setConfigSkillLevel(' + JSON.stringify(v) + ') -> 0',
     r2.bridgeArg === 0 && r2.engineSettingsData.skillLevel === 0,
     'bridge=' + r2.bridgeArg + ' state=' + r2.engineSettingsData.skillLevel);
}
for (const [name, meth, val, want] of [
  ['setConfigMoveOverhead', 'setEngineMoveOverhead', -5, 0],
  ['setConfigMoveOverhead', 'setEngineMoveOverhead', 5000, 1000],
  ['setConfigMoveOverhead', 'setEngineMoveOverhead', null, 30],
  ['setConfigMoveOverhead', 'setEngineMoveOverhead', 'abc', 30],
  ['setConfigSkillLevel', 'setEngineSkillLevel', 21, 20],
  ['setConfigSkillLevel', 'setEngineSkillLevel', -3, 0],
  ['setConfigSkillLevel', 'setEngineSkillLevel', '', 20],
]) {
  const r = runSetter(name, meth, val);
  ok('zero-settings boundary ' + name + '(' + JSON.stringify(val) + ') -> ' + want,
     r.bridgeArg === want, 'got ' + r.bridgeArg);
}
// Display layer: 0 must render "0 ms", not the 60 fallback.
const displayLine = ab.split('\n').find(l => l.includes('move_overhead_label'));
ok('BUG-04 display uses explicit null check',
   !!displayLine && displayLine.includes('settings.moveOverhead!=null')
   && !displayLine.includes('settings.moveOverhead||60'),
   (displayLine || '').slice(0, 160));

// ------------------------------------------------------------- R96-X1 ---
const sn = read('src/main/java/com/Regalia/StockfishNative.java');
ok('R96-X1 go marker set AFTER write+flush',
   (() => {
     const i = sn.indexOf('private synchronized boolean sendUciCommand(String command, long enqSeq)');
     if (i < 0) return false;
     // The method grew with the round-123/124 write-boundary guards; the
     //   implementation spans ~10k chars before its IOException catch.
     const blk = sn.slice(i, i + 12000);
     const w = blk.indexOf('engineWriter.write(command');
     const m = blk.indexOf('_goIssuedForCurrentState = true');
     return w >= 0 && m > w;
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

console.log('\nround96-behavior-checks passed=' + passed + ' total=' + (passed + failed));
process.exit(failed === 0 ? 0 : 1);
