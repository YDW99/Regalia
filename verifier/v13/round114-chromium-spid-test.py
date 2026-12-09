#!/usr/bin/env python3
# Copyright (C) 2026 Regalia
#
# AI-GEN: AI assisted
# This code was AI-assisted and has been reviewed for GPL v3 compliance.
#
# This program is free software: you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation, either version 3 of the License, or
# (at your option) any later version.
#
# This program is distributed in the hope that it will be useful,
# but WITHOUT ANY WARRANTY; without even the implied warranty of
# MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
# GNU General Public License for more details.
#
# You should have received a copy of the GNU General Public License
# along with this program. If not, see <https://www.gnu.org/licenses/>.

"""Round 114 R-01: real Chromium SP-ID input and dialog-reopen contracts."""
import argparse
import functools
import http.server
import json
import pathlib
import subprocess
import tempfile
import threading

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[2]
BUNDLE = ROOT / "src/main/assets/chess.html"
passed = 0
failed = 0


def check(ok, label, detail=None):
    global passed, failed
    if ok:
        passed += 1
        print("PASS " + label)
    else:
        failed += 1
        print("FAIL " + label + (" :: " + json.dumps(detail, ensure_ascii=False) if detail is not None else ""))


def state(page):
    return page.evaluate("""() => ({
      value: document.getElementById('spidInput')?.value ?? null,
      spid: dlgChess960SPID,
      active: document.activeElement?.id || '',
      preview: document.getElementById('spidPreview')?.textContent || '',
      editing: _spidEditing,
      open: showNewGameDialog
    })""")


def set_value(page, value):
    # Invalid strings cannot be filled into a number input through Playwright.
    # Set the real DOM value and fire the same input event as the keyboard path.
    page.locator('#spidInput').evaluate(
        "(el, value) => { el.value=value; el.dispatchEvent(new Event('input',{bubbles:true})); }", value)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--git-rev', help='test the committed chess.html at this revision')
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix='regalia-spid-') as tmp:
        serve_dir = BUNDLE.parent
        bundle_name = BUNDLE.name
        if args.git_rev:
            serve_dir = pathlib.Path(tmp)
            bundle_name = 'chess-baseline.html'
            data = subprocess.run(
                ['git', 'show', args.git_rev + ':src/main/assets/chess.html'],
                cwd=ROOT, check=True, stdout=subprocess.PIPE).stdout
            (serve_dir / bundle_name).write_bytes(data)
        handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(serve_dir))
        server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        errors = []
        try:
            with sync_playwright() as p:
                browser = p.chromium.launch(executable_path='/usr/bin/chromium', headless=True,
                                            args=['--no-sandbox'])
                page = browser.new_page(viewport={'width': 800, 'height': 1100}, locale='en-US')
                page.on('pageerror', lambda exc: errors.append(str(exc)))
                page.goto(f'http://127.0.0.1:{server.server_port}/{bundle_name}', wait_until='load')
                loading = page.locator('#_loadingOverlay')
                loading.wait_for(state='visible', timeout=15000)
                loading.click()
                # Locator waits do not require eval, which the production CSP
                # deliberately disables for string wait_for_function calls.
                loading.wait_for(state='detached', timeout=15000)
                page.evaluate("""() => {
                  showNewGameDialog=true; dlgChess960=true; dlgBookMoves=false;
                  dlgChess960SPID=-1; _spidEditing=false; render();
                }""")
                page.locator('#spidInput').wait_for(state='visible')
                page.locator('#spidInput').click()
                page.keyboard.type('518')
                current = state(page)
                check(current['value'] == '518' and current['spid'] == 518,
                      'consecutive keyboard input 518 keeps DOM and internal SP-ID aligned', current)
                check(current['active'] == 'spidInput' and current['editing'] is True,
                      'typing preserves focus and editing state without replacing the input', current)
                check('SP-ID 518' in current['preview'], 'preview follows the typed 518 position', current['preview'])

                page.keyboard.press('End')
                page.keyboard.press('Backspace')
                current = state(page)
                check(current['value'] == '51' and current['spid'] == 51 and 'SP-ID 51' in current['preview'],
                      'Backspace edits the existing digits instead of reversing or resetting them', current)

                for raw in ('0', '959'):
                    page.locator('#spidInput').fill(raw)
                    current = state(page)
                    check(current['value'] == raw and current['spid'] == int(raw) and f'SP-ID {raw}' in current['preview'],
                          f'boundary value {raw} updates value, model and preview', current)

                for raw in ('', '960', '-1', '1000', '12a', '1.5', '  '):
                    set_value(page, raw)
                    current = state(page)
                    check(current['value'] == '' and current['spid'] == -1 and 'SP-ID 518' in current['preview'],
                          f'empty/invalid input {raw!r} fails safe to random preview', current)

                page.locator('#spidInput').fill('518')
                page.evaluate('handleBackPress()')
                closed = page.evaluate('({open:showNewGameDialog,spid:dlgChess960SPID,editing:_spidEditing})')
                check(closed['open'] is False and closed['spid'] == 518,
                      'BACK closes the new-game layer without accepting a different SP-ID', closed)
                page.evaluate('showNewGameDialog=true;dlgChess960=true;dlgBookMoves=false;render()')
                current = state(page)
                check(current['value'] == '518' and current['spid'] == 518 and current['editing'] is False,
                      'reopening renders the stored SP-ID with no stale editing latch', current)
                page.locator('#spidInput').click()
                page.keyboard.press('End')
                page.keyboard.type('0')
                current = state(page)
                check(current['value'] == '' and current['spid'] == -1 and 'SP-ID 518' in current['preview'],
                      'an out-of-range edit after reopen is cleared instead of becoming 815', current)
                check(not errors, 'Chromium reports no uncaught page error', errors)
                browser.close()
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=5)
    print(f'round114-chromium-spid: passed={passed} failed={failed}' + (f' rev={args.git_rev}' if args.git_rev else ''))
    return 1 if failed else 0


if __name__ == '__main__':
    raise SystemExit(main())
