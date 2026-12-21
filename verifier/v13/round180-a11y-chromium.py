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

"""Round 180 local accessibility evidence (Chromium + axe-core).

Requires Python Playwright + a Chromium binary and an axe-core bundle pointed
to by REGALIA_AXE_MIN_JS (axe is intentionally NOT committed to the repo).
Missing prerequisites exit 78, matching the other opt-in Chromium suites.

This is local Chromium evidence only -- it does not replace Android WebView or
TalkBack device verification (see docs/wiki/Accessibility.md).
"""
from __future__ import annotations
import json, os, sys, time, hashlib
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
CHESS = ROOT / "src/main/assets/chess.html"
STATS = ROOT / "src/main/assets/stats.html"
RUNS = ROOT / "verifier/runs/round180-a11y-chromium.json"

def exit78(msg):
    print("SKIP round180-a11y-chromium: " + msg)
    sys.exit(78)

AXE_PATH = os.environ.get("REGALIA_AXE_MIN_JS", "")
if not AXE_PATH or not Path(AXE_PATH).is_file():
    exit78("REGALIA_AXE_MIN_JS must point to a local axe.min.js")
try:
    from playwright.sync_api import sync_playwright
except Exception as exc:
    exit78("Python Playwright is not available: %s" % exc)

AXE = Path(AXE_PATH).read_text(encoding="utf-8")

JS_AXE = """async()=>{
  const aa=await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}});
  const bp=await axe.run(document,{runOnly:{type:'rule',values:['region','landmark-one-main','heading-order','aria-dialog-name']}});
  const norm=r=>r.violations.map(v=>({id:v.id,impact:v.impact,nodes:v.nodes.length,targets:v.nodes.slice(0,4).map(n=>n.target.join(' '))}));
  return {aa:norm(aa),bp:norm(bp),incomplete:aa.incomplete.map(v=>({id:v.id,nodes:v.nodes.length})),version:axe.version};
}"""

HELP = """()=>{
window.__play=function(fr,fc,tr,tc,promo){
  const piece=gameState.board[fr][fc];
  const mv={from:{row:fr,col:fc},to:{row:tr,col:tc},piece,promotion:promo||null};
  const ns=makeMv(gameState,mv); const notation=moveAlg(gameState,mv,ns);
  gameState=ns; moveRecords.push({notation,from:posAlg(mv.from),to:posAlg(mv.to),piece,captured:null,isCheck:false,isCastling:false,promotion:promo||null,time:'0.5'});
  lastMove={from:mv.from,to:mv.to};
};
window.__moves=function(arr){gameState=initState();moveRecords=[];stateHistory=[];lastMove=null;selectedSquare=null;legalMvs=[];legalSet=new Set();gameOver=null;_gameOverStatusKey=null;for(const m of arr)window.__play(m[0],m[1],m[2],m[3],m[4]||null);};
window.__sel=function(r,c){selectedSquare={row:r,col:c};legalMvs=legalMoves(gameState,{row:r,col:c});legalSet=new Set(legalMvs.map(m=>m.row*8+m.col));};
window.__clean=function(){const lo=document.getElementById('_loadingOverlay');if(lo)lo.remove();const t=document.getElementById('_toast');if(t)t.remove();render();};
}"""
MATED="[[6,5,5,5],[1,4,3,4],[6,6,4,6],[0,3,4,7]]"
THREEM="[[6,4,4,4],[1,4,3,4],[7,6,5,5]]"
CHECKD="[[6,4,4,4],[1,5,2,5],[7,3,3,7]]"

# 17 chess states (baseline state coverage + round-180 new dialog/terminal surfaces)
CHESS_STATES = [
 ("initial", "window.__clean();"),
 ("selected", "window.__moves([]); window.__sel(6,4); render();"),
 ("check", "window.__moves("+CHECKD+"); _applyGameOver(); render();"),
 ("checkmate", "window.__moves("+MATED+"); _applyGameOver(); render();"),
 ("flip_black", "window.__moves("+THREEM+"); _applyGameOver(); playerColor='black'; render();"),
 ("promotion", "window.__moves([]); pendingPromotion={from:{row:6,col:0},to:{row:0,col:0},piece:{type:'pawn',color:'white'}}; render();"),
 ("setup", "window.__moves([]); setupMode=true; render();"),
 ("newgame_dialog", "window.__moves([]); showNewGameDialog=true; dlgBookMoves=false; dlgChess960=false; render();"),
 ("newgame_960", "window.__moves([]); showNewGameDialog=true; dlgBookMoves=false; dlgChess960=true; dlgTimeControl.type='fischer'; render();"),
 ("newgame_book", "window.__moves([]); showNewGameDialog=true; dlgBookMoves=true; dlgChess960=false; render();"),
 ("engine_config", "window.__moves([]); showEngineConfig=true; engineSettingsData={autoConfig:false,threads:2,hash:128,multiPV:1,moveOverhead:60,ponder:true,showWDL:true,skillLevel:20,limitStrength:false,elo:2800}; render();"),
 ("review", "window.__moves("+THREEM+"); _applyGameOver(); enterReview(); reviewStep=2; render();"),
 ("review_chart", "window.__moves("+THREEM+"); _applyGameOver(); enterReview(); reviewStep=0; showChart=true; render();"),
 ("review_checkmate", "window.__moves("+MATED+"); _applyGameOver(); enterReview(); reviewStep=4; render();"),
 ("about_dialog", "window.__moves([]); showAboutPage=true; render();"),
 ("exit_dialog", "window.__moves([]); window.__clean(); _showExitConfirmDialog();"),
 ("loading", "window.__moves([]); window.__clean(); _showLoadingOverlay();"),
]

STATS_PGN = '''[Event "Test"]
[White "A"]
[Black "B"]
[Result "*"]
[FEN "4k3/ppppppp1/8/8/8/8/PPPPPPPP/4K3 w - - 0 1"]

1. h3 a6 (1... b6) 2. g3 a5 3. h4 a4 4. g4 b6 *
'''
STATS_RICH = '''[Event "Rich"]
[White "A"]
[Black "B"]
[Result "*"]
[FEN "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"]

1. e4 {[%eval 0.24]} e5 $1 2. Nf3 (2. Nc3 Nf6 [%eval -0.1]) 2... Nc6 3. Bb5 {[%csl Gd1,Gc1][%cal Ge1d1]} a6 1-0
'''
STATS_LONG = '[Event "Long"]\n[Result "*"]\n\n' + ' '.join(f"{i+1}. Nf3 Nf6" for i in range(100)) + ' *\n'

passed = 0
failed = 0
failures = []
def check(ok, label, detail=None):
    global passed, failed
    if ok:
        passed += 1
        print("PASS " + label)
    else:
        failed += 1
        failures.append({"label": label, "detail": detail})
        print("FAIL " + label + ("" if detail is None else " :: " + json.dumps(detail, ensure_ascii=False)[:500]))

def attach_err_collector(pg, errs):
    pg.on("pageerror", lambda e: errs.append(str(e)))

def axe_on_page(pg, errs):
    if not pg.evaluate("()=>!!window.axe"):
        pg.add_script_tag(content=AXE)
    return pg.evaluate(JS_AXE)

def launch_chromium(p):
    exe = os.environ.get("REGALIA_CHROMIUM_PATH", "")
    if not exe:
        for cand in ("/usr/local/bin/chromium", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome"):
            if Path(cand).exists():
                exe = cand
                break
    kwargs = {"args": ["--no-sandbox"]}
    if exe:
        kwargs["executable_path"] = exe
    try:
        return p.chromium.launch(**kwargs)
    except Exception as exc:
        exit78("Chromium launch failed: %s" % exc)

def load_chess(pg):
    pg.goto(CHESS.as_uri())
    pg.wait_for_timeout(500)
    pg.evaluate(HELP)
    pg.evaluate("()=>{window.__clean();}")
    pg.wait_for_timeout(80)
    pg.evaluate("()=>{try{if(document.activeElement&&document.activeElement.blur)document.activeElement.blur();}catch(e){}}")

def is_inside(pg, sel):
    return pg.evaluate("(s)=>{const a=document.activeElement;return !!(a&&a.closest&&a.closest(s));}", sel)

def active_info(pg):
    return pg.evaluate("()=>{const a=document.activeElement;return a?{tag:a.tagName,id:a.id||'',cls:(typeof a.className==='string'?a.className:''),key:a.getAttribute&&(a.getAttribute('data-a11y-key')||a.getAttribute('data-move-idx')),label:a.getAttribute&&a.getAttribute('aria-label'),r:a.getAttribute&&a.getAttribute('data-r'),c:a.getAttribute&&a.getAttribute('data-c'),tab:a.getAttribute&&a.getAttribute('tabindex')}:null;}")

def stats_bridge_init(theme, payload):
    dark = "true" if theme == "dark" else "false"
    pjson = json.dumps(json.dumps(payload, ensure_ascii=False))
    return ("window.__statsClosed=0;window.AndroidBridge={isSystemDarkMode:function(){return "+dark+";},"
            "getStatsPayload:function(){return "+pjson+";},performHaptic:function(){},"
            "statsCancelPendingImports:function(){},exportStatsHTML:function(){},openUrlInBrowser:function(){},"
            "loadAssetAsBase64:function(){return '';},closeStatsPage:function(){window.__statsClosed++;},"
            "statsRequestReview:function(){},setImportedPGN:function(){}};")

def main():
    started = time.time()
    report = {
        "round": 180,
        "suite": "round180-a11y-chromium",
        "timestamp": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "axe": {"path": AXE_PATH, "sha256": hashlib.sha256(AXE.encode("utf-8")).hexdigest()},
        "chess": {"states": {}},
        "layout": {},
        "text_spacing": {},
        "stats": {"states": {}, "variants": {}},
        "keyboard": {},
        "flicker": {},
        "summary": {},
    }
    with sync_playwright() as p:
        browser = launch_chromium(p)
        report["browser_version"] = browser.version

        # ---------- 1) chess 17 states x dark/light full axe @412x915 ----------
        axe_version = None
        for theme in ("dark", "light"):
            ctx = browser.new_context(viewport={"width": 412, "height": 915}, color_scheme=theme)
            ctx.add_init_script("try{localStorage.clear();sessionStorage.clear();}catch(e){}")
            pg = ctx.new_page(); errs = []
            attach_err_collector(pg, errs)
            for name, setup in CHESS_STATES:
                errs.clear()
                pg.goto(CHESS.as_uri()); pg.wait_for_timeout(420)
                pg.evaluate(HELP)
                try:
                    pg.evaluate("()=>{" + setup + "}")
                    pg.wait_for_timeout(160)
                except Exception as exc:
                    check(False, "chess %s/%s setup" % (theme, name), str(exc)[:200])
                    continue
                r = axe_on_page(pg, errs)
                axe_version = r.get("version") or axe_version
                report["chess"]["states"].setdefault(theme, {})[name] = r
                check(not r["aa"] and not r["bp"] and not errs,
                      "chess %s/%s axe AA+BP clean" % (theme, name),
                      {"aa": r["aa"], "bp": r["bp"], "pageerrors": errs[:2]})
            ctx.close()
        report["axe"]["version"] = axe_version or "unknown"

        # ---------- 2) layout invariants @412x915 / 915x412 / 1068x711 (+320x640 reflow) ----------
        #   §1.5 four invariants: setup-panel inside .bwrap; .bwrap width tracks
        #   8*CELL + border (+8 when setup panel stretches content); 8 visible
        #   columns; every square is CELL x CELL; plus .bsec direct children,
        #   .gover.offsetParent, overflow and dialog fit guards.
        for vw, vh in ((412, 915), (915, 412), (1068, 711), (320, 640)):
            vkey = "%dx%d" % (vw, vh)
            report["layout"][vkey] = {}
            ctx = browser.new_context(viewport={"width": vw, "height": vh}, color_scheme="dark")
            ctx.add_init_script("try{localStorage.clear();sessionStorage.clear();}catch(e){}")
            pg = ctx.new_page(); errs = []
            attach_err_collector(pg, errs)
            for name, setup in CHESS_STATES:
                pg.goto(CHESS.as_uri()); pg.wait_for_timeout(380); pg.evaluate(HELP)
                try:
                    pg.evaluate("()=>{" + setup + "}"); pg.wait_for_timeout(120)
                except Exception:
                    pass
                inv = pg.evaluate("""(stateName)=>{
                  const de=document.documentElement, iw=window.innerWidth;
                  const overflow=de.scrollWidth>iw+1;
                  const grid=document.getElementById('board-grid');
                  const bwrap=document.querySelector('.bwrap');
                  const sqs=grid?[...grid.querySelectorAll('.sq')]:[];
                  const sq0=sqs[0];
                  const cellRect=sq0?sq0.getBoundingClientRect():null;
                  const cell=cellRect?cellRect.width:0;
                  let cellSquare=!!cellRect && Math.abs(cellRect.width-cellRect.height)<=0.5;
                  if(cellRect && typeof CELL!=='undefined') cellSquare = cellSquare && Math.abs(cell-(+CELL))<=0.5;
                  let boardFits=true;
                  if(grid){const r=grid.getBoundingClientRect(); boardFits=r.width<=iw+1 && r.height>0;}
                  const cols=grid?getComputedStyle(grid).gridTemplateColumns.split(' ').length:0;
                  const visibleCols=new Set(sqs.filter(e=>e.getClientRects().length>0).map(e=>Math.round(e.getBoundingClientRect().left))).size;
                  const cols8=cols===8 && visibleCols===8;
                  const panel=document.querySelector('.setup-panel');
                  const panelInWrap=panel?!!(bwrap && panel.parentElement===bwrap):(stateName!=='setup');
                  let bwrapWidthOk=true;
                  if(bwrap && cell>0){
                    const cs=getComputedStyle(bwrap);
                    const border=(parseFloat(cs.borderLeftWidth)||0)+(parseFloat(cs.borderRightWidth)||0);
                    const expected=8*cell+border+(panel?8:0);
                    const actual=bwrap.getBoundingClientRect().width;
                    bwrapWidthOk=Math.abs(actual-expected)<=1.0;
                  }
                  const bsec=document.querySelector('.bsec');
                  let bsecOk=true;
                  if(bsec){
                    const kids=[...bsec.children];
                    if(stateName==='flip_black') bsecOk=kids.length===6 && kids.some(e=>e.id==='ai-bar');
                    else if(stateName.indexOf('review')===0) bsecOk=kids.length===4;
                    else bsecOk=kids.length===5 && kids.some(e=>e.id==='ai-bar') && kids.some(e=>e.classList.contains('flbl')) && kids.some(e=>e.classList.contains('qtoolbar')) && kids.some(e=>e.id==='player-bar') && kids.some(e=>e.querySelector&&e.querySelector('#board-grid'));
                  }
                  const gover=document.querySelector('.gover');
                  const goverOk=!gover || gover.offsetParent===bwrap;
                  const dlgs=[...document.querySelectorAll('.dov .dlg')].filter(e=>e.offsetParent!==null);
                  const dlgFits=dlgs.every(e=>{const r=e.getBoundingClientRect();return r.left>=-1&&r.right<=iw+1;});
                  const targets=[...document.querySelectorAll('.hdr-btn,.hdr-btn-lg')].filter(e=>e.offsetParent!==null);
                  const tgtOk=targets.every(e=>{const r=e.getBoundingClientRect();return r.width>=43.5&&r.height>=43.5;});
                  return {overflow,cellSquare,boardFits,cols8,panelInWrap,bwrapWidthOk,bsecOk,goverOk,dlgFits,tgtOk,iw,sw:de.scrollWidth};
                }""", name)
                report["layout"][vkey][name] = inv
                check(not inv["overflow"] and inv["cellSquare"] and inv["boardFits"] and inv["cols8"]
                      and inv["panelInWrap"] and inv["bwrapWidthOk"] and inv["bsecOk"] and inv["goverOk"]
                      and inv["dlgFits"] and inv["tgtOk"],
                      "layout %s/%s invariants" % (vkey, name), inv)
            ctx.close()

        # ---------- 3) text spacing 1.4.12 injection @412x915 dark, 17 states ----------
        ctx = browser.new_context(viewport={"width": 412, "height": 915}, color_scheme="dark")
        ctx.add_init_script("try{localStorage.clear();sessionStorage.clear();}catch(e){}")
        pg = ctx.new_page(); errs = []
        attach_err_collector(pg, errs)
        for name, setup in CHESS_STATES:
            pg.goto(CHESS.as_uri()); pg.wait_for_timeout(380); pg.evaluate(HELP)
            try:
                pg.evaluate("()=>{" + setup + "}"); pg.wait_for_timeout(110)
            except Exception:
                pass
            pg.add_style_tag(content="*{line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important}p{margin-bottom:2em!important}")
            pg.wait_for_timeout(60)
            ts = pg.evaluate("""()=>{
              const de=document.documentElement, iw=window.innerWidth;
              const sel=['.mlist','.card','.pbar','#eval-disp'];
              const clipped=[];
              for(const s of sel){document.querySelectorAll(s).forEach(el=>{
                if(el.offsetParent===null)return;
                const cs=getComputedStyle(el);
                if((cs.overflowY==='hidden'||cs.overflowX==='hidden')){
                  if(el.scrollHeight>el.clientHeight+2||el.scrollWidth>el.clientWidth+2)clipped.push({s:s,sw:el.scrollWidth,cw:el.clientWidth,sh:el.scrollHeight,ch:el.clientHeight});
                }
              });}
              return {overflow:de.scrollWidth>iw+1,clipped:clipped.slice(0,5),clippedCount:clipped.length};
            }""")
            report["text_spacing"][name] = ts
            check(not ts["overflow"] and ts["clippedCount"] == 0, "text-spacing 1.4.12 %s no clipping" % name, ts)
        ctx.close()

        # ---------- 4) keyboard E2E: chess ----------
        ctx = browser.new_context(viewport={"width": 412, "height": 915}, color_scheme="dark")
        ctx.add_init_script("try{localStorage.clear();sessionStorage.clear();}catch(e){}")
        pg = ctx.new_page(); errs = []
        attach_err_collector(pg, errs)
        kb = report["keyboard"]

        load_chess(pg)
        pg.keyboard.press("Tab")
        a = active_info(pg)
        kb["skip_first_tab"] = a
        check(a and a["id"] == "_a11ySkip", "keyboard chess: first Tab focuses the skip link", a)
        pg.keyboard.press("Enter"); pg.wait_for_timeout(120)
        a = active_info(pg)
        kb["skip_after_enter"] = a
        check(a and "sq" in (a["cls"] or "").split() and a["tab"] == "0",
              "keyboard chess: Enter on skip link focuses the roving board cell", a)

        # board arrow directions: black orientation d4 -> d3 / c4, white d4 -> d3? (visual row)
        pg.evaluate("()=>{window.__moves([]); playerColor='black'; boardFlipped=false; render();}")
        pg.wait_for_timeout(80)
        pg.evaluate("()=>{document.querySelector('#board-grid .sq[data-r=\"4\"][data-c=\"3\"]').focus();}")
        pg.keyboard.press("ArrowUp"); pg.wait_for_timeout(60)
        a = active_info(pg); kb["black_d4_arrowup"] = a
        check(a and a["r"] == "5" and a["c"] == "3", "keyboard chess: black d4 ArrowUp -> d3", a)
        pg.evaluate("()=>{document.querySelector('#board-grid .sq[data-r=\"4\"][data-c=\"3\"]').focus();}")
        pg.keyboard.press("ArrowRight"); pg.wait_for_timeout(60)
        a = active_info(pg); kb["black_d4_arrowright"] = a
        check(a and a["r"] == "4" and a["c"] == "2", "keyboard chess: black d4 ArrowRight -> c4", a)

        pg.evaluate("()=>{window.__moves([]); playerColor='white'; boardFlipped=false; render();}")
        pg.wait_for_timeout(80)
        pg.evaluate("()=>{document.querySelector('#board-grid .sq[data-r=\"4\"][data-c=\"3\"]').focus();}")
        pg.keyboard.press("ArrowUp"); pg.wait_for_timeout(60)
        a = active_info(pg); kb["white_d4_arrowup"] = a
        check(a and a["r"] == "3" and a["c"] == "3", "keyboard chess: white d4 ArrowUp -> d5 (visual up)", a)

        # toggle Enter keeps focus on the same switch and flips aria-checked
        pg.evaluate("()=>{window.__moves([]); playerColor='white'; boardFlipped=false; showNewGameDialog=true; dlgBookMoves=false; dlgChess960=false; render();}")
        pg.wait_for_timeout(100)
        pg.evaluate("()=>{document.querySelector('[data-a11y-key=\"toggle:newgame_chess960\"]').focus();}")
        pg.keyboard.press("Enter"); pg.wait_for_timeout(140)
        st = pg.evaluate("()=>{const a=document.activeElement;const t=document.querySelector('[data-a11y-key=\"toggle:newgame_chess960\"]');return {key:a&&a.getAttribute? a.getAttribute('data-a11y-key'):null,checked:t&&t.getAttribute('aria-checked')};}")
        kb["toggle_after_enter"] = st
        check(st["key"] == "toggle:newgame_chess960" and st["checked"] == "true", "keyboard chess: Enter on Chess960 switch keeps focus and toggles", st)

        # color button Enter keeps focus on the same button after re-render
        pg.evaluate("()=>{const b=document.querySelector('[data-a11y-key=\"newgame:color_black\"]');if(b)b.focus();}")
        pg.keyboard.press("Enter"); pg.wait_for_timeout(140)
        st = pg.evaluate("()=>{const a=document.activeElement;return {key:a&&a.getAttribute? a.getAttribute('data-a11y-key'):null,pressed:a&&a.getAttribute? a.getAttribute('aria-pressed'):null};}")
        kb["color_after_enter"] = st
        check(st["key"] == "newgame:color_black" and st["pressed"] == "true", "keyboard chess: selecting Black keeps focus on the colour button", st)

        # rendered dialog: initial focus inside, Tab trapped, Escape closes + focus returns to opener
        load_chess(pg)
        trigger = pg.evaluate_handle("()=>document.querySelector('button[onclick*=\"showNewGameDialog=true\"]')")
        pg.evaluate("()=>{const b=document.querySelector('button[onclick*=\"showNewGameDialog=true\"]'); if(b) b.focus();}")
        pg.keyboard.press("Enter"); pg.wait_for_timeout(260)
        inside0 = is_inside(pg, ".dov[role=dialog]")
        trap_ok = True
        for _ in range(6):
            pg.keyboard.press("Tab"); pg.wait_for_timeout(30)
            if not is_inside(pg, ".dov[role=dialog]"):
                trap_ok = False
        kb["dialog_initial_inside"] = inside0
        kb["dialog_tab_trap"] = trap_ok
        check(inside0, "keyboard chess: opening a rendered dialog focuses inside it")
        check(trap_ok, "keyboard chess: Tab stays inside the rendered dialog")
        pg.keyboard.press("Escape"); pg.wait_for_timeout(260)
        after = pg.evaluate("()=>({dlg:!!document.querySelector('.dov[role=\"dialog\"]'),isTrigger:!!(document.activeElement&&document.activeElement.getAttribute&&(document.activeElement.getAttribute('onclick')||'').includes('showNewGameDialog=true'))})")
        kb["dialog_escape"] = after
        check(not after["dlg"] and after["isTrigger"], "keyboard chess: Escape closes dialog and returns focus to trigger", after)

        # review overlay isolation + Tab trap + exit
        pg.evaluate("()=>{window.__moves("+THREEM+"); _applyGameOver(); enterReview(); reviewStep=2; render();}")
        pg.wait_for_timeout(150)
        inside_rev = is_inside(pg, ".review-overlay")
        rev_tab_ok = True
        for _ in range(8):
            pg.keyboard.press("Tab"); pg.wait_for_timeout(25)
            if not is_inside(pg, ".review-overlay"):
                rev_tab_ok = False
        kb["review_initial_inside"] = inside_rev
        kb["review_tab_trap"] = rev_tab_ok
        check(inside_rev, "keyboard chess: entering review mode moves focus inside the overlay")
        check(rev_tab_ok, "keyboard chess: Tab is trapped inside the review overlay")
        pg.evaluate("()=>{const b=document.getElementById('rvExitBtn');if(b)b.click();}")
        pg.wait_for_timeout(150)
        rev_exit = pg.evaluate("()=>({overlay:!!document.querySelector('.review-overlay'),hdrInert:!!document.querySelector('.hdr[inert]')})")
        kb["review_exit"] = rev_exit
        check(not rev_exit["overlay"] and not rev_exit["hdrInert"], "keyboard chess: leaving review restores the base UI", rev_exit)
        ctx.close()

        # ---------- 5) flicker sample (2.3.1) ----------
        ctx = browser.new_context(viewport={"width": 412, "height": 915}, color_scheme="dark")
        ctx.add_init_script("try{localStorage.clear();sessionStorage.clear();}catch(e){}")
        pg = ctx.new_page(); load_chess(pg)
        pg.evaluate("()=>{window.__moves("+THREEM+"); _applyGameOver(); render();}")
        pg.wait_for_timeout(100)
        fl = pg.evaluate("""()=>{const anims=(document.getAnimations?document.getAnimations():[]).map(a=>{let d=null,i=null;try{d=a.effect.getTiming().duration;i=a.effect.getTiming().iterations;}catch(e){}return {duration:d,iterations:i};});const rapid=anims.filter(a=>typeof a.duration==='number'&&a.duration>0&&(a.iterations===Infinity||a.iterations>1)&&a.duration<340).length;return {animationCount:anims.length,rapidFlashAnimations:rapid,samples:anims.slice(0,8)};}""")
        report["flicker"] = fl
        check(fl["rapidFlashAnimations"] == 0, "flicker 2.3.1: no animation flashes faster than 3/s", fl)
        ctx.close()

        # ---------- 6) stats 7 states x dark/light ----------
        stats_states = [
            ("no-bridge", None, None),
            ("pgn", None, None),
            ("export-dialog", "exportHTML()", None),
            ("import-dialog", "requestImport()", None),
            ("import-back", "_statsImportedPGN='x';_showStatsImportBackPrompt()", None),
            ("move-selected", "selectMove(2)", None),
            ("paste-dialog", "_statsPastePGN()", "click-import"),
        ]
        for theme in ("dark", "light"):
            report["stats"]["states"][theme] = {}
            for name, js, extra in stats_states:
                ctx = browser.new_context(viewport={"width": 412, "height": 915}, color_scheme=theme)
                ctx.add_init_script("try{localStorage.clear();sessionStorage.clear();}catch(e){}")
                if name != "no-bridge":
                    ctx.add_init_script(stats_bridge_init(theme, {"pgn": STATS_PGN, "lang": "zh"}))
                pg = ctx.new_page(); errs = []
                attach_err_collector(pg, errs)
                pg.goto(STATS.as_uri()); pg.wait_for_timeout(420)
                if extra == "click-import":
                    pg.evaluate("()=>{requestImport();}")
                    pg.wait_for_timeout(80)
                    pg.evaluate("()=>{_statsPastePGN();}")
                elif js:
                    pg.evaluate("()=>{" + js + "}")
                pg.wait_for_timeout(180)
                r = axe_on_page(pg, errs)
                report["stats"]["states"][theme][name] = r
                check(not r["aa"] and not r["bp"] and not errs,
                      "stats %s/%s axe AA+BP clean" % (theme, name),
                      {"aa": r["aa"], "bp": r["bp"], "pageerrors": errs[:2]})
                ctx.close()

        # ---------- 7) stats data variants x dark/light ----------
        variants = [
            ("current-pgn", {"pgn": STATS_PGN, "lang": "zh"}, True),
            ("rich-pgn", {"pgn": STATS_RICH, "lang": "zh"}, True),
            ("long-pgn", {"pgn": STATS_LONG, "lang": "zh"}, True),
            ("no-bridge", None, False),
        ]
        for theme in ("dark", "light"):
            report["stats"]["variants"][theme] = {}
            for name, payload, has_bridge in variants:
                ctx = browser.new_context(viewport={"width": 412, "height": 915}, color_scheme=theme)
                ctx.add_init_script("try{localStorage.clear();sessionStorage.clear();}catch(e){}")
                if has_bridge:
                    ctx.add_init_script(stats_bridge_init(theme, payload))
                pg = ctx.new_page(); errs = []
                attach_err_collector(pg, errs)
                pg.goto(STATS.as_uri()); pg.wait_for_timeout(480)
                r = axe_on_page(pg, errs)
                meta = pg.evaluate("""()=>({main:document.querySelectorAll('main').length,digits:(document.querySelectorAll('[role=option]').length),lang:document.documentElement.lang,heat:document.querySelectorAll('.heat-cell').length})""")
                report["stats"]["variants"][theme][name] = {"axe": r, "dom": meta}
                check(not r["aa"] and not r["bp"] and not errs,
                      "stats variant %s/%s axe clean" % (theme, name),
                      {"aa": r["aa"], "bp": r["bp"], "pageerrors": errs[:2]})
                if has_bridge:
                    check(meta["main"] == 1 and meta["digits"] >= 8 and meta["lang"] == "zh-CN",
                          "stats variant %s/%s structure/lang" % (theme, name), meta)
                ctx.close()

        # ---------- 8) stats keyboard E2E ----------
        ctx = browser.new_context(viewport={"width": 412, "height": 915}, color_scheme="dark")
        ctx.add_init_script("try{localStorage.clear();sessionStorage.clear();}catch(e){}")
        ctx.add_init_script(stats_bridge_init("dark", {"pgn": STATS_PGN, "lang": "zh"}))
        pg = ctx.new_page(); errs = []
        attach_err_collector(pg, errs)
        pg.goto(STATS.as_uri()); pg.wait_for_timeout(450)
        sk = report["keyboard"]
        pg.keyboard.press("Tab")
        a = active_info(pg); sk["stats_skip_first_tab"] = a
        check(a and a["id"] == "statsSkipLink", "keyboard stats: first Tab focuses skip link", a)
        pg.keyboard.press("Enter"); pg.wait_for_timeout(120)
        a = active_info(pg); sk["stats_skip_enter"] = a
        check(a and a["id"] == "main", "keyboard stats: Enter on skip link focuses #main", a)
        # move roving + Enter selection + aria-label contains 已选中
        pg.evaluate("()=>{const m=document.querySelector('.pgn-display [data-move-idx=\"main:0\"]');if(m)m.focus();}")
        pg.keyboard.press("Enter"); pg.wait_for_timeout(160)
        st = pg.evaluate("()=>{const a=document.activeElement;return {key:a&&a.getAttribute?a.getAttribute('data-move-idx'):null,label:a&&a.getAttribute?a.getAttribute('aria-label'):null,sel:a&&a.getAttribute?a.getAttribute('aria-selected'):null};}")
        sk["stats_move_enter"] = st
        check(st["key"] == "main:0" and st["sel"] == "true" and "已选中" in (st["label"] or ""),
              "keyboard stats: Enter selects a move and keeps focus with 已选中 label", st)
        pg.keyboard.press("ArrowRight"); pg.wait_for_timeout(90)
        a = active_info(pg); sk["stats_move_arrow"] = a
        check(a and a["key"] == "main:1", "keyboard stats: ArrowRight moves to the next move option", a)
        # export dialog: focus inside, Tab trapped, Escape closes + focus returns
        pg.evaluate("()=>{const b=document.querySelector('button[onclick=\"exportHTML()\"]');if(b)b.focus();}")
        pg.keyboard.press("Enter"); pg.wait_for_timeout(160)
        d0 = is_inside(pg, '.dov[role="dialog"]')
        trap_ok = True
        for _ in range(4):
            pg.keyboard.press("Tab"); pg.wait_for_timeout(25)
            if not is_inside(pg, '.dov[role="dialog"]'):
                trap_ok = False
        sk["stats_export_initial_inside"] = d0
        sk["stats_export_tab_trap"] = trap_ok
        check(d0, "keyboard stats: export dialog opens with focus inside")
        check(trap_ok, "keyboard stats: Tab stays inside the export dialog")
        pg.keyboard.press("Escape"); pg.wait_for_timeout(160)
        after = pg.evaluate("()=>({dlg:!!document.querySelector('.dov[role=\"dialog\"]'),isTrigger:document.activeElement===document.querySelector('button[onclick=\"exportHTML()\"]')})")
        sk["stats_export_escape"] = after
        check(not after["dlg"] and after["isTrigger"], "keyboard stats: Escape closes export dialog and returns focus", after)
        # Backspace must not leave the page when focus is on buttons / moves / textarea
        def close_count():
            return pg.evaluate("()=>window.__statsClosed||0")
        c0 = close_count()
        pg.evaluate("()=>{document.querySelector('button[onclick=\"exportHTML()\"]').focus();}")
        pg.keyboard.press("Backspace"); pg.wait_for_timeout(80)
        c1 = close_count()
        pg.evaluate("()=>{const m=document.querySelector('.pgn-display [data-move-idx=\"main:0\"]');if(m)m.focus();}")
        pg.keyboard.press("Backspace"); pg.wait_for_timeout(80)
        c2 = close_count()
        pg.evaluate("()=>{requestImport();}"); pg.wait_for_timeout(80); pg.evaluate("()=>{_statsPastePGN();}"); pg.wait_for_timeout(120)
        taFocused = pg.evaluate("()=>document.activeElement&&document.activeElement.id==='statsPasteText'")
        pg.keyboard.press("Backspace"); pg.wait_for_timeout(80)
        c3 = close_count()
        sk["stats_backspace_closed"] = [c0, c1, c2, c3]
        check(c1 == c0 and c2 == c0 and c3 == c0 and taFocused,
              "keyboard stats: Backspace on button/move/textarea does not leave stats", {"counts": [c0,c1,c2,c3], "textareaFocused": taFocused})
        # paste dialog confirm applies PGN
        pg.keyboard.type("[Event \"Typed\"]\n\n1. d4 d5 *")
        pg.evaluate("()=>{const ok=document.getElementById('statsPasteOk');if(ok)ok.click();}")
        pg.wait_for_timeout(220)
        pasted = pg.evaluate("()=>({dlg:!!document.querySelector('.dov[role=\"dialog\"]'),opts:document.querySelectorAll('.pgn-display [role=option]').length})")
        sk["stats_paste_confirm"] = pasted
        check(not pasted["dlg"] and pasted["opts"] >= 2, "keyboard stats: paste dialog confirm parses and renders typed PGN", pasted)
        ctx.close()
        browser.close()

    report["summary"] = {"passed": passed, "failed": failed, "elapsed_sec": round(time.time() - started, 2), "failures": failures}
    RUNS.parent.mkdir(parents=True, exist_ok=True)
    RUNS.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("round180-a11y-chromium: passed=%d failed=%d elapsed=%.1fs" % (passed, failed, time.time() - started))
    if failed:
        print("FAILURES " + json.dumps(failures[:8], ensure_ascii=False))
        return 1
    return 0

if __name__ == "__main__":
    sys.exit(main())
