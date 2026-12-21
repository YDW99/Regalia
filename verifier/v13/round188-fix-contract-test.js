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

/* v1.2.4 round-188 — F-03, F-13, F-17 and trust-boundary contracts. */
'use strict';
const fs = require('fs');
const path = require('path');
const H = require('./bundle-harness.js');
const ROOT = H.root;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
let passed = 0, failed = 0;
function check(ok, label, detail) {
  if (ok) { passed++; console.log('PASS ' + label); }
  else { failed++; console.log('FAIL ' + label + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail))); }
}
const manifest = read('src/main/AndroidManifest.xml');
{
  const statsBlock = manifest.slice(manifest.indexOf('com.Regalia.StatsActivity'));
  check(statsBlock.includes('android:theme="@android:style/Theme.NoTitleBar"') &&
        !statsBlock.includes('Theme.NoTitleBar.Fullscreen'),
    'A01 StatsActivity uses the non-Fullscreen theme shared with MainActivity');
  check(/com\.Regalia\.MainActivity[\s\S]*?android:theme="@android:style\/Theme\.NoTitleBar"/.test(manifest),
    'A02 MainActivity keeps the non-Fullscreen theme');
}
{
  const tb = read('src/main/assets/chess.src/tablebase.js');
  check(tb.includes('_derived960FromFEN') && tb.includes('_preFenState&&_needsShredderFEN(_preFenState)'),
    'B01 F-13 derives Chess960 from a [FEN] that needs Shredder notation');
  check(tb.includes("if(_preIs960){\n    if(typeof setChess960Mode==='function')setChess960Mode(true);"),
    'B02 F-13 activates Chess960 before replaying the PGN');
  check(tb.includes('chess960_from_fen_notice'),
    'B03 F-13 surfaces a bilingual notice when the variant is inferred');
  const gl = read('src/main/assets/chess.src/game-logic.js');
  check(gl.includes("'chess960_from_fen_notice'") && gl.includes('Chess960 position detected'),
    'B04 the notice has Chinese and English wording');
}
{
  const pgn = '[Event "FEN der"]\n[SetUp "1"]\n'
    + '[FEN "bb1qn1kr/ppppp2p/5r2/5PpP/3n4/1PPPN3/P3PP1R/BB1QNRK1 b Qk - 2 10"]\n\n1... O-O *';
  const sandbox = H.makeSandbox();
  H.loadProductionBundle(sandbox);
  const r = H.run(sandbox, `(function(){
    importPGN(${JSON.stringify(pgn)});
    const out=_buildPGNString(false,true);
    return {variant:gameVariant,mode:(typeof isChess960Mode==='function')?isChess960Mode():null,
      variantTag:/\\[Variant "Chess960"\\]/.test(out),fenTag:/\\[FEN /.test(out)};
  })()`);
  check(r.variant === 'chess960' && r.mode === true && r.variantTag && r.fenTag,
    'B05 a Variant-less Chess960 PGN imports as Chess960 and exports Variant+FEN', r);
}
{
  const raw = read('.github/workflows/publish-wiki.yml');
  check(/^  verify:\s*$/m.test(raw) && /^  publish:\s*$/m.test(raw),
    'C01 publish-wiki separates verify and publish jobs');
  check(/^    needs:\s*\[guard, verify\]\s*$/m.test(raw),
    'C02 publish depends on both the ref guard and the verify job');
  check((raw.match(/persist-credentials:\s*false/g) || []).length >= 1,
    'C03 the verify checkout does not persist credentials');
  check(raw.includes('GIT_ASKPASS') && raw.includes('git -c credential.helper= '),
    'C04 the publish job uses GIT_ASKPASS and never stores a credential helper');
  check(!raw.includes('git config "credential.helper"'),
    'C05 the wiki token is not persisted in .git/config');
  const publishBlock = raw.slice(raw.indexOf('  publish:'));
  check(!publishBlock.includes('actions/checkout') && publishBlock.includes('cd /tmp/wiki-artifact'),
    'C06 publish never checks out the repository before running its fixed shell');
}
{
  const unzip = read('.github/workflows/unzip-folder-optimized.yml');
  check(unzip.includes('git show "$TRUSTED_SHA:build-chess.py"') &&
        unzip.includes('REGALIA_TRUSTED_BUILD_SCRIPT=/tmp/trusted-verifier/build-chess.py'),
    'D01 the battery uses a trusted build-chess.py and never the candidate builder');
  check(unzip.includes("'build-chess.py'") && unzip.includes("'src/main/**'") &&
        unzip.includes("'verifier/v13/**'"),
    'D02 direct source/builder/verifier pushes run the same battery');
  check(read('verifier/v13/bundle-harness.js').includes('codeGeneration:{strings:false,wasm:false}'),
    'D03 the JS harness disables dynamic code generation');
  check(read('build-chess.py').includes('REGALIA_SOURCE_ROOT') &&
        read('verifier/v13/build-concurrency.py').includes('REGALIA_TRUSTED_BUILD_SCRIPT'),
    'D04 the builder separates trusted code from candidate source data');
}
{
  const tpl = read('src/main/assets/stats.html.tpl');
  const stats = read('src/main/assets/stats.html');
  const build = read('build-chess.py');
  check(tpl.includes('/* __SHARED_MODULE_SCRIPTS__ */') && !stats.includes('__SHARED_MODULE_SCRIPTS__'),
    'E01 stats.html is generated from stats.html.tpl and the placeholder is consumed');
  check(build.includes('stats_modules = ["position-notation.js", "evaluation-report.js"]') &&
        build.includes('Built stats.html'),
    'E02 build-chess.py builds both generated pages from the shared modules');
  check(stats.includes('function positionNotationParseFEN') &&
        stats.includes('function evalPlayerReport') &&
        stats.includes('_statsPlayerEvaluationHtml'),
    'E03 generated stats.html carries Position Notation and the shared player report');
}
// v1.2.4 round-189 (post-submission audit): the paste/cancel path must cancel
// the superseded background PGN read worker, not just bump the generation.
{
  const stats = read('src/main/java/com/Regalia/StatsActivity.java');
  const cancelMatch = /public void statsCancelPendingImports\(\) \{([\s\S]*?)\n            \}/.exec(stats);
  const cancelBody = cancelMatch ? cancelMatch[1] : '';
  check(cancelBody.includes('statsImportGeneration.incrementAndGet()')
      && cancelBody.includes('_pgnReadThread')
      && /pendingRead\.interrupt\(\)/.test(cancelBody)
      && cancelBody.includes('_statsSetImportToken'),
    'F01 statsCancelPendingImports bumps the generation and interrupts the in-flight PGN read worker',
    cancelBody.slice(0, 300));
  check(/Thread pendingRead = _pgnReadThread;\s*if \(pendingRead != null && pendingRead\.isAlive\(\)\) \{\s*pendingRead\.interrupt\(\);/.test(cancelBody),
    'F02 the cancel path null/alive-guards the worker before interrupting, mirroring onActivityResult');
}

console.log('round188-fix-contract: passed=' + passed + ' failed=' + failed + ' total=' + (passed + failed));
if (failed) process.exitCode = 1;
