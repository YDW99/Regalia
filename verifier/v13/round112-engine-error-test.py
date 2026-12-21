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

"""Round-112 WORK-CQ-01: the page never receives a raw exception message.

Every onEngineError send site in StockfishNative used to concatenate
e.getMessage() into the JS payload. The JS layer shows that text to the user
(toast) and puts it into the notification bar, so an exception message
(file paths, engine output, internal state) was handed to the page.

The test has two halves:

  * a SOURCE gate: EVERY onEngineError call is scanned (paren aware) and
    none of them may contain a raw getMessage(); the finite error-code set
    and the bilingual texts must exist; postJsCallbackDirect must keep its
    generic try/catch; the baseline file (git HEAD) must still show the old
    raw-message sites, so the gate cannot pass by accident.
  * a RUNTIME gate: the engineErrorText()/postEngineError() pair is
    extracted from the production file, compiled and executed: the payload
    that reaches the page must be one of the stable bilingual strings, and
    it must NEVER contain the exception message. The raw exception must
    still be visible in the controlled Java log.

Run:  JAVA_HOME=<jdk> python3 verifier/v13/round112-engine-error-test.py
"""
from pathlib import Path
import os
import re
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[2]
PRODUCTION = ROOT / 'src/main/java/com/Regalia/StockfishNative.java'

if not PRODUCTION.is_file():
    raise SystemExit('FAIL production StockfishNative.java is missing')
source = PRODUCTION.read_text(encoding='utf-8')

failures = []


def check(ok, label):
    if ok:
        print('PASS ' + label)
    else:
        failures.append(label)
        print('FAIL ' + label)


def scan_calls(text, needle):
    """Return the full source of every call to postJsCallback whose first
    argument starts with needle (paren aware, string literal aware)."""
    results = []
    for m in re.finditer(r'postJsCallback\s*\(', text):
        i = m.end() - 1
        depth = 0
        j = i
        in_string = False
        while j < len(text):
            c = text[j]
            if in_string:
                if c == chr(92):
                    j += 2
                    continue
                if c == '"':
                    in_string = False
            else:
                if c == '"':
                    in_string = True
                elif c == '(':
                    depth += 1
                elif c == ')':
                    depth -= 1
                    if depth == 0:
                        break
            j += 1
        call = text[m.start():j + 1]
        if needle in call:
            results.append(call)
    return results


def extract_method(text, signature):
    idx = text.find(signature)
    if idx < 0:
        raise SystemExit('FAIL method not found: ' + signature)
    start = text.rfind(chr(10), 0, idx) + 1
    brace = text.find('{', idx)
    depth = 0
    i = brace
    in_string = False
    in_char = False
    while i < len(text):
        c = text[i]
        if in_string:
            if c == chr(92):
                i += 2
                continue
            if c == '"':
                in_string = False
        elif in_char:
            if c == chr(92):
                i += 2
                continue
            if c == "'":
                in_char = False
        else:
            if c == '"':
                in_string = True
            elif c == "'":
                in_char = True
            elif c == '{':
                depth += 1
            elif c == '}':
                depth -= 1
                if depth == 0:
                    return text[start:i + 1]
        i += 1
    raise SystemExit('FAIL unbalanced braces for ' + signature)


# ---------------------------------------------------------------- source gate
# R-20 narrowed the native surface to ONE machine-code sink. JavaScript owns
# all localisation; counting legacy bilingual string senders would now bless the
# old contract and miss accidental duplicate notifications.
engine_error_calls = scan_calls(source, 'onEngineError')
check(len(engine_error_calls) == 1,
      'exactly one native onEngineError sink remains (' + str(len(engine_error_calls)) + ')')
check(bool(engine_error_calls) and
      'postJsCallback("onEngineError(" + escapeJsString(code) + ")")' in engine_error_calls[0],
      'the sole sink emits only the escaped stable machine code')

raw = [c for c in engine_error_calls if 'getMessage()' in c]
check(len(raw) == 0, 'no onEngineError call concatenates a raw exception message')
for call in raw:
    print('    RAW SITE: ' + ' '.join(call.split())[:200])

check('postEngineError(ENGINE_ERROR_INIT, e)' in source,
      'the initEngine failure site uses the stable INIT code')
check('postEngineError(ENGINE_ERROR_INIT, t)' in source,
      'the initEngine retry site uses the stable INIT code')
start_null_sites = source.count('postEngineError(ENGINE_ERROR_START, null)')
check(start_null_sites == 1,
      'the outer process-start failure emits START exactly once (found ' + str(start_null_sites) + ')')
check('postEngineError(ENGINE_ERROR_START, e2)' not in source,
      'the inner sh fallback logs only and cannot double-report START')
# v1.2.4 round-115 (P2-9): restartEngine() gained two more failure paths (the
# outer task and the retry submission). The property is unchanged — EVERY
# restart failure site must use the stable RESTART code — so the assertion now
# counts all of them instead of pinning exactly two.
restart_sites = re.findall(r'postEngineError\(ENGINE_ERROR_RESTART,', source)
check(len(restart_sites) >= 2,
      'every restart failure site uses the stable RESTART code (' + str(len(restart_sites)) + ' sites)')

codes = re.findall(r'private static final String (ENGINE_ERROR_\w+) = "([a-z_]+)";', source)
expected_codes = {
    'engine_init_failed', 'engine_start_failed', 'engine_restart_failed',
    'engine_busy', 'engine_not_ready', 'shutdown_in_progress',
    'engine_file_missing', 'engine_init_timeout', 'engine_init_interrupted',
    'engine_recovery_failed'
}
check(len(codes) == 10 and {value for _, value in codes} == expected_codes,
      'the native error surface is exactly the ten stable machine codes')
check('private String engineErrorText(' not in source,
      'Java no longer owns locale-specific engine error presentation')

check('private void postJsCallbackDirect(final String jsExpression)' in source,
      'postJsCallbackDirect is still present')
direct = extract_method(source, 'private void postJsCallbackDirect(')
check('catch (Throwable e)' in direct,
      'postJsCallbackDirect keeps its generic try/catch')
check('Log.e(TAG, "engine error (" + code + ")", cause)' in source,
      'the raw exception is still recorded in the controlled Java log')

# The JS module must accept the same finite set and every code must have both
# application-language texts. Unknown legacy/native text folds to engine_error.
ai_bridge = (ROOT / 'src/main/assets/chess.src/ai-bridge.js').read_text(encoding='utf-8')
game_logic = (ROOT / 'src/main/assets/chess.src/game-logic.js').read_text(encoding='utf-8')
def bilingual_entry(text, code):
    """Return (zh, en) for `code`, or None when the entry is missing, has an
    empty side, or has IDENTICAL zh/en texts.

    round-115 (V-06): the previous regex only required both sides to be
    non-empty, so a regression that left the English text untranslated
    (zh == en) passed the gate silently. The engine-error surface must stay
    genuinely bilingual; this helper is the single place that decides it.
    """
    m = re.search(r"'" + re.escape(code) + r"':\{zh:'([^']*)',en:'([^']*)'\}", text)
    if m is None:
        return None
    zh, en = m.group(1), m.group(2)
    if not zh or not en or zh == en:
        return None
    return zh, en


for value in sorted(expected_codes):
    check("'" + value + "'" in ai_bridge, 'JS allowlist contains ' + value)
    check(bilingual_entry(game_logic, value) is not None,
          'bilingual JS presentation exists and is translated for ' + value)
# round-115 (V-06): the generic fallback entry is what unknown/legacy codes
# render, so it must be translated as well.
check(bilingual_entry(game_logic, 'engine_error') is not None,
      'the generic engine_error fallback entry is bilingual and translated')
# v1.2.4 round-163 (C3-3/D7): the missing-engine text and persistent notice are bilingual.
check(bilingual_entry(game_logic, 'engine_file_missing') == (
    '未找到引擎文件，AI 功能不可用', 'Engine file not found; AI features are unavailable'),
      'round-163 D7 engine_file_missing has the new bilingual terminal text')
check(bilingual_entry(game_logic, 'engine_unavailable_banner') is not None,
      'round-163 D7 the persistent missing-engine banner is bilingual and translated')
# round-115 (V-06): the gate must actually REJECT a duplicated translation.
# These fixtures never touch production files; they prove the checker fails
# closed, so relaxing the helper back to "both sides non-empty" would redden
# the gate instead of silently blessing an untranslated entry.
check(bilingual_entry("'engine_busy':{zh:'\u5f15\u64ce\u6b63\u5fd9',en:'Engine is busy'}",
                      'engine_busy') == ('\u5f15\u64ce\u6b63\u5fd9', 'Engine is busy'),
      'V-06 positive fixture: a distinct zh/en pair is accepted')
for label, fixture in (
        ('identical zh/en text', "'engine_busy':{zh:'Engine is busy',en:'Engine is busy'}"),
        ('empty zh text', "'engine_busy':{zh:'',en:'Engine is busy'}"),
        ('empty en text', "'engine_busy':{zh:'\u5f15\u64ce\u6b63\u5fd9',en:''}"),
        ('missing en field', "'engine_busy':{zh:'\u5f15\u64ce\u6b63\u5fd9'}"),
        ('missing entry', "'engine_ready':{zh:'\u5c31\u7eea',en:'Ready'}")):
    check(bilingual_entry(fixture, 'engine_busy') is None,
          'V-06 negative fixture is rejected: ' + label)
check("?msg:'engine_error'" in ai_bridge,
      'unknown or legacy free-form input collapses to the generic JS error')

# The fixed pre-round-112 object must still contain the old raw-message sites,
# so a gate that silently stopped scanning cannot pass. HEAD is the candidate.
baseline_ref = os.environ.get('REGALIA_R112_BASELINE',
                              '5d2fdce4a12449397c58654e26110840ce1df01f')
try:
    baseline = subprocess.run(
        ['git', '-C', str(ROOT), 'show',
         baseline_ref + ':src/main/java/com/Regalia/StockfishNative.java'],
        capture_output=True, text=True, check=True).stdout
except Exception:
    baseline = None
if not baseline:
    print('SKIPPED: fixed pre-round-112 baseline ' + baseline_ref
          + ' is unavailable; the required engine-error A/B gate cannot run.')
    raise SystemExit(78)
base_calls = scan_calls(baseline, 'onEngineError')
base_raw = [c for c in base_calls if 'getMessage()' in c]
check(len(base_raw) >= 5,
      'the baseline really had raw-message send sites (' + str(len(base_raw)) + ')')
check(len(base_calls) > len(engine_error_calls),
      'A/B RED to GREEN: many legacy senders collapse to one machine-code sink')

if failures:
    raise SystemExit('round112-engine-error-test: source gate FAILED ' + ', '.join(failures))

# --------------------------------------------------------------- runtime gate
post_of = extract_method(source, 'private void postEngineError(')
if len(codes) != 10:
    raise SystemExit('FAIL the ten error codes were not found in the production file')

HARNESS = '''package com.Regalia;
import android.util.Log;
import java.util.ArrayList;
import java.util.List;
public final class EngineErrorHarness {
  static final String TAG = "StockfishNative";
  static final List<String> posted = new ArrayList<String>();
  static void postJsCallback(String js){posted.add(js);}
  private static String escapeJsString(String s){
    if(s==null) return "''";
    StringBuilder sb=new StringBuilder("'");
    for(int i=0;i<s.length();i++){
      char c=s.charAt(i);
      if(c==39||c==92){sb.append((char)92).append(c);}
      else if(c==10){sb.append((char)92).append('n');}
      else if(c==13){sb.append((char)92).append('r');}
      else if(c==9){sb.append((char)92).append('t');}
      else sb.append(c);
    }
    return sb.append("'").toString();
  }
__CODES__
__POST__
  public static void main(String[] args){
    String secret="/data/user/0/com.Regalia/files/engine/stockfish: Permission denied";
    Exception cause=new Exception(secret);
    String[] codes={ENGINE_ERROR_INIT,ENGINE_ERROR_START,ENGINE_ERROR_RESTART,
      ENGINE_ERROR_BUSY,ENGINE_ERROR_NOT_READY,ENGINE_ERROR_SHUTDOWN,
      ENGINE_ERROR_MISSING,ENGINE_ERROR_INIT_TIMEOUT,
      ENGINE_ERROR_INIT_INTERRUPTED,ENGINE_ERROR_RECOVERY};
    for(int i=0;i<codes.length;i++){
      posted.clear();Log.lines.clear();
      new EngineErrorHarness().postEngineError(codes[i],cause);
      System.out.println("PAYLOAD "+posted.get(0));
      System.out.println("LOG "+Log.lines.get(0));
    }
  }
}
'''
HARNESS = HARNESS.replace('__CODES__', '\n'.join(
    '  private static final String %s = "%s";' % (name, value) for name, value in codes))
HARNESS = HARNESS.replace('__POST__', post_of)

# The harness Log stub records the controlled-log line.
LOG_STUB = '''package android.util;
import java.util.ArrayList;
import java.util.List;
public final class Log {
  public static final List<String> lines = new ArrayList<String>();
  public static int d(String tag,String msg){return record(tag,msg,null);}
  public static int i(String tag,String msg){return record(tag,msg,null);}
  public static int w(String tag,String msg){return record(tag,msg,null);}
  public static int w(String tag,String msg,Throwable tr){return record(tag,msg,tr);}
  public static int e(String tag,String msg){return record(tag,msg,null);}
  public static int e(String tag,String msg,Throwable tr){return record(tag,msg,tr);}
  private static int record(String tag,String msg,Throwable tr){
    // The controlled Java log keeps the throwable, so the record shows it.
    lines.add(tr==null?msg:(msg+" || "+tr.toString()));
    System.err.println("STUB-LOG "+tag+": "+msg+(tr==null?"":" ("+tr+")"));
    return 0;
  }
}
'''

with tempfile.TemporaryDirectory(prefix='regalia-r112-err-') as tmp:
    base = Path(tmp)
    src = base / 'src'
    classes = base / 'classes'
    (src / 'com/Regalia').mkdir(parents=True, exist_ok=True)
    (src / 'android/util').mkdir(parents=True, exist_ok=True)
    classes.mkdir()
    (src / 'android/util/Log.java').write_text(LOG_STUB, encoding='utf-8')
    (src / 'com/Regalia/EngineErrorHarness.java').write_text(HARNESS, encoding='utf-8')
    javac = os.path.join(os.environ.get('JAVA_HOME', ''), 'bin', 'javac')
    java = os.path.join(os.environ.get('JAVA_HOME', ''), 'bin', 'java')
    if not os.path.isfile(javac):
        javac, java = 'javac', 'java'
    subprocess.run([javac, '-encoding', 'UTF-8', '-nowarn', '-d', str(classes),
                    str(src / 'android/util/Log.java'),
                    str(src / 'com/Regalia/EngineErrorHarness.java')], check=True)
    out = subprocess.run([java, '-cp', str(classes), 'com.Regalia.EngineErrorHarness'],
                         check=True, capture_output=True, text=True).stdout
    payloads = [l[len('PAYLOAD '):] for l in out.splitlines() if l.startswith('PAYLOAD ')]
    logs = [l[len('LOG '):] for l in out.splitlines() if l.startswith('LOG ')]
    check(len(payloads) == len(codes) and len(logs) == len(codes),
          'the harness produced one machine-code payload and one log line for every code')
    secret = 'Permission denied'
    for i, p in enumerate(payloads):
        check(secret not in p and '/data/user' not in p,
              'payload contains neither the raw exception nor a filesystem path')
        expected = "onEngineError('%s')" % codes[i][1]
        check(p == expected, 'payload is exactly the stable code ' + codes[i][1])
    check(len(set(payloads)) == len(codes), 'all ten native payloads are distinct')
    check(all(secret in l for l in logs),
          'the controlled Java log still carries the raw exception')

if failures:
    raise SystemExit('round112-engine-error-test: FAILED ' + ', '.join(failures))
print('round112-engine-error-test: OK')
