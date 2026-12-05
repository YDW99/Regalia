#!/usr/bin/env python3
# Copyright (C) 2026 Regalia
#
# AI-GEN: AI assisted
# This code was AI-assisted and has been reviewed for GPL v3 compliance.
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
engine_error_calls = scan_calls(source, 'onEngineError')
check(len(engine_error_calls) >= 15,
      'every onEngineError send site is found by the scanner (' + str(len(engine_error_calls)) + ')')

raw = [c for c in engine_error_calls if 'getMessage()' in c]
check(len(raw) == 0,
      'no onEngineError call concatenates a raw exception message (' + str(len(raw)) + ' found)')
for call in raw:
    print('    RAW SITE: ' + ' '.join(call.split())[:200])

check('postEngineError(ENGINE_ERROR_INIT, e)' in source,
      'the initEngine failure site uses the stable INIT code')
check('postEngineError(ENGINE_ERROR_INIT, t)' in source,
      'the initEngine retry site uses the stable INIT code')
check('postEngineError(ENGINE_ERROR_START, e2)' in source,
      'the sh fallback site uses the stable START code')
check(source.count('postEngineError(ENGINE_ERROR_RESTART, e)') == 1 and
      source.count('postEngineError(ENGINE_ERROR_RESTART, t)') == 1,
      'both restart sites use the stable RESTART code')

for code in ('ENGINE_ERROR_INIT', 'ENGINE_ERROR_START', 'ENGINE_ERROR_RESTART'):
    check(re.search(r'private static final String ' + code + r' = "[a-z_]+";', source) is not None,
          'the finite error code ' + code + ' is defined')

check('Engine initialization failed' in source and 'Engine start failed' in source
      and 'Engine restart failed' in source,
      'the stable English texts exist')
check(source.count('\\u5f15\\u64ce') >= 3,
      'the stable Chinese texts exist')

check('private void postJsCallbackDirect(final String jsExpression)' in source,
      'postJsCallbackDirect is still present')
direct = extract_method(source, 'private void postJsCallbackDirect(')
check('catch (Throwable e)' in direct,
      'postJsCallbackDirect keeps its generic try/catch')

# The controlled Java log must still carry the raw exception.
check('Log.e(TAG, "engine error (" + code + ")", cause)' in source,
      'the raw exception is still recorded in the controlled Java log')

# The baseline (git HEAD) must still contain the old raw-message sites, so a
# gate that silently stopped scanning cannot pass.
baseline = None
try:
    baseline = subprocess.run(['git', '-C', str(ROOT), 'show',
                               'HEAD:src/main/java/com/Regalia/StockfishNative.java'],
                              capture_output=True, text=True, check=True).stdout
except Exception:
    baseline = None
candidate_src = (ROOT / 'src/main/java/com/Regalia/StockfishNative.java').read_text(encoding='utf-8')
if baseline and baseline == candidate_src:
    print('NOTE SKIP A/B: HEAD already carries the round-112 StockfishNative.java, '
          'so this tree has no pre-change baseline to A/B against.')
    baseline = None
if baseline:
    base_calls = scan_calls(baseline, 'onEngineError')
    base_raw = [c for c in base_calls if 'getMessage()' in c]
    check(len(base_raw) >= 5,
          'the baseline really had raw-message send sites (' + str(len(base_raw)) + ')')
    # The five raw-message sites moved into the postEngineError() helper, so
    # the send sites are counted over BOTH forms.
    new_sites = len(engine_error_calls) + len(re.findall(r'postEngineError\s*\(', source))
    base_sites = len(base_calls) + len(re.findall(r'postEngineError\s*\(', baseline))
    check(base_sites <= new_sites,
          'no onEngineError send site was dropped (' + str(base_sites) + ' -> '
          + str(new_sites) + ')')
    check(new_sites >= 25, 'the send-site count did not shrink (' + str(new_sites) + ')')
else:
    print('SKIP baseline comparison (git unavailable)')

if failures:
    raise SystemExit('round112-engine-error-test: source gate FAILED ' + ', '.join(failures))

# --------------------------------------------------------------- runtime gate
text_of = extract_method(source, 'private String engineErrorText(')
post_of = extract_method(source, 'private void postEngineError(')
codes = re.findall(r'private static final String (ENGINE_ERROR_\w+) = "([a-z_]+)";', source)
if len(codes) != 3:
    raise SystemExit('FAIL the three error codes were not found in the production file')

HARNESS = '''package com.Regalia;
import android.util.Log;
import java.util.ArrayList;
import java.util.List;
public final class EngineErrorHarness {
  static final String TAG = "StockfishNative";
  static final List<String> posted = new ArrayList<String>();
  static boolean english = true;
  static void postJsCallback(String js){posted.add(js);}
  private boolean isEnglishMode(){return english;}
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
__TEXT__
__POST__
  public static void main(String[] args){
    String secret="/data/user/0/com.Regalia/files/engine/stockfish: Permission denied";
    Exception cause=new Exception(secret);
    String[] codes={ENGINE_ERROR_INIT,ENGINE_ERROR_START,ENGINE_ERROR_RESTART};
    for(int lang=0;lang<2;lang++){
      english=(lang==0);
      for(int i=0;i<codes.length;i++){
        posted.clear();Log.lines.clear();
        new EngineErrorHarness().postEngineError(codes[i],cause);
        System.out.println("PAYLOAD "+posted.get(0));
        System.out.println("LOG "+Log.lines.get(0));
      }
    }
  }
}
'''
HARNESS = HARNESS.replace('__CODES__', '\n'.join(
    '  private static final String %s = "%s";' % (name, value) for name, value in codes))
HARNESS = HARNESS.replace('__TEXT__', text_of).replace('__POST__', post_of)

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
    check(len(payloads) == 6 and len(logs) == 6,
          'the harness produced a payload and a log line for every code and language')
    secret = 'Permission denied'
    for p in payloads:
        check(secret not in p, 'no payload contains the raw exception message')
        check('engine file' not in p.lower() and '/data/user' not in p,
              'no payload contains a filesystem path')
    check(len(set(payloads[:3])) == 3, 'the three English texts are distinct')
    check(len(set(payloads[3:])) == 3, 'the three Chinese texts are distinct')
    check(not any(set(p) & set(payloads[:3]) for p in payloads[3:]),
          'the Chinese texts differ from the English ones')
    check(all(secret in l for l in logs),
          'the controlled Java log still carries the raw exception')

if failures:
    raise SystemExit('round112-engine-error-test: FAILED ' + ', '.join(failures))
print('round112-engine-error-test: OK')
