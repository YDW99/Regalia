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

"""Round-112 WORK-01 and O-10: the export cleanup and the root-check thread.

WORK-01  MainActivity.onActivityResult released the pending-export record
         inside an EMPTY catch block. The catch is best-effort on purpose
         (the JS receipt below is what closes the picker UI), but an empty
         catch hides the failure completely. The block now carries an
         explicit comment and a STATIC Log.w line.

         The test EXTRACTS the production branch, compiles it and injects an
         exception into releasePendingExport(). It proves that
           - the exception does not escape (no crash),
           - the onFilePickerError('no_data') receipt is still sent,
           - nothing sensitive (PGN, URI, export content) reaches the log.

O-10    ChessApp started the root-detection thread with
         new Thread(...).start() while the comment claimed "a daemon
         thread" — setDaemon() was never called. The thread is a daemon
         now, and the test asserts that the claim is true.

Run:  JAVA_HOME=<jdk> python3 verifier/v13/round112-export-cleanup-test.py
"""
from pathlib import Path
import os
import re
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[2]
MAIN = ROOT / 'src/main/java/com/Regalia/MainActivity.java'
CHESSAPP = ROOT / 'src/main/java/com/Regalia/ChessApp.java'

for p in (MAIN, CHESSAPP):
    if not p.is_file():
        raise SystemExit('FAIL production file is missing: ' + str(p))

main_src = MAIN.read_text(encoding='utf-8')
chessapp_src = CHESSAPP.read_text(encoding='utf-8')

failures = []


def check(ok, label):
    if ok:
        print('PASS ' + label)
    else:
        failures.append(label)
        print('FAIL ' + label)


def strip_comments(text):
    out = []
    in_string = False
    in_char = False
    i = 0
    while i < len(text):
        c = text[i]
        if in_string:
            out.append(c)
            if c == chr(92):
                if i + 1 < len(text):
                    out.append(text[i + 1])
                i += 2
                continue
            if c == '"':
                in_string = False
            i += 1
            continue
        if in_char:
            out.append(c)
            if c == chr(92):
                if i + 1 < len(text):
                    out.append(text[i + 1])
                i += 2
                continue
            if c == "'":
                in_char = False
            i += 1
            continue
        if c == '"':
            in_string = True
            out.append(c)
            i += 1
            continue
        if c == "'":
            in_char = True
            out.append(c)
            i += 1
            continue
        if c == '/' and i + 1 < len(text) and text[i + 1] == '/':
            while i < len(text) and text[i] != chr(10):
                i += 1
            continue
        out.append(c)
        i += 1
    return ''.join(out)


def extract_block(text, marker, end_marker):
    """Extract the source between a marker and an end marker."""
    start = text.find(marker)
    if start < 0:
        raise SystemExit('FAIL marker not found: ' + marker)
    end = text.find(end_marker, start)
    if end < 0:
        raise SystemExit('FAIL end marker not found: ' + end_marker)
    return text[start:end]


# --------------------------------------------------------------- source gates
branch = extract_block(main_src,
                       'if (data == null) {',
                       '            return;\n')
check('releasePendingExport' in branch,
      'WORK-01: the production branch releases the pending export')
check('catch (Exception' in branch,
      'WORK-01: the cleanup is still guarded by a catch')
check(re.search(r'catch \(Exception[^)]*\) \{\s*\}', branch) is None,
      'WORK-01: the catch block is no longer empty')
check('Log.w(' in branch,
      'WORK-01: the catch logs a warning')
log_idx = branch.find('Log.w(')
check(log_idx >= 0, 'WORK-01: the Log.w call is present')
if log_idx >= 0:
    end = branch.find(');', log_idx)
    arg = branch[log_idx + len('Log.w('):end]
    check('+' not in arg,
          'WORK-01: the log message is STATIC (no interpolated content)')
    low = arg.lower()
    check('pgn' not in low and 'uri' not in low and '1.e4' not in low,
          'WORK-01: the log message carries no PGN / URI / export content')
    check(arg.count('"') == 2,
          'WORK-01: the log message is a single string literal')
check('best-effort' in branch,
      'WORK-01: the comment states the best-effort intent')
check("onFilePickerError('no_data')" in branch,
      'WORK-01: the JS error receipt is still in the branch')
check(branch.find('releasePendingExport') < branch.find("onFilePickerError('no_data')"),
      'WORK-01: the receipt comes after the cleanup')

# O-10: the root-check thread really is a daemon now.
chessapp_code = strip_comments(chessapp_src)
root_block = extract_block(chessapp_code, '"Regalia-RootCheck");', 'rootCheckThread.start();')
check('setDaemon(true)' in root_block,
      'O-10: the root-check thread is a daemon')
check(chessapp_code.find('rootCheckThread.setDaemon(true)')
      < chessapp_code.find('rootCheckThread.start()'),
      'O-10: setDaemon(true) runs before start()')
check('Thread rootCheckThread = new Thread(' in chessapp_code,
      'O-10: the thread is held in a local variable')
check(chessapp_code.count('setDaemon(') == 1,
      'O-10: exactly one daemon declaration in ChessApp')

if failures:
    raise SystemExit('round112-export-cleanup-test: source gate FAILED ' + ', '.join(failures))

# -------------------------------------------------------------- runtime gate
clean_branch = strip_comments(branch)
HARNESS = '''package com.Regalia;
import android.util.Log;
import java.util.ArrayList;
import java.util.List;
public final class ExportCleanupHarness {
  static final String TAG = "Regalia";
  // The injected failure carries exactly the material that must NOT reach
  // the log: PGN text, a content URI and export content.
  static final String SENSITIVE =
      "PGN:1.e4 e5 2.Nf3 Nc6 3.Bb5 a6 content://com.android.providers.downloads/document/42 export=pgn";
  static final List<String> js = new ArrayList<String>();
  static final List<String> logs = new ArrayList<String>();
  static class FakeEngine {
    void releasePendingExport(int requestCode){
      throw new RuntimeException(SENSITIVE);
    }
    // v1.2.4 round-124 (B6-04/A1 + B7-06): the PGN import slot release and its
    //   id peek now also live in this branch. The stubs keep the extracted
    //   branch compiling and record that the slot really was released.
    String peekPendingPgnRequestId(){ return null; }
    void handlePGNFilePickerResult(Object data){ slotReleased = true; }
  }
  static final class StockfishNative { static final int REQUEST_CODE_IMPORT_PGN = 1003; }
  static boolean slotReleased = false;
  static class FakeWebView {
    void evaluateJavascript(String script,Object callback){ js.add(script); }
  }
  static final FakeEngine stockfishEngine = new FakeEngine();
  static final FakeWebView webView = new FakeWebView();
  static int requestCode = StockfishNative.REQUEST_CODE_IMPORT_PGN;
  // The RESULT_OK-with-null-data branch: data is null, so the branch runs.
  static Object data = null;
  public static void main(String[] args){
    // Negative control for the Log substitute itself: a three-argument warning
    // MUST expose the throwable to the assertions below. If the stub discards
    // it, this probe fails instead of giving a false no-sensitive-data pass.
    Log.lines.clear();
    Log.w(TAG, "negative-control", new RuntimeException(SENSITIVE));
    System.out.println("THROWABLEPROBE "+Log.lines.get(0));
    Log.lines.clear();
    try {
__BRANCH__
        }
    } catch (Throwable t) {
      System.out.println("ESCAPED "+t.getClass().getName());
      throw new RuntimeException("the cleanup failure must not escape");
    }
    System.out.println("JSCOUNT "+js.size());
    for(int i=0;i<js.size();i++) System.out.println("JS "+js.get(i));
    System.out.println("SLOTRELEASED "+slotReleased);
    System.out.println("LOGCOUNT "+Log.lines.size());
    for(int i=0;i<Log.lines.size();i++) System.out.println("LOG "+Log.lines.get(i));
  }
}
'''
HARNESS = HARNESS.replace('__BRANCH__', clean_branch)

LOG_STUB = '''package android.util;
import java.util.ArrayList;
import java.util.List;
public final class Log {
  public static final List<String> lines = new ArrayList<String>();
  public static int d(String tag,String msg){return record(tag,msg);}
  public static int i(String tag,String msg){return record(tag,msg);}
  public static int w(String tag,String msg){return record(tag,msg);}
  public static int w(String tag,String msg,Throwable tr){return record(tag,msg,tr);}
  public static int e(String tag,String msg){return record(tag,msg,null);}
  public static int e(String tag,String msg,Throwable tr){return record(tag,msg,tr);}
  private static int record(String tag,String msg){return record(tag,msg,null);}
  private static int record(String tag,String msg,Throwable tr){
    lines.add(tr==null?msg:(msg+" || "+tr.toString()));
    System.err.println("STUB-LOG "+tag+": "+msg+(tr==null?"":" ("+tr+")"));
    return 0;
  }
}
'''

with tempfile.TemporaryDirectory(prefix='regalia-r112-export-') as tmp:
    base = Path(tmp)
    src = base / 'src'
    classes = base / 'classes'
    for d in ('com/Regalia', 'android/util'):
        (src / d).mkdir(parents=True, exist_ok=True)
    classes.mkdir()
    (src / 'android/util/Log.java').write_text(LOG_STUB, encoding='utf-8')
    (src / 'com/Regalia/ExportCleanupHarness.java').write_text(HARNESS, encoding='utf-8')
    javac = os.path.join(os.environ.get('JAVA_HOME', ''), 'bin', 'javac')
    java = os.path.join(os.environ.get('JAVA_HOME', ''), 'bin', 'java')
    if not os.path.isfile(javac):
        javac, java = 'javac', 'java'
    subprocess.run([javac, '-encoding', 'UTF-8', '-nowarn', '-d', str(classes),
                    str(src / 'android/util/Log.java'),
                    str(src / 'com/Regalia/ExportCleanupHarness.java')], check=True)
    out = subprocess.run([java, '-cp', str(classes), 'com.Regalia.ExportCleanupHarness'],
                         check=True, capture_output=True, text=True)
    stdout = out.stdout
    check('ESCAPED' not in stdout,
          'WORK-01: the injected cleanup exception does not escape')
    js_lines = [l[3:] for l in stdout.splitlines() if l.startswith('JS ')]
    log_lines = [l[4:] for l in stdout.splitlines() if l.startswith('LOG ')]
    probes = [l[len('THROWABLEPROBE '):] for l in stdout.splitlines()
              if l.startswith('THROWABLEPROBE ')]
    check(len(probes) == 1 and 'content://' in probes[0] and '1.e4' in probes[0],
          'negative control: the Log substitute exposes throwable content')
    check(any("onFilePickerError('no_data')" in j for j in js_lines),
          'WORK-01: the onFilePickerError(no_data) receipt is still sent')
    check(any("onImportCancelled('pgn'" in j for j in js_lines),
          'B6-04/A1: the PGN import slot release also sends the cancel receipt')
    check('SLOTRELEASED true' in stdout,
          'B6-04/A1: the pending PGN import slot is released on RESULT_OK with null data')
    check(len(log_lines) >= 1,
          'WORK-01: the cleanup failure is logged')
    for line in log_lines:
        check('PGN' not in line and 'content://' not in line and 'export=pgn' not in line,
              'WORK-01: the log line carries no PGN / URI / export content')
        check('1.e4' not in line,
              'WORK-01: the log line carries no game text')

if failures:
    raise SystemExit('round112-export-cleanup-test: FAILED ' + ', '.join(failures))
print('round112-export-cleanup-test: OK')
