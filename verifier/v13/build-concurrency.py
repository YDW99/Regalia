#!/usr/bin/env python3
# Copyright (C) 2026 Regalia
#
# AI-GEN: AI assisted
# This code was AI-assisted and has been reviewed for AGPL v3 compliance.
#
# This program is free software: you can redistribute it and/or modify
# it under the terms of the GNU Affero General Public License as published by
# the Free Software Foundation, either version 3 of the License, or
# (at your option) any later version.
#
# This program is distributed in the hope that it will be useful,
# but WITHOUT ANY WARRANTY; without even the implied warranty of
# MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
# GNU Affero General Public License for more details.
#
# You should have received a copy of the GNU Affero General Public License
# along with this program. If not, see <https://www.gnu.org/licenses/>.

"""Stress the real web builder with forty concurrent process pairs."""
from pathlib import Path
import hashlib, os, subprocess, sys
ROOT=Path(__file__).resolve().parents[2]
OUT=ROOT/'src/main/assets/chess.html'
STATS=ROOT/'src/main/assets/stats.html'
BUILD=Path(os.environ.get('REGALIA_TRUSTED_BUILD_SCRIPT') or (ROOT/'build-chess.py'))
def digest(): return hashlib.sha256(OUT.read_bytes()).hexdigest()
def stats_digest(): return hashlib.sha256(STATS.read_bytes()).hexdigest()
def env(): return dict(os.environ, REGALIA_SOURCE_ROOT=str(ROOT))
def run():
    return subprocess.run([sys.executable,str(BUILD)],cwd=ROOT,text=True,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,check=False,env=env())
def temps():
    return sorted(p.name for p in OUT.parent.glob('chess.html*.tmp'))
def stats_temps():
    return sorted(p.name for p in STATS.parent.glob('stats.html*.tmp'))
# Establish a baseline from the current sources, not from a historical bundle hash.
first=run(); second=run()
if first.returncode or second.returncode:
    print(first.stdout);print(second.stdout);raise SystemExit('sequential baseline build failed')
baseline=digest()
stats_baseline=stats_digest()
failures=[];processes=0
for pair in range(40):
    ps=[subprocess.Popen([sys.executable,str(BUILD)],cwd=ROOT,text=True,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,env=env()) for _ in range(2)]
    for p in ps:
        output,_=p.communicate();processes+=1
        if p.returncode:
            failures.append((pair,p.returncode,output[-1200:]))
if failures:
    for item in failures[:8]: print('FAILED_PAIR',item)
leftover=temps()
final_hash=digest()
final_stats=stats_digest()
last=run()
if last.returncode: failures.append(('final',last.returncode,last.stdout[-1200:]))
ok=not failures and not leftover and not stats_temps() and final_hash==baseline and final_stats==stats_baseline and digest()==baseline and stats_digest()==stats_baseline
print(f'concurrent_pairs=40 processes={processes} failures={len(failures)}')
print(f'bundle_sha256={baseline} deterministic={final_hash==baseline and digest()==baseline}')
print(f'stats_sha256={stats_baseline} deterministic={final_stats==stats_baseline and stats_digest()==stats_baseline}')
print(f'temporary_residuals={len(leftover)}')
print('BUILD-CONCURRENCY-V13 '+('OK' if ok else 'FAIL'))
raise SystemExit(0 if ok else 1)
