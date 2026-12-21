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

"""Round-112 L-01: the SAF picker failure toasts go through the T() bridge.

Three hardcoded English strings ("Activity unavailable" x2 and
"File picker unavailable") used to be posted straight to the page. They now
go through the EXISTING bilingual T() mechanism.

The test has two halves:

  * a SOURCE gate: the hardcoded toast literals are gone, both call sites
    use the localized helper, and the helper really calls T();
  * a RUNTIME gate: the Java helper is extracted from the production file,
    compiled and asked for the JS expression it produces; that expression is
    then executed in Node against a page that mimics chess.html (showToast,
    _i18n, T, _lang). The toast must be Chinese for a Chinese page and
    English for an English page, and a real dictionary entry must win over
    the runtime registration.

Run:  JAVA_HOME=<jdk> python3 verifier/v13/round112-saf-i18n-test.py
"""
from pathlib import Path
import json
import os
import re
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[2]
PRODUCTION = ROOT / 'src/main/java/com/Regalia/SafPickerHelper.java'

if not PRODUCTION.is_file():
    raise SystemExit('FAIL production SafPickerHelper.java is missing')
source = PRODUCTION.read_text(encoding='utf-8')


def extract_method(text, signature):
    """Return the Java source of the method that starts with the signature."""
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
failures = []


def check(ok, label):
    if ok:
        print('PASS ' + label)
    else:
        failures.append(label)
        print('FAIL ' + label)


check("showToast('Activity unavailable')" not in source,
      'no hardcoded Activity unavailable toast')
check("showToast('File picker unavailable')" not in source,
      'no hardcoded File picker unavailable toast')
check(source.count('showActivityUnavailableToast();') == 2,
      'both Activity-unavailable call sites use the localized helper')
check(source.count('showFilePickerUnavailableToast();') >= 4,
      'every File-picker-unavailable call site uses the localized helper')
check("T('export_already_in_progress')" in source,
      'the existing T() bridge pattern is still in the file')
check('I18N_ACTIVITY_UNAVAILABLE' in source and 'I18N_FILE_PICKER_UNAVAILABLE' in source,
      'the i18n keys are named constants')
check('T(' in source and '_i18n[' in source,
      'the helper goes through the existing T() bridge and registers the key in _i18n')
check('showLocalizedToast(I18N_ACTIVITY_UNAVAILABLE' in source,
      'the new helper follows the export_already_in_progress pattern')

# v1.2.4 round-163 (C3-5): the SAF import callback must remove ONLY its own
# overlay by id; the generic first-dialog selector deleted unrelated modals.
check("document.querySelector('.dov[role=\"dialog\"]')" not in source,
      'C3-5 the import callback no longer deletes the first generic .dov dialog')
check("document.getElementById('_engineConfigOverlay')" in source,
      'C3-5 the import callback removes the engine-config overlay by its exact id')
check("if(d)d.remove();var fb=document.getElementById('_fileBrowserOverlay')" in source,
      'C3-5 the engine-config overlay removal stays null-safe and keeps the file-browser cleanup')


# v1.2.4 round-167 (K82): the checks above only prove the string exists. Run the callback's
#   own JS against a page that holds the engine-config overlay, the file-browser overlay and
#   an unrelated dialog: only the two named overlays may disappear.
def _strip_java_comments(java):
    """v1.2.4 round-171 (#27): drop // and /* */ comments while keeping string literals."""
    out = []
    i = 0
    n = len(java)
    state = None
    while i < n:
        c = java[i]
        nxt = java[i + 1] if i + 1 < n else ''
        if state == 'line':
            if c == '\n':
                state = None
                out.append(c)
            i += 1
            continue
        if state == 'block':
            if c == '*' and nxt == '/':
                state = None
                i += 2
            else:
                i += 1
            continue
        if state in ('str', 'chr'):
            out.append(c)
            if c == '\\' and i + 1 < n:
                out.append(nxt)
                i += 2
                continue
            if (state == 'str' and c == '"') or (state == 'chr' and c == "'"):
                state = None
            i += 1
            continue
        if c == '/' and nxt == '/':
            state = 'line'
            i += 2
            continue
        if c == '/' and nxt == '*':
            state = 'block'
            i += 2
            continue
        out.append(c)
        if c == '"':
            state = 'str'
        elif c == "'":
            state = 'chr'
        i += 1
    return ''.join(out)


def _c35_script(text):
    # round-169 (#89): scope the dispatch to handleImportResult() BEFORE the read
    #   worker starts, so moving the overlay cleanup into the read-failure catch
    #   can no longer satisfy the extraction.
    # v1.2.4 round-171 (#27): a commented-out postJsCallback() must not satisfy the
    #   regex — scan the comment-stripped copy of the dispatch slice.
    entry = text.find('public void handleImportResult(')
    if entry < 0:
        return ''
    read_start = text.find('new Thread', entry)
    dispatch = text[entry:read_start] if read_start >= 0 else text[entry:]
    dispatch = _strip_java_comments(dispatch)
    match = re.search(r'callbacks\.postJsCallback\(\s*"((?:[^"\\]|\\.)*_engineConfigOverlay(?:[^"\\]|\\.)*)"\s*\)',
                      dispatch)
    return bytes(match.group(1), 'utf-8').decode('unicode_escape') if match else ''


def _run_c35(ids):
    page = ('var showEngineConfig=true;var __present=new Set(' + json.dumps(ids) + ');'
            'var __removed=[];'
            'var document={getElementById:function(id){return __present.has(id)?'
            '{remove:function(){if(__present.delete(id))__removed.push(id);}}:null;}};'
            + _c35_script(source) +
            '\nconsole.log(JSON.stringify({removed:__removed.slice().sort(),'
            'left:Array.from(__present).sort(),shown:showEngineConfig}));\n')
    with tempfile.TemporaryDirectory(prefix='regalia-r112-c35-') as tmp:
        jsfile = Path(tmp) / 'page.js'
        jsfile.write_text(page, encoding='utf-8')
        res = subprocess.run(['node', str(jsfile)], capture_output=True, text=True)
        if res.returncode != 0:
            raise SystemExit('FAIL the C3-5 callback script did not run: ' + res.stderr)
        return json.loads(res.stdout.strip().splitlines()[-1])


check(bool(_c35_script(source)), 'C3-5 the import callback JS expression can be extracted from the Java source')
c35_all = _run_c35(['_engineConfigOverlay', '_fileBrowserOverlay', '_setupStartConfirm'])
check(c35_all == {'removed': ['_engineConfigOverlay', '_fileBrowserOverlay'],
                  'left': ['_setupStartConfirm'], 'shown': False},
      'C3-5 the callback deletes both overlays and leaves an unrelated dialog open')
c35_no_engine = _run_c35(['_fileBrowserOverlay', '_setupStartConfirm'])
check(c35_no_engine == {'removed': ['_fileBrowserOverlay'],
                        'left': ['_setupStartConfirm'], 'shown': False},
      'C3-5 the file-browser overlay is cleaned up even when the engine-config overlay is absent')

if failures:
    raise SystemExit('round112-saf-i18n-test: source gate FAILED')

# --------------------------------------------------------------- runtime gate
helper = extract_method(source, 'private void showLocalizedToast(')
escaper = extract_method(source, 'private static String escapeKey(')

HARNESS = '''package com.Regalia;
import java.util.ArrayList;
import java.util.List;
public final class SafI18nHarness {
  static final List<String> posted = new ArrayList<String>();
  static final String[] KEYS = {"activity_unavailable","file_picker_unavailable"};
  static final String[] ZH = {"\u6d3b\u52a8\u4e0d\u53ef\u7528","\u6587\u4ef6\u9009\u62e9\u5668\u4e0d\u53ef\u7528"};
  static final String[] EN = {"Activity unavailable","File picker unavailable"};
  static final Callbacks callbacks = new Callbacks();
  static class Callbacks { void postJsCallback(String js){posted.add(js);} }
__HELPER__
__ESCAPER__
  public static void main(String[] args){
    for(int i=0;i<KEYS.length;i++){
      posted.clear();
      new SafI18nHarness().showLocalizedToast(KEYS[i],ZH[i],EN[i]);
      System.out.println("JS "+KEYS[i]+" "+posted.get(0));
    }
  }
}
'''
HARNESS = HARNESS.replace('__HELPER__', helper).replace('__ESCAPER__', escaper)

JS_PAGE = '''
var __toast = null;
function showToast(t){ __toast = t; }
var _lang = process.argv[3] || 'zh';
var _i18n = {};
if (process.argv[4] === 'preset') {
  _i18n['file_picker_unavailable'] = {zh:'\u6587\u4ef6\u9009\u62e9\u5668\u4e0d\u53ef\u7528(dict)',en:'File picker unavailable (dictionary)'};
}
function T(key){return _i18n[key]?.[_lang]||_i18n[key]?.zh||key;}
'''

with tempfile.TemporaryDirectory(prefix='regalia-r112-i18n-') as tmp:
    base = Path(tmp)
    src = base / 'src'
    classes = base / 'classes'
    (src / 'com/Regalia').mkdir(parents=True, exist_ok=True)
    classes.mkdir()
    (src / 'com/Regalia/SafI18nHarness.java').write_text(HARNESS, encoding='utf-8')
    javac = os.path.join(os.environ.get('JAVA_HOME', ''), 'bin', 'javac')
    java = os.path.join(os.environ.get('JAVA_HOME', ''), 'bin', 'java')
    if not os.path.isfile(javac):
        javac, java = 'javac', 'java'
    subprocess.run([javac, '-encoding', 'UTF-8', '-nowarn', '-d', str(classes),
                    str(src / 'com/Regalia/SafI18nHarness.java')], check=True)
    out = subprocess.run([java, '-cp', str(classes), 'com.Regalia.SafI18nHarness'],
                         check=True, capture_output=True, text=True).stdout
    js_by_key = {}
    for line in out.splitlines():
        if line.startswith('JS '):
            _, key, expr = line.split(' ', 2)
            js_by_key[key] = expr
    if len(js_by_key) != 2:
        raise SystemExit('FAIL the harness did not produce both JS expressions')

    def run_node(key, lang, preset=False):
        script = JS_PAGE + js_by_key[key] + '\nconsole.log(JSON.stringify({toast: __toast, keys: Object.keys(_i18n)}));\n'
        jsfile = base / ('page_' + key + '_' + lang + ('_p' if preset else '') + '.js')
        jsfile.write_text(script, encoding='utf-8')
        res = subprocess.run(['node', str(jsfile), 'x', lang, 'preset' if preset else 'none'],
                             capture_output=True, text=True)
        if res.returncode != 0:
            raise SystemExit('FAIL node failed: ' + res.stderr)
        import json
        return json.loads(res.stdout.strip().splitlines()[-1])

    zh_activity = run_node('activity_unavailable', 'zh')
    check(zh_activity['toast'] == '\u6d3b\u52a8\u4e0d\u53ef\u7528',
          'the Chinese page gets the Chinese Activity-unavailable text')
    check('activity_unavailable' in zh_activity['keys'],
          'the key is registered in the existing _i18n dictionary')

    en_activity = run_node('activity_unavailable', 'en')
    check(en_activity['toast'] == 'Activity unavailable',
          'the English page gets the English Activity-unavailable text')

    zh_picker = run_node('file_picker_unavailable', 'zh')
    check(zh_picker['toast'] == '\u6587\u4ef6\u9009\u62e9\u5668\u4e0d\u53ef\u7528',
          'the Chinese page gets the Chinese File-picker-unavailable text')

    en_picker = run_node('file_picker_unavailable', 'en')
    check(en_picker['toast'] == 'File picker unavailable',
          'the English page gets the English File-picker-unavailable text')

    preset = run_node('file_picker_unavailable', 'en', preset=True)
    check(preset['toast'] == 'File picker unavailable (dictionary)',
          'a real dictionary entry wins over the runtime registration')

    for label, value in (('zh-activity', zh_activity), ('en-activity', en_activity),
                         ('zh-picker', zh_picker), ('en-picker', en_picker)):
        check(value['toast'] is not None and 'undefined' not in str(value['toast']),
              'no toast shows undefined (' + label + ')')

if failures:
    raise SystemExit('round112-saf-i18n-test: FAILED ' + ', '.join(failures))
print('round112-saf-i18n-test: OK')
