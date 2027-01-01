<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=5.0, user-scalable=yes">
<!--
  Copyright (C) 2026 Regalia

  This is the standalone statistics page. PGN parsing logic is derived from
  DroidFish (Copyright (C) Peter Österlund, GPL v3); the rest is original.
  Since the file contains GPL v3-derived code, the whole file is licensed
  under GPL v3 to match.

  AI-GEN: AI assisted
  This code was AI-assisted and has been reviewed for GPL v3 compliance.

  This program is free software: you can redistribute it and/or modify
  it under the terms of the GNU General Public License as published by
  the Free Software Foundation, either version 3 of the License, or
  (at your option) any later version.

  This program is distributed in the hope that it will be useful,
  but WITHOUT ANY WARRANTY; without even the implied warranty of
  MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
  GNU General Public License for more details.

  You should have received a copy of the GNU General Public License
  along with this program. If not, see <https://www.gnu.org/licenses/>.
-->
<!-- v1.0.7 PHASE 19 (security): Content Security Policy — defense-in-depth for
     the stats page, which renders user-pasted PGN content. Mirrors the CSP
     from chess.html (index.html.tpl) but with connect-src 'none' since
     stats.html uses AndroidBridge for IPC, not fetch.
     v1.1.2 PHASE 71 (bug fix): script-src switched from a fixed SHA-256 hash to
     'unsafe-inline'. The previous hash-based policy blocked all inline event
     handlers (onclick="selectMove(...)" etc.) per CSP Level 2+, which silently
     broke move selection in the stats page. Because stats.html is a local
     asset (file:///android_asset/) with no externally injected content and all
     JavaScript is inlined, 'unsafe-inline' is safe here and removes the need
     to recompute the hash after every JS edit. -->
<!-- v1.2.3 round-18: removed frame-ancestors — ignored inside <meta> (only
     honored as an HTTP response header), dead directive. -->
<!-- v1.2.3 round-56 (SEC-08): added form-action 'none' (no forms exist on this
     page — block any injected submission) and object-src 'none' (defense-in-depth
     against plugin content; already implied by default-src 'none', made explicit
     for scanners and human auditors). worker-src blob: stays — the inline heatmap
     worker below uses a Blob URL. -->
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline'; img-src data:; worker-src blob:; connect-src 'none'; base-uri 'self'; form-action 'none'; object-src 'none'">
<title>📊 Statistics</title>
<style>
/* AI-GEN: AI assisted
   This code was AI-assisted and has been reviewed for GPL v3 compliance.
   Modified by Regalia on 2026-06-18: stats.html template for 📊统计 feature.
   v1.0.3 (2026-06-20): time-management analysis from PGN {1.0s ...} comments,
   clickable variation moves with synthetic-mainline reconstruction,
   FEN panel below PGN text panel, bilingual UI.
   v1.0.4 (2026-06-21): heatmap-based control statistics (per-square avg control,
   strongest/weakest square detection, center control trend), expanded stats
   dimensions, Chess960 PGN support, standardized PGN tags (STR + Variant).
   v1.0.4 EXPANSION (this round): Web Worker pool for PGN parsing + heatmap
   computation (off-loads ~1-2s of work from UI thread on long games); new
   time-control rules (sudden death / Fischer increment / Bronstein / US delay);
   NAG / [%emt] / [%csl] / [%cal] annotation rendering in PGN text panel.
   Original PGN parsing logic derived from DroidFish (GPL v3).
   This file is licensed under GPL v3 to match the DroidFish-derived PGN parsing. */
:root{
  color-scheme:dark light;
  --bg:#1a0a0a;--card:#2a1a0a;--text:#f5e6c8;--muted:#b99a6e;
  --accent:#d4a017;--accent2:#7eb8da;--border:#4a3520;
  --hdr-bg:#1a0a0a;
  --w-piece:#E8E8F0;--w-stroke:rgba(30,15,0,.85);--w-shadow:rgba(30,15,0,.55);
  --b-piece:#1A1A2E;--b-stroke:rgba(255,230,150,.85);--b-shadow:rgba(255,230,150,.55);
  --comment:#8fb3e6;--variation:#a9a9b8;
}
/* v1.0.8 PHASE 22 (third supplement): Light theme for stats.html redesigned to
   elegant silver tones — matches the main app's silver palette (see index.html.tpl).
   "典雅庄重的白银色调": silver-gray bg + deep slate text + soft silver accents.
   Board pieces keep their obsidian colors in both modes for chess-readability.
   v1.0.8 PHASE 22 (bug fix): Also supports html[data-theme="light"] for Xiaomi
   HyperOS 3 compatibility (JS sets data-theme based on AndroidBridge.isSystemDarkMode). */
@media (prefers-color-scheme: light){
  :root{
    color-scheme:light dark;
    --bg:#f0f0f3;--card:#e0e0e5;--text:#2c2c34;--muted:#2e2e38;
    --accent:#3a3a42;--accent2:#143a5c;--border:#8a8a94;
    --hdr-bg:#f0f0f3;
    --w-piece:#E8E8F0;--w-stroke:rgba(30,15,0,.85);--w-shadow:rgba(30,15,0,.55);
    --b-piece:#1A1A2E;--b-stroke:rgba(255,230,150,.85);--b-shadow:rgba(255,230,150,.55);
    --comment:#1c456b;--variation:#3a3a42;
  }
}
/* JS-driven light theme (Xiaomi HyperOS 3 compatibility) — same silver palette */
html[data-theme="light"]{
  color-scheme:light;
  --bg:#f0f0f3;--card:#e0e0e5;--text:#2c2c34;--muted:#2e2e38;
  --accent:#3a3a42;--accent2:#143a5c;--border:#8a8a94;
  --hdr-bg:#f0f0f3;
  --w-piece:#E8E8F0;--w-stroke:rgba(30,15,0,.85);--w-shadow:rgba(30,15,0,.55);
  --b-piece:#1A1A2E;--b-stroke:rgba(255,230,150,.85);--b-shadow:rgba(255,230,150,.55);
  --comment:#1c456b;--variation:#3a3a42;
}
/* v1.0.8 PHASE 28 (bug fix): html[data-theme="dark"] previously only set
   color-scheme:dark without re-declaring the full dark palette. When the
   system is light but JS forces dark (Xiaomi HyperOS 3), the page rendered
   with light variables. Now restores the full dark palette (mirrors :root). */
html[data-theme="dark"]{color-scheme:dark;--bg:#1a0a0a;--card:#2a1a0a;--text:#f5e6c8;--muted:#b99a6e;--accent:#d4a017;--accent2:#7eb8da;--border:#4a3520;--hdr-bg:#1a0a0a;--w-piece:#E8E8F0;--w-stroke:rgba(30,15,0,.85);--w-shadow:rgba(30,15,0,.55);--b-piece:#1A1A2E;--b-stroke:rgba(255,230,150,.85);--b-shadow:rgba(255,230,150,.55);--comment:#8fb3e6;--variation:#a9a9b8;--pgn-piece:#8a8aa0;--pgn-piece-selected:#f5e6c8;--fen-bg:rgba(0,0,0,.28);--val-white:#e8e8f0;--val-black:#a0a0c0}
*{box-sizing:border-box;margin:0;padding:0;-webkit-tap-highlight-color:transparent}
/* v1.0.7: html + body both get overflow-x:hidden to kill ALL horizontal scroll.
   body gets 3px right padding for finger-grip clearance (same as chess.html). */
html{overflow-x:hidden;max-width:100%}
/* v1.0.7 PHASE 19 (bug fix): body top padding is 0 here — the sticky .hdr
   below owns the top safe-area via its own padding-top. Previously both body
   and .hdr applied env(safe-area-inset-top), causing the header to sit at
   2×safe-top + 8px before scrolling, then jump up by safe-top when sticky
   kicked in — a visible "header snaps upward" glitch on first scroll. */
body{background:var(--bg);color:var(--text);font-family:system-ui,-apple-system,sans-serif;font-size:16px;line-height:1.5;overflow-x:hidden;max-width:100%;padding:0 calc(env(safe-area-inset-right) + 3px) env(safe-area-inset-bottom) env(safe-area-inset-left)}
/* v1.0.8 PHASE 25 (light-mode fix): .hdr background was hardcoded
   linear-gradient(145deg,#2a1a0a,#1a0a0a) (dark brown), which stayed dark
   in light mode while the rest of the page turned silver. Now uses the
   --hdr-bg theme variable (dark: #1a0a0a, light: #f0f0f3) with a subtle
   gradient for depth. */
.hdr{position:sticky;top:0;z-index:100;background:linear-gradient(145deg,var(--hdr-bg),var(--bg));border-bottom:2px solid var(--accent);padding:calc(10px + env(safe-area-inset-top)) 14px 10px 14px;display:flex;align-items:center;justify-content:space-between;box-shadow:0 2px 8px rgba(0,0,0,.4)}
.hdr h1{font-size:1.15rem;color:var(--accent);font-weight:700;letter-spacing:.5px}
.hdr-btns{display:flex;gap:6px;flex-wrap:wrap}
.btn{background:rgba(212,160,23,.15);color:var(--text);border:1px solid rgba(212,160,23,.4);border-radius:6px;padding:6px 12px;font-size:.8rem;cursor:pointer;font-family:inherit;white-space:nowrap;transition:background .15s}
.btn:active{background:rgba(212,160,23,.35)}
.content{padding:14px;max-width:900px;margin:0 auto}
.section{background:var(--card);border:1px solid var(--border);border-radius:8px;padding:14px;margin-bottom:14px}
.section h2{color:var(--accent);font-size:1rem;margin-bottom:10px;border-bottom:1px solid var(--border);padding-bottom:6px}
.heat-cell{color:var(--heat-fg)}
.heat-cell .heat-coord{color:var(--heat-coord)}
.pgn-display{font-size:1.15rem;line-height:1.8;font-family:'Noto Sans','Segoe UI',sans-serif;word-wrap:break-word}
.pgn-display .move-num{color:var(--muted);font-weight:600}
.pgn-display .move{color:var(--text);font-weight:500;cursor:pointer}
.pgn-display .move:hover{text-decoration:underline}
.pgn-display .comment{color:var(--comment);font-style:italic;font-size:1rem}
.pgn-display .variation{color:var(--variation);font-size:1rem;font-style:italic}
.pgn-display .header-tag{color:var(--accent2);font-size:.95rem;display:block;margin-bottom:2px}
/* v1.0.2 FIX: Increase specificity so piece symbol colors override .pgn-display .move.
   Previously .pgn-display .move (specificity 0,2,0) overrode .piece-white/.piece-black
   (specificity 0,1,0), so ALL move text was cream-colored and the piece symbols never
   got their white/black color/stroke/glow. Now the piece symbol span uses these
   higher-specificity rules and matches the main board's piece styling exactly. */
.pgn-display .move .piece-white,.pgn-display .variation .piece-white{color:var(--pgn-piece);-webkit-text-stroke:0;text-shadow:none;font-family:'DejaVu Sans','Noto Sans','Segoe UI Symbol',sans-serif;font-variant-emoji:text;font-weight:400}
.pgn-display .move .piece-black,.pgn-display .variation .piece-black{color:var(--pgn-piece);-webkit-text-stroke:0;text-shadow:none;font-family:'DejaVu Sans','Noto Sans','Segoe UI Symbol',sans-serif;font-variant-emoji:text;font-weight:400}
.pgn-display .move.selected .piece-white,.pgn-display .move.selected .piece-black,.pgn-display .variation .move.selected .piece-white,.pgn-display .variation .move.selected .piece-black{color:var(--pgn-piece-selected)}
.stats-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px}
.stat-item{background:rgba(0,0,0,.2);border-radius:6px;padding:10px;text-align:center}
.stat-item .label{font-size:.75rem;color:var(--muted);text-transform:uppercase;letter-spacing:.5px;margin-bottom:4px}
.stat-item .value{font-size:1.3rem;font-weight:700;color:var(--accent)}
.stat-item .value.white{color:var(--val-white)}
.stat-item .value.black{color:var(--val-black)}
.eval-chart{width:100%;height:120px;background:rgba(0,0,0,.3);border-radius:6px;margin-top:8px}
.material-chart{width:100%;height:80px;background:rgba(0,0,0,.3);border-radius:6px;margin-top:8px}
table{width:100%;border-collapse:collapse;font-size:.85rem}
table th,table td{padding:6px 8px;text-align:left;border-bottom:1px solid var(--border)}
table th{color:var(--accent);font-weight:600}
table tr:hover{background:rgba(212,160,23,.05)}
.classification{display:inline-block;padding:2px 8px;border-radius:4px;font-size:.75rem;font-weight:600}
.classification.brilliant{background:#5cb85c;color:#fff}
.classification.best{background:#3a8;color:#0b2a22}
.classification.great{background:#3a8;color:#0b2a22}
.classification.good{background:#a0c060;color:#1a0a0a}
.classification.inaccuracy{background:#f0c040;color:#1a0a0a}
.classification.mistake{background:#e08030;color:#fff}
.classification.blunder{background:#c0392b;color:#fff}
.classification.book{background:#888;color:#fff}
.loading{color:var(--muted);text-align:center;padding:20px}
.piece-white{color:#E8E8F0;-webkit-text-stroke:.3px rgba(30,15,0,.85);text-shadow:0 0 .8px rgba(30,15,0,.55);font-family:'DejaVu Sans','Noto Sans','Segoe UI Symbol',sans-serif;font-variant-emoji:text;font-weight:400}
.piece-black{color:#1A1A2E;-webkit-text-stroke:.3px rgba(255,230,150,.85);text-shadow:0 0 .8px rgba(255,230,150,.55);font-family:'DejaVu Sans','Noto Sans','Segoe UI Symbol',sans-serif;font-variant-emoji:text;font-weight:400}
.move{cursor:pointer;padding:1px 3px;border-radius:3px;transition:background .15s}
.move:hover{background:rgba(212,160,23,.15)}
.move.selected{background:rgba(212,160,23,.3);font-weight:600}
/* v1.0.3: FEN inline display in PGN text — smaller font, monospace, selectable */
.fen-inline{background:rgba(126,184,218,.1);border:1px solid rgba(126,184,218,.3)}
.fen-inline:hover{background:rgba(126,184,218,.2)}
.fen-inline.selected{background:rgba(126,184,218,.3);font-weight:600}
/* v1.0.3: variation moves are now clickable — give them a subtle underline-on-hover
   and a slightly different background when selected, so the user can tell apart
   "mainline move selected" vs "variation move selected". */
.pgn-display .variation .move:hover{background:rgba(126,184,218,.18)}
.pgn-display .variation .move.selected{background:rgba(126,184,218,.32);font-weight:600}
/* v1.0.3: "var-included" — variation moves from index 0 up to (but not including)
   the clicked move. These are ALSO part of the synthetic sequence that replaces
   the mainline move. We give them a lighter highlight than "selected" so the
   user can see the entire series is being used, not just the clicked move. */
.pgn-display .variation .move.var-included{background:rgba(126,184,218,.15);font-weight:500}
/* v1.0.3: FEN panel — below the PGN text panel. Monospace, selectable,
   word-break so long FENs wrap on small screens. The copy button is placed
   at the BOTTOM-right via flexbox (not absolute top-right) so it never
   overlaps the FEN text on long FENs. */
.fen-panel{background:var(--fen-bg);border:1px solid var(--border);border-radius:6px;padding:10px 12px;margin-bottom:14px;font-family:'Sarasa Mono SC','Noto Sans Mono','DejaVu Sans Mono',monospace;font-size:.82rem;line-height:1.5;color:var(--accent2);word-break:break-all;user-select:text;-webkit-user-select:text;cursor:text;position:relative;display:flex;flex-direction:column;gap:6px}
.fen-panel .fen-label{display:block;font-size:.7rem;color:var(--muted);text-transform:uppercase;letter-spacing:.6px;margin-bottom:0;font-family:system-ui,-apple-system,sans-serif}
.fen-panel .fen-value{display:block;color:var(--accent2);font-family:inherit;white-space:pre-wrap}
/* v1.0.3: copy button row — aligned to the bottom-right, never overlaps FEN text */
.fen-panel .fen-copy-row{display:flex;justify-content:flex-end;margin-top:2px}
.fen-panel .fen-copy{background:var(--card);color:var(--text);border:1px solid var(--border);border-radius:4px;padding:3px 10px;font-size:.7rem;cursor:pointer;font-family:system-ui,-apple-system,sans-serif}
.fen-panel .fen-copy:active{background:rgba(212,160,23,.35)}
.fen-panel .fen-hint{color:var(--muted);font-style:italic;font-size:.78rem}
/* v1.0.3: time-management chart — bar chart of per-move thinking time. */
.time-chart{width:100%;height:120px;background:rgba(0,0,0,.3);border-radius:6px;margin-top:8px}
.time-chart-bar{fill:#d4a017;transition:fill .15s}
.time-chart-bar.white{fill:#E8E8F0}
.time-chart-bar.black{fill:#7eb8da}
@media(max-width:600px){.content{padding:8px}.hdr{padding:8px}.hdr h1{font-size:1rem}.btn{padding:4px 8px;font-size:.75rem}.fen-panel{font-size:.75rem;padding:8px}.fen-panel .fen-copy{font-size:.65rem;padding:2px 8px}}
/* v1.0.7 UI: Portrait full-screen optimization for stats page.
   - Add safe-area-inset padding for notch/punch-hole/R-corner screens.
   - Ensure the header buttons wrap gracefully on very narrow screens.
   - Ensure the board and all SVG charts never exceed viewport width.
   - Force overflow-x:hidden as defense-in-depth. */
@media(max-width:900px) and (orientation:portrait){
  /* v1.0.7 PHASE 19: body and .hdr safe-area now handled in the base rules above. */
  .hdr{flex-wrap:wrap;gap:6px}
  .hdr-btns{flex-wrap:wrap}
  .content{max-width:100%;overflow-x:hidden;word-wrap:break-word;overflow-wrap:break-word}
  /* Ensure tables don't overflow on narrow screens — allow horizontal scroll
     within the table container if needed, but the page itself never scrolls. */
  .section{overflow-x:auto;max-width:100%}
  /* Stats board: use full available width on narrow screens, don't cap at 360px */
  #statsBoardOuter{max-width:100%!important}
  /* SVG charts: already width:100%, but ensure they don't exceed viewport */
  .eval-chart,.material-chart,.time-chart{max-width:100%;overflow:hidden}
}
/* v1.2.4 round-180 (D02/D01): focus ring tokens + skip link (WCAG 2.4.7 / 2.4.1) */
:root{--focus-outer:#ffd966;--focus-inner:#1a0a0a;--heat-fg:#1a0a0a;--heat-coord:rgba(26,10,10,.78);--pgn-piece:#8a8aa0;--pgn-piece-selected:#f5e6c8;--fen-bg:rgba(0,0,0,.28);--val-white:#e8e8f0;--val-black:#a0a0c0}
:focus-visible{outline:3px solid var(--focus-outer);outline-offset:2px;box-shadow:0 0 0 2px var(--focus-inner)}
.sq:focus-visible{outline:none}
.skip-link{position:absolute;left:8px;top:-48px;z-index:100001;background:var(--card);color:var(--text);border:1px solid var(--accent);border-radius:6px;padding:8px 12px;text-decoration:none;font-size:.85rem}
.skip-link:focus{top:8px}
html[data-theme="light"]{--heat-fg:#1a0a0a;--heat-coord:rgba(26,10,10,.78);--pgn-piece:#5c5c74;--pgn-piece-selected:#1a1a22;--fen-bg:rgba(255,255,255,.55);--val-white:#2a2a32;--val-black:#1f2f4a}
@media (prefers-color-scheme: light){:root{--pgn-piece:#5c5c74;--pgn-piece-selected:#1a1a22;--fen-bg:rgba(255,255,255,.55);--val-white:#2a2a32;--val-black:#1f2f4a}}
@media(forced-colors:active){:focus-visible{outline-color:Highlight}}
/* v1.2.4 round-180 (C11/D09): opt-out switch restores pre-round-180 contrast tokens. */
html[data-a11y-contrast="off"]{--muted:#a08050;--comment:#1a3a8a;--variation:#666;--pgn-piece:#E8E8F0;--pgn-piece-selected:#f5e6c8;--heat-fg:#f5e6c8;--heat-coord:rgba(255,230,200,.75);--fen-bg:rgba(0,0,0,.28);--val-white:#e8e8f0;--val-black:#a0a0c0}
html[data-theme="light"][data-a11y-contrast="off"]{--muted:#6a6a76;--comment:#2c5f8d;--variation:#6a6a76;--pgn-piece:#E8E8F0;--heat-fg:#f5e6c8}
</style>
</head>
<body>
<a class="skip-link" id="statsSkipLink" href="#main">跳至主要内容</a>
<header class="hdr">
  <h1 id="statsTitle">📊 统计数据</h1>
  <div class="hdr-btns">
    <button type="button" class="btn" onclick="exportHTML()">💾 HTML</button>
    <button type="button" class="btn" onclick="requestImport()" id="btnImport">🗃️ <span id="btnImportText">导入</span></button>
    <button type="button" class="btn" onclick="requestReview()" id="btnReview">🗂️ <span id="btnReviewText">复盘</span></button>
    <button type="button" class="btn" id="btnContrast" role="switch" aria-checked="true" aria-label="高对比度" onclick="toggleA11yContrast()"><span aria-hidden="true">◒</span> 高对比度 <span aria-hidden="true">(开)</span></button>
    <button type="button" class="btn" onclick="returnToGame()" id="btnBack">返回</button>
  </div>
</header>
<div class="content" id="content">
  <main id="main" tabindex="-1"><div class="loading">加载中...</div></main>
</div>
<script>
/* __SHARED_MODULE_SCRIPTS__ */
// PGN parsing logic derived from DroidFish GameTree/PgnToken/PgnScanner (GPL v3)
// Copyright (C) Peter Österlund. Modifications Copyright (C) 2026 Regalia.
// Licensed under GPL v3.

// === v1.0.8 PHASE 25: Web Worker pool for heavy stats computation ===
// Offloads the heatmap-stats walk (1-2s for 100+ move games) to a background
// worker so the UI doesn't freeze. Falls back to synchronous execution if
// Worker is unavailable or CSP blocks blob: workers.
let _statsWorker=null;
let _statsWorkerSupported=(typeof Worker!=='undefined');
let _heatmapCacheKey=null; // key for cached heatmap result
let _heatmapCacheResult=null; // cached {ctrlW,ctrlB,posCount}
// v1.2.3 round-48 (ROB-3): key for which the heatmap computation last FAILED.
//   Set in the .catch of _computeHeatmapStatsAsync so renderStats can show a
//   user-visible failure notice instead of silently omitting the section, and
//   so a failed computation is not retriggered on every render. Cleared when a
//   new PGN is imported.
let _heatmapFailedKey=null;
// R-19: only the newest request for the currently selected variation may
// commit cache state.  The request identity (not just its key) also closes
// A→B→A races, while the generation invalidates every old task on PGN import.
let _heatmapGeneration=0;
let _heatmapLatestRequest=null;
let _heatmapRequestedKey=null;
function _invalidateHeatmapCache(){
  _heatmapGeneration++;
  _heatmapCacheKey=null;
  _heatmapCacheResult=null;
  _heatmapFailedKey=null;
  _heatmapLatestRequest=null;
  _heatmapRequestedKey=null;
}

// Worker source — self-contained heatmap computation (no external deps).
// Mirrors the _computeCtrl + _attacked logic but runs off the main thread.
const _STATS_WORKER_SRC=`
self.onmessage=function(e){
  var msg=e.data;
  if(msg.type==='compute'){
    var boards=msg.boards;
    var taskId=msg.taskId; // v1.0.8 PHASE 26: echo back for concurrent task support
    function attacked(board,pos){
      var p=board[pos.row][pos.col];if(!p)return[];
      var r=pos.row,c=pos.col,co=p.color,mv=[];
      if(p.type==='pawn'){var d=co==='white'?-1:1;
        if(r+d>=0&&r+d<8&&c-1>=0&&c-1<8)mv.push({row:r+d,col:c-1});
        if(r+d>=0&&r+d<8&&c+1>=0&&c+1<8)mv.push({row:r+d,col:c+1});
      }else if(p.type==='knight'){var offs=[[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]];
        for(var i=0;i<offs.length;i++){var nr=r+offs[i][0],nc=c+offs[i][1];if(nr>=0&&nr<8&&nc>=0&&nc<8)mv.push({row:nr,col:nc});}
      }else if(p.type==='king'){for(var dr=-1;dr<=1;dr++)for(var dc=-1;dc<=1;dc++){if(!dr&&!dc)continue;if(r+dr>=0&&r+dr<8&&c+dc>=0&&c+dc<8)mv.push({row:r+dr,col:c+dc});}
      }else{var dirs=p.type==='rook'?[[-1,0],[1,0],[0,-1],[0,1]]:p.type==='bishop'?[[-1,-1],[-1,1],[1,-1],[1,1]]:[[-1,0],[1,0],[0,-1],[0,1],[-1,-1],[-1,1],[1,-1],[1,1]];
        for(var i=0;i<dirs.length;i++){var nr=r+dirs[i][0],nc=c+dirs[i][1];
          while(nr>=0&&nr<8&&nc>=0&&nc<8){mv.push({row:nr,col:nc});if(board[nr][nc])break;nr+=dirs[i][0];nc+=dirs[i][1];}
        }
      }
      return mv;
    }
    var ctrlW=[[0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0]];
    var ctrlB=[[0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0]];
    var posCount=0;
    for(var bi=0;bi<boards.length;bi++){
      var b=boards[bi];
      for(var r=0;r<8;r++)for(var c=0;c<8;c++){
        var p=b[r][c];if(!p)continue;
        var atks=attacked(b,{row:r,col:c});
        for(var ai=0;ai<atks.length;ai++){var a=atks[ai];
          if(p.color==='white')ctrlW[a.row][a.col]++;else ctrlB[a.row][a.col]++;
        }
      }
      posCount++;
    }
    self.postMessage({type:'result',taskId:taskId,ctrlW:ctrlW,ctrlB:ctrlB,posCount:posCount});
  }
};
`;

// v1.2.4 round-176 (B-08): every handler is bound to THIS worker via a local
//   variable/helper instead of the mutable global _statsWorker, and a timeout
//   settles every task parked on the dying worker (not only its own).
function _rejectAllStatsWorkerPending(w,reason){
  var pending=(w&&w._pending)||{};
  if(w)w._pending={};
  for(var tid in pending){
    var task=pending[tid];
    if(!task)continue;
    if(task.timeout){clearTimeout(task.timeout);task.timeout=null;}
    try{task.reject(new Error(reason));}catch(_e){}
  }
}
function _getStatsWorker(){
  if(!_statsWorkerSupported)return null;
  if(_statsWorker)return _statsWorker;
  var url=null;
  try{
    var blob=new Blob([_STATS_WORKER_SRC],{type:'application/javascript'});
    url=URL.createObjectURL(blob);
    var w=new Worker(url);
    w._url=url;
    w._nextTaskId=1;
    w._pending={}; // taskId -> {resolve, reject, timeout}
    w.onmessage=function(e){
      var msg=e.data;
      if(!msg||!msg.taskId)return;
      var task=w._pending[msg.taskId];
      if(!task)return;
      delete w._pending[msg.taskId];
      if(task.timeout){clearTimeout(task.timeout);task.timeout=null;}
      if(msg.type==='result'){
        task.resolve({ctrlW:msg.ctrlW,ctrlB:msg.ctrlB,posCount:msg.posCount});
      }else{
        task.reject(new Error(msg.error||'Worker error'));
      }
    };
    w.onerror=function(e){
      console.warn('Stats worker error:',e);
      _rejectAllStatsWorkerPending(w,'Worker crashed');
      // v1.0.8 PHASE 28 (bug fix): terminate the worker + revoke the blob URL
      //   to prevent thread + memory leaks. Previously _statsWorker was nulled
      //   without .terminate() or URL.revokeObjectURL().
      try{w.terminate();}catch(_e){}
      try{if(w._url)URL.revokeObjectURL(w._url);}catch(_e){}
      w._url=null;
      if(_statsWorker===w)_statsWorker=null;
      _statsWorkerSupported=false;
    };
    _statsWorker=w;
    return w;
  }catch(e){
    console.warn('Stats worker creation failed, falling back to sync:',e);
    if(url){try{URL.revokeObjectURL(url);}catch(_e){}} // round-176 (B-08)
    _statsWorkerSupported=false;
    _statsWorker=null;
    return null;
  }
}

// v1.0.8 PHASE 26 (race-condition fix): The previous implementation overwrote
//   w.onmessage on every call — if two calls overlapped (rapid re-render),
//   the first call's onmessage was replaced by the second's, and the first
//   call's Promise never resolved (memory leak + stuck loading placeholder).
//   Fix: use a taskId map so multiple concurrent calls each get their own
//   resolution. The worker includes taskId in its response.
// Compute heatmap stats. Returns a Promise resolving to {ctrlW,ctrlB,posCount,viaWorker}.
// boards: array of 8x8 board arrays (each cell is {type,color} or null).
function _computeHeatmapStatsAsync(boards){
  // v1.0.8 PHASE 49: removed the internal cache check + cache write. The
  //   caller (renderStats) now owns the cache key (a strong content-based
  //   key) and is the single place that reads/writes _heatmapCacheKey and
  //   _heatmapCacheResult. The old internal weak key
  //   (boards.length + ':' + (boards[0]?'1':'0')) could collide and would
  //   overwrite the caller's strong key with a weak one, defeating the
  //   caller's cache. This function now purely computes and returns.
  var w=_getStatsWorker();
  if(!w){
    // Synchronous fallback
    return Promise.resolve({viaWorker:false,result:_computeHeatmapStatsSync(boards)});
  }
  return new Promise(function(resolve,reject){
    var taskId=w._nextTaskId++;
    var timeout=setTimeout(function(){
      delete w._pending[taskId];
      // v1.2.3 round-48 (ROB-3): terminate the timed-out worker + revoke its
      //   blob URL + drop the reference (mirrors the onerror branch above).
      //   Previously a stuck/deadlocked worker was kept alive: every
      //   subsequent task was posted to the SAME unresponsive worker and
      //   chained into another 30s timeout. Note: _statsWorkerSupported is
      //   intentionally left true — a single slow task doesn't condemn the
      //   worker feature; the next task gets a fresh worker.
      // v1.2.4 round-176 (B-08): also settle every OTHER task parked on this
      //   dying worker now instead of leaving each to its own 30s timeout.
      _rejectAllStatsWorkerPending(w,'Heatmap worker timeout (30s)');
      reject(new Error('Heatmap worker timeout (30s)'));
      try{w.terminate();}catch(_e){}
      try{if(w._url)URL.revokeObjectURL(w._url);}catch(_e){}
      w._url=null;
      if(_statsWorker===w)_statsWorker=null;
    },30000);
    w._pending[taskId]={resolve:function(r){
      resolve({viaWorker:true,result:r});
    },reject:reject,timeout:timeout};
    w.postMessage({type:'compute',taskId:taskId,boards:boards});
  });
}

// Synchronous fallback (same logic, runs on main thread)
function _computeHeatmapStatsSync(boards){
  function attacked(board,pos){
    var p=board[pos.row][pos.col];if(!p)return[];
    var r=pos.row,c=pos.col,co=p.color,mv=[];
    if(p.type==='pawn'){var d=co==='white'?-1:1;
      if(r+d>=0&&r+d<8&&c-1>=0&&c-1<8)mv.push({row:r+d,col:c-1});
      if(r+d>=0&&r+d<8&&c+1>=0&&c+1<8)mv.push({row:r+d,col:c+1});
    }else if(p.type==='knight'){var offs=[[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]];
      for(var i=0;i<offs.length;i++){var nr=r+offs[i][0],nc=c+offs[i][1];if(nr>=0&&nr<8&&nc>=0&&nc<8)mv.push({row:nr,col:nc});}
    }else if(p.type==='king'){for(var dr=-1;dr<=1;dr++)for(var dc=-1;dc<=1;dc++){if(!dr&&!dc){continue;}if(r+dr>=0&&r+dr<8&&c+dc>=0&&c+dc<8)mv.push({row:r+dr,col:c+dc});}
    }else{var dirs=p.type==='rook'?[[-1,0],[1,0],[0,-1],[0,1]]:p.type==='bishop'?[[-1,-1],[-1,1],[1,-1],[1,1]]:[[-1,0],[1,0],[0,-1],[0,1],[-1,-1],[-1,1],[1,-1],[1,1]];
      for(i=0;i<dirs.length;i++){nr=r+dirs[i][0];nc=c+dirs[i][1];
        while(nr>=0&&nr<8&&nc>=0&&nc<8){mv.push({row:nr,col:nc});if(board[nr][nc]){break;}nr+=dirs[i][0];nc+=dirs[i][1];}
      }
    }
    return mv;
  }
  var ctrlW=[[0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0]];
  var ctrlB=[[0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0]];
  var posCount=0;
  for(var bi=0;bi<boards.length;bi++){
    var b=boards[bi];
    for(var r=0;r<8;r++)for(var c=0;c<8;c++){
      var p=b[r][c];if(!p)continue;
      var atks=attacked(b,{row:r,col:c});
      for(var ai=0;ai<atks.length;ai++){var a=atks[ai];
        if(p.color==='white')ctrlW[a.row][a.col]++;else ctrlB[a.row][a.col]++;
      }
    }
    posCount++;
  }
  return {ctrlW:ctrlW,ctrlB:ctrlB,posCount:posCount};
}

// The payload is injected by the Java side via AndroidBridge.getStatsPayload()
let _payload=null;
let _lang='zh';
let _a11yMoveKey='main:0';
// v1.1.0 Phase 54 rev22: gameVariant from payload — enables Chess960 castling
// detection in executeMove/buildSAN. Set from _payload.gameVariant or detected
// from PGN [Variant] header.
let gameVariant=null;
let _selectedMoveIdx=-1; // v1.0.2: selected move index for per-position stats
// v1.0.3: variation selection state
//   _variationMoves: when non-null, overrides parsed.moves for stats computation.
//     Built by selectVariationMove() as: mainline[0..k-1] + variation moves up to clicked.
//   _variationMeta: {mainIdxReplaced: k, varClickedIdx: n} for display in selection banner.
//   _variations: array of {mainIdxBefore, moves:[SAN], sideAtStart, sanDisplay:[rendered]}
//     built by _parsePGNVariations() during renderPGNText().
let _variationMoves=null;
let _variationMeta=null;
let _variations=[];
// v1.0.3: When true, the initial position (FEN) is "selected" — stats show
// the initial position with 0 moves. Set by selectInitialPosition().
let _fenSelected=false;
// v1.0.4 Rev28: The PGN text imported on the stats page (via 🗃️ Paste PGN or
// 📂 Select PGN File). When non-null and the user attempts to return to the
// main activity (back button or 返回对局 button), we intercept and show the
// "🗃️ Import PGN to game?" Yes/No/Cancel dialog. Cancel = stay on stats page.
// Yes = set AndroidBridge.setImportedPGN(pgn) then closeStatsPage. No =
// closeStatsPage without setting the imported PGN.
let _statsImportedPGN=null;
// v1.2.4 round-89: opaque token of the ONLY PGN file import allowed to
//   mutate _payload.pgn / _statsImportedPGN. Mirrored from StatsActivity.
//   A paste clears it BEFORE the paste dialog opens, so a file read
//   that finishes during the dialog is rejected even if the Java-side UI
//   generation check had already let it through.
let _statsImportToken='';
function _statsSetImportToken(t){_statsImportToken=(typeof t==='string')?t:'';}

// v1.2.3 round-48 (PERF-2): parsePGN result cache keyed by the exact PGN text.
//   Previously render() re-parsed on every call and each of the four nav
//   handlers (+ selectVariationMove) parsed AGAIN before delegating to
//   selectMove/selectVariationMove → render, so a single ⏮◀▶⏭ click cost ≥2
//   full parses. parsePGN depends on the PGN text + _payload.moveRecords +
//   gameVariant; the import paths (_statsPastePGN / onStatsPGNFileRead) always
//   install a NEW pgn string, so a new PGN is an automatic cache miss. A null
//   parse result is never cached (render must re-attempt to show the error
//   state).
// v1.2.3 round-49 (F3): the key also folds in the moveRecords length and
//   gameVariant. Two violations of the old pgn-only key: (a) pasting text
//   byte-identical to _payload.pgn hit the cache even though _statsPastePGN
//   had just nulled moveRecords — serving a result computed via the
//   authoritative-records path; (b) parsePGN's output depends on gameVariant
//   (Chess960 castling in executeMove) and itself (re)sets gameVariant from
//   the [Variant] header, so the stored key is captured AFTER the parse to
//   fold in the post-parse variant.
let _parsedCacheKey=null;
let _parsedCacheResult=null;
function _getParsed(){
  const pgn=_payload?_payload.pgn:null;
  const _mrLen=(_payload&&_payload.moveRecords&&Array.isArray(_payload.moveRecords))?_payload.moveRecords.length:0;
  const _key=pgn+'|'+_mrLen+'|'+(gameVariant||'');
  if(_parsedCacheKey===_key&&_parsedCacheResult)return _parsedCacheResult;
  const parsed=parsePGN(pgn);
  // Key captured post-parse: parsePGN may have (re)set gameVariant from the
  // [Variant] header, so the stored key must reflect the state the result was
  // actually computed under (F3).
  if(parsed){_parsedCacheKey=pgn+'|'+_mrLen+'|'+(gameVariant||'');_parsedCacheResult=parsed;}
  return parsed;
}

// i18n
const _i18n={
  'metadata':{zh:'对局元数据',en:'Game Metadata'},
  // v1.0.5 Round-6 Rev49: "PGN文本" → "PGN文本（经加工）" / "PGN Text (After processing)"
  // to clarify that this is the reconstructed/processed PGN (with [%csl]/[%cal]/
  // [%eval] annotations, Seven-Tag Roster, etc.), not the raw imported text.
  'pgn_text':{zh:'PGN文本（经加工）',en:'PGN Text (After processing)'},
  // v1.0.4 Rev29: i18n key for PGN parse error (was hardcoded English)
  'pgn_parse_error':{zh:'PGN 解析失败',en:'PGN parse error'},
  // v1.2.3 round-48 (BUG-14): notice when a multi-game PGN is truncated to its first game
  'multi_game_notice':{zh:'检测到多局 PGN：仅解析并统计第一局',en:'Multi-game PGN detected: only the first game was parsed'},
  // v1.2.3 round-49 (F8): notice when the payload's visualAnnotations were dropped (900KB cap)
  'annotations_truncated':{zh:'对局数据过大：部分视觉注解已省略',en:'Game data too large: some visual annotations were omitted'},
  // v1.2.3 round-49 (F9): notice when a paste/import runs without a game payload (standalone mode)
  'payload_missing_notice':{zh:'未检测到当前对局数据——已作为独立 PGN 导入',en:'No current game data — imported as a standalone PGN'},
  // round-54 (PR56 CR#11): StatsActivity previously signalled a read failure
  //   (e.g. PGN over the 10M-char cap) by calling onStatsPGNFileRead('') — the
  //   handler silently returned and the user saw no error at all.
  'pgn_read_failed':{zh:'PGN 读取失败：文件过大或无法访问',en:'PGN read failed: file too large or inaccessible'},
  // v1.2.4 round-87 (T-11): the key SafPickerHelper.java asks for existed in
  //   NO i18n table, so the toast fell back to the raw English literal.
  'pgn_truncated_notice':{zh:'PGN 文件过大，已按行数上限截断',en:'PGN file too large — truncated at the line limit'},
  // v1.2.3 round-48 (ROB-3): user-visible notice when the heatmap computation fails (was silently omitted)
  'heatmap_failed':{zh:'热力图计算失败（已跳过）',en:'Heatmap computation failed (skipped)'},
  // v1.0.4 Rev27: Board display section heading (DeepSeek review feature)
  'position_board':{zh:'当前局面',en:'Current Position'},
  // v1.1.1 Phase 60: Navigation button labels (board nav, below stats board)
  'nav_first':{zh:'⏮',en:'⏮'},
  'nav_prev':{zh:'◀',en:'◀'},
  'nav_next':{zh:'▶',en:'▶'},
  'nav_last':{zh:'⏭',en:'⏭'},
  'nav_main_line':{zh:'主线',en:'Main line'},
  'nav_variation':{zh:'变例',en:'Variation'},
  'position_stats':{zh:'局面统计',en:'Position Statistics'},
  'move_quality':{zh:'走法质量',en:'Move Quality'},
  'eval_trend':{zh:'评估趋势',en:'Eval Trend'},
  // v1.2.4 round-188: player-perspective evaluation summary. Numeric scores
  // stay White-POV; these labels/emoji describe the player's own situation.
  'player_eval':{zh:'玩家评估','en':'Player Evaluation'},
  'white_eval':{zh:'白方视角','en':'White Perspective'},
  'trend_pov_hint':{zh:'趋势数值为白方视角（正=白优，负=黑优）；下方为当前位置玩家视角报告','en':'Trend values are White-POV (positive = White advantage, negative = Black advantage); player-view report below'},
  'import_label':{zh:'导入 PGN','en':'Import PGN'},
  'player_win':{zh:'你赢了',en:'You won'},
  'player_loss':{zh:'你输了',en:'You lost'},
  'great':{zh:'好着',en:'Great'},
  'book':{zh:'平常',en:'Ordinary'},
  'computing_heatmap':{zh:'正在计算热力图…',en:'Computing heatmap…'},
  'no_eval_for_variation':{zh:'该变体位置暂无独立评估结果',en:'No independent evaluation for this variation position'},
  'no_eval_for_position':{zh:'该位置暂无缓存评估结果',en:'No cached evaluation for this position'},
  'view_white':{zh:'白方视角',en:'White view'},
  'view_black':{zh:'黑方视角',en:'Black view'},
  'toggle_pov_hint':{zh:'切换局面报告的观察视角（不影响棋谱与坐标）',en:'Switch the perspective of the position report'},
  'mq_pov_note':{zh:'走法质量按行棋方计算；局面报告按玩家执子视角计算。',en:'Move quality is mover-relative; position report is player-perspective.'},
  'invalid_fen_header_warn':{zh:'[FEN] 头非法：未按标准开局重放棋局，下方保留原始表头与 PGN 文本供核对。',en:'Invalid [FEN] header: position not replayed from standard start. Raw headers and PGN are kept below for review.'},
  'you_winning':{zh:'你必胜',en:'You are winning'},
  'huge_adv':{zh:'你大优',en:'Huge Advantage'},
  'advantage':{zh:'你占优',en:'Advantage'},
  'slight_adv':{zh:'你微优',en:'Slight Advantage'},
  'equal_pos':{zh:'均势',en:'Equal'},
  'slight_dis':{zh:'你微劣',en:'Slight Disadvantage'},
  'disadvantage':{zh:'你劣势',en:'Disadvantage'},
  'huge_dis':{zh:'你大劣',en:'Huge Disadvantage'},
  'you_losing':{zh:'你必败',en:'You are losing'},
  'winning':{zh:'获胜',en:'Winning'},
  'losing':{zh:'失利',en:'Losing'},
  'draw_game':{zh:'和棋',en:'Draw'},
  'material_balance':{zh:'子力平衡',en:'Material Balance'},
  'total_moves':{zh:'总步数',en:'Total Moves'},
  'white_accuracy':{zh:'白方准确率',en:'White Accuracy'},
  'black_accuracy':{zh:'黑方准确率',en:'Black Accuracy'},
  'avg_cpl':{zh:'平均CPL',en:'Avg CPL'},
  'brilliant':{zh:'妙手',en:'Brilliant'},
  'best':{zh:'最佳',en:'Best'},
  'good':{zh:'好棋',en:'Good'},
  'inaccuracy':{zh:'不准',en:'Inaccuracy'},
  'mistake':{zh:'错误',en:'Mistake'},
  'blunder':{zh:'大错',en:'Blunder'},
  'result':{zh:'结果',en:'Result'},
  'opening':{zh:'开局',en:'Opening'},
  'midgame':{zh:'中局',en:'Midgame'},
  'endgame':{zh:'残局',en:'Endgame'},
  'no_data':{zh:'暂无数据',en:'No data'},
  'white':{zh:'白方',en:'White'},
  'black':{zh:'黑方',en:'Black'},
  'move_num':{zh:'步',en:'Move'},
  'eval':{zh:'评估',en:'Eval'},
  'material':{zh:'子力',en:'Material'},
  'classification':{zh:'分类',en:'Classification'},
  'piece_activity':{zh:'棋子活动度',en:'Piece Activity'},
  'captures':{zh:'吃子',en:'Captures'},
  'checks':{zh:'将军',en:'Checks'},
  'checkmates':{zh:'将杀',en:'Checkmates'},
  'castles':{zh:'王车易位',en:'Castles'},
  'promotions':{zh:'升变',en:'Promotions'},
  'piece_type':{zh:'棋子',en:'Piece'},
  'total':{zh:'总计',en:'Total'},
  'phase_analysis':{zh:'阶段分析',en:'Phase Analysis'},
  // v1.0.5 Round-6 Rev49: Phase transition labels (per 国际象棋三阶段精确区分.md)
  'opening_to_midgame':{zh:'开局→中局',en:'Opening→Midgame'},
  'midgame_to_endgame':{zh:'中局→残局',en:'Midgame→Endgame'},
  'ply':{zh:'步',en:'ply'},
  'final_material':{zh:'最终子力',en:'Final Material'},
  'material_diff':{zh:'子力差',en:'Material Diff'},
  'opening_repertoire':{zh:'开局分析',en:'Opening Analysis'},
  'white_development':{zh:'白方出子',en:'W Development'},
  'black_development':{zh:'黑方出子',en:'B Development'},
  'minor_moves':{zh:'轻子步数',en:'minor'},
  'pawn_structure':{zh:'兵型',en:'Pawn Structure'},
  'doubled':{zh:'叠兵',en:'Doubled'},
  'isolated':{zh:'孤兵',en:'Isolated'},
  'passed':{zh:'通路兵',en:'Passed'},
  'center_control':{zh:'中心控制',en:'Center Control'},
  'white_center':{zh:'白方中心走法',en:'W Center Moves'},
  'black_center':{zh:'黑方中心走法',en:'B Center Moves'},
  'king_safety':{zh:'王的安全',en:'King Safety'},
  'checks_given':{zh:'将军次数',en:'Checks Given'},
  'king_moves':{zh:'王移动',en:'King Moves'},
  'game_complexity':{zh:'局面复杂度',en:'Game Complexity'},
  'volatility':{zh:'波动率',en:'Volatility'},
  'lead_swings':{zh:'领先转换',en:'Lead Swings'},
  'white_advantage':{zh:'白方优势步数',en:'W Advantage Ply'},
  'black_advantage':{zh:'黑方优势步数',en:'B Advantage Ply'},
  // v1.0.4 NEW: Heatmap-based statistics strings
  'heatmap_stats':{zh:'热力图控制统计',en:'Heatmap Control Statistics'},
  'heatmap_stats_desc':{zh:'聚合对局中所有局面的每格控制信息。每格显示 (白方平均/黑方平均) 攻击子数。',en:'Aggregated per-square control across all positions in the game. Each square shows (White avg / Black avg) attackers.'},
  'avg_control_heatmap':{zh:'平均控制热力图 (白方 vs 黑方)',en:'Average Control Heatmap (W vs B)'},
  'positions_analyzed':{zh:'分析局面数',en:'Positions Analyzed'},
  'white_strongest_sq':{zh:'白方最强格',en:'W Strongest Sq'},
  'black_strongest_sq':{zh:'黑方最强格',en:'B Strongest Sq'},
  'white_weakest_sq':{zh:'白方最弱格',en:'W Weakest Sq'},
  'black_weakest_sq':{zh:'黑方最弱格',en:'B Weakest Sq'},
  'center_w_avg':{zh:'中心白方平均',en:'Center W Avg'},
  'center_b_avg':{zh:'中心黑方平均',en:'Center B Avg'},
  'center_net':{zh:'中心净值 (白-黑)',en:'Center Net (W-B)'},
  // v1.0.4 EXPANSION (this round): new stats strings for time-control mode, NAG, visual annotations
  'time_control_mode':{zh:'计时模式',en:'Time Control Mode'},
  'time_control_untimed':{zh:'不计时',en:'Untimed'},
  'time_control_sudden':{zh:'突然死亡制',en:'Sudden Death'},
  'time_control_fischer':{zh:'菲舍尔加秒制',en:'Fischer Increment'},
  'time_control_bronstein':{zh:'布朗斯坦延迟制',en:'Bronstein Delay'},
  'time_control_usdelay':{zh:'美国延迟制',en:'US Delay'},
  'visual_annotations':{zh:'视觉注解（[%csl]/[%cal]）',en:'Visual Annotations ([%csl]/[%cal])'},
  'visual_annotations_desc':{zh:'本对局PGN注释中包含的视觉注解统计：蓝色格=玩家净控制强势格，红色格=AI对手净控制强势格，黄色格=双方总计控制较高格，绿色格=中心区无控制格；蓝色箭头=一方棋子同时威胁另一方多个棋子，红色箭头=将军路径，黄色箭头=对后的威胁，绿色箭头=应将路径（吃将军棋子或王避将）。',en:'Visual annotation counts in this game\'s PGN comments: Blue squares=player net-control strong squares, Red squares=AI net-control strong squares, Yellow squares=high total-control squares, Green squares=neutral center squares; Blue arrows=multi-threat (one piece threatens 2+ enemy pieces), Red arrows=check path, Yellow arrows=queen threat, Green arrows=check-response path (capture the checker or king escape).'},
  'nag_annotations':{zh:'NAG数字注解',en:'NAG Annotations'},
  'nag_count':{zh:'NAG数量',en:'NAG Count'},
  'nag_quality_dist':{zh:'走法质量分布',en:'Move Quality Distribution'},
  'nag_brilliant':{zh:'妙手 (!!/$3)',en:'Brilliant (!!/$3)'},
  'nag_good':{zh:'好棋 (!/$1)',en:'Good (!/$1)'},
  'nag_interesting':{zh:'有趣 (!?/$5)',en:'Interesting (!?/$5)'},
  'nag_dubious':{zh:'可疑 (?!/$6)',en:'Dubious (?!/$6)'},
  'nag_mistake':{zh:'错误 (?/$2)',en:'Mistake (?/$2)'},
  'nag_blunder':{zh:'漏着 (??/$4)',en:'Blunder (??/$4)'},
  'blue_squares':{zh:'蓝色格 (玩家净控制)',en:'Blue Squares (Player Net)'},
  'red_squares':{zh:'红色格 (AI净控制)',en:'Red Squares (AI Net)'},
  'yellow_squares':{zh:'黄色格 (高总控制)',en:'Yellow Squares (High Total)'},
  'green_squares_neutral':{zh:'绿色格 (中心无控制)',en:'Green Squares (Neutral Center)'},
  // v1.0.4 Round-5 Rev48: arrow color order is Blue, Red, Yellow, Green — vertically
  // aligned with the same-color square cells above (per user spec).
  'blue_arrows_threats':{zh:'蓝色箭头 (多重威胁)',en:'Blue Arrows (Multi-Threat)'},
  'red_arrows_check':{zh:'红色箭头 (将军路径)',en:'Red Arrows (Check Path)'},
  'yellow_arrows_queen':{zh:'黄色箭头 (对后威胁)',en:'Yellow Arrows (Queen Threat)'},
  'green_arrows_escape':{zh:'绿色箭头 (应将路径)',en:'Green Arrows (Check-Response)'},
  'total_time':{zh:'总时间',en:'Total Time'},
  'time_note':{zh:'时钟数据来自PGN注释',en:'Clock data from PGN comments'},
  'time_management':{zh:'时间管理',en:'Time Management'},
  'move':{zh:'走法',en:'Move'},
  'eval_change':{zh:'评估变化',en:'Eval Change'},
  'pawn':{zh:'兵',en:'Pawn'},
  'knight':{zh:'马',en:'Knight'},
  'bishop':{zh:'象',en:'Bishop'},
  'rook':{zh:'车',en:'Rook'},
  'queen':{zh:'后',en:'Queen'},
  'king':{zh:'王',en:'King'},
  'key_moments':{zh:'关键转折',en:'Key Moments'},
  'back':{zh:'返回',en:'Back'},
  'stats_title':{zh:'📊 统计数据',en:'📊 Statistics'},
  // v1.0.3: new strings for time-management analysis, FEN panel, variation selection
  'fen_label':{zh:'局面 FEN',en:'Position FEN'},
  'fen_hint':{zh:'点击上方任意走法（含变例走法）以生成对应局面的 FEN',en:'Tap any move above (including variation moves) to generate the FEN for that position'},
  'fen_initial':{zh:'初始局面 FEN',en:'Initial Position FEN'},
  'fen_copy':{zh:'复制',en:'Copy'},
  'fen_copied':{zh:'FEN 已复制',en:'FEN copied'},
  'fen_copy_failed':{zh:'复制失败，请手动选择文本',en:'Copy failed, please select text manually'},
  'variation_marker':{zh:'[变例]',en:'[var]'},
  'variation_replaced':{zh:'已用变例首步替换主线走法',en:'Replaced mainline move with variation first move'},
  'time_total_used':{zh:'总用时',en:'Total Time Used'},
  'time_white_used':{zh:'白方用时',en:'White Time'},
  'time_black_used':{zh:'黑方用时',en:'Black Time'},
  'time_avg_per_move':{zh:'平均每步',en:'Avg / Move'},
  'time_white_avg':{zh:'白方平均',en:'White Avg'},
  'time_black_avg':{zh:'黑方平均',en:'Black Avg'},
  'time_max_move':{zh:'最长用时步',en:'Slowest Move'},
  'time_min_move':{zh:'最短用时步',en:'Fastest Move'},
  'time_opening_used':{zh:'开局用时',en:'Opening Time'},
  'time_midgame_used':{zh:'中局用时',en:'Midgame Time'},
  'time_endgame_used':{zh:'残局用时',en:'Endgame Time'},
  'time_chart_title':{zh:'每步用时分布',en:'Time per Move'},
  'time_phase_dist':{zh:'各阶段用时占比',en:'Time by Phase'},
  'time_pct':{zh:'%',en:'%'},
  'time_sec_short':{zh:'秒',en:'s'},
  'time_no_data':{zh:'PGN 注释中未识别到用时数据（需 {1.0s ...} 格式注释或带 [TimeControl] 头的 [%clk] 注释）',en:'No time data found in PGN comments (need {1.0s ...} comments or [%clk] with [TimeControl] header)'},
  // v1.2.4 round-108 (R-11): 未能解析的走法提示。
  'pgn_partial_parse_notice':{zh:'部分走法未能解析，以下统计可能不完整',en:'Some moves could not be parsed — the statistics below may be incomplete'},
  'time_format_hint':{zh:'已识别每步用时（来自 PGN 注释 {1.0s ...} 格式）',en:'Per-move times extracted from PGN comments ({1.0s ...} format)'},
  'time_format_hint_clk':{zh:'已识别每步用时（由 [TimeControl] 头 + [%clk] 注释推算：用时 = 上次剩余 + 增量 - 本次剩余）',en:'Per-move times derived from [TimeControl] header + [%clk] comments (used = previous clock + increment - current clock)'},
  'time_control_header':{zh:'时间控制',en:'Time Control'},
  'time_base_time':{zh:'基础总时间',en:'Base Time'},
  'time_increment':{zh:'每步增量',en:'Increment / Move'},
  'time_format_unknown':{zh:'未知格式',en:'unknown format'},
  'time_no_increment':{zh:'无增量',en:'no increment'},
  'time_volatility':{zh:'用时波动',en:'Time Volatility'},
  'time_stddev':{zh:'标准差',en:'Std Dev'},
  'time_long_moves':{zh:'长考步数 (>10s)',en:'Long Think Moves (>10s)'},
  'time_fast_moves':{zh:'秒走步数 (<1s)',en:'Quick Moves (<1s)'},
  'select_hint':{zh:'已选中第 %d 步',en:'Move %d selected'},
  'select_var_hint':{zh:'已选中变例第 1–%d 步（共 %d 步，已替换主线第 %d 步）',en:'Variation moves 1–%d selected (%d moves, replaced mainline move %d)'},
  'skip_main':{zh:'跳至主要内容',en:'Skip to main content'},
  'a11y_selected':{zh:'已选中',en:'selected'},
  'board_aria':{zh:'棋盘局面',en:'Chess board position'},
  'white_to_move':{zh:'白方行棋',en:'White to move'},
  'black_to_move':{zh:'黑方行棋',en:'Black to move'},
  'chart_eval_aria':{zh:'评估趋势折线图',en:'Evaluation trend chart'},
  'chart_material_aria':{zh:'子力平衡折线图',en:'Material balance chart'},
  'chart_time_aria':{zh:'每步用时柱状图',en:'Time per move bar chart'},
  'nav_first_aria':{zh:'首步',en:'First move'},
  'nav_prev_aria':{zh:'上一步',en:'Previous move'},
  'nav_next_aria':{zh:'下一步',en:'Next move'},
  'nav_last_aria':{zh:'末步',en:'Last move'},
  'paste_dialog_title':{zh:'粘贴 PGN',en:'Paste PGN'},
  'paste_dialog_label':{zh:'PGN 文本',en:'PGN text'},
  'paste_dialog_confirm':{zh:'确定',en:'OK'},
  'paste_dialog_cancel':{zh:'取消',en:'Cancel'},
  // v1.2.4 round-182 (F3): visible high-contrast switch.
  'contrast':{zh:'高对比度',en:'High contrast'},
  'contrast_on':{zh:'高对比度已开启',en:'High contrast on'},
  'contrast_off':{zh:'高对比度已关闭',en:'High contrast off'},
  'contrast_state_on':{zh:'开',en:'On'},
  'contrast_state_off':{zh:'关',en:'Off'},
};
function T(k){return _i18n[k]?(_i18n[k][_lang]||_i18n[k].zh):k;}

// Piece symbols with styling matching main chess.html
const SYM={
  white:{king:'♔\uFE0E',queen:'♕\uFE0E',rook:'♖\uFE0E',bishop:'♗\uFE0E',knight:'♘\uFE0E',pawn:'♙\uFE0E'},
  black:{king:'♚\uFE0E',queen:'♛\uFE0E',rook:'♜\uFE0E',bishop:'♝\uFE0E',knight:'♞\uFE0E',pawn:'♟\uFE0E'}
};
const PIECE_VALUE={pawn:1,knight:3,bishop:3,rook:5,queen:9,king:0};

// Initialize board
function initBoard(){
  const b=[];
  for(let r=0;r<8;r++){b[r]=[];for(let c=0;c<8;c++)b[r][c]=null;}
  b[0]=[{type:'rook',color:'black'},{type:'knight',color:'black'},{type:'bishop',color:'black'},{type:'queen',color:'black'},{type:'king',color:'black'},{type:'bishop',color:'black'},{type:'knight',color:'black'},{type:'rook',color:'black'}];
  b[1]=[];for(let c=0;c<8;c++)b[1][c]={type:'pawn',color:'black'};
  b[6]=[];for(let c=0;c<8;c++)b[6][c]={type:'pawn',color:'white'};
  b[7]=[{type:'rook',color:'white'},{type:'knight',color:'white'},{type:'bishop',color:'white'},{type:'queen',color:'white'},{type:'king',color:'white'},{type:'bishop',color:'white'},{type:'knight',color:'white'},{type:'rook',color:'white'}];
  return b;
}

function initState(){
  return {board:initBoard(),currentTurn:'white',castlingRights:{whiteKingside:true,whiteQueenside:true,blackKingside:true,blackQueenside:true},enPassantTarget:null,halfMoveClock:0,fullMoveNumber:1,wk:{row:7,col:4},bk:{row:0,col:4}};
}

const OPP_COLOR={white:'black',black:'white'};

// Parse PGN — simplified version of DroidFish PgnScanner
// v1.0.2 FIX: If _payload.moveRecords is available (sent by the main app), use
// them directly to rebuild the states instead of re-parsing the PGN string.
// The simplified SAN parser (applySANMove/canMoveTo) doesn't handle check
// detection, proper disambiguation, en passant edge cases, etc. — once one
// move fails to parse, the state doesn't advance and all subsequent moves
// cascade-fail. This was the root cause of the "total moves cannot exceed 98"
// bug. By replaying the authoritative move records from the main app (which
// uses the full legalMoves/moveAlg logic), we get correct move counts and
// states for games of any length.
// v1.2.3 round-67 (T6, CodeRabbit r66-#2/#3): single-pass linear multi-game
//   split. The round-66 lookbehind split regex (negative lookbehind + blank-
//   line run + '[' lookahead; exact form preserved in round66-audit.md — old
//   code is paraphrased here per the V2-21 comment rule) was NOT linear:
//   the lookbehind only blocks a match start whose preceding char is a
//   newline, so inside a spaces-only blank-line run every '\n' still started a
//   full scan of the remaining run — Θ(n²) when no '[' follows (main-thread
//   ANR vector; the old "restricts match starts to the FIRST '\n'" claim was
//   wrong). This scanner walks the lines once: a block boundary exists where
//   ≥1 blank lines (spaces-only or empty) sit between the previous line and a
//   '['-starting line, and the separator consumes the opener line's '\n' plus
//   every blank line (spaces included) — the exact old match span. Split
//   results are byte-identical to the round-66 regex (differential fuzz incl.
//   spaces-only runs / no-'[' tails / leading blank runs / 10MB single-line
//   classes; round67-audit.md §T8). Isomorphic twin of tablebase.js's
//   _pgnFirstGameSplit — the two files share no bundle, so the algorithm is
//   necessarily duplicated and kept in shape-sync by V3-45 and the round-165
//   source-gate twin check. The three functions below (_pgmLeadingTagsEnd,
//   _pgmStripTrailingComments, _pgnFirstGameSplit) are byte-identical to
//   tablebase.js.
// v1.2.4 round-124 (B8-07 / B9-02): index just past the last REAL PGN tag pair at the
//   start of a line (`[Name "Value"]`, repeats allowed), or -1 when the line does not
//   start with one. A ']' inside a tag value or in a trailing comment is never mistaken
//   for the end of the tag section.
function _pgmLeadingTagsEnd(line){
  let i=0,end=-1;
  const n=line.length;
  while(i<n){
    while(i<n&&(line.charAt(i)===' '||line.charAt(i)==='\t'))i++;
    if(line.charAt(i)!=='[')break;
    // v1.2.4 round-134: accept the SAME unquoted form the movetext cleaner strips (round-40),
    //   so a file carrying [Event A] still ends its tag section and the next game is split.
    // v1.2.4 round-136: the body parser accepts whitespace after '[' (\[\s*); the splitter must too.
    // v1.2.4 round-167 (N23): a quoted value may follow the tag name with NO whitespace
    //   ([Event"A"]); an unquoted compat value still needs its separator.
  const m=/^\[\s*[A-Za-z0-9_]+(?:\s*"(?:[^"\\]|\\.)*"\s*|\s+\S[^\]\n]*?)\]/.exec(line.slice(i));
    if(!m)break;
    i+=m[0].length;end=i;
  }
  return end;
}
// v1.2.4 round-124 (B8-07 / B9-02): drop the `{...}` and `;`-to-end-of-line comments
//   that follow the tag pairs — only real movetext ends the tag section.
function _pgmStripTrailingComments(rest){
  // v1.2.4 round-139: ONE pass — `/\{[^}]*\}/g` rescanned the rest of the text from every
  //   unclosed '{' (super-linear on a long header line).
  let _out='',_i=0;
  for(;;){
    const _b=rest.indexOf('{',_i);
    if(_b<0){_out+=rest.slice(_i);break;}
    const _e=rest.indexOf('}',_b+1);
    if(_e<0){_out+=rest.slice(_i);break;}
    _out+=rest.slice(_i,_b)+' ';
    _i=_e+1;
  }
  // v1.2.4 round-168 (A00 pre-fix, Sonar javascript:S8786): linear equivalent of
  //   /;.*$/ (non-global, non-multiline). `.` stops at any LineTerminator and `$`
  //   asserts end of input, so a match exists iff the text after the LAST line
  //   terminator contains a ';' — the leftmost such ';' is replaced to the end with one
  //   space. The old regex backtracked quadratically on a long line followed by a newline.
  let _tail=0;
  for(let _k=_out.length-1;_k>=0;_k--){
    const _c=_out.charAt(_k);
    if(_c==='\n'||_c==='\r'||_c==='\u2028'||_c==='\u2029'){_tail=_k+1;break;}
  }
  const _semi=_out.indexOf(';',_tail);
  return _semi<0?_out:(_out.slice(0,_semi)+' ');
}
// v1.2.4 round-171 (#46/#50): mainline-terminator multi-game splitter helper. A PGN does
//   not require a blank line between games — a depth-0 result token followed by a next-game
//   start ('[' or a move number like 1.) is a boundary. Self-contained + linear (no
//   backtracking regex); carried to the PGN worker via _pgnWorkerSource().
function _pgmResultSplit(t) {
  const _resEnd = function (s, i) {
    const _n = s.length;
    const _c = s.charCodeAt(i);
    if (_c === 42) return i + 1; // '*'
    if (_c !== 49 && _c !== 48) return -1; // must start with '1' or '0'
    if (i > 0) {
      const _p = s.charCodeAt(i - 1);
      if (_p !== 32 && _p !== 9 && _p !== 10 && _p !== 13 && _p !== 12 && _p !== 11) return -1;
    }
    let j = i;
    let _half = false;
    if (_c === 49 && s.charCodeAt(i + 1) === 47 && s.charCodeAt(i + 2) === 50) { _half = true; j = i + 3; } else { j = i + 1; }
    while (j < _n && (s.charCodeAt(j) === 32 || s.charCodeAt(j) === 9)) j++;
    if (s.charCodeAt(j) !== 45) return -1; // '-'
    j++;
    while (j < _n && (s.charCodeAt(j) === 32 || s.charCodeAt(j) === 9)) j++;
    if (_half) {
      if (!(s.charCodeAt(j) === 49 && s.charCodeAt(j + 1) === 47 && s.charCodeAt(j + 2) === 50)) return -1;
      j += 3;
    } else {
      if (s.charCodeAt(j) !== (_c === 49 ? 48 : 49)) return -1;
      j++;
    }
    if (j < _n) {
      const _x = s.charCodeAt(j);
      if (_x !== 32 && _x !== 9 && _x !== 10 && _x !== 13 && _x !== 12 && _x !== 11) return -1;
    }
    return j;
  };
  const _nextStart = function (s, j) {
    if (j >= s.length) return false;
    const _c = s.charCodeAt(j);
    if (_c === 91) return true; // '['
    if (_c >= 48 && _c <= 57) {
      let k = j + 1;
      while (k < s.length && s.charCodeAt(k) >= 48 && s.charCodeAt(k) <= 57) k++;
      return s.charCodeAt(k) === 46; // '.'
    }
    return false;
  };
  const _cuts = [];
  const _n = t.length;
  let _varDepth = 0;
  let _i = 0;
  while (_i < _n) {
    const _c = t.charCodeAt(_i);
    if (_c === 59) { // ';' comment to end of line
      const _nl = t.indexOf('\n', _i);
      _i = _nl < 0 ? _n : _nl + 1;
      continue;
    }
    if (_c === 37 && (_i === 0 || t.charCodeAt(_i - 1) === 10)) { // '%' escape line
      const _nl = t.indexOf('\n', _i);
      _i = _nl < 0 ? _n : _nl + 1;
      continue;
    }
    if (_c === 123) { // '{' comment
      const _e = t.indexOf('}', _i + 1);
      _i = _e < 0 ? _n : _e + 1;
      continue;
    }
    if (_c === 91) { // '[' tag / bracket: skip to its matching ']' honoring quotes
      let j = _i + 1, _q = false, _e = false;
      while (j < _n) {
        const ch = t.charCodeAt(j);
        if (_q) { if (_e) _e = false; else if (ch === 92) _e = true; else if (ch === 34) _q = false; }
        else if (ch === 34) _q = true;
        else if (ch === 93) break;
        j++;
      }
      if (j >= _n) { _i = _n; break; }
      _i = j + 1;
      continue;
    }
    if (_c === 40) { _varDepth++; _i++; continue; }
    if (_c === 41) { if (_varDepth > 0) _varDepth--; _i++; continue; }
    if (_varDepth === 0) {
      const _end = _resEnd(t, _i);
      if (_end > _i) {
        let j = _end;
        while (j < _n) {
          const _w = t.charCodeAt(j);
          if (_w !== 32 && _w !== 9 && _w !== 10 && _w !== 13 && _w !== 12 && _w !== 11) break;
          j++;
        }
        while (j < _n) {
          const ch = t.charCodeAt(j);
          if (ch === 123) {
            const k = t.indexOf('}', j + 1);
            if (k < 0) { j = _n; break; }
            j = k + 1;
            while (j < _n) { const _w2 = t.charCodeAt(j); if (_w2 !== 32 && _w2 !== 9 && _w2 !== 10 && _w2 !== 13 && _w2 !== 12 && _w2 !== 11) break; j++; }
            continue;
          }
          if (ch === 59) {
            const k = t.indexOf('\n', j);
            if (k < 0) { j = _n; break; }
            j = k + 1;
            while (j < _n) { const _w3 = t.charCodeAt(j); if (_w3 !== 32 && _w3 !== 9 && _w3 !== 10 && _w3 !== 13 && _w3 !== 12 && _w3 !== 11) break; j++; }
            continue;
          }
          break;
        }
        if (j < _n && _nextStart(t, j)) { _cuts.push([_end, j]); _i = j; continue; }
      }
    }
    _i++;
  }
  if (!_cuts.length) return [t];
  const _out = [t.slice(0, _cuts[0][0])];
  for (let _k = 1; _k < _cuts.length; _k++) _out.push(t.slice(_cuts[_k - 1][1], _cuts[_k][0]));
  _out.push(t.slice(_cuts[_cuts.length - 1][1]));
  return _out;
}
function _pgnFirstGameSplit(text){
  // v1.2.4 round-171 (#46/#50): a single line can hold several games ("... * 1. d4 ..."),
  //   so the no-newline path still runs the mainline-result splitter instead of returning
  //   the whole text as one block. The blank-line line scanner stays for multi-line input.
  if(text.indexOf('\n')<0)return _pgmResultSplit(text);
  const _ls=text.split('\n');
  const _pos=new Array(_ls.length+1);
  const _cuts=[];
  let _run=-1;
  // v1.2.3 round-68 (T7/T8, Sonar S3776/S3504/S7766): the blank-run tracker
  //   moved into a local helper (function-level cognitive complexity below
  //   the rule threshold; semantics byte-identical — differential fuzz in
  //   round68-audit.md), var -> let/const (S3504), and the cut-position
  //   ternary became Math.max (S7766). Math.max is ES1 — safe on the
  //   WebView 84 floor (unlike Array.prototype.at, which needs Chrome 92;
  //   the remaining [x.length-1] index below stays for that reason —
  //   S7755 platform exemption, round68-audit.md T9).
  // v1.2.4 round-103 (T-26): the _blankRunStart arrow function declared here was
  //   never referenced — round-68 moved the blank-run tracker into the local
  //   helper further down (_run=_isBlank?(_run===-1?_i:_run):-1) and left the
  //   original behind. Deleted.
  let _i;
  _pos[0]=0;
  for(_i=0;_i<_ls.length;_i++)_pos[_i+1]=_pos[_i]+_ls[_i].length+1;
  // v1.2.4 round-100 (T-28): the scanner now tracks whether it is still in
  //   the TAG section of a game. A blank line may only act as a game
  //   separator when the '[' line that follows it STARTS a new game's tag
  //   section (i.e. the scanner has already left the tag section and seen
  //   movetext). Previously ANY blank line in front of a '[' line was a
  //   boundary, so
  //     (a) a blank line INSIDE the tag section (between two tags) cut the
  //         header in half, and
  //     (b) the '%' escape lines — which the PGN spec places inside the
  //         header block — were reduced to EMPTY lines by the caller
  //         BEFORE the split, so the leftover blank line cut the header in
  //         half too. In both cases the import then received only the
  //         first tag line (e.g. '[Event "T"]') and failed.
  //   The caller now splits BEFORE stripping the '%' lines, so the scanner
  //   sees the escape line itself: a '%' line belongs to the header block
  //   and therefore does NOT end the tag section (and, being non-blank, it
  //   breaks the blank run) — a blank line after it inside the tag section
  //   is consequently not a boundary either.
  //   The classic multi-game PGN (tags, blank line, movetext, blank line,
  //   next game's tags) still splits exactly as before: the blank line in
  //   front of the next '[Event ...]' lies in the MOVETEXT region.
  let _inTags=true;
  // v1.2.4 round-125: a `{ ... }` comment may span several lines. Inside it a
  //   `[Tag "x"]`-looking line or a blank line must NOT start a new game, and the
  //   comment itself never ends the tag section — so the comment state is carried
  //   across lines and the line is classified on its comment-free remainder.
  let _inComment=false;
  // v1.2.4 round-155 (N26/N27): a tag pair may span lines (`[Event` / `"Club { Final"]`).
  //   Braces/semicolons inside a tag are literal and continuation lines stay in the header.
  let _inTag=false,_tagQuote=false,_tagEsc=false;
  // v1.2.4 round-165 (A03/CR #02): a mainline result token ends the game even
  //   without tags; a following blank line + move-number line starts a new game.
  //   A single game's trailing '*' has no following line, so it never splits.
  let _gameOver=false;
  // v1.2.4 round-169 (#25/#26/#51): a variation may span lines — the depth is carried
  //   across lines so a result token INSIDE a variation never ends the game.
  let _varDepth=0;
  // v1.2.4 round-167 (N25/N26/N40/N59): the game-over marker is read from the line's
  //   MAIN-LINE tokens only — comments and variations are dropped first, and the spaced
  //   result forms the mainline result parser accepts ("1 - 0") count too.
  // v1.2.4 round-169 (#27/#52): '*' is a standalone result token even when glued to the
  //   SAN ("Ng8*") — the body parser strips every '*' from the movetext.
  const _hasGameResult=(s)=>{
    let _m='';
    for(let _k=0;_k<s.length;_k++){
      const _ch=s.charAt(_k);
      if(_ch==='{'){const _e=s.indexOf('}',_k+1);if(_e<0)break;_k=_e;continue;}
      if(_ch===';')break;
      // v1.2.4 round-171 (#57): keep a token separator when a top-level variation opens or
      //   closes, so "e5(1...d5)1-0" scans as "e5 1-0" and the result marker is still found.
      if(_ch==='('){if(_varDepth===0)_m+=' ';_varDepth++;continue;}
      if(_ch===')'){if(_varDepth>0){_varDepth--;if(_varDepth===0)_m+=' ';}continue;}
      if(_varDepth===0)_m+=_ch;
    }
    return /(?:\*|(?:^|\s)(?:1-0|0-1|1\/2-1\/2|1\s+-\s+0|0\s+-\s+1|1\/2\s+-\s+1\/2)(?=\s|$))/.test(_m);
  };
  for(_i=0;_i<_ls.length;_i++){
    const _raw=_ls[_i];
    const _isEscape=_raw.charAt(0)==='%';
    const _startedInComment=_inComment;
    const _startedInTag=_inTag;
    let _vis='',_c=0,_startsTag=false,_closedTag=false,_sawBodyAfterTag=false;
    // v1.2.4 round-169 (#10/#53): index in _vis just past the last tag pair that CLOSED on this line.
    let _tagClose=-1;
    // v1.2.4 round-161 (N11): an escape line that begins INSIDE an unclosed tag pair must
    //   also be skipped as a whole. Scanning it as tag content let a `]` on that line close
    //   the tag early, so the first game lost its tags and moves. The tag state is kept
    //   as-is: the tag continues on the following line, exactly as before.
    // v1.2.4 round-167 (N24/N39): a '%' line is skipped whatever state it starts in —
    //   scanning it inside an unclosed comment let a '}' on that line close the comment.
    if(_isEscape){
      // A '%' escape line IS a comment line — its text is never scanned for braces.
      _vis=_raw;_c=_raw.length;
    }else{
      if(!_startedInComment&&!_startedInTag){
        // Keep the leading tag pairs verbatim: a brace inside a tag VALUE is literal.
        const _leadEnd=_pgmLeadingTagsEnd(_raw);
        // v1.2.4 round-153 (O04): remember that the tag section opened here — an
        //   INDENTED tag line (two spaces, then [Event ...]) keeps its indent in _vis, so its
        //   first char alone would classify it as movetext and merge game 2 into game 1.
        if(_leadEnd>=0){_vis=_raw.slice(0,_leadEnd);_c=_leadEnd;_startsTag=true;}
        // An unclosed tag pair may continue on the next line(s).
        let _p=_c;
        while(_p<_raw.length&&(_raw.charAt(_p)===' '||_raw.charAt(_p)==='\t'))_p++;
        if(_raw.charAt(_p)==='['&&/^\[\s*[A-Za-z0-9_]+(?:\s|"|$)/.test(_raw.slice(_p))&&_pgmLeadingTagsEnd(_raw.slice(_p))<0){
          let _q=false,_e=false;
          for(let _k=_p+1;_k<_raw.length;_k++){
            const _t=_raw.charAt(_k);
            if(_q){if(_e)_e=false;else if(_t==='\\')_e=true;else if(_t==='"')_q=false;}
            else if(_t==='"')_q=true;
          }
          _inTag=true;_tagQuote=_q;_tagEsc=_e;
          _vis+=_raw.slice(_c);_c=_raw.length;_startsTag=true;
        }
      }else if(_startedInTag){
        _startsTag=true;
      }
      while(_c<_raw.length){
        const _ch=_raw.charAt(_c);
        if(_inTag){
          _vis+=_ch;_c++;
          if(_tagQuote){if(_tagEsc)_tagEsc=false;else if(_ch==='\\')_tagEsc=true;else if(_ch==='"')_tagQuote=false;}
          else if(_ch==='"')_tagQuote=true;
          else if(_ch===']'){_inTag=false;_closedTag=true;_tagClose=_vis.length;}
          continue;
        }
        if(_inComment){if(_ch==='}')_inComment=false;_c++;continue;}
        // v1.2.4 round-169 (#28): a comment is a token separator — keep one space so
        //   "Ng8{note}*" still reads as "Ng8 *" for the result scan.
        if(_ch==='{'){_inComment=true;_vis+=' ';_c++;continue;}
        if(_ch===';'){break;}
        // v1.2.4 round-156 (N14/N15): a tag pair may be followed by another tag on the
        //   same line (even after a multi-line tag ends); keep reading tags until real
        //   movetext appears — comments and whitespace never end the tag section.
        // v1.2.4 round-160 (N09/N19): the tag may also start after a leading comment, or
        //   with a lone '[' whose name/value continue on the next lines; enter tag state
        //   before '[' is scanned as movetext so a '{' inside a tag value stays literal.
        if(!_sawBodyAfterTag&&_ch==='['&&/^\[\s*(?:[A-Za-z0-9_]+(?:\s|"|$)|$)/.test(_raw.slice(_c))){
          _inTag=true;_closedTag=false;_tagQuote=false;_tagEsc=false;_startsTag=true;
          _vis+=_ch;_c++;continue;
        }
        if(_closedTag&&_ch!=='['&&!/\s/.test(_ch))_sawBodyAfterTag=true;
        _vis+=_ch;_c++;
      }
    }
    // v1.2.4 round-126: only a line that is blank in the ORIGINAL text may separate
    //   games. A line consumed by a comment — inside one, or a standalone comment line —
    //   changes nothing, so a trailing standalone comment stays inside its own game.
    // v1.2.4 round-136: a comment-consumed line ends the blank run — the cut must start AFTER
    //   the comment, or a note that follows a blank line is dropped from the first game.
    if(_vis.trim()===''&&(!/^\s*$/.test(_raw)||_startedInComment)){_run=_i+1;continue;}
    const _ln=_vis;
    // v1.2.4 round-158 (N41): after a leading comment _vis may start with whitespace before '['.
    const _isTag=_startsTag||_ln.replace(/^\s+/,'').charAt(0)==='[';
    // A '%' escape line is a PGN comment line: it belongs to the header
    // block (it does NOT end the tag section) and it counts as blank for
    // the blank-run tracker — that is exactly how the pre-round-100
    // scanner saw it (the caller used to blank it out before splitting),
    // so the blank-run boundaries of a multi-game PGN are unchanged.
    const _isBlank=/^\s*$/.test(_ln)||_isEscape;
    if(_isTag){
      // A tag line starts a NEW game only when the blank run in front of it
      // lies in the movetext region (we already left the tag section).
      if(!_inTags&&_run!==-1&&_run>=1){
        _cuts.push([_pos[Math.max(_run,1)]-1,_pos[_i]]);
        _inTags=true;   // the next game opens its own tag section
        _gameOver=false;
      }
      // v1.2.4 round-124 (B5-06): one line may carry tags AND movetext
      //   (`[Event "A"] 1. Nf3 Nf6 2. Ng1 Ng8 *`). The tag section ends there,
      //   so the next game's tag line after a blank line still starts a new
      //   game instead of both games being replayed as one.
      // v1.2.4 round-124 (B8-07 / B9-02): read the REAL tag pairs from the start of
      //   the line and skip the comments that follow them. lastIndexOf(']') landed
      //   inside a trailing `; [%eval 0.00]` comment (movetext on the same line went
      //   unseen, so the next game was merged into this one) and took a trailing
      //   `; note` for movetext (the tag section ended before any move existed).
      const _tagEnd=_pgmLeadingTagsEnd(_ln);
      if(_inTags&&!_inTag&&_tagEnd>=0&&/\S/.test(_pgmStripTrailingComments(_ln.slice(_tagEnd))))_inTags=false;
      if(_inTags&&_closedTag&&_sawBodyAfterTag)_inTags=false;
      // v1.2.4 round-167 (N25/N59): tags and movetext on ONE line — only the body after
      //   the tags is the main line, so its result token ends the game for a tagless next game.
      // v1.2.4 round-169 (#10/#53): a tag pair may CLOSE on this line without starting on it
      //   ([Event / "A"] 1. e4 *), so scan the body after the last tag close of the line too.
      const _resFrom=Math.max(_tagEnd,_tagClose);
      if(_resFrom>=0&&_hasGameResult(_ln.slice(_resFrom)))_gameOver=true;
    }else if(!_isBlank){
      // v1.2.4 round-165 (A03/CR #02): a tagless next game starts with a move
      //   number after a completed game's result token and a blank line.
      if(_gameOver&&_run!==-1&&_run>=1&&/^\s*\d+\s*\./.test(_ln)){
        _cuts.push([_pos[Math.max(_run,1)]-1,_pos[_i]]);
        _inTags=true;
        _gameOver=false;
      }else{
        // Movetext (any other non-blank content) ends the tag section.
        _inTags=false;
      }
      if(_hasGameResult(_ln))_gameOver=true;
    }
    // v1.2.4 round-104 (T-21): the nested ternary is split (SonarJS S3358).
    //   Same values: a blank line starts a run at _i unless one is already
    //   open, any other line closes the run.
    if(!_isBlank){_run=-1;}
    else if(_run===-1){_run=_i;}
  }
  if(!_cuts.length)return _pgmResultSplit(text);
  const _out=[text.slice(0,_cuts[0][0])];
  for(_i=1;_i<_cuts.length;_i++)_out.push(text.slice(_cuts[_i-1][1],_cuts[_i][0]));
  _out.push(text.slice(_cuts[_cuts.length-1][1]));
  // v1.2.4 round-171 (#46/#50): a blank-line block may still contain several games
  //   (one line with two results, or consecutive movetext lines without blank lines).
  const _final=[];
  for(const _piece of _out){
    const _subs=_pgmResultSplit(_piece);
    for(const _sp of _subs)_final.push(_sp);
  }
  return _final;
}


// v1.2.4 round-165 (A03): tag stripping used by the stats parser must ignore
// tag-looking text inside { } and ; comments, and the header scanner stops at
// the first movetext token (same semantics as tablebase _pgnHeaderTags).
function _statsStripTagsOutsideComments(text){
  let out='',i=0;
  // v1.2.4 round-169 (#41/#42): same tag boundary as the header scanner and tablebase's
  //   cleaner — whitespace after '[' is allowed, a quoted value may follow the tag name
  //   with no separator ([Event"A"]), an unquoted compat value still needs one.
  const tagRe=/\[\s*[A-Za-z][A-Za-z0-9_]*(?:\s*"(?:[^"\\]|\\.)*"\s*|\s+\S[^\[\]\n]*?)\]/y;
  while(i<text.length){
    const c=text.charAt(i);
    if(c===';'){const nl=text.indexOf('\n',i);const e=nl<0?text.length:nl;out+=text.slice(i,e);i=e;continue;}
    if(c==='{'){const e=text.indexOf('}',i+1);const end=e<0?text.length:e+1;out+=text.slice(i,end);i=end;continue;}
    if(c==='['){tagRe.lastIndex=i;if(tagRe.exec(text)){i=tagRe.lastIndex;continue;}}
    out+=c;i++;
  }
  return out;
}
let _statsLastParseHadFen=false;
function parsePGN(pgnText){
  _statsLastParseHadFen=false;
  if(!pgnText)return null;
  // Normalize
  let text=pgnText.replace(/\r\n/g,'\n').replace(/\r/g,'\n');
  // round-100 (T-33): PGN escape lines (PGN standard 8.2.5) — a '%' in the
  //   FIRST COLUMN starts a line that a conforming reader MUST ignore in
  //   full. The RENDER layer already skips them (renderPGNText's mainline and
  //   variation walks, and _pgnTokenizeBody for the RAV flattening), but the
  //   PARSE layer did not: the escape line's text was tokenised as SAN, so its
  //   content became PHANTOM MOVES and polluted every statistic (move count,
  //   material, pawn structure, phase, accuracy).
  //   The line is removed INCLUDING its newline, so the blank-line structure
  //   that _pgnFirstGameSplit relies on is unchanged (an escape line is
  //   DELETED, not blanked into a game separator).
  //   First column only — exactly the render layer's rule: a '%' elsewhere in
  //   a line is ordinary text (e.g. "[%eval 0.5]" inside a comment).
  // v1.2.4 round-165 (A02): split FIRST, then strip '%' escape lines from the
  //   first game only — same order as tablebase _pgnFirstGameText. Stripping
  //   before the split blanked header escape lines and cut the tag block in half.
  // v1.2.3 round-48 (BUG-14): Multi-game PGN — keep only the FIRST game,
  //   mirroring tablebase.js's _parsePGN first-game split (round-66: the
  //   historical mirror source worker-pool.js was unbundled in round-56 and
  //   deleted in round-66; tablebase.js is the live twin).
  //   Previously the whole file was parsed as one game: later games' headers
  //   silently overwrote earlier ones, and the second game's movetext either
  //   cascade-failed (silently dropped by the `if(result)` no-else path) or
  //   was mis-merged into the first game when its moves happened to be legal
  //   in the first game's end position. `_multiGame` is surfaced on the
  //   result so render() can show a user-visible truncation notice.
  // v1.2.3 round-49 (F2/P2-2) → round-66 (F-23) → round-67 (T6): the split
  //   went regex (quadratic on blank-line runs) → lookbehind form → and in
  //   round-67 a single-pass line scanner. CodeRabbit r66-#2/#3 proved the
  //   lookbehind form was still Θ(n²) on spaces-only blank-line runs
  //   (the lookbehind only blocks starts preceded by a NEWLINE — a '\n'
  //   after a space still started a full scan of the remaining run). The
  //   _pgnFirstGameSplit() scanner walks the lines once and returns
  //   byte-identical blocks to the round-66 regex (differential fuzz incl.
  //   spaces-only runs / no-'[' tails / leading blank runs / 10MB
  //   single-line classes; round67-audit.md §T8). Isomorphic twin of
  //   tablebase.js's _pgnFirstGameSplit (the files share no bundle; the
  //   twins are pinned to the same implementation lines by V3-45). The
  //   WebView lookbehind floor concern is gone with the regex.
  const _gameBlocks=_pgnFirstGameSplit(text);
  const _multiGame=_gameBlocks.length>1;
  text=_gameBlocks[0].replace(/^%.*$/gm,'');
  // Extract headers
  const headers={};
  // v1.2.3 round-56 (C3): tolerate UNQUOTED header values ([FEN <fen>]) from
  //   non-conformant exporters — they were silently dropped before, which also
  //   dropped a FEN header and made the replay start from the standard initial
  //   position instead of the recorded one. Quoted branch now also accepts
  //   \" escapes instead of cutting the value at the first inner quote.
  // v1.2.3 round-66 (F-9): the header extraction REGEX IS GONE. Its lazy
  //   value branch followed by \s*\] was an ambiguity bomb: on malformed
  //   input ([FEN + a whitespace run with no ]) every start position
  //   backtracked through the whole run. Measured on this toolchain: a
  //   single 100k-space line exceeded 120 s with the old form, and still
  //   exceeded 90 s with a line-anchored variant of the same regex —
  //   anchoring cuts the number of start positions, not the per-start
  //   backtracking. The replacement is a deterministic scanner with the
  //   SAME match semantics (differential-fuzzed against the old regex,
  //   zero diff, see round66-audit.md): indexOf('[') finds tag starts,
  //   the quoted branch is a linear escape-aware scan, the unquoted branch
  //   bounds the value at the first ']' via indexOf. Worst case O(n).
  //   Round-56 (C3) unquoted-value and \"-escape tolerance preserved.
  // v1.2.3 round-67 (T7, CodeRabbit r66-#4): the scanner's forward lookups
  //   now run through MONOTONIC CACHES. The round-66 form's per-candidate
  //   ']' lookup could scan to EOF per candidate (no ']' left), and the
  //   failed-candidate fallback (advancing _hs past the current '[' only)
  //   let every later candidate rescan the same overlapping suffix — ~4n² on
  //   '[Event x'.repeat(n); a 10MB single-line input could hang the page
  //   for minutes (only the char-cap bounds that path, not the line cap).
  //   The candidate value-start _j strictly increases across candidates
  //   (the tag+whitespace scan region contains no '['), so each cache scan
  //   starts where the previous one stopped — every position is examined
  //   O(1) times, worst case single-pass linear (adversarial benchmark
  //   data in round67-audit.md §T8 — measured, not asserted). The cached
  //   ']' also carries the start of its preceding whitespace run (the old
  //   per-candidate trailing-ws trim re-walked that run once per candidate
  //   — quadratic on '[A [A [A … <1M spaces> ]'), and the unquoted '\n'
  //   check consults the newline cache BEFORE any slice, so a rejected
  //   candidate copies zero bytes. Match semantics unchanged
  //   (differential-fuzzed against the round-66 scanner).
  let _hs=0;
  let _nb=text.indexOf(']'),_nbFrom=0,_nbWs=-1;
  let _nl=text.indexOf('\n'),_nlFrom=0;
  // v1.2.4 round-165 (A03) / round-166 (A05): only the opening tag section supplies
  //   headers. Comments between tags are skipped; the first non-comment, non-tag
  //   token ends the tag section so a [FEN ...] / [Result ...] in movetext or in a
  //   comment can never overwrite a real header. A failed tag candidate still scans
  //   on to the next '[' (the historical loop shape the N8b/V3-45 sentinels pin).
  const _skipGap=(from)=>{
    let p=from;
    for(;;){
      while(p<text.length&&/\s/.test(text.charAt(p)))p++;
      if(p>=text.length)return p;
      const ch=text.charAt(p);
      if(ch==='{'){
        const e=text.indexOf('}',p+1);
        if(e<0)return text.length;
        p=e+1;continue;
      }
      if(ch===';'){
        const e=text.indexOf('\n',p+1);
        if(e<0)return text.length;
        p=e+1;continue;
      }
      return p;
    }
  };
  const _nextClose=(from)=>{
    if(from<_nbFrom||(_nb>=0&&_nb<from)){_nbFrom=from;_nb=text.indexOf(']',from);_nbWs=-1;}
    return _nb;
  };
  const _nextNl=(from)=>{
    if(from<_nlFrom||(_nl>=0&&_nl<from)){_nlFrom=from;_nl=text.indexOf('\n',from);}
    return _nl;
  };
  const _closeWsStart=()=>{
    if(_nbWs<0){_nbWs=_nb;while(_nbWs>0&&/\s/.test(text.charAt(_nbWs-1)))_nbWs--;}
    return _nbWs;
  };
  // v1.2.4 round-169 (#40): a rejected tag candidate may resume ONLY at the next tag in
  //   the header gap. Skip the candidate's own text (to its ']' on the same line, or the
  //   line end) and let the normal gap check reject any movetext — so a '[' inside a body
  //   comment ({ [Event "Fake"] }) is never read as a header, while a valid tag directly
  //   after the bad one is still recovered.
  const _badTagEnd=(from)=>{
    const _e=_nextClose(from);
    const _n=_nextNl(from);
    if(_e>=0&&(_n<0||_e<_n))return _e+1;
    return _n>=0?_n+1:text.length;
  };
  for(;;){
    const _p=_skipGap(_hs);
    if(_p>=text.length)break;
    _hs=_p;
    const _b=text.indexOf('[',_hs);
    if(_b<0||_b!==_hs)break;
    const _start=_b;
    // v1.2.4 round-169 (#42): PGN tag tokens may be separated by whitespace — accept
    //   \[\s*(\w+) so "[ FEN \"...\"]" is read like "[FEN \"...\"]".
    let _j=_start+1;
    while(_j<text.length&&/\s/.test(text.charAt(_j)))_j++;
    const _nameStart=_j;
    while(_j<text.length&&/\w/.test(text.charAt(_j)))_j++;
    if(_j===_nameStart||_j>=text.length){_hs=_badTagEnd(_j);continue;}
    const _name=text.slice(_nameStart,_j);
    // v1.2.4 round-169 (#41): a quoted value may follow the tag name with NO separator
    //   ([Event"A"]); the compat unquoted value still requires one.
    const _sepStart=_j;
    while(_j<text.length&&/\s/.test(text.charAt(_j)))_j++;
    if(_j>=text.length){_hs=_badTagEnd(_j);continue;}
    const _hasSep=_j>_sepStart;
    let _matched=false;
    if(text.charAt(_j)==='"'){
      // quoted branch: "((?:[^"\\]|\\.)*)" then \s*\]
      let _k=_j+1,_val='',_closed=false;
      while(_k<text.length){
        const _c=text.charAt(_k);
        if(_c==='\\'){
          // \\.(dot) — the dot never matches a line terminator, and the
          // escape needs a following char; a backslash before \n/\r/\u2028/
          // \u2029 or at EOF fails BOTH alternation arms (unterminated),
          // exactly like the old regex. (Differential-fuzz finding.)
          const _nx=(_k+1<text.length)?text.charAt(_k+1):'';
          if(_nx==='\n'||_nx==='\r'||_nx==='\u2028'||_nx==='\u2029'||_nx===''){break;}
          _val+=_c+_nx;_k+=2;continue;
        }
        if(_c==='"'){_closed=true;break;}
        _val+=_c;_k++;
      }
      if(_closed){
        let _k2=_k+1;
        while(_k2<text.length&&/\s/.test(text.charAt(_k2)))_k2++;
        if(text.charAt(_k2)===']'){headers[_name]=_val;_hs=_k2+1;_matched=true;}
      }
    }
    if(!_matched&&_hasSep){
      // unquoted branch (also the alternation retry when a quoted match's
      // tail fails, mirroring the old regex): lazy [^\]\n]*? + \s*\] ==
      // value ends at the first ']' (monotonic cache), trailing whitespace
      // trimmed (the cached ']' carries its ws-run start), and the trimmed
      // value must not contain '\n' (newline cache consulted BEFORE the
      // slice — a rejected candidate copies zero bytes; the old \s* could
      // span one newline)
      const _e=_nextClose(_j);
      if(_e>=0){
        const _ws=_closeWsStart();
        const _vEnd=Math.max(_ws,_j);
        const _nlPos=_nextNl(_j);
        if(!(_nlPos>=0&&_nlPos<_vEnd)){
          headers[_name]=text.slice(_j,_vEnd);_hs=_e+1;_matched=true;
        }
      }
    }
    if(!_matched){_hs=_badTagEnd(_j);continue;}
  }
  // Extract FEN if present
  // v1.2.4 round-164: trim quoted-FEN leading/trailing whitespace before any split(\s+)
  //   side-to-move check or replay, so " b ..." still identifies Black to move.
  let startFEN=(typeof headers.FEN==='string'&&headers.FEN.trim())?headers.FEN.trim():null;
  // v1.2.3 round-49 (F3): reset gameVariant at the start of every parse. The
  //   [Variant] header below only ever SET gameVariant (never cleared it), so
  //   a Chess960 paste/import leaked into the next standard-rules import, and
  //   executeMove's _minDist=1 then misread a 1-square king move (with a stale
  //   castling right in a malformed FEN) as Chess960 castling — corrupting the
  //   replayed board. Reset to the payload-declared variant first, then let
  //   the PGN header override.
  gameVariant=(_payload&&_payload.gameVariant)?_payload.gameVariant:null;
  // v1.1.0 Phase 54 rev22: Detect Chess960 variant from [Variant] header
  if(headers.Variant){
    const v=headers.Variant.toLowerCase().replace(/\s+/g,'');
    if(v.includes('chess960')||v.includes('fischer')||v.includes('frc')){
      gameVariant='chess960';
    }
  }
  // v1.0.3: Detect Black-to-move start. Two signals:
  //   (a) FEN header with side-to-move = 'b'
  //   (b) PGN movetext starts with a "N..." move-number prefix (Black's move first)
  // When isBlackToMoveStart is true, the first move (moves[0]) is Black's,
  // so the i%2 side-identification in renderStats must be inverted.
  let isBlackToMoveStart=false;
  if(startFEN){
    const fenParts=startFEN.split(/\s+/);
    if(fenParts.length>=2&&fenParts[1]==='b')isBlackToMoveStart=true;
  }
  // v1.2.4 round-155 (N39/N40): detect the starting side BEFORE the moveRecords path so
  //   a White-start skipped first move is never mistaken for a Black-start placeholder.
  // v1.2.4 round-160 (N28): a [FEN] side-to-move alone decides the start; the movetext
  //   "1..." fallback is only for games without a FEN (a skipped White first move
  //   leaves the text starting at "1... e5", which is not evidence of a Black start).
  if(!isBlackToMoveStart&&!startFEN){
    // Strip headers, then check if the first move-number token ends with "..."
    // v1.0.9 PHASE 52 FIX: use tag-format-specific regex (no `^` line-anchor,
    // no `$` end-anchor) so it works for single-line PGN where tags and
    // movetext coexist on one line. The previous `/^\[.*\]$/gm` required the
    // ENTIRE line to be `[...]`, which never matched single-line PGN.
    let mtCheck=_statsStripTagsOutsideComments(text).trim(); // v1.2.4 round-165 (A03): tag removal is comment-aware (same semantics as tablebase).
    // v1.2.4 round-126: PGN permits whitespace between the number and its dots (`1 ...`).
    const firstNumMatch=_statsStripLeadingComments(mtCheck).match(/^(\d+\s*\.+)/);
    if(firstNumMatch&&firstNumMatch[1].includes('...')){
      isBlackToMoveStart=true;
    }
  }
  // Extract comments (for display in PGN text section)
  // v1.2.3 round-48 (BUG-14): extract from the first-game text only (not the
  //   full multi-game input), so dropped games' comments are not collected.
  const comments=[];
  let cText=text;
  const commentRe=/\{([^{}]*)\}/g;
  let cm;
  while((cm=commentRe.exec(cText))!==null){
    comments.push(cm[1].trim());
  }

  // v1.0.2 FIX: If the main app sent authoritative move records, replay them
  // to build the parsed moves + states. This avoids the simplified SAN parser's
  // cascade-failure bug.
  if(typeof _payload!=='undefined'&&_payload&&_payload.moveRecords&&Array.isArray(_payload.moveRecords)){
    // v1.2.4 round-155 (N39/N40): a leading null is the Black-to-move PLACEHOLDER only
    //   when the game starts with Black; a White-start skipped first move consumes a ply.
    const _leadingPlaceholder=isBlackToMoveStart&&_payload.moveRecords.length>0&&_payload.moveRecords[0]===null;
    const result=parseFromMoveRecords(_payload.moveRecords,startFEN,headers,comments,isBlackToMoveStart);
    // v1.2.4 round-136: tokenIdx is the record index, so only a LEADING NULL PLACEHOLDER must not
    //   count as a ply — a FEN that starts with Black adds no placeholder.
    if(result){result.isBlackToMoveStart=isBlackToMoveStart;result.multiGame=_multiGame;result.tokenIdxBase=_leadingPlaceholder?1:0;if(!Array.isArray(result.rejectedSan))result.rejectedSan=[];} // round-48 (BUG-14): surface multi-game truncation
    if(!result)_statsLastParseHadFen=!!startFEN;
    return result;
  }

  // Fallback: parse PGN string with simplified parser (for pasted/imported PGN
  // where no move records are available)
  // Remove headers.
  // v1.0.9 PHASE 52 FIX: use the tag-format-specific regex (matches
  // `[TagName "value"]` or `[TagName value]` where TagName starts with a
  // letter). This avoids stripping `[%csl ...]` / `[%cal ...]` / `[%eval ...]`
  // / `[%emt ...]` from inside brace comments (since `%` is not in [A-Za-z]),
  // and works correctly for single-line PGN files (no `^` line-anchor).
  let moveText=_statsStripTagsOutsideComments(text); // v1.2.4 round-165 (A03): comment-aware tag removal.
  // Remove comments (brace-style).
  // v1.0.5 Round-6 Rev61 (2026.6.27) FIX: was `while(moveText.includes('{'))...`
  // which infinite-loops on a malformed PGN with an unclosed `{` (no matching `}`).
  // Each iteration of the regex leaves the unclosed `{` untouched, so
  // `includes('{')` is always true → ANR. Cap to 10 iterations (well-formed
  // PGN clears in 1 iteration; deeply nested comments clear in ≤ depth
  // iterations).
  // v1.2.4 round-96 (BUG-02): the old claim that a residual `{` "is stripped
  // by whitespace normalization" was FALSE — whitespace normalization does
  // not remove braces, so the comment body was tokenized as real SAN moves
  // (e.g. `1. e4 {unclosed e5 2. Nf3` produced e5 + Nf3). The unclosed
  // brace is now truncated below, mirroring tablebase.js:629-636.
  // v1.0.9 PHASE 52 CRITICAL FIX: replace brace comments with a SPACE, not
  //   empty string. The previous empty-string replacement caused moves
  //   adjacent to a `}` (no whitespace separator) to be CONCATENATED into a
  //   single bogus token (e.g. "e4{...}e5" → "e4e5"), which then failed SAN
  //   parsing and triggered the cascade-failure path. Replacing with a space
  //   preserves token boundaries; the whitespace normalization below collapses
  //   the resulting double spaces.
  // v1.2.4 round-144: ONE left-to-right scan decides the boundary by the FIRST delimiter
  //   met -- ';' runs to the end of the line, '{' runs to its matching '}'. The old
  //   brace-first pass matched a '{' inside a ';' comment with a '}' inside a LATER ';'
  //   comment and deleted the moves in between ("1. e4 ; {" / "1... e5 ; }" lost e5).
  //   An unclosed '{' in the body still truncates the movetext (round-96 BUG-02), and a
  //   closed brace comment still becomes a SPACE (PHASE 52) to keep token boundaries.
  let _scan='';
  for(let _i=0;_i<moveText.length;){
    const _ch=moveText.charAt(_i);
    if(_ch===';'){
      const _nl=moveText.indexOf('\n',_i);
      _i=_nl<0?moveText.length:_nl;
    }else if(_ch==='{'){
      const _close=moveText.indexOf('}',_i+1);
      if(_close<0){
        console.warn('parsePGN: unclosed brace comment detected — truncating movetext from first unclosed {');
        break;
      }
      _scan+=' ';
      _i=_close+1;
    }else{
      _scan+=_ch;
      _i++;
    }
  }
  moveText=_scan;
  // Remove NAGs
  moveText=moveText.replace(/\$\d+/g,'');
  // Remove results
  moveText=moveText.replace(/\b1-0\b|\b0-1\b|\b1\/2-1\/2\b|\*/g,'');
  // Normalize whitespace
  moveText=moveText.replace(/\s+/g,' ').trim();
  // Tokenize — preserve parentheses and braces for variations/comments
  // Pad parens with spaces
  moveText=moveText.replace(/\(/g,' ( ').replace(/\)/g,' ) ');
  // Now parse moves from moveText
  const tokens=moveText.match(/\S+/g)||[];
  const moves=[];
  let state=startFEN?fenToState(startFEN):initState();
  if(!state){_statsLastParseHadFen=!!startFEN;return null;}
  // v1.2.4 round-108 (B-06): 黑先且无 [FEN] 头时，初始局面必须由黑方行棋。
  //   否则黑方第一着会被 applySANMove 拒绝（掉招），而 moverIsWhite() 的
  //   奇偶反转又把剩余着法全部归错颜色（走法数少 1 + 黑白整体颠倒）。
  //   带 [FEN] 的黑先局走 fenToState（从 FEN 读到 'b'），本分支不触发；
  //   主应用 moveRecords 路径也不经过此处。
  if(isBlackToMoveStart&&!startFEN)state.currentTurn='black';
  let tokenIdx=0;
  let inVariation=0;
  // v1.2.4 round-108 (R-11): 记录被 applySANMove 拒绝的 SAN 记号。
  //   _isKingSafe 是保守判定（只证充分性），被钉住的对方子会被误判为
  //   攻击者，导致合法着法被吞；本列表让统计页能显式提示「部分走法未能
  //   解析」，而不是静默给出一份少了着法的统计。
  //   声明放在 tokenIdx/inVariation 之后 —— 不插入既有连续声明之间。
  const rejectedSan=[];
  for(let _ti=0;_ti<tokens.length;_ti++){
    let token=tokens[_ti];
    if(token==='('){inVariation++;continue;}
    if(token===')'){inVariation=Math.max(0,inVariation-1);continue;}
    if(inVariation>0)continue; // Skip variation moves for now
    // v1.2.4 round-131: a move number may be split from its dots by whitespace
    //   (`1 ... Nf6`, `1 .e4`). The number NEVER consumes a SAN index; the dots are
    //   stripped from the next token and whatever SAN follows them is parsed normally.
    if(/^\d+$/.test(token)){
      const _nx=tokens[_ti+1];
      if(_nx===undefined||!/^\.+/.test(_nx))continue;
      _ti++;
      const _rest=_nx.replace(/^\.+/,'');
      if(!_rest)continue;
      token=_rest;
    }else if(/^\d+\.+$/.test(token)){continue;} // Skip move numbers (e.g. "1.", "2...")
    // Strip move number prefix (e.g. "1.e4" → "e4")
    // R196-01: standalone suffix-only tokens (e.g. !+, +, ?#) after move-number
    // strip are annotations, not moves; skip without consuming a SAN ordinal
    // (matches chess.html parsePGN and keeps the renderer's _moveIdx aligned).
    const _tokBody=token.replace(/^\d+\.+\s*/,'');
    if(/^[+!#?]+$/.test(_tokBody))continue;
    const clean=_splitSanSuffix(_tokBody).core;
    if(!clean)continue;
    // v1.2.4 round-120 (R120-18): hand the stripped check/mate suffix to
    //   applySANMove() — the castling branches cannot re-derive it.
    // v1.2.4 round-121 (R121-09): strip the annotation suffix FIRST — "O-O#!"
    //   used to yield an empty suffix, so a castling mate with an annotation
    //   counted as neither a check nor a checkmate.
    const _tokSuffix=_splitSanSuffix(token).suffix;
    // Try to apply the move
    const result=applySANMove(state,clean,_tokSuffix);
    if(result){
      moves.push({
        notation:result.notation,
        from:result.from,
        to:result.to,
        piece:result.piece,
        captured:result.captured,
        state:{...result.postState},
        tokenIdx:tokenIdx
      });
      state=result.postState;
    }else{
      rejectedSan.push({san:clean,tokenIdx:tokenIdx}); // round-108 (R-11): 见上方声明
    }
    tokenIdx++;
  }
  // v1.2.4 round-136: the text path has no placeholder token — a rejected SAN still occupies its ply.
  return {headers,moves,startFEN,comments,isBlackToMoveStart,multiGame:_multiGame,rejectedSan:rejectedSan,tokenIdxBase:0}; // round-48 (BUG-14): multiGame flag for the truncation notice; round-108 (R-11): rejectedSan
}

// v1.0.2 FIX: Build parsed moves from authoritative move records sent by the
// main app. Each record has {from, to, piece, captured, promotion, notation}.
// We replay each move via executeMove() to build the post-state, which is
// needed for material/phase/pawn-structure stats.
// v1.0.2 FIX: Null records (Black-to-move placeholder) are SKIPPED, not
// preserved as null in the moves array. The stats page's loops assume every
// entry in `moves` is a valid move object with `.state`, `.notation`, etc.
// A null entry would crash `moves[i].state.board` and break all stats.
// Skipping nulls keeps the parity correct: if moveRecords[0] is null (Black
// to move first), then moveRecords[1] (Black's first move) becomes moves[0]
// in the stats page, and i%2===0 correctly identifies it as a Black move
// (since the parity is preserved relative to the actual game).
// v1.0.2 FIX: The main app stores from/to as algebraic STRINGS ("e2", "e4"),
// but stats.html's executeMove expects {row, col} objects. Convert here.
function parseFromMoveRecords(records,startFEN,headers,comments,isBlackToMoveStart){
  const moves=[];
  const rejectedSan=[];
  // v1.2.4 round-164: normalize a caller-supplied FEN before detecting the start side/replay.
  if(typeof startFEN==='string')startFEN=startFEN.trim()||null;
  let state=startFEN?fenToState(startFEN):initState();
  if(!state)return null;
  if(typeof isBlackToMoveStart!=='boolean'){
    isBlackToMoveStart=false;
    if(startFEN){const _fp=startFEN.split(/\s+/);if(_fp.length>=2&&_fp[1]==='b')isBlackToMoveStart=true;}
  }
  // v1.2.4 round-156 (N34/N35): 黑先且无 [FEN] 头时与文本路径一致，初始局面先摆成黑方行棋，
  //   否则首条黑方着法会被当成白方行棋回放。
  if(isBlackToMoveStart&&!startFEN)state.currentTurn='black';
  const _leadingPlaceholder=isBlackToMoveStart&&records.length>0&&records[0]===null;
  // Convert algebraic string ("e2") to {row, col} — inverse of posAlg
  function algToObj(a){
    if(!a||typeof a!=='string'||a.length<2)return null;
    const col=a.charCodeAt(0)-97;
    const row=8-Number.parseInt(a[1]);
    if(col<0||col>7||row<0||row>7)return null;
    return {row,col};
  }
  // v1.2.4 round-120 (R120-20): tokenIdx must be the SAN TOKEN order, which is
  //   what extractMoveTimes() indexes (one slot per SAN token in the text). The
  //   record index is NOT that order: a Black-to-move game carries a null
  //   placeholder at records[0], so black's first move had tokenIdx 1 and was
  //   shown WHITE's thinking time. The counter below advances once per real
  //   record — placeholder or not — and keeps the two orders identical.
  let _tokenCount=0;
  for(let i=0;i<records.length;i++){
    const rec=records[i];
    if(!rec){
      // v1.2.4 round-154 (N71/N72): any null EXCEPT the leading Black-start placeholder
      //   is a SKIPPED token that consumed a ply — the main app advances side/move number
      //   for it (tablebase.js importPGN), so replaying it as a no-op left every later
      //   move, and every replayed variation, on the wrong side to move.
      // v1.2.4 round-155 (N39/N40): the same criterion as the placeholder check above.
      if(!(i===0&&_leadingPlaceholder)){
        if(state.currentTurn==='black')state.fullMoveNumber++;
        state.currentTurn=OPP_COLOR[state.currentTurn];
      }
      continue;
    }
    const _tokenIdx=_tokenCount++;
    const fromObj=algToObj(rec.from);
    const toObj=algToObj(rec.to);
    if(!fromObj||!toObj||!rec.piece){
      rejectedSan.push({san:(rec.notation!=null)?String(rec.notation):'',tokenIdx:i});
      continue;
    }
    const moveObj={
      from:fromObj,
      to:toObj,
      piece:rec.piece,
      promotion:rec.promotion||null,
      // v1.2.4 round-124 (B7-01): forward the castling identity (see executeMove).
      isCastling:(typeof rec.isCastling==='boolean')?rec.isCastling:undefined
    };
    // v1.2.4 round-160 (N29): snapshot the position this move is played from. A skipped
    //   null record changes the side to move without adding a move, so the previous
    //   move's post-state is not where a variation replacing THIS move starts.
    const preState={...state};
    const result=executeMove(state,moveObj,rec.notation||'');
    if(result){
      moves.push({
        notation:result.notation,
        from:result.from,
        to:result.to,
        piece:result.piece,
        captured:result.captured,
        state:{...result.postState},
        preState:preState,
        // tokenIdx stays the RECORD/ply index — that is what aligns evalData
        //   (round-108 B-08/C-10 and round113-eval-contract depend on it).
        //   timeIdx is the separate SAN-TOKEN index extractMoveTimes() uses.
        tokenIdx:i,
        timeIdx:_tokenIdx
      });
      state=result.postState;
    }else{
      rejectedSan.push({san:(rec.notation!=null)?String(rec.notation):'',tokenIdx:i});
    }
  }
  return {headers,moves,startFEN,comments,rejectedSan};
}

// Convert FEN to state (simplified)
function fenToState(fen){
  // v1.2.4 round-188 (F-02/F-14): the Statistics page no longer owns a
  // second FEN/X-FEN parser. The shared Position Notation module performs
  // the same strict board/king/pawn/clock/EP validation as the main page;
  // this page supplies only its lightweight attack check adapter.
  return positionNotationParseFEN(fen,{inCheck:function(board,color,king){
    return _sqAttacked(board,king.row,king.col,OPP_COLOR[color]);
  }});
}
// Apply SAN move (simplified — uses constraint matching)
function applySANMove(state,san,origSuffix){
  if(!state||!san)return null;
  // v1.2.4 round-120 (R120-18): the castling branches hand executeMove() a
  //   FIXED 'O-O' / 'O-O-O' notation, so the check/mate suffix that buildSAN()
  //   would derive was dropped and a castling mate ("1. O-O#") never counted as
  //   a checkmate. The suffix the PGN carried is preserved instead; the caller
  //   may pass it explicitly because the text path strips it before calling.
  const _sanSuffix=(typeof origSuffix==='string')?origSuffix:_splitSanSuffix(san).rawSuffix;
  let cleanSAN=_splitSanSuffix(san).core;
  if(!cleanSAN)return null;
  // Castling
  if(cleanSAN==='O-O'||cleanSAN==='0-0'){
    const row=state.currentTurn==='white'?7:0;
    // v1.0.4 Rev34 FIX: Find the king's ACTUAL column instead of hardcoding col 4 (e1).
    // In Chess960, the king may start on any column b1-g1. The king always castles
    // to col 6 (g1/g8) for kingside. We scan the back rank for the king.
    let kingCol=-1;
    for(let c=0;c<8;c++){const p=state.board[row][c];if(p&&p.type==='king'&&p.color===state.currentTurn){kingCol=c;break;}}
    if(kingCol<0)return null;
    // v1.0.4 Rev27 (Kimi stats.html P0 fix): Verify castling king-safety:
    // king must not be in check before, during, or after the castle, and the
    // squares the king crosses must not be attacked. We check the post-castle
    // king safety here (simplification — full castling legality also requires
    // the "not currently in check" and "no crossing attacked squares" rules,
    // but those are rare in PGN replay and the post-castle check catches the
    // most common bug: accepting castle out of a check).
    const castleResult=executeMove(state,{from:{row,col:kingCol},to:{row,col:6},isCastling:true},'O-O'+_sanSuffix);
    if(castleResult&&_isKingSafe(castleResult.postState,state.currentTurn))return castleResult;
    return null;
  }
  if(cleanSAN==='O-O-O'||cleanSAN==='0-0-0'){
    const row=state.currentTurn==='white'?7:0;
    // v1.0.4 Rev34 FIX: Find the king's ACTUAL column (Chess960 compatibility).
    let kingCol=-1;
    for(let c=0;c<8;c++){const p=state.board[row][c];if(p&&p.type==='king'&&p.color===state.currentTurn){kingCol=c;break;}}
    if(kingCol<0)return null;
    const castleResult=executeMove(state,{from:{row,col:kingCol},to:{row,col:2},isCastling:true},'O-O-O'+_sanSuffix);
    if(castleResult&&_isKingSafe(castleResult.postState,state.currentTurn))return castleResult;
    return null;
  }
  // Parse SAN: [Piece][disambiguation][x][dest][=Promo]
  let idx=0;
  let pieceType='pawn';
  if('KQRBN'.includes(cleanSAN[0])){pieceType={K:'king',Q:'queen',R:'rook',B:'bishop',N:'knight'}[cleanSAN[0]];idx=1;}
  let promotion=null;
  const promoMatch=cleanSAN.match(/=([QRBN])/i);
  if(promoMatch){
    promotion={Q:'queen',R:'rook',B:'bishop',N:'knight'}[promoMatch[1].toUpperCase()];
    cleanSAN=cleanSAN.replace(/=[QRBN]/i,'');
  }
  if(pieceType==='pawn'&&cleanSAN.length>=3){
    const lastChar=cleanSAN[cleanSAN.length-1];
    if('QRBN'.includes(lastChar)){
      promotion={Q:'queen',R:'rook',B:'bishop',N:'knight'}[lastChar];
      cleanSAN=cleanSAN.slice(0,-1);
    }
  }
  if(cleanSAN.length<2)return null;
  const destStr=cleanSAN.slice(-2);
  const destCol=destStr.charCodeAt(0)-97;
  const destRow=8-Number.parseInt(destStr[1]);
  if(destCol<0||destCol>7||destRow<0||destRow>7)return null;
  // Disambiguation
  let disambFile=-1,disambRank=-1;
  let rest=cleanSAN.slice(idx,-2);
  if(rest.includes('x'))rest=rest.replace(/x/g,''); // v1.2.3 round-49: replaceAll→replace — replaceAll 需 Chrome 85，突破 WebView≥84 门禁下限；S7781 有意保留（建议 Accept）
  for(const ch of rest){
    if(ch>='a'&&ch<='h')disambFile=ch.charCodeAt(0)-97;
    else if(ch>='1'&&ch<='8')disambRank=8-Number.parseInt(ch);
  }
  // Find matching piece
  for(let r=0;r<8;r++){
    for(let c=0;c<8;c++){
      const p=state.board[r][c];
      if(!p||p.type!==pieceType||p.color!==state.currentTurn)continue;
      if(disambFile>=0&&c!==disambFile)continue;
      if(disambRank>=0&&r!==disambRank)continue;
      // Check if this piece can move to dest
      if(canMoveTo(state,r,c,destRow,destCol)){
        // v1.0.4 Rev27 (Kimi stats.html P0 fix): Validate king safety AFTER
        // the candidate move. canMoveTo only checks pseudo-legal moves, so
        // without this check, a pinned piece could "move" and leave its own
        // king in check, corrupting the replayed position and all downstream
        // statistics. We try the move, check if the moving side's king is
        // still safe, and only accept it if so. If a disambiguated piece
        // fails the check, we continue scanning for another matching piece
        // that CAN legally make the move.
        const candidate=executeMove(state,{from:{row:r,col:c},to:{row:destRow,col:destCol},piece:p,promotion,isCastling:false},'');
        if(candidate&&_isKingSafe(candidate.postState,state.currentTurn)){
          return candidate;
        }
        // If king safety failed, continue to the next matching piece
      }
    }
  }
  return null;
}

// v1.2.4 round-152 (R20): helper to test whether a single square is attacked
//   by `byColor` on the given board. Used for castling path checks.
function _sqAttacked(board,row,col,byColor){
  for(let r=0;r<8;r++)for(let c=0;c<8;c++){
    const p=board[r][c];
    if(!p||p.color!==byColor)continue;
    // v1.2.4 round-154 (C04): canMoveTo only accepts a pawn DIAGONAL capture onto
    //   an occupied square, and a castling path square is empty — test the pawn's
    //   two forward diagonals here instead.
    if(p.type==='pawn'){
      const _dir=p.color==='white'?-1:1;
      if(r+_dir===row&&Math.abs(c-col)===1)return true;
      continue;
    }
    if(canMoveTo({board},r,c,row,col))return true;
  }
  return false;
}

// v1.0.4 Rev27 (Kimi stats.html P0 fix): Return true if the moving side's king
// is NOT attacked in the post-move state. Used by applySANMove to reject
// pseudo-legal moves that leave the king in check (pinned pieces, illegal
// king moves, etc.). Uses the same canMoveTo() pseudo-legal check on the
// OPPONENT's pieces — this is sufficient because if no opponent piece can
// pseudo-legally attack the king square, the king is definitely safe.
function _isKingSafe(state,defenderColor){
  if(!state)return false;
  const kingPos=defenderColor==='white'?state.wk:state.bk;
  if(!kingPos)return true; // No king on board (rare FEN setup) — assume safe
  const attackerColor=OPP_COLOR[defenderColor];
  for(let r=0;r<8;r++){
    for(let c=0;c<8;c++){
      const p=state.board[r][c];
      if(p&&p.color===attackerColor){
        if(canMoveTo(state,r,c,kingPos.row,kingPos.col))return false;
      }
    }
  }
  return true;
}

function canMoveTo(state,fromR,fromC,toR,toC){
  // Simplified — just check pseudo-legal moves
  const p=state.board[fromR][fromC];
  if(!p)return false;
  const dr=toR-fromR,dc=toC-fromC;
  if(p.type==='pawn'){
    const dir=p.color==='white'?-1:1;
    const startRow=p.color==='white'?6:1;
    if(dc===0&&dr===dir&&!state.board[toR][toC])return true;
    if(dc===0&&dr===2*dir&&fromR===startRow&&!state.board[toR][toC]&&!state.board[fromR+dir][fromC])return true;
    if(Math.abs(dc)===1&&dr===dir&&state.board[toR][toC]&&state.board[toR][toC].color!==p.color)return true;
    // v1.0.4 Rev29 FIX (CRITICAL): En passant capture support.
    // When the destination is EMPTY but matches the en passant target square,
    // and the moving pawn is on the correct diagonal, this is a valid en
    // passant capture. Without this branch, the stats.html simplified SAN
    // parser rejected ALL en passant moves (e.g. "gxf6" after "f5"), causing
    // a cascade failure: side-to-move desync → every subsequent move rejected
    // → PGN appeared "broken" with only the first ~98 moves parsed.
    if(Math.abs(dc)===1&&dr===dir&&!state.board[toR][toC]&&
       state.enPassantTarget&&state.enPassantTarget.row===toR&&state.enPassantTarget.col===toC){
      return true;
    }
    return false;
  }
  if(p.type==='knight'){
    if(!((Math.abs(dr)===2&&Math.abs(dc)===1)||(Math.abs(dr)===1&&Math.abs(dc)===2)))return false;
    const dest=state.board[toR][toC];
    return !dest||dest.color!==p.color;
  }
  if(p.type==='king'){
    if(!(Math.abs(dr)<=1&&Math.abs(dc)<=1&&(dr!==0||dc!==0)))return false;
    const dest=state.board[toR][toC];
    return !dest||dest.color!==p.color;
  }
  // Sliding pieces
  const dirs=[];
  if(p.type==='rook'||p.type==='queen'){dirs.push([-1,0],[1,0],[0,-1],[0,1]);}
  if(p.type==='bishop'||p.type==='queen'){dirs.push([-1,-1],[-1,1],[1,-1],[1,1]);}
  for(const [ddr,ddc] of dirs){
    let nr=fromR+ddr,nc=fromC+ddc;
    while(nr>=0&&nr<8&&nc>=0&&nc<8){
      if(nr===toR&&nc===toC){
        const dest=state.board[toR][toC];
        return !dest||dest.color!==p.color;
      }
      if(state.board[nr][nc])break;
      nr+=ddr;nc+=ddc;
    }
  }
  return false;
}

function executeMove(state,move,notation){
  const newState={board:state.board.map(r=>r.map(c=>c?{...c}:null)),currentTurn:OPP_COLOR[state.currentTurn],castlingRights:{...state.castlingRights},enPassantTarget:null,halfMoveClock:state.halfMoveClock+1,fullMoveNumber:state.fullMoveNumber,wk:state.wk?{...state.wk}:null,bk:state.bk?{...state.bk}:null};
  const piece=newState.board[move.from.row][move.from.col];
  if(!piece)return null;
  // v1.0.6 FIX: Detect castling BEFORE moving the king. In Chess960, the
  // rook's source may be the king's destination (e.g. rook on g1, king
  // castles kingside to g1). Save the rook before the king overwrites it.
  // v1.0.9 PHASE 52 CRITICAL FIX: the previous detection
  //   `piece.type==='king' && (move.to.col===6 || move.to.col===2)`
  //   marked ANY king move to col 6/2 as castling — including normal king
  //   moves (e.g. Kf1-g1, Kg7-g6) and king captures (Kxg1). This caused:
  //   (1) the captured piece to be treated as the "castling rook" and
  //       repositioned (silently losing the capture);
  //   (2) the actual rook on h1/a1 to be illegally displaced;
  //   (3) board-state corruption that manifested as extra pieces / extra
  //       kings on the stats board.
  //   Fix: only treat as castling when ALL of the following hold:
  //     - piece is a king
  //     - king is on its home row (row 7 for white, row 0 for black)
  //     - destination is col 6 (kingside) or col 2 (queenside)
  //     - the king traveled the castling distance (>=2 cols for standard
  //       chess; >=1 col for Chess960 — Chess960 allows 1-col king moves
  //       when castling, but only if castling rights are present)
  //     - destination square is empty (castling never captures)
  //     - castling right for that side is present (in the LOCAL state,
  //       not a global)
  let _isCastling=false,_kingside=false,_rookFrom=-1,_rookTo=-1,_savedRook=null;
  // v1.1.2 PHASE 71 (bug fix): Chess960 0-distance castling.
  // When an SP-ID has the king already on its castling target (e.g. king on
  // g1, kingside rook on h1), the O-O SAN applies and the king "stays put"
  // while the rook moves. The previous code rejected this case via
  // `_dist>=_minDist` (0 < 1) AND via `_destValid` (the king itself occupies
  // the destination, not a rook), causing the king to be nulled by the
  // unconditional `newState.board[to]=piece; newState.board[from]=null;`
  // below. We now detect the 0-distance case explicitly and treat it as
  // castling when the castling right is present, then skip the king move
  // (only the rook moves). Mirrors the v1.0.7 PHASE 17 fix in the main
  // app's game-logic.js makeMv/makeMvInPlace.
  let _isZeroDistKingCastle=false;
  if(piece.type==='king'&&move.from.row===move.to.row){
    const _homeRow=piece.color==='white'?7:0;
    if(move.from.row===_homeRow&&(move.to.col===6||move.to.col===2)){
      const _cr=state.castlingRights||{};
      const _dist=Math.abs(move.to.col-move.from.col);
      // v1.2.4 round-124 (B7-01): an EXPLICIT identity from the main app wins.
      //   N02 lets the player choose a plain Kg1 in Chess960 even when the
      //   castling right is present, so coordinates + rights alone would move
      //   the h1 rook for an ordinary king step.
      const _explicitCastle=(typeof move.isCastling==='boolean')?move.isCastling:null;
      // Standard chess: king always moves exactly 2 cols to castle.
      // Chess960: king may move 1-5 cols; require >=1 + castling right present.
      // For standard chess (dist===2), the castling-right check is still
      // applied as a safety guard (a 2-col king move without castling
      // rights is illegal anyway, so this won't reject legal castles).
      const _is960=(typeof gameVariant!=='undefined'&&gameVariant==='chess960');
      // v1.2.4 round-125: an EXPLICIT isCastling:true with a valid castling right must
      //   not fall back to a plain king move just because the PGN carries no
      //   [Variant "Chess960"] tag — in those layouts the king travels 1 or 0 files.
      const _shortOK=(_is960||_explicitCastle===true);
      const _minDist=_shortOK?1:2;
      const _rightKey=piece.color==='white'?(move.to.col===6?'whiteKingside':'whiteQueenside'):(move.to.col===6?'blackKingside':'blackQueenside');
      // v1.1.2 PHASE 71: 0-distance king castling (king already on target).
      // Only valid in Chess960 AND when the castling right for that side is
      // present. Bypasses _destValid because the king itself is at the
      // destination (the king stays put; only the rook moves).
      if(_shortOK&&_dist===0&&_cr[_rightKey]){
        _isZeroDistKingCastle=true;
      }
      // v1.1.0 Phase 55 FIX: Find the participating rook FIRST, then check
      //   destination validity. In Chess960, the king's destination square
      //   may be occupied by the participating rook (e.g. SP-ID with king on
      //   d1 and queenside rook on c1: O-O-O puts the king on c1 and the
      //   rook on d1 — the rook's source IS the king's destination). The
      //   previous `_destEmpty` check rejected this case, causing the king
      //   to "capture" its own rook and silently lose it from the board.
      //   Now we allow the destination to contain the participating rook.
      if(_explicitCastle!==false&&(_isZeroDistKingCastle||(_dist>=_minDist&&_cr[_rightKey]))){
        // v1.2.4 round-144: FIDE forbids castling while the king is in check. The
        //   post-move check cannot catch the in-place case -- the rook that moves can
        //   block the checking line, so the RESULT looks legal (r5KR w H + 1. O-O was
        //   accepted). Scan the king's start square on the PRE-move board, before any
        //   piece is moved; without the a1 rook the same castle still succeeds.
        // v1.2.4 round-152 (R20): also check every square the king PASSES THROUGH.
        //   FIDE/Chess960 rule: the king may not move through attacked squares.
        const _atkColor=OPP_COLOR[piece.color];
        if(_sqAttacked(state.board,move.from.row,move.from.col,_atkColor))return null;
        const _fromC=move.from.col,_toC=move.to.col;
        const _pathMin=Math.min(_fromC,_toC),_pathMax=Math.max(_fromC,_toC);
        for(let _pc=_pathMin+1;_pc<_pathMax;_pc++){
          if(_sqAttacked(state.board,move.from.row,_pc,_atkColor))return null;
        }
        _kingside=move.to.col===6;
        _rookTo=_kingside?5:3;
        // Find the participating rook on the ORIGINAL board (state, not newState).
        // v1.2.4 round-124 (B4-04): a Shredder-FEN designates WHICH rook castles.
        //   Verify and take that rook first — the inward scans below pick the
        //   outermost rook, which is the WRONG one when two rooks share the side
        //   (4KR1R w F + 1. O-O lost a white rook from the stats board).
        const _desig=(_cr&&typeof _cr[_rightKey+'RookFile']==='number')?_cr[_rightKey+'RookFile']:null;
        const _desigRook=(_desig!==null&&state.board[move.from.row]&&state.board[move.from.row][_desig]&&state.board[move.from.row][_desig].type==='rook'&&state.board[move.from.row][_desig].color===piece.color)?state.board[move.from.row][_desig]:null;
        if(_desigRook){_rookFrom=_desig;}
        else if(_kingside){
          for(let c=7;c>move.from.col;c--){if(state.board[move.from.row][c]&&state.board[move.from.row][c].type==='rook'&&state.board[move.from.row][c].color===piece.color){_rookFrom=c;break;}}
        }else{
          for(let c=0;c<move.from.col;c++){if(state.board[move.from.row][c]&&state.board[move.from.row][c].type==='rook'&&state.board[move.from.row][c].color===piece.color){_rookFrom=c;break;}}
        }
        if(_rookFrom<0){
          // Fallback: standard chess positions (rook on h1/a1)
          _rookFrom=_kingside?7:0;
        }
        // v1.2.4 round-154 (B09/N73/N74): FIDE/Chess960 forbids ANY piece between the
        //   king and its target — only the castling king and rook may stand on the
        //   crossed squares (the destination is checked by _destValid below). Without
        //   this, "1K1N3R w H" accepted O-O straight through the d1 knight.
        for(let _kc=_pathMin+1;_kc<_pathMax;_kc++){
          const _kp=state.board[move.from.row][_kc];
          if(_kp&&!(_kc===_rookFrom&&_kp.type==='rook'&&_kp.color===piece.color))return null;
        }
        if(_isZeroDistKingCastle){
          // 0-distance: king stays put, only the rook moves. The destination
          // holds the king itself, which is valid for this case.
          // v1.2.4 round-134: the ROOK's path and destination must still be free of unrelated
          //   pieces — writing _rookTo used to overwrite whatever stood there (e.g. a bishop on
          //   f1) and the page accepted the resulting position.
          let _rookBlocked=false;
          for(let _c=Math.min(_rookFrom,_rookTo);_c<=Math.max(_rookFrom,_rookTo);_c++){
            if(_c===_rookFrom)continue;
            const _p=state.board[move.from.row][_c];
            if(_p&&!(_p.type==='king'&&_p.color===piece.color))_rookBlocked=true;
          }
          if(_rookBlocked)return null;
          _isCastling=true;
          _savedRook=newState.board[move.from.row][_rookFrom];
        }else{
          // Destination is valid if empty OR contains the participating rook
          // (which will be moved to _rookTo as part of the castle). This is
          // the Chess960 case where rookFrom === king's destination.
          const _destPiece=state.board[move.to.row][move.to.col];
          const _destValid=!_destPiece||(_rookFrom===move.to.col&&_destPiece.type==='rook'&&_destPiece.color===piece.color);
          if(_destValid){
            // v1.2.4 round-136: same guard as the zero-distance branch — the rook's path and
            //   _rookTo must be free of unrelated pieces, or writing _rookTo overwrote one
            //   (e.g. a bishop still on f1) and the page accepted the corrupted position.
            let _rookBlocked=false;
            for(let _c=Math.min(_rookFrom,_rookTo);_c<=Math.max(_rookFrom,_rookTo);_c++){
              if(_c===_rookFrom)continue;
              const _p=state.board[move.from.row][_c];
              if(_p&&!(_p.type==='king'&&_p.color===piece.color))_rookBlocked=true;
            }
            if(_rookBlocked)return null;
            _isCastling=true;
            // Save the rook from the NEW board (which is a clone of state, not yet mutated).
            _savedRook=newState.board[move.from.row][_rookFrom];
          }
        }
      }
      // v1.2.4 round-132: an EXPLICIT castling request that failed validation must NOT fall
      //   through to a plain king move — that would mutate the board with the wrong move.
      if(_explicitCastle===true&&!_isCastling)return null;
    }
  }
  let captured=_isCastling?null:newState.board[move.to.row][move.to.col];
  // v1.0.4 Rev29 FIX: En passant capture — when a pawn moves diagonally to an
  // EMPTY square that matches state.enPassantTarget, the captured pawn is on
  // the same row as the moving pawn (move.from.row) and same column as the
  // destination (move.to.col). We must remove it from the board and set
  // `captured` so downstream logic (halfMoveClock, SAN building) knows a
  // capture occurred.
  if(!captured&&piece.type==='pawn'&&move.to.col!==move.from.col&&
     state.enPassantTarget&&state.enPassantTarget.row===move.to.row&&state.enPassantTarget.col===move.to.col){
    const epPawnRow=move.from.row;
    const epPawnCol=move.to.col;
    captured=newState.board[epPawnRow][epPawnCol];
    newState.board[epPawnRow][epPawnCol]=null;
  }
  // v1.1.2 PHASE 71 (bug fix): For Chess960 0-distance castling (king already
  // on its castling target square), from===to. The unconditional
  // `newState.board[to]=piece; newState.board[from]=null;` would null the
  // king's own square after the self-copy, removing the king from the board.
  // Skip the king move entirely in this case — only the rook moves (handled
  // in the king-block below).
  if(_isZeroDistKingCastle){
    // King stays put; do not touch newState.board[from/to].
  }else{
    newState.board[move.to.row][move.to.col]=piece;
    newState.board[move.from.row][move.from.col]=null;
  }
  if(move.promotion&&!_isZeroDistKingCastle)newState.board[move.to.row][move.to.col]={type:move.promotion,color:piece.color};
  if(piece.type==='king'){
    if(piece.color==='white')newState.wk={row:move.to.row,col:move.to.col};
    else newState.bk={row:move.to.row,col:move.to.col};
    // v1.0.6 FIX: Castling rook move — use _savedRook (saved before king move).
    // Place rook at destination, clear rook source (only if different from
    // king destination, since the king already occupies that square).
    if(_isCastling&&_savedRook&&_rookFrom>=0){
      newState.board[move.from.row][_rookTo]=_savedRook;
      // v1.1.0 Phase 55 FIX: Don't clear the rook source if it's the king's
      // destination (the king is now there) OR the rook's destination (the
      // rook stays in place — happens in Chess960 when the rook's home square
      // IS its castling destination, e.g. rook on f1 castling kingside to f1).
      if(_rookFrom!==move.to.col&&_rookFrom!==_rookTo){
        newState.board[move.from.row][_rookFrom]=null;
      }
    }
  }
  if(piece.type==='pawn'){
    newState.halfMoveClock=0;
    if(Math.abs(move.to.row-move.from.row)===2){
      newState.enPassantTarget={row:(move.to.row+move.from.row)/2,col:move.from.col};
    }
  }
  if(captured)newState.halfMoveClock=0;
  if(piece.color==='black')newState.fullMoveNumber++;
  // v1.0.9 PHASE 52 robustness: clear castling rights when the king or a
  // rook moves, or when a rook is captured. Without this, downstream
  // buildSAN/state serialization could emit stale castling-rights markers
  // (KQkq) for a state where castling is no longer legal. This mirrors the
  // main app's game-logic.js makeMv/makeMvInPlace behavior (which clears
  // rights via findCastlingRooks). The check uses the ORIGINAL board's
  // source-square column (move.from.col for the moving piece, move.to.col
  // for the captured piece) so it works even when the rook has already moved
  // away in newState.
  if(piece.type==='king'){
    if(piece.color==='white'){newState.castlingRights.whiteKingside=false;newState.castlingRights.whiteQueenside=false;newState.castlingRights.whiteKingsideRookFile=null;newState.castlingRights.whiteQueensideRookFile=null;}
    else{newState.castlingRights.blackKingside=false;newState.castlingRights.blackQueenside=false;newState.castlingRights.blackKingsideRookFile=null;newState.castlingRights.blackQueensideRookFile=null;}
  }
  if(piece.type==='rook'){
    const _hr=piece.color==='white'?7:0;
    if(move.from.row===_hr){
      // v1.2.4 round-189: the DESIGNATED rook file wins; the a/h corner check
      //   is only the fallback when none was recorded (null/undefined), same
      //   precedence as the captured-rook branch below and the main app's
      //   findCastlingRooks. Previously the unconditional 0/7 clear dropped a
      //   Chess960 right (e.g. right F on f1) when a DIFFERENT rook on h1
      //   moved, making stats.html disagree with the main page and export a
      //   FEN without the still-legal castling right.
      const _pf=piece.color==='white'?'white':'black';
      const _kf=newState.castlingRights[_pf+'KingsideRookFile'];
      const _qf=newState.castlingRights[_pf+'QueensideRookFile'];
      if(_kf!=null){if(move.from.col===_kf){newState.castlingRights[_pf+'Kingside']=false;newState.castlingRights[_pf+'KingsideRookFile']=null;}}
      else if(move.from.col===7)newState.castlingRights[_pf+'Kingside']=false;
      if(_qf!=null){if(move.from.col===_qf){newState.castlingRights[_pf+'Queenside']=false;newState.castlingRights[_pf+'QueensideRookFile']=null;}}
      else if(move.from.col===0)newState.castlingRights[_pf+'Queenside']=false;
    }
  }
  if(captured&&captured.type==='rook'){
    const _hr=captured.color==='white'?7:0;
    if(move.to.row===_hr){
      const _cf=captured.color==='white'?'white':'black';
      const _kf=newState.castlingRights[_cf+'KingsideRookFile'];
      const _qf=newState.castlingRights[_cf+'QueensideRookFile'];
      // v1.2.4 round-103 (T-09): the DESIGNATED rook file wins; the a/h corner
      //   check is only the fallback for when no file was recorded (null). The
      //   old code cleared the right whenever ANY rook on a1/h1 was captured,
      //   even when the designated castling rook sat elsewhere (rights F with
      //   the rook on f1 and a different rook on h1) — the stats page then
      //   exported a FEN claiming a castling right it could not perform. This
      //   mirrors the moved-rook branch above, which already used the
      //   designated file only.
      if(_kf!=null){if(move.to.col===_kf){newState.castlingRights[_cf+'Kingside']=false;newState.castlingRights[_cf+'KingsideRookFile']=null;}}
      else if(move.to.col===7)newState.castlingRights[_cf+'Kingside']=false;
      if(_qf!=null){if(move.to.col===_qf){newState.castlingRights[_cf+'Queenside']=false;newState.castlingRights[_cf+'QueensideRookFile']=null;}}
      else if(move.to.col===0)newState.castlingRights[_cf+'Queenside']=false;
    }
  }
  // Build notation if not provided
  if(!notation){
    notation=buildSAN(state,move,newState,captured);
  }
  return {notation,from:move.from,to:move.to,piece,captured,postState:newState};
}

function buildSAN(state,move,newState,captured){
  const piece=state.board[move.from.row][move.from.col];
  if(!piece)return move.to.col+''+move.to.row;
  let n='';
  // v1.1.0 Phase 54 rev22: Chess960 castling SAN — detect castling the same
  //   way executeMove does (king on home row, moves to col 6 or 2, >=1 col
  //   distance for Chess960 or ==2 for standard, castling right present).
  //   The old check `Math.abs(move.to.col-move.from.col)===2` missed
  //   Chess960 castling where the king moves only 1 col (e.g. king on f1
  //   castles kingside to g1).
  // v1.1.0 Phase 55 FIX: Mirror the executeMove fix — find the participating
  //   rook FIRST, then allow the destination to contain it (Chess960 case
  //   where rookFrom === king's destination). The previous `_destEmpty`
  //   check caused buildSAN to emit a plain king move (e.g. "Kc1") instead
  //   of "O-O-O" when the rook was on the king's destination square.
  if(piece.type==='king'&&move.from.row===move.to.row){
    const _homeRow=piece.color==='white'?7:0;
    if(move.from.row===_homeRow&&(move.to.col===6||move.to.col===2)){
      const _cr=state.castlingRights||{};
      const _dist=Math.abs(move.to.col-move.from.col);
      // v1.2.4 round-124 (B7-01): same explicit-identity rule as executeMove —
      //   a plain Kg1 must never be notated O-O.
      const _explicitCastle=(typeof move.isCastling==='boolean')?move.isCastling:null;
      const _is960=(typeof gameVariant!=='undefined'&&gameVariant==='chess960');
      const _minDist=_is960?1:2;
      const _rightKey=piece.color==='white'?(move.to.col===6?'whiteKingside':'whiteQueenside'):(move.to.col===6?'blackKingside':'blackQueenside');
      // v1.1.2 PHASE 71: Chess960 0-distance castling (king already on target).
      // Accept this case when the castling right is present — the king stays
      // put, only the rook moves. Without this, buildSAN would emit a plain
      // king move (e.g. "Kg1") instead of "O-O" for Chess960 SP-IDs where
      // the king starts on g1.
      const _isZeroDist=_is960&&_dist===0&&_cr[_rightKey];
      if(_explicitCastle!==false&&(_isZeroDist||(_dist>=_minDist&&_cr[_rightKey]))){
        // Find the participating rook to validate destination
        const _kingside=move.to.col===6;
        let _rookFrom=-1;
        // v1.2.4 round-124 (B4-04): a Shredder-FEN designates WHICH rook castles.
        //   Verify and take that rook first — the inward scans below pick the
        //   outermost rook, which is the WRONG one when two rooks share the side
        //   (4KR1R w F + 1. O-O lost a white rook from the stats board).
        const _desig=(_cr&&typeof _cr[_rightKey+'RookFile']==='number')?_cr[_rightKey+'RookFile']:null;
        const _desigRook=(_desig!==null&&state.board[move.from.row]&&state.board[move.from.row][_desig]&&state.board[move.from.row][_desig].type==='rook'&&state.board[move.from.row][_desig].color===piece.color)?state.board[move.from.row][_desig]:null;
        if(_desigRook){_rookFrom=_desig;}
        else if(_kingside){
          for(let c=7;c>move.from.col;c--){if(state.board[move.from.row][c]&&state.board[move.from.row][c].type==='rook'&&state.board[move.from.row][c].color===piece.color){_rookFrom=c;break;}}
        }else{
          for(let c=0;c<move.from.col;c++){if(state.board[move.from.row][c]&&state.board[move.from.row][c].type==='rook'&&state.board[move.from.row][c].color===piece.color){_rookFrom=c;break;}}
        }
        if(_rookFrom<0)_rookFrom=_kingside?7:0;
        if(_isZeroDist){
          // 0-distance: king stays put. Valid as castling.
          return move.to.col===6?'O-O':'O-O-O';
        }
        const _destPiece=state.board[move.to.row][move.to.col];
        const _destValid=!_destPiece||(_rookFrom===move.to.col&&_destPiece.type==='rook'&&_destPiece.color===piece.color);
        if(_destValid){
          return move.to.col===6?'O-O':'O-O-O';
        }
      }
    }
  }
  if(piece.type!=='pawn'){
    n+=piece.type==='knight'?'N':piece.type[0].toUpperCase();
    // v1.2.3 round-48 (BUG-16): PGN-standard SAN disambiguation, ported from
    //   the main app's moveAlg (game-logic.js): find all OTHER same-type,
    //   same-color pieces that can LEGALLY reach the same target square.
    //   - if no rival shares the moving piece's file  → file qualifier (Nbd2)
    //   - else if no rival shares the rank            → rank qualifier (N1d2)
    //   - else                                        → both (Qa1b2)
    //   Kings are skipped (one per side — never ambiguous).
    if(piece.type!=='king'){
      let numSameTarget=0,numSameFile=0,numSameRow=0;
      for(let r=0;r<8;r++)for(let c=0;c<8;c++){
        if(r===move.from.row&&c===move.from.col)continue;
        const p2=state.board[r][c];
        if(!p2||p2.type!==piece.type||p2.color!==piece.color)continue;
        if(!canMoveTo(state,r,c,move.to.row,move.to.col))continue;
        // King-safety of the rival's move: in-place simulate on the pre-move
        //   board, verify the moving side's king is not left in check, revert.
        //   Done manually (not via executeMove) to avoid the recursive
        //   executeMove→buildSAN→executeMove loop (mirrors the in-place
        //   simulation style of the checkmate detection below).
        const savedDest=state.board[move.to.row][move.to.col];
        state.board[move.to.row][move.to.col]=p2;
        state.board[r][c]=null;
        const kPos=piece.color==='white'?state.wk:state.bk;
        let safe=true;
        if(kPos){
          const atk=OPP_COLOR[piece.color];
          for(let ar=0;ar<8&&safe;ar++)for(let ac=0;ac<8&&safe;ac++){
            const ap=state.board[ar][ac];
            if(ap&&ap.color===atk&&canMoveTo(state,ar,ac,kPos.row,kPos.col))safe=false;
          }
        }
        state.board[r][c]=p2;
        state.board[move.to.row][move.to.col]=savedDest;
        if(safe){
          numSameTarget++;
          if(c===move.from.col)numSameFile++;
          if(r===move.from.row)numSameRow++;
        }
      }
      if(numSameTarget>0){
        if(numSameFile===0)n+=String.fromCharCode(97+move.from.col);
        else if(numSameRow===0)n+=(8-move.from.row);
        else n+=String.fromCharCode(97+move.from.col)+(8-move.from.row);
      }
    }
  }
  if(captured){
    if(piece.type==='pawn')n+=String.fromCharCode(97+move.from.col);
    n+='x';
  }
  n+=String.fromCharCode(97+move.to.col)+(8-move.to.row);
  if(move.promotion)n+='='+move.promotion[0].toUpperCase();
  // v1.0.2 FIX: Add check/checkmate suffixes
  // v1.0.4 Rev31 CLEANUP: removed dead `oppKing` variable (was always null,
  // never read — leftover from an abandoned check-detection approach).
  const opp=OPP_COLOR[piece.color];
  // Check if opponent is in check after this move
  let isCheck=false;
  if(newState.wk||newState.bk){
    const oKing=opp==='white'?newState.wk:newState.bk;
    if(oKing){
      // Simple check detection: can any piece of the moving side attack the opp king?
      for(let r=0;r<8&&!isCheck;r++){
        for(let c=0;c<8&&!isCheck;c++){
          const p=newState.board[r][c];
          if(p&&p.color===piece.color){
            if(canMoveTo(newState,r,c,oKing.row,oKing.col)){
              isCheck=true;
            }
          }
        }
      }
    }
  }
  if(isCheck){
    // v1.0.4 Rev29: Detect checkmate by checking if the opponent has ANY
    // legal move. We use a lightweight in-place simulation (mutate, check,
    // revert) to avoid the recursive executeMove→buildSAN→executeMove loop
    // that caused stack overflow. Without this, the stats page never shows
    // '#' for mate, producing "Qa2+" instead of "Qa2#" — a regression vs
    // the main app.
    let hasLegalMove=false;
    const oppKingPos=opp==='white'?newState.wk:newState.bk;
    for(let r=0;r<8&&!hasLegalMove;r++){
      for(let c=0;c<8&&!hasLegalMove;c++){
        const oppP=newState.board[r][c];
        if(!oppP||oppP.color!==opp)continue;
        for(let tr=0;tr<8&&!hasLegalMove;tr++){
          for(let tc=0;tc<8&&!hasLegalMove;tc++){
            if(r===tr&&c===tc)continue;
            if(!canMoveTo(newState,r,c,tr,tc))continue;
            // In-place simulate: move piece, check king safety, revert.
            const savedDest=newState.board[tr][tc];
            // En passant: if pawn moves diagonally to empty ep target, also remove the captured pawn
            let epCapturedPawn=null,epCapturedRow=-1,epCapturedCol=-1;
            if(oppP.type==='pawn'&&tc!==c&&!savedDest&&newState.enPassantTarget&&newState.enPassantTarget.row===tr&&newState.enPassantTarget.col===tc){
              epCapturedRow=r;epCapturedCol=tc;
              epCapturedPawn=newState.board[epCapturedRow][epCapturedCol];
              newState.board[epCapturedRow][epCapturedCol]=null;
            }
            // Handle promotion (replace piece type if pawn reaches last rank)
            const savedPiece=newState.board[r][c];
            newState.board[tr][tc]=oppP;
            newState.board[r][c]=null;
            // Update king position if king moved
            let kingMoved=false;
            if(oppP.type==='king'){
              if(opp==='white'){newState.wk={row:tr,col:tc};kingMoved=true;}
              else {newState.bk={row:tr,col:tc};kingMoved=true;}
            }
            // Check king safety (use updated king pos)
            const kingPos=oppP.type==='king'?{row:tr,col:tc}:oppKingPos;
            let safe=false;
            if(kingPos){
              safe=true;
              outer:for(let ar=0;ar<8;ar++){
                for(let ac=0;ac<8;ac++){
                  const ap=newState.board[ar][ac];
                  if(ap&&ap.color!==opp){
                    if(canMoveTo(newState,ar,ac,kingPos.row,kingPos.col)){safe=false;break outer;}
                  }
                }
              }
            }
            // Revert
            newState.board[r][c]=savedPiece;
            newState.board[tr][tc]=savedDest;
            if(epCapturedPawn)newState.board[epCapturedRow][epCapturedCol]=epCapturedPawn;
            if(kingMoved){
              if(opp==='white')newState.wk={row:r,col:c};
              else newState.bk={row:r,col:c};
            }
            if(safe)hasLegalMove=true;
          }
        }
      }
    }
    n+=hasLegalMove?'+':'#';
  }
  return n;
}

// Calculate material balance
function calcMaterial(board){
  let w=0,b=0;
  for(let r=0;r<8;r++)for(let c=0;c<8;c++){
    const p=board[r][c];
    if(p){const v=PIECE_VALUE[p.type];if(p.color==='white')w+=v;else b+=v;}
  }
  return w-b;
}

// v1.2.4 round-100 (T-34): Shredder-FEN (X-FEN) castling rights.
//   Mirrors chess.src/chess960.js:toShredderCastling() and
//   chess.src/ai-bridge.js:_needsShredderFEN(). The stats page used to
//   ALWAYS emit the standard "KQkq" letters, so a Chess960 game showed an
//   ambiguous (and factually wrong) castling field in the FEN panel while
//   the main app showed the rook's source-file letter.
//
//   Why the standard letters are wrong off the home square: "K" means
//   "White may castle kingside with the rook on h1" and "Q" means "queen-
//   side with the rook on a1". In Chess960 the king and the castling rook
//   sit on arbitrary files, so the only lossless notation is the Shredder/
//   X-FEN file letter (A-H for White, a-h for Black).
//
//   The detection rule and the letter order are copied verbatim from the
//   main app so BOTH pages emit the SAME string for the SAME position
//   (main app: generateFEN() -> isChess960Active() || _needsShredderFEN(s)
//   -> toShredderCastling(cr, board)).
function _statsNeedsShredderFEN(s){
  if(!s||!s.board||!s.castlingRights)return false;
  const cr=s.castlingRights;
  if(!cr.whiteKingside&&!cr.whiteQueenside&&!cr.blackKingside&&!cr.blackQueenside)return false;
  // v1.2.4 round-103 (T-16): a RECORDED designated rook file that is not the
  //   a/h corner cannot be expressed in plain KQkq — Shredder letters are
  //   required. The corner checks below only look at a1/h1, so a right whose
  //   rook sits on f1 was reported as NOT needing Shredder and the exported FEN
  //   emitted "K" (pointing at the h1 rook) instead of "F"; re-importing that
  //   FEN moved the right onto h1.
  if(cr.whiteKingside&&cr.whiteKingsideRookFile!=null&&cr.whiteKingsideRookFile!==7)return true;
  if(cr.whiteQueenside&&cr.whiteQueensideRookFile!=null&&cr.whiteQueensideRookFile!==0)return true;
  if(cr.blackKingside&&cr.blackKingsideRookFile!=null&&cr.blackKingsideRookFile!==7)return true;
  if(cr.blackQueenside&&cr.blackQueensideRookFile!=null&&cr.blackQueensideRookFile!==0)return true;
  if(cr.whiteKingside){
    const wr=s.board[7]?s.board[7][7]:null;
    if(!wr||wr.type!=='rook'||wr.color!=='white')return true;
  }
  if(cr.whiteQueenside){
    const wr=s.board[7]?s.board[7][0]:null;
    if(!wr||wr.type!=='rook'||wr.color!=='white')return true;
  }
  if(cr.blackKingside){
    const br=s.board[0]?s.board[0][7]:null;
    if(!br||br.type!=='rook'||br.color!=='black')return true;
  }
  if(cr.blackQueenside){
    const br=s.board[0]?s.board[0][0]:null;
    if(!br||br.type!=='rook'||br.color!=='black')return true;
  }
  // Per-COLOUR gating (main app round-21): the king-position signal is
  //   checked only for a side that STILL HOLDS a castling right — otherwise
  //   a position where one side kept its rights while the OTHER king
  //   wandered would be mislabelled as Chess960.
  if((cr.whiteKingside||cr.whiteQueenside)&&s.wk&&(s.wk.row!==7||s.wk.col!==4))return true;
  if((cr.blackKingside||cr.blackQueenside)&&s.bk&&(s.bk.row!==0||s.bk.col!==4))return true;
  return false;
}
// Mirror of chess.src/chess960.js:toShredderCastling(cr, board).
//   - A side's castling rook is the CLOSEST same-colour rook on the relevant
//     side of the king (kingside = first rook to the right of the king,
//     queenside = closest rook to the left).
//   - The letters are sorted a->h regardless of colour (X-FEN spec); White
//     comes before Black on a tie.
//   - The main app's round-20 fix is kept: when the rights carry a DESIGNATED
//     rook file and that rook is still on the board, THAT file is emitted
//     (keeps the exact X-FEN letters on round-trip).
//   - Returns '-' when no right is set or the required rook cannot be found.
function _statsToShredderCastling(cr,board){
  if(!cr||!board||!board[7]||!board[0])return '-';
  let wKing=null,bKing=null;
  const wRooks=[],bRooks=[];
  for(let c=0;c<8;c++){
    if(board[7][c]&&board[7][c].type==='king'&&board[7][c].color==='white')wKing=c;
    if(board[7][c]&&board[7][c].type==='rook'&&board[7][c].color==='white')wRooks.push(c);
    if(board[0][c]&&board[0][c].type==='king'&&board[0][c].color==='black')bKing=c;
    if(board[0][c]&&board[0][c].type==='rook'&&board[0][c].color==='black')bRooks.push(c);
  }
  const _rookOn=(row,f,co)=>{const p=board[row]&&board[row][f];return !!(p&&p.type==='rook'&&p.color===co);};
  const pairs=[];
  if(wKing!==null){
    if(cr.whiteKingside){
      let f=null;
      if(cr.whiteKingsideRookFile!=null&&_rookOn(7,cr.whiteKingsideRookFile,'white'))f=cr.whiteKingsideRookFile;
      else{for(const c of wRooks){if(c>wKing){f=c;break;}}}
      if(f!=null)pairs.push({file:f,isWhite:true});
    }
    if(cr.whiteQueenside){
      let f=null;
      if(cr.whiteQueensideRookFile!=null&&_rookOn(7,cr.whiteQueensideRookFile,'white'))f=cr.whiteQueensideRookFile;
      else{let best=-1;for(const c of wRooks){if(c<wKing&&c>best)best=c;}if(best>=0)f=best;}
      if(f!=null)pairs.push({file:f,isWhite:true});
    }
  }
  if(bKing!==null){
    if(cr.blackKingside){
      let f=null;
      if(cr.blackKingsideRookFile!=null&&_rookOn(0,cr.blackKingsideRookFile,'black'))f=cr.blackKingsideRookFile;
      else{for(const c of bRooks){if(c>bKing){f=c;break;}}}
      if(f!=null)pairs.push({file:f,isWhite:false});
    }
    if(cr.blackQueenside){
      let f=null;
      if(cr.blackQueensideRookFile!=null&&_rookOn(0,cr.blackQueensideRookFile,'black'))f=cr.blackQueensideRookFile;
      else{let best=-1;for(const c of bRooks){if(c<bKing&&c>best)best=c;}if(best>=0)f=best;}
      if(f!=null)pairs.push({file:f,isWhite:false});
    }
  }
  if(pairs.length===0)return '-';
  pairs.sort((a,b)=>a.file-b.file||(a.isWhite?0:1)-(b.isWhite?0:1));
  let str='';
  for(const p of pairs)str+=String.fromCodePoint((p.isWhite?65:97)+p.file);
  return str;
}
// v1.0.3: Generate FEN string from a game state.
//   Board placement (rank 8 → rank 1, '/'-separated), side to move,
//   castling rights, en passant target, halfmove clock, fullmove number.
//   Mirrors generateFEN() in chess.src/game-logic.js (GPL v3, DroidFish-derived).
//   NOTE: stats.html's state object is structurally compatible (see initState()
//   and executeMove above) — same field names as the main app.
function stateToFEN(state){
  if(!state||!state.board)return '';
  let fen='';
  // Board placement: rank 8 (row 0) first, down to rank 1 (row 7)
  for(let r=0;r<8;r++){
    let empty=0;
    for(let c=0;c<8;c++){
      const p=state.board[r][c];
      if(!p){empty++;continue;}
      if(empty>0){fen+=empty;empty=0;}
      const letter=p.type==='knight'?'n':p.type[0];
      fen+=p.color==='white'?letter.toUpperCase():letter.toLowerCase();
    }
    if(empty>0)fen+=empty;
    if(r<7)fen+='/';
  }
  // Side to move
  fen+=' '+(state.currentTurn==='white'?'w':'b');
  // Castling rights
  // v1.2.4 round-100 (T-34): emit the Shredder-FEN (X-FEN) file letters when
  //   the position is a Chess960 one. "K"/"Q"/"k"/"q" mean "rook on
  //   h1/a1/h8/a8", so they are only meaningful when the king is on e1/e8 AND
  //   the rooks are on the corner squares; anywhere else they are ambiguous.
  //   The trigger mirrors the main app's generateFEN(): explicit Chess960
  //   mode OR a position whose castling rights cannot be expressed with the
  //   standard letters.
  let cr='';
  if(state.castlingRights){
    const _useShredder=(gameVariant==='chess960')||_statsNeedsShredderFEN(state);
    if(_useShredder){
      cr=_statsToShredderCastling(state.castlingRights,state.board);
    }else{
      if(state.castlingRights.whiteKingside)cr+='K';
      if(state.castlingRights.whiteQueenside)cr+='Q';
      if(state.castlingRights.blackKingside)cr+='k';
      if(state.castlingRights.blackQueenside)cr+='q';
    }
  }
  fen+=' '+(cr||'-');
  // En passant target
  if(state.enPassantTarget){
    const sq=String.fromCharCode(97+state.enPassantTarget.col)+(8-state.enPassantTarget.row);
    fen+=' '+sq;
  }else{
    fen+=' -';
  }
  // Halfmove clock
  fen+=' '+(state.halfMoveClock!=null?state.halfMoveClock:0);
  // Fullmove number
  fen+=' '+(state.fullMoveNumber!=null?state.fullMoveNumber:1);
  return fen;
}

// v1.0.3: Extract per-move thinking times from PGN comments.
//   Recognizes TWO PGN time-comment conventions:
//
//   1. Direct "used time" format (v1.0.3 native):
//        {3.2s +0.5 略优}  — the "3.2s" is the actual seconds spent on the move.
//        Also recognizes the earlier em-dash variant {3.2s——...}.
//      No header is needed; each comment directly states the move's used time.
//
//   2. Clock-remaining format (standard PGN, requires [TimeControl] header):
//        [TimeControl "7200+60"]
//        1. d3 {[%clk 02:01:00]} 1... d6 {[%clk 02:00:58]}
//      The header "7200+60" means: each player starts with 7200 seconds of
//      base time, and gains 60 seconds of increment after each move.
//      Each [%clk HH:MM:SS] is the REMAINING clock AFTER the move.
//      To derive used time, we track each player's previous remaining clock
//      (initialized to baseTime) and compute:
//          used = (previousClock + increment) - currentClk
//      For move 1 (White): previousClock = baseTime (7200), increment = 60,
//        currentClk = 02:01:00 (7260s) → used = (7200 + 60) - 7260 = 0s
//        (White thought for <1s, so the +60 increment exactly offset to 7260).
//      For move 1...d6 (Black): previousClock = baseTime (7200), increment = 60,
//        currentClk = 02:00:58 (7258s) → used = (7200 + 60) - 7258 = 2s.
//
//   When [TimeControl] is present and a move has a [%clk] comment, the
//   increment-based calculation is used. When [TimeControl] is absent OR a
//   move has a direct {N.Ns} comment instead, the direct format wins for
//   that move.
//
//   Returns: {usedTimes: [num|null], clkTimes: [num|null], hasTimeControl: bool,
//             baseTime: num|null, increment: num|null}
//   - usedTimes[i] = seconds spent on move i (or null if unknown)
//   - clkTimes[i] = remaining clock after move i (or null)
//   - hasTimeControl = true if a [TimeControl "...+..."] header was found
//   - baseTime / increment = parsed from the header (null if absent)
//   - isBlackToMoveStart = true if the PGN starts with Black to move (detected
//     via FEN "... b ..." header or "1..." move-number prefix)
// v1.0.3: isBlackToMoveStart is detected inside the function (from FEN header
// or "1..." prefix) and used to correctly identify White/Black moves for the
// increment-based clock calculation. For Black-to-move games, move index 0
// is Black's move, so the parity is inverted.

// v1.2.4 round-166 (R-04): unified linear suffix splitter (duplicated in tablebase.js;
//   the two pages share no bundle).
function _splitSanSuffix(s){
  // v1.2.4 round-166 (R-04): exact old splitter semantics, linear from the end.
  //   core:   strip trailing [!?]+ then trailing [+#]+ (old cleanSAN chain)
  //   suffix: trailing [+#]+ after the trailing [!?]+ are stripped (old _tokSuffix)
  //   rawSuffix: trailing [+#]+ on the raw string (old fallback match(/[+#]+$/))
  const len=s.length;
  let nag=len;
  while(nag>0&&(s.charAt(nag-1)==='!'||s.charAt(nag-1)==='?'))nag--;
  let q=nag;
  while(q>0&&(s.charAt(q-1)==='+'||s.charAt(q-1)==='#'))q--;
  let rawStart=len;
  while(rawStart>0&&(s.charAt(rawStart-1)==='+'||s.charAt(rawStart-1)==='#'))rawStart--;
  return {core:s.slice(0,q),suffix:s.slice(q,nag),rawSuffix:s.slice(rawStart),nag:s.slice(nag,len)};
}

// v1.2.4 round-166 (R-01): linear global replacement for the old tag-stripping
//   regex /\[\s*[A-Za-z]\w*\s+(?:"(?:[^"\\]|\\.)*"\s*|\S[^\]\n]*?)\]/g.
//   It removes every match with identical span semantics (quoted branch has no
//   s-flag, so a backslash+line-terminator makes the quoted branch fall back to
//   the unquoted one; unquoted values end at the first ']' before any '\n').
//   Monotonic caches keep malformed input linear.
function _statsStripLegacyTags(text){
  const n=text.length;
  let out='',last=0,i=0;
  let _close=text.indexOf(']'),_closeFrom=0,_nl=text.indexOf('\n'),_nlFrom=0;
  const nextClose=(from)=>{
    if(from<_closeFrom||(_close>=0&&_close<from)){_closeFrom=from;_close=text.indexOf(']',from);}
    return _close;
  };
  const nextNl=(from)=>{
    if(from<_nlFrom||(_nl>=0&&_nl<from)){_nlFrom=from;_nl=text.indexOf('\n',from);}
    return _nl;
  };
  while(i<n){
    const _b=text.indexOf('[',i);
    if(_b<0)break;
    let _j=_b+1;
    while(_j<n&&/\s/.test(text.charAt(_j)))_j++;
    const _ks=_j;
    if(_j<n&&((text.charAt(_j)>='A'&&text.charAt(_j)<='Z')||(text.charAt(_j)>='a'&&text.charAt(_j)<='z'))){_j++;while(_j<n&&/\w/.test(text.charAt(_j)))_j++;}
    let _end=-1;
    // v1.2.4 round-169 (#41): a quoted value may follow the tag name with no whitespace
    //   ([Event"A"]); the compat unquoted form still requires its separator.
    const _sepWs=_j>_ks&&_j<n&&/\s/.test(text.charAt(_j));
    if(_j>_ks&&_j<n&&(_sepWs||text.charAt(_j)==='"')){
      while(_j<n&&/\s/.test(text.charAt(_j)))_j++;
      if(_j<n){
        let _qOk=false;
        if(text.charAt(_j)==='"'){
          let _k=_j+1,_closed=false;
          while(_k<n){
            const _c=text.charAt(_k);
            if(_c==='\\'){
              if(_k+1<n){
                const _nx=text.charAt(_k+1);
                if(_nx==='\n'||_nx==='\r'||_nx==='\u2028'||_nx==='\u2029'){break;}
                _k+=2;continue;
              }
              break;
            }
            if(_c==='"'){_closed=true;_k++;break;}
            _k++;
          }
          if(_closed){
            while(_k<n&&/\s/.test(text.charAt(_k)))_k++;
            if(text.charAt(_k)===']'){_end=_k+1;_qOk=true;}
          }
        }
        if(!_qOk&&_sepWs){
          const _e=nextClose(_j+1);
          if(_e>=0){
            const _nl=nextNl(_j+1);
            if(!(_nl>=0&&_nl<_e))_end=_e+1;
          }
        }
      }
    }
    if(_end>=0){out+=text.slice(last,_b);last=_end;i=_end;continue;}
    i=_b+1;
  }
  return out+text.slice(last);
}
// v1.2.4 round-172 (security audit, medium): linear replacement for the
//   /(\d+(?:\.\d+)?)s/ regex used by extractMoveTimes(). The regex is quadratic on a
//   long digit run without a trailing 's' (every start position rescans the run), so
//   a crafted PGN comment could block the WebView main thread. This scanner returns
//   the same first-match string as the regex without backtracking: a match starts at
//   a digit run (all start positions inside one run share its end and outcome),
//   optionally continues with ".<digits>", and must be followed by 's'.
function _firstSecondsMarker(text){
  const n=text.length;
  let i=0;
  while(i<n){
    const c=text.charCodeAt(i);
    if(c>=48&&c<=57){
      let dEnd=i+1;
      while(dEnd<n){
        const d=text.charCodeAt(dEnd);
        if(d<48||d>57)break;
        dEnd++;
      }
      if(dEnd<n&&text.charCodeAt(dEnd)===115){ // 's'
        return text.slice(i,dEnd);
      }
      if(dEnd+1<n&&text.charCodeAt(dEnd)===46){ // '.'
        const f=text.charCodeAt(dEnd+1);
        if(f>=48&&f<=57){
          let fEnd=dEnd+2;
          while(fEnd<n&&text.charCodeAt(fEnd)>=48&&text.charCodeAt(fEnd)<=57)fEnd++;
          if(fEnd<n&&text.charCodeAt(fEnd)===115){
            return text.slice(i,fEnd);
          }
        }
      }
      // This run failed. Positions inside the run share the same outcome; the next
      // candidate is the run after the separator (if any), handled by the outer loop.
      i=dEnd;
      continue;
    }
    i++;
  }
  return null;
}
function extractMoveTimes(pgnText){
  if(!pgnText)return {usedTimes:[],clkTimes:[],hasTimeControl:false,baseTime:null,increment:null,isBlackToMoveStart:false};
  let text=pgnText.replace(/\r\n/g,'\n').replace(/\r/g,'\n');
  // round-100 (T-33): the time-comment extractor is part of the PARSE layer
  //   too, so it must ignore PGN escape lines (PGN standard 8.2.5) exactly
  //   like parsePGN does — otherwise a '{[%%emt 99.0]}' inside an escape
  //   line fabricates a thinking time and shifts every later time entry.
  //   Same first-column rule as the render layer.
  text=text.replace(/^%[^\n]*\n?/gm,'');
  // v1.0.3: Detect Black-to-move start for correct White/Black identification
  // in the increment-based clock calculation.
  let isBlackToMoveStart=false;
  // v1.2.4 round-162 (N14): parsePGN accepts UNQUOTED [FEN ...] headers too — the
  //   quoted-only match here gave a Black-to-move start with an unquoted FEN a different
  //   side than the game replay. Same value semantics as the header scanner (quoted with
  //   \" escapes, or the unquoted text up to ']').
  const fenValRaw=_statsFindFenHeader(text);
  const fenMatch=fenValRaw!==null;
  if(fenMatch){
    const fenVal=fenValRaw.trim();
    const fenParts=fenVal.split(/\s+/);
    if(fenParts.length>=2&&fenParts[1]==='b')isBlackToMoveStart=true;
  }
  // v1.2.4 round-160 (N28): same FEN precedence as parsePGN.
  if(!isBlackToMoveStart&&!fenMatch){
    // Check if movetext starts with "N..." (Black's move first)
    // v1.2.3 round-18 (bug fix): use the v1.0.9 PHASE 52 tag-format regex
    //   (same as parsePGN at lines 696/711). The old `/^\[.*\]$/gm` only
    //   stripped headers occupying an ENTIRE line — for single-line PGN the
    //   headers survived and broke this Black-to-move detection.
    // v1.2.4 round-166 (R-01): linear stripper (same span semantics as the old regex).
    let mtCheck=_statsStripLegacyTags(text).trim();
    // v1.2.4 round-126: same rule as parsePGN — `1 ...` counts as Black to move.
    const firstNumMatch=_statsStripLeadingComments(mtCheck).match(/^(\d+\s*\.+)/);
    if(firstNumMatch&&firstNumMatch[1].includes('...'))isBlackToMoveStart=true;
  }
  // --- Parse [TimeControl "BASE+INC"] header (or "BASE" with no increment) ---
  //   Examples: "7200+60", "1800", "300+5", "40/7200" (moves-per-time, treated as no increment here)
  // v1.2.4 round-189: read the tag from the opening header section only; the
  //   old whole-text regex accepted [TimeControl "..."] inside a { } / ; comment
  //   or variation and could hijack the real clock header.
  let baseTime=null,increment=0,hasTimeControl=false;
  const _tcValue=_statsFindHeaderValue(text,'TimeControl');
  const tcMatch=_tcValue!==null?[null,_tcValue]:null;
  if(tcMatch){
    const tc=tcMatch[1].trim();
    // Standard format: "BASE+INC" where both are integers (seconds).
    // Some PGNs use "40/7200" (40 moves in 7200s) — we extract the base time
    // from after the slash and treat increment as 0.
    const incMatch=tc.match(/^(\d+)\+(\d+)$/);
    const noIncMatch=tc.match(/^(\d+)$/);
    const movesPerTimeMatch=tc.match(/^\d+\/(\d+)$/);
    if(incMatch){
      baseTime=Number.parseInt(incMatch[1]);
      increment=Number.parseInt(incMatch[2]);
      hasTimeControl=true;
    }else if(noIncMatch){
      baseTime=Number.parseInt(noIncMatch[1]);
      increment=0;
      hasTimeControl=true;
    }else if(movesPerTimeMatch){
      baseTime=Number.parseInt(movesPerTimeMatch[1]);
      increment=0;
      hasTimeControl=true;
    }
    // Other formats ("?", "SD/nn", "ourn") leave hasTimeControl=false
    // — we'll fall back to direct {Ns} parsing only.
  }
  // --- Walk the movetext (headers stripped) and collect per-move times ---
  // Remove header tags [...] so they don't interfere with the movetext walk.
  // v1.2.3 round-18 (bug fix): use the v1.0.9 PHASE 52 tag-format regex
  //   (same as parsePGN at lines 696/711). The old `/^\[.*\]$/gm` required
  //   headers to occupy an ENTIRE line; for single-line PGN the [FEN] header
  //   survived and its board coordinates (e.g. "b1") were mis-tokenized as
  //   pawn moves — shifting every subsequent time entry by one slot and
  //   swapping the White/Black attribution.
  // v1.2.4 round-166 (R-01): linear stripper (same span semantics as the old regex).
  let moveText=_statsStripLegacyTags(text);
  const usedTimes=[];
  const clkTimes=[];
  let i=0;
  // v1.2.3 round-48 (PERF-1): sticky ('y') regexes anchored via lastIndex=i
  //   replace moveText.substring(i).match(/^.../) — identical matches (sticky
  //   anchors at lastIndex, exactly like ^ anchors the substring) without
  //   constructing an O(n) substring per token (O(n²) total on long PGNs).
  const sanRe=/([KQRBN][a-h]?[1-8]?x?[a-h][1-8][+#]?=?[QRBN]?|O-O(?:-O)?|0-0(?:-0)?|[a-h]x?[a-h][1-8](?:=[QRBN])?[+#]?|[a-h][1-8][+#]?)/y;
  const moveNumRe=/(\d+\s*\.+)/y; // v1.2.4 round-154 (C05): same shape as parsePGN's "1 ."/"1 ..."; round-167: parsePGN splits tokens on whitespace, so a newline between the number and its dots is still a move number
  const numOnlyRe=/\d+/y; // v1.2.4 round-169 (#45): parsePGN skips a bare digit token (no following dots) without a SAN slot
  // v1.2.4 round-171 (#51): a result token needs a right boundary so "1-0x" / "0-1f"
  //   style fragments do not stop the clock scan; `*` keeps no boundary (a glued e5* is a result).
  const resultRe=/(1-0|0-1|1\/2-1\/2)(?!\w)|\*/y;
  // Track each player's PREVIOUS remaining clock, for increment-based used-time
  // calculation. Initialized to baseTime when the first [%clk] is seen.
  // (We lazy-init so that PGNs without [TimeControl] don't fabricate times.)
  let prevClkWhite=null,prevClkBlack=null;
  let clkInitialized=false;
  let _lastTimeSlot=-1,_afterResult=false;
  function initClkIfNeeded(){
    if(!clkInitialized&&hasTimeControl&&baseTime!=null){
      prevClkWhite=baseTime;
      prevClkBlack=baseTime;
      clkInitialized=true;
    }
  }
  while(i<moveText.length){
    const ch=moveText[i];
    if(/\s/.test(ch)){i++;continue;}
    // Comment block {...}
    if(ch==='{'){
      let end=moveText.indexOf('}',i);
      if(end<0)end=moveText.length-1;
      const comment=moveText.substring(i+1,end);
      // Direct used-time format: "<number>s" (e.g. "3.2s", "0.5s", "12s").
      // This is the v1.0.3 native format. We match the FIRST <number>s in the
      // comment — but NOT "D22" (no 's' suffix) or "0:05:30" (no 's' suffix).
      // v1.2.4 round-172: linear scanner (same first-match result as the old regex).
      const timeMarker=_firstSecondsMarker(comment);
      // Clock-remaining format: [%clk HH:MM:SS]
      // v1.2.3 round-38 (SonarCloud S6353): use \d instead of [0-9] (concise form).
      // v1.2.3 round-45 (PR53 R8, S8786): (?:\.\d+)? removes the \d+\d* shared
      //   prefix — no polynomial backtracking even on adversarial input.
      const clkMatch=comment.match(/\[%clk\s+(\d+):(\d+):(\d+(?:\.\d+)?)\]/);
      // v1.0.4 ROUND-5 REV16: Elapsed move time format: [%emt H:MM:SS]
      const emtMatch=comment.match(/\[%emt\s+(\d+):(\d+):(\d+(?:\.\d+)?)\]/);
      // The comment belongs to the move that JUST HAPPENED — i.e., the
      // previous mainline move. So we attach it to usedTimes[len-1].
      // If no mainline move yet, attach to index 0 (initial position comment).
      // v1.2.4 round-166 (B14): a comment has no owner before the first move
      //   or after the result token; such times are discarded, never fabricated.
      if(_afterResult||_lastTimeSlot<0){i=end+1;continue;}
      const targetIdx=_lastTimeSlot;
      // Determine which color made this move (for increment-based calc).
      // v1.0.3: For Black-to-move-start games, move index 0 is Black's,
      // so the parity is inverted.
      const isWhite=isBlackToMoveStart?(targetIdx%2===1):(targetIdx%2===0);
      if(clkMatch){
        const h=Number.parseInt(clkMatch[1]),m=Number.parseInt(clkMatch[2]),s=Number.parseFloat(clkMatch[3]);
        const totalSec=h*3600+m*60+s;
        if(!Number.isNaN(totalSec)){
          if(clkTimes[targetIdx]==null)clkTimes[targetIdx]=totalSec;
          // If we have a TimeControl header, derive used time via increment:
          //   used = (previousClock + increment) - currentClk
          // The "previousClock" is the player's clock BEFORE this move (i.e.,
          // their remaining time after their previous move, or baseTime for
          // their first move). After this move they gain `increment` seconds,
          // so the relationship is: currentClk = previousClock - used + increment
          // → used = previousClock + increment - currentClk.
          if(hasTimeControl&&baseTime!=null){
            initClkIfNeeded();
            const prevClk=isWhite?prevClkWhite:prevClkBlack;
            if(prevClk!=null){
              const used=prevClk+increment-totalSec;
              // Only set if the direct {Ns} format hasn't already filled this slot
              // (direct format takes precedence — it's more authoritative).
              if(usedTimes[targetIdx]==null){
                // Clamp to >= 0 (a negative used time would indicate data corruption
                // or a clock that went up — shouldn't happen in valid PGN).
                usedTimes[targetIdx]=Math.max(0,used);
              }
            }
            // Update the player's previous-clock for their NEXT move.
            if(isWhite)prevClkWhite=totalSec;else prevClkBlack=totalSec;
          }
        }
      }
      if(timeMarker!==null){
        // v1.2.3 round-37 (SonarCloud S7773): Number.parseFloat is preferred
        //   over the global parseFloat (clearer lexical scope, no implicit
        //   global). Behavior is identical.
        const sec=Number.parseFloat(timeMarker);
        if(!Number.isNaN(sec)){
          usedTimes[targetIdx]=sec;
        }
      }
      // v1.0.4 ROUND-5 REV16: [%emt] — elapsed move time (untimed games)
      if(emtMatch){
        const eh=Number.parseInt(emtMatch[1]),em=Number.parseInt(emtMatch[2]),es=Number.parseFloat(emtMatch[3]);
        const totalSec=eh*3600+em*60+es;
        if(!Number.isNaN(totalSec)&&usedTimes[targetIdx]==null)usedTimes[targetIdx]=totalSec;
      }
      i=end+1;
      continue;
    }
    // Semicolon comment (rest of line)
    if(ch===';'){
      let end=moveText.indexOf('\n',i);
      if(end<0)end=moveText.length;
      i=end;
      continue;
    }
    // Variation block (...) — skip entirely for mainline time tracking.
    // v1.2.4 round-152 (B13): skip comment boundaries BEFORE counting brackets,
    //   so a `)` inside {...} or ;... cannot close the variation early.
    if(ch==='('){
      let depth=1,j=i+1;
      while(j<moveText.length&&depth>0){
        if(moveText[j]==='{'){
          let cEnd=moveText.indexOf('}',j);
          j=(cEnd<0?moveText.length:cEnd+1);continue;
        }
        if(moveText[j]===';'||(moveText[j]==='%'&&(j===0||moveText[j-1]==='\n'))){
          let lEnd=moveText.indexOf('\n',j);
          j=(lEnd<0?moveText.length:lEnd);continue;
        }
        if(moveText[j]==='(')depth++;
        if(moveText[j]===')')depth--;
        j++;
      }
      i=j;
      continue;
    }
    // NAG ($1, $2, ...)
    if(ch==='$'){
      let j=i+1;
      while(j<moveText.length&&/\d/.test(moveText[j]))j++;
      i=j;
      continue;
    }
    // Move number (1. or 1...)
    moveNumRe.lastIndex=i;
    const numM=moveNumRe.exec(moveText);
    if(numM){
      i+=numM[0].length;
      continue;
    }
    // Result marker
    resultRe.lastIndex=i;
    const resM=resultRe.exec(moveText);
    if(resM){
      _afterResult=true;
      i+=resM[0].length;
      continue;
    }
    // v1.2.4 round-169 (#45): a standalone number token (no dots) is skipped by
    //   parsePGN's tokenizer without consuming a SAN slot — keep the alignment.
    numOnlyRe.lastIndex=i;
    const numOnly=numOnlyRe.exec(moveText);
    if(numOnly){
      i+=numOnly[0].length;
      continue;
    }
    // SAN move — push a slot for it
    sanRe.lastIndex=i;
    const sanM=sanRe.exec(moveText);
    if(sanM){
      // Push null initially; the comment that follows will fill it.
      usedTimes.push(null);
      clkTimes.push(null);
      _lastTimeSlot=usedTimes.length-1;
      i+=sanM[0].length;
      // v1.2.4 round-152 (B08): advance to the next delimiter so partial matches
      //   (e.g. long-algebraic e2e4 → e2 + e4) don't create extra slots.
      // v1.2.4 round-169 (#44/#46): '*' ends the token too, so the result branch
      //   marks _afterResult for "e5*" exactly as for "e5 *".
      while(i<moveText.length&&!/[\s{}();*]/.test(moveText[i]))i++;
      continue;
    }
    // Unknown character — skip
    // v1.2.4 round-161 (N23): a standalone `!` / `?` / `!?` annotation marker is NOT a SAN
    //   token — parsePGN's tokenizer strips it and allocates NO token slot for it
    //   (`if(!clean)continue`). The time scan used to push a null slot for it, shifting
    //   every later usedTimes entry by one. Consume the marker run without a slot; a
    //   genuinely rejected SAN still occupies its slot below.
    // v1.2.4 round-171 (#52): '+' / '#' after a SAN token are separate ignored suffixes too
    //   (the SAN branch above already consumed e4+ as part of the move; this branch only sees
    //   detached suffixes like "e4 +!?" where parsePGN allocates no extra slot).
    if(/[+!#?]/.test(ch)){
      let _k=i;
      while(_k<moveText.length&&/[+!#?]/.test(moveText[_k]))_k++;
      i=_k;
      continue;
    }
    // v1.2.4 round-152 (B08): non-SAN tokens still occupy a slot in parsePGN's
    //   token count; advance to the next delimiter and push a null slot to keep
    //   the alignment. Uses the same delimiter set as parsePGN.
    let _j=i+1;
    // v1.2.4 round-169 (#44/#46): a glued '*' is the result token — stop before it.
    while(_j<moveText.length&&!/[\s{}();*]/.test(moveText[_j]))_j++;
    if(_j>i){
      usedTimes.push(null);
      clkTimes.push(null);
      _lastTimeSlot=usedTimes.length-1;
      i=_j;
      continue;
    }
    i++;
  }
  return {usedTimes,clkTimes,hasTimeControl,baseTime,increment,isBlackToMoveStart};
}

// v1.0.3: Format seconds into a human-readable time string.
//   < 60s: "12.3s"
//   < 60min: "3m 25s"
//   >= 60min: "1h 12m 30s"
function formatTime(sec){
  if(sec==null||Number.isNaN(sec))return '—';
  if(sec<60)return sec.toFixed(1)+T('time_sec_short');
  if(sec<3600){
    const m=Math.floor(sec/60);
    const s=Math.floor(sec%60);
    return m+'m '+s+'s';
  }
  const h=Math.floor(sec/3600);
  const m=Math.floor((sec%3600)/60);
  const s=Math.floor(sec%60);
  return h+'h '+m+'m '+s+'s';
}

// Classify move based on eval delta
function classifyMove(evalDelta,isMoverWhite){
  // Round 193 (B-1): align with main _classifyMove (ui.js). Mover-POV symmetric
  // buckets; mate sentinels (±90000) keep their dedicated extreme buckets and
  // _statsPairHasNoCpClass still excludes draw/unconfirmed terminal pairs.
  const moverDelta=isMoverWhite?evalDelta:-evalDelta;
  if(moverDelta>=90000)return {cls:'brilliant',label:T('brilliant')};
  if(moverDelta<=-90000)return {cls:'blunder',label:T('blunder')};
  const ad=Math.abs(moverDelta),isGood=moverDelta>=0;
  if(ad>=300)return isGood?{cls:'brilliant',label:T('brilliant')}:{cls:'blunder',label:T('blunder')};
  if(ad>=150)return isGood?{cls:'great',label:T('great')}:{cls:'mistake',label:T('mistake')};
  if(ad>=50)return isGood?{cls:'good',label:T('good')}:{cls:'inaccuracy',label:T('inaccuracy')};
  return {cls:'book',label:T('book')};
}

// v1.0.3 FIX: Determine which color made the move at index i in the moves array.
//   For a standard White-to-move-start game: i%2===0 → White, i%2===1 → Black.
//   For a Black-to-move-start game (FEN "... b ..." or PGN starts with "1..."):
//   the first move (moves[0]) is Black's, so the parity is INVERTED:
//   i%2===0 → Black, i%2===1 → White.
//   `parsed` is the parsed object from parsePGN() (may be the effective parsed
//   object for a variation selection). `isBlackToMoveStart` is read from it;
//   if absent (old callers), defaults to false (White-to-move).
// v1.2.4 round-124 (T09): parity alone mis-colours every move after a
//   dropped one — parseFromMoveRecords() skips null placeholders, so moves[]
//   is compressed while tokenIdx keeps the record/ply index. Prefer the move's
//   own piece colour; parity stays for callers whose index is NOT a moves[]
//   index (variation moves without `piece`, the unaligned SAN-token time
//   fallback, and any future caller).
function parityIsWhite(i,parsed){
  const blackStart=parsed&&parsed.isBlackToMoveStart;
  return blackStart?(i%2===1):(i%2===0);
}
function _anchorPlyParity(ord){return typeof ord==='number'&&ord>=0?(ord%2===0):true;}
function moverIsWhite(i,parsed){
  const mv=parsed&&parsed.moves&&parsed.moves[i];
  if(mv&&mv.piece&&(mv.piece.color==='white'||mv.piece.color==='black'))return mv.piece.color==='white';
  return parityIsWhite(i,parsed);
}
// v1.2.4 round-124 (T09): the displayed move number must come from the ply
//   index (tokenIdx), not the compressed moves[] index. A Black-to-move game
//   whose record stream starts with a null placeholder has its first real move
//   at tokenIdx 1, hence the offset.
function _statsMoveNumber(parsed,i){
  const moves=parsed&&parsed.moves;
  // v1.2.4 round-124 (B4-05): a variation move carries tokenIdx:-1 — never treat
  //   it as a ply (it produced "第 0 步"). Fall back to the moves[] index, i.e.
  //   the variation's own display order; mainline eval/time indices are untouched.
  const _tok=function(m){return (m&&typeof m.tokenIdx==='number'&&m.tokenIdx>=0)?m.tokenIdx:null;};
  const ply=_tok(moves&&moves[i]);
  // v1.2.4 round-124 (B9-07 / B10-07): first convert to the ply RELATIVE to the first
  //   move — the main-app record stream starts with a black-first placeholder (tokenIdx
  //   1), the standalone PGN does not (tokenIdx 0) — then add the black-first offset
  //   and the FEN start move. A variation move has no tokenIdx: its moves[] index
  //   already IS that relative ply, so the mainline placeholder offset must not be
  //   subtracted from it either ("23... e5 24. e4" must show 23... / 24. on both paths).
  // v1.2.4 round-136: the offset is the PLACEHOLDER count (tokenIdxBase), not the first
  //   successful move's tokenIdx — a rejected SAN token still occupies its ply, so
  //   "1. zzz zzz 2. e4" showed "1." instead of "2.".
  const _base=(parsed&&typeof parsed.tokenIdxBase==='number')?parsed.tokenIdxBase:(_tok(moves&&moves[0])||0);
  // v1.2.4 round-154 (B26): a variation step carries the ply it REPLACES (displayPly)
  //   — its moves[] index is compressed by skipped tokens, so "1. zzz zzz 2. e4 e5 (2... c5)"
  //   numbered c5 as "1..." instead of "2...". tokenIdx stays -1 (eval alignment).
  const _dp=(moves&&moves[i]&&Number.isInteger(moves[i].displayPly))?moves[i].displayPly:null;
  const rel=(ply!==null)?ply-_base:(_dp!==null?_dp:i);
  let startMove=1;
  const fen=parsed&&parsed.startFEN;
  if(fen){const _p=String(fen).trim().split(/\s+/);const _n=Number.parseInt(_p[5],10);if(!Number.isNaN(_n)&&_n>0)startMove=_n;}
  const off=(parsed&&parsed.isBlackToMoveStart)?1:0;
  return startMove+Math.floor((rel+off)/2);
}

// v1.2.4 round-113 (R-06): evalData is indexed by the ORIGINAL moveRecords
// token. Its entry t is reviewStep t+1; entry t-1 is the preceding position.
// parseFromMoveRecords() drops a Black-to-move null placeholder from moves[],
// but preserves the authoritative tokenIdx. Never substitute the compressed
// moves[] index for that token when consuming engine evaluations.
function _statsMoveTokenIdx(parsed,i){
  const move=parsed&&parsed.moves&&parsed.moves[i];
  return move&&Number.isInteger(move.tokenIdx)&&move.tokenIdx>=0?move.tokenIdx:i;
}
function _statsMoveEvalPair(parsed,evalData,i){
  if(!parsed||!Array.isArray(evalData)||!parsed.moves||!parsed.moves[i])return null;
  const tokenIdx=_statsMoveTokenIdx(parsed,i);
  if(tokenIdx>=evalData.length)return null;
  return {
    moveIdx:i,tokenIdx:tokenIdx,
    before:tokenIdx>0?(evalData[tokenIdx-1]||null):null,
    after:evalData[tokenIdx]||null
  };
}
function _statsEvalDataForMoves(parsed,evalData){
  if(!parsed||!Array.isArray(parsed.moves)||!Array.isArray(evalData))return [];
  const aligned=new Array(parsed.moves.length);
  for(let i=0;i<parsed.moves.length;i++){
    const pair=_statsMoveEvalPair(parsed,evalData,i);
    aligned[i]=pair?pair.after:null;
  }
  return aligned;
}
function _statsEvalPrefixForMoves(moves,evalData){
  if(!Array.isArray(evalData))return null;
  if(!Array.isArray(moves)||moves.length===0)return [];
  const last=moves[moves.length-1];
  const tokenIdx=last&&Number.isInteger(last.tokenIdx)&&last.tokenIdx>=0?last.tokenIdx:moves.length-1;
  return evalData.slice(0,Math.min(evalData.length,tokenIdx+1));
}
function _statsEvalIsMate(e){
  return !!(e&&Number.isFinite(e.eval)&&(e.mate||Math.abs(e.eval)>=90000));
}
function _statsEvalWhiteValue(e){
  if(!e||!Number.isFinite(e.eval))return null;
  // v1.2.4 round-120 (R120-17): an ANNOUNCED mate ({eval:99999,mate:1}) and the
  //   DELIVERED mate ({eval:99999,mate:0}) are the same outcome for quality
  //   accounting, but they mapped to 90000 and 99999 — a fabricated 9999-point
  //   jump between two identical results. Both now collapse to the same mate
  //   value (still above the 90000 classification threshold); the DISPLAY labels
  //   stay distinct, they come from _statsEvalLabel() and are untouched.
  if(e.mate)return e.mate>0?99999:-99999;
  if(Math.abs(e.eval)>=90000)return e.eval>0?99999:-99999;
  return Math.trunc(e.eval);
}
// v1.2.4 round-124 (B7-02): a terminal entry (stalemate / draw) is not an
//   ordinary score — the handoff now carries kind/result so the stats page can
//   exclude it instead of inventing a cp swing the review page never shows.
function _statsEvalIsTerminal(e){return !!(e&&e.kind==='terminal');}
// v1.2.4 round-124 (B10-08): a DRAW terminal carries no cp score — the main app keeps
//   classificationDeltaCp null for it and shows ½–½, so the stats page must neither
//   classify it nor print a numeric 0.00 for it.
function _statsEvalIsDrawTerminal(e){return !!(e&&e.kind==='terminal'&&e.result==='1/2-1/2');}
// v1.2.4 round-155 (N41/N42): a decisive result the board did not confirm as mate
//   (resignation / timeout) is shown as 1-0 / 0-1 and never classified or ranked.
function _statsEvalIsUnconfirmedResult(e){
  return !!(e&&_statsEvalIsTerminal(e)&&(e.result==='1-0'||e.result==='0-1')&&e.mateConfirmed!==true);
}
function _statsPairHasNoCpClass(pair){
  // v1.2.4 round-125: EVERY terminal draw is excluded — a mate chance that was played
  //   into a stalemate must not be re-admitted as a mistake or a key turning point.
  return !!(pair&&(_statsEvalIsDrawTerminal(pair.after)||_statsEvalIsUnconfirmedResult(pair.after)));
}
function _statsEvalOrdinaryDelta(pair){
  if(!pair||!pair.before||!pair.after||_statsEvalIsMate(pair.before)||_statsEvalIsMate(pair.after))return null;
  if(_statsEvalIsTerminal(pair.before)||_statsEvalIsTerminal(pair.after))return null;
  const before=_statsEvalWhiteValue(pair.before),after=_statsEvalWhiteValue(pair.after);
  return before===null||after===null?null:after-before;
}
function _statsEvalLabel(e){
  if(!e||!Number.isFinite(e.eval))return '—';
  if(_statsEvalIsDrawTerminal(e))return '½–½';
  if(_statsEvalIsTerminal(e)){
    if(e.result==='1-0')return e.mateConfirmed===true?'#+':'1-0';
    if(e.result==='0-1')return e.mateConfirmed===true?'#-':'0-1';
  }
  const md=Number.isFinite(e.mate)?Math.trunc(e.mate):0;
  if(md!==0)return (md>0?'#+':'#-')+Math.abs(md);
  if(Math.abs(e.eval)>=90000)return e.eval>0?'#+':'#-';
  const cp=Math.trunc(e.eval),raw=cp/100;
  return (cp>0?'+':cp<0?'−':'')+Math.abs(raw).toFixed(2);
}
// v1.0.3 FIX: Build the move-number display string for move index i.
//   For White-to-move-start: move 1 = White (i=0 → "1."), move 1 = Black (i=1 → "1...")
//   For Black-to-move-start: move 1 = Black (i=0 → "1..."), move 1 = White (i=1 → "1.")
//   Returns "N." for White moves, "N..." for Black moves.
function moveNumDisplay(i,parsed){
  const moveNum=_statsMoveNumber(parsed,i);
  return moverIsWhite(i,parsed)?(moveNum+'.'):(moveNum+'...');
}

// Calculate accuracy from CPL (Chess.com-style formula)
function calcAccuracy(avgCPL){
  if(avgCPL==null||Number.isNaN(avgCPL))return null;
  const acc=103.1668*Math.exp(-0.04354*avgCPL);
  return Math.max(0,Math.min(100,acc)).toFixed(1);
}

// v1.0.7 PHASE 19 (redundancy cleanup): Removed dead functions renderPGN() and
// renderMoveNotation() — they were superseded by renderPGNText() in v1.0.3 but
// never deleted. renderMoveNotation was a no-op stub ("return result" with no
// transformation). Verified: no caller exists in the codebase.

// v1.2.4 round-188: player-perspective summary for the current/selected
// position. The numeric label stays White-POV; emoji and wording describe the
// side named in _payload.playerColor. The shared evaluation-report module owns
// the sign flip and bucket thresholds (also used by the main page).
let _statsViewColor=null;
function _statsPlayerViewColor(){
  if(_statsViewColor==='white'||_statsViewColor==='black')return _statsViewColor;
  return (_payload&&_payload.playerColor)==='black'?'black':'white';
}
function _statsToggleViewColor(){
  _statsViewColor=(_statsPlayerViewColor()==='black')?'white':'black';
  render();
}
function _statsEscAttrDq(s){
  const src=String(s==null?'':s);
  const map={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'};
  let out='';
  for(let i=0;i<src.length;i++){const c=src.charAt(i);out+=(map[c]||c);}
  return out;
}
function _statsViewToggleBtnHtml(playerColor){
  const isW=playerColor!=='black';
  const lbl=isW?T('view_white'):T('view_black');
  const nextHint=T('toggle_pov_hint');
  return '<button type="button" class="btn" data-view-color-toggle="1" aria-pressed="'+(!isW?'true':'false')+'" title="'+_escFEN(nextHint)+'" style="font-size:.7rem;padding:3px 8px;margin-left:auto" onclick="_statsToggleViewColor()">'+_escFEN(lbl)+'</button>';
}
function _statsPlayerEntryRep(e,playerColor){
  if(!e||!Number.isFinite(e.eval))return null;
  if(typeof evalPlayerEntryReport==='function')return evalPlayerEntryReport(e,playerColor);
  if(e.kind==='terminal'||e.result==='1-0'||e.result==='0-1'||e.result==='1/2-1/2'){
    if(e.result!=='1-0'&&e.result!=='0-1')return {emoji:'🤝',descKey:'draw_game',kind:'terminal'};
    const pw=(playerColor==='white')===(e.result==='1-0');
    return {emoji:pw?'🏆':'💀',descKey:pw?'player_win':'player_loss',kind:'terminal'};
  }
  const wv=_statsEvalWhiteValue(e);
  const r=evalPlayerReport(wv,playerColor);
  return r?{emoji:r.emoji,descKey:r.descKey,kind:e.kind||'cp'}:null;
}
function _statsPlayerCardShell(inner,playerColor,extraAttrs,ariaLabel,withToggle){
  return '<div class="section" data-player-eval="1" role="status" '+(extraAttrs||'')+' aria-label="'+_escFEN(ariaLabel)+'">'
    +'<div style="display:flex;align-items:center;gap:8px;margin-bottom:6px"><h2 style="margin:0">'+T('player_eval')+'</h2>'+(withToggle!==false?_statsViewToggleBtnHtml(playerColor):'')+'</div>'
    +inner+'</div>';
}
function _statsPlayerEvalColor(){
  if(typeof _statsPlayerViewColor==='function')return _statsPlayerViewColor();
  if(typeof _statsViewColor!=='undefined'&&(_statsViewColor==='white'||_statsViewColor==='black'))return _statsViewColor;
  return ((_payload&&_payload.playerColor)==='black')?'black':'white';
}
function _statsPlayerEvalToggleHtml(pc,esc){
  const pressed=(pc==='black')?'false':'true';
  const viewLbl=(pc==='black')?T('view_black'):T('view_white');
  return '<button type="button" class="btn" data-view-color-toggle="1" aria-pressed="'+pressed+'" title="'+esc(T('toggle_pov_hint'))+'" style="font-size:.7rem;padding:3px 8px;margin-left:auto" onclick="_statsToggleViewColor()">'+esc(viewLbl)+'</button>';
}
function _statsPlayerEvalCardHtml(lbl,tog,esc,inner,extra,aria){
  return '<div class="section" data-player-eval="1" role="status" '+(extra||'')+' aria-label="'+esc(aria)+'">'
    +'<div style="display:flex;align-items:center;gap:8px;margin-bottom:6px"><h2 style="margin:0">'+esc(lbl)+'</h2>'+tog+'</div>'
    +inner+'</div>';
}
function _statsPlayerEvalBodyHtml(esc,em,tx,wl,wlOuter){
  const wlStr=wlOuter?('('+esc(T('white_eval'))+': '+esc(wl)+')'):('('+esc(wl)+')');
  return '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap"><span style="font-size:1.45rem" aria-hidden="true">'+em+'</span><span style="font-size:1.02rem;font-weight:600">'+esc(tx)+'</span><span style="color:var(--muted)">'+wlStr+'</span></div>';
}
function _statsPlayerEvalReportOf(e,pc){
  if(!e||!Number.isFinite(e.eval))return null;
  if(typeof evalPlayerEntryReport==='function')return evalPlayerEntryReport(e,pc);
  if(e.kind==='terminal'||e.result==='1-0'||e.result==='0-1'||e.result==='1/2-1/2'){
    if(e.result!=='1-0'&&e.result!=='0-1')return {emoji:'🤝',descKey:'draw_game'};
    const pw=(pc==='white')===(e.result==='1-0');
    return {emoji:pw?'🏆':'💀',descKey:pw?'player_win':'player_loss'};
  }
  const r=evalPlayerReport(_statsEvalWhiteValue(e),pc);
  return r?{emoji:r.emoji,descKey:r.descKey}:null;
}
function _statsPlayerEvalSelectionHtml(selection,ctx){
  const lbl=ctx.lbl,esc=ctx.esc;
  if(selection.mode==='initial'){
    const m=T('no_eval_for_position');
    return ctx.card(lbl,'<div class="loading">'+esc(m)+'</div>','data-player-eval-empty="1" data-eval-source="initial"',lbl+': '+m,esc);
  }
  if(selection.mode==='variation'){
    const m=T('no_eval_for_variation');
    return ctx.card(lbl,'<div class="loading" data-no-var-eval="1">'+esc(m)+'</div>','data-player-eval-empty="1" data-eval-source="variation-none"',lbl+': '+m,esc);
  }
  if(selection.mode==='main'){
    const e=selection.entry,r=_statsPlayerEvalReportOf(e,ctx.pc);
    if(r){
      const d=T(r.descKey),wl=_statsEvalLabel(e);
      return ctx.card(lbl,ctx.body(r.emoji,d,wl,false),'data-eval-source="main"',lbl+': '+r.emoji+' '+d+'; '+T('white_eval')+': '+wl,esc);
    }
    const m=T('no_eval_for_position');
    return ctx.card(lbl,'<div class="loading" data-no-pos-eval="1">'+esc(m)+'</div>','data-player-eval-empty="1" data-eval-source="main-none"',lbl+': '+m,esc);
  }
  return null;
}
function _statsPlayerEvalLatestHtml(e,ctx){
  const pc=ctx.pc,lbl=ctx.lbl,esc=ctx.esc;
  let emoji='🔬',desc='',whiteLabel='—';
  if(e.kind==='terminal'){
    if(e.result==='1/2-1/2'){emoji='🤝';desc=T('draw_game');}
    else if(e.result==='1-0'||e.result==='0-1'){
      const playerWins=(pc==='white')===(e.result==='1-0');
      emoji=playerWins?'🏆':'💀';
      desc=T(playerWins?'player_win':'player_loss');
    }else return '';
    whiteLabel=_statsEvalLabel(e);
  }else{
    const report=evalPlayerReport(_statsEvalWhiteValue(e),pc);
    if(!report)return '';
    emoji=report.emoji;
    desc=T(report.descKey);
    whiteLabel=_statsEvalLabel(e);
  }
  return ctx.card(lbl,ctx.body(emoji,desc,whiteLabel,true),'data-eval-source="latest"',lbl+': '+emoji+' '+desc+'; '+T('white_eval')+': '+whiteLabel,esc);
}
function _statsPlayerEvaluationHtml(parsed,evalData,selection){
  // round188 E09-E11 injects _statsPlayerEval* helpers into its minimal VM alongside this function.
  const pc=_statsPlayerEvalColor();
  const esc=typeof _escFEN==='function'?_escFEN:function(s){return String(s==null?'':s);};
  const lbl=String(T('player_eval'));
  const tog=_statsPlayerEvalToggleHtml(pc,esc);
  const ctx={
    pc:pc,lbl:lbl,esc:esc,
    card:function(label,inner,extra,aria,_e){return _statsPlayerEvalCardHtml(label,tog,esc,inner,extra,aria);},
    body:function(em,tx,wl,wlOuter){return _statsPlayerEvalBodyHtml(esc,em,tx,wl,wlOuter);}
  };
  if(selection&&typeof selection==='object'){
    const selHtml=_statsPlayerEvalSelectionHtml(selection,ctx);
    if(selHtml!==null)return selHtml;
  }
  if(!Array.isArray(evalData)||evalData.length===0)return '';
  let e=null;
  for(let i=evalData.length-1;i>=0;i--){if(evalData[i]){e=evalData[i];break;}}
  if(!e)return '';
  return _statsPlayerEvalLatestHtml(e,ctx);
}

// Render statistics
// round-196-hoist-start
function _statsPlayerEvalColor(){
  if(typeof _statsPlayerViewColor==='function')return _statsPlayerViewColor();
  if(typeof _statsViewColor!=='undefined'&&(_statsViewColor==='white'||_statsViewColor==='black'))return _statsViewColor;
  return ((_payload&&_payload.playerColor)==='black')?'black':'white';
}

function _statsPlayerEvalToggleHtml(pc,esc){
  const pressed=(pc==='black')?'false':'true';
  const viewLbl=(pc==='black')?T('view_black'):T('view_white');
  return '<button type="button" class="btn" data-view-color-toggle="1" aria-pressed="'+pressed+'" title="'+esc(T('toggle_pov_hint'))+'" style="font-size:.7rem;padding:3px 8px;margin-left:auto" onclick="_statsToggleViewColor()">'+esc(viewLbl)+'</button>';
}

function _statsPlayerEvalCardHtml(lbl,tog,esc,inner,extra,aria){
  return '<div class="section" data-player-eval="1" role="status" '+(extra||'')+' aria-label="'+esc(aria)+'">'
    +'<div style="display:flex;align-items:center;gap:8px;margin-bottom:6px"><h2 style="margin:0">'+esc(lbl)+'</h2>'+tog+'</div>'
    +inner+'</div>';
}

function _statsPlayerEvalBodyHtml(esc,em,tx,wl,wlOuter){
  const wlStr=wlOuter?('('+esc(T('white_eval'))+': '+esc(wl)+')'):('('+esc(wl)+')');
  return '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap"><span style="font-size:1.45rem" aria-hidden="true">'+em+'</span><span style="font-size:1.02rem;font-weight:600">'+esc(tx)+'</span><span style="color:var(--muted)">'+wlStr+'</span></div>';
}

function _statsPlayerEvalReportOf(e,pc){
  if(!e||!Number.isFinite(e.eval))return null;
  if(typeof evalPlayerEntryReport==='function')return evalPlayerEntryReport(e,pc);
  if(e.kind==='terminal'||e.result==='1-0'||e.result==='0-1'||e.result==='1/2-1/2'){
    if(e.result!=='1-0'&&e.result!=='0-1')return {emoji:'🤝',descKey:'draw_game'};
    const pw=(pc==='white')===(e.result==='1-0');
    return {emoji:pw?'🏆':'💀',descKey:pw?'player_win':'player_loss'};
  }
  const r=evalPlayerReport(_statsEvalWhiteValue(e),pc);
  return r?{emoji:r.emoji,descKey:r.descKey}:null;
}

function _statsPlayerEvalSelectionHtml(selection,ctx){
  const lbl=ctx.lbl,esc=ctx.esc;
  if(selection.mode==='initial'){
    const m=T('no_eval_for_position');
    return ctx.card(lbl,'<div class="loading">'+esc(m)+'</div>','data-player-eval-empty="1" data-eval-source="initial"',lbl+': '+m,esc);
  }
  if(selection.mode==='variation'){
    const m=T('no_eval_for_variation');
    return ctx.card(lbl,'<div class="loading" data-no-var-eval="1">'+esc(m)+'</div>','data-player-eval-empty="1" data-eval-source="variation-none"',lbl+': '+m,esc);
  }
  if(selection.mode==='main'){
    const e=selection.entry,r=_statsPlayerEvalReportOf(e,ctx.pc);
    if(r){
      const d=T(r.descKey),wl=_statsEvalLabel(e);
      return ctx.card(lbl,ctx.body(r.emoji,d,wl,false),'data-eval-source="main"',lbl+': '+r.emoji+' '+d+'; '+T('white_eval')+': '+wl,esc);
    }
    const m=T('no_eval_for_position');
    return ctx.card(lbl,'<div class="loading" data-no-pos-eval="1">'+esc(m)+'</div>','data-player-eval-empty="1" data-eval-source="main-none"',lbl+': '+m,esc);
  }
  return null;
}

function _statsPlayerEvalLatestHtml(e,ctx){
  const pc=ctx.pc,lbl=ctx.lbl,esc=ctx.esc;
  let emoji='🔬',desc='',whiteLabel='—';
  if(e.kind==='terminal'){
    if(e.result==='1/2-1/2'){emoji='🤝';desc=T('draw_game');}
    else if(e.result==='1-0'||e.result==='0-1'){
      const playerWins=(pc==='white')===(e.result==='1-0');
      emoji=playerWins?'🏆':'💀';
      desc=T(playerWins?'player_win':'player_loss');
    }else return '';
    whiteLabel=_statsEvalLabel(e);
  }else{
    const report=evalPlayerReport(_statsEvalWhiteValue(e),pc);
    if(!report)return '';
    emoji=report.emoji;
    desc=T(report.descKey);
    whiteLabel=_statsEvalLabel(e);
  }
  return ctx.card(lbl,ctx.body(emoji,desc,whiteLabel,true),'data-eval-source="latest"',lbl+': '+emoji+' '+desc+'; '+T('white_eval')+': '+whiteLabel,esc);
}

function _statsPlayerEvaluationHtml(parsed,evalData,selection){
  // round188 E09-E11 injects _statsPlayerEval* helpers into its minimal VM alongside this function.
  const pc=_statsPlayerEvalColor();
  const esc=typeof _escFEN==='function'?_escFEN:function(s){return String(s==null?'':s);};
  const lbl=String(T('player_eval'));
  const tog=_statsPlayerEvalToggleHtml(pc,esc);
  const ctx={
    pc:pc,lbl:lbl,esc:esc,
    card:function(label,inner,extra,aria,_e){return _statsPlayerEvalCardHtml(label,tog,esc,inner,extra,aria);},
    body:function(em,tx,wl,wlOuter){return _statsPlayerEvalBodyHtml(esc,em,tx,wl,wlOuter);}
  };
  if(selection&&typeof selection==='object'){
    const selHtml=_statsPlayerEvalSelectionHtml(selection,ctx);
    if(selHtml!==null)return selHtml;
  }
  if(!Array.isArray(evalData)||evalData.length===0)return '';
  let e=null;
  for(let i=evalData.length-1;i>=0;i--){if(evalData[i]){e=evalData[i];break;}}
  if(!e)return '';
  return _statsPlayerEvalLatestHtml(e,ctx);
}

function _rsMetadata(parsed){
  let h='<div class="section"><h2>'+T('metadata')+'</h2><table>';
  const hdrs=parsed.headers||{};
  for(const k of ['Event','Site','Date','Round','White','Black','Result','TimeControl']){
    h+='<tr><th>'+k+'</th><td>'+_escFEN(hdrs[k]||'?')+'</td></tr>';
  }
  h+='</table></div>';
  return h;
}

function _rsRejectedSanNotice(parsed){
  if(!(parsed.rejectedSan&&parsed.rejectedSan.length>0))return '';
  let h='';
  const _rejNames=parsed.rejectedSan.slice(0,5).map(function(r){return (r&&r.san!=null)?r.san:String(r);});
  h+='<div class="section"><div class="loading">'+T('pgn_partial_parse_notice')
        +' ('+parsed.rejectedSan.length+': '+_escFEN(_rejNames.join(', '))
        +(parsed.rejectedSan.length>5?' …':'')+')</div></div>';
  return h;
}

function _rsPositionStats(parsed,moves){
  let h='';
  h+='<div class="section"><h2>'+T('position_stats')+'</h2><div class="stats-grid">';
  h+='<div class="stat-item"><div class="label">'+T('total_moves')+'</div><div class="value">'+moves.length+'</div></div>';
  if(moves.length>0){
      const finalMat=calcMaterial(moves[moves.length-1].state.board);
      h+='<div class="stat-item"><div class="label">'+T('material')+'</div><div class="value">'+(finalMat>0?'+':'')+finalMat+'</div></div>';
    }else if(parsed.initialState){
      // v1.0.3: FEN selected — show material from the initial position
      const initMat=calcMaterial(parsed.initialState.board);
      h+='<div class="stat-item"><div class="label">'+T('material')+'</div><div class="value">'+(initMat>0?'+':'')+initMat+'</div></div>';
    }
  h+='</div></div>';
  return h;
}

function _rsMoveQuality__p0(S,parsed,evalData){
  S.h+='<div class="section"><h2>'+T('move_quality')+'</h2>';
  S.wCPL=[]; S.bCPL=[];
  S.classifications={brilliant:0,great:0,good:0,book:0,inaccuracy:0,mistake:0,blunder:0};
}

function _rsMoveQuality__p1(S,parsed,evalData){
_rsMoveQuality__p1_q0(S,parsed,evalData);
}

function _rsMoveQuality__p1_q0(S,parsed,evalData){
_rsMoveQuality__p1_q0_q0(S,parsed,evalData);
}

function _rsMoveQuality__p1_q0_q0(S,parsed,evalData){
_rsMoveQuality__p1_q0_q0_q0(S,parsed,evalData);
}

function _rsMoveQuality__p1_q0_q0_q0(S,parsed,evalData){
for(let i=0;i<S.moves.length;i++){
        const pair=_statsMoveEvalPair(parsed,evalData,i);
        if(!pair||!pair.before||!pair.after)continue;
        const prevEv=_statsEvalWhiteValue(pair.before);
        const curEv=_statsEvalWhiteValue(pair.after);
        if(prevEv===null||curEv===null)continue;
        // Mate sentinels are used ONLY for internal mover-POV classification.
        // They never enter a CPL average or a displayed numeric cp delta.
        const delta=curEv-prevEv;
        const isWhite=moverIsWhite(i,parsed);
        // v1.2.4 round-124 (B10-08): see _statsPairHasNoCpClass — no classification for a
        //   draw terminal (the main app shows none).
        if(!_statsPairHasNoCpClass(pair)){
          const cls=classifyMove(delta,isWhite);
          S.classifications[cls.cls]++;
        }
        const cpDelta=_statsEvalOrdinaryDelta(pair);
        if(cpDelta===null)continue;
        if(isWhite)S.wCPL.push(Math.max(0,-cpDelta));
        else S.bCPL.push(Math.max(0,cpDelta));
      }
}

function _rsMoveQuality__p2(S,parsed,evalData){
  S.avgW=S.wCPL.length?S.wCPL.reduce((a,b)=>a+b,0)/S.wCPL.length:0;
  S.avgB=S.bCPL.length?S.bCPL.reduce((a,b)=>a+b,0)/S.bCPL.length:0;
  S.h+='<div class="stats-grid">';
  S.h+='<div class="stat-item"><div class="label">'+T('white_accuracy')+'</div><div class="value white">'+(S.wCPL.length?(calcAccuracy(S.avgW)+'%'):'—')+'</div></div>';
  S.h+='<div class="stat-item"><div class="label">'+T('black_accuracy')+'</div><div class="value black">'+(S.bCPL.length?(calcAccuracy(S.avgB)+'%'):'—')+'</div></div>';
  S.h+='<div class="stat-item"><div class="label">'+T('avg_cpl')+' W</div><div class="value">'+S.avgW.toFixed(0)+'</div></div>';
  S.h+='<div class="stat-item"><div class="label">'+T('avg_cpl')+' B</div><div class="value">'+S.avgB.toFixed(0)+'</div></div>';
  S.h+='</div>';
  S.h+='<div style="margin-top:12px">';
  for(const cls of ['brilliant','great','good','book','inaccuracy','mistake','blunder']){
        S.h+='<span class="classification '+cls+'">'+T(cls)+': '+S.classifications[cls]+'</span> ';
      }
  S.h+='</div>';
  S.h+='<div class="mq-pov-note" style="font-size:.72rem;color:var(--muted);margin-top:8px">'+_escFEN(T('mq_pov_note'))+'</div>';
  S.h+='</div>';
}

function _rsMoveQuality(moves,parsed,evalData){
  if(!(evalData&&evalData.some(e=>e)))return '';
  const S={h:'',moves:moves};
    _rsMoveQuality__p0(S,parsed,evalData);
  _rsMoveQuality__p1(S,parsed,evalData);
  _rsMoveQuality__p2(S,parsed,evalData);
  return S.h;
}

function _rsEvalTrend__p0(S,parsed,evalData){
  S.h+='<div class="section"><h2>'+T('eval_trend')+'</h2>';
  S.h+=renderEvalChart(_statsEvalDataForMoves(parsed,evalData));
  S.h+='<div class="stats-trend-player-summary" data-player-report-summary="1" style="font-size:.76rem;color:var(--muted);margin-top:4px">'+_escFEN(T('trend_pov_hint')||'Eval trend (White perspective): positive above 0 = White advantage, negative below 0 = Black advantage')+'</div>';
  S.h+='</div>';
}

function _rsEvalTrend(moves,parsed,evalData){
  if(!(evalData&&evalData.some(e=>e)))return '';
  const S={h:'',moves:moves};
    _rsEvalTrend__p0(S,parsed,evalData);
  return S.h;
}

function _rsMaterialBalance__p0(S){
  S.h+='<div class="section"><h2>'+T('material_balance')+'</h2>';
  S.h+=renderMaterialChart(S.moves);
  S.h+='</div>';
}

function _rsMaterialBalance(moves){
  if(!(moves.length>0))return '';
  const S={h:'',moves:moves};
    _rsMaterialBalance__p0(S);
  return S.h;
}

function _rsPieceActivity__p0(S,parsed){
  S.h+='<div class="section"><h2>'+(T('piece_activity')||'Piece Activity')+'</h2>';
  S.pieceMoves={white:{pawn:0,knight:0,bishop:0,rook:0,queen:0,king:0},
                        black:{pawn:0,knight:0,bishop:0,rook:0,queen:0,king:0}};
  S.captures={white:0,black:0};
  S.checks=0; S.checkmates=0; S.castles={white:0,black:0}; S.promotions=0;
}

function _rsPieceActivity__p1(S,parsed){
_rsPieceActivity__p1_q0(S,parsed);
}

function _rsPieceActivity__p1_q0(S,parsed){
_rsPieceActivity__p1_q0_q0(S,parsed);
}

function _rsPieceActivity__p1_q0_q0(S,parsed){
_rsPieceActivity__p1_q0_q0_q0(S,parsed);
}

function _rsPieceActivity__p1_q0_q0_q0(S,parsed){
for(let i=0;i<S.moves.length;i++){
        const m=S.moves[i];
        if(m.piece&&S.pieceMoves[m.piece.color]){
          S.pieceMoves[m.piece.color][m.piece.type]++;
        }
        if(m.captured){
          if(moverIsWhite(i,parsed))S.captures.white++;else S.captures.black++;
        }
        // R-24: SAN '#' is also a check. Count it in the overall check total
        // while retaining a separate checkmate total for the visible breakdown.
        if(m.notation&&(m.notation.includes('+')||m.notation.includes('#')))S.checks++;
        if(m.notation&&m.notation.includes('#'))S.checkmates++;
        if(m.notation&&(m.notation.includes('O-O')||m.notation.includes('0-0'))){
          if(moverIsWhite(i,parsed))S.castles.white++;else S.castles.black++;
        }
        if(m.notation&&m.notation.includes('='))S.promotions++;
      }
}

function _rsPieceActivity__p2(S,parsed){
  S.h+='<div class="stats-grid">';
  S.h+='<div class="stat-item"><div class="label">'+(T('captures')||'Captures')+'</div><div class="value">'+(S.captures.white+S.captures.black)+'</div></div>';
  S.h+='<div class="stat-item"><div class="label">'+(T('checks')||'Checks')+'</div><div class="value">'+S.checks+'</div></div>';
  S.h+='<div class="stat-item"><div class="label">'+(T('checkmates')||'Checkmates')+'</div><div class="value">'+S.checkmates+'</div></div>';
  S.h+='<div class="stat-item"><div class="label">'+(T('castles')||'Castles')+'</div><div class="value">'+(S.castles.white+S.castles.black)+'</div></div>';
  S.h+='<div class="stat-item"><div class="label">'+(T('promotions')||'Promotions')+'</div><div class="value">'+S.promotions+'</div></div>';
  S.h+='</div>';
  S.h+='<table style="margin-top:10px"><tr><th>'+(T('piece_type')||'Piece')+'</th><th>'+(T('white')||'White')+'</th><th>'+(T('black')||'Black')+'</th><th>'+(T('total')||'Total')+'</th></tr>';
}

function _rsPieceActivity__p3(S,parsed){
  S.pieceNames={pawn:(T('pawn')||'Pawn'),knight:(T('knight')||'Knight'),bishop:(T('bishop')||'Bishop'),rook:(T('rook')||'Rook'),queen:(T('queen')||'Queen'),king:(T('king')||'King')};
  for(const pt of ['pawn','knight','bishop','rook','queen','king']){
        const w=S.pieceMoves.white[pt],b=S.pieceMoves.black[pt];
        S.h+='<tr><td>'+S.pieceNames[pt]+'</td><td>'+w+'</td><td>'+b+'</td><td>'+(w+b)+'</td></tr>';
      }
  S.h+='</table>';
  S.h+='</div>';
}

function _rsPieceActivity(moves,parsed){
  if(!(moves.length>0))return '';
  const S={h:'',moves:moves};
    _rsPieceActivity__p0(S,parsed);
  _rsPieceActivity__p1(S,parsed);
  _rsPieceActivity__p2(S,parsed);
  _rsPieceActivity__p3(S,parsed);
  return S.h;
}

function _rsOpeningRepertoire__p0(S,parsed,evalData){
  S.h+='<div class="section"><h2>'+(T('opening_repertoire')||'Opening Repertoire')+'</h2>';
  S.openingPlies=Math.min(8,S.moves.length);
  S.firstMoves='';
  for(let i=0;i<S.openingPlies;i++){
        const m=S.moves[i];
        const moveNum=_statsMoveNumber(parsed,i);
        if(moverIsWhite(i,parsed))S.firstMoves+=moveNum+'. ';
        // v1.1.2 PHASE 71 (security): escape notation before HTML insertion
        // (defense-in-depth — notation is engine-generated, but the CSP switch
        // to 'unsafe-inline' means any unescaped payload would execute).
        S.firstMoves+=_escFEN(m.notation)+' ';
      }
  S.h+='<p style="font-size:.85rem;color:var(--text);margin-bottom:8px">'+S.firstMoves.trim()+'</p>';
  S.wDev=0; S.bDev=0;
}

function _rsOpeningRepertoire__p1(S,parsed,evalData){
  for(let i=0;i<S.moves.length;i++){
        const m=S.moves[i];
        if(m.piece&&(m.piece.type==='knight'||m.piece.type==='bishop')){
          if(m.piece.color==='white')S.wDev++;
          else S.bDev++;
        }
        if(i>=15)break; // Only count opening phase
      }
  S.h+='<div class="stats-grid">';
}

function _rsOpeningRepertoire__p2(S,parsed,evalData){
  S.h+='<div class="stat-item"><div class="label">'+(T('white_development')||'W Development')+'</div><div class="value white">'+S.wDev+' '+(T('minor_moves')||'minor')+'</div></div>';
  S.h+='<div class="stat-item"><div class="label">'+(T('black_development')||'B Development')+'</div><div class="value black">'+S.bDev+' '+(T('minor_moves')||'minor')+'</div></div>';
  S.h+='</div>';
  S.h+='</div>';
}

function _rsOpeningRepertoire(moves,parsed,evalData){
  if(!(moves.length>=2))return '';
  const S={h:'',moves:moves};
    _rsOpeningRepertoire__p0(S,parsed,evalData);
  _rsOpeningRepertoire__p1(S,parsed,evalData);
  _rsOpeningRepertoire__p2(S,parsed,evalData);
  return S.h;
}

function _rsPawnStructure__p0(S,parsed){
  S.h+='<div class="section"><h2>'+(T('pawn_structure')||'Pawn Structure')+'</h2>';
  S.finalBoard=S.moves[S.moves.length-1].state.board;
  S.wDoubled=0; S.bDoubled=0; S.wIsolated=0; S.bIsolated=0; S.wPassed=0; S.bPassed=0;
  S.wPawns=[]; S.bPawns=[];
}

function _rsPawnStructure__p1(S,parsed){
  for(let r=0;r<8;r++)for(let c=0;c<8;c++){
        const p=S.finalBoard[r][c];
        if(p&&p.type==='pawn'){
          if(p.color==='white')S.wPawns.push({r,c});else S.bPawns.push({r,c});
        }
      }
}

function _rsPawnStructure__p2(S,parsed){
  for(let c=0;c<8;c++){
        const wInFile=S.wPawns.filter(p=>p.c===c);
        const bInFile=S.bPawns.filter(p=>p.c===c);
        if(wInFile.length>1)S.wDoubled+=wInFile.length-1;
        if(bInFile.length>1)S.bDoubled+=bInFile.length-1;
      }
  for(const p of S.wPawns){
        const hasAdjacent=S.wPawns.some(p2=>p2.c!==p.c&&Math.abs(p2.c-p.c)===1);
        if(!hasAdjacent)S.wIsolated++;
      }
  for(const p of S.bPawns){
        const hasAdjacent=S.bPawns.some(p2=>p2.c!==p.c&&Math.abs(p2.c-p.c)===1);
        if(!hasAdjacent)S.bIsolated++;
      }
}

function _rsPawnStructure__p3(S,parsed){
  for(const p of S.wPawns){
        const isPassed=!S.bPawns.some(bp=>bp.c>=p.c-1&&bp.c<=p.c+1&&bp.r<p.r);
        if(isPassed)S.wPassed++;
      }
  for(const p of S.bPawns){
        const isPassed=!S.wPawns.some(wp=>wp.c>=p.c-1&&wp.c<=p.c+1&&wp.r>p.r);
        if(isPassed)S.bPassed++;
      }
  S.h+='<div class="stats-grid">';
  S.h+='<div class="stat-item"><div class="label">'+(T('doubled')||'Doubled')+'</div><div class="value">W:'+S.wDoubled+' B:'+S.bDoubled+'</div></div>';
  S.h+='<div class="stat-item"><div class="label">'+(T('isolated')||'Isolated')+'</div><div class="value">W:'+S.wIsolated+' B:'+S.bIsolated+'</div></div>';
  S.h+='<div class="stat-item"><div class="label">'+(T('passed')||'Passed')+'</div><div class="value">W:'+S.wPassed+' B:'+S.bPassed+'</div></div>';
  S.h+='</div>';
  S.h+='</div>';
}

function _rsPawnStructure(moves,parsed){
  if(!(moves.length>0))return '';
  const S={h:'',moves:moves};
    _rsPawnStructure__p0(S,parsed);
  _rsPawnStructure__p1(S,parsed);
  _rsPawnStructure__p2(S,parsed);
  _rsPawnStructure__p3(S,parsed);
  return S.h;
}

function _rsCenterControl__p0(S,parsed){
  S.h+='<div class="section"><h2>'+(T('center_control')||'Center Control')+'</h2>';
  S.wCenter=0; S.bCenter=0;
}

function _rsCenterControl__p1(S,parsed){
_rsCenterControl__p1_q0(S,parsed);
}

function _rsCenterControl__p1_q0(S,parsed){
_rsCenterControl__p1_q0_q0(S,parsed);
}

function _rsCenterControl__p1_q0_q0(S,parsed){
_rsCenterControl__p1_q0_q0_q0(S,parsed);
}

function _rsCenterControl__p1_q0_q0_q0(S,parsed){
for(let i=0;i<S.moves.length;i++){
        const m=S.moves[i];
        if(m.to){
          // m.to is {row, col} — center squares: d4(4,3), e4(4,4), d5(3,3), e5(3,4)
          const r=m.to.row,c=m.to.col;
          if((r===4&&c===3)||(r===4&&c===4)||(r===3&&c===3)||(r===3&&c===4)){
            if(moverIsWhite(i,parsed))S.wCenter++;else S.bCenter++;
          }
        }
      }
}

function _rsCenterControl__p2(S,parsed){
  S.h+='<div class="stats-grid">';
  S.h+='<div class="stat-item"><div class="label">'+(T('white_center')||'W Center Moves')+'</div><div class="value white">'+S.wCenter+'</div></div>';
  S.h+='<div class="stat-item"><div class="label">'+(T('black_center')||'B Center Moves')+'</div><div class="value black">'+S.bCenter+'</div></div>';
  S.h+='</div>';
  S.h+='</div>';
}

function _rsCenterControl(moves,parsed){
  if(!(moves.length>0))return '';
  const S={h:'',moves:moves};
    _rsCenterControl__p0(S,parsed);
  _rsCenterControl__p1(S,parsed);
  _rsCenterControl__p2(S,parsed);
  return S.h;
}

function _rsKingSafety__p0(S,parsed){
  S.h+='<div class="section"><h2>'+(T('king_safety')||'King Safety')+'</h2>';
  S.wChecks=0; S.bChecks=0; S.wKingMoves=0; S.bKingMoves=0;
}

function _rsKingSafety__p1(S,parsed){
_rsKingSafety__p1_q0(S,parsed);
}

function _rsKingSafety__p1_q0(S,parsed){
_rsKingSafety__p1_q0_q0(S,parsed);
}

function _rsKingSafety__p1_q0_q0(S,parsed){
_rsKingSafety__p1_q0_q0_q0(S,parsed);
}

function _rsKingSafety__p1_q0_q0_q0(S,parsed){
for(let i=0;i<S.moves.length;i++){
        const m=S.moves[i];
        // v1.2.4 round-125: same judgement as the total-check counter — '#' is a check
        //   too, so the per-side split must not disagree with the total.
        if(m.notation&&(m.notation.includes('+')||m.notation.includes('#'))){
          if(moverIsWhite(i,parsed))S.wChecks++;else S.bChecks++;
        }
        if(m.piece&&m.piece.type==='king'){
          if(moverIsWhite(i,parsed))S.wKingMoves++;else S.bKingMoves++;
        }
      }
}

function _rsKingSafety__p2(S,parsed){
  S.h+='<div class="stats-grid">';
  S.h+='<div class="stat-item"><div class="label">'+(T('checks_given')||'Checks Given')+'</div><div class="value">W:'+S.wChecks+' B:'+S.bChecks+'</div></div>';
  S.h+='<div class="stat-item"><div class="label">'+(T('king_moves')||'King Moves')+'</div><div class="value">W:'+S.wKingMoves+' B:'+S.bKingMoves+'</div></div>';
  S.h+='</div>';
  S.h+='</div>';
}

function _rsKingSafety(moves,parsed){
  if(!(moves.length>0))return '';
  const S={h:'',moves:moves};
    _rsKingSafety__p0(S,parsed);
  _rsKingSafety__p1(S,parsed);
  _rsKingSafety__p2(S,parsed);
  return S.h;
}

function _rsGameComplexity__p0(S,parsed,evalData){
  S.h+='<div class="section"><h2>'+(T('game_complexity')||'Game Complexity')+'</h2>';
  S.validEvals=evalData.filter(e=>e&&!_statsEvalIsTerminal(e)&&!_statsEvalIsMate(e)).map(e=>_statsEvalWhiteValue(e)).filter(v=>v!==null);
}

function _rsGameComplexity__p1(S,parsed,evalData){
_rsGameComplexity__p1_q0(S,parsed,evalData);
}

function _rsGameComplexity__p1_q0(S,parsed,evalData){
_rsGameComplexity__p1_q0_q0(S,parsed,evalData);
}

function _rsGameComplexity__p1_q0_q0(S,parsed,evalData){
_rsGameComplexity__p1_q0_q0_q0(S,parsed,evalData);
}

function _rsGameComplexity__p1_q0_q0_q0(S,parsed,evalData){
if(S.validEvals.length>=2){
        // Volatility: standard deviation of eval changes
        const changes=[];
        for(let i=1;i<S.validEvals.length;i++){
          changes.push(Math.abs(S.validEvals[i]-S.validEvals[i-1]));
        }
        const avgChange=changes.reduce((a,b)=>a+b,0)/changes.length;
        const variance=changes.reduce((a,b)=>a+(b-avgChange)*(b-avgChange),0)/changes.length;
        const stdDev=Math.sqrt(variance);
        // Lead swings: number of times the eval crosses zero
        let swings=0;
        for(let i=1;i<S.validEvals.length;i++){
          if((S.validEvals[i-1]>50&&S.validEvals[i]<-50)||(S.validEvals[i-1]<-50&&S.validEvals[i]>50))swings++;
        }
        // Advantage duration: how many plies one side was ahead
        let wAhead=0,bAhead=0;
        for(const e of S.validEvals){
          if(e>50)wAhead++;else if(e<-50)bAhead++;
        }
        S.h+='<div class="stats-grid">';
        S.h+='<div class="stat-item"><div class="label">'+(T('volatility')||'Volatility')+'</div><div class="value">'+stdDev.toFixed(0)+' cp</div></div>';
        S.h+='<div class="stat-item"><div class="label">'+(T('lead_swings')||'Lead Swings')+'</div><div class="value">'+swings+'</div></div>';
        S.h+='<div class="stat-item"><div class="label">'+(T('white_advantage')||'W Advantage Ply')+'</div><div class="value white">'+wAhead+'</div></div>';
        S.h+='<div class="stat-item"><div class="label">'+(T('black_advantage')||'B Advantage Ply')+'</div><div class="value black">'+bAhead+'</div></div>';
        S.h+='</div>';
      }
}

function _rsGameComplexity__p2(S,parsed,evalData){
  S.h+='</div>';
}

function _rsGameComplexity(moves,parsed,evalData){
  if(!(evalData&&evalData.some(e=>e)))return '';
  const S={h:'',moves:moves};
    _rsGameComplexity__p0(S,parsed,evalData);
  _rsGameComplexity__p1(S,parsed,evalData);
  _rsGameComplexity__p2(S,parsed,evalData);
  return S.h;
}

function _rsHeatmapSection__p0(S,parsed){
  S._boards=[];
  S._st0=parsed.startFEN?fenToState(parsed.startFEN):initState();
  if(S._st0)S._boards.push(S._st0.board);
  for(let i=0;i<S.moves.length;i++){
        const m=S.moves[i];
        if(m&&m.state&&m.state.board)S._boards.push(m.state.board);
      }
  S._hmHash=S._boards.length|0;
}

function _rsHeatmapSection__p1(S,parsed){
_rsHeatmapSection__p1_q0(S,parsed);
}

function _rsHeatmapSection__p1_q0(S,parsed){
_rsHeatmapSection__p1_q0_q0(S,parsed);
}

function _rsHeatmapSection__p1_q0_q0(S,parsed){
_rsHeatmapSection__p1_q0_q0_q0(S,parsed);
}

function _rsHeatmapSection__p1_q0_q0_q0(S,parsed){
for(var _bi=0;_bi<S._boards.length;_bi++){
        var _bd=S._boards[_bi];
        for(var _hr=0;_hr<8;_hr++)for(var _hc=0;_hc<8;_hc++){
          var _hp=(_bd&&_bd[_hr])?_bd[_hr][_hc]:null;
          var _code=_hp?(_hp.type.charCodeAt(0)*2+(_hp.color==='white'?0:1)):0;
          S._hmHash=((S._hmHash*31)+_code)|0;
        }
      }
}

function _rsHeatmapSection__p2(S,parsed){
  S._hmKey=S._boards.length+':'+S._hmHash+':'+
        (S._boards[0]?JSON.stringify(S._boards[0]):'')+':'+
        (S._boards[S._boards.length-1]?JSON.stringify(S._boards[S._boards.length-1]):'');
  S._hmRequestedGeneration=_heatmapGeneration;
  _heatmapRequestedKey=S._hmKey;
  S._hmCached=_heatmapCacheKey===S._hmKey&&_heatmapCacheResult;
  S._ctrlW=undefined; S._ctrlB=undefined; S._posCount=undefined;
  if(S._hmCached){
        _heatmapLatestRequest=null;
        S._ctrlW=_heatmapCacheResult.ctrlW;
        S._ctrlB=_heatmapCacheResult.ctrlB;
        S._posCount=_heatmapCacheResult.posCount;
      }else if(_heatmapFailedKey===S._hmKey){
        _heatmapLatestRequest=null;
        // v1.2.3 round-48 (ROB-3): the computation for THIS exact key already
        // failed (worker crash/timeout). Show a user-visible notice instead of
        // silently omitting the whole heatmap section, and do NOT retrigger
        // the failing computation on every render.
        S.h+='<div class="section"><h2>'+(T('heatmap_stats')||'Heatmap Control Statistics')+'</h2>';
        S.h+='<div class="loading">'+T('heatmap_failed')+'</div>';
        S.h+='</div>';
        S._posCount=0;
      }else{
        // A re-render while this exact request is pending must not enqueue a
        // duplicate worker task. A different key gets a new identity; older
        // completions then become harmless no-ops, including A→B→A ordering.
        var _hmRequest=_heatmapLatestRequest;
        if(!_hmRequest||_hmRequest.key!==S._hmKey||_hmRequest.generation!==S._hmRequestedGeneration){
          _hmRequest={key:S._hmKey,generation:S._hmRequestedGeneration};
          _heatmapLatestRequest=_hmRequest;
          _computeHeatmapStatsAsync(S._boards).then(function(res){
            if(_heatmapLatestRequest!==_hmRequest)return;
            _heatmapLatestRequest=null;
            if(_hmRequest.generation!==_heatmapGeneration||_heatmapRequestedKey!==_hmRequest.key)return;
            _heatmapCacheKey=_hmRequest.key;
            _heatmapCacheResult=res.result;
            _heatmapFailedKey=null;
            // Re-render only the selection that owns this completion.
            try{render();}catch(e){console.warn('Heatmap re-render failed:',e);}
          }).catch(function(e){
            if(_heatmapLatestRequest!==_hmRequest)return;
            _heatmapLatestRequest=null;
            if(_hmRequest.generation!==_heatmapGeneration||_heatmapRequestedKey!==_hmRequest.key)return;
            console.warn('Heatmap worker failed:',e);
            _heatmapFailedKey=_hmRequest.key;
            try{render();}catch(_e){console.warn('Heatmap failure re-render failed:',_e);}
          });
        }
        // Show placeholder for this render
        S.h+='<div class="section" data-heatmap-pending="1" role="status"><h2>'+(T('heatmap_stats')||'Heatmap Control Statistics')+'</h2><div class="loading">'+_escFEN(T('computing_heatmap'))+'</div></div>';
        S._posCount=0;
      }
}

function _rsHeatmapSection__p3(S,parsed){
_rsHeatmapSection__p3_q0(S,parsed);
}

function _rsHeatmapSection__p3_q0(S,parsed){
_rsHeatmapSection__p3_q0_q0(S,parsed);
}

function _rsHeatmapSection__p3_q0_q0(S,parsed){
_rsHeatmapSection__p3_q0_q0_q0(S,parsed);
}

function _rsHeatmapSection__p3_q0_q0_q0(S,parsed){
if(S._posCount>0){
      S.h+='<div class="section"><h2>'+(T('heatmap_stats')||'Heatmap Control Statistics')+'</h2>';
      S.h+='<div style="font-size:.78rem;color:var(--muted);margin-bottom:10px">'+(T('heatmap_stats_desc')||'Aggregated per-square control across all positions in the game. Each square shows (White avg, Black avg) attackers.')+'</div>';
        // Find strongest/weakest squares for each side
        let wBest={r:-1,c:-1,v:-1},wWorst={r:-1,c:-1,v:Infinity};
        let bBest={r:-1,c:-1,v:-1},bWorst={r:-1,c:-1,v:Infinity};
        for(let r=0;r<8;r++)for(let c=0;c<8;c++){
          const wv=S._ctrlW[r][c]/S._posCount;
          const bv=S._ctrlB[r][c]/S._posCount;
          if(wv>wBest.v)wBest={r,c,v:wv};
          if(wv<wWorst.v)wWorst={r,c,v:wv};
          if(bv>bBest.v)bBest={r,c,v:bv};
          if(bv<bWorst.v)bWorst={r,c,v:bv};
        }
        const sqName=(r,c)=>String.fromCharCode(97+c)+(8-r);
        // Render the average control heatmap as an 8x8 grid
        S.h+='<div style="background:var(--card);border:1px solid var(--border);border-radius:6px;padding:8px;margin-bottom:10px">';
        S.h+='<div style="font-size:.7rem;color:var(--muted);margin-bottom:6px">'+(T('avg_control_heatmap')||'Average Control Heatmap (W vs B)')+'</div>';
        S.h+='<div style="display:grid;grid-template-columns:repeat(8,1fr);gap:1px;background:#3a2a1a;padding:2px;border-radius:4px;font-size:.55rem;text-align:center">';
        for(let r=0;r<8;r++)for(let c=0;c<8;c++){
          const wv=S._ctrlW[r][c]/S._posCount;
          const bv=S._ctrlB[r][c]/S._posCount;
          const total=wv+bv;
          const net=wv-bv; // positive = white-leaning
          // Color: HSL with hue 280 (purple) at neutral, blue-ish for white-leaning, red-ish for black-leaning
          let bg;
          if(total<0.05){bg='#f5e6c8';}
          else{
            const intensity=Math.min(1,total/4); // up to 4 attackers avg → full saturation
            // Hue: 200 (blue) for strong white, 0 (red) for strong black, 280 (purple) at neutral
            // v1.2.4 round-180 (D09): bright tiles with dark text (>=4.5:1 on every cell).
            const hue=net>=0?(200-30*net):(360+30*net);
            const sat=45+intensity*40;
            const lit=86-intensity*10;
            bg='hsl('+Math.round(hue)+','+Math.round(sat)+'%,'+Math.round(lit)+'%)';
          }
          // v1.0.4 Rev34: Add coordinate label (e.g. "a8", "e4") at top of each cell, centered.
          const coord=String.fromCharCode(97+c)+(8-r);
          S.h+='<div class="heat-cell" style="background:'+bg+';padding:2px 1px;font-weight:600;min-height:32px;display:flex;flex-direction:column;justify-content:center;align-items:center;position:relative">'+
            '<span class="heat-coord" style="font-size:.45rem;font-weight:700;line-height:1;margin-bottom:1px">'+coord+'</span>'+
            '<span>'+wv.toFixed(1)+'<span style="opacity:.5">/</span>'+bv.toFixed(1)+'</span>'+
            '</div>';
        }
        S.h+='</div></div>';
        // Summary stats
        S.h+='<div class="stats-grid">';
        S.h+='<div class="stat-item"><div class="label">'+(T('positions_analyzed')||'Positions Analyzed')+'</div><div class="value">'+S._posCount+'</div></div>';
        S.h+='<div class="stat-item"><div class="label">'+(T('white_strongest_sq')||'W Strongest Sq')+'</div><div class="value white">'+sqName(wBest.r,wBest.c)+' ('+wBest.v.toFixed(2)+')</div></div>';
        S.h+='<div class="stat-item"><div class="label">'+(T('black_strongest_sq')||'B Strongest Sq')+'</div><div class="value black">'+sqName(bBest.r,bBest.c)+' ('+bBest.v.toFixed(2)+')</div></div>';
        S.h+='<div class="stat-item"><div class="label">'+(T('white_weakest_sq')||'W Weakest Sq')+'</div><div class="value">'+sqName(wWorst.r,wWorst.c)+' ('+wWorst.v.toFixed(2)+')</div></div>';
        S.h+='<div class="stat-item"><div class="label">'+(T('black_weakest_sq')||'B Weakest Sq')+'</div><div class="value">'+sqName(bWorst.r,bWorst.c)+' ('+bWorst.v.toFixed(2)+')</div></div>';
        S.h+='</div>';
        // Center control trend (avg over all positions for d4,e4,d5,e5)
        const centerSqs=[[4,3],[4,4],[3,3],[3,4]];
        let wCenterAvg=0,bCenterAvg=0;
        for(const[r,c] of centerSqs){wCenterAvg+=S._ctrlW[r][c]/S._posCount;bCenterAvg+=S._ctrlB[r][c]/S._posCount;}
        wCenterAvg/=4;bCenterAvg/=4;
        S.h+='<div class="stats-grid" style="margin-top:8px">';
        S.h+='<div class="stat-item"><div class="label">'+(T('center_w_avg')||'Center W Avg')+'</div><div class="value white">'+wCenterAvg.toFixed(2)+'</div></div>';
        S.h+='<div class="stat-item"><div class="label">'+(T('center_b_avg')||'Center B Avg')+'</div><div class="value black">'+bCenterAvg.toFixed(2)+'</div></div>';
        S.h+='<div class="stat-item"><div class="label">'+(T('center_net')||'Center Net (W-B)')+'</div><div class="value">'+(wCenterAvg-bCenterAvg>=0?'+':'')+(wCenterAvg-bCenterAvg).toFixed(2)+'</div></div>';
        S.h+='</div>';
      S.h+='</div>';
      }
}

function _rsHeatmapSection(moves,parsed){
  if(!(moves.length>0)){
_heatmapRequestedKey=null;
_heatmapLatestRequest=null;
    return '';
  }
  const S={h:'',moves:moves};
    _rsHeatmapSection__p0(S,parsed);
  _rsHeatmapSection__p1(S,parsed);
  _rsHeatmapSection__p2(S,parsed);
  _rsHeatmapSection__p3(S,parsed);
  return S.h;
}

function _rsVisualAnnotations__p0(S,parsed){
  S.pgnText='';
  if(typeof _payload!=='undefined'&&_payload&&_payload.pgn){S.pgnText+=_payload.pgn;}
  if(typeof window!=='undefined'&&window._statsPGNText){S.pgnText+='\n'+window._statsPGNText;}
  S._effectivePgnText=S.pgnText;
  try{
        if(typeof _selectedMoveIdx!=='undefined'&&_selectedMoveIdx>=0
           &&!(typeof _variationMoves!=='undefined'&&_variationMoves)
           &&!(typeof _fenSelected!=='undefined'&&_fenSelected)){
          S._effectivePgnText=_slicePGNAtMove(S.pgnText,_selectedMoveIdx+1);
        }
      }catch(e){S._effectivePgnText=S.pgnText;}
  S._vaPayload=(typeof _payload!=='undefined'&&_payload&&_payload.visualAnnotations)?_payload.visualAnnotations:null;
}

function _rsVisualAnnotations__p1(S,parsed){
  S._cutoffIdx=(typeof _selectedMoveIdx!=='undefined'&&_selectedMoveIdx>=0
           &&!(typeof _variationMoves!=='undefined'&&_variationMoves)
           &&!(typeof _fenSelected!=='undefined'&&_fenSelected))?_selectedMoveIdx:-1;
  S._hasVaFromPayload=false;
}

function _rsVisualAnnotations__p2(S,parsed){
_rsVisualAnnotations__p2_q0(S,parsed);
}

function _rsVisualAnnotations__p2_q0(S,parsed){
_rsVisualAnnotations__p2_q0_q0(S,parsed);
}

function _rsVisualAnnotations__p2_q0_q0(S,parsed){
_rsVisualAnnotations__p2_q0_q0_q0(S,parsed);
}

function _rsVisualAnnotations__p2_q0_q0_q0(S,parsed){
if(S._vaPayload){
        for(const k in S._vaPayload){
          const idx=Number.parseInt(k,10);
          if(Number.isNaN(idx))continue;
          if(S._cutoffIdx>=0&&idx>S._cutoffIdx)continue;
          const e=S._vaPayload[k];
          if(e&&((e.csl&&e.csl.length>0)||(e.cal&&e.cal.length>0))){S._hasVaFromPayload=true;break;}
        }
      }
}

function _rsVisualAnnotations__p3(S,parsed){
  S.hasVisualAnnotations=S._hasVaFromPayload
        ||(/\[%csl\s+/i.test(S._effectivePgnText)||/\[%cal\s+/i.test(S._effectivePgnText));
}

function _rsVisualAnnotations__p4(S,parsed){
_rsVisualAnnotations__p4_q0(S,parsed);
}

function _rsVisualAnnotations__p4_q0(S,parsed){
_rsVisualAnnotations__p4_q0_q0(S,parsed);
}

function _rsVisualAnnotations__p4_q0_q0(S,parsed){
_rsVisualAnnotations__p4_q0_q0_q0(S,parsed);
}

function _rsVisualAnnotations__p4_q0_q0_q0(S,parsed){
if(S.hasVisualAnnotations){
      S.h+='<div class="section"><h2>'+(T('visual_annotations')||'Visual Annotations ([%csl]/[%cal])')+'</h2>';
      S.h+='<div style="font-size:.78rem;color:var(--muted);margin-bottom:10px">'+(T('visual_annotations_desc')||'Visual annotation counts in this game\'s PGN comments.')+'</div>';
      // v1.0.4 LATEST: full color semantics —
      //   [%csl]: B=player net control, R=AI net control, Y=high total control, G=neutral center
      //   [%cal]: B=multi-threat, R=check path, Y=queen threat, G=check-response (king escape or capture the checker)
      let blueSquares=0,redSquares=0,yellowSquares=0,greenSquaresNeutral=0;
      let blueArrowsThreats=0,redArrowsCheck=0,yellowArrowsQueen=0,greenArrowsEscape=0;
      let nagCount=0;
      const nagDist={1:0,2:0,3:0,4:0,5:0,6:0}; // !, ?, !!, ??, !?, ?!
      // v1.2.1 (round-6 bugfix): Count from the payload field first (primary source).
      if(S._vaPayload){
        for(const k in S._vaPayload){
          const idx=Number.parseInt(k,10);
          if(Number.isNaN(idx))continue;
          if(S._cutoffIdx>=0&&idx>S._cutoffIdx)continue;
          const e=S._vaPayload[k];
          if(!e)continue;
          if(e.csl){
            for(const c of e.csl){
              if(!c||!c.color||!c.square)continue;
              if(c.color==='B')blueSquares++;
              else if(c.color==='R')redSquares++;
              else if(c.color==='Y')yellowSquares++;
              else if(c.color==='G')greenSquaresNeutral++;
            }
          }
          if(e.cal){
            for(const a of e.cal){
              if(!a||!a.color||!a.from||!a.to)continue;
              if(a.color==='B')blueArrowsThreats++;
              else if(a.color==='R')redArrowsCheck++;
              else if(a.color==='Y')yellowArrowsQueen++;
              else if(a.color==='G')greenArrowsEscape++;
            }
          }
        }
      }
      // v1.2.1 (round-6 bugfix): Also scan PGN text for NAGs ($N) — NAGs are not
      //   in the visualAnnotations payload (they're PGN-only). The PGN text scan
      //   for [%csl]/[%cal] is kept as a fallback for callers that don't send
      //   the payload field, but when the payload is present, the payload counts
      //   are authoritative (the PGN text may have imported-only annotations
      //   that the payload already includes — scanning both would double-count).
      if(!S._vaPayload&&S._effectivePgnText){
        // Match all [%csl ...] tags (square highlights)
        const cslRe=/\[%csl\s+([^\]]+)\]/g;
        let cm;
        while((cm=cslRe.exec(S._effectivePgnText))!==null){
          const parts=cm[1].split(',');
          for(const p of parts){
            const pm=p.trim().match(/^([GRBY])([a-h][1-8])$/);
            if(pm){
              if(pm[1]==='B')blueSquares++;
              else if(pm[1]==='R')redSquares++;
              else if(pm[1]==='Y')yellowSquares++;
              else if(pm[1]==='G')greenSquaresNeutral++;
            }
          }
        }
        // Match all [%cal ...] tags (arrows)
        const calRe=/\[%cal\s+([^\]]+)\]/g;
        while((cm=calRe.exec(S._effectivePgnText))!==null){
          const parts=cm[1].split(',');
          for(const p of parts){
            const pm=p.trim().match(/^([GRBY])([a-h][1-8])([a-h][1-8])$/);
            if(pm){
              if(pm[1]==='B')blueArrowsThreats++;
              else if(pm[1]==='R')redArrowsCheck++;
              else if(pm[1]==='Y')yellowArrowsQueen++;
              else if(pm[1]==='G')greenArrowsEscape++;
            }
          }
        }
      }
      // NAGs are always scanned from PGN text (they're not in the visualAnnotations payload).
      if(S._effectivePgnText){
        const nagRe=/\$(\d+)/g;
        let cm;
        while((cm=nagRe.exec(S._effectivePgnText))!==null){
          const n=Number.parseInt(cm[1],10);
          if(n>=1&&n<=6){nagDist[n]++;nagCount++;}
        }
      }
      // Square highlights grid — order: Blue, Red, Yellow, Green
      S.h+='<div class="stats-grid">';
      S.h+='<div class="stat-item"><div class="label">'+(T('blue_squares')||'Blue Squares (Player Net)')+'</div><div class="value" style="color:#4a90d9">'+blueSquares+'</div></div>';
      S.h+='<div class="stat-item"><div class="label">'+(T('red_squares')||'Red Squares (AI Net)')+'</div><div class="value" style="color:#e74c3c">'+redSquares+'</div></div>';
      S.h+='<div class="stat-item"><div class="label">'+(T('yellow_squares')||'Yellow Squares (High Total)')+'</div><div class="value" style="color:#f1c40f">'+yellowSquares+'</div></div>';
      S.h+='<div class="stat-item"><div class="label">'+(T('green_squares_neutral')||'Green Squares (Neutral Center)')+'</div><div class="value" style="color:#27ae60">'+greenSquaresNeutral+'</div></div>';
      S.h+='</div>';
      // Arrows grid — order: Blue, Red, Yellow, Green (vertically aligned with squares above)
      S.h+='<div class="stats-grid" style="margin-top:8px">';
      S.h+='<div class="stat-item"><div class="label">'+(T('blue_arrows_threats')||'Blue Arrows (Multi-Threat)')+'</div><div class="value" style="color:#4a90d9">'+blueArrowsThreats+'</div></div>';
      S.h+='<div class="stat-item"><div class="label">'+(T('red_arrows_check')||'Red Arrows (Check Path)')+'</div><div class="value" style="color:#e74c3c">'+redArrowsCheck+'</div></div>';
      S.h+='<div class="stat-item"><div class="label">'+(T('yellow_arrows_queen')||'Yellow Arrows (Queen Threat)')+'</div><div class="value" style="color:#f1c40f">'+yellowArrowsQueen+'</div></div>';
      S.h+='<div class="stat-item"><div class="label">'+(T('green_arrows_escape')||'Green Arrows (Escape Path)')+'</div><div class="value" style="color:#27ae60">'+greenArrowsEscape+'</div></div>';
      S.h+='</div>';
      // NAG distribution
      if(nagCount>0){
        S.h+='<div style="margin-top:14px"><h3 style="font-size:.85rem;color:var(--accent);margin-bottom:6px">'+(T('nag_quality_dist')||'Move Quality Distribution')+'</h3>';
        S.h+='<div class="stats-grid">';
        S.h+='<div class="stat-item"><div class="label">'+(T('nag_brilliant')||'Brilliant')+'</div><div class="value" style="color:#27ae60">'+nagDist[3]+'</div></div>';
        S.h+='<div class="stat-item"><div class="label">'+(T('nag_good')||'Good')+'</div><div class="value" style="color:#7eb8da">'+nagDist[1]+'</div></div>';
        S.h+='<div class="stat-item"><div class="label">'+(T('nag_interesting')||'Interesting')+'</div><div class="value" style="color:#f1c40f">'+nagDist[5]+'</div></div>';
        S.h+='<div class="stat-item"><div class="label">'+(T('nag_dubious')||'Dubious')+'</div><div class="value" style="color:#e67e22">'+nagDist[6]+'</div></div>';
        S.h+='<div class="stat-item"><div class="label">'+(T('nag_mistake')||'Mistake')+'</div><div class="value" style="color:#e74c3c">'+nagDist[2]+'</div></div>';
        S.h+='<div class="stat-item"><div class="label">'+(T('nag_blunder')||'Blunder')+'</div><div class="value" style="color:#c0392b">'+nagDist[4]+'</div></div>';
        S.h+='</div>';
        S.h+='</div>';
      }
      S.h+='</div>';
      }
}

function _rsVisualAnnotations(moves,parsed){
  if(!(moves.length>0))return '';
  const S={h:'',moves:moves};
    _rsVisualAnnotations__p0(S,parsed);
  _rsVisualAnnotations__p1(S,parsed);
  _rsVisualAnnotations__p2(S,parsed);
  _rsVisualAnnotations__p3(S,parsed);
  _rsVisualAnnotations__p4(S,parsed);
  return S.h;
}

function _rsPhaseBoardScan(board){
  let nonPawnNonKing=0;
  let queensOnBoard=0;
  let wKingPos=null, bKingPos=null;
  const _startSquares=[
          {r:7,c:1,type:'knight',color:'white'}, // b1
          {r:7,c:6,type:'knight',color:'white'}, // g1
          {r:7,c:2,type:'bishop',color:'white'}, // c1
          {r:7,c:5,type:'bishop',color:'white'}, // f1
          {r:0,c:1,type:'knight',color:'black'}, // b8
          {r:0,c:6,type:'knight',color:'black'}, // g8
          {r:0,c:2,type:'bishop',color:'black'}, // c8
          {r:0,c:5,type:'bishop',color:'black'}, // f8
        ];
  let undevelopedMinors=0;
  for(const ss of _startSquares){
          const p=board[ss.r][ss.c];
          if(p&&p.type===ss.type&&p.color===ss.color){
            undevelopedMinors++;
          }
        }
  for(let r=0;r<8;r++)for(let c=0;c<8;c++){
          const p=board[r][c];
          if(!p)continue;
          if(p.type==='king'){
            if(p.color==='white')wKingPos={r,c};
            else bKingPos={r,c};
          }else if(p.type==='queen'){
            queensOnBoard++;
            nonPawnNonKing++;
          }else if(p.type==='rook'||p.type==='bishop'||p.type==='knight'){
            nonPawnNonKing++;
          }
        }
  return {nonPawnNonKing:nonPawnNonKing,queensOnBoard:queensOnBoard,wKingPos:wKingPos,bKingPos:bKingPos,undevelopedMinors:undevelopedMinors};
}

function _detectPhase(state){
  const board=state.board;
  const {nonPawnNonKing,queensOnBoard,wKingPos,bKingPos,undevelopedMinors}=_rsPhaseBoardScan(board);
  let wKingAdvanced=wKingPos?(wKingPos.r<6):false;
  let bKingAdvanced=bKingPos?(bKingPos.r>1):false;
  let wKingOnStart=wKingPos&&(wKingPos.r===7&&wKingPos.c===4);
  let bKingOnStart=bKingPos&&(bKingPos.r===0&&bKingPos.c===4);
  let bothKingsOnStart=wKingOnStart&&bKingOnStart;
  if(undevelopedMinors>0)return 'opening';
  if(bothKingsOnStart)return 'opening';
  if(queensOnBoard>0&&nonPawnNonKing>=13)return 'midgame';
  if((queensOnBoard===0||nonPawnNonKing<13)&&(wKingAdvanced||bKingAdvanced))return 'endgame';
  return 'midgame';
}

function _rsPhasePart0(S,moves){
  S.h+='<div class="section"><h2>'+T('phase_analysis')+'</h2>';
  S.openingPly=0; S.midgamePly=0; S.endgamePly=0;
  S.openingEndPly=-1; S.midgameEndPly=-1;
  S.lastPhase='opening';
}

function _rsPhasePart1(S,moves){
_rsPhasePart1_q0(S,moves);
}

function _rsPhasePart1_q0(S,moves){
_rsPhasePart1_q0_q0(S,moves);
}

function _rsPhasePart1_q0_q0(S,moves){
_rsPhasePart1_q0_q0_q0(S,moves);
}

function _rsPhasePart1_q0_q0_q0(S,moves){
for(let i=0;i<S.moves.length;i++){
        const ph=_detectPhase(S.moves[i].state);
        if(ph==='opening')S.openingPly++;
        else if(ph==='midgame')S.midgamePly++;
        else S.endgamePly++;
        // Track phase transitions
        if(ph!==S.lastPhase){
          if(S.lastPhase==='opening'&&ph==='midgame')S.openingEndPly=i;
          if(S.lastPhase==='midgame'&&ph==='endgame')S.midgameEndPly=i;
          S.lastPhase=ph;
        }
      }
}

function _rsPhasePart2(S,moves){
  S.h+='<div class="stats-grid">';
  if(S.openingPly>0){
        S.h+='<div class="stat-item"><div class="label">'+T('opening')+'</div><div class="value">'+S.openingPly+' '+T('ply')+'</div></div>';
      }
  if(S.midgamePly>0){
        S.h+='<div class="stat-item"><div class="label">'+T('midgame')+'</div><div class="value">'+S.midgamePly+' '+T('ply')+'</div></div>';
      }
  if(S.endgamePly>0){
        S.h+='<div class="stat-item"><div class="label">'+T('endgame')+'</div><div class="value">'+S.endgamePly+' '+T('ply')+'</div></div>';
      }
  S.h+='</div>';
  if(S.openingEndPly>=0||S.midgameEndPly>=0){
        S.h+='<div class="stats-grid" style="margin-top:8px">';
        if(S.openingEndPly>=0){
          const moveNum=Math.floor(S.openingEndPly/2)+1;
          S.h+='<div class="stat-item"><div class="label">'+(T('opening_to_midgame')||'Opening→Midgame')+'</div><div class="value">'+T('move')+' '+moveNum+'</div></div>';
        }
        if(S.midgameEndPly>=0){
          const moveNum=Math.floor(S.midgameEndPly/2)+1;
          S.h+='<div class="stat-item"><div class="label">'+(T('midgame_to_endgame')||'Midgame→Endgame')+'</div><div class="value">'+T('move')+' '+moveNum+'</div></div>';
        }
        S.h+='</div>';
      }
}

function _rsPhasePart3(S,moves){
_rsPhasePart3_q0(S,moves);
}

function _rsPhasePart3_q0(S,moves){
_rsPhasePart3_q0_q0(S,moves);
}

function _rsPhasePart3_q0_q0(S,moves){
_rsPhasePart3_q0_q0_q0(S,moves);
}

function _rsPhasePart3_q0_q0_q0(S,moves){
if(S.moves.length>0){
        const finalBoard=S.moves[S.moves.length-1].state.board;
        let wPieces=0,bPieces=0;
        for(let r=0;r<8;r++)for(let c=0;c<8;c++){
          const p=finalBoard[r][c];
          if(p){if(p.color==='white')wPieces++;else bPieces++;}
        }
        S.h+='<div class="stats-grid" style="margin-top:10px">';
        S.h+='<div class="stat-item"><div class="label">'+(T('final_material')||'Final Material')+'</div><div class="value">W:'+wPieces+' B:'+bPieces+'</div></div>';
        const finalMat=calcMaterial(finalBoard);
        S.h+='<div class="stat-item"><div class="label">'+(T('material_diff')||'Material Diff')+'</div><div class="value">'+(finalMat>0?'+':'')+finalMat+'</div></div>';
        S.h+='</div>';
      }
}

function _rsPhasePart4(S,moves){
  S.h+='</div>';
}

function _rsPhaseHtml(moves){
  if(!(moves.length>0))return '';
  const S={h:'',moves:moves};
  _rsPhasePart0(S,moves);
  _rsPhasePart1(S,moves);
  _rsPhasePart2(S,moves);
  _rsPhasePart3(S,moves);
  _rsPhasePart4(S,moves);
  return S.h;
}

function _rsKeyMoments__p0(S,parsed,evalData){
  S.h+='<div class="section"><h2>'+(T('key_moments')||'Key Moments')+'</h2>';
  S.swings=[];
  for(let i=0;i<S.moves.length;i++){
        const pair=_statsMoveEvalPair(parsed,evalData,i);
        if(!pair||!pair.before||!pair.after)continue;
        const prev=_statsEvalWhiteValue(pair.before);
        const curr=_statsEvalWhiteValue(pair.after);
        if(prev===null||curr===null)continue;
        const delta=Math.abs(curr-prev);
        // v1.2.4 round-124 (B10-08): a draw terminal is not a swing — no turning row.
        if(delta>=100&&!_statsPairHasNoCpClass(pair)){
          S.swings.push({move:i,delta:delta,prev:prev,curr:curr,pair:pair});
        }
      }
  S.swings.sort((a,b)=>b.delta-a.delta);
}

function _rsKeyMoments__p1(S,parsed,evalData){
_rsKeyMoments__p1_q0(S,parsed,evalData);
}

function _rsKeyMoments__p1_q0(S,parsed,evalData){
_rsKeyMoments__p1_q0_q0(S,parsed,evalData);
}

function _rsKeyMoments__p1_q0_q0(S,parsed,evalData){
_rsKeyMoments__p1_q0_q0_q0(S,parsed,evalData);
}

function _rsKeyMoments__p1_q0_q0_q0(S,parsed,evalData){
if(S.swings.length>0){
        S.h+='<table><tr><th>#</th><th>'+(T('move')||'Move')+'</th><th>'+(T('eval_change')||'Eval Change')+'</th><th>'+(T('classification')||'Classification')+'</th><th>'+_escFEN(T('player_eval'))+'</th></tr>';
        for(let i=0;i<Math.min(10,S.swings.length);i++){
          const s=S.swings[i];
          // s.move is the REAL moves[] index; pair.tokenIdx is its original
          // moveRecords/evalData index. They differ after a Black-start placeholder.
          const moveIdx=s.move;
          const isWhite=moverIsWhite(moveIdx,parsed);
          const cls=classifyMove(s.curr-s.prev,isWhite);
          const cpDelta=_statsEvalOrdinaryDelta(s.pair);
          let changeText;
          if(cpDelta===null){
            // A mate transition is shown as mate labels, never as ±90000 cp.
            changeText=_statsEvalLabel(s.pair.before)+' → '+_statsEvalLabel(s.pair.after);
          }else{
            changeText=(cpDelta>0?'+':cpDelta<0?'−':'')+(Math.abs(cpDelta)/100).toFixed(2);
          }
          const _kmPc=(typeof _statsPlayerViewColor==='function')?_statsPlayerViewColor():((_payload&&_payload.playerColor)==='black'?'black':'white');
          const _kmRep=_statsPlayerEntryRep(s.pair.after,_kmPc);
          const _kmTxt=_kmRep?(_kmRep.emoji+' '+T(_kmRep.descKey)):'—';
          S.h+='<tr><td>'+(i+1)+'</td><td>'+moveNumDisplay(moveIdx,parsed)+'</td><td>'+changeText+'</td><td><span class="classification '+cls.cls+'">'+cls.label+'</span></td><td data-player-report="1" title="'+_escFEN(T('player_eval'))+'">'+_escFEN(_kmTxt)+'</td></tr>';
        }
        S.h+='</table>';
      }else{
        S.h+='<div class="loading">'+T('no_data')+'</div>';
      }
}

function _rsKeyMoments__p2(S,parsed,evalData){
  S.h+='</div>';
}

function _rsKeyMoments(moves,parsed,evalData){
  if(!(evalData&&evalData.some(e=>e)))return '';
  const S={h:'',moves:moves};
    _rsKeyMoments__p0(S,parsed,evalData);
  _rsKeyMoments__p1(S,parsed,evalData);
  _rsKeyMoments__p2(S,parsed,evalData);
  return S.h;
}

function _rsTimeManagement__p0(S,parsed){
  S.tm=_getMoveTimes(_statsFirstGameText(_payload.pgn));
  S.times=S.tm.usedTimes;
  S.effMoveCount=S.moves.length;
  S._aligned=new Array(S.effMoveCount);
  for(let i=0;i<S.effMoveCount;i++){
        const _mv=S.moves[i];
        const ti=(_mv&&typeof _mv.timeIdx==='number')?_mv.timeIdx:(_mv&&_mv.tokenIdx);
        S._aligned[i]=(typeof ti==='number'&&ti>=0&&ti<S.tm.usedTimes.length)?S.tm.usedTimes[ti]:null;
      }
  S.times=S._aligned;
  S._timeIsWhite=moverIsWhite;
  S._timeMoveNum=(i)=>_statsMoveNumber(parsed,i);
  S.hasAnyTime=S.times.some(t=>t!=null);
  S.h+='<div class="section"><h2>'+T('time_management')+'</h2>';
}

function _rsTimeManagement__p1(S,parsed){
_rsTimeManagement__p1_q0(S,parsed);
}

function _rsTimeManagement__p1_q0(S,parsed){
_rsTimeManagement__p1_q0_q0(S,parsed);
}

function _rsTimeManagement__p1_q0_q0(S,parsed){
_rsTimeManagement__p1_q0_q0_q0(S,parsed);
}

function _rsTimeManagement__p1_q0_q0_q0(S,parsed){
if(!S.hasAnyTime){
        S.h+='<div class="loading">'+T('time_no_data')+'</div>';
      }else{
        // v1.0.3: If a [TimeControl] header was found, show the time-control
        // info (base time + increment) at the top of the section.
        if(S.tm.hasTimeControl&&S.tm.baseTime!=null){
          S.h+='<div style="background:rgba(126,184,218,.08);border:1px solid rgba(126,184,218,.3);border-radius:6px;padding:8px 12px;margin-bottom:12px;font-size:.82rem">';
          S.h+='<span style="color:var(--accent2);font-weight:600">'+T('time_control_header')+': </span>';
          S.h+='<span style="color:var(--text)">'+T('time_base_time')+' = <strong>'+formatTime(S.tm.baseTime)+'</strong>';
          if(S.tm.increment>0){
            S.h+='；'+T('time_increment')+' = <strong>+'+S.tm.increment+T('time_sec_short')+'</strong>';
          }else{
            S.h+='；'+T('time_increment')+' = <strong>'+T('time_no_increment')+'</strong>';
          }
          S.h+='</span></div>';
        }
        // Compute aggregates — only over moves that have a time.
        // v1.2.4 round-152 (D20): colour is determined by _timeIsWhite(i,parsed), which
        //   handles Black-to-move-start games (parity is inverted). The old fixed-parity
        //   comment was outdated.
        let total=0,whiteTotal=0,blackTotal=0;
        let whiteCount=0,blackCount=0;
        let maxT=-1,maxIdx=-1,minT=Number.MAX_SAFE_INTEGER,minIdx=-1;
        // v1.0.5 Round-6 Rev49: Phase buckets now use the SAME multi-criteria phase
        // detection as the Phase Analysis section (per 国际象棋三阶段精确区分.md),
        // instead of the old fixed-ply heuristic (first 20 = opening, 21-60 = midgame,
        // 61+ = endgame). This ensures the time-per-phase breakdown is consistent
        // with the phase-ply counts shown above.
        // We re-detect the phase for each move's post-state (same _detectPhase
        // function defined in the Phase Analysis section — it's in scope here
        // because both are in the same render function).
        let openT=0,midT=0,endT=0,openN=0,midN=0,endN=0;
        let longMoves=0,fastMoves=0;
        const allVals=[];
        for(let i=0;i<S.times.length;i++){
          const t=S.times[i];
          if(t==null)continue;
          total+=t;allVals.push(t);
          if(S._timeIsWhite(i,parsed)){whiteTotal+=t;whiteCount++;}
          else{blackTotal+=t;blackCount++;}
          if(t>maxT){maxT=t;maxIdx=i;}
          if(t<minT){minT=t;minIdx=i;}
          // v1.0.5 Rev49: use position-based phase detection
          if(S.moves&&S.moves[i]&&S.moves[i].state&&typeof _detectPhase==='function'){
            const ph=_detectPhase(S.moves[i].state);
            if(ph==='opening'){openT+=t;openN++;}
            else if(ph==='midgame'){midT+=t;midN++;}
            else{endT+=t;endN++;}
          }else{
            // Fallback (no moves/state available): use old fixed-ply heuristic
            if(i<20){openT+=t;openN++;}
            else if(i<60){midT+=t;midN++;}
            else{endT+=t;endN++;}
          }
          if(t>10)longMoves++;
          if(t<1)fastMoves++;
        }
        // Standard deviation (volatility)
        let stdDev=0;
        if(allVals.length>1){
          const mean=total/allVals.length;
          const variance=allVals.reduce((a,b)=>a+(b-mean)*(b-mean),0)/allVals.length;
          stdDev=Math.sqrt(variance);
        }
        // Summary stats grid
        const wAvg=whiteCount>0?whiteTotal/whiteCount:0;
        const bAvg=blackCount>0?blackTotal/blackCount:0;
        const overallAvg=allVals.length>0?total/allVals.length:0;
        S.h+='<div class="stats-grid">';
        S.h+='<div class="stat-item"><div class="label">'+T('time_total_used')+'</div><div class="value">'+formatTime(total)+'</div></div>';
        S.h+='<div class="stat-item"><div class="label">'+T('time_white_used')+'</div><div class="value white">'+formatTime(whiteTotal)+'</div></div>';
        S.h+='<div class="stat-item"><div class="label">'+T('time_black_used')+'</div><div class="value black">'+formatTime(blackTotal)+'</div></div>';
        S.h+='<div class="stat-item"><div class="label">'+T('time_avg_per_move')+'</div><div class="value">'+formatTime(overallAvg)+'</div></div>';
        S.h+='<div class="stat-item"><div class="label">'+T('time_white_avg')+'</div><div class="value white">'+formatTime(wAvg)+'</div></div>';
        S.h+='<div class="stat-item"><div class="label">'+T('time_black_avg')+'</div><div class="value black">'+formatTime(bAvg)+'</div></div>';
        S.h+='</div>';
        S.h+='<div class="time-coverage-hint" data-time-coverage="'+allVals.length+'/'+S.moves.length+'" style="font-size:.75rem;color:var(--muted);margin-top:6px">'+_escFEN(_lang==='zh'?('已识别 '+allVals.length+'/'+S.moves.length+' 步用时'):('Time recorded for '+allVals.length+'/'+S.moves.length+' moves'))+'</div>';
        // Slowest / fastest move
        S.h+='<div class="stats-grid" style="margin-top:10px">';
        if(maxIdx>=0){
          const maxMoveNum=S._timeMoveNum(maxIdx);
          const maxIsWhite=S._timeIsWhite(maxIdx,parsed);
          S.h+='<div class="stat-item"><div class="label">'+T('time_max_move')+'</div><div class="value">'+maxMoveNum+(maxIsWhite?'.':'...')+'<br><span style="font-size:.85rem">'+formatTime(maxT)+'</span></div></div>';
        }
        if(minIdx>=0){
          const minMoveNum=S._timeMoveNum(minIdx);
          const minIsWhite=S._timeIsWhite(minIdx,parsed);
          S.h+='<div class="stat-item"><div class="label">'+T('time_min_move')+'</div><div class="value">'+minMoveNum+(minIsWhite?'.':'...')+'<br><span style="font-size:.85rem">'+formatTime(minT)+'</span></div></div>';
        }
        S.h+='<div class="stat-item"><div class="label">'+T('time_volatility')+'</div><div class="value">'+T('time_stddev')+': '+formatTime(stdDev)+'</div></div>';
        S.h+='<div class="stat-item"><div class="label">'+T('time_long_moves')+'</div><div class="value">'+longMoves+'</div></div>';
        S.h+='<div class="stat-item"><div class="label">'+T('time_fast_moves')+'</div><div class="value">'+fastMoves+'</div></div>';
        S.h+='</div>';
        // Phase distribution
        S.h+='<div style="margin-top:14px"><h3 style="font-size:.85rem;color:var(--accent);margin-bottom:6px">'+T('time_phase_dist')+'</h3>';
        S.h+='<div class="stats-grid">';
        if(openN>0){
          const pct=total>0?Math.round(openT/total*100):0;
          S.h+='<div class="stat-item"><div class="label">'+T('opening')+' ('+openN+' '+T('ply')+')</div><div class="value">'+formatTime(openT)+'<br><span style="font-size:.8rem">'+pct+T('time_pct')+'</span></div></div>';
        }
        if(midN>0){
          const pct=total>0?Math.round(midT/total*100):0;
          S.h+='<div class="stat-item"><div class="label">'+T('midgame')+' ('+midN+' '+T('ply')+')</div><div class="value">'+formatTime(midT)+'<br><span style="font-size:.8rem">'+pct+T('time_pct')+'</span></div></div>';
        }
        if(endN>0){
          const pct=total>0?Math.round(endT/total*100):0;
          S.h+='<div class="stat-item"><div class="label">'+T('endgame')+' ('+endN+' '+T('ply')+')</div><div class="value">'+formatTime(endT)+'<br><span style="font-size:.8rem">'+pct+T('time_pct')+'</span></div></div>';
        }
        S.h+='</div></div>';
        // Per-move time bar chart
        S.h+='<div style="margin-top:14px"><h3 style="font-size:.85rem;color:var(--accent);margin-bottom:6px">'+T('time_chart_title')+'</h3>';
        // v1.2.4 round-136: `times` is aligned to moves[] order (the _aligned array above), so
        //   colour/number must come from parsed.moves. Passing the undefined _timesByMove threw a
        //   ReferenceError that aborted render() before the page updated.
        S.h+=renderTimeChart(S.times,parsed,true);
        S.h+='</div>';
        // Format hint — choose the appropriate one based on which format was used
        const hint=S.tm.hasTimeControl?T('time_format_hint_clk'):T('time_format_hint');
        S.h+='<p style="color:var(--muted);font-size:.78rem;margin-top:10px">'+hint+'</p>';
      }
}

function _rsTimeManagement__p2(S,parsed){
  S.h+='</div>';
}

function _rsTimeManagement(moves,parsed){
  if(!(_payload&&_payload.pgn))return '';
  const S={h:'',moves:moves};
    _rsTimeManagement__p0(S,parsed);
  _rsTimeManagement__p1(S,parsed);
  _rsTimeManagement__p2(S,parsed);
  return S.h;
}

function _slicePGNAtMove(pgnText, moveCount){
    if(moveCount<=0||!pgnText)return pgnText;
    const len=pgnText.length;
    let i=0;
    let mainCount=0;
    let varDepth=0;
    let braceDepth=0;
    let lastMoveEnd=-1;
    // v1.2.4 round-186 (M-1): once a '[' tag scan proves there is no closing ']'
    //   in the remainder, later '[' characters take the token path directly. This
    //   keeps malformed '[A ' input linear instead of re-scanning to EOF each time.
    // v1.2.4 round-186b (M-1): a tag scan that DOES see a quote and still reaches
    //   EOF must preserve the old per-start quote parity, so it cannot set
    //   noTagClose. Build a lazy prefix-parity + ']' position index on the first
    //   such failure; each later tag then resolves its first unquoted ']' in
    //   amortized O(1) as starts advance, keeping '[A " ' and '[A "\\ ' linear
    //   while matching the old scanner byte-for-byte on every quote-state case.
    let noTagClose=false;
    let _tagIdx=null,_tagPtr0=0,_tagPtr1=0;
    const _buildTagIdx=()=>{
      const q=new Uint8Array(len+1);
      let par=0,n0=0,n1=0;
      for(let p=0;p<len;p++){
        q[p]=par;
        const c=pgnText.charCodeAt(p);
        if(c===34)par^=1;
        else if(c===93){if(par)n1++;else n0++;}
      }
      q[len]=par;
      const c0=new Int32Array(n0),c1=new Int32Array(n1);
      let k0=0,k1=0;
      for(let p=0;p<len;p++){
        if(pgnText.charCodeAt(p)===93){if(q[p])c1[k1++]=p;else c0[k0++]=p;}
      }
      _tagIdx={q,c0,c1};
    };
    const _findTagClose=(from)=>{
      const q=_tagIdx.q[from],arr=q?_tagIdx.c1:_tagIdx.c0;
      let ptr=q?_tagPtr1:_tagPtr0;
      while(ptr<arr.length&&arr[ptr]<from)ptr++;
      if(q)_tagPtr1=ptr;else _tagPtr0=ptr;
      return ptr<arr.length?arr[ptr]:-1;
    };
    // v1.2.3 round-48 (PERF-1): sticky ('y') regexes anchored via lastIndex
    //   replace pgnText.slice(i).match(/^.../) — identical matches without an
    //   O(n) slice per token. _nagSticky is shared by both NAG sites (lastIndex
    //   is set before every exec, so reuse is safe).
    const _tagSticky=/\[([A-Za-z]\w*)\s+/y;
    const _nagSticky=/\$\d+/y;
    const _numSticky=/\d+\.+/y;
    const _resSticky=/(1-0|0-1|1\/2-1\/2|\*)/y;
    const _tokSticky=/[^\s(){};\]]+/y;
    while(i<len){
      const ch=pgnText[i];
      // Skip tag pairs [TagName "value"] when not inside a comment or variation
      if(ch==='['&&braceDepth===0&&varDepth===0&&!noTagClose){
        _tagSticky.lastIndex=i;
        const tagM=_tagSticky.exec(pgnText);
        if(tagM){
          // v1.2.3 round-49 (F5): find the closing ']' honoring quoted tag
          //   values — a ']' inside "..." (e.g. [Event "a]b"]) does NOT close
          //   the tag. Previously indexOf(']',i) closed early and the residue
          //   (b"]) fell into the token branch below, where its letters were
          //   mis-counted as a mainline move (annotation cut-off one ply early).
          let j=len;
          if(_tagIdx){
            const close=_findTagClose(i+1);
            if(close>=0)j=close;
          }else{
            let k=i+1,inQ=false,sawQuote=false;
            while(k<len){const cj=pgnText[k];if(cj==='"'){inQ=!inQ;sawQuote=true;}else if(cj===']'&&!inQ){break;}k++;}
            j=k;
            if(j>=len){
              // Only a tag scan that saw no quote at all and reached EOF proves no later
              // '[' can find a closing ']' under a fresh quote state; quoted failures
              // stay on the indexed path to preserve old per-start semantics.
              if(sawQuote)_buildTagIdx();else noTagClose=true;
            }
          }
          if(j<len){i=j+1;continue;}
        }else{
          // v1.2.3 round-49 (F5): malformed '[' that is not a "[Tag<space>"
          //   pair (bare [%csl ...]/[%eval ...] outside a comment, "[Tag]"
          //   with no space) — skip to the closing ']' instead of letting the
          //   construct fall into the token branch (same off-by-one miscount).
          const close=pgnText.indexOf(']',i);
          if(close>=0){i=close+1;continue;}
          noTagClose=true;
        }
      }
      // round-100 (T-33): PGN escape line (PGN standard 8.2.5) — a '%' in the
      //   FIRST COLUMN starts a line that carries NO moves. The parse layer
      //   (parsePGN) ignores escape lines, so this slice boundary must do the
      //   same; otherwise the annotation count is cut at the wrong move.
      // v1.2.4 round-171 (#1): skip the whole % line BEFORE the brace-depth
      //   bookkeeping — the parse layer deletes such lines first, so a '{'/'}'
      //   inside an escape line must never move the annotation brace depth.
      if(ch==='%'&&(i===0||pgnText.charAt(i-1)==='\n')){
        const nl=pgnText.indexOf('\n',i);
        if(nl>=0){i=nl+1;continue;}else{break;}
      }
      // Track brace comment depth
      if(ch==='{'){braceDepth++;i++;continue;}
      if(ch==='}'){braceDepth=Math.max(0,braceDepth-1);i++;continue;}
      if(braceDepth>0){i++;continue;}
      // Track variation depth
      if(ch==='('){varDepth++;i++;continue;}
      if(ch===')'){varDepth=Math.max(0,varDepth-1);i++;continue;}
      if(varDepth>0){i++;continue;}
      // Semicolon comments (rest of line)
      if(ch===';'){
        const nl=pgnText.indexOf('\n',i);
        if(nl>=0){i=nl+1;continue;}else{break;}
      }
      // NAGs
      if(ch==='$'){
        _nagSticky.lastIndex=i;
        const nagM=_nagSticky.exec(pgnText);
        if(nagM){i+=nagM[0].length;continue;}
      }
      // Move numbers (e.g., 1., 2..., 12.)
      _numSticky.lastIndex=i;
      const numM=_numSticky.exec(pgnText);
      if(numM){i+=numM[0].length;continue;}
      // Whitespace
      if(/\s/.test(ch)){i++;continue;}
      // Result tokens
      _resSticky.lastIndex=i;
      const resM=_resSticky.exec(pgnText);
      if(resM){i+=resM[0].length;continue;}
      // SAN move token: read non-whitespace, non-delimiter chars
      _tokSticky.lastIndex=i;
      const tokM=_tokSticky.exec(pgnText);
      if(!tokM){i++;continue;}
      const tok=tokM[0];
      const tokEnd=i+tok.length;
      // Validate as SAN: must contain at least one letter (e4, Nf3, O-O, etc.)
      const cleanTok=tok.replace(/[!?+#]+$/g,'');
      if(!/[A-Za-z]/.test(cleanTok)){i=tokEnd;continue;}
      // Count this as a mainline move
      mainCount++;
      // Find the end of this move's "block" — include any immediately following
      // {...} comment and/or $N NAG (skipping whitespace between them).
      let blockEnd=tokEnd;
      let j=blockEnd;
      while(j<len){
        while(j<len&&/\s/.test(pgnText[j]))j++;
        if(j>=len)break;
        if(pgnText[j]==='{'){
          const close=pgnText.indexOf('}',j);
          if(close>=0){blockEnd=close+1;j=blockEnd;continue;}else{blockEnd=len;break;}
        }
        _nagSticky.lastIndex=j;
        const nagM2=_nagSticky.exec(pgnText);
        if(nagM2){blockEnd=j+nagM2[0].length;j=blockEnd;continue;}
        break;
      }
      lastMoveEnd=blockEnd;
      if(mainCount>=moveCount){
        return pgnText.slice(0,lastMoveEnd);
      }
      i=blockEnd;
    }
    return pgnText;
  }

// v1.0.4 EXPANSION

function renderStats(parsed,evalData,selection){
  if(!parsed)return '';
  const moves=parsed.moves||[];
  return _rsMetadata(parsed)
    +_statsPlayerEvaluationHtml(parsed,evalData,selection||null)
    +_rsRejectedSanNotice(parsed)
    +_rsPositionStats(parsed, moves)
    +_rsMoveQuality(moves, parsed, evalData)
    +_rsEvalTrend(moves, parsed, evalData)
    +_rsMaterialBalance(moves)
    +_rsPieceActivity(moves, parsed)
    +_rsPhaseHtml(moves)
    +_rsKeyMoments(moves, parsed, evalData)
    +_rsTimeManagement(moves, parsed)
    +_rsOpeningRepertoire(moves, parsed, evalData)
    +_rsPawnStructure(moves, parsed)
    +_rsCenterControl(moves, parsed)
    +_rsKingSafety(moves, parsed)
    +_rsGameComplexity(moves, parsed, evalData)
    +_rsHeatmapSection(moves, parsed)
    +_rsVisualAnnotations(moves, parsed);
}
// round-196-hoist-end



function renderEvalChart(evalData){
  const w=600,h=120,pad=20;
  if(!Array.isArray(evalData))return '<div class="loading">'+T('no_data')+'</div>';
  // v1.2.4 round-113: retain null holes and the ORIGINAL move x positions.
  // Filtering before drawing silently shifted every later point to the left.
  const values=evalData.map(e=>{
    if(!e||!Number.isFinite(e.eval))return null;
    // v1.2.4 round-136: a terminal draw carries eval:0 with no cp score — the quality and
    //   turning-point stats already exclude it; plotting it drew a false drop to 0 cp.
    if(_statsEvalIsDrawTerminal(e))return null;
    // v1.2.4 round-158 (N53-N55): a resign/timeout result the board did not confirm as
    //   mate is not a near-mate score — leave a hole, as for the other excluded terminals.
    if(_statsEvalIsUnconfirmedResult(e))return null;
    if(e.mate)return e.mate>0?1000:-1000;
    return Math.abs(e.eval)>=90000?(e.eval>0?1000:-1000):e.eval;
  });
  const validEvals=values.filter(v=>v!==null);
  // v1.2.4 round-122 (R122-11): the <2 guard bailed out BEFORE the
  //   single-point <circle> (R120-26) could be drawn, so a selection with
  //   exactly one valid evaluation showed "no data" although the data was
  //   there. 0 valid evaluations still returns "no data".
  if(validEvals.length<1)return '<div class="loading">'+T('no_data')+'</div>';
  // v1.2.4 round-152 (R21): avoid Math.max(...array) which throws RangeError on
  //   very large arrays (>~125k args). Use explicit loops instead.
  let maxEv=500,minEv=-500;
  for(const v of validEvals){if(v>maxEv)maxEv=v;if(v<minEv)minEv=v;}
  const range=maxEv-minEv||1;
  const denominator=Math.max(1,values.length-1);
  const segments=[];
  let segment=[];
  for(let i=0;i<values.length;i++){
    if(values[i]===null){
      if(segment.length)segments.push(segment);
      segment=[];
      continue;
    }
    const x=pad+(i/denominator)*(w-2*pad);
    // White-positive values have a smaller SVG y coordinate: above the 0 axis.
    const y=h-pad-((values[i]-minEv)/range)*(h-2*pad);
    segment.push(x+','+y);
  }
  if(segment.length)segments.push(segment);
  const zeroY=h-pad-((0-minEv)/range)*(h-2*pad);
  const _evalLbl=T('chart_eval_aria')+(_lang==='zh'?'，共 '+validEvals.length+' 个评估点':' — '+validEvals.length+' evaluations');
  let svg='<svg class="eval-chart" role="img" aria-label="'+_escFEN(_evalLbl)+'" viewBox="0 0 '+w+' '+h+'" preserveAspectRatio="none"><title>'+_escFEN(_evalLbl)+'</title>';
  svg+='<rect x="0" y="0" width="'+w+'" height="'+h+'" fill="rgba(0,0,0,.3)"/>';
  if(zeroY>0&&zeroY<h){
    svg+='<line x1="'+pad+'" y1="'+zeroY+'" x2="'+(w-pad)+'" y2="'+zeroY+'" stroke="#444" stroke-width="1" stroke-dasharray="2,2"/>';
  }
  for(const points of segments){
    svg+='<polyline points="'+points.join(' ')+'" fill="none" stroke="#d4a017" stroke-width="2"/>';
    // v1.2.4 round-120 (R120-26): a polyline with ONE point has zero length and
    //   renders nothing, so a single-ply selection (or a segment broken by a
    //   gap) showed an empty chart. The polyline is KEPT — the chart contract
    //   (round113-eval-contract) asserts the segment structure and the original
    //   x positions on it — and a dot is added on top so the point is visible.
    if(points.length===1){
      const _pt=points[0].split(',');
      svg+='<circle cx="'+_pt[0]+'" cy="'+_pt[1]+'" r="2.5" fill="#d4a017"/>';
    }
  }
  svg+='</svg>';
  return svg;
}

function renderMaterialChart(moves){
  const w=600,h=80,pad=15;
  const materials=moves.map(m=>calcMaterial(m.state.board));
  if(materials.length<2)return '<div class="loading">'+T('no_data')+'</div>';
  // v1.2.4 round-152 (R21): avoid spread-based Math.max/min for large arrays.
  let maxMat=3,minMat=-3;
  for(const v of materials){if(v>maxMat)maxMat=v;if(v<minMat)minMat=v;}
  const range=maxMat-minMat||1;
  let points='';
  for(let i=0;i<materials.length;i++){
    const x=pad+(i/(materials.length-1))*(w-2*pad);
    const y=h-pad-((materials[i]-minMat)/range)*(h-2*pad);
    points+=x+','+y+' ';
  }
  const zeroY=h-pad-((0-minMat)/range)*(h-2*pad);
  const _matLbl=T('chart_material_aria')+(_lang==='zh'?'，共 '+materials.length+' 个局面':' — '+materials.length+' positions');
  let svg='<svg class="material-chart" role="img" aria-label="'+_escFEN(_matLbl)+'" viewBox="0 0 '+w+' '+h+'" preserveAspectRatio="none"><title>'+_escFEN(_matLbl)+'</title>';
  svg+='<rect x="0" y="0" width="'+w+'" height="'+h+'" fill="rgba(0,0,0,.3)"/>';
  if(zeroY>0&&zeroY<h){
    svg+='<line x1="'+pad+'" y1="'+zeroY+'" x2="'+(w-pad)+'" y2="'+zeroY+'" stroke="#444" stroke-width="1" stroke-dasharray="2,2"/>';
  }
  svg+='<polyline points="'+points+'" fill="none" stroke="#7eb8da" stroke-width="2"/>';
  svg+='</svg>';
  return svg;
}

// v1.0.3: Render per-move thinking-time bar chart.
//   times: array of seconds-per-move (null entries are skipped — bar shows gap).
//   White moves get white bars, Black moves get blue bars.
//   The y-axis auto-scales to the maximum time. The x-axis is move index (0-based).
//   Hovering a bar shows the move number and time (via <title> element).
//   `parsed` is passed to determine White/Black via moverIsWhite (handles
//   Black-to-move-start games where the parity is inverted).
function renderTimeChart(times,parsed,byMove){
  const w=600,h=120,pad=20;
  if(!times||times.length===0)return '<div class="loading">'+T('no_data')+'</div>';
  const valid=times.filter(t=>t!=null);
  if(valid.length===0)return '<div class="loading">'+T('no_data')+'</div>';
  // v1.2.4 round-152 (R21): avoid spread-based Math.max for large arrays.
  let maxT=1;
  for(const v of valid){if(v>maxT)maxT=v;}
  const n=times.length;
  // v1.2.4 round-152 (B15): remove the 2px floor so arbitrarily long games stay
  //   inside the viewBox. The bar width already has a 1px minimum below.
  const barW=(w-2*pad)/n;
  const _timeLbl=T('chart_time_aria')+(_lang==='zh'?'，共 '+valid.length+' 步':' — '+valid.length+' moves');
  let svg='<svg class="time-chart" role="img" aria-label="'+_escFEN(_timeLbl)+'" viewBox="0 0 '+w+' '+h+'" preserveAspectRatio="none"><title>'+_escFEN(_timeLbl)+'</title>';
  svg+='<rect x="0" y="0" width="'+w+'" height="'+h+'" fill="rgba(0,0,0,.3)"/>';
  // Zero line (bottom)
  svg+='<line x1="'+pad+'" y1="'+(h-pad)+'" x2="'+(w-pad)+'" y2="'+(h-pad)+'" stroke="#444" stroke-width="1"/>';
  // Bars
  for(let i=0;i<n;i++){
    const t=times[i];
    if(t==null)continue;
    const x=pad+i*barW;
    const barH=Math.max(1,(t/maxT)*(h-2*pad));
    const y=h-pad-barH;
    const isWhite=byMove?moverIsWhite(i,parsed):parityIsWhite(i,parsed);
    const cls=isWhite?'white':'black';
    const moveNum=byMove?_statsMoveNumber(parsed,i):Math.floor(i/2)+1;
    const side=isWhite?'.':'...';
    // v1.2.4 round-152 (B15): 1px minimum width so ultra-dense charts still draw
    //   visible bars instead of zero-width rectangles.
    svg+='<rect class="time-chart-bar '+cls+'" x="'+x+'" y="'+y+'" width="'+Math.max(1,barW*0.85)+'" height="'+barH+'" rx="1"><title>'+moveNum+side+' '+formatTime(t)+'</title></rect>';
  }
  svg+='</svg>';
  return svg;
}

// v1.0.3: Render the FEN panel — below the PGN text panel.
//   Shows the FEN of the position after the currently selected move.
//   If no move is selected, shows the initial position FEN + a hint.
//   If a variation move is selected, shows the FEN after that variation move
//   (computed from the synthetic _variationMoves array).
function renderFENPanel(effectiveParsed,selectedIdx){
  let fen='';
  let hint='';
  if(selectedIdx>=0&&effectiveParsed.moves&&effectiveParsed.moves[selectedIdx]){
    fen=stateToFEN(effectiveParsed.moves[selectedIdx].state);
  }else if(effectiveParsed.moves&&effectiveParsed.moves.length>0){
    // v1.2.3 round-56 (C3): nothing selected — the stats board rendered just
    //   above shows the LAST move's position (effectiveParsed is full-length
    //   in this branch), so the FEN panel must show the SAME position.
    //   Previously this case fell through to the INITIAL FEN, putting two
    //   different positions on adjacent panels (and the copy button copied
    //   a FEN that didn't match the visible board).
    const _lm=effectiveParsed.moves[effectiveParsed.moves.length-1];
    if(_lm&&_lm.state){fen=stateToFEN(_lm.state);hint=T('fen_hint');}
    else if(effectiveParsed.startFEN){fen=effectiveParsed.startFEN;hint=T('fen_hint');}
    else{fen='rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';hint=T('fen_hint');}
  }else if(effectiveParsed.startFEN){
    fen=effectiveParsed.startFEN;
    hint=T('fen_hint');
  }else{
    fen='rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    hint=T('fen_hint');
  }
  let h='<div class="fen-panel">';
  h+='<span class="fen-label">'+T('fen_label')+(hint?' <span style="font-weight:400;color:var(--muted);text-transform:none;letter-spacing:0">'+hint+'</span>':'')+'</span>';
  h+='<span class="fen-value" id="fenValue">'+_escFEN(fen)+'</span>';
  // v1.0.3: copy button in its own row at the bottom-right, so it never overlaps the FEN text
  h+='<div class="fen-copy-row"><button type="button" class="fen-copy" onclick="copyFENToClipboard()">'+T('fen_copy')+'</button></div>';
  h+='</div>';
  return h;
}
// v1.0.3: escape FEN for safe HTML display (FEN contains only [a-zA-Z0-9 /-], but
// defensive escaping never hurts).
// v1.0.4 Rev27 (Kimi stats.html P1 fix): Added " and ' escaping. A malicious
// or malformed FEN imported via PGN could contain quotes that break out of
// HTML attribute context (the FEN is rendered inside a <span> but could be
// re-injected into attributes by downstream code). Quote-escaping closes
// this XSS vector and matches chess.html's _esc() behavior.
// v1.0.7 PHASE 17 (Kimi audit, partial adoption): Added backtick escaping —
// closes a residual attribute-injection vector for template literals that
// some downstream code might construct. Backticks in PGN comments are rare
// but legal; escaping them costs nothing.
function _escFEN(s){
  if(!s)return '';
  return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
          .replace(/"/g,'&quot;').replace(/'/g,'&#39;').replace(/`/g,'&#96;');
}
// v1.0.7 PHASE 17 (Kimi audit suggestion C — adopted):
// Replace JSON.parse(JSON.stringify(state)) deep clone in selectVariationMove
// with a hand-written cloneState(). The state object has a known, stable
// shape (board: 8x8 array of {type,color}|null, currentTurn, castlingRights,
// enPassantTarget, halfMoveClock, fullMoveNumber, wk, bk) — no Map, no Set,
// no undefined, no circular references. The hand-rolled clone is ~10x faster
// than JSON round-trip and is type-safe (no silent data loss if a future
// field is added that JSON would drop).
//
// Note: this only clones the "parsed.moves[].state" shape used by stats.html
// (NOT the full gameState in chess.html which has posCount:Map, hash, etc).
function _cloneStatsState(s){
  if(!s)return null;
  return {
    board:s.board?s.board.map(r=>r.map(c=>c?{type:c.type,color:c.color}:null)):null,
    currentTurn:s.currentTurn,
    castlingRights:s.castlingRights?{...s.castlingRights}:null,
    enPassantTarget:s.enPassantTarget?{row:s.enPassantTarget.row,col:s.enPassantTarget.col}:null,
    halfMoveClock:s.halfMoveClock||0,
    fullMoveNumber:s.fullMoveNumber||1,
    wk:s.wk?{row:s.wk.row,col:s.wk.col}:null,
    bk:s.bk?{row:s.bk.row,col:s.bk.col}:null
  };
}
// v1.0.3: Copy FEN to clipboard. Uses navigator.clipboard if available,
// falls back to a hidden textarea + document.execCommand('copy').
// Shows a toast via the standard _haptic + a temporary banner.
function copyFENToClipboard(){
  _haptic('BUTTON_PRESS');
  const el=document.getElementById('fenValue');
  if(!el)return;
  const text=el.textContent||'';
  if(!text)return;
  function showMsg(ok){
    const banner=document.createElement('div');
    banner.setAttribute('role','status');banner.setAttribute('aria-live','polite');
    banner.style.cssText='position:fixed;bottom:60px;left:50%;transform:translateX(-50%);background:'+(ok?'rgba(39,174,96,.95)':'rgba(192,57,43,.95)')+';color:#fff;padding:8px 16px;border-radius:6px;font-size:.8rem;z-index:10001;box-shadow:0 2px 8px rgba(0,0,0,.4)';
    banner.textContent=ok?T('fen_copied'):T('fen_copy_failed');
    document.body.appendChild(banner);
    // v1.2.3 round-37 (SonarCloud S7762): use banner.remove() instead of
    //   banner.parentNode.removeChild(banner). remove() is the modern API,
    //   doesn't require a parent reference, and is supported on all modern
    //   Android WebView versions (API 23+).
    setTimeout(()=>{banner.remove();},1500);
  }
  try{
    if(navigator.clipboard&&navigator.clipboard.writeText){
      navigator.clipboard.writeText(text).then(()=>showMsg(true)).catch(()=>fallbackCopy(text,showMsg));
    }else{
      fallbackCopy(text,showMsg);
    }
  }catch(e){fallbackCopy(text,showMsg);}
}
function fallbackCopy(text,cb){
  try{
    const ta=document.createElement('textarea');
    ta.value=text;
    ta.setAttribute('readonly','');
    ta.style.cssText='position:fixed;left:-9999px;top:0';
    document.body.appendChild(ta);
    ta.select();
    const ok=document.execCommand('copy');
    // v1.2.3 round-37 (SonarCloud S7762): use ta.remove() instead of
    //   document.body.removeChild(ta).
    ta.remove();
    cb(ok);
  }catch(e){cb(false);}
}

// v1.2.3 round-49 (F9): transient bottom banner for one-shot user notices —
//   same visual mechanism as the FEN-copy toast in copyFENToClipboard, but
//   amber (neutral notice, not success/failure).
let _statsToastTimer=0;
function _showStatsToast(text){
  try{
    const old=document.getElementById('_statsToast');
    if(old)old.remove();
    if(_statsToastTimer)clearTimeout(_statsToastTimer);
    const banner=document.createElement('div');
    banner.id='_statsToast';
    banner.setAttribute('role','status');banner.setAttribute('aria-live','polite');
    banner.style.cssText='position:fixed;bottom:60px;left:50%;transform:translateX(-50%);background:rgba(212,160,23,.95);color:#1a0a0a;padding:8px 16px;border-radius:6px;font-size:.8rem;z-index:10001;box-shadow:0 2px 8px rgba(0,0,0,.4)';
    banner.textContent=text;
    document.body.appendChild(banner);
    _statsToastTimer=setTimeout(()=>{const n=document.getElementById('_statsToast');if(n)n.remove();_statsToastTimer=0;},2500);
  }catch(e){/* best-effort notice */}
}

// v1.0.4 Rev27 (DeepSeek review): Render a small chess board showing the
// position after the currently-selected move (or initial position if nothing
// is selected). The board uses the SAME color scheme as the main chess.html
// board: SQ_LIGHT/SQ_DARK gradients, coordinate labels with stroke, and
// piece symbols with color/stroke/glow matching the main board. White at
// bottom, black at top. Width = 100% of the PGN text panel (responsive via
// aspect-ratio).
//
// Position source: effectiveParsed.moves[].state (populated by
// parseFromMoveRecords / parsePGN). If no moves, use startFEN or initState().
function _renderStatsBoard(parsed){
  if(!parsed)return '';
  let state=null;
  // If we have moves and a selected move, use that move's post-state.
  // Otherwise use the last move's state, or the initial state.
  if(parsed.moves&&parsed.moves.length>0){
    const lastMove=parsed.moves[parsed.moves.length-1];
    state=lastMove&&lastMove.state?lastMove.state:null;
  }
  if(!state){
    state=parsed.startFEN?fenToState(parsed.startFEN):initState();
  }
  if(!state||!state.board)return '';
  // Color scheme — matches chess.html exactly (from game-logic.js)
  const SQ_LIGHT='linear-gradient(135deg,#e8d5b0,#f0dcc0,#e8d5b0)';
  const SQ_DARK='linear-gradient(135deg,#8b6914,#7a5c12,#8b6914)';
  const LBL_LIGHT='#4a3a0a';
  const LBL_DARK='#fff6e0';
  const LBL_STROKE_LIGHT='rgba(255,230,150,0.85)';
  const LBL_STROKE_DARK='rgba(30,15,0,0.85)';
  // Piece symbols — White and Black, with VS16 for text-presentation
  const SYM_W={king:'♔\uFE0E',queen:'♕\uFE0E',rook:'♖\uFE0E',bishop:'♗\uFE0E',knight:'♘\uFE0E',pawn:'♙\uFE0E'};
  const SYM_B={king:'♚\uFE0E',queen:'♛\uFE0E',rook:'♜\uFE0E',bishop:'♝\uFE0E',knight:'♞\uFE0E',pawn:'♟\uFE0E'};
  // Build the board grid. White at bottom = render rows from 0 (top, black side)
  // to 7 (bottom, white side). Each row has 8 cells.
  // v1.0.4 Rev31 FIX: piece font-size was 5.2vw (viewport-relative), which
  // overflows on landscape wide screens where the board container is capped
  // at 360px but vw is computed from the full viewport width (e.g. 800px+).
  // Now use a CSS variable --piece-size that's set via JS after layout to
  // the actual board width / 8 * 0.72 (piece ~72% of square). This works on
  // ALL Android WebView versions (no container query support needed).
  // v1.0.4 Rev41: Board layout reworked to match main board:
  //   - File labels (a-h) moved OUTSIDE the board, on TOP (like main board's .flbl)
  //   - Rank labels (1-8) moved OUTSIDE the board, on LEFT (like main board's .rlbl)
  //   - Per-cell coordinate labels added INSIDE each cell, matching main board's
  //     .sq .lbl style: position:absolute;top:1px;left:2px;font-size:9px with
  //     LBL_LIGHT/LBL_DARK color + LBL_STROKE_LIGHT/LBL_STROKE_DARK stroke +
  //     text-shadow glow + paint-order:stroke fill.
  const _sideLbl=state.currentTurn==='black'?T('black_to_move'):T('white_to_move');
  const _boardLbl=T('board_aria')+(_lang==='zh'?'，':' — ')+_sideLbl;
  let bh='<div class="section"><h2>'+(T('position_board')||(_lang==='zh'?'当前局面':'Current Position'))+'</h2>';
  // Outer wrapper: file labels row (top) + flex row (rank labels + board grid)
  // v1.0.7 PHASE 17 (Kimi audit suggestion 2.5 — adopted, scaled down):
  // Raised max-width from 360px to 400px so the stats board breathes a bit
  // more on tablets / wide landscape phones without overflowing on phones
  // (the parent panel is already width-capped). Kimi suggested dropping the
  // cap entirely or using container queries; we keep the cap because the
  // stats panel itself is bounded and an unbounded board would dominate
  // the panel on tablets, hiding the surrounding statistics.
  bh+='<div id="statsBoardOuter" style="width:100%;max-width:400px;margin:0 auto 14px auto">';
  // File labels (a-h) on TOP, outside the board — matching main board's .flbl style
  bh+='<div aria-hidden="true" style="display:flex;margin-left:18px"><div style="display:grid;grid-template-columns:repeat(8,1fr);width:100%;box-sizing:border-box">';
  for(let c=0;c<8;c++){
    bh+='<div aria-hidden="true" style="text-align:center;font-size:.7rem;color:var(--muted,#a08050);font-family:system-ui,-apple-system,sans-serif;letter-spacing:1px;line-height:1.4">'+String.fromCharCode(97+c)+'</div>';
  }
  bh+='</div></div>';
  // Flex row: rank labels (left, outside board) + board grid
  bh+='<div style="display:flex">';
  // Rank labels (1-8) on LEFT, outside the board — matching main board's .rlbl style
  bh+='<div aria-hidden="true" style="display:flex;flex-direction:column;width:18px;flex-shrink:0">';
  for(let r=0;r<8;r++){
    bh+='<div aria-hidden="true" style="display:flex;align-items:center;justify-content:center;flex:1;font-size:.7rem;color:var(--muted,#a08050);font-family:system-ui,-apple-system,sans-serif">'+String(8-r)+'</div>';
  }
  bh+='</div>';
  // Board grid
  bh+='<div id="statsBoardWrap" class="stats-board-wrap" role="img" aria-label="'+_escFEN(_boardLbl)+'" style="flex:1;aspect-ratio:1/1;display:grid;grid-template-columns:repeat(8,1fr);grid-template-rows:repeat(8,1fr);border:2px solid var(--border2,#d4a017);border-radius:4px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,.4);--piece-size:27px">';
  for(let r=0;r<8;r++){
    for(let c=0;c<8;c++){
      const isLight=((r+c)%2===0);
      const bg=isLight?SQ_LIGHT:SQ_DARK;
      const lblColor=isLight?LBL_LIGHT:LBL_DARK;
      const lblStroke=isLight?LBL_STROKE_LIGHT:LBL_STROKE_DARK;
      // v1.0.4 Rev41: Per-cell coordinate label matching main board's .sq .lbl:
      // file letter + rank number (e.g. "e4") at top-left of each cell.
      // Style: position:absolute;top:1px;left:2px;font-size:9px;opacity:.95
      // with LBL color + .6px stroke + text-shadow glow + paint-order:stroke fill.
      const cellCoord=String.fromCharCode(97+c)+(8-r);
      const piece=state.board[r][c];
      let pieceHtml='';
      if(piece){
        const sym=piece.color==='white'?SYM_W[piece.type]:SYM_B[piece.type];
        const pieceColor=piece.color==='white'?'#E8E8F0':'#1A1A2E';
        const strokeColor=piece.color==='white'?'#3a2a10':'rgba(255,230,150,.85)';
        const glowColor=piece.color==='white'?'rgba(30,15,0,.55)':'rgba(255,230,150,.55)';
        const strokeW=piece.color==='white'?'1px':'.3px';
        pieceHtml='<span class="stats-board-piece" aria-hidden="true" style="font-size:var(--piece-size,27px);font-weight:400;color:'+pieceColor+';-webkit-text-stroke:'+strokeW+' '+strokeColor+';paint-order:stroke fill;text-shadow:0 0 .8px '+glowColor+';font-family:\'DejaVu Sans\',\'Noto Sans\',\'Segoe UI Symbol\',sans-serif;font-variant-emoji:text;line-height:1">'+sym+'</span>';
      }
      bh+='<div style="position:relative;background:'+bg+';display:flex;align-items:center;justify-content:center;overflow:hidden">';
      // Per-cell coordinate label — matching main board exactly
      bh+='<span aria-hidden="true" style="position:absolute;top:1px;left:2px;font-size:9px;opacity:.95;font-family:\'DejaVu Sans\',system-ui,sans-serif;letter-spacing:0;pointer-events:none;z-index:2;color:'+lblColor+';-webkit-text-stroke:.6px '+lblStroke+';paint-order:stroke fill;text-shadow:0 0 2px '+lblStroke+';line-height:1">'+cellCoord+'</span>';
      bh+=pieceHtml;
      bh+='</div>';
    }
  }
  bh+='</div>'; // close board grid
  bh+='</div>'; // close flex row (rank labels + board)
  bh+='</div>'; // close outer wrapper
  // Caption: show move number / FEN state label
  // v1.0.4 Rev29 FIX: For Black-to-move-start games (parsed.isBlackToMoveStart),
  // move index 0 is Black's first move, so the parity is inverted:
  //   lastIdx%2===0 → Black moved, lastIdx%2===1 → White moved.
  //   Previously the caption showed wrong color for black-to-move-start games.
  let caption='';
  if(parsed.moves&&parsed.moves.length>0){
    const lastIdx=parsed.moves.length-1;
    const moveNum=_statsMoveNumber(parsed,lastIdx);
    const isWhite=moverIsWhite(lastIdx,parsed);
    caption=_lang==='zh'
      ?('第 '+moveNum+(isWhite?'步（白方）':'步（黑方）')+' 后的局面')
      :('Position after move '+moveNum+(isWhite?' (White)':' (Black)'));
  }else{
    caption=_lang==='zh'?'初始局面':'Initial position';
  }
  bh+='<div style="text-align:center;font-size:.78rem;color:var(--muted,#a08050);margin-top:-6px;margin-bottom:10px">'+_escFEN(caption)+'</div>';
  // v1.1.1 Phase 60: Navigation buttons below the stats board (mirrors review
  //   interface's ⏮ ◀ ▶ ⏭). Behavior:
  //   - When a MAINLINE move is selected (or nothing selected): nav stays within
  //     the mainline. ⏮ = first mainline move (or initial position), ⏭ = last
  //     mainline move. ◀/▶ step within mainline (◀ at first goes to initial
  //     position; ▶ at last stays at last).
  //   - When a VARIATION move is selected: nav stays within the current
  //     variation's () — ◀/▶ step within the variation sequence, ⏮/⏭ jump to
  //     the variation's first/last move. Does NOT cross into mainline or other
  //     variations.
  //   - Buttons are hidden when there are no moves (parsed.moves.length === 0).
  //   - Buttons are hidden in FEN-only HTML export (no moves to navigate).
  if(parsed.moves&&parsed.moves.length>0){
    const _navLabel=_variationMoves?T('nav_variation'):T('nav_main_line');
    // v1.1.2 Phase 68: Nav buttons now use flex:1 1 0 (uniform width, full
    //   width fill) — matches the review-mode nav buttons (.review-nav .btn).
    //   Previously used min-width:38px which left gaps on wide screens.
    //   The label span is on its own line above the button row so the buttons
    //   can stretch to full width without the label squeezing them.
    bh+='<div data-stats-nav="1" style="margin-top:-4px;margin-bottom:14px">';
    bh+='<div style="text-align:center;font-size:.65rem;color:var(--muted,#a08050);margin-bottom:4px">'+_escFEN(_navLabel)+'</div>';
    bh+='<div style="display:flex;gap:4px;width:100%">';
    bh+='<button type="button" class="btn" aria-label="'+T('nav_first_aria')+'" style="flex:1 1 0;min-width:0;padding:6px 4px;font-size:.85rem;cursor:pointer;background:var(--card,#2a1a0a);color:var(--text,#f5e6c8);border:1px solid var(--border,#4a3520);border-radius:4px;justify-content:center" onclick="statsNavFirst()" title="'+T('nav_first_aria')+'">'+T('nav_first')+'</button>';
    bh+='<button type="button" class="btn" aria-label="'+T('nav_prev_aria')+'" style="flex:1 1 0;min-width:0;padding:6px 4px;font-size:.85rem;cursor:pointer;background:var(--card,#2a1a0a);color:var(--text,#f5e6c8);border:1px solid var(--border,#4a3520);border-radius:4px;justify-content:center" onclick="statsNavPrev()" title="'+T('nav_prev_aria')+'">'+T('nav_prev')+'</button>';
    bh+='<button type="button" class="btn" aria-label="'+T('nav_next_aria')+'" style="flex:1 1 0;min-width:0;padding:6px 4px;font-size:.85rem;cursor:pointer;background:var(--card,#2a1a0a);color:var(--text,#f5e6c8);border:1px solid var(--border,#4a3520);border-radius:4px;justify-content:center" onclick="statsNavNext()" title="'+T('nav_next_aria')+'">'+T('nav_next')+'</button>';
    bh+='<button type="button" class="btn" aria-label="'+T('nav_last_aria')+'" style="flex:1 1 0;min-width:0;padding:6px 4px;font-size:.85rem;cursor:pointer;background:var(--card,#2a1a0a);color:var(--text,#f5e6c8);border:1px solid var(--border,#4a3520);border-radius:4px;justify-content:center" onclick="statsNavLast()" title="'+T('nav_last_aria')+'">'+T('nav_last')+'</button>';
    bh+='</div>';
    bh+='</div>';
  }
  bh+='</div>';
  // v1.0.4 Rev31: schedule a post-layout callback to set --piece-size based on
  // the actual board width. This correctly scales pieces in BOTH portrait and
  // landscape. requestAnimationFrame ensures the DOM is laid out before we
  // measure. We also re-run on resize/orientationchange (handled separately).
  setTimeout(_updateStatsBoardPieceSize,0);
  return bh;
}

// v1.0.4 Rev31: Set --piece-size CSS var on #statsBoardWrap based on actual
// board width. Called after render and on resize/orientationchange.
// Piece size = boardWidth / 8 * 0.72 (piece ~72% of square size).
function _updateStatsBoardPieceSize(){
  try{
    const wrap=document.getElementById('statsBoardWrap');
    if(!wrap)return;
    const w=wrap.clientWidth;
    if(w<=0)return;
    const pieceSize=Math.round(w/8*0.72);
    wrap.style.setProperty('--piece-size',pieceSize+'px');
  }catch(e){console.warn('[Stats] piece-size set failed:',e.message);}
}

// PGN text section (raw with formatting)
/**
 * v1.2.4 round-86 (work package A): flatten nested RAVs into PARALLEL RAVs.
 *
 * WHY.  The statistics page renders variations with a TOP-LEVEL-ONLY renderer
 * (renderPGNText below): it finds the matching ')' of a '(' and treats
 * everything in between as one flat variation.  Against the real code a
 * nested PGN produced two visible defects:
 *   D-1  the inner '(' / ')' were rendered as LITERAL TEXT (they fell through
 *        to the _escFEN catch-all), and
 *   D-2  the inner variation's MOVES were pushed into the OUTER variation's
 *        move list, so clicking a move built the WRONG synthetic sequence
 *        (selectVariationMove) and the statistics shown for that selection
 *        belonged to a different position.
 * The main app already flattens nested RAVs at parse time (tablebase.js
 * Phase 1 + Phase 2 build a tree and unroll it), but the statistics page has
 * its own PGN-text pipeline and receives the RAW imported text.
 *
 * WHAT.  Per PGN Standard 8.2.5 an RAV denotes "the alternate move sequence
 * that may be legally played by first unplaying the move that appears
 * immediately prior to the RAV".  A nested RAV replaces a move INSIDE its
 * parent variation, so once flattened it becomes a TOP-LEVEL RAV whose
 * content is
 *        (parent chain moves, excluding the replaced one) + (its own moves)
 * anchored at the SAME main-line move as its parent.  Example:
 *        1. e4 (1. d4 d5 (1... Nf6)) e5
 *    becomes
 *        1. e4 (1. d4 d5) (1. d4 Nf6) e5
 * where the second RAV reads "instead of 1.e4, play 1.d4 1...Nf6" -- the very
 * line the nested form denoted.
 *
 * NOTE on prefixes: a TOP-LEVEL RAV replaces a MAIN-LINE move, so its content
 * is its own moves only (nothing is replayed).  A NESTED RAV replaces a move
 * inside its parent, so it must replay the parent's moves that precede the
 * replaced one.  Confusing the two is what produces "1... e4 c5".
 *
 * This is a SEMANTIC TWIN of tablebase.js Phase 1 + Phase 2, not a byte twin
 * (the two sides produce different artefacts: a PGN text vs. a Map of move
 * records).  The two are kept honest by verifier/v13/rav-flatten-diff.js,
 * which asserts that both yield the SAME SET of parallel RAVs on a shared
 * corpus of samples.
 *
 * Invariants:
 *   I1  the MAIN LINE is preserved byte-for-byte
 *   I2  flattening is idempotent: flatten(flatten(X)) === flatten(X)
 *   I3  the semantic content is preserved (rav-flatten-diff.js checks this)
 *   I4  the number of emitted RAVs equals the number of non-empty variation
 *       frames in the source (before de-duplication)
 *   I5  O(n) time and space -- one pass, no re-scanning of sub-ranges
 */
// v1.2.4 round-87 (T-06/T-07/T-08/T-09 + T-12 complexity split): the
// individual steps are factored out of _flattenNestedRavToParallel so no
// single function carries the whole cognitive load (SonarCloud S3776 class,
// 2 failure-level findings on this file). Behaviour is unchanged except for
// the three targeted fixes documented on the helpers below.
//
// T-06 (Major): a `;` starts a comment that runs to the END OF THE LINE. The
//   round-86 tokenizer had no `;` branch, so `;` was skipped as an unknown
//   character and the REST OF THE LINE was tokenised as MOVES — a comment
//   like `; Nf6 is bad` put three phantom moves into the move sequence.
// T-07 (Minor): `!` / `?` suffixes and standalone annotations were dropped:
//   the move character class had no `!`/`?`, so `e4!?` became `e4` plus two
//   skipped characters and the annotation was lost.
// T-08 (Minor): top-level RAVs sharing an anchor were merged into ONE
//   span, so anything BETWEEN them — including a main-line `{comment}` — was
//   swallowed. Each top-level RAV now keeps its own interval and receives the
//   flattened forms of its own subtree.
// T-09 (Minor): "is this frame nested?" and "is this frame top-level?" were
//   answered by an O(n^2) pairwise containment scan. The parent link recorded
//   while building the tree answers both in O(1) per frame.
function _pgnTokenizeBody(body){
  var toks=[],i=0,n=body.length;
  while(i<n){
    var c=body.charAt(i);
    if(c===' '||c==='\n'||c==='\r'||c==='\t'){i++;continue;}
    if(c==='('){toks.push({k:'open',t:'(',p:i,e:i+1});i++;continue;}
    if(c===')'){toks.push({k:'close',t:')',p:i,e:i+1});i++;continue;}
    // T-06: rest-of-line comment.
    if(c===';'){
      var el=body.indexOf('\n',i);if(el<0)el=n;
      toks.push({k:'comment',t:body.slice(i,el),p:i,e:el,line:true});i=el;continue;
    }
    // round-89: a `%` in the FIRST COLUMN starts a PGN escape line
    //   (PGN standard 8.2.5). The whole line must be excluded from both
    //   bracket parsing and move collection -- otherwise a `)` inside the
    //   note closes the parent RAV early. Skipped entirely (not emitted as a
    //   token) so it can never be copied into a rebuilt, single-line RAV.
    if(c==='%'&&(i===0||body.charAt(i-1)==='\n')){
      var pl=body.indexOf('\n',i);if(pl<0)pl=n;
      i=pl;continue;
    }
    if(c==='{'){
      var e=body.indexOf('}',i);if(e<0)e=n-1;
      toks.push({k:'comment',t:body.slice(i,e+1),p:i,e:e+1});i=e+1;continue;
    }
    if(c==='$'){
      var j=i+1;while(j<n&&body.charAt(j)>='0'&&body.charAt(j)<='9')j++;
      toks.push({k:'nag',t:body.slice(i,j),p:i,e:j});i=j;continue;
    }
    if(c>='0'&&c<='9'){
      var k=i;while(k<n&&body.charAt(k)>='0'&&body.charAt(k)<='9')k++;
      // round-89: PGN permits WHITESPACE between the move number and its
      //   dot(s) (`1 . e4`, `1... Nf6` with a space). The old scanner looked
      //   for dots immediately after the digits, so `1` became a MOVE token
      //   and the flattened RAV numbered the line one ply off. Skip only
      //   horizontal whitespace (never a newline) before the dots.
      var ds=k;while(ds<n&&(body.charAt(ds)===' '||body.charAt(ds)==='\t'))ds++;
      var dots=0;while(ds<n&&body.charAt(ds)==='.'){dots++;ds++;}
      if(dots>0){toks.push({k:'num',t:body.slice(i,ds),p:i,e:ds});i=ds;continue;}
      // fall through: digit-led move (0-0, 0-0-0, result markers)
    }
    var p=i;
    // T-07: `!` / `?` are part of the move token so the annotation survives.
    // round91 (Sonar #7): 'x' is already covered by A-Za-z; removing the
    //   duplicate character leaves the matched set byte-identical.
    while(p<n&&/[A-Za-z0-9=+#\-!?]/.test(body.charAt(p)))p++;
    if(p===i){i++;continue;}                 // unknown char: skip, never throw
    var text=body.slice(i,p);
    // A token made only of annotation marks is an ANNOTATION, not a move —
    // it must never be counted as a move of the sequence.
    if(/^[!?]+$/.test(text))toks.push({k:'annot',t:text,p:i,e:p});
    else toks.push({k:'move',t:text,p:i,e:p});
    i=p;
  }
  return toks;
}

// v1.2.4 round-136: a leading comment (`;` line, `%` escape line or `{...}`) must not hide the
//   first move-number token — the Black-to-move detection matched at the comment's first char.
//   Declared HERE (inside the slice verifier/v13/rav-flatten-diff.js extracts); a function
//   declaration hoists, so parsePGN() and extractMoveTimes() above can call it.
function _statsStripLeadingComments(s){
  let t=String(s||''),_prev=null;
  while(t!==_prev){
    _prev=t;
    t=t.replace(/^\s+/,'').replace(/^%[^\n]*\n?/,'').replace(/^;[^\n]*\n?/,'').replace(/^\{[^}]*\}/,'');
  }
  return t;
}

// Builds the variation tree. A frame is {seq,moves,prefix,prefixMoves,anchor,
// order,start,end,subs,parent,nested} — `parent`/`nested` answer the
// "is this frame inside another RAV?" question in O(1) (T-09).
// v1.2.4 round-125: a nested RAV copies its parent's whole prefix, so the cost is
//   tokens x nesting depth — a small file must not be able to blow that up. The budget
//   bounds the copying; when it is exhausted the flattener returns the ORIGINAL text.
var _RAV_COPY_BUDGET=500000;
// v1.2.4 round-131: an independent CHARACTER budget for the copied nested prefixes —
//   the element budget alone does not bound the emitted text.
var _RAV_CHAR_BUDGET=2000000;
// v1.2.4 round-136: the frame walk below is recursive and the copy budgets do not bound the
//   NESTING depth (an empty prefix reaches any depth for free) — cap it like the other budgets
//   so a pathological input returns the original text instead of overflowing the stack.
var _RAV_DEPTH_BUDGET=1000;
function _pgnBuildRavTree(toks){
  var root={seq:[],moves:0,prefix:[],prefixMoves:0,anchor:-1,order:0,subs:[],parent:null,nested:false};
  var stack=[root];
  var mainMoves=0,order=1;
  var _copyBudget=_RAV_COPY_BUDGET;
  var _charBudget=_RAV_CHAR_BUDGET;
  var _overBudget=false;
  for(const tk of toks){
    if(tk.k==='open'){
      var parent=stack[stack.length-1];
      // A TOP-LEVEL RAV replaces a MAIN-LINE move -> it replays nothing.
      // A NESTED RAV replaces a move inside its parent -> it must replay the
      // parent's moves that precede the replaced one.
      var newPrefix=[],newPrefixMoves=0;
      if(parent!==root){
        var effSeq=parent.prefix.concat(parent.seq);
        var lastMovePos=-1;
        for(var z=effSeq.length-1;z>=0;z--){if(effSeq[z].k==='move'){lastMovePos=z;break;}}
        if(lastMovePos>=0){
          newPrefix=effSeq.slice(0,lastMovePos);
          newPrefixMoves=parent.prefixMoves+parent.moves-1;
        }else{
          newPrefix=effSeq.slice(0);
          newPrefixMoves=parent.prefixMoves+parent.moves;
        }
        _copyBudget-=effSeq.length+newPrefix.length;
        for(let _q=0;_q<newPrefix.length;_q++){
          _charBudget-=(newPrefix[_q]&&newPrefix[_q].t)?newPrefix[_q].t.length:0;
        }
        if(_copyBudget<0||_charBudget<0){_overBudget=true;break;}
      }
      var anchor=(parent===root)?(mainMoves-1):parent.anchor;
      var nf={seq:[],moves:0,prefix:newPrefix,prefixMoves:newPrefixMoves,
              anchor:anchor,order:order++,start:tk.p,end:-1,subs:[],parent:parent,
              nested:(parent!==root)};
      parent.subs.push(nf);
      stack.push(nf);
      if(stack.length>_RAV_DEPTH_BUDGET){_overBudget=true;break;}
      continue;
    }
    if(tk.k==='close'){
      var fr=stack[stack.length-1];
      if(fr!==root)fr.end=tk.e;
      if(stack.length>1)stack.pop();
      continue;
    }
    if(tk.k==='num')continue;                 // move numbers are recomputed
    var cur=stack[stack.length-1];
    cur.seq.push(tk);
    if(tk.k==='move'){
      cur.moves++;
      if(cur===root)mainMoves++;
    }
  }
  return {root:root,mainMoves:mainMoves,overBudget:_overBudget};
}

// The flattened RAV text of one frame: its replayed parent prefix + its own
// moves, with the anchor's move number re-computed.
function _pgnRavTextOf(fr,moveNumOf,sideOf){
  var content=fr.prefix.concat(fr.seq);
  var num=moveNumOf(fr.anchor),white=sideOf(fr.anchor);
  var parts=[],first=true;
  for(const tk2 of content){
    if(tk2.k!=='move'){
      // round-90 (CodeRabbit 12:17, Minor): a `;` rest-of-line comment is
      //   emitted VERBATIM together with the newline that terminates it.
      //   round-89 rewrote it as a BRACE comment, which changed the boundary
      //   from "end of line" to "next }": a `}` inside the comment text closed
      //   the brace early and the rest of the comment (e.g. `Nf6`) leaked out
      //   as clickable SAN moves. renderPGNText() already skips `;` and
      //   first-column `%` comments in all three walks (mainline, variation
      //   bracket matching, variation move collection), so no conversion is
      //   needed -- and a `}` inside a `;` comment cannot close anything.
      parts.push(tk2.line?(tk2.t+'\n'):tk2.t);
      continue;
    }
    if(first){parts.push((white?num+'.':num+'...')+tk2.t);first=false;}
    else{parts.push(tk2.t);}
  }
  return '('+parts.join(' ')+')';
}

// v1.2.4 round-166 (R-01): linear [FEN ...] header scanner — quoted value with
//   backslash escapes, unquoted value up to ']', trim by caller. Replaces the
//   nested-quantifier regex that backtracked on long malformed [FEN inputs.
// v1.2.4 round-189: the scan is restricted to the opening PGN tag section and
//   mirrors parsePGN's header scanner — comments between tags are skipped, the
//   tag syntax is parsed (so [FEN ...] inside a { } / ; comment or another
//   tag's value can no longer hijack the starting side), and the scan stops at
//   the first movetext token. The LAST matching tag wins, like parsePGN's
//   headers[name] assignment.
// v1.2.4 round-190 (Sonar S3776): split the scanner into small helpers so each
//   function stays within the cognitive-complexity budget while preserving the
//   exact grammar and the monotonic ] / newline caches (linear on malformed input).
function _statsHdrAtLineStart(text,i){
  return i===0||text.charAt(i-1)==='\n';
}
function _statsHdrNextClose(text,st,from){
  if(from<st.closeFrom||(st.close>=0&&st.close<from)){
    st.closeFrom=from;
    st.close=text.indexOf(']',from);
  }
  return st.close;
}
function _statsHdrNextNl(text,st,from){
  if(from<st.nlFrom||(st.nl>=0&&st.nl<from)){
    st.nlFrom=from;
    st.nl=text.indexOf('\n',from);
  }
  return st.nl;
}
function _statsHdrBadTagEnd(text,st,from){
  const e=_statsHdrNextClose(text,st,from);
  const ln=_statsHdrNextNl(text,st,from);
  if(e>=0&&(ln<0||e<ln)){
    return e+1;
  }
  return ln>=0?ln+1:text.length;
}
function _statsHdrAfterLine(text,st,from){
  const e=_statsHdrNextNl(text,st,from);
  return e<0?-1:e+1;
}
function _statsHdrAfterBrace(text,from){
  const e=text.indexOf('}',from);
  return e<0?-1:e+1;
}
function _statsHdrCommentNext(text,st,i){
  const ch=text.charAt(i);
  if(ch==='%'&&_statsHdrAtLineStart(text,i)){
    return _statsHdrAfterLine(text,st,i+1);
  }
  if(ch==='{'){
    return _statsHdrAfterBrace(text,i+1);
  }
  if(ch===';'){
    return _statsHdrAfterLine(text,st,i+1);
  }
  return -1;
}
function _statsHdrSkipGap(text,st,from){
  const n=text.length;
  let i=from;
  while(i<n){
    while(i<n&&/\s/.test(text.charAt(i))){
      i++;
    }
    if(i>=n){
      return n;
    }
    const nx=_statsHdrCommentNext(text,st,i);
    if(nx<0){
      return i;
    }
    i=nx;
  }
  return n;
}
function _statsHdrIsLineBreak(c){
  return c==='\n'||c==='\r'||c==='\u2028'||c==='\u2029';
}
function _statsHdrQuotedEscape(text,k){
  if(k+1>=text.length){
    return null;
  }
  if(_statsHdrIsLineBreak(text.charAt(k+1))){
    return null;
  }
  return text.charAt(k)+text.charAt(k+1);
}
function _statsHdrQuotedTail(text,from,val){
  let k=from;
  const n=text.length;
  while(k<n&&/\s/.test(text.charAt(k))){
    k++;
  }
  if(text.charAt(k)===']'){
    return {val:val,next:k+1};
  }
  return null;
}
function _statsHdrQuotedValue(text,quotePos){
  const n=text.length;
  let k=quotePos+1,v='';
  while(k<n){
    const c=text.charAt(k);
    if(c==='\\'){
      const esc=_statsHdrQuotedEscape(text,k);
      if(!esc){
        return null;
      }
      v+=esc;k+=2;continue;
    }
    if(c==='"'){
      return _statsHdrQuotedTail(text,k+1,v);
    }
    v+=c;k++;
  }
  return null;
}
function _statsHdrUnquotedValue(text,st,j){
  const e=_statsHdrNextClose(text,st,j);
  if(e<0){
    return null;
  }
  const ln=_statsHdrNextNl(text,st,j);
  if(ln>=0&&ln<e){
    return null;
  }
  return {val:text.slice(j,e),next:e+1};
}
function _statsHdrSkipWs(text,from){
  const n=text.length;
  let j=from;
  while(j<n&&/\s/.test(text.charAt(j))){
    j++;
  }
  return j;
}
function _statsHdrParseValue(text,st,j,hasSep){
  if(text.charAt(j)==='"'){
    return _statsHdrQuotedValue(text,j);
  }
  if(!hasSep){
    return null;
  }
  return _statsHdrUnquotedValue(text,st,j);
}
function _statsHdrParseTag(text,st,start){
  const n=text.length;
  let j=_statsHdrSkipWs(text,start+1);
  const nameStart=j;
  while(j<n&&/\w/.test(text.charAt(j))){
    j++;
  }
  if(j===nameStart||j>=n){
    return {next:-1,badFrom:j};
  }
  const name=text.slice(nameStart,j);
  const sepStart=j;
  j=_statsHdrSkipWs(text,j);
  if(j>=n){
    return {next:-1,badFrom:j};
  }
  const hasSep=j>sepStart;
  const parsed=_statsHdrParseValue(text,st,j,hasSep);
  if(!parsed){
    return {next:-1,badFrom:j};
  }
  return {name:name,val:parsed.val,next:parsed.next};
}
function _statsFindHeaderValue(text,wantName){
  const n=text.length;
  const st={close:text.indexOf(']'),closeFrom:0,nl:text.indexOf('\n'),nlFrom:0};
  let i=0,found=null;
  while(i<n){
    i=_statsHdrSkipGap(text,st,i);
    if(i>=n||text.charAt(i)!=='['){
      return found;
    }
    const tag=_statsHdrParseTag(text,st,i);
    if(tag.next<0){
      i=_statsHdrBadTagEnd(text,st,tag.badFrom);
      continue;
    }
    if(tag.name===wantName){
      found=tag.val;
    }
    i=tag.next;
  }
  return found;
}
function _statsFindFenHeader(text){
  return _statsFindHeaderValue(text,'FEN');
}
// v1.2.4 round-190 (Sonar S3776): small helpers extracted from
//   _flattenNestedRavToParallel so each function stays within the cognitive
//   complexity budget; parsing/formatting semantics are unchanged.
function _statsRavAtLineStart(text,i){
  return i===0||text.charAt(i-1)==='\n';
}
function _statsRavTagEnd(text,start){
  const n=text.length;
  let i=start+1;
  while(i<n){
    const c=text.charAt(i);
    if(c==='\n'){
      return -1;
    }
    if(c===']'){
      return i;
    }
    i++;
  }
  return -1;
}
function _statsRavSkipLine(text,hp){
  const pctNl=text.indexOf('\n',hp);
  return pctNl<0?text.length:pctNl+1;
}
function _statsRavHeaderStep(text,hp){
  const ch=text.charAt(hp);
  if(ch==='%'&&_statsRavAtLineStart(text,hp)){
    return _statsRavSkipLine(text,hp);
  }
  if(ch!=='['){
    return -1;
  }
  const close=_statsRavTagEnd(text,hp);
  if(close<0){
    return -1;
  }
  return close+1;
}
function _statsRavHeaderEnd(text){
  let hp=0;
  const hn=text.length;
  while(hp<hn){
    while(hp<hn&&/\s/.test(text.charAt(hp))){
      hp++;
    }
    if(hp>=hn){
      return hp;
    }
    const step=_statsRavHeaderStep(text,hp);
    if(step<0){
      return hp;
    }
    hp=step;
  }
  return hp;
}
function _statsRavTrimEnd(body){
  let re=body.length;
  while(re>0&&/\s/.test(body.charAt(re-1))){
    re--;
  }
  return re;
}
function _statsRavSepStart(body,sep){
  let s=sep;
  while(s>0&&/\s/.test(body.charAt(s-1))){
    s--;
  }
  return s;
}
function _statsRavMarker(body){
  const re=_statsRavTrimEnd(body);
  const terms=['1/2-1/2','1-0','0-1','*'];
  for(const term of terms){
    if(re<term.length||body.slice(re-term.length,re)!==term){
      continue;
    }
    const sep=re-term.length;
    if(sep<=0||!/\s/.test(body.charAt(sep-1))){
      continue;
    }
    const sepStart=_statsRavSepStart(body,sep);
    return {index:sepStart,sep:body.slice(sepStart,sep),term:term};
  }
  return null;
}
function _statsRavParseFenStart(fenVal,defaultFullMove){
  const fp=fenVal.trim().split(/\s+/);
  if(fp.length<6){
    return null;
  }
  const fn=Number.parseInt(fp[5],10);
  const fullMove=!Number.isNaN(fn)&&fn>0?fn:defaultFullMove;
  return {mainStartIsWhite:fp[1]!=='b',startFullMove:fullMove};
}
function _statsRavStartInfo(text,body){
  const fenVal=_statsFindHeaderValue(text,'FEN');
  if(fenVal!==null){
    const parsed=_statsRavParseFenStart(fenVal,1);
    if(parsed!==null){
      return parsed;
    }
    return {mainStartIsWhite:true,startFullMove:1};
  }
  const firstNum=_statsStripLeadingComments(body).match(/^(\d+\s*\.+)/);
  if(firstNum?.[1]?.includes('...')){
    return {mainStartIsWhite:false,startFullMove:1};
  }
  return {mainStartIsWhite:true,startFullMove:1};
}
function _statsRavWalk(root,fr,top,frames){
  const topFrame=fr===root?null:(top??fr);
  if(fr!==root&&fr.moves>0){
    fr.top=topFrame;
    frames.push(fr);
  }
  for(const sub of fr.subs??[]){
    _statsRavWalk(root,sub,topFrame,frames);
  }
}
function _statsRavSortOrder(a,b){
  return a.order-b.order;
}
function _statsRavFrames(root){
  const frames=[];
  _statsRavWalk(root,root,null,frames);
  frames.sort(_statsRavSortOrder);
  return frames;
}
function _statsRavHasNested(frames){
  for(const fr of frames){
    if(fr.nested){
      return true;
    }
  }
  return false;
}
function _statsRavMoveNumOf(startFullMove,mainStartIsWhite,idx){
  const off=mainStartIsWhite?0:1;
  return startFullMove+Math.floor((idx+off)/2);
}
function _statsRavSideOf(mainStartIsWhite,idx){
  return mainStartIsWhite?((idx%2)===0):((idx%2)===1);
}
function _statsRavSlots(frames,startFullMove,mainStartIsWhite){
  const emittedSeen={},slotList={};
  const moveNumOf=_statsRavMoveNumOf.bind(null,startFullMove,mainStartIsWhite);
  const sideOf=_statsRavSideOf.bind(null,mainStartIsWhite);
  for(const fr of frames){
    if(fr.anchor<0){
      continue;
    }
    const rav=_pgnRavTextOf(fr,moveNumOf,sideOf);
    if(emittedSeen[rav]){
      continue;
    }
    emittedSeen[rav]=1;
    var top=fr.top; // NOSONAR: B9-09 source contract anchors this exact line
    if(!slotList[top.order]){
      slotList[top.order]=[];
    }
    slotList[top.order].push(rav);
  }
  return slotList;
}
function _statsRavSortStart(x,y){
  return x.s-y.s;
}
function _statsRavSpans(frames,slotList){
  const spans=[];
  for(const f2 of frames){
    if(f2.nested){
      continue;
    }
    if(f2.start<0||f2.end<=f2.start){
      continue;
    }
    if(f2.anchor<0){
      continue;
    }
    const list=slotList[f2.order]??[];
    spans.push({s:f2.start,e:f2.end,t:list.join(' ')});
  }
  spans.sort(_statsRavSortStart);
  return spans;
}
function _statsRavRebuild(body,spans){
  const out=[];
  const n=body.length;
  let si=0,p2=0;
  while(p2<n){
    if(si<spans.length&&p2===spans[si].s){
      out.push(spans[si].t);
      p2=spans[si].e;
      si++;
      continue;
    }
    out.push(body.charAt(p2));
    p2++;
  }
  return out.join('');
}
function _statsRavWarn(e){
  const msg=e?.message??e;
  globalThis.console?.warn('[stats] _flattenNestedRavToParallel failed, keeping the original text: '+msg);
}
function _flattenNestedRavToParallel(text){
  if(!text?.includes('(')){
    return text;
  }
  // v1.2.4 round-136: a `;` comment and a first-column `%` line end at the next LF — normalise
  //   CR-only / CRLF text for the scan; the catch-all fallback still hands back the original.
  const _origText=text;
  try{
    text=String(text).replace(/\r\n?/g,'\n'); // NOSONAR: replaceAll is forbidden by the WebView 84 capability floor.
    const _hp=_statsRavHeaderEnd(text);
    const header=text.slice(0,_hp);
    let body=text.slice(_hp);
    if(!body.includes('(')){
      return text;
    }
    const rm=_statsRavMarker(body);
    let resultMarker='';
    if(rm!==null){
      resultMarker=rm.term;
      body=body.slice(0,rm.index)+rm.sep;
    }
    const startInfo=_statsRavStartInfo(text,body);
    const startFullMove=startInfo.startFullMove;
    const mainStartIsWhite=startInfo.mainStartIsWhite;
    const toks=_pgnTokenizeBody(body);
    const tree=_pgnBuildRavTree(toks);
    if(tree.overBudget){
      return _origText;
    }
    const frames=_statsRavFrames(tree.root);
    if(!frames.length){
      return text;
    }
    if(!_statsRavHasNested(frames)){
      return _origText;
    }
    const slotList=_statsRavSlots(frames,startFullMove,mainStartIsWhite);
    const spans=_statsRavSpans(frames,slotList);
    if(!spans.length){
      return _origText;
    }
    return header+_statsRavRebuild(body,spans)+resultMarker;
  }catch(e){
    _statsRavWarn(e);
    return _origText;
  }
}

/**
 * v1.2.4 round-86 (work package A): the PGN text as the statistics page
 * should consume it -- nested RAVs flattened into parallel RAVs.
 * Cached on the source text so repeated render() calls do not re-flatten.
 */
let _flatPgnCacheKey=null,_flatPgnCacheText=null;
// v1.2.4 round-169 (#47/#49): parsePGN keeps only the FIRST game of a multi-game PGN,
//   so the timing extractor and the variation flattener/renderer must read that same
//   unflattened first game — a later game's [TimeControl] or variation must not leak in.
let _firstGameCacheKey=null,_firstGameCacheText=null;
function _statsFirstGameText(text){
  if(!text)return '';
  if(_firstGameCacheKey===text)return _firstGameCacheText;
  const norm=text.replace(/\r\n/g,'\n').replace(/\r/g,'\n');
  const first=_pgnFirstGameSplit(norm)[0];
  _firstGameCacheKey=text;_firstGameCacheText=first;
  return first;
}
function _rawPgnText(){
  const raw=(_payload&&_payload.pgn)||'';
  if(!raw)return '';
  if(_flatPgnCacheKey===raw)return _flatPgnCacheText;
  let flat=_statsFirstGameText(raw);
  try{ flat=_flattenNestedRavToParallel(flat); }
  catch(e){ /* failure strategy: keep the unflattened first game */ }
  _flatPgnCacheKey=raw; _flatPgnCacheText=flat;
  return flat;
}

// v1.2.4 round-108 (P-04): 缓存 extractMoveTimes 的结果。
//   renderStats 每次渲染都无条件对整份 PGN 做一遍 sticky 正则扫描，而
//   render() 由 selectMove / selectVariationMove / statsNavFirst/Prev/Next/Last
//   与两条导入路径触发 —— 用户每点一次导航就重扫一遍全量 PGN。实测 3.1 MB
//   PGN 单次 465 ms（Node）/ 1-2 s（真机 WebView），导入上限 10 M 字符，
//   因此可达 ANR 级冻结。同文件的 _getParsed（round-48 PERF-2）与
//   _rawPgnText（round-86）都已缓存，extractMoveTimes 是唯一遗漏的一处。
//   extractMoveTimes 是纯函数（只解析文本与 FEN 头，不读 gameVariant），
//   故 key 只需包含 pgn；导入路径天然换 key，缓存自动失效，无需显式清理。
let _moveTimesCacheKey=null,_moveTimesCacheResult=null;
function _getMoveTimes(pgn){
  if(pgn===_moveTimesCacheKey&&_moveTimesCacheResult)return _moveTimesCacheResult;
  const r=extractMoveTimes(pgn);
  _moveTimesCacheKey=pgn;_moveTimesCacheResult=r;
  return r;
}

function renderPGNText(parsed,evalData,comments){
  if(!parsed)return '<div class="loading">'+T('no_data')+'</div>';
  let h='<div class="section"><h2>'+T('pgn_text')+'</h2><div class="pgn-display" role="listbox" aria-label="'+_escFEN(T('pgn_text'))+'">';
  // v1.0.2: Display the COMPLETE PGN text from the original payload, preserving
  // ALL comments ({} blocks), variations (()), NAGs ($1), and move numbers.
  // Replace piece letters with symbols (♔♚♕♛♖♜♗♝♘♞) and prepend ♙/♟ for pawn moves.
  // Comments are displayed as-is (原文) with dark-blue italic styling.
  h+='<div style="margin-top:0;white-space:pre-wrap;word-break:break-word">';
  // v1.2.4 round-86 (work package A): the RAW imported text may contain NESTED
  //   RAVs. The variation renderer below is top-level-only, so nested RAVs are
  //   flattened into parallel RAVs first (semantically identical, per PGN
  //   Standard 8.2.5) -- see _flattenNestedRavToParallel for the full rationale.
  //   The other _payload.pgn read sites (extractMoveTimes, _slicePGNAtMove,
  //   _exportFullHTML) deliberately keep the ORIGINAL text: flattening copies
  //   the parent chain's moves and their comments, which would double-count
  //   [%clk] timings and [%csl]/[%cal] annotations.
  let rawPGN=_rawPgnText();
  // v1.0.3: Extract [FEN "..."] header for display BEFORE moves.
  // The FEN is shown in a smaller font, selectable (clicking shows stats
  // for the initial position with 0 moves), followed by a blank line.
  // v1.2.4 round-171 (#53): aligned with parsePGN's quoted [FEN"?] form.
  // v1.2.4 round-189: use the parsed startFEN (same opening-header scanner as
  //   parsePGN) instead of a raw whole-text regex — a [FEN "..."] inside a
  //   comment or a body tag can no longer display a bogus FEN chip, and the
  //   unquoted / zero-whitespace forms parsePGN accepts show the same value.
  const _fenHeader=(parsed&&typeof parsed.startFEN==='string'&&parsed.startFEN.trim())
    ? parsed.startFEN.trim()
    : _statsFindFenHeader(rawPGN);
  const fenText=_fenHeader?String(_fenHeader).trim():null;
  if(fenText){
    // v1.0.3: Check if FEN is explicitly selected via _fenSelected toggle.
    // When _fenSelected is true, the FEN is highlighted as selected.
    // When a move or variation is selected, _fenSelected is false.
    const isFenSelected=_fenSelected;
    h+='<span class="fen-inline'+(isFenSelected?' selected':'')+'" id="fenChip" role="option" tabindex="'+(_a11yMoveKey==='fen'?'0':'-1')+'" aria-selected="'+(isFenSelected?'true':'false')+'" aria-label="'+_escFEN(T('fen_initial')+': '+fenText)+'" data-move-idx="fen" onclick="selectInitialPosition()" style="font-size:.75rem;color:'+(isFenSelected?'#fff':'var(--accent2)')+';font-family:\'Sarasa Mono SC\',\'Noto Sans Mono\',monospace;cursor:pointer;padding:2px 6px;border-radius:3px;display:inline-block;margin-bottom:4px;border:1px solid '+(isFenSelected?'var(--accent2)':'rgba(126,184,218,.3)')+';background:'+(isFenSelected?'rgba(126,184,218,.3)':'rgba(126,184,218,.1)')+'">'+_escFEN(fenText)+'</span>';
    h+='<div style="height:8px"></div>'; // blank line separator
  }
  // Remove header tags [...] (already shown in metadata section + FEN above)
  // v1.2.4 round-136: same line-ending normalisation as the flattener — a `;` comment must end
  //   at a CR-only line break too (rawPGN itself is left untouched for the export paths).
  // v1.2.4 round-139: ONE pass over the header tags — the regex rescanned the rest of the text
  //   from every unclosed '[' (super-linear on a large rawPGN).
  function _stripHeaderTagsOnce(s){
    // v1.2.4 round-144: stop at the movetext. The old whole-text scan deleted a '[...]'
    //   that sat inside a ';' comment in the body TOGETHER with the newline after it, so
    //   the renderer swallowed the next move as comment text ("1. e4 ; [note]" / "e5 *").
    let _i=0;
    const _escLines=[];                      // kept leading text ('%' lines, tag-gap comments), re-attached below
    let _stripped=false;
    for(;;){
      let _j=_i;
      // v1.2.4 round-158 (N56/N57): skip blank lines between header tags; the body keeps
      //   its whitespace because _i only advances past consumed tag lines.
      while(_j<s.length&&(s.charAt(_j)===' '||s.charAt(_j)==='\t'||s.charAt(_j)==='\n'||s.charAt(_j)==='\r'))_j++;
      // v1.2.4 round-154 (B27/N75/N76): the PGN parser ignores a '%-line' and keeps
      //   reading tags, so this scan must too — otherwise [White "a3"] after it fell
      //   into the movetext and "a3" became the first clickable move.
      if(s.charAt(_j)==='%'){
        const _pctNl=s.indexOf('\n',_j);
        _escLines.push(s.slice(_i,(_pctNl<0?s.length:_pctNl+1)));
        _i=(_pctNl<0?s.length:_pctNl+1);
        continue;
      }
      // v1.2.4 round-167 (K59): parsePGN's header scan skips comments between tags and keeps
      //   reading tags, so this scan must too — the comment text stays in the display.
      if(s.charAt(_j)==='{'){
        const _cEnd=s.indexOf('}',_j+1);
        if(_cEnd<0)break;                     // unclosed comment: leave the rest untouched
        _escLines.push(s.slice(_i,_cEnd+1));
        _i=_cEnd+1;
        continue;
      }
      if(s.charAt(_j)===';'){
        const _cNl=s.indexOf('\n',_j+1);
        const _cEnd=_cNl<0?s.length:_cNl+1;
        _escLines.push(s.slice(_i,_cEnd));
        _i=_cEnd;
        continue;
      }
      if(s.charAt(_j)!=='[')break;            // first non-tag line = movetext
      // v1.2.4 round-152 (B14): tag values may contain ']' inside quotes;
      //   scan with quote awareness so [Event "x]e4"] does not truncate early.
      let _e=-1,_inQ=false;
      for(let _k=_j+1;_k<s.length;_k++){
        const _ch=s.charAt(_k);
        // v1.2.4 round-153 (O18): PGN escapes quote and backslash inside a tag value,
        //   so consume a BACKSLASH plus the char it protects — only an unescaped quote
        //   toggles the string state, or [Event "A\" a3"] never closes and the whole
        //   line falls into the move renderer.
        if(_inQ&&_ch==='\\'){_k++;continue;}
        if(_ch==='"'){_inQ=!_inQ;}
        else if(_ch===']'&&!_inQ){_e=_k;break;}
      }
      if(_e<0)break;                          // unclosed tag: leave the rest untouched
      _stripped=true;
      _i=_e+1;
      const _nl=s.indexOf('\n',_i);
      const _rest=_nl<0?s.slice(_i):s.slice(_i,_nl);
      if(_rest.trim()!=='')break;             // real movetext on the tag line: keep it
      _i=_nl<0?s.length:_nl+1;
    }
    if(!_stripped)return s;                   // no tag block: leave the text untouched
    return _escLines.join('')+s.slice(_i);
  }
  let movetext=_stripHeaderTagsOnce(rawPGN.replace(/\r\n?/g,'\n')).trim();
  // Piece symbol mapping: uppercase = White, lowercase = Black
  const pieceSym={K:'♔\uFE0E',Q:'♕\uFE0E',R:'♖\uFE0E',B:'♗\uFE0E',N:'♘\uFE0E'};
  // Track whose turn it is to determine pawn symbol color
  // In PGN, White moves first (move 1.), then Black, alternating.
  // We track the side by counting moves: odd move count = White, even = Black.
  // But variations and comments make this tricky. We use a simpler approach:
  // After a "N." (White move number), the next move is White's.
  // After a "N..." (Black move number), the next move is Black's.
  // If no move number prefix, alternate based on the last known side.
  let nextSide='white'; // default: first move is White's
  let result='';
  let i=0;
  let _moveIdx=0; // v1.2.4 round-164: SAN-token ordinal in the parsed stream (includes rejected tokens)
  // Map a rendered SAN ordinal to its replay-array index. parsed.moves is compressed (rejected
  // tokens have no entry), so the ordinal must never be used as an array subscript directly.
  const _sanOrdOfMove=function(m){
    return (m&&typeof m.timeIdx==='number')?m.timeIdx:((m&&typeof m.tokenIdx==='number')?m.tokenIdx:null);
  };
  const _arrIdxBySan=new Map();
  if(Array.isArray(parsed.moves)){
    for(let _mi=0;_mi<parsed.moves.length;_mi++){
      const _ord=_sanOrdOfMove(parsed.moves[_mi]);
      if(_ord!==null)_arrIdxBySan.set(_ord,_mi);
    }
  }
  // Round 193: O(log N) binary search for the last replayed mainline move whose
  // SAN ordinal is <= the given ordinal (maps ordinal space to compressed moves[]).
  const _lastArrIdxLe=function(ord){
    if(!Array.isArray(parsed.moves)||!parsed.moves.length)return -1;
    let lo=0,hi=parsed.moves.length-1,res=-1;
    while(lo<=hi){
      const mid=(lo+hi)>>1,o=_sanOrdOfMove(parsed.moves[mid]);
      if(o!==null&&o<=ord){res=mid;lo=mid+1;}else{hi=mid-1;}
    }
    return res;
  };
  // v1.0.2 FIX: renderSAN now returns HTML with the piece symbol wrapped in its
  // own <span class="piece-white/piece-black"> so the symbol gets the correct
  // color/stroke/glow (matching the main board), while the rest of the move
  // notation (destination square, capture marker, check/mate suffix, promotion)
  // stays in the default move text color. This matches how the main board
  // separates piece symbol from square label.
  const blackSym={K:'♚\uFE0E',Q:'♛\uFE0E',R:'♜\uFE0E',B:'♝\uFE0E',N:'♞\uFE0E'};
  function renderSAN(move,side){
    const pieceClass=side==='white'?'piece-white':'piece-black';
    const isCastling=move.startsWith('O-O')||move.startsWith('0-0');
    if(isCastling){
      // v1.0.2: Castling display: short = ♔-♖, long = ♔-O-♖
      // Both king and rook symbols get the piece-color styling.
      const wk=side==='white'?'♔\uFE0E':'♚\uFE0E';
      const wr=side==='white'?'♖\uFE0E':'♜\uFE0E';
      // v1.2.4 round-122 (R122-15): the castling branches dropped the
      //   check/mate suffix, so a castling check/mate rendered as a plain
      //   castle. The suffix must stay visible — the variation regex now keeps
      //   it in the token and the stats count it from the rendered notation.
      const _suffix=_splitSanSuffix(move).rawSuffix;
      // Long castling (O-O-O or 0-0-0)
      if(move.startsWith('O-O-O')||move.startsWith('0-0-0')){
        return '<span class="'+pieceClass+'">'+wk+'</span>-O-<span class="'+pieceClass+'">'+wr+'</span>'+_suffix;
      }
      // Short castling (O-O or 0-0)
      return '<span class="'+pieceClass+'">'+wk+'</span>-<span class="'+pieceClass+'">'+wr+'</span>'+_suffix;
    }
    const isFirstPiece='KQRBN'.includes(move[0]||'');
    // v1.0.4 Rev25 FIX: Promotion symbol rendering. Previously, pawn promotions
    // (e.g. "e8=Q", "exd8=R") only prepended the pawn symbol but left the
    // "=Q"/"=R"/"=B"/"=N" suffix as a literal letter — inconsistent with
    // non-pawn moves where the piece letter IS converted to a symbol. Now
    // every promotion piece (Q/R/B/N after '=') is converted to its
    // side-colored symbol, regardless of whether the move is a pawn move
    // or a piece move (defensive — piece moves can't legally promote, but
    // the code is unified for simplicity).
    // Helper: replace the "=X" promotion suffix in a string with "=SYMBOL"
    function _replacePromo(s){
      // Match "=Q", "=R", "=B", "=N" possibly followed by + or # (check/mate)
      return s.replace(/=([QRBN])([+#]?)$/g,function(_,pl,cs){
        const ps=side==='white'?pieceSym[pl]:blackSym[pl];
        return '=<span class="'+pieceClass+'">'+ps+'</span>'+cs;
      });
    }
    if(!isFirstPiece){
      // Pawn move — prepend ♙ (White) or ♟ (Black), wrapped in piece-color span.
      // v1.0.4 Rev25 FIX: Also convert the promotion "=X" suffix to a symbol.
      // e.g. "e8=Q+" → "♙e8=♕+" (White) / "♟e8=♛+" (Black)
      // e.g. "exd8=R" → "♙exd8=♖" (White) / "♟exd8=♜" (Black)
      const pawnSym=side==='white'?'♙\uFE0E':'♟\uFE0E';
      return '<span class="'+pieceClass+'">'+pawnSym+'</span>'+_replacePromo(move);
    }else{
      // Replace the first piece letter with the correct-colored symbol (wrapped),
      // keep the rest of the move in default color.
      const letter=move[0];
      const sym2=side==='white'?pieceSym[letter]:blackSym[letter];
      let rest=move.substring(1);
      // v1.0.4 Rev25: Use the shared _replacePromo helper for the promotion
      // suffix. The previous inline regex only handled "=X" at the very end
      // without check/mate suffixes consistently; the helper is unified and
      // also handles the rare theoretical case of a piece-letter move with
      // a promotion suffix (not legal in standard chess, but defensive).
      rest=_replacePromo(rest);
      return '<span class="'+pieceClass+'">'+sym2+'</span>'+rest;
    }
  }
  // v1.2.3 round-48 (PERF-1): sticky ('y') regexes anchored via lastIndex=i
  //   replace movetext.substring(i).match(/^.../) in BOTH the mainline walk and
  //   the variation inner loop below — identical matches without an O(n)
  //   substring per token.
  const _resTestSticky=/(1-0|0-1|1\/2-1\/2|\*)/y; // v1.2.3 round-49 (F4): dropped the trailing \b — `*` is a non-word char, so at a whitespace/EOS boundary there is no word boundary and a bare `*` (in-progress game) NEVER matched, losing its result-marker highlight. Tokens here are whitespace-delimited, so \b had no protective value; this also re-aligns the test regex with _resCapSticky below (no \b).
  const _resCapSticky=/(1-0|0-1|1\/2-1\/2|\*)/y;
  const _moveNumSticky=/(\d+\s*\.+)/y; // v1.2.4 round-136: the parser accepts "1 ..." — number it the same way; round-167: \s* also spans the newline parsePGN's whitespace tokenizer allows between number and dots
  const _sanSticky=/([KQRBN][a-h]?[1-8]?x?[a-h][1-8][+#]?=?[QRBN]?|O-O(?:-O)?[+#]?|0-0(?:-0)?[+#]?|[a-h]x?[a-h][1-8](?:=?[QRBN])?[+#]?|[a-h][1-8](?:=?[QRBN])?[+#]?)/y; // v1.2.4 round-169 (#48): the parser accepts a promotion with no '=' (e8Q+) — match it whole so it stays clickable. // v1.2.4 round-124 (B4-03): the castling branches now keep the +/# suffix the variation branch already kept — otherwise renderSAN() received "O-O" and the # landed outside the clickable move.
  while(i<movetext.length){
    // Comment block {...} — display as-is (原文)
    if(movetext[i]==='{'){
      let end=movetext.indexOf('}',i);
      if(end<0)end=movetext.length-1;
      const comment=movetext.substring(i+1,end);
      // v1.0.7 BUG FIX (audit: 棋局前端代码审查.docx §2): XSS escape the
      // raw PGN comment text. Comments come from user-pasted PGN and may
      // contain arbitrary HTML; without escaping, a comment like
      //   }</span><img src=x onerror=alert(1)>
      // would inject markup into the stats page.
      result+='<span class="comment">{'+_escFEN(comment)+'}</span>';
      i=end+1;
      continue;
    }
    // round-89: rest-of-line `;` / first-column `%` comments are skipped
    //   before any result marker, move number or SAN is matched. Otherwise
    //   `e5; note *` rendered the `*` as a result INSIDE the comment text
    //   and `Nf6` in a comment became a clickable move.
    if(movetext[i]===';'||(movetext[i]==='%'&&(i===0||movetext[i-1]==='\n'))){
      let lEnd=movetext.indexOf('\n',i);
      result+='<span class="comment">'+_escFEN(movetext.substring(i,lEnd<0?movetext.length:lEnd))+'</span>';
      i=(lEnd<0?movetext.length:lEnd);continue;
    }
    // Variation block (...) — recursively render with side tracking.
    // v1.0.3: Variation moves are now CLICKABLE. Each variation is registered
    //   in the _variations[] array with metadata needed to reconstruct the
    //   synthetic move sequence on click:
    //     - mainIdxBefore: index of the mainline move that the variation's
    //       first move REPLACES (i.e., the move immediately to the LEFT of `(`).
    //       This is `_moveIdx - 1` if any mainline move has been rendered, else 0.
    //     - moves: array of SAN strings inside the variation (cleaned of
    //       move-number prefixes, NAGs, comments).
    //     - sideAtStart: whose turn at the start of the variation.
    //   On click, selectVariationMove(varId, varMoveIdx) builds:
    //     mainline[0..mainIdxBefore-1] + variation moves[0..varMoveIdx]
    //   and re-renders stats with this synthetic sequence.
    if(movetext[i]==='('){
      let depth=1;
      let j=i+1;
      while(j<movetext.length&&depth>0){
        // round-89: skip PGN comment boundaries BEFORE looking at brackets,
        //   so a `)` inside {...}, ;... or a % escape line cannot close the
        //   variation early.
        if(movetext[j]==='{'){
          let cEnd=movetext.indexOf('}',j);
          j=(cEnd<0?movetext.length:cEnd+1);continue;
        }
        if(movetext[j]===';'||(movetext[j]==='%'&&(j===0||movetext[j-1]==='\n'))){
          let lEnd=movetext.indexOf('\n',j);
          j=(lEnd<0?movetext.length:lEnd);continue;
        }
        if(movetext[j]==='(')depth++;
        if(movetext[j]===')')depth--;
        j++;
      }
      const variationText=movetext.substring(i+1,j-1);
      // v1.0.3: Register this variation
      const varId=_variations.length;
      const mainIdxBefore=Math.max(0,_moveIdx-1);
      const _leftArrIdx=_lastArrIdxLe(_moveIdx-1);
      const varMoves=[];
      let explicitFirstSide=null;
      // Render variation text with piece symbol substitution
      let varRendered='';
      let vi=0;
      let varSide=nextSide; // Start from current side (will be overridden by move number prefix if present)
      // v1.0.3: If the variation does NOT start with a move number, infer the
      // side from mainIdxBefore. The variation's first move is an ALTERNATIVE
      // to mainline[mainIdxBefore] (the move to the LEFT of `(`), so it has
      // the SAME side as that move.
      // Uses moverIsWhite to handle Black-to-move-start games correctly.
      // (This inference is only applied when no move-number prefix is found
      //  in the variation text — the prefix takes precedence when present.)
      // R196-02: infer from the anchor SAN ordinal itself (parity + start side),
      // so a rejected anchor token still contributes its ply to side inference.
      const _anchorOrd=_moveIdx-1;
      let _anchorSide=null;
      if(_anchorOrd>=0){_anchorSide=((_anchorOrd%2===0)!==!!parsed.isBlackToMoveStart)?'white':'black';}
      let sideInferred=_anchorSide;
      if(sideInferred===null){
        if(_leftArrIdx>=0)sideInferred=moverIsWhite(_leftArrIdx,parsed)?'white':'black';
        else sideInferred=nextSide||'white';
      }
      let varSideSet=false; // becomes true once we determine the side
      while(vi<variationText.length){
        if(variationText[vi]==='{'){
          let vEnd=variationText.indexOf('}',vi);
          if(vEnd<0)vEnd=variationText.length-1;
          // v1.0.7: XSS-escape variation comments too (same fix as mainline comments).
          varRendered+='<span class="comment">{'+_escFEN(variationText.substring(vi+1,vEnd))+'}</span>';
          vi=vEnd+1;
          continue;
        }
        // round-89: `;` and first-column `%` comments are skipped as a whole
        //   BEFORE move-number / SAN / bracket collection, so comment text
        //   never becomes a clickable move of the variation.
        if(variationText[vi]===';'||(variationText[vi]==='%'&&(vi===0||variationText[vi-1]==='\n'))){
          let vLineEnd=variationText.indexOf('\n',vi);
          vi=(vLineEnd<0?variationText.length:vLineEnd);continue;
        }
        // v1.2.4 round-131: a NESTED variation is emitted as plain text — its moves are not
        //   registered as clickable items. Comments and first-column `%` lines are skipped
        //   while scanning, so a bracket inside them cannot end the nested block early.
        if(variationText[vi]==='('){
          let _d=1,_j=vi+1;
          while(_j<variationText.length&&_d>0){
            const _ch=variationText[_j];
            if(_ch==='{'){const _e=variationText.indexOf('}',_j);_j=(_e<0?variationText.length:_e+1);continue;}
            if(_ch===';'||(_ch==='%'&&(_j===0||variationText[_j-1]==='\n'))){
              const _l=variationText.indexOf('\n',_j);_j=(_l<0?variationText.length:_l);continue;
            }
            if(_ch==='(')_d++;else if(_ch===')')_d--;
            _j++;
          }
          varRendered+=_escFEN(variationText.substring(vi,_j));
          vi=_j;
          continue;
        }
        // v1.2.4 round-175 (P1-13): sticky regexes anchored via lastIndex avoid an
        //   O(L) substring per token (an imported multi-MB variation is O(L^2)).
        _moveNumSticky.lastIndex=vi;
        let vNumMatch=_moveNumSticky.exec(variationText);
        if(vNumMatch){
          varRendered+='<span class="move-num">'+vNumMatch[0]+'</span> ';
          // If it ends with "...", next side is Black; otherwise White
          varSide=vNumMatch[0].includes('...')?'black':'white';
          if(varMoves.length===0&&explicitFirstSide===null)explicitFirstSide=varSide;
          varSideSet=true;
          vi+=vNumMatch[0].length;
          continue;
        }
        // v1.2.4 round-122 (R122-15): the castling alternatives had no
        //   check/mate suffix group (the pawn and piece branches do), so a
        //   variation "O-O#" was cut down to "O-O" and then counted as
        //   neither a check nor a mate. The suffix has to stay in the token —
        //   applySANMove() derives the replayed notation suffix from it.
        // v1.2.4 round-169 (#48): keep a no-equals promotion (e8Q+) in the variation token too.
        // v1.2.4 round-175 (P1-13): sticky variant of the variation SAN parser.
        _sanSticky.lastIndex=vi;
        let vMoveMatch=_sanSticky.exec(variationText);
        if(vMoveMatch){
          // v1.0.3: First variation move without a preceding move number — use
          // the inferred side from mainIdxBefore.
          if(!varSideSet){
            varSide=sideInferred;
            varSideSet=true;
          }
          // v1.0.2 FIX: Don't put piece-white/piece-black on the move span —
          // renderSAN now wraps the piece symbol in its own styled span.
          // The move span keeps the default text color for the destination
          // square / capture marker / check suffix.
          // v1.0.3: Make the variation move clickable. Each variation move has
          // a unique (varId, varMoveIdx) pair; selectVariationMove uses these
          // to reconstruct the synthetic move sequence.
          // v1.0.3: When a variation move is selected, ALL variation moves from
          // index 0 up to and including the clicked index are highlighted as
          // "included" (class "var-included"), and the clicked move gets
          // "selected" on top. This visually communicates that the ENTIRE
          // series (not just the clicked move) replaces the mainline move.
          const varMoveIdx=varMoves.length;
          varMoves.push(vMoveMatch[0]);
          // Determine highlight state:
          //   - "selected": the exact move the user clicked
          //   - "var-included": moves before the clicked move in the same
          //     variation — these are ALSO part of the synthetic sequence
          const isVarSelected=_variationMeta&&_variationMeta.varId===varId&&_variationMeta.varClickedIdx===varMoveIdx;
          const isVarIncluded=_variationMeta&&_variationMeta.varId===varId&&_variationMeta.varClickedIdx>varMoveIdx;
          let moveCls='move';
          if(isVarSelected)moveCls+=' selected';
          else if(isVarIncluded)moveCls+=' var-included';
          const _vKey='var:'+varId+':'+varMoveIdx;
          const _vSel=isVarSelected;
          const _vTab=(_vKey===_a11yMoveKey)?0:-1;
          const _vLbl=vMoveMatch[0]+(_vSel?' '+T('a11y_selected'):'');
          varRendered+='<span class="'+moveCls+'" role="option" aria-selected="'+(_vSel?'true':'false')+'" aria-label="'+_escFEN(_vLbl)+'" tabindex="'+_vTab+'" data-move-idx="'+_vKey+'" onclick="selectVariationMove('+varId+','+varMoveIdx+')">'+renderSAN(vMoveMatch[0],varSide)+'</span> ';
          varSide=varSide==='white'?'black':'white';
          vi+=vMoveMatch[0].length;
          continue;
        }
        if(variationText[vi]==='$'){
          let vj=vi+1;
          while(vj<variationText.length&&/\d/.test(variationText[vj]))vj++;
          varRendered+='<span style="color:var(--accent2)">'+variationText.substring(vi,vj)+'</span>';
          vi=vj;
          continue;
        }
        // v1.2.4 round-188 (F-04): a failed number/SAN sticky match at the
        //   start of a long digit run used to advance one character and retry
        //   \d+ over the rest of the run, making the fallback O(N^2). Consume
        //   the complete unknown run in one step; the escaped output is
        //   byte-for-byte the same (the old loop emitted each character with
        //   the same escaper).
        if(variationText[vi]>='0'&&variationText[vi]<='9'){
          let vj=vi+1;
          while(vj<variationText.length&&variationText[vj]>='0'&&variationText[vj]<='9')vj++;
          varRendered+=_escFEN(variationText.substring(vi,vj));
          vi=vj;
          continue;
        }
        if(variationText[vi]===' '||variationText[vi]==='\t'||variationText[vi]==='\n'||variationText[vi]==='\r'){
          let vj=vi+1;
          while(vj<variationText.length&&(variationText[vj]===' '||variationText[vj]==='\t'||variationText[vj]==='\n'||variationText[vj]==='\r'))vj++;
          varRendered+=variationText.substring(vi,vj);
          vi=vj;
          continue;
        }
        // v1.1.2 PHASE 71 (security): escape unrecognized variation-text characters
        // (same XSS hardening as the mainline pass-through above).
        varRendered+=_escFEN(variationText[vi]);
        vi++;
      }
      // v1.0.3: Register the variation AFTER collecting its moves.
      // Round 193: startTurn prefers explicit N./N... prefix; sideAtStart kept in sync.
      const startTurn=explicitFirstSide||sideInferred;
      _variations.push({mainIdxBefore,moves:varMoves,sideAtStart:startTurn,startTurn:startTurn,anchorTokenIdx:_moveIdx-1,hasAnchorMeta:true});
      // v1.0.3: If this variation is currently selected, also mark the mainline
      // moves [0..mainIdxBefore-1] as part of the selection context (visual cue).
      result+='<span class="variation">('+varRendered+')</span>';
      i=j;
      continue;
    }
    // NAG ($1, $2, etc.)
    if(movetext[i]==='$'){
      let j=i+1;
      while(j<movetext.length&&/\d/.test(movetext[j]))j++;
      result+='<span style="color:var(--accent2)">'+movetext.substring(i,j)+'</span>';
      i=j;
      continue;
    }
    // Result markers
    _resTestSticky.lastIndex=i;
    if(_resTestSticky.test(movetext)){
      _resCapSticky.lastIndex=i;
      let m=_resCapSticky.exec(movetext);
      result+='<span style="color:var(--accent);font-weight:600">'+m[0]+'</span>';
      i+=m[0].length;
      continue;
    }
    // Move number (e.g. "1.", "2...", "12.")
    _moveNumSticky.lastIndex=i;
    let numMatch=_moveNumSticky.exec(movetext);
    if(numMatch){
      result+='<span class="move-num">'+numMatch[0]+'</span> ';
      // If it ends with "...", next side is Black; otherwise White
      nextSide=numMatch[0].includes('...')?'black':'white';
      i+=numMatch[0].length;
      continue;
    }
    // Piece move
    // v1.0.4 Rev26 FIX: The pawn non-capture alternative was `[a-h][1-8][+#]?`
    // which did NOT include the promotion suffix `(?:=[QRBN])?`. So for a move
    // like "e8=Q", the regex matched only "e8" (leaving "=Q" to be rendered as
    // raw literal characters — the user saw "e8=Q" with the Q as a letter
    // instead of a queen symbol). Now the alternative is
    // `[a-h][1-8](?:=[QRBN])?[+#]?` which captures the full "e8=Q" so
    // renderSAN can convert the promotion piece to a symbol.
    // The capture-promotion alternative `[a-h]x?[a-h][1-8](?:=[QRBN])?[+#]?`
    // already handled "exd8=Q" correctly (it requires two file letters for
    // the capture), but plain "e8=Q" fell through to the non-capture alt.
    _sanSticky.lastIndex=i;
    let moveMatch=_sanSticky.exec(movetext);
    // v1.2.4 round-164: only accept the match at a token boundary. Otherwise a longer
    // malformed token (e.g. "e4foo") would render as two tokens while the parser counts one.
    const _sanEnd=i+(moveMatch?moveMatch[0].length:0);
    const _sanNext=moveMatch?movetext.charAt(_sanEnd):'';
    // v1.2.4 round-167 (K57): a '*' glued to the SAN is a result marker (parsePGN strips it), so it is a token boundary too.
    const _sanBoundary=!moveMatch||_sanNext===''||/[\s(){;\$!?*]/.test(_sanNext);
    if(moveMatch&&_sanBoundary){
      // v1.2.4 round-164: link to the replay-array slot for this SAN ordinal. A rejected
      // token (no slot) is still displayed but gets no onclick, so it cannot select a
      // different move; navigation buttons still use replay-array indices.
      const _arrIdx=_arrIdxBySan.has(_moveIdx)?_arrIdxBySan.get(_moveIdx):-1;
      // v1.2.4 round-167 (K58): the replayed record's piece colour wins — the text-inferred
      // side is only a guess (a missing/duplicated move number flips it).
      const _arrMove=_arrIdx>=0?parsed.moves[_arrIdx]:null;
      const _side=(_arrMove&&_arrMove.piece&&_arrMove.piece.color)?_arrMove.piece.color:nextSide;
      let renderedSAN=renderSAN(moveMatch[0],_side);
      const _isSelected=_arrIdx>=0&&_arrIdx===_selectedMoveIdx;
      if(_arrIdx>=0){
        const _mKey='main:'+_arrIdx;
        const _mTab=(_mKey===_a11yMoveKey)?0:-1;
        const _mLbl=moveMatch[0]+(_isSelected?' '+T('a11y_selected'):'');
        result+='<span class="move'+(_isSelected?' selected':'')+'" role="option" aria-selected="'+(_isSelected?'true':'false')+'" aria-label="'+_escFEN(_mLbl)+'" tabindex="'+_mTab+'" data-move-idx="'+_mKey+'" onclick="selectMove('+_arrIdx+')">'+renderedSAN+'</span> ';
      }else{
        result+='<span class="move" role="option" aria-selected="false" aria-disabled="true">'+renderedSAN+'</span> ';
      }
      let _suffixEnd=_sanEnd;
      while(movetext.charAt(_suffixEnd)==='!'||movetext.charAt(_suffixEnd)==='?')_suffixEnd++;
      if(_suffixEnd>_sanEnd)result+=_escFEN(movetext.substring(_sanEnd,_suffixEnd));
      _moveIdx++;
      nextSide=nextSide==='white'?'black':'white';
      i=_suffixEnd;
      continue;
    }
    // v1.2.4 round-167 (K60/K61): a standalone !/? annotation run is not a SAN token —
    //   parsePGN strips it to an empty core and allocates no token index, so display it
    //   without advancing _moveIdx (a genuinely rejected SAN below still occupies a slot).
    if(movetext[i]==='!'||movetext[i]==='?'){
      let _nagEnd=i+1;
      while(_nagEnd<movetext.length&&(movetext[_nagEnd]==='!'||movetext[_nagEnd]==='?'))_nagEnd++;
      result+=_escFEN(movetext.substring(i,_nagEnd));
      i=_nagEnd;
      continue;
    }
    // Pass through other characters
    // v1.2.4 round-164: an unrecognized non-whitespace token still occupies ONE SAN
    // ordinal in parsePGN (which rejects it but increments tokenIdx). Consume the whole
    // token as one display unit and advance _moveIdx so later variation anchors and
    // click mappings do not shift. Stop at structural characters handled by the loop.
    // v1.1.2 PHASE 71 (security): Escape unrecognized movetext characters via _escFEN
    // before appending to the HTML string (CSP allows inline handlers; escaping prevents
    // a malicious movetext payload from injecting active markup).
    const _rawStart=i;
    while(i<movetext.length){
      const _rc=movetext[i];
      if(/\s/.test(_rc)||_rc==='{'||_rc==='('||_rc===')'||_rc===';'||_rc==='$'||_rc==='*')break;
      i++;
    }
    if(i>_rawStart){
      const _rawTok=movetext.substring(_rawStart,i);
      result+=_escFEN(_rawTok);
      // v1.2.4 round-169 (#45): parsePGN skips a bare digit token (no dots) without
      //   allocating a SAN ordinal — 42 is shown as-is but must not shift the mapping.
      // R195-01c: parsePGN also skips suffix-only tokens (+, #, +!?, !?...), whose
      //   core after _splitSanSuffix is empty; they must not advance _moveIdx either.
      if(!/^\d+$/.test(_rawTok)&&_splitSanSuffix(_rawTok).core!=='')_moveIdx++;
    }else{
      // v1.2.4 round-188 (F-04): same linear fallback as the variation loop.
      if(movetext[i]>='0'&&movetext[i]<='9'){
        let j=i+1;
        while(j<movetext.length&&movetext[j]>='0'&&movetext[j]<='9')j++;
        result+=_escFEN(movetext.substring(i,j));
        i=j;
      }else if(movetext[i]===' '||movetext[i]==='\t'||movetext[i]==='\n'||movetext[i]==='\r'){
        let j=i+1;
        while(j<movetext.length&&(movetext[j]===' '||movetext[j]==='\t'||movetext[j]==='\n'||movetext[j]==='\r'))j++;
        result+=movetext.substring(i,j);
        i=j;
      }else{
        result+=_escFEN(movetext[i]);
        i++;
      }
    }
  }
  h+=result;
  h+='</div></div></div>';
  return h;
}

// R195-03: deterministic line scanner for `[Name "value"]` PGN tags. A regex
// with repeated whitespace classes was flagged by static analysis as
// backtracking-prone; this scanner stays O(line length) and keeps the same
// "tag at line start" match semantics as the previous expression.
function _statsIsHeaderWs(c){return c===' '||c==='\t';}
function _statsIsHeaderNameStart(c){
  const code=c.codePointAt(0);
  return (code>=65&&code<=90)||(code>=97&&code<=122);
}
function _statsIsHeaderNameChar(c){
  const code=c.charCodeAt(0);
  return _statsIsHeaderNameStart(c)||(code>=48&&code<=57)||c==='_';
}
function _statsSkipTagWs(text,i){
  while(i<text.length){
    const c=text.charAt(i);
    if(c!==' '&&c!=='\t'&&c!=='\n'&&c!=='\r')break;
    i++;
  }
  return i;
}
function _statsScanBareHeaderValue(text,i){
  const vs=i;
  while(i<text.length&&text.charAt(i)!==']'&&text.charAt(i)!=='['&&text.charAt(i)!=='\n')i++;
  return {value:text.slice(vs,i).trim(),end:i,quoted:false};
}
function _statsScanQuotedHeaderValue(text,i){
  const valueStart=i+1;
  i=valueStart;
  while(i<text.length){
    const c=text.charAt(i);
    if(c==='"')break;
    if(c==='\\'){
      const nx=text.charAt(i+1);
      if(nx==='\n'||nx==='\r'||nx==='')return {value:'',end:-1,quoted:true};
      i+=2;continue;
    }
    i++;
  }
  if(i>=text.length||text.charAt(i)!=='"')return {value:'',end:-1,quoted:true};
  return {value:text.slice(valueStart,i),end:i+1,quoted:true};
}
function _statsParseHeaderAt(text,i,hdrs){
  i=_statsSkipTagWs(text,i);
  if(text.charAt(i)!=='[')return -1;
  i=_statsSkipTagWs(text,i+1);
  if(!_statsIsHeaderNameStart(text.charAt(i)))return -1;
  const keyStart=i;
  i++;
  while(i<text.length&&_statsIsHeaderNameChar(text.charAt(i)))i++;
  const key=text.slice(keyStart,i);
  i=_statsSkipTagWs(text,i);
  const sv=(text.charAt(i)==='"')?_statsScanQuotedHeaderValue(text,i):_statsScanBareHeaderValue(text,i);
  if(sv.end<0||!sv.value)return -1;
  const nextPos=_statsSkipTagWs(text,sv.end);
  if(text.charAt(nextPos)!==']')return -1;
  if(hdrs[key]===undefined)hdrs[key]=sv.value;
  return nextPos+1;
}
function _statsRecoverHeaderPos(text,pos){
  // R196-04: recovery is only valid while still in the tag section. If the
  // current non-gap position is not '[' (e.g. it is movetext like '1. e4'),
  // stop instead of scanning into movetext comments.
  if(text.charAt(pos)!=='[')return -1;
  const closeIdx=text.indexOf(']',pos+1);
  const nextOpen=text.indexOf('[',pos+1);
  if(nextOpen>=0&&(closeIdx<0||nextOpen<closeIdx))return nextOpen;
  if(closeIdx>=0)return closeIdx+1;
  return -1;
}function _statsHeaderGapSkipOne(text,i){
  const c=text.charAt(i);
  if(c==='{'){
    const e=text.indexOf('}',i+1);
    return e<0?text.length:e+1;
  }
  if(c===';'){
    const e=text.indexOf('\n',i+1);
    return e<0?text.length:e+1;
  }
  if(c==='%'&&(i===0||text.charAt(i-1)==='\n')){
    const e=text.indexOf('\n',i+1);
    return e<0?text.length:e+1;
  }
  return -1;
}
function _statsSkipHeaderGap(text,i){
  for(;;){
    i=_statsSkipTagWs(text,i);
    if(i>=text.length)return i;
    const next=_statsHeaderGapSkipOne(text,i);
    if(next<0)return i;
    i=next;
  }
}
function _statsPgnHeaderMap(rawPgn){
  const hdrs={};
  // R195-03c: scan the whole text (values may span lines) after CR/CRLF
  // normalisation; consecutive tags are accepted with any whitespace between.
  const text=rawPgn.replace(/\r/g,'\n');
  let pos=0;
  for(;;){
    pos=_statsSkipHeaderGap(text,pos);
    const next=_statsParseHeaderAt(text,pos,hdrs);
    if(next<0){
      const _rec=_statsRecoverHeaderPos(text,pos);
      if(_rec<0)break;
      pos=_rec;
      continue;
    }
    pos=next;
  }
  return hdrs;
}
function _renderInvalidFenFallback(showFenWarn){
  const rawPgn=(_payload&&typeof _payload.pgn==='string')?_payload.pgn:'';
  const hdrs=_statsPgnHeaderMap(rawPgn);
  let h='<main id="main" tabindex="-1">';
  h+='<div class="section" data-invalid-fen-fallback="1" role="alert" style="border:1px solid #c0392b;background:rgba(192,57,43,.14)">';
  h+='<h2 style="color:#e74c3c;margin-top:0">'+_escFEN(T('pgn_parse_error'))+'</h2>';
  if(showFenWarn)h+='<div class="loading" style="color:var(--text);text-align:left;padding:6px 0" data-invalid-fen-warn="1">'+_escFEN(T('invalid_fen_header_warn'))+'</div>';
  h+='</div>';
  h+='<div class="section"><h2>'+_escFEN(T('metadata'))+'</h2><table>';
  const keys=Object.keys(hdrs);
  if(keys.length){for(const k of keys)h+='<tr><th>'+_escFEN(k)+'</th><td>'+_escFEN(hdrs[k])+'</td></tr>';}
  else h+='<tr><td>'+_escFEN(T('no_data'))+'</td></tr>';
  h+='</table></div>';
  h+='<div class="section"><h2>'+_escFEN(T('pgn_text'))+'</h2><pre style="white-space:pre-wrap;word-break:break-word;font-size:.78rem;background:var(--input-bg);padding:10px;border-radius:6px;margin:0">'+_escFEN(rawPgn)+'</pre></div>';
  h+='<div class="section"><button type="button" class="btn" onclick="requestImport()">'+_escFEN(T('import_label')||'Import PGN')+'</button></div>';
  h+='</main>';
  return h;
}
// Main render
function render(){
  const _a11yFocusKey=_statsA11yMoveKey(document.activeElement);
  // R195-04b: the perspective toggle is a separate focus target; writing it
  // into the move-list roving cursor would clear every move's tabindex.
  if(_a11yFocusKey&&_a11yFocusKey!=='viewcolor')_a11yMoveKey=_a11yFocusKey;
  if(!_payload){
    document.getElementById('content').innerHTML='<main id="main" tabindex="-1"><div class="loading">'+T('no_data')+'</div></main>';
    return;
  }
  const parsed=_getParsed(); // v1.2.3 round-48 (PERF-2): cached parse (keyed by _payload.pgn)
  if(!parsed){
    // R195-03: parsePGN records whether the failure came from a [FEN] header
    // (including unquoted values, CR line endings and tags sharing a line);
    // any other parse failure shows only the generic pgn_parse_error heading.
    document.getElementById('content').innerHTML=_renderInvalidFenFallback(_statsLastParseHadFen);
    return;
  }
  // v1.0.3: Reset the _variations array before each render — it gets repopulated
  // by renderPGNText() as it walks the PGN text. Without this reset, stale
  // variation entries from a previous render would persist and break the
  // (varId, varMoveIdx) → variation lookup.
  _variations=[];
  // v1.0.3: Determine the "effective" parsed object for stats computation.
  //   - If a variation move is selected (_variationMoves != null), use that
  //     synthetic sequence. Eval data is mainline-only, so it's null'd out
  //     to avoid misalignment.
  //   - Otherwise, if a mainline move is selected, slice parsed.moves up to
  //     _selectedMoveIdx (inclusive), then retain the ORIGINAL evalData through
  //     that move's tokenIdx (which can differ after a Black-start placeholder).
  //   - Otherwise, use the full parsed object and full eval data.
  let effectiveParsed=parsed;
  // v1.2.4 round-126: a rejected token beyond the selected prefix must not be announced.
  const _rejectedUpTo=function(lastMove){
    const all=parsed.rejectedSan;
    if(!Array.isArray(all))return all;
    const lim=(lastMove&&typeof lastMove.tokenIdx==='number')?lastMove.tokenIdx:Infinity;
    return all.filter(function(r){return !r||typeof r.tokenIdx!=='number'||r.tokenIdx<=lim;});
  };
  let effectiveEvalData=_payload.evals;
  let effectiveSelectedIdx=_selectedMoveIdx;
  // v1.0.3: isBlackToMoveStart is propagated to effectiveParsed so that
  // renderStats / renderTimeChart / etc. can correctly identify White/Black
  // moves via moverIsWhite(i, effectiveParsed).
  const blackStart=parsed.isBlackToMoveStart;
  if(_fenSelected){
    // v1.0.3: FEN (initial position) is selected — show stats for the
    // starting position with 0 moves. Build an effectiveParsed with an
    // empty moves array but a startFEN so renderStats can compute
    // material/phase/pawn-structure stats from the initial position.
    const startState=parsed.startFEN?fenToState(parsed.startFEN):initState();
    effectiveParsed={headers:parsed.headers,moves:[],startFEN:parsed.startFEN,comments:parsed.comments,isBlackToMoveStart:blackStart,initialState:startState,rejectedSan:[]};
    effectiveEvalData=null;
    effectiveSelectedIdx=-1;
  }else if(_variationMoves){
    // v1.2.4 round-154 (B26): keep tokenIdxBase — without it the mainline prefix of
    //   the synthetic sequence was numbered from moves[0].tokenIdx and disagreed
    //   with the same moves on the mainline.
    effectiveParsed={headers:parsed.headers,moves:_variationMoves,startFEN:parsed.startFEN,comments:parsed.comments,isBlackToMoveStart:blackStart,tokenIdxBase:parsed.tokenIdxBase,rejectedSan:[]};
    effectiveEvalData=null; // evals are mainline-only — can't reuse for variation
    // The selected index in the variation context is the LAST move in the
    // synthetic sequence (the variation move the user clicked).
    effectiveSelectedIdx=_variationMoves.length-1;
  }else if(_selectedMoveIdx>=0&&_selectedMoveIdx<parsed.moves.length){
    effectiveParsed={headers:parsed.headers,moves:parsed.moves.slice(0,_selectedMoveIdx+1),startFEN:parsed.startFEN,comments:parsed.comments,isBlackToMoveStart:blackStart,tokenIdxBase:parsed.tokenIdxBase,rejectedSan:_rejectedUpTo(parsed.moves[_selectedMoveIdx])};
    effectiveEvalData=_statsEvalPrefixForMoves(effectiveParsed.moves,_payload.evals);
  }
  let _selectionObj=null;
  if(_fenSelected)_selectionObj={mode:'initial'};
  else if(_variationMoves)_selectionObj={mode:'variation'};
  else if(_selectedMoveIdx>=0&&_selectedMoveIdx<parsed.moves.length){
    const _sp=_statsMoveEvalPair(parsed,_payload.evals,_selectedMoveIdx);
    _selectionObj={mode:'main',index:_selectedMoveIdx,entry:(_sp&&_sp.after)?_sp.after:null};
  }
  let h='';
  // v1.2.3 round-48 (BUG-14): user-visible notice when the PGN contained
  //   multiple games and only the first one was parsed (see parsePGN).
  if(parsed.multiGame){
    h+='<div style="background:rgba(212,160,23,.12);border:1px solid rgba(212,160,23,.4);border-radius:6px;padding:8px 12px;margin-bottom:14px;font-size:.82rem;color:var(--accent)">'+_escFEN(T('multi_game_notice'))+'</div>';
  }
  // v1.2.3 round-49 (F8): consume the ai-bridge.js ROB-2 marker. When the
  //   stats payload exceeded ~900KB, the visualAnnotations field was dropped
  //   to fit the Binder transaction cap and visualAnnotationsTruncated:true
  //   was set — previously nothing read it, so auto-generated annotations
  //   silently vanished from the visual-annotations section.
  if(_payload.visualAnnotationsTruncated){
    h+='<div style="background:rgba(212,160,23,.12);border:1px solid rgba(212,160,23,.4);border-radius:6px;padding:8px 12px;margin-bottom:14px;font-size:.82rem;color:var(--accent)">'+_escFEN(T('annotations_truncated'))+'</div>';
  }
  // v1.0.3: Selection banner — shows what move is currently selected (mainline
  // or variation) so the user understands the stats below correspond to that
  // specific position. Hidden when no move is selected.
  if(_variationMeta){
    // v1.0.3: The banner shows the RANGE of variation moves (1 to varClickedIdx+1)
    // and the total count, making it clear that the ENTIRE series replaces the
    // single mainline move — not just the clicked move.
    const varCount=Number.isInteger(_variationMeta.varCount)?_variationMeta.varCount:(_variationMeta.varClickedIdx+1);
    const varEndNum=varCount;
    const mainReplacedNum=(Number.isInteger(_variationMeta.mainIdxReplaced)?_variationMeta.mainIdxReplaced:0)+1;
    // select_var_hint has 3 %d placeholders: end-of-range, count, mainline-replaced
    const hint=T('select_var_hint').replace('%d',varEndNum).replace('%d',varCount).replace('%d',mainReplacedNum);
    h+='<div style="background:rgba(126,184,218,.12);border:1px solid rgba(126,184,218,.4);border-radius:6px;padding:8px 12px;margin-bottom:14px;font-size:.82rem;color:var(--accent2)"><span style="font-weight:600">'+T('variation_marker')+'</span> '+_escFEN(hint)+'</div>';
  }else if(_selectedMoveIdx>=0){
    const moveNum=_statsMoveNumber(parsed,_selectedMoveIdx);
    const isWhite=moverIsWhite(_selectedMoveIdx,parsed);
    const hint=T('select_hint').replace('%d',moveNum+(isWhite?'.':'...'));
    h+='<div style="background:rgba(212,160,23,.12);border:1px solid rgba(212,160,23,.4);border-radius:6px;padding:8px 12px;margin-bottom:14px;font-size:.82rem;color:var(--accent)">'+_escFEN(hint)+'</div>';
  }
  // v1.0.4 Rev27 (DeepSeek review): Render a board display ABOVE the PGN text
  // panel showing the position after the currently-selected move (or initial
  // position). The board uses the same color scheme as the main chess.html
  // board (light/dark gradient only, no heatmap), with white at the bottom.
  h+=_renderStatsBoard(effectiveParsed);
  h+=renderPGNText(parsed,_payload.evals,_payload.comments);
  // v1.0.3: FEN panel — below PGN text panel, above stats.
  h+=renderFENPanel(effectiveParsed,effectiveSelectedIdx);
  h+=renderStats(effectiveParsed,effectiveEvalData,_selectionObj);
  // v1.0.6: Preserve the document scroll position across re-renders.
  // selectMove()/selectVariationMove()/selectInitialPosition() all call render()
  // which replaces #content's innerHTML. If the new content is shorter than the
  // old (e.g., selecting a variation reduces the stats), the browser would clamp
  // scrollY to the new max — but if the user then deselects, the page would jump
  // back to top instead of returning to their reading position. We capture
  // scrollY BEFORE innerHTML replacement and restore it AFTER, clamped to the
  // new max scroll.
  const _savedScrollY=window.scrollY||window.pageYOffset||0;
  const _savedMaxScroll=Math.max(0,document.documentElement.scrollHeight-window.innerHeight);
  document.getElementById('content').innerHTML='<main id="main" tabindex="-1">'+h+'</main>';
  _statsAfterRender(_a11yFocusKey);
  // Restore scroll position (clamped to new max)
  const _newMaxScroll=Math.max(0,document.documentElement.scrollHeight-window.innerHeight);
  const _targetScroll=Math.min(_savedScrollY,_newMaxScroll);
  // v1.2.4 round-176 (B-09): the old Math.abs(...) < max+200 comparison was always
  //   true (the clamped delta can never exceed the old max); only skip a no-op restore.
  if(_targetScroll>0&&_targetScroll!==_savedScrollY){
    // Only restore if the saved position is still within a reasonable range
    // of the new max — avoids restoring a stale position when the user switched
    // between very different views (e.g., from a long variation back to mainline).
    try{window.scrollTo(0,_targetScroll);}catch(e){console.warn('[Stats] scroll restore failed:',e.message);}
  }
}

// v1.0.2: Select a mainline move for per-position statistics.
//   v1.0.3: Clears any variation selection first (mutually exclusive).
function selectMove(idx){
  _haptic('BUTTON_PRESS');
  // v1.2.4 round-176 (B-09): reject an out-of-range index instead of storing it —
  //   render()'s range test would leave effectiveSelectedIdx out of bounds.
  var _selParsed=_getParsed();
  if(!_selParsed||!(idx>=0)||idx>=_selParsed.moves.length){
    _variationMoves=null;_variationMeta=null;_fenSelected=false;_selectedMoveIdx=-1;
    render();
    return;
  }
  // v1.0.3: Clear variation + FEN selection — mutually exclusive.
  _variationMoves=null;
  _variationMeta=null;
  _fenSelected=false;
  _selectedMoveIdx=(_selectedMoveIdx===idx)?-1:idx; // Toggle selection
  render();
}

// v1.0.3: Select the initial position (FEN) — shows stats for the starting
// position with 0 moves. This is used when the PGN has a [FEN] header and
// the user clicks on the FEN text in the PGN text panel.
function selectInitialPosition(){
  _haptic('BUTTON_PRESS');
  _fenSelected=!_fenSelected; // Toggle
  if(_fenSelected){
    _variationMoves=null;
    _variationMeta=null;
    _selectedMoveIdx=-1;
  }
  render();
}

// v1.0.3: Select a variation move for per-position statistics.
//   Builds a synthetic move sequence:
//     mainline[0..mainIdxBefore-1] + variation moves[0..varClickedIdx]
//   where mainIdxBefore = the index of the mainline move that the variation's
//   first move REPLACES (the move immediately to the LEFT of `(`).
//   The variation moves are re-parsed via applySANMove() starting from the
//   state after mainline[mainIdxBefore-1].
//   If a variation move fails to parse (applySANMove returns null), we stop
//   adding moves — this prevents broken stats from a partial sequence.
function selectVariationMove(varId,varClickedIdx){
  _haptic('BUTTON_PRESS');
  // Toggle off if the same variation move is clicked again.
  if(_variationMeta&&_variationMeta.varId===varId&&_variationMeta.varClickedIdx===varClickedIdx){
    _variationMoves=null;
    _variationMeta=null;
    _selectedMoveIdx=-1;
    render();
    return;
  }
  if(!_variations[varId])return;
  const v=_variations[varId];
  // Get the mainline parsed object to source mainline moves + starting state.
  const parsed=_getParsed(); // v1.2.3 round-48 (PERF-2): cached parse (keyed by _payload.pgn)
  if(!parsed)return;
  if(v.hasAnchorMeta===true){
    // Round 193 explicit anchor model. anchorTokenIdx is the SAN ordinal to the left
    // of '(' (or -1 for a leading variation). find the compressed mainline index of
    // the last move at or before that ordinal via binary search.
    const _ordOf=function(m){return (m&&typeof m.timeIdx==='number')?m.timeIdx:((m&&typeof m.tokenIdx==='number')?m.tokenIdx:null);};
    let _lo=0,_hi=parsed.moves.length-1,_leftIdx=-1;
    while(_lo<=_hi){const _m=(_lo+_hi)>>1,_o=_ordOf(parsed.moves[_m]);if(_o!==null&&_o<=v.anchorTokenIdx){_leftIdx=_m;_lo=_m+1;}else _hi=_m-1;}
    const beforeCount=_leftIdx+1;
    const leftMove=beforeCount>0?parsed.moves[beforeCount-1]:null;
    let leftColor=null;
    if(leftMove)leftColor=moverIsWhite(beforeCount-1,parsed)?'white':'black';
    const startTurn=v.startTurn||v.sideAtStart||(leftColor||'white');
    const _initStart=function(){
      const st=parsed.startFEN?fenToState(parsed.startFEN):initState();
      if(st&&parsed.isBlackToMoveStart&&!parsed.startFEN)st.currentTurn='black';
      return st;
    };
    // R196-02: keep _replaceLeft strictly about cutting the real mainline move
    // (prefixLen/startState); display ply uses _varReplacesAnchorPly so a rejected
    // anchor token still gets its own ply number without dropping leftMove.
    const _leftIsAnchor=(leftMove!==null&&_ordOf(leftMove)===v.anchorTokenIdx);
    const _anchorTurn=((_anchorPlyParity(v.anchorTokenIdx))!==!!parsed.isBlackToMoveStart)?'white':'black';
    const _replaceLeft=(_leftIsAnchor&&leftColor===startTurn);
    const prefixLen=_replaceLeft?beforeCount-1:beforeCount;
    // R195-01: prefixLen/beforeCount are COMPRESSED moves[] indices. The
    // displayed ply of a variation move must come from the original SAN
    // ordinal anchorTokenIdx (relative to the leading-placeholder base), so
    // skipped/rejected mainline SAN tokens do not shift its move number.
    const _hasAnchor=typeof v.anchorTokenIdx==='number'&&v.anchorTokenIdx>=0;
    const _anchorPly=_hasAnchor?v.anchorTokenIdx:Math.max(0,beforeCount-1);
    // R195-01b: a continuation variation (not replacing the anchor move) starts
    // at the next ply after the anchor; a replacement starts at the anchor.
    // R195-01d: entries without a usable anchor token keep the original
    // compressed-prefix fallback used before R195-01.
    const _varReplacesAnchorPly=_leftIsAnchor?leftColor===startTurn:_anchorTurn===startTurn;
    const _varDisplayBase=_hasAnchor?(_anchorPly+(_varReplacesAnchorPly?0:1)):prefixLen;
    let startState;
    if(_replaceLeft&&leftMove.preState)startState=_cloneStatsState(leftMove.preState);
    else if(prefixLen>0&&parsed.moves[prefixLen-1])startState=_cloneStatsState(parsed.moves[prefixLen-1].state);
    else startState=_initStart();
    // Single linear replay of the whole variation finds both the clicked prefix and
    // the last playable variation index (B-4 clamping).
    const played=[];
    let curState=startState;
    for(let i=0;i<v.moves.length;i++){
      const r=applySANMove(curState,v.moves[i]);
      if(!r)break;
      played.push({
        notation:r.notation,from:r.from,to:r.to,piece:r.piece,captured:r.captured,
        state:{...r.postState},preState:{...curState},tokenIdx:-1,
        displayPly:_varDisplayBase+i,isVariation:true
      });
      curState=r.postState;
    }
    const maxVarIdx=played.length-1;
    const effIdx=played.length>0?Math.min(Math.max(0,varClickedIdx),maxVarIdx):0;
    const synthMoves=[];
    for(let i=0;i<prefixLen;i++)synthMoves.push(parsed.moves[i]);
    for(let i=0;i<played.length&&i<=effIdx;i++)synthMoves.push(played[i]);
    _variationMoves=synthMoves;
    _variationMeta={varId,varClickedIdx:effIdx,requestedVarClickedIdx:varClickedIdx,playedVarCount:played.length>0?effIdx+1:0,varCount:played.length>0?effIdx+1:0,maxVarIdx,maxVarIdxComputed:maxVarIdx,mainIdxReplaced:_anchorPly,startTurn:startTurn};
    _selectedMoveIdx=-1;
    _fenSelected=false;
    render();
    return;
  }
  // Starting state: the position the REPLACED mainline move was played from
  // (falls back to state AFTER mainline[mainIdxBefore-1], or the initial state
  // if mainIdxBefore === 0).
  // v1.2.4 round-161 (N25): v.mainIdxBefore is the SAN-TOKEN ordinal of the move the
  //   variation replaces, NOT an index into the compressed parsed.moves array — a skipped
  //   token occupies a SAN slot but no array slot. Using it directly picked the wrong
  //   _replMove/state and, when it fell past the array, produced a synthMoves prefix with
  //   holes (or none at all). Map it through tokenIdx (timeIdx first) and use the mapped
  //   prefix everywhere below.
  const _sanIdxOf=function(m){return (m&&typeof m.timeIdx==='number')?m.timeIdx:((m&&typeof m.tokenIdx==='number')?m.tokenIdx:null);};
  let _arrIdx=-1;
  for(let k=0;k<parsed.moves.length;k++){
    const _si=_sanIdxOf(parsed.moves[k]);
    if(_si!==null&&_si>v.mainIdxBefore)break;
    if(_si===v.mainIdxBefore){_arrIdx=k;break;}
  }
  let _prefixLen=_arrIdx;
  if(_prefixLen<0){
    // The replaced token itself was rejected (no array slot): the prefix is every array
    //   move whose SAN ordinal is smaller, and its last post-state is the variation start.
    _prefixLen=0;
    while(_prefixLen<parsed.moves.length){
      const _si=_sanIdxOf(parsed.moves[_prefixLen]);
      if(_si===null||_si>=v.mainIdxBefore)break;
      _prefixLen++;
    }
  }
  const _replMove=(_arrIdx>=0)?parsed.moves[_arrIdx]:null;
  let state;
  if(_replMove&&_replMove.preState){
    // v1.2.4 round-160 (N29): a skipped null record between moves advanced the side to
    //   move, so the previous move's post-state (still the other side's turn) would
    //   reject the variation's first move. Start where the replaced move actually began.
    state=_cloneStatsState(_replMove.preState);
  }else if(_prefixLen>0&&parsed.moves[_prefixLen-1]){
    // Deep-copy the state to avoid mutating the cached parsed.moves entry.
    // v1.0.7 PHASE 17: replaced JSON.parse(JSON.stringify(...)) with the
    // hand-written _cloneStatsState() — faster (no JSON serialize/parse
    // round-trip of an 8x8 array) and type-safe (preserves field types
    // that JSON would silently drop, e.g. undefined, Date, etc., even
    // though the current state shape has none of those).
    state=_cloneStatsState(parsed.moves[_prefixLen-1].state);
  }else{
    state=parsed.startFEN?fenToState(parsed.startFEN):initState();
    // v1.2.4 round-124 (B9-06): reuse the initial position the MAINLINE parse used —
    //   a Black-to-move game without a FEN starts from initState() with black to move.
    //   Without this the variation's first move (black's) could not be applied and the
    //   variation board stayed on the initial position.
    if(parsed.isBlackToMoveStart&&!parsed.startFEN)state.currentTurn='black';
  }
  // Build the synthetic move sequence.
  const synthMoves=[];
  // 1. Take mainline moves [0.._prefixLen-1] as-is.
  for(let i=0;i<_prefixLen;i++){
    synthMoves.push(parsed.moves[i]);
  }
  // 2. Re-parse variation moves[0..varClickedIdx] via applySANMove.
  //    The variation's first move REPLACES mainline[mainIdxBefore].
  //    applySANMove handles castling, promotion, captures, disambiguation.
  //    It uses state.currentTurn (inherited from the starting state) to
  //    determine which side is moving — no explicit side parameter needed.
  //    If a move fails to parse, we break out (partial sequence is still useful).
  // v1.2.4 round-154 (B26): the display ply of the mainline move this variation
  //   replaces — _statsMoveNumber cannot derive it from the compressed moves[] index.
  const _varBase=(typeof parsed.tokenIdxBase==='number')?parsed.tokenIdxBase:((parsed.moves&&parsed.moves[0]&&Number.isInteger(parsed.moves[0].tokenIdx)&&parsed.moves[0].tokenIdx>=0)?parsed.moves[0].tokenIdx:0);
  const _prevMove=parsed.moves&&parsed.moves[_prefixLen-1];
  // v1.2.4 round-169 (#50): on the text path a replaced move that failed to parse has no
  //   replay entry — its SAN ordinal is exactly v.mainIdxBefore (the anchor's ply), not
  //   the previous move's tokenIdx + 1. The moveRecords path keeps its record index +
  //   black-first placeholder offset.
  const _isRecordPath=(typeof _payload!=='undefined'&&_payload&&Array.isArray(_payload.moveRecords));
  const _replPly=(_replMove&&Number.isInteger(_replMove.tokenIdx)&&_replMove.tokenIdx>=0)?(_replMove.tokenIdx-_varBase)
    :(_isRecordPath&&_prevMove&&Number.isInteger(_prevMove.tokenIdx)&&_prevMove.tokenIdx>=0)?(_prevMove.tokenIdx-_varBase+1)
    :v.mainIdxBefore;
  for(let i=0;i<=varClickedIdx&&i<v.moves.length;i++){
    const san=v.moves[i];
    const result=applySANMove(state,san);
    if(result){
      synthMoves.push({
        notation:result.notation,
        from:result.from,
        to:result.to,
        piece:result.piece,
        captured:result.captured,
        state:{...result.postState},
        tokenIdx:-1,
        displayPly:_replPly+i,
        isVariation:true
      });
      state=result.postState;
    }else{
      // Failed to parse — stop adding moves. The synthetic sequence is still
      // valid up to this point (it just doesn't extend to varClickedIdx).
      break;
    }
  }
  // Set the variation selection state.
  _variationMoves=synthMoves;
  _variationMeta={varId,varClickedIdx,mainIdxReplaced:v.mainIdxBefore};
  _selectedMoveIdx=-1; // Clear mainline selection (mutually exclusive)
  _fenSelected=false; // Clear FEN selection (mutually exclusive)
  render();
}

// v1.1.1 Phase 60: Navigation button handlers for the stats board.
//   These mirror the review interface's ⏮ ◀ ▶ ⏭ but with stats-page-specific
//   behavior: the nav stays within the current "context" (mainline OR the
//   currently-selected variation's () sequence). The context is determined by
//   _variationMoves (non-null = variation context, null = mainline context).
//
//   MAINLINE context (no variation selected):
//     - ⏮: jump to the first mainline move (index 0). If already at 0, go to
//           the initial position (_selectedMoveIdx = -1).
//     - ◀ : step back one. At index 0, go to initial position (-1). At -1,
//           stay at -1 (clamped).
//     - ▶ : step forward one. At the last move, stay (clamped).
//     - ⏭: jump to the last mainline move.
//
//   VARIATION context (a variation move is selected):
//     - ⏮: jump to the variation's first move (varClickedIdx = 0).
//     - ◀ : step back within the variation. At 0, stay at 0 (clamped — does
//           NOT cross into mainline).
//     - ▶ : step forward within the variation. At the last variation move,
//           stay (clamped).
//     - ⏭: jump to the variation's last move.
//
//   All four handlers are no-ops if there are no moves. They call
//   selectMove/selectVariationMove to update the selection, which triggers
//   a full render().
function statsNavFirst(){
  _haptic('BUTTON_PRESS');
  const parsed=_getParsed(); // v1.2.3 round-48 (PERF-2): cached parse (keyed by _payload.pgn)
  if(!parsed||!parsed.moves||parsed.moves.length===0)return;
  if(_variationMoves&&_variationMeta){
    // Variation context — jump to variation's first move
    selectVariationMove(_variationMeta.varId,0);
  }else{
    // Mainline context — jump to first mainline move (index 0)
    // If already at 0, toggle to initial position (-1) for ⏮-at-first behavior
    if(_selectedMoveIdx===0){
      _selectedMoveIdx=-1;
      _variationMoves=null;
      _variationMeta=null;
      _fenSelected=false;
      render();
    }else{
      selectMove(0);
    }
  }
}
function statsNavPrev(){
  _haptic('BUTTON_PRESS');
  const parsed=_getParsed(); // v1.2.3 round-48 (PERF-2): cached parse (keyed by _payload.pgn)
  if(!parsed||!parsed.moves||parsed.moves.length===0)return;
  if(_variationMoves&&_variationMeta){
    // Variation context — step back within variation (clamped at 0)
    const newIdx=Math.max(0,_variationMeta.varClickedIdx-1);
    if(newIdx!==_variationMeta.varClickedIdx){
      selectVariationMove(_variationMeta.varId,newIdx);
    }
  }else{
    // Mainline context — step back (clamped at -1 = initial position)
    const newIdx=Math.max(-1,_selectedMoveIdx-1);
    if(newIdx!==_selectedMoveIdx){
      if(newIdx===-1){
        _selectedMoveIdx=-1;
        _variationMoves=null;
        _variationMeta=null;
        _fenSelected=false;
        render();
      }else{
        selectMove(newIdx);
      }
    }
  }
}
function statsNavNext(){
  _haptic('BUTTON_PRESS');
  const parsed=_getParsed(); // v1.2.3 round-48 (PERF-2): cached parse (keyed by _payload.pgn)
  if(!parsed||!parsed.moves||parsed.moves.length===0)return;
  if(_variationMoves&&_variationMeta){
    // Variation context — step forward within variation (clamped at last)
    const v=_variations[_variationMeta.varId];
    if(!v)return;
    const maxVarIdx=Number.isInteger(_variationMeta.maxVarIdx)?Math.min(v.moves.length-1,_variationMeta.maxVarIdx):v.moves.length-1;
    const newIdx=Math.min(maxVarIdx,_variationMeta.varClickedIdx+1);
    if(newIdx!==_variationMeta.varClickedIdx){
      selectVariationMove(_variationMeta.varId,newIdx);
    }
  }else{
    // Mainline context — step forward (clamped at last mainline move)
    const maxIdx=parsed.moves.length-1;
    const newIdx=Math.min(maxIdx,_selectedMoveIdx+1);
    if(newIdx!==_selectedMoveIdx){
      selectMove(newIdx);
    }
  }
}
function statsNavLast(){
  _haptic('BUTTON_PRESS');
  const parsed=_getParsed(); // v1.2.3 round-48 (PERF-2): cached parse (keyed by _payload.pgn)
  if(!parsed||!parsed.moves||parsed.moves.length===0)return;
  if(_variationMoves&&_variationMeta){
    // Variation context — jump to variation's last move
    const v=_variations[_variationMeta.varId];
    if(!v)return;
    const maxVarIdx=Number.isInteger(_variationMeta.maxVarIdx)?Math.min(v.moves.length-1,_variationMeta.maxVarIdx):v.moves.length-1;
    if(maxVarIdx!==_variationMeta.varClickedIdx){
      selectVariationMove(_variationMeta.varId,maxVarIdx);
    }
  }else{
    // Mainline context — jump to last mainline move
    const maxIdx=parsed.moves.length-1;
    if(maxIdx!==_selectedMoveIdx){
      selectMove(maxIdx);
    }
  }
}

// v1.2.4 round-180 (D04/D05): shared modal dialog focus management + Esc/Tab handling.
let _statsDialogOpeners=[];
function _statsFocusables(root){
  try{
    const sel='button:not([disabled]),[href],textarea:not([disabled]),input:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])';
    return Array.prototype.slice.call(root.querySelectorAll(sel)).filter(function(el){return el.offsetParent!==null||el===document.activeElement;});
  }catch(e){return [];}
}
function _statsTopDialog(){
  const list=document.querySelectorAll('.dov[role="dialog"]');
  return list.length?list[list.length-1]:null;
}
function openDialog(overlay,opener){
  if(!overlay)return;
  const prev=opener||document.activeElement;
  if(!_statsDialogOpeners.some(function(e){return e.overlay===overlay;})){
    _statsDialogOpeners.push({overlay:overlay,opener:(prev&&prev!==document.body)?prev:null});
  }
  if(!overlay.parentNode)document.body.appendChild(overlay);
  const dlg=overlay.querySelector('.dlg')||overlay;
  if(!dlg.hasAttribute('tabindex'))dlg.setAttribute('tabindex','-1');
  const items=_statsFocusables(dlg);
  try{(items[0]||dlg).focus({preventScroll:true});}catch(e){try{(items[0]||dlg).focus();}catch(_){}}
}
function closeDialog(overlay,restore){
  if(!overlay)return;
  let opener=null;
  for(let i=_statsDialogOpeners.length-1;i>=0;i--){
    if(_statsDialogOpeners[i].overlay===overlay){opener=_statsDialogOpeners[i].opener;_statsDialogOpeners.splice(i,1);break;}
  }
  if(overlay.parentNode)overlay.remove();
  if(restore!==false&&opener&&opener.isConnected&&opener.focus){
    try{opener.focus({preventScroll:true});}catch(e){}
  }
}
document.addEventListener('keydown',function(e){
  if(e.defaultPrevented)return;
  const top=_statsTopDialog(); if(!top)return;
  if(e.key==='Escape'||e.key==='Esc'){
    e.preventDefault();
    if(typeof handleStatsBackPress==='function')handleStatsBackPress();
    return;
  }
  if(e.key==='Tab'){
    const dlg=top.querySelector('.dlg')||top;
    const items=_statsFocusables(dlg);
    if(!items.length){e.preventDefault();dlg.focus();return;}
    const idx=items.indexOf(document.activeElement);
    if(e.shiftKey){if(idx<=0){e.preventDefault();items[items.length-1].focus();}}
    else{if(idx===-1||idx>=items.length-1){e.preventDefault();items[0].focus();}}
  }
},false);
function _statsA11yMoveKey(el){
  if(!el||!el.getAttribute)return null;
  if(el.dataset&&el.dataset.viewColorToggle)return 'viewcolor';
  const k=el.getAttribute('data-move-idx');
  if(k)return k;
  if(el.id==='fenChip')return 'fen';
  return null;
}
function _statsAfterRender(focusKey){
  try{
    const root=document.getElementById('content');
    if(!root)return;
    let opt=null;
    if(focusKey){
      if(focusKey==='fen')opt=document.getElementById('fenChip');
      else if(focusKey==='viewcolor')opt=root.querySelector('[data-view-color-toggle]');
      else opt=root.querySelector('[data-move-idx="'+focusKey+'"]');
    }
    if(!opt)opt=root.querySelector('.pgn-display [role="option"][tabindex="0"]');
    if(!opt)opt=root.querySelector('.pgn-display [role="option"]:not([aria-disabled="true"])');
    if(opt){
      if(opt.getAttribute('role')==='option')opt.setAttribute('tabindex','0');
      if(focusKey&&opt===document.getElementById('fenChip'))opt.setAttribute('tabindex','0');
      if(focusKey&&opt.focus){try{opt.focus({preventScroll:true});}catch(e){}}
    }
  }catch(e){}
}
// D03: roving keyboard model for PGN move options and the FEN chip.
document.addEventListener('keydown',function(e){
  const t=e.target;
  if(!t||!t.getAttribute)return;
  const key=_statsA11yMoveKey(t);
  if(!key)return;
  if(e.key==='Enter'||e.key===' '){e.preventDefault();t.click();return;}
  if(key==='viewcolor')return;
  if(e.key!=='ArrowDown'&&e.key!=='ArrowUp'&&e.key!=='ArrowLeft'&&e.key!=='ArrowRight'&&e.key!=='Home'&&e.key!=='End')return;
  const list=Array.prototype.slice.call(document.querySelectorAll('.pgn-display [data-move-idx][role="option"]')).filter(function(el){return el.getAttribute('aria-disabled')!=='true';});
  if(!list.length)return;
  let idx=list.indexOf(t);
  if(e.key==='Home')idx=0;
  else if(e.key==='End')idx=list.length-1;
  else if(e.key==='ArrowDown'||e.key==='ArrowRight')idx=Math.min(list.length-1,idx+1);
  else idx=Math.max(0,idx-1);
  e.preventDefault();
  const nxt=list[idx]; if(!nxt)return;
  list.forEach(function(el){el.setAttribute('tabindex',el===nxt?'0':'-1');});
  try{nxt.focus();}catch(_){}
},false);

// Button handlers
// v1.0.2: Haptic feedback helper for stats page buttons
function _haptic(type){
  try{
    if(typeof AndroidBridge!=='undefined'&&AndroidBridge.performHaptic){
      AndroidBridge.performHaptic(type);
    }
  }catch(e){console.warn('[Stats] haptic failed:',e.message);}
}
// v1.0.3: Show the 💾HTML export dialog with two options + GPL v3 notice
function exportHTML(){
  _haptic('BUTTON_PRESS');
  _showStatsExportDialog();
}

function _showStatsExportDialog(){
  var overlay=document.createElement('div');
  overlay.className='dov';
  overlay.dataset.dlg='stats-export';
  overlay.setAttribute('role','dialog');
  overlay.setAttribute('aria-modal','true');
  overlay.setAttribute('aria-labelledby','statsExportTitle');
  overlay.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.7);display:flex;align-items:center;justify-content:center;z-index:10000;padding:10px calc(env(safe-area-inset-right) + 3px) 10px env(safe-area-inset-left);box-sizing:border-box;overflow-x:hidden';
  overlay.onclick=function(e){if(e.target===overlay)closeDialog(overlay);};
  var dlg=document.createElement('div');
  dlg.className='dlg';
  dlg.style.cssText='max-width:440px;background:var(--card);border:1px solid var(--border);border-radius:12px;padding:20px;width:90%;color:var(--text)';
  var html='<h2 id="statsExportTitle" style="color:var(--accent2);margin-bottom:16px;font-size:1.1rem">💾 HTML</h2>';
  html+='<div style="display:flex;flex-direction:column;gap:10px">';
  html+='<button type="button" class="btn" style="width:100%;justify-content:center;gap:8px;padding:12px;font-size:.9rem" onclick="_haptic(\'BUTTON_PRESS\');closeDialog(this.closest(\'.dov\'));_exportStaticHTML()">📄 '+(_lang==='zh'?'导出此FEN的统计数据':'Export current position stats')+'</button>';
  html+='<button type="button" class="btn" style="width:100%;justify-content:center;gap:8px;padding:12px;font-size:.9rem" onclick="_haptic(\'BUTTON_PRESS\');closeDialog(this.closest(\'.dov\'));_exportFullHTML()">📊 '+(_lang==='zh'?'导出全PGN的统计数据':'Export full PGN stats')+'</button>';
  html+='</div>';
  // GPL v3 notice
  html+='<div style="margin-top:14px;padding:10px;background:rgba(192,57,43,.08);border:1px solid rgba(192,57,43,.3);border-radius:6px;font-size:.72rem;color:var(--text);line-height:1.5">';
  var notice=_lang==='zh'?'⚠️导出的HTML文件采用GPL v3授权（与DroidFish衍生的PGN解析一致）。分发导出的HTML文件时，您必须遵守许可证要求，包括完整的许可证文本和其他必要内容。您可通过以下渠道获取——':'⚠️The exported HTML file is licensed under GPL v3 to match the DroidFish-derived PGN parsing. When distributing exported HTML files, you must comply with the license requirements by including the full license text and other required contents. You may obtain them through the following channels——';
  html+='<span style="color:var(--text)">'+notice+'</span>';
  html+='<br><a href="https://github.com/YDW99/Regalia/blame/main/LICENSE%26NOTICE.zip" style="color:var(--accent2);word-break:break-all" target="_blank" rel="noopener noreferrer">https://github.com/YDW99/Regalia/blame/main/LICENSE%26NOTICE.zip</a>';
  html+='</div>';
  // GPL v3 logo at the bottom
  html+='<div style="text-align:center;margin-top:10px" id="_gplLogoHolder"></div>';
  html+='<div style="margin-top:12px;text-align:center"><button type="button" class="btn" onclick="_haptic(\'BUTTON_PRESS\');closeDialog(this.closest(\'.dov\'))">'+(_lang==='zh'?'取消':'Cancel')+'</button></div>';
  dlg.innerHTML=html;
  overlay.appendChild(dlg);
  openDialog(overlay);
  // Load GPL v3 logo — display at bottom of dialog
  try{if(typeof AndroidBridge!=='undefined'&&AndroidBridge.loadAssetAsBase64){var b64=AndroidBridge.loadAssetAsBase64('GPLv3_Logo.svg');if(b64){var holder=document.getElementById('_gplLogoHolder');if(holder)holder.innerHTML='<img src="data:image/svg+xml;base64,'+b64+'" alt="GPL v3" style="width:140px;height:auto;opacity:.95" />';}}}catch(e){console.warn('[Stats] GPL SVG load failed:',e.message);}
}

// v1.0.3: Export static HTML (current selection frozen, no JS, no buttons, no hint, no copy)
function _exportStaticHTML(){
  let styleCSS='';
  const styleEl=document.querySelector('style');
  if(styleEl)styleCSS=styleEl.textContent;
  const contentEl=document.getElementById('content');
  let contentHTML='<div class="loading">No data</div>';
  if(contentEl){
    const contentClone=contentEl.cloneNode(true);
    contentClone.querySelectorAll('[onclick]').forEach(function(el){el.removeAttribute('onclick');});
    // v1.0.3: Remove FEN panel hint text, label, and copy button from export.
    // The hint is inside .fen-label as a nested <span> (no class), so we
    // remove the entire .fen-label, .fen-copy-row, and .fen-hint.
    contentClone.querySelectorAll('.fen-hint').forEach(function(el){el.remove();});
    contentClone.querySelectorAll('.fen-copy-row').forEach(function(el){el.remove();});
    // Remove the hint span inside fen-label (the span with muted color text)
    contentClone.querySelectorAll('.fen-label > span').forEach(function(el){el.remove();});
    // v1.1.1 Phase 60 / round-165 A12: remove the stats-board navigation row
    //   from the static (FEN-only) export by its structural marker, not by
    //   button text. A localized or icon-font change must not make the
    //   buttons leak into the export, and the #statsBoardOuter block must stay.
    contentClone.querySelectorAll('[data-stats-nav]').forEach(function(el){el.remove();});
    // R195-05: the perspective toggle is an interactive control, but the
    // static (FEN-only) export must still record which side the report uses.
    // Replace it with a non-interactive label of the current view instead of
    // dropping it entirely (the static file has no _payload.playerColor).
    contentClone.querySelectorAll('[data-view-color-toggle]').forEach(function(el){
      const label=document.createElement('span');
      label.className='pov-static-label';
      label.textContent=el.textContent||'';
      if(el.parentNode&&el.parentNode.replaceChild)el.parentNode.replaceChild(label,el);
      else el.remove();
    });
    contentHTML=contentClone.innerHTML;
  }
  const langAttr=_lang==='zh'?'zh':'en';
  const title=_lang==='zh'?'📊 统计数据 — 静态导出':'📊 Statistics — Static Export';
  const staticCsp="default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; font-src 'self'; base-uri 'none'; form-action 'none'; object-src 'none'";
  const staticHTML='<!DOCTYPE html>\n<html lang="'+langAttr+'">\n<head>\n<meta charset="UTF-8">\n<meta http-equiv="Content-Security-Policy" content="'+staticCsp+'">\n<meta name="viewport" content="width=device-width, initial-scale=1.0">\n<title>'+title+'</title>\n<style>\nbody{background:#1a0a0a;margin:0;padding:0}\n'+styleCSS+'\n</style>\n</head>\n<body>\n<div class="content">'+contentHTML+'</div>\n</body>\n</html>';
  if(typeof AndroidBridge!=='undefined'&&AndroidBridge.exportStatsHTML){AndroidBridge.exportStatsHTML(staticHTML);}
}

// Round-196 (Sonar S7721/S7780): hoisted to top level and uses String.raw for the escape pattern.
function _statsReplaceDeclStrict(js,declText,label){
  const pattern=String.raw`[.*+?^`+'${'+String.raw`}()|[\]\\]`;
  const re=new RegExp('^'+declText.replace(new RegExp(pattern,'g'),String.raw`\$&`)+'[ \t]*$','gm');
  const ms=js.match(re),cnt=ms?ms.length:0;
  if(cnt!==1){try{console.error('[StatsExport] '+label+': expected 1 line match, found '+cnt);}catch(_e){/* best-effort logging in export path */}}
  return js.replace(re,'');
}

// v1.0.3: Export full interactive HTML — selectable moves, no header buttons
function _exportFullHTML(){
  let styleCSS='';
  const styleEl=document.querySelector('style');
  if(styleEl)styleCSS=styleEl.textContent;
  const pgnText=_payload?_payload.pgn:'';
  const lang=_lang||'zh';
  // Extract the script from current page
  const scriptEl=document.querySelector('script');
  let scriptJS=scriptEl?scriptEl.textContent:'';
  // v1.0.3 FIX: Instead of regex-stripping AndroidBridge calls (which corrupts
  // init() due to nested braces), we simply DON'T define AndroidBridge in the
  // exported HTML. The `typeof AndroidBridge!=='undefined'` checks will all
  // return false, so the code inside those blocks is naturally skipped.
  // We only need to:
  // 1. Remove the conflicting `let _payload=null;` and `let _lang='zh';`
  // 2. Prepend our embedded payload
  // 3. Replace a few button functions with empty stubs (for cleanliness)
  // Round 193 (R-3): line-anchored replacement with match-count assertion. A
  // duplicate or reformatted declaration logs console.error (fail loud) AND
  // removes every matching declaration so the export script stays compilable.
  const _replaceDeclStrict=_statsReplaceDeclStrict;
  scriptJS=_replaceDeclStrict(scriptJS,'let _payload=null;','let _payload');
  scriptJS=_replaceDeclStrict(scriptJS,"let _lang='zh';",'let _lang');
  // Replace button functions with empty stubs
  // v1.0.4 Rev44 SIMPLIFICATION (review report item 18): Replaced the fragile
  // _stripFnBody brace-counting approach with a simpler method: directly
  // overwrite each function with `function name(){}` using regex. This avoids
  // all the nested-brace / depth-counting issues that caused the exported HTML
  // to be stuck at "Loading..." (Rev43 fix). The regex matches from
  // `function name(){` to the next `\n}` at column 0 (the function's true
  // closing brace), handling nested braces correctly via the non-greedy `.*?`
  // with the `\n}` anchor.
  function _stripFnBody(js, fnName){
    // Simple approach: replace `function name(){...}` with `function name(){}`
    // using a regex that matches from the function declaration to the next
    // line-start `}`. This works because all our target functions follow the
    // standard JS convention of having their closing brace at column 0.
    // v1.2.3 round-38 (SonarCloud S7780): use String.raw for the regex
    //   source string to avoid double-escaping backslashes. The `\\(` becomes
    //   `\(` etc. — String.raw treats backslashes as literal characters.
    // v1.2.3 round-42 (42-10, P3-24): convention guard. The regex above ONLY
    //   matches when fnName's closing brace sits at column 0 — if a future
    //   edit re-indents one of the 9 target functions, js.replace() would
    //   silently no-op and the exported HTML would keep the full function
    //   body (double-definition). Fail loud instead of silent. When adding a
    //   new strip target, keep its closing brace at column 0 (verified for
    //   all 9 current targets this round).
    const re = new RegExp('function ' + fnName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + String.raw`\(\)\{[\s\S]*?\n\}`);
    if(!re.test(js)){
      console.error('_stripFnBody: no match for', fnName,
        '— target function missing or closing-brace-at-column-0 convention broken; body NOT stripped');
    }
    return js.replace(re, 'function ' + fnName + '(){}');
  }
  scriptJS=_stripFnBody(scriptJS,'exportHTML');
  scriptJS=_stripFnBody(scriptJS,'requestImport');
  scriptJS=_stripFnBody(scriptJS,'requestReview');
  scriptJS=_stripFnBody(scriptJS,'returnToGame');
  scriptJS=_stripFnBody(scriptJS,'_showStatsImportDialog');
  scriptJS=_stripFnBody(scriptJS,'_showStatsExportDialog');
  scriptJS=_stripFnBody(scriptJS,'_exportStaticHTML');
  scriptJS=_stripFnBody(scriptJS,'_exportFullHTML');
  scriptJS=_stripFnBody(scriptJS,'_updateButtonText');
  // Prepend embedded payload
  // v1.2.3 round-18 (bug fix): escape "</" as "<\/" inside the JSON strings —
  //   a PGN comment containing a closing-script-tag sequence would otherwise
  //   terminate the script block of the exported HTML, corrupting the file.
  //   ("<\/" is a valid, equivalent JS string escape. This comment itself
  //   must avoid the literal sequence — inline script constraint.)
  // v1.2.3 round-23 (Q9 fix): per OWASP JSON-in-HTML guidance, encode EVERY
  //   '<' as '\u003c' (not just the lowercase '</' sequence). This prevents
  //   edge cases where '<' followed by a non-'/' character (e.g. '<S' or
  //   '<' followed by whitespace) could confuse certain HTML parsers in
  //   script-data-escaped state. Both pgnText and lang are encoded.
  // v1.2.3 round-29 (PR52 S7780+S7781): use String.raw for the \u003c literal
  //   (avoids the escaped-backslash eye-noise) and replaceAll('<', ...) for
  //   the global string replace (avoids the global-regex form).
  const _enc = (s) => JSON.stringify(s).replace(/</g, String.raw`\u003c`); // round-49: Chrome 85 以下无 replaceAll（WebView 门禁=84）
  // v1.2.3 round-56 (C2): the old payload embedded only {pgn, lang} — the
  //   exported page then re-parsed the PGN and LOST the engine evals (eval
  //   trend / move quality sections silently degraded), gameVariant and
  //   visual annotations. Carry the full analysis payload when present; all
  //   consumers already guard with Array.isArray/truthy checks, so missing
  //   fields degrade exactly as before.
  const _outPayload={pgn:pgnText,lang:lang};
  if(_payload){
    if(Array.isArray(_payload.moveRecords))_outPayload.moveRecords=_payload.moveRecords;
    if(Array.isArray(_payload.evals))_outPayload.evals=_payload.evals;
    if(_payload.gameVariant)_outPayload.gameVariant=_payload.gameVariant;
    if(_payload.visualAnnotations)_outPayload.visualAnnotations=_payload.visualAnnotations;
  }
  if(typeof _statsPlayerViewColor==='function')_outPayload.playerColor=_statsPlayerViewColor();
  else _outPayload.playerColor=(lang&&_payload&&_payload.playerColor==='black')?'black':'white';
  scriptJS='var _payload='+JSON.stringify(_outPayload).replace(/</g, String.raw`\u003c`)+';\n'+
    'var _lang='+_enc(lang)+';\n'+
    scriptJS;

  const title=lang==='zh'?'📊 统计数据 — 完整导出':'📊 Statistics — Full Export';
  let _cspContent="default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline'; img-src data:; worker-src blob:; connect-src 'none'; base-uri 'self'; form-action 'none'; object-src 'none'";
  try{
    const _cspMeta=document.querySelector('meta[http-equiv="Content-Security-Policy"]');
    if(_cspMeta&&typeof _cspMeta.getAttribute==='function'){
      const _cv=_cspMeta.getAttribute('content');
      if(_cv)_cspContent=_cv;
    }
  }catch(_e){/* best-effort: keep the default CSP string if the meta lookup throws */}
  const fullHTML='<!DOCTYPE html>\n'+
    '<html lang="'+lang+'">\n'+
    '<head>\n'+
    '<meta charset="UTF-8">\n'+
    '<meta http-equiv="Content-Security-Policy" content="'+_statsEscAttrDq(_cspContent)+'">\n'+
    '<meta name="viewport" content="width=device-width, initial-scale=1.0">\n'+
    '<title>'+title+'</title>\n'+
    '<style>\n'+styleCSS+'\n</style>\n'+
    '</head>\n'+
    '<body>\n'+
    '<div class="content" id="content"><div class="loading">'+(lang==='zh'?'加载中...':'Loading...')+'</div></div>\n'+
    '<scr'+'ipt>\n'+scriptJS+'\n</scr'+'ipt>\n'+
    '</body>\n'+
    '</html>';
  if(typeof AndroidBridge!=='undefined'&&AndroidBridge.exportStatsHTML){AndroidBridge.exportStatsHTML(fullHTML);}
}

function requestImport(){
  _haptic('BUTTON_PRESS');
  // v1.0.2: Show the import dialog WITHIN the stats page (not on the main page)
  // The dialog has only PGN options (paste PGN, select PGN file) — no FEN option
  _showStatsImportDialog();
}

// v1.0.2: Show import dialog within stats page
function _showStatsImportDialog(){
  var overlay=document.createElement('div');
  overlay.className='dov';
  overlay.dataset.dlg='stats-import';
  overlay.setAttribute('role','dialog');
  overlay.setAttribute('aria-modal','true');
  overlay.setAttribute('aria-labelledby','statsImportTitle');
  overlay.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.7);display:flex;align-items:center;justify-content:center;z-index:10000;padding:10px calc(env(safe-area-inset-right) + 3px) 10px env(safe-area-inset-left);box-sizing:border-box;overflow-x:hidden';
  overlay.onclick=function(e){if(e.target===overlay)closeDialog(overlay);};
  var dlg=document.createElement('div');
  dlg.className='dlg';
  dlg.style.cssText='max-width:420px;background:var(--card);border:1px solid var(--border);border-radius:12px;padding:20px;width:90%;color:var(--text)';
  var html='<h2 id="statsImportTitle" style="color:var(--accent2);margin-bottom:16px;font-size:1.1rem">'+(_lang==='zh'?'🗃️ 导入PGN':'🗃️ Import PGN')+'</h2>';
  html+='<div style="display:flex;flex-direction:column;gap:10px">';
  html+='<button type="button" class="btn" style="width:100%;justify-content:center;gap:8px;padding:12px;font-size:.9rem" onclick="_statsPastePGN()"><span style="font-size:1.3rem" aria-hidden="true">📜</span> '+(_lang==='zh'?'粘贴PGN':'Paste PGN')+'</button>';
  html+='<button type="button" class="btn" style="width:100%;justify-content:center;gap:8px;padding:12px;font-size:.9rem" onclick="_statsSelectPGNFile()"><span style="font-size:1.3rem" aria-hidden="true">📂</span> '+(_lang==='zh'?'选择PGN文件':'Select PGN File')+'</button>';
  html+='</div>';
  html+='<div style="margin-top:12px;text-align:center"><button type="button" class="btn" onclick="_haptic(\x27BUTTON_PRESS\x27);closeDialog(this.closest(\x27.dov\x27))">'+(_lang==='zh'?'取消':'Cancel')+'</button></div>';
  dlg.innerHTML=html;
  overlay.appendChild(dlg);
  openDialog(overlay);
}

function _showStatsPasteDialog(onConfirm){
  var overlay=document.createElement('div');
  overlay.className='dov';
  overlay.setAttribute('role','dialog');
  overlay.setAttribute('aria-modal','true');
  overlay.setAttribute('aria-labelledby','statsPasteTitle');
  overlay.setAttribute('data-dlg','stats-paste');
  overlay.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.7);display:flex;align-items:center;justify-content:center;z-index:10000;padding:10px calc(env(safe-area-inset-right) + 3px) 10px env(safe-area-inset-left);box-sizing:border-box;overflow-x:hidden';
  var dlg=document.createElement('div');
  dlg.className='dlg';
  dlg.style.cssText='max-width:440px;background:var(--card);border:1px solid var(--border);border-radius:12px;padding:20px;width:90%;color:var(--text)';
  dlg.innerHTML='<h2 id="statsPasteTitle" style="color:var(--accent2);margin-bottom:12px;font-size:1.05rem">'+_escFEN(T('paste_dialog_title'))+'</h2>'+
    '<label for="statsPasteText" style="display:block;font-size:.8rem;color:var(--muted);margin-bottom:6px">'+_escFEN(T('paste_dialog_label'))+'</label>'+
    '<textarea id="statsPasteText" rows="8" autocomplete="off" spellcheck="false" style="width:100%;box-sizing:border-box;background:var(--bg);color:var(--text);border:1px solid var(--border);border-radius:6px;padding:8px;font-family:monospace;font-size:.8rem"></textarea>'+
    '<div style="display:flex;gap:8px;margin-top:12px;justify-content:flex-end">'+
      '<button type="button" class="btn" id="statsPasteCancel">'+_escFEN(T('paste_dialog_cancel'))+'</button>'+
      '<button type="button" class="btn" id="statsPasteOk">'+_escFEN(T('paste_dialog_confirm'))+'</button>'+
    '</div>';
  overlay.appendChild(dlg);
  overlay.addEventListener('click',function(e){if(e.target===overlay)closeDialog(overlay);});
  document.body.appendChild(overlay);
  document.getElementById('statsPasteCancel').addEventListener('click',function(){closeDialog(overlay);});
  document.getElementById('statsPasteOk').addEventListener('click',function(){
    var ta=document.getElementById('statsPasteText');
    var text=ta?ta.value:'';
    closeDialog(overlay);
    if(text&&typeof onConfirm==='function')onConfirm(text);
  });
  openDialog(overlay);
}
function _statsFindTriggerDialog(){
  try{
    if(document.activeElement&&typeof document.activeElement.closest==='function'){
      const own=document.activeElement.closest('.dov');
      if(own)return own;
    }
  }catch(_e){}
  const byAttr=document.querySelector('.dov[data-dlg="stats-import"]');
  if(byAttr)return byAttr;
  return _statsTopDialog();
}
function _statsPastePGN(){
  _haptic('BUTTON_PRESS');
  var overlay=_statsFindTriggerDialog();
  if(overlay)closeDialog(overlay);
  // v1.2.4 round-90/181 (C2): invalidating older imports is a COMMIT action,
  //   not an interaction-start action. Both the JS token and Java generation
  //   are retired only inside if(text), so cancelling the dialog keeps an
  //   in-flight file read alive.
  // v1.2.4 round-180 (D05): input uses the in-page accessible dialog
  //   _showStatsPasteDialog; a read finishing while the dialog is open queues
  //   its evalJsForImport runnable, and the cleared token drops it later.
  //   The consumer-side token check in onStatsPGNFileRead() stays as the
  //   second line of defence.
  _showStatsPasteDialog(function(text){
  // v1.0.2 CLEANUP: Paste stays entirely inside stats.html: update the
  // payload and re-render.
  if(text){
    // round-90: only NOW, when the paste is actually applied, do we retire
    //   every older file import. Clearing the JS token makes the consumer
    //   reject a late read; the bridge call bumps the Java generation so
    //   evalJsForImport() drops the queued dispatch as well.
    _statsImportToken='';
    if(typeof AndroidBridge!=='undefined'&&AndroidBridge.statsCancelPendingImports){
      try{AndroidBridge.statsCancelPendingImports();}catch(e){}
    }
    // v1.2.3 round-49 (F9): if getStatsPayload() returned empty/invalid,
    //   _payload is still null and `_payload.pgn=text` would throw an
    //   uncaught TypeError inside the onclick handler — the button looked
    //   dead. Create a stub payload (standalone-PGN mode) and tell the user.
    if(!_payload){_payload={pgn:null,moveRecords:null,evals:null};_showStatsToast(T('payload_missing_notice'));}
    _payload.pgn=text;
    // v1.0.3 FIX: Clear moveRecords + evals from the PREVIOUS game when a new
    // PGN is pasted. Without this, parsePGN() would detect _payload.moveRecords
    // as non-null and call parseFromMoveRecords() — replaying the STALE records
    // instead of parsing the newly pasted PGN text. This was the root cause of
    // "imported PGN not recognized" — the metadata (headers) was extracted from
    // the new PGN but the moves/positions came from the old game's moveRecords.
    // Clearing moveRecords forces parsePGN to fall back to the simplified SAN
    // parser, which correctly parses the pasted text.
    _payload.moveRecords=null;
    _payload.evals=null;
    // v1.2.4 round-108 (B-07): 上一局的视觉注解与变体不属于新导入的 PGN。
    //   renderStats 以 _payload.visualAnnotations 为权威数据源（PGN 文本扫描
    //   只在其为 null 时才接管），残留会让统计页显示上一局的 [%csl]/[%cal]
    //   数字；gameVariant 残留会让无 [Variant] 头的标准 PGN 走 Chess960 分支
    //   （_minDist=1）并让 stateToFEN 输出 Shredder 易位字母。
    _payload.visualAnnotations=null;
    _payload.gameVariant=null;
    _selectedMoveIdx=-1;_fenSelected=false;
    _variationMoves=null;
    _variationMeta=null;
    _statsViewColor=null;
    // v1.0.8 PHASE 28 (bug fix): Invalidate heatmap cache on new PGN import.
    //   Without this, switching between same-length standard-chess games shows
    //   stale heatmap stats from the previous game.
    _invalidateHeatmapCache(); // R-19: also invalidate every in-flight generation
    // v1.0.4 Rev28: Record the imported PGN so the return-to-game flow can
    // prompt "🗃️ Import PGN to game?" Yes/No/Cancel.
    _statsImportedPGN=text;
    render();
  }
  });
}

function _statsSelectPGNFile(){
  _haptic('BUTTON_PRESS');
  var overlay=_statsFindTriggerDialog();
  if(overlay)closeDialog(overlay);
  // v1.0.2 FIX: Open SAF file picker directly from StatsActivity — no longer
  // bounces back to the main activity. The Java side reads the file and calls
  // onStatsPGNFileRead(content) which updates _payload.pgn and re-renders.
  if(typeof AndroidBridge!=='undefined'&&AndroidBridge.statsSelectPGNFile){
    AndroidBridge.statsSelectPGNFile();
  }
}

// v1.0.2 FIX: Callback invoked by StatsActivity.onActivityResult after a PGN
// file has been picked and read. Updates the payload and re-renders the stats
// page with the imported PGN (mirrors _statsPastePGN behavior).
function onStatsPGNFileRead(content,truncated,token){
  // v1.2.4 round-89 (CodeRabbit 10:59, Minor): the CONSUMER must decide
  //   whether this result still belongs to the most recent import. A stale
  //   file read must not touch _payload.pgn or _statsImportedPGN at all.
  //   `token` is absent only for legacy WebViews / older APK instances, which
  //   keep the previous behaviour (single-import flow).
  if(typeof token==='string'&&token!==_statsImportToken){
    console.warn('[stats] dropping stale PGN file import result');
    return;
  }
  // v1.2.4 round-87 (T-10): Java now reports the truncation FLAG instead of
  //   injecting a "{ Warning: file truncated ... }" comment into the PGN
  //   payload (that comment corrupted the imported record and was re-exported
  //   into every saved PGN). The notice is shown here, where the user is.
  if(truncated)_showStatsToast(T('pgn_truncated_notice'));
  if(!content){
    // round-54 (PR56 CR#11): empty content used to mean "picker cancelled OR
    //   read failed" with no way to tell them apart — a failed import (e.g.
    //   over the 10M-char cap) silently did nothing. Java now emits
    //   onStatsPGNFileError() on failure; the empty callback remains only as
    //   the cancellation path (and a legacy fallback for older WebView
    //   instances still showing this page after an APK update).
    return;
  }
  // v1.2.3 round-49 (F9): same null-payload guard as _statsPastePGN —
  //   `_payload.pgn=content` would throw an uncaught TypeError when
  //   getStatsPayload() had returned empty/invalid (silent "dead button").
  if(!_payload){_payload={pgn:null,moveRecords:null,evals:null};_showStatsToast(T('payload_missing_notice'));}
  _payload.pgn=content;
  // v1.0.3 FIX: Clear moveRecords + evals from the PREVIOUS game when a new
  // PGN is imported via file picker. Same root cause as _statsPastePGN —
  // see the detailed comment there. Without this clear, parsePGN() would
  // replay stale moveRecords instead of parsing the newly imported PGN.
  _payload.moveRecords=null;
  _payload.evals=null;
  // v1.2.4 round-108 (B-07): 同 _statsPastePGN —— 上一局的视觉注解与变体
  //   不属于新导入的 PGN，见该处的详细说明。
  _payload.visualAnnotations=null;
  _payload.gameVariant=null;
  _selectedMoveIdx=-1;_fenSelected=false;
  _variationMoves=null;
  _variationMeta=null;
  _statsViewColor=null;
  // v1.0.8 PHASE 28 (bug fix): Invalidate heatmap cache on new PGN import.
  _invalidateHeatmapCache(); // R-19: also invalidate every in-flight generation
  // v1.0.4 Rev28: Record the imported PGN so the return-to-game flow can
  // prompt "🗃️ Import PGN to game?" Yes/No/Cancel.
  _statsImportedPGN=content;
  render();
}
// round-54 (PR56 CR#11): explicit failure callback from StatsActivity —
// separates "read failed" from "picker cancelled" (empty onStatsPGNFileRead).
// v1.2.4 round-124 (B5-23): a failure receipt for a file the user already
//   replaced (a paste clears the token) must not raise an error for the current
//   import — same token filter as onStatsPGNFileRead.
function onStatsPGNFileError(token){
  if(typeof token==='string'&&token!==_statsImportToken){
    console.warn('[stats] dropping stale PGN file read failure');
    return;
  }
  _showStatsToast(T('pgn_read_failed'));
}
// v1.2.4 round-94 (P1-20 / I3): StatsActivity.onActivityResult posts
//   onStatsHTMLExported(true,name) / (false,'') but stats.html had NO
//   definition (only chess.src/ai-bridge.js defined it — a DIFFERENT page).
//   The typeof guard was permanently false, so an HTML export gave the user
//   no success or failure feedback at all. Bilingual via _lang, same
//   _showStatsToast mechanism as the rest of this page.
function onStatsHTMLExported(success,fileName,reason){
  if(success){
    _showStatsToast((_lang==='zh'?'已导出到：':'Exported to: ')+(fileName||''));
  }else if(reason==='cancelled'){
    // SAF cancellation is an intentional no-op, not a failed write.
    return;
  }else{
    _showStatsToast(_lang==='zh'?'HTML 导出失败':'HTML export failed');
  }
}
function requestReview(){
  _haptic('BUTTON_PRESS');
  // v1.0.4 Rev28: If the user imported a PGN on the stats page, the
  // "🗃️ Import PGN to game?" prompt should fire before leaving. requestReview
  // goes to the main activity's review mode — treat it the same as
  // returnToGame for the import-back flow.
  if(_statsImportedPGN){
    _showStatsImportBackPrompt();
    return;
  }
  if(typeof AndroidBridge!=='undefined'&&AndroidBridge.statsRequestReview){
    AndroidBridge.statsRequestReview();
  }
}
function returnToGame(){
  _haptic('BUTTON_PRESS');
  // v1.0.4 Rev28: If the user imported a PGN on the stats page, intercept
  // the return-to-game action and show the "🗃️ Import PGN to game?"
  // Yes/No/Cancel dialog. Cancel = stay on stats page (do nothing).
  if(_statsImportedPGN){
    _showStatsImportBackPrompt();
    return;
  }
  if(typeof AndroidBridge!=='undefined'&&AndroidBridge.closeStatsPage){
    AndroidBridge.closeStatsPage();
  }
}

// v1.0.4 Rev28: Show the "🗃️ Import PGN to game?" Yes/No/Cancel dialog.
// Yes = stash the imported PGN via AndroidBridge.setImportedPGN(pgn) then
//       closeStatsPage (MainActivity.onResume will then prompt 💾 Save PGN
//       file? before importing).
// No = closeStatsPage WITHOUT stashing (MainActivity keeps its current game).
// Cancel = do nothing (stay on stats page).
let _statsImportBackDialogVisible=false;
function _showStatsImportBackPrompt(){
  if(_statsImportBackDialogVisible)return; // Prevent duplicate dialogs
  _statsImportBackDialogVisible=true;
  _haptic('BUTTON_PRESS');
  var title=_lang==='zh'?'🗃️ 是否将PGN导入到对局？':'🗃️ Import PGN to game?';
  var msg=_lang==='zh'
    ?'你在统计页面导入过 PGN。是否将其导入到当前对局（会替换主界面/复盘界面已记录的走法）？'
    :'You imported a PGN on the stats page. Import it into the current game (replaces the moves recorded in the main/review view)?';
  var yesTxt=_lang==='zh'?'是':'Yes';
  var noTxt=_lang==='zh'?'否':'No';
  var cancelTxt=_lang==='zh'?'取消':'Cancel';
  // Build dialog HTML matching the app's dialog style (.dov/.dlg/.dlg-btns)
  var overlay=document.createElement('div');
  overlay.className='dov';
  overlay.setAttribute('role','dialog');
  overlay.setAttribute('aria-modal','true');
  overlay.setAttribute('aria-label',title);
  // v1.2.4 round-108 (7.7): 专用身份标记 —— 关闭/跳过逻辑按它判断，不再
  //   依赖 aria-label 文案。aria-label 继续只承担无障碍语义。
  overlay.setAttribute('data-dlg','stats-import-back');
  overlay.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.7);display:flex;align-items:center;justify-content:center;z-index:10000;padding:10px calc(env(safe-area-inset-right) + 3px) 10px env(safe-area-inset-left);box-sizing:border-box;overflow-x:hidden';
  var dlg=document.createElement('div');
  dlg.className='dlg';
  dlg.style.cssText='max-width:380px;background:var(--card,#221015);border:1px solid var(--border2,#d4a017);border-radius:8px;padding:18px;width:100%;box-sizing:border-box';
  dlg.innerHTML=
    '<h2 style="color:var(--accent2,#ffd700);margin-bottom:12px;font-size:1.05rem">'+_escFEN(title)+'</h2>'+
    '<div style="font-size:.88rem;color:var(--text,#f5e6c8);line-height:1.6;margin-bottom:14px">'+_escFEN(msg)+'</div>'+
    '<div class="dlg-btns" style="display:flex;gap:6px;flex-wrap:wrap">'+
      '<button type="button" class="btn btn-p" id="_statsImportYes" style="flex:1;justify-content:center">'+_escFEN(yesTxt)+'</button>'+
      '<button type="button" class="btn btn-s" id="_statsImportNo" style="flex:1;justify-content:center">'+_escFEN(noTxt)+'</button>'+
      '<button type="button" class="btn" id="_statsImportCancel" style="flex:1 1 100%;margin-top:4px;justify-content:center">'+_escFEN(cancelTxt)+'</button>'+
    '</div>';
  overlay.appendChild(dlg);
  // Click on overlay backdrop = Cancel (stay on stats page)
  overlay.addEventListener('click',function(e){
    if(e.target===overlay){_statsImportBackDismiss();}
  });
  document.body.appendChild(overlay);
  // Wire up buttons
  document.getElementById('_statsImportYes').addEventListener('click',function(){
    _haptic('BUTTON_PRESS');
    var pgn=_statsImportedPGN;
    _statsImportedPGN=null; // Consume
    _statsImportBackDismiss();
    // Stash the imported PGN for MainActivity.onResume to pick up
    try{
      if(typeof AndroidBridge!=='undefined'&&AndroidBridge.setImportedPGN){
        AndroidBridge.setImportedPGN(pgn);
      }
    }catch(e){console.error('setImportedPGN failed',e);}
    // Close stats page — MainActivity.onResume will prompt 💾 Save PGN file?
    // before importing (because "Yes" means the user wants to replace the
    // current game, and we don't want to lose the current game's PGN without
    // offering to save it first).
    try{
      if(typeof AndroidBridge!=='undefined'&&AndroidBridge.closeStatsPage){
        AndroidBridge.closeStatsPage();
      }
    }catch(e){console.error('closeStatsPage failed',e);}
  });
  document.getElementById('_statsImportNo').addEventListener('click',function(){
    _haptic('BUTTON_PRESS');
    _statsImportedPGN=null; // Discard the imported PGN — don't import to game
    _statsImportBackDismiss();
    try{
      if(typeof AndroidBridge!=='undefined'&&AndroidBridge.closeStatsPage){
        AndroidBridge.closeStatsPage();
      }
    }catch(e){console.error('closeStatsPage failed',e);}
  });
  document.getElementById('_statsImportCancel').addEventListener('click',function(){
    _haptic('BUTTON_PRESS');
    _statsImportBackDismiss();
    // Stay on stats page — do NOT closeStatsPage
  });
  openDialog(overlay);
}
function _statsImportBackDismiss(){
  _statsImportBackDialogVisible=false;
  // Remove only the import-back dialog (be careful not to remove other dialogs)
  var overlays=document.querySelectorAll('.dov[role="dialog"]');
  for(var i=0;i<overlays.length;i++){
    // v1.2.4 round-108 (7.7): 用专用 data-dlg 标记识别，不再用 aria-label 文案
    //   匹配。原实现把展示文案当身份标识：改一次措辞/前缀/翻译就会静默失效，
    //   关闭逻辑会退化为「移除最后一个 .dov」而可能移除错的那个，且没有任何
    //   断言兜底。
    if(overlays[i].getAttribute('data-dlg')==='stats-import-back'){
      closeDialog(overlays[i]);
      return;
    }
  }
}
// v1.0.7 UI: Unified Android back-button handler for the stats page.
// Priority order (most specific first):
//   1. _statsImportBackDialogVisible — the "🗃️ Import PGN to game?" Yes/No/Cancel
//   2. Any other open .dov overlay (export dialog, import dialog, etc.) — close topmost
//   3. returnToGame() — close the stats activity and return to MainActivity
// Returns true if the back press was consumed (so StatsActivity should NOT
// call finish()), false if the activity should be closed.
// v1.2.3 round-46 (PR53 CR#26): every consumed branch must acknowledge to
//   the native side. StatsActivity's 250ms fallback finishes the Activity
//   unless backCloseHandled is set — previously only closeStatsPage() set it,
//   so the legal "handled but stay on page" branches below (dismiss dialog /
//   close overlay / Cancel in the import-back interceptor) were misjudged as
//   an unresponsive JS and the user got kicked out 250ms later.
// v1.2.4 round-108 (C-11): 改为显式 no-op。Java 侧的 ackStatsBackHandled()
//   自 round-100 T-53 引入代次回执起已降级为 no-op（不再置位 backCloseHandled，
//   只打一行日志）。真正的回执由 StatsActivity 的派发包装器统一发送
//   （ackStatsBackHandledForGeneration）。这里保留函数与全部调用点，只把它
//   变成显式 no-op，避免读者误以为「留在本页」的分支已经回执过。
//   不要删除调用点：若将来 Java 侧移除包装器里的统一回执，这些调用就是
//   唯一的回执通道。
function _ackStatsBack(){
  /* no-op by design — real ack is sent by StatsActivity's dispatch wrapper */
}
function handleStatsBackPress(){
  try{
    if(typeof _statsImportBackDialogVisible!=='undefined'&&_statsImportBackDialogVisible){
      _statsImportBackDismiss();
      _ackStatsBack(); // v1.2.3 round-46 (PR53 CR#26): stay-on-page ack
      return true;
    }
    // Close the topmost .dov overlay (export/import dialogs created via DOM appendChild).
    // We do NOT close the import-back dialog here (already handled above).
    var overlays=document.querySelectorAll('.dov[role="dialog"]');
    if(overlays.length>0){
      // Remove the last (topmost in z-order, since later appends paint above earlier ones)
      var topmost=overlays[overlays.length-1];
      // Don't double-handle the import-back dialog (already returned true above
      // when _statsImportBackDialogVisible is true). Defensive: skip it.
      // v1.2.4 round-108 (7.7): 用 data-dlg 标记判断，不再用 aria-label 文案。
      if(topmost.getAttribute('data-dlg')!=='stats-import-back'){
        closeDialog(topmost);
        _ackStatsBack(); // v1.2.3 round-46 (PR53 CR#26): stay-on-page ack
        return true;
      }
    }
    // No overlay open — delegate to returnToGame() (which may show the
    // import-back interceptor or close the activity).
    if(typeof returnToGame==='function'){
      returnToGame();
      // v1.2.3 round-46 (PR53 CR#26): returnToGame either closed the page via
      //   closeStatsPage (flag already set) or showed the import-back
      //   interceptor (user may Cancel = stay). Ack unconditionally — if the
      //   page did close, this late ack is harmless because finish() is
      //   already enqueued on the UI thread.
      _ackStatsBack();
      return true;
    }
  }catch(e){
    // v1.2.4 round-108 (R-10): 不要吞掉异常。Java 侧的派发包装器
    //   （StatsActivity.java:255-261）会无条件回执 ackStatsBackHandledForGeneration
    //   把 backCloseHandled 置位，导致 250ms 兜底判定「JS 已响应」而不 finish()。
    //   于是 BACK 键既没关掉对话框/页面，兜底网也被撤掉 —— 用户被困在统计页，
    //   只能杀进程。这正是 round-100/round-103 反复修的那一类缺陷，只是从
    //   「陈旧回执」换成了「异常路径」。
    //   把异常抛回给 Java 的 catch，包装器就会跳过回执，兜底网保持武装，
    //   250ms 后 finish() 释放用户。正常路径（return true）完全不受影响。
    console.error('handleStatsBackPress failed',e);
    throw e;
  }
  return false;
}
window.handleStatsBackPress=handleStatsBackPress;

// v1.2.4 round-182 (F3): visible high-contrast preference helpers.
// Shared key/value contract with chess.html: Regalia_a11y_contrast = on|off.
// Read native SharedPreferences first (cross-Activity source of truth), then
// localStorage (desktop/export fallback); both writes keep the stores aligned.
const A11Y_CONTRAST_STORAGE_KEY='Regalia_a11y_contrast';
let _a11yContrastOn=true;
function _normalizeA11yContrastValue(v){return (v==='on'||v==='off')?v:null;}
function _a11yContrastBtnInner(){
  const stateTxt=T(_a11yContrastOn?'contrast_state_on':'contrast_state_off');
  return '<span aria-hidden="true">◒</span> '+T('contrast')+' <span aria-hidden="true">('+stateTxt+')</span>';
}
function _refreshA11yContrastButton(){
  const btn=document.getElementById('btnContrast');
  if(!btn)return;
  if(typeof btn.setAttribute==='function'){
    btn.setAttribute('aria-checked',_a11yContrastOn?'true':'false');
    btn.setAttribute('aria-label',T('contrast'));
  }
  btn.innerHTML=_a11yContrastBtnInner();
}
function _applyA11yContrast(on){
  _a11yContrastOn=(on!==false);
  try{
    const de=document.documentElement;
    if(de&&de.dataset)de.dataset.a11yContrast=_a11yContrastOn?'on':'off';
    else if(de&&typeof de.setAttribute==='function')de.setAttribute('data-a11y-contrast',_a11yContrastOn?'on':'off');
  }catch(e){console.warn('[Stats] contrast apply failed:',e.message);}
  _refreshA11yContrastButton();
  return _a11yContrastOn;
}
function _readA11yContrastPreference(){
  let v=null;
  try{
    if(typeof AndroidBridge!=='undefined'&&AndroidBridge&&typeof AndroidBridge.getA11yContrastPref==='function'){
      v=_normalizeA11yContrastValue(AndroidBridge.getA11yContrastPref());
    }
  }catch(e){console.warn('[Stats] contrast native read failed:',e.message);}
  if(v){
    try{localStorage.setItem(A11Y_CONTRAST_STORAGE_KEY,v);}catch(e){console.warn('[Stats]',e.message);}
    return v==='on';
  }
  try{v=_normalizeA11yContrastValue(localStorage.getItem(A11Y_CONTRAST_STORAGE_KEY));}catch(e){console.warn('[Stats]',e.message);}
  if(v)return v==='on';
  return true;
}
function _persistA11yContrastPreference(on){
  const v=on?'on':'off';
  try{localStorage.setItem(A11Y_CONTRAST_STORAGE_KEY,v);}catch(e){console.warn('[Stats]',e.message);}
  try{
    if(typeof AndroidBridge!=='undefined'&&AndroidBridge&&typeof AndroidBridge.setA11yContrastPref==='function'){
      AndroidBridge.setA11yContrastPref(v);
    }
  }catch(e){console.warn('[Stats] contrast native write failed:',e.message);}
}
function _syncA11yContrastFromStore(){
  const on=_readA11yContrastPreference();
  _applyA11yContrast(on);
  return _a11yContrastOn;
}
function toggleA11yContrast(){
  const on=!_a11yContrastOn;
  _applyA11yContrast(on);
  _persistA11yContrastPreference(on);
  try{if(typeof _haptic==='function')_haptic('BUTTON_PRESS');}catch(e){console.warn('[Stats]',e.message);}
  // v1.2.4 round-185: visible confirmation matching chess.html's bilingual contrast toast.
  try{if(typeof _showStatsToast==='function')_showStatsToast(T(on?'contrast_on':'contrast_off'));}catch(e){console.warn('[Stats]',e.message);}
}

// Initialize — get payload from Java bridge
function init(){
  // v1.2.4 round-182 (F3): apply the persisted high-contrast preference before
  // painting the themed UI, then keep it aligned across pages.
  _syncA11yContrastFromStore();
  // v1.0.8 PHASE 22 (bug fix): Apply system dark/light theme via data-theme attribute.
  // Uses AndroidBridge.isSystemDarkMode() (Xiaomi HyperOS 3 compatibility).
  try{
    let isLight=false;
    if(typeof AndroidBridge!=='undefined'&&typeof AndroidBridge.isSystemDarkMode==='function'){
      isLight=!AndroidBridge.isSystemDarkMode();
    }else if(window.matchMedia&&window.matchMedia('(prefers-color-scheme: light)').matches){
      isLight=true;
    }
    document.documentElement.dataset.theme = isLight?'light':'dark'; // v1.2.3 (S7761): dataset API
  }catch(e){console.warn('[Stats] theme apply failed:',e.message);}
  if(typeof AndroidBridge!=='undefined'&&AndroidBridge.getStatsPayload){
    try{
      const payloadStr=AndroidBridge.getStatsPayload();
      if(payloadStr){
        _payload=JSON.parse(payloadStr);
        _fenSelected=false;
        if(_payload.lang)_lang=_payload.lang;
        // v1.1.0 Phase 54 rev22: Set gameVariant from payload for Chess960 support
        if(_payload.gameVariant)gameVariant=_payload.gameVariant;
      }
    }catch(e){console.error('init error:',e);}
  }
  // v1.2.4 round-180 (D01, 3.1.1): synchronise the document language with the page language.
  document.documentElement.lang=(_lang==='zh'?'zh-CN':'en');
  // v1.0.4 Rev27: Install global hyperlink interceptor for stats.html.
  // Any <a href="http(s)://..."> click is routed to AndroidBridge.openUrlInBrowser()
  // (registered in StatsActivity.java) which launches the system default browser.
  // The WebViewClient in StatsActivity also intercepts at the navigation layer
  // (defense-in-depth), but this JS handler gives us preventDefault() so the
  // WebView never even attempts to load the external URL.
  if(!_statsLinkHandlerInstalled){
    _statsLinkHandlerInstalled=true;
    document.addEventListener('click',function(e){
      var a=e.target.closest&&e.target.closest('a[href]');
      if(!a)return;
      var href=a.getAttribute('href')||'';
      if(!href||href.charAt(0)==='#')return;
      // v1.2.3 round-39: use .startsWith() instead of .indexOf() !== 0.
      if(!href.startsWith('http://')&&!href.startsWith('https://'))return;
      e.preventDefault();
      try{
        if(typeof AndroidBridge!=='undefined'&&AndroidBridge.openUrlInBrowser){
          AndroidBridge.openUrlInBrowser(href);
        }else{
          try{window.open(href,'_blank');}catch(err){console.warn('[Stats] window.open fallback failed:',err.message);}
        }
      }catch(err){console.error('openUrlInBrowser failed:',err);}
    },true);
  }
  // Update button text based on language
  _updateButtonText();
  render();
}
var _statsLinkHandlerInstalled=false;

// Update button text based on current language
function _updateButtonText(){
  const importText=document.getElementById('btnImportText');
  if(importText)importText.textContent=_lang==='zh'?'导入':'Import';
  const reviewText=document.getElementById('btnReviewText');
  if(reviewText)reviewText.textContent=_lang==='zh'?'复盘':'Review';
  const backBtn=document.getElementById('btnBack');
  if(backBtn)backBtn.textContent=_lang==='zh'?'返回':'Back';
  const contrastBtn=document.getElementById('btnContrast');
  if(contrastBtn){
    contrastBtn.setAttribute('aria-label',T('contrast'));
    contrastBtn.innerHTML=_a11yContrastBtnInner();
  }
  // Update title
  const titleEl=document.querySelector('.hdr h1');
  if(titleEl)titleEl.textContent=_lang==='zh'?'📊 统计数据':'📊 Statistics';
  const skipEl=document.getElementById('statsSkipLink');
  if(skipEl)skipEl.textContent=T('skip_main');
  // Update loading text
  const loadingEl=document.getElementById('content');
  if(loadingEl&&loadingEl.querySelector('.loading')){
    loadingEl.innerHTML='<main id="main" tabindex="-1"><div class="loading">'+(_lang==='zh'?'加载中...':'Loading...')+'</div></main>';
  }
}

// Handle Android back button — return to main game
// v1.0.4 Round-5 Rev27 (Kimi stats.html P0 fix): Only intercept Backspace when
// the key event did NOT originate from an INPUT, TEXTAREA, or contentEditable
// element. Previously, pressing Backspace while editing the PGN paste field or
// any prompt input would (1) preventDefault the character deletion AND (2)
// immediately bounce the user back to the main game — making text editing
// impossible. Now editing fields work normally, and Backspace-as-back only
// fires when the user is NOT focused on a text input.
document.addEventListener('keydown',function(e){
  if(e.key==='Backspace'||e.keyCode===8){
    var tgt=e.target;
    if(tgt&&((tgt.tagName==='INPUT')||(tgt.tagName==='TEXTAREA')||(tgt.tagName==='SELECT')||tgt.isContentEditable)){
      return; // Let the default delete-character action happen
    }
    if(document.querySelector('.dov[role="dialog"]'))return; // dialog open: Backspace never navigates
    if(tgt&&tgt.closest&&tgt.closest('button,a,[role="option"],[role="button"]'))return;
    e.preventDefault();
    // v1.0.7 PHASE 19 (bug fix): If the import-back dialog is visible, dismiss
    // it instead of calling returnToGame() (which would re-open the same dialog).
    // Previously, after the user dismissed the dialog with Cancel, the next
    // Backspace would immediately re-open it — trapping keyboard users.
    if(typeof _statsImportBackDialogVisible!=='undefined'&&_statsImportBackDialogVisible){
      if(typeof _statsImportBackDismiss==='function')_statsImportBackDismiss();
      return;
    }
    returnToGame();
  }
});

// v1.2.4 round-182 (F3): keep the contrast switch synchronized when the page
// becomes visible again or another page updates the shared preference.
try{
  window.addEventListener('storage',function(e){if(!e||e.key===A11Y_CONTRAST_STORAGE_KEY)_syncA11yContrastFromStore();});
  document.addEventListener('visibilitychange',function(){if(!document.hidden)_syncA11yContrastFromStore();});
  window.addEventListener('focus',function(){_syncA11yContrastFromStore();});
}catch(e){console.warn('[Stats] contrast sync listeners failed:',e.message);}

window.addEventListener('load',init);
// v1.0.4 Rev31: Re-compute stats board piece size on resize/orientationchange.
// This ensures pieces remain correctly sized when the user rotates the device
// while the stats page is open.
window.addEventListener('resize',function(){_updateStatsBoardPieceSize();});
window.addEventListener('orientationchange',function(){setTimeout(_updateStatsBoardPieceSize,100);});
</script>
</body>
</html>
