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

/* v1.2.4 round-112 (O-05) — _deepClone's max-depth branch must tell the truth.
 *
 * When DEEP_CLONE_MAX_DEPTH is exceeded the function returns the ORIGINAL
 * object, but the warning used to claim a "shallow copy" was returned, which
 * invites a caller to mutate what it believes is its own copy.
 *
 * The CONTRACT must not change: no WeakMap cycle handling, no "refuse when too
 * deep" — a caller relying on the current behaviour would break. So this test
 * pins the contract itself, not just the wording.
 *
 * _deepClone lives inside a function scope in state-store.js, so these are
 * source-level assertions rather than a behavioural probe. 5 assertions. */
const fs=require('fs'),path=require('path');
const src=fs.readFileSync(path.resolve(__dirname,'../../src/main/assets/chess.src/state-store.js'),'utf8');

let passed=0,total=0;
function check(ok,label,extra){total++;if(!ok){console.log('FAIL '+label+(extra?'  '+extra:''));process.exitCode=1;}else{passed++;console.log('PASS '+label+(extra?'  '+extra:''));}}

check(/const\s+DEEP_CLONE_MAX_DEPTH\s*=\s*64\s*;/.test(src),
  'DEEP_CLONE_MAX_DEPTH is still 64');
check(/if\s*\(\s*_depth\s*>\s*DEEP_CLONE_MAX_DEPTH\s*\)/.test(src),
  'the max-depth branch is still keyed on DEEP_CLONE_MAX_DEPTH');

const branchStart=src.indexOf('if (_depth > DEEP_CLONE_MAX_DEPTH)')>=0
  ? src.indexOf('if (_depth > DEEP_CLONE_MAX_DEPTH)')
  : src.indexOf('_depth > DEEP_CLONE_MAX_DEPTH');
const branch=src.slice(branchStart,branchStart+700);
check(/return\s+obj\s*;/.test(branch),
  'the branch still returns the ORIGINAL object (contract unchanged)');
// Only the console.warn() ARGUMENT is the user-visible text; the surrounding
// comment deliberately quotes the old wording to explain the fix.
const warnMatch=branch.match(/console\.warn\(([^;]*?)\);/s);
const warnText=warnMatch?warnMatch[1].replace(/\s+/g,' '):'';
check(warnText.length>0&&warnText.indexOf('shallow copy')===-1,
  'the warning text no longer claims a shallow copy was returned','warn='+warnText.slice(0,160));
check(warnText.indexOf('original object')!==-1,
  'the warning text says the original object is returned','warn='+warnText.slice(0,160));

console.log('deep-clone-warning-test passed='+passed+' total='+total);
