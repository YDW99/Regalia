#!/usr/bin/env python3
# v1.2.4 round-94 (§9.3 / §9.4): behavioural contract checks.
#   append-only helper in verifier/runs/ — deliberately does NOT touch
#   source-checks.py / source-gate.py, so their 24/24 and 38/38 counts stay
#   intact. Run standalone from the repository ROOT:
#       python3 verifier/runs/round94-contract-checks.py
import os, re, sys, glob
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
checks = []
def check(name, ok, detail=''):
    checks.append((name, bool(ok), detail))

JAVA = sorted(glob.glob(str(ROOT / 'src/main/java/com/Regalia/*.java')))
MODULES = sorted(glob.glob(str(ROOT / 'src/main/assets/chess.src/*.js')))
BUNDLE = ROOT / 'src/main/assets/chess.html'
STATS = ROOT / 'src/main/assets/stats.html'

def text(p): return Path(p).read_text(encoding='utf-8')
def strip_comments_js(s):
    """Remove // and /* */ comments (line-oriented, string-safe enough for
    identifier extraction). Without this, prose such as 'ai-bridge.js (PGN...)'
    is misread as a bridge.js() call."""
    s = re.sub(r'/\*.*?\*/', '', s, flags=re.S)
    out = []
    for line in s.split('\n'):
        # drop a full-line // comment; keep code lines (inline // is rare in
        # identifier-bearing expressions in this tree, and cannot create a
        # false 'bridge.' token on its own).
        if line.lstrip().startswith('//'):
            continue
        out.append(line)
    return '\n'.join(out)

java_all_raw = '\n'.join(text(p) for p in JAVA)
java_all = strip_comments_js(java_all_raw)
js_all_raw = '\n'.join(text(p) for p in MODULES)
js_all = strip_comments_js(js_all_raw)

# ---- 1. Java @JavascriptInterface <-> JS bridge.X() 双向差集
# Both @JavascriptInterface and @android.webkit.JavascriptInterface occur.
iface = set(re.findall(
    r'@(?:android\.webkit\.)?JavascriptInterface\s+(?:public\s+)?[\w<>\[\],.?]+\s+(\w+)\s*\(',
    java_all_raw))
calls = set(re.findall(r'\bbridge\.(\w+)\s*\(', js_all))
calls |= set(re.findall(r'\bAndroidBridge\.(\w+)\s*\(', js_all))
missing_in_java = sorted(calls - iface)
check('every JS-referenced bridge method has a @JavascriptInterface',
      not missing_in_java, 'missing=' + ','.join(missing_in_java[:12]))
check('@JavascriptInterface surface still >= 99',
      len(iface) >= 99, 'count=%d' % len(iface))

# ---- 2. Java postJsCallback("<name>(" <-> JS 函数定义 双向差集
KEYWORDS = {'if', 'for', 'while', 'switch', 'catch', 'try', 'return',
            'function', 'typeof', 'else', 'throw', 'new', 'do'}
posted = {n for n in re.findall(
    r'postJsCallback\(\s*"([A-Za-z_$][\w$]*)\s*\(', java_all_raw)
    if n not in KEYWORDS}
defined = set(re.findall(r'^\s*(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(', js_all, re.M))
defined |= set(re.findall(r'\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=', js_all))
defined |= set(re.findall(r'\bfunction\s+([A-Za-z_$][\w$]*)\s*\(', js_all))
# multi-declarator statements: `let a=null,b=null,c=null;`
for decl in re.findall(r'^\s*(?:const|let|var)\s+([^;\n]+)', js_all, re.M):
    for part in decl.split(','):
        m = re.match(r'\s*([A-Za-z_$][\w$]*)', part)
        if m: defined.add(m.group(1))
defined |= set(re.findall(r'^\s*window\.([A-Za-z_$][\w$]*)\s*=', js_all, re.M))
orphan_posts = sorted(posted - defined)
check('every postJsCallback target has a JS function definition',
      not orphan_posts, 'orphans=' + ','.join(orphan_posts[:12]))
check('callback contract surface non-trivial',
      len(posted) >= 12 and len(defined) >= 100,
      'posted=%d defined=%d' % (len(posted), len(defined)))

# ---- 3. §9.4 台账 .java / .js 名集合 ⊇ 真实文件集合
# The per-file ledgers are APPEND-ONLY and legitimately name deleted files,
# so the correct behavioural assertion is containment, not equality.
ledger_java = text(ROOT / 'src/main/java/com/Regalia/README.license')
ledger_js = text(ROOT / 'src/main/assets/chess.src/README.license')
real_java = {os.path.basename(p) for p in JAVA}
real_js = {os.path.basename(p) for p in MODULES}
led_java_names = set(re.findall(r'[\w./-]*\.java\b', ledger_java))
led_js_names = set(re.findall(r'[\w./-]*\.js\b', ledger_js))
check('every real .java file is named in its per-file ledger',
      real_java <= led_java_names,
      'absent=' + ','.join(sorted(real_java - led_java_names)[:12]))
check('every real chess.src module is named in its ledger',
      real_js <= led_js_names,
      'absent=' + ','.join(sorted(real_js - led_js_names)[:12]))

# ---- 4. 导出列表一致性：export {A,B} 的名字必须在模块集合里有定义
# (cross-module exports are intentional in source-module mode; the bundle
#  strips export lines entirely, so the assertion is bundle-wide.)
for p in MODULES:
    s = strip_comments_js(text(p))
    for m in re.finditer(r'^export\s*\{([^}]*)\}', s, re.M):
        body = re.sub(r'//[^\n]*', '', m.group(1))
        names = [x.strip().split(' as ')[-1].strip()
                 for x in body.split(',') if x.strip()]
        undef = [n for n in names if n not in defined]
        check('export list resolves in ' + os.path.basename(p),
              not undef, 'undefined=' + ','.join(undef[:8]))

# ---- 5. 持久化故障注入：_dirty 的清除必须要求 durable 成功
store = text(ROOT / 'src/main/assets/chess.src/ai-bridge.js')
check('failed write retains _dirty',
      'if(_writeToDiskNow())_dirty=false; else _dirty=true;' in store)
bad_clear = [l.strip() for l in store.split('\n')
             if '_dirty=false' in l and '_writeToDiskNow()' not in l
             and not l.strip().startswith('//')
             and not re.match(r'^\s*(?:let|const|var)\s', l)]  # declarations are not clears
check('no unconditional _dirty=false after a failed write',
      not bad_clear, 'sites=' + str(bad_clear[:4]))

# ---- 6. bundle 与源模块同源（build-chess.py 产物未被手改）
bundle = text(BUNDLE)
check('bundle contains round-94 dialog framework', '_r94ShowDialog' in bundle)
check('bundle contains boardFlipped view flag', 'let boardFlipped=false;' in bundle)
check('bundle contains proof-of-life batch clock', '_batchLastProofOfLifeAt' in bundle)
check('bundle contains transactional PGN rollback', '_prevImport' in bundle)
check('Java raced-stop abandonment present',
      'stopArrivedDuringSetup' in text(ROOT / 'src/main/java/com/Regalia/StockfishNative.java'))
check('stats.html has onStatsHTMLExported',
      'function onStatsHTMLExported' in text(STATS))

for name, ok, detail in checks:
    print(('PASS ' if ok else 'FAIL ') + name + ((' :: ' + detail) if detail else ''))
passed = sum(1 for _, ok, _ in checks if ok)
print('round94-contract-checks passed=%d total=%d' % (passed, len(checks)))
sys.exit(0 if passed == len(checks) else 1)
