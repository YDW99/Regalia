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
import os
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
            # v1.2.4 round-167 (K88): A12 also loads stats.html. Serve it from the SAME
            #   revision — a worktree copy would mix two revisions and a missing file 404s.
            for rev_path, local_name in (('src/main/assets/chess.html', bundle_name),
                                         ('src/main/assets/stats.html', 'stats.html')):
                data = subprocess.run(
                    ['git', 'show', args.git_rev + ':' + rev_path],
                    cwd=ROOT, check=True, stdout=subprocess.PIPE).stdout
                (serve_dir / local_name).write_bytes(data)
        handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(serve_dir))
        server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        errors = []
        try:
            with sync_playwright() as p:
                launch_kwargs = {'headless': True, 'args': ['--no-sandbox']}
                chromium_env = os.environ.get('REGALIA_CHROMIUM')
                if chromium_env:
                    launch_kwargs['executable_path'] = chromium_env
                browser = p.chromium.launch(**launch_kwargs)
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
                page.locator('#spidInput').wait_for(state='visible')
                current = state(page)
                check(current['value'] == '518' and current['spid'] == 518 and current['editing'] is False,
                      'reopening renders the stored SP-ID with no stale editing latch', current)
                page.locator('#spidInput').click()
                page.keyboard.press('End')
                page.keyboard.type('0')
                current = state(page)
                check(current['value'] == '' and current['spid'] == -1 and 'SP-ID 518' in current['preview'],
                      'an out-of-range edit after reopen is cleared instead of becoming 815', current)
                # v1.2.4 round-165 (A12): static HTML export drops the nav row by
                # its data attribute, keeps the board/title and survives relabeled nav text.
                page2 = browser.new_page(viewport={'width': 800, 'height': 1100}, locale='en-US')
                page2.on('pageerror', lambda exc: errors.append(str(exc)))
                stats_nav = page2.goto(f'http://127.0.0.1:{server.server_port}/stats.html', wait_until='load')
                check(stats_nav is not None and stats_nav.ok,
                      'A12 the stats page navigation succeeds before any page function runs')
                exported = page2.evaluate("""() => {
                  window.AndroidBridge = {exportStatsHTML: function(h){ window.__exported = h; }};
                  _lang = 'en';
                  const pgn = '[Event "T"]\\n\\n1. e4 e5 *';
                  const parsed = parsePGN(pgn);
                  const navLabel = (k) => T(k);
                  const oldT = T;
                  T = function(k){
                    if(k === 'nav_first' || k === 'nav_prev' || k === 'nav_next' || k === 'nav_last') return 'CHANGED-' + k;
                    return oldT(k);
                  };
                  const content = document.getElementById('content');
                  content.innerHTML = _renderStatsBoard(parsed) + renderStats(parsed, []);
                  // round-169 (#98/#99): prove the renamed nav row really exists
                  //   BEFORE export, so its absence afterwards proves removal.
                  const navBefore = content.querySelector('[data-stats-nav]');
                  const navTextsBefore = navBefore
                    ? Array.from(navBefore.querySelectorAll('button')).map(function(b){ return b.textContent; })
                    : [];
                  const preHasNav = !!navBefore && navTextsBefore.indexOf('CHANGED-nav_first') >= 0;
                  _exportStaticHTML();
                  T = oldT;
                  const html = window.__exported || '';
                  const doc = new DOMParser().parseFromString(html, 'text/html');
                  const wrap = doc.getElementById('statsBoardWrap');
                  return {
                    html,
                    preHasNav,
                    navTextsBefore,
                    hasOuter: html.includes('statsBoardOuter'),
                    hasTitle: html.includes('<title>'),
                    cells: wrap ? wrap.children.length : 0,
                    hasNavAttr: html.includes('data-stats-nav'),
                    hasNavText: html.includes('statsNavFirst') || html.includes('CHANGED-nav_first') || html.includes('⏮'),
                  };
                }""")
                check(exported['preHasNav'],
                      'A12 the board starts with the renamed data-stats-nav row before export', exported)
                check(exported['hasOuter'] and exported['hasTitle'] and exported['cells'] == 64,
                      'A12 static export keeps statsBoardOuter, title and all 64 board cells', exported)
                check(not exported['hasNavAttr'] and not exported['hasNavText'],
                      'A12 static export removes the nav row even when its button text changes', exported)
                # v1.2.4 round-166 (C06a S-01/S-03): real DOM text/focus scenarios.
                page3 = browser.new_page(viewport={'width': 800, 'height': 1100}, locale='en-US')
                page3.on('pageerror', lambda exc: errors.append(str(exc)))
                page3.goto(f'http://127.0.0.1:{server.server_port}/{bundle_name}', wait_until='load')
                load3 = page3.locator('#_loadingOverlay')
                load3.wait_for(state='visible', timeout=15000)
                load3.click()
                load3.wait_for(state='detached', timeout=15000)
                s01_before = page3.evaluate("""() => {
                  _lang='zh'; showNewGameDialog=false;
                  playerColor='white'; gameState.currentTurn='black'; gameOver=null;
                  setupMode=false; reviewMode=false; isAIThinking=true;
                  aiThinkInfo=''; _aiBarInfo='';
                  render();
                  const bar=document.getElementById('ai-bar');
                  const txt=bar?bar.textContent:'';
                  return { count:(txt.match(/思考中\\.\\.\\./g)||[]).length,
                           hasZh:txt.includes('思考中...'),
                           info:(document.getElementById('ai-search-info')||{}).textContent||'' };
                }""")
                check(s01_before['count'] == 1 and s01_before['hasZh'] and s01_before['info'] == '',
                      'S-01 while thinking the AI bar shows exactly one current-language thinking marker', s01_before)
                s01_after = page3.evaluate("""() => {
                  toggleLang();
                  const bar=document.getElementById('ai-bar');
                  const txt=bar?bar.textContent:'';
                  return { lang:_lang, hasZh:txt.includes('思考中'), hasEn:txt.includes('Thinking...'),
                           count:(txt.match(/Thinking\\.\\.\\./g)||[]).length };
                }""")
                check(s01_after['lang'] == 'en' and s01_after['hasEn'] and not s01_after['hasZh'] and s01_after['count'] == 1,
                      'S-01 toggling language while thinking leaves no stale Chinese text', s01_after)

                page4 = browser.new_page(viewport={'width': 800, 'height': 1100}, locale='en-US')
                page4.on('pageerror', lambda exc: errors.append(str(exc)))
                page4.goto(f'http://127.0.0.1:{server.server_port}/{bundle_name}', wait_until='load')
                load4 = page4.locator('#_loadingOverlay')
                load4.wait_for(state='visible', timeout=15000)
                load4.click()
                load4.wait_for(state='detached', timeout=15000)
                page4.evaluate("showNewGameDialog=true; render();")
                page4.locator('#ecoSearch').wait_for(state='visible', timeout=5000)
                s03_typing = page4.evaluate("""() => {
                  const el=document.getElementById('ecoSearch');
                  el.focus(); el.value='Sic'; el.dispatchEvent(new Event('input',{bubbles:true}));
                  render();
                  const after=document.getElementById('ecoSearch');
                  return { active:document.activeElement&&document.activeElement.id,
                           value:after?after.value:null, focused:_ecoSearchFocused };
                }""")
                check(s03_typing['active'] == 'ecoSearch' and s03_typing['value'] == 'Sic' and s03_typing['focused'] is True,
                      'S-03 re-rendering while typing in the ECO search preserves focus, value and IME state', s03_typing)
                s03_blur = page4.evaluate("""() => {
                  const el=document.getElementById('ecoSearch');
                  el.focus(); el.blur();
                  render(); // inside the 200ms blur window
                  return { active:document.activeElement&&document.activeElement.id,
                           focusedFlag:_ecoSearchFocused };
                }""")
                check(s03_blur['active'] != 'ecoSearch',
                      'S-03 a render during the blur window does not steal focus back to the ECO search', s03_blur)
                page4.wait_for_timeout(350)
                s03_settled = page4.evaluate("""() => ({
                  active:document.activeElement&&document.activeElement.id,
                  focusedFlag:_ecoSearchFocused
                })""")
                check(s03_settled['active'] != 'ecoSearch' and s03_settled['focusedFlag'] is False,
                      'S-03 blur settles after 200ms and focus stays away from the ECO search', s03_settled)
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
