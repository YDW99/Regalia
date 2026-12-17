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

"""Round-77 static wiring, metadata and compatibility-boundary checks."""
import pathlib, re, subprocess, sys
ROOT = pathlib.Path(__file__).resolve().parents[2]
checks=[]
def check(ok,label):
    checks.append((label,bool(ok)))
def read(rel): return (ROOT/rel).read_text(encoding='utf-8')

atomic_path=ROOT/'src/main/java/com/Regalia/AtomicFileStore.java'
atomic=atomic_path.read_text(encoding='utf-8') if atomic_path.exists() else ''
stock=read('src/main/java/com/Regalia/StockfishNative.java')
pgn=read('src/main/java/com/Regalia/PgnCacheManager.java')
js=read('src/main/assets/chess.src/ai-bridge.js')
build=read('build-chess.py')

check('File.createTempFile(' in atomic,'unique same-directory temporary file')
# v1.2.4 round-116 (P2-32): the eval-cache writer now streams encoded chunks
#   straight to the FileOutputStream, so the flush is `stream.flush()` instead of
#   `writer.flush()`. The property — data is flushed and the file descriptor is
#   synced before the rename — is unchanged; only the shape moved.
check('FileOutputStream' in atomic and '.getFD().sync()' in atomic
      and ('writer.flush()' in atomic or 'stream.flush()' in atomic),
      'flush and file-descriptor sync')
check('android.system.Os' in atomic and 'Os.rename(' in atomic,'API-23 atomic rename')
check('java.nio.file' not in atomic and 'finalFile.delete()' not in stock,'no NIO-only path or delete-before-replace')
check(stock.count('AtomicFileStore.writeUtf8')==1,'eval cache uses shared writer')
# v1.2.4 round-96 (VER-03): round-94 added a FOURTH legitimate atomic
#   publish in copyTags(). A global `==3` magic number made a correct fix
#   look like a regression. Assert the four SEMANTIC sites instead, so a
#   future fifth site is still a deliberate review rather than a silent
#   count bump.
_write_sites = (
    # round-152 P04: save/setTags use the bounded streaming overload; the
    # semantic-site count remains exact, so any fifth publish still fails.
    'AtomicFileStore.writeUtf8(file, pgn, MAX_PGN_WRITE_BYTES)',
    'AtomicFileStore.writeUtf8(tagsFile, serialized, MAX_TAGS_FILE_BYTES)',
    'AtomicFileStore.writeUtf8(tagsFile, "[]")',      # empty-tags rollback
    'AtomicFileStore.writeUtf8(dst,',                 # copyTags publish
)
check(pgn.count('AtomicFileStore.writeUtf8') == len(_write_sites)
      and all(site in pgn for site in _write_sites),
      'PGN cache has exactly the four semantic atomic publish sites')
check('public boolean persistentSetSync(String key, String value)' in stock,'synchronous preference API returns result')
check('return editor.commit();' in stock,'commit result is propagated')
check('public void persistentSetSync' not in stock,'old void preference API removed')
check('_writeToDiskNow()' in js and 'return fileOk||legacyOk;' in js,'JS returns durable backend result')
check('let fileOk=false,legacyOk=false;' in js,'file and legacy outcomes tracked independently')
check(js.count('_writeToDiskNow())_dirty=false;')==3,'all three dirty clears require durable success')
check('else _dirty=true;' in js,'forced clear failure retains dirty')
check('mkstemp(' in build and "OUT + \".tmp\"" not in build and 'OUT+".tmp"' not in build,'web builder uses unique temporary names')
check('src/main/jniLibs/' in read('.gitignore'),'engine payload remains excluded')
check((ROOT/'.github/dependabot.yml').is_file(),'Dependabot metadata restored')
check('language: c-cpp' in read('.github/workflows/codeql.yml') and 'build-mode: none' in read('.github/workflows/codeql.yml'),'CodeQL native no-build coverage restored')
check('persist-credentials: false' in read('.github/workflows/codeql.yml'),'CodeQL checkout credentials disabled')
check('mobsfscan==1.2.0' in read('.github/workflows/mobsf.yml'),'MobSF tool version pinned')
check((ROOT/'gradlew').stat().st_mode & 0o111,'gradlew executable on disk')
mode=subprocess.check_output(['git','ls-files','-s','gradlew'],cwd=ROOT,text=True).split()[0]
check(mode=='100755','gradlew executable in Git index')
check('AtomicFileStore.java' in read('src/main/java/com/Regalia/README.license'),'new Java file added to per-file license ledger')
java_dir=ROOT/'src/main/java/com/Regalia'
actual_java_count=sum(1 for p in java_dir.iterdir() if p.is_file() and p.suffix=='.java')
license_ledger=read('src/main/README.license')
count_match=re.search(r'java/\*\.java \((\d+) files',license_ledger)
check(count_match is not None and int(count_match.group(1))==actual_java_count,
      'top-level Java license count matches the real file set (%d)'%actual_java_count)
engine_rel='src/main/jniLibs/arm64-v8a/libstockfish.so'
engine_path=ROOT/engine_rel
tracked=subprocess.check_output(['git','ls-files','--',engine_rel],cwd=ROOT,text=True).strip()
ignored=subprocess.run(['git','check-ignore','-q',engine_rel],cwd=ROOT).returncode==0
check(not engine_path.exists() or (not tracked and ignored),'engine build input absent or untracked and ignored')
# v1.2.4 round-170 (WebView 84 baseline): shipped page JS must not call APIs
#   newer than Chrome 84 (Array.at / String.replaceAll / structuredClone /
#   Object.hasOwn). Negative guard for the ai-bridge plain-object fallback.
_asset_js = '\n'.join(p.read_text(encoding='utf-8') for p in sorted((ROOT/'src/main/assets/chess.src').glob('*.js')))
_asset_js += '\n' + read('src/main/assets/stats.html')
_forbidden_api = re.compile(r'Object\.hasOwn\s*\(|structuredClone\s*\(|\.replaceAll\s*\(|\.at\s*\(')
# Negative self-test: spaced call forms must also be caught (CodeRabbit PR #77).
_forbidden_samples = ('Object.hasOwn (o, k)', 'structuredClone (o)', 's.replaceAll (/a/, "b")', 'a.at (0)')
check(not _forbidden_api.search(_asset_js) and all(_forbidden_api.search(s) for s in _forbidden_samples),
      'shipped page JS stays within WebView 84 API floor')

for label,ok in checks: print(('PASS ' if ok else 'FAIL ')+label)
print('source-checks passed=%d total=%d'%(sum(ok for _,ok in checks),len(checks)))
if not all(ok for _,ok in checks): sys.exit(1)
