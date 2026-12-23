// ===================== MODULE: ui =====================
// Rendering, interaction, dialog management
// Depends on: game-logic, eco-data, tablebase, ai-bridge
//
// Copyright (C) 2026 Regalia
//
// UI layout and interaction patterns derived from DroidFish
// (Copyright (C) Peter Österlund, GPL v3)
// Modified by Regalia on 2026-06-15
//
// AI-GEN: AI assisted
// This code was AI-assisted and has been reviewed for GPL v3 compliance.
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
// GNU General Public License for more details.
//
// You should have received a copy of the GNU General Public License
// along with this program. If not, see <https://www.gnu.org/licenses/>.

// Global haptic feedback for all interactive elements
// v1.0.8 PHASE 22 (supplement): Also play a 'select' sound for all button clicks.
// This provides unified audio feedback for EVERY interactive element without
// needing to modify each inline onclick. Specific functions (undoMove, redoMove,
// flipBoard, etc.) already play their own specialized sounds; this global
// 'select' sound complements them (the compressor prevents clipping overlap).
document.addEventListener('click', function(e) {
  const btn = e.target.closest('.btn, .btn-compact, .diff-b, .toggle, .clr-btn, .prom-btn, .setup-btn, .setup-del, .setup-clr, .hdr-btn, .hdr-btn-lg');
  if (btn) {
    if (!(btn.classList.contains('toggle') || btn.closest('.toggle'))) {
      HapticManager.fire('BUTTON_PRESS');
    }
    // v1.0.8 PHASE 22 supplement: unified button-click sound
    try{if(typeof playSound==='function')playSound('select');}catch(_e){}
  }
}, true);

// v1.0.4 Round-5 Rev27: Global hyperlink interceptor.
// Any <a href="http(s)://..."> clicked anywhere in the document (About dialog,
// license links, etc.) is routed to AndroidBridge.openUrlInBrowser() which
// launches the system default browser. The default WebView navigation is
// suppressed via preventDefault() so the WebView itself never tries to load
// the external URL (which would either fail or be blocked by CSP).
// Internal anchor links (href="#...") and empty hrefs are left alone.
document.addEventListener('click', function(e) {
  const a = e.target.closest && e.target.closest('a[href]');
  if (!a) return;
  const href = a.getAttribute('href') || '';
  // Skip in-page anchors and empty links
  if (!href || href.charAt(0) === '#') return;
  // Only intercept http(s) links — let mailto:/tel: etc. be handled by the OS
  // through shouldOverrideUrlLoading in ChessWebViewClient.
  // v1.2.3 round-39: use .startsWith() instead of .indexOf() !== 0 (clearer intent).
  if (!href.startsWith('http://') && !href.startsWith('https://')) return;
  e.preventDefault();
  try {
    if (typeof AndroidBridge !== 'undefined' && AndroidBridge.openUrlInBrowser) {
      AndroidBridge.openUrlInBrowser(href);
    } else {
      // Fallback for desktop debugging: open in a new tab
      try { window.open(href, '_blank'); } catch (err) {}
    }
  } catch (err) {
    console.error('openUrlInBrowser failed:', err);
  }
}, true);

// Touch scroll prevention: block default scroll when touch moves >10px on board
// (main game mode only). In REVIEW mode, we WANT the board to be scrollable
// (the whole review body scrolls when the user slides on the board), so we
// skip the preventDefault.
//
// v1.0.5 Round-6 Rev49 NEW: Long-press on any board square toggles the
// board anti-shake stabilization on/off. The long-press is detected by
// holding the touch for ≥500ms without moving >10px. When triggered, we
// call AndroidBridge.toggleStabilization() (Java handles sensor registration
// and shows a Toast in the current language). A haptic feedback is fired
// so the user knows the long-press was registered.
(function(){
  let _touchStartX=0, _touchStartY=0, _touchOnBoard=false;
  // v1.0.5 Rev49: long-press detection state
  let _longPressTimer=null;
  let _longPressFired=false;
  const _LONG_PRESS_MS=500; // 500ms hold = long-press
  const _LONG_PRESS_MOVE_TOLERANCE=10; // px — cancel if moved more than this
  document.addEventListener('touchstart',function(e){
    const t=e.touches[0];
    _touchStartX=t.clientX; _touchStartY=t.clientY;
    _touchOnBoard=!!(e.target.closest&&e.target.closest('.bgrid'));
    // v1.0.5 Rev49: start long-press timer if touch is on the board
    if(_touchOnBoard){
      _longPressFired=false;
      if(_longPressTimer)clearTimeout(_longPressTimer);
      _longPressTimer=setTimeout(function(){
        _longPressFired=true;
        // Fire haptic feedback so the user knows the long-press registered
        try{if(typeof HapticManager!=='undefined'&&HapticManager.fire)HapticManager.fire('BUTTON_PRESS');}catch(_e){}
        // Toggle stabilization via the Java bridge
        try{
          if(typeof AndroidBridge!=='undefined'&&AndroidBridge.toggleStabilization){
            AndroidBridge.toggleStabilization();
          }
        }catch(_e){console.warn('toggleStabilization bridge call failed',_e);}
      },_LONG_PRESS_MS);
    }
  },{passive:true});
  document.addEventListener('touchmove',function(e){
    if(!_touchOnBoard)return;
    const t=e.touches[0];
    if(!t)return; // round-176 (B-04): last finger lifted mid-gesture
    const dx=Math.abs(t.clientX-_touchStartX);
    const dy=Math.abs(t.clientY-_touchStartY);
    // v1.0.5 Rev49: cancel long-press if moved too much
    if(dx>_LONG_PRESS_MOVE_TOLERANCE||dy>_LONG_PRESS_MOVE_TOLERANCE){
      if(_longPressTimer){clearTimeout(_longPressTimer);_longPressTimer=null;}
    }
    // v1.0.3-p8: in review mode, allow touch-slide on the board to scroll the
    // whole review body (the user explicitly requested this). Only block the
    // default scroll in non-review modes (main game, setup) where board slides
    // should NOT scroll the page.
    if(reviewMode!==undefined&&reviewMode)return;
    if(dx>10||dy>10){
      e.preventDefault();
    }
  },{passive:false});
  // v1.2.4 round-176 (B-04): a long-press suppresses exactly the click that follows
  //   ITS OWN touchend — the 300ms fallback only releases a stale flag when no click
  //   arrives (e.g. the touchend landing off a board square). touchcancel clears both
  //   the timer and the fired flag, so a cancelled gesture can never eat a later tap.
  let _suppressReleaseTimer=null;
  document.addEventListener('touchend',function(e){
    // v1.0.5 Rev49: clear long-press timer on touch end
    if(_longPressTimer){clearTimeout(_longPressTimer);_longPressTimer=null;}
    // If long-press fired, suppress the click (so the square doesn't also
    // get selected/deselected). We do this by setting a flag that sqClick()
    // checks. Since click fires after touchend, we use a short-lived flag.
    if(_longPressFired){
      _longPressFired=false;
      // Set a flag to suppress the next click on a board square
      window._suppressNextBoardClick=true;
      if(_suppressReleaseTimer)clearTimeout(_suppressReleaseTimer);
      _suppressReleaseTimer=setTimeout(function(){_suppressReleaseTimer=null;window._suppressNextBoardClick=false;},300);
    }
  },{passive:true});
  document.addEventListener('touchcancel',function(e){
    if(_longPressTimer){clearTimeout(_longPressTimer);_longPressTimer=null;}
    if(_suppressReleaseTimer){clearTimeout(_suppressReleaseTimer);_suppressReleaseTimer=null;}
    _longPressFired=false;
    window._suppressNextBoardClick=false;
  },{passive:true});
})();


// ===================== CHESS ENGINE =====================
// =====================================================================
// MODULE BOUNDARIES (for future splitting):
// [STORE]     - State management, dirty flags, DOM cache
// [GAME]      - Chess rules, move generation, position evaluation
// [AI]        - Stockfish/AndroidBridge communication
// [UI]        - Rendering, interaction, dialog management
// [ECO]       - ECO opening data and lookup
// [REVIEW]    - Review mode logic and rendering
// [ENGINE_CFG] - Engine configuration panel
// =====================================================================

// ===================== RENDER SCHEDULING NOTE =====================
// v1.2.3 round-20 (known-issue C): the DIRTY_* incremental-render subsystem
//   (constants/markDirty/_scheduleRender/_performDirtyRender/Integer_bitcount,
//   ~80 lines) was REMOVED as dead code. Every markDirty() call site passed
//   DIRTY_FULL or DIRTY_MOVES|DIRTY_PANEL|DIRTY_EVAL — both always routed to
//   a full render() via _performDirtyRender's full-render branch, so the
//   granular board/eval incremental path was unreachable. markDirty(x) call
//   sites now call render() directly (identical behavior; render() has its
//   own rAF throttle). The shared square-rendering primitives
//   (_updateSingleSq/_updateChangedSquares) remain — used by
//   the live _updateBoardLightweight selection/hover path.
//   (v1.2.3 round-48, RED-5: _getSqElCache removed from the list above — it
//   was dead code with zero call sites; the previous wording falsely implied
//   it was part of the live path.)

// ===================== DOM ELEMENT CACHE =====================
let _cachedElements = {};

/**
 * Get a cached DOM element reference. Returns null if not found.
 * Cache is invalidated on full render (innerHTML rebuild).
 * @param {string} id - Element ID to look up
 * @returns {HTMLElement|null}
 */
function _el(id) {
  if (!_cachedElements[id]) {
    _cachedElements[id] = document.getElementById(id);
  }
  return _cachedElements[id];
}

/** Invalidate all cached element references (call after innerHTML rebuild) */
function _invalidateElCache() {
  _cachedElements = {};
}

// v1.2.3 round-48 (RED-5): `_sqElCache` DELETED — dead cache. Its only reader
//   was the (also-deleted) _getSqElCache; all remaining writes were pure
//   invalidation of a cache nothing consumed.
// v1.0.2 (qw3.7max audit): Cached review-moves-list element — avoids
// getElementById('reviewMovesList') on every render's scroll-into-view path.
// Assigned after full render (when the element is freshly created), cleared
// on cache invalidation.
let _rListEl = null;

// v1.0.4 ROUND-5 REV13: Persistent .mlist scroll state — the scroll EVENT
// LISTENER is the AUTHORITATIVE source. The save phase only seeds on first render.
// v1.0.4 Rev30 ROBUSTNESS FIX: Added _scrollRestoreGuard flag. When we
// programmatically set scrollTop during the restore phase, the browser fires
// 'scroll' events with INTERMEDIATE values (especially with scroll-behavior:
// smooth on .mlist). These intermediate events were overwriting
// _mlistScrollState.scrollTop, causing the NEXT render to restore to a stale
// intermediate position — manifesting as "list repeatedly jumps back to top".
// The guard suppresses scroll-event handling during programmatic restoration.
let _mlistScrollState={scrollTop:0,atBottom:false,valid:false};
let _scrollRestoreGuard=false; // true while we're programmatically restoring scroll
function _onMlistScroll(e){
  if(_scrollRestoreGuard)return; // ignore events from our own programmatic scroll
  const el=e.target;
  if(!el||el.scrollHeight===0||el.clientHeight===0)return;
  _mlistScrollState.scrollTop=el.scrollTop;
  _mlistScrollState.atBottom=(el.scrollTop+el.clientHeight>=el.scrollHeight-40);
  _mlistScrollState.valid=true;
}

// v1.2.3 round-48 (RED-5): _getSqElCache() DELETED — zero call sites anywhere
//   in chess.src (verified by full-directory grep); the live incremental paths
//   (updateAfterMove/_updateChangedSquares) query '.sq' directly.

// ===================== STATE MANAGEMENT =====================

// ===================== ERROR BOUNDARY =====================
// Crash-recovery schema v2. JSON cannot represent Map/Set, so their contents
// are encoded explicitly instead of being silently replaced by `{}`.
function _recoveryEncodeState(state){
  if(!state||typeof state!=='object')return null;
  const out={};
  for(const key of Object.keys(state)){
    if(key!=='posCount'&&key!=='setupCastleMarks')out[key]=state[key];
  }
  out.posCount=(state.posCount instanceof Map)
    ?Array.from(state.posCount.entries()).filter(function(kv){return kv&&kv.length===2&&Number.isFinite(Number(kv[1]))&&Number(kv[1])>0;})
    :[];
  if(state.setupCastleMarks instanceof Set)out.setupCastleMarks=Array.from(state.setupCastleMarks.values()).map(String);
  return JSON.parse(JSON.stringify(out));
}
function _recoveryDecodeState(raw){
  const restored=JSON.parse(JSON.stringify(raw));
  const counts=new Map();
  if(Array.isArray(raw.posCount)){
    for(const kv of raw.posCount){
      if(!Array.isArray(kv)||kv.length!==2)continue;
      const key=kv[0],count=Number(kv[1]);
      if((typeof key==='string'||typeof key==='number')&&Number.isFinite(count)&&count>0)counts.set(key,count);
    }
  }
  // v1.2.4 round-124 (B7/N03): an absent repetition map must NOT become a
  //   fabricated count of one — that silently turned an unverifiable history
  //   into a "complete game". The caller rebuilds the counts by replaying;
  //   when it cannot, the state is marked and every repetition claim off.
  if(counts.size===0)restored.repetitionUnknown=true;
  restored.posCount=counts;
  if(Array.isArray(raw.setupCastleMarks))restored.setupCastleMarks=new Set(raw.setupCastleMarks.map(String));
  else if(raw.setupCastleMarks&&typeof raw.setupCastleMarks==='object')restored.setupCastleMarks=new Set();
  return restored;
}
function _recoveryJsonClone(value){return value==null?value:JSON.parse(JSON.stringify(value));}
/**
 * v1.2.4 round-124 (B7/N03): rebuild the repetition counts by replaying the
 * recorded moves from the initial position. byPly[k]/keys[k] describe the
 * position after k records. A skipped token (null record) advances the side
 * to move exactly as the import replay does and adds no position. Returns
 * null when the history cannot be replayed — the caller must then mark the
 * state instead of inventing a count.
 */
function _recoveryReplayCounts(initState,records,neededPlies){
  if(!initState||!Array.isArray(initState.board))return null;
  const work=cloneS(initState);
  work.posCount=new Map();
  work.posKey=_positionKey(work);
  work.posCount.set(work.posKey,1);
  // v1.2.4 round-125: only the plies the caller reads back get a Map COPY — every
  //   record is still replayed (the accumulated counts must stay correct), but a long
  //   game no longer allocates one Map per ply that nobody consults.
  const _want=function(i){return !neededPlies||neededPlies.has(i);};
  const byPly=[_want(0)?new Map(work.posCount):null],keys=[work.posKey];
  const list=Array.isArray(records)?records:[];
  // v1.2.4 round-124 (B9-04): number of records from which the replayed prefixes are
  //   no longer verified (a skipped token was never a real position). Infinity = all
  //   prefixes verified.
  let unverifiedFrom=Infinity;
  for(let i=0;i<list.length;i++){
    const rec=list[i];
    if(rec===null||rec===undefined){
      // v1.2.4 round-124 (B5-02): the FIRST record of a black-to-move game is the
      //   display placeholder pushed by _prependBlackToMovePlaceholder() — it
      //   keeps the index, but the side to move is already black, so it must
      //   NOT be replayed as a skipped move. Any other null IS a skipped move.
      const _isLeadingPlaceholder=(i===0&&initState.currentTurn==='black');
      if(!_isLeadingPlaceholder){
        work.currentTurn=OPP_COLOR[work.currentTurn];
        // v1.2.4 round-124 (B9-04): a skipped token was never a verified position —
        //   every prefix from here on depends on it, so the caller marks them unknown
        //   instead of accepting a matching final key.
        if(unverifiedFrom===Infinity)unverifiedFrom=i+1;
      }
      work.posKey=_positionKey(work);
      byPly.push(_want(byPly.length)?new Map(work.posCount):null);keys.push(work.posKey);
      continue;
    }
    const from=typeof rec.from==='string'?algPos(rec.from):rec.from;
    const to=typeof rec.to==='string'?algPos(rec.to):rec.to;
    if(!from||!to||!rec.piece)return null;
    const mv={from:from,to:to,piece:rec.piece,promotion:rec.promotion||null};
    // v1.2.4 round-124 (B5-01): Chess960 castling is recognised ONLY from the
    //   explicit flag (round-91), so the replay must carry it — enterReview()
    //   and _replayMovesToState() already do.
    if(rec.isCastling&&rec.piece.type==='king')mv.castle=(to.col===6)?'kingside':'queenside';
    const undo=makeMvInPlace(work,mv);
    if(!undo)return null;
    byPly.push(_want(byPly.length)?new Map(work.posCount):null);keys.push(work.posKey);
  }
  return {byPly:byPly,keys:keys,unverifiedFrom:unverifiedFrom};
}
// v1.2.4 round-161 (N21): replay records from a candidate start and reject any move that is
//   NOT LEGAL in the replayed position. _recoveryReplayCounts deliberately applies moves
//   mechanically (it also replays prefixes that contain skipped tokens), so it cannot tell
//   a genuine standard-start game from an arbitrary position that happens to be reachable
//   through illegal moves (the B8-02 shape). The N21 branch uses this strict variant; the
//   setupFEN branch keeps the mechanical replay (its provenance is the explicit FEN).
function _recoveryReplayLegalCounts(startState,records,neededPlies){
  if(!startState||!Array.isArray(startState.board))return null;
  const work=cloneS(startState);
  work.posCount=new Map();
  work.posKey=_positionKey(work);
  work.posCount.set(work.posKey,1);
  const _want=function(i){return !neededPlies||neededPlies.has(i);};
  const byPly=[_want(0)?new Map(work.posCount):null],keys=[work.posKey];
  const list=Array.isArray(records)?records:[];
  for(let i=0;i<list.length;i++){
    const rec=list[i];
    if(rec===null||rec===undefined)return null;
    const from=typeof rec.from==='string'?algPos(rec.from):rec.from;
    const to=typeof rec.to==='string'?algPos(rec.to):rec.to;
    if(!from||!to||!rec.piece)return null;
    let _legal=false;
    try{
      const _legalList=allLegalMoves(work);
      for(const _lm of _legalList){
        // v1.2.4 round-169 (#36): the record's castling flag must agree with the legal move —
        //   a plain king step mislabelled as castling would otherwise replay as a castle.
        const _lmCastle=!!((_lm.to&&_lm.to.castle)||_lm.castle);
        if(_lm.from.row===from.row&&_lm.from.col===from.col
           &&_lm.to.row===to.row&&_lm.to.col===to.col
           &&(_lm.promotion||null)===(rec.promotion||null)
           &&_lmCastle===!!rec.isCastling){_legal=true;break;}
      }
    }catch(e){_legal=false;}
    if(!_legal)return null;
    const mv={from:from,to:to,piece:rec.piece,promotion:rec.promotion||null};
    if(rec.isCastling&&rec.piece.type==='king')mv.castle=(to.col===6)?'kingside':'queenside';
    const undo=makeMvInPlace(work,mv);
    if(!undo)return null;
    byPly.push(_want(byPly.length)?new Map(work.posCount):null);keys.push(work.posKey);
  }
  return {byPly:byPly,keys:keys,unverifiedFrom:Infinity};
}
/**
 * v1.2.4 round-120 (R120-06): count the kings actually standing on a board.
 *
 * Read-only on purpose. validateSetupPosition() is NOT used here: it MUTATES
 * the state it inspects (it re-derives wk/bk, rewrites castlingRights /
 * enPassantTarget from the markers and re-syncs the Zobrist hash), so calling
 * it on the state that is about to be restored would silently rewrite the
 * snapshot's position. It is also too strict for a restore gate — a false
 * positive would DISCARD a real game the user could have continued.
 *
 * The narrow rule implemented here is exactly the reported harm: a board that
 * is missing a king cannot be a live game (the rule checks would call it
 * stalemate / the renderer and the engine would be fed an illegal position),
 * so such a snapshot may only be restored into setup mode.
 *
 * @param {Array} board - the 8x8 board from a snapshot gameState
 * @returns {{white:number,black:number}} kings found per color
 */
function _recoveryKingCounts(board){
  // v1.2.4 round-120b: ONE return statement (SonarCloud javascript:S3516 — the
  //   two early `return counts` paths made every return the same expression).
  const counts={white:0,black:0};
  if(Array.isArray(board)){
    for(const row of board){
      if(!Array.isArray(row))continue;
      for(const cell of row){
        if(cell&&cell.type==='king'&&(cell.color==='white'||cell.color==='black'))counts[cell.color]++;
      }
    }
  }
  return counts;
}
function _recoveryBuildSnapshot(src){
  // v1.2.4 round-131: in review mode gameState is the REVIEW position (reviewGoTo()
  //   rewrites it) — a save must persist the LIVE game, which _preReviewSnapshot holds.
  const _live=(src&&typeof src==='object')?src:null;
  const _gs=_live?_live.gameState:gameState;
  const _mr=_live?_live.moveRecords:moveRecords;
  const _sh=_live?_live.stateHistory:stateHistory;
  const _rs=_live?_live._redoStack:((typeof _redoStack!=='undefined')?_redoStack:[]);
  const _lm=_live?_live.lastMove:lastMove;
  const _go=_live?_live.gameOver:gameOver;
  // v1.2.4 round-137c: an accepted draw claim belongs to the game it ended — it must survive a
  //   snapshot restore, or the review re-derives an ordinary status for the terminal step.
  const _ac=(typeof _getAcceptedDrawClaim==='function')?_getAcceptedDrawClaim():null;
  const _accClaim=_ac?{key:_ac.key,status:_ac.status,count:_ac.count,step:_ac.step}:null;
  return {
    schemaVersion:3,
    // v1.2.4 round-162 (D5): schema v3 restores the review position. Read from the
    // LIVE globals (not from _src, which is the pre-review snapshot in review mode).
    review:(typeof reviewMode!=='undefined'&&reviewMode===true)?{active:true,step:(typeof reviewStep==='number'?reviewStep:0)}:null,
    gameState:_recoveryEncodeState(_gs),
    moveRecords:_recoveryJsonClone(_mr),
    stateHistory:(Array.isArray(_sh)?_sh:[]).map(function(entry){
      const copy=_recoveryJsonClone(entry)||{};
      copy.state=_recoveryEncodeState(entry&&entry.state);
      return copy;
    }),
    redoStack:(Array.isArray(_rs)?_rs:[]).map(function(entry){
      const copy=_recoveryJsonClone(entry)||{};
      copy.state=_recoveryEncodeState(entry&&entry.state);
      return copy;
    }),
    playerColor:playerColor,
    aiLevel:aiLevel,
    gameOver:_go,
    gameOverStatusKey:_gameOverStatusKey,
    lastMove:_recoveryJsonClone(_lm),
    setupFEN:(typeof _setupFEN!=='undefined')?_setupFEN:null,
    // v1.2.4 round-123 (R123-15): an unfinished setup session must carry the
    //   PRE-SETUP baseline (window._setupEntrySnap: state + FEN). Without it a
    //   crash during setup restored the EDITED board and used that board as its
    //   own baseline, so the "position modified?" gate could never fire and
    //   the game was silently restarted from a position that no longer
    //   matched the recorded moves.
    // v1.2.4 round-153 (O08): the pre-setup TERMINAL result travels with the baseline
    //   too. Without it a restart during setup lost a resign/mate that the in-session
    //   exit restores, so the finished game came back playable.
    setupEntrySnap:(typeof window!=='undefined'&&window._setupEntrySnap&&window._setupEntrySnap.state)
      ?{state:_recoveryEncodeState(window._setupEntrySnap.state),fen:window._setupEntrySnap.fen||null,over:_recoveryJsonClone(window._setupEntrySnap.over)||null}
      :null,
    // v1.2.4 round-120 (R120-06): an UNFINISHED setup session must be
    //   restorable as a setup session. Without this flag a crash that happened
    //   while the user was still arranging pieces (e.g. after deleting the
    //   white king) saved the edited board with no setup marker at all, and the
    //   restore path loaded it into a normal game — where the position is not
    //   a legal one and the rule checks can declare a bogus result.
    setupMode:(typeof setupMode!=='undefined')?!!setupMode:false,
    // v1.2.4 round-124 (B8-09): a game whose explicit start choice was still open
    //   must be restored as "not started yet" — no clock, no eval / AI dispatch.
    setupStartPending:(typeof isSetupStartPending==='function')?isSetupStartPending():false,
    importedStartMoveNum:(typeof _importedStartMoveNum!=='undefined')?_importedStartMoveNum:1,
    gameClocks:(typeof _snapshotClocks==='function')?_snapshotClocks():null,
    timeControl:_recoveryJsonClone(dlgTimeControl),
    gameVariant:gameVariant,
    gameSPID:gameSPID,
    playerWhite:(typeof playerWhite!=='undefined')?playerWhite:undefined,
    playerBlack:(typeof playerBlack!=='undefined')?playerBlack:undefined,
    // v1.2.4 round-120 (R120-25): a game that ended on TIME or by RESIGNATION
    //   carries its winner in _timeoutWinnerColor / _resignWinnerColor. The
    //   snapshot kept gameOver/_gameOverStatusKey but not the winner, so a
    //   restored timeout/resignation lost the side that won (the status text
    //   and the PGN [Result] fell back to a draw).
    resignWinnerColor:(typeof _resignWinnerColor!=='undefined')?_resignWinnerColor:null,
    timeoutWinnerColor:(typeof _timeoutWinnerColor!=='undefined')?_timeoutWinnerColor:null,
    // v1.2.4 round-159 (N30/N53): the imported [Result] is a game attribute — keep it across a restore.
    importedGameResult:(typeof window!=='undefined'&&typeof window._importedGameResult==='string')?window._importedGameResult:null,
    acceptedDrawClaim:_accClaim,
    timestamp:Date.now()
  };
}
/**
 * v1.2.4 round-124 (exit save): the exit dialog promises "当前对局与复盘进度已自动保存",
 *   so the game snapshot is written at the same points the eval cache is flushed
 *   (exit confirm, pagehide / visibilitychange / beforeunload, Java flushAllState).
 *   Nothing is written for an untouched game (no prompt noise) or while a restore is
 *   being applied (a half-applied state must never be captured).
 */
function _recoverySaveSnapshotNow(exitSave){
  // v1.2.4 round-162 (B-03): return {attempted, skipped, nativeOk, localOk} so the
  // exit-confirm dialog can tell the user when BOTH backends failed.
  try{
    const R=(typeof window!=='undefined')?window._recovery:null;
    if(R&&R.applying)return{attempted:false,skipped:true,reason:'applying',nativeOk:false,localOk:false};
    // v1.2.4 round-125: only an UNTOUCHED default position is skipped. A custom start,
    //   a started timed game and a setup position still waiting for its start choice
    //   have no moves yet, but they are real games the player would want back.
    const _pendingStart=(typeof isSetupStartPending==='function')&&isSetupStartPending();
    const _customStart=(typeof _setupFEN!=='undefined'&&!!_setupFEN)
      ||(typeof gameVariant!=='undefined'&&gameVariant==='chess960');
    const _clockStarted=(typeof gameClocks!=='undefined'&&!!gameClocks);
    // v1.2.4 round-136: a game undone back to its start still has a redo stack — it is not an
    //   untouched default position, so the snapshot must be written.
    if(!setupMode&&moveRecords.length===0&&!gameOver&&!_pendingStart&&!_customStart&&!_clockStarted
       &&(typeof _redoStack==='undefined'||!_redoStack||_redoStack.length===0))return{attempted:false,skipped:true,reason:'untouched',nativeOk:false,localOk:false};
    const _src=(typeof reviewMode!=='undefined'&&reviewMode&&typeof _preReviewSnapshot!=='undefined'&&_preReviewSnapshot)?_preReviewSnapshot:null;
    const snap=_recoveryBuildSnapshot(_src);
    // v1.2.4 round-125: a normal EXIT save is not a crash snapshot — it must outlive
    //   the one-hour crash-snapshot expiry (see _tryRecovery).
    if(exitSave===true)snap.exitSave=true;
    else{
      // v1.2.4 round-131: a later no-argument save (onPause / pagehide) must NOT revoke the
      //   exit-save eligibility of the SAME game; only a restore / discard / new game does.
      // v1.2.4 round-141: both backends get the SAME json, so a marker can only be lost
      //   by a FAILED write. Inherit it from whichever backend still holds the NEWER
      //   snapshot -- localStorage alone dropped a native-only exitSave, and that snapshot
      //   then expired as a crash snapshot one hour later.
      let prev=null;
      try{prev=JSON.parse(localStorage.getItem('Regalia_recovery')||'null');}catch(e){}
      try{
        const _raw=(typeof AndroidBridge!=='undefined'&&AndroidBridge.persistentGet)?AndroidBridge.persistentGet('Regalia_recovery'):null;
        const _nativeSnap=_raw?JSON.parse(_raw):null;
        if(_nativeSnap&&(!prev||(_nativeSnap.timestamp||0)>(prev.timestamp||0)))prev=_nativeSnap;
      }catch(e){}
      if(prev&&prev.exitSave===true)snap.exitSave=true;
    }
    const json=JSON.stringify(snap);
    // v1.2.4 round-154 (B12, supersedes round-152 B03): the native copy is written FIRST.
    //   The old order deleted the stale localStorage key when its own setItem failed and only
    //   THEN tried the native write — a failing native write left NO snapshot at all. The
    //   stale key is now dropped only after the native store holds this one.
    // v1.2.4 round-155 (N14/N15/N33/N34): only the synchronous commit() result proves
    //   the native write landed; a failed write must never let the stale local key be dropped.
    let _nativeOk=false;
    try{
      if(typeof AndroidBridge!=='undefined'){
        if(typeof AndroidBridge.persistentSetSync==='function')_nativeOk=AndroidBridge.persistentSetSync('Regalia_recovery',json)===true;
        else if(AndroidBridge.persistentSet)AndroidBridge.persistentSet('Regalia_recovery',json);
      }
    }catch(e){console.warn('[UI]',e?.message?e.message:e);}
    let _localOk=false;
    try{localStorage.setItem('Regalia_recovery',json);_localOk=true;}catch(e){
      console.warn('[UI]',e?.message?e.message:e);
      // (round-152 B03) a stale localStorage key would shadow the newer native copy.
      if(_nativeOk){try{localStorage.removeItem('Regalia_recovery');}catch(e2){}}
    }
    return{attempted:true,skipped:false,nativeOk:_nativeOk,localOk:_localOk};
  }catch(e){
    // v1.2.4 round-167 (K42/K44): a throw while building/serialising the snapshot IS a save
    //   failure — it must enter the exit second confirmation, never report a normal skip.
    console.warn('[UI]',e?.message?e.message:e);
    return{attempted:true,skipped:false,reason:'error',nativeOk:false,localOk:false};
  }
}
if(typeof window!=='undefined')window._saveRecoverySnapshot=_recoverySaveSnapshotNow;
/**
 * Global error boundary — catches rendering errors and shows
 * user-friendly recovery UI instead of white screen.
 */
(function _installErrorBoundary() {
  const _origOnError = window.onerror;
  window.onerror = function(msg, url, line, col, error) {
    console.error('Global error caught:', error || msg);

    // Save current game state for recovery
    // v1.2.4 round-152 (R02): use the canonical _recoverySaveSnapshotNow()
    //   so the same guards (applying check, untouched-game skip, exitSave
    //   inheritance) apply to error-boundary writes.
    try{_recoverySaveSnapshotNow();}catch(e){console.warn('[UI]',e?.message?e.message:e);}

    // If this is a render error (indicated by the stack trace), show recovery UI
    // v1.2.3 round-38 (SonarCloud S7765): use .includes() instead of
    //   .indexOf() !== -1 for the existence check (clearer semantics, handles
    //   NaN correctly via SameValueZero).
    if (error?.stack && error.stack.includes('renderInternal')) {
      const app = document.getElementById('app');
      if (app) {
        app.innerHTML = '<div style="display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:100vh;background:var(--bg);color:var(--text);padding:20px;text-align:center;font-family:system-ui,sans-serif">' +
          '<div style="font-size:3rem;margin-bottom:16px">♔</div>' +
          '<h2 style="color:var(--accent2);margin-bottom:12px">'+T('app_name')+' v1.2.5</h2>' +
          '<p style="color:#a08050;margin-bottom:20px;max-width:300px">'+T('render_error')+'</p>' +
          '<button onclick="location.reload()" style="padding:12px 24px;background:var(--btn-a-bg);color:var(--bg);border:none;border-radius:6px;font-size:1rem;font-weight:700;cursor:pointer">'+T('refresh_page')+'</button>' +
          '</div>';
      }
    }

    // Call existing error handler if present
    if (_origOnError) _origOnError.call(this, msg, url, line, col, error);
    return true; // Suppress default error handling
  };
})();

// Auto-recover from localStorage on startup
// ==========================================================================
// v1.2.4 round-112 (O-07): crash recovery is now an EXPLICIT, USER-CONFIRMED
//   flow.
//
//   BASELINE (v1.2.1 round-9): _tryRecovery parsed and validated the crash
//   snapshot and then deliberately did NOT apply it ("silent discard"): a
//   late restore would race with the normal init path and could resurrect the
//   very state that caused the original crash. The snapshot stayed in storage
//   for 5s as a diagnostic artifact and was cleared afterwards.
//
//   NOW: a VALID snapshot opens a bilingual confirm dialog ("上次异常退出，是否
//   恢复？"). ONLY an explicit user confirmation applies the snapshot. A
//   refusal, a timeout, or the user taking over (new game / PGN import)
//   discards it AND clears the storage key — no stale state survives.
//
//   The DEFAULT is still "do not restore": without an explicit confirmation
//   nothing is ever applied, so the crash-resurrection risk the baseline
//   avoided is unchanged. The validation logic is unchanged too — a snapshot
//   without a gameState, an unparsable one, or one older than 1h is still
//   discarded silently and WITHOUT a dialog.
//
//   The snapshot cannot be applied while this IIFE runs: `gameState`,
//   `moveRecords`, `playerColor` and `aiLevel` are declared ~1500 lines
//   BELOW this block (the "GAME STATE" section) and are still in their
//   temporal dead zone. The prompt is therefore deferred to a macrotask,
//   which runs after the whole bundle has been evaluated.
// ==========================================================================

// The recovery namespace lives on `window`: the bundle concatenates every
// module into ONE script scope, and the round-98/100 convention is that a NEW
// module-level binding must not be added to that scope (see
// window._animRetryTimerId). Every field is cleared on every terminal path,
// so no recovery state survives a decision.
(function _initRecoveryState(){
  if(typeof window==='undefined')return;
  if(window._recovery)return;
  window._recovery={
    promptTimeoutMs:30000, // how long the user has to decide
    active:false,          // a prompt is on screen / a decision is pending
    cancelled:false,       // the user took over — never offer the snapshot
    snapshot:null,         // the validated snapshot awaiting the decision
    timerId:0,             // the prompt timeout timer
    applying:false,        // we are inside the apply path
    stateRef:null,         // live gameState identity at prompt time
    recordsRef:null,       // live moveRecords identity at prompt time
    dialogNode:null,       // the exact r94 overlay owned by this prompt
    olderLocalRaw:null     // round-169 (#35): older local copy kept when a newer native snapshot wins
  };
})();

// v1.2.4 round-112 (O-07): the four new UI strings. The canonical _i18n table
//   lives in game-logic.js, which is OUT OF SCOPE for this round, so the keys
//   are registered into it at load time — ADDITIVE and idempotent (an
//   existing key is never overwritten). Everything is still resolved through
//   the normal T() bridge, so the dialog is bilingual in both languages. The
//   keys are listed in the round-112 delivery report and MUST be moved into
//   the static _i18n table in game-logic.js in the next round; this runtime
//   registration then becomes a no-op.
(function _registerRecoveryI18n(){
  if(typeof _i18n==='undefined'||!_i18n)return;
  const add={
    recovery_prompt_title:{zh:'上次异常退出',en:'Previous session ended unexpectedly'},
    recovery_prompt_msg:{zh:'检测到上次异常退出时保存的对局存档，是否恢复？（不恢复或超时将丢弃该存档）',en:'A snapshot of the game from the previous unexpected exit was found. Restore it? (Not restoring — or letting the prompt time out — discards the snapshot.)'},
    recovery_btn_restore:{zh:'恢复对局',en:'Restore game'},
    recovery_restore_failed:{zh:'恢复失败，存档已丢弃',en:'Restore failed — the snapshot was discarded'}
  };
  for(const k of Object.keys(add)){if(!_i18n[k])_i18n[k]=add[k];}
})();

/**
 * Remove the crash snapshot from BOTH stores (localStorage and the Java
 * persistent store). Best effort: a throwing bridge must not prevent the
 * localStorage cleanup.
 */
// v1.2.4 round-126: delete only what is STILL the snapshot read at startup — a newer
//   snapshot written meanwhile (or a localStorage write that failed while the Java store
//   already holds a new one) must survive.
// v1.2.4 round-161 (N14): the two backends are compared against their OWN startup value.
//   A single `expected` for both meant that when localStorage and the Java store held two
//   DIFFERENT stale copies, neither comparison matched, nothing was cleared, and the next
//   startup read the stale pair again. Each backend now clears only the copy that still
//   equals the value recorded for THAT backend.
function _recoveryClearSnapshotIfUnchanged(expectedLs,expectedAb){
  let _ls=null,_ab=null;
  try{_ls=localStorage.getItem('Regalia_recovery');}catch(e){_ls=null;}
  try{if(typeof AndroidBridge!=='undefined'&&AndroidBridge.persistentGet)_ab=AndroidBridge.persistentGet('Regalia_recovery');}catch(e){_ab=null;}
  const _sameLs=function(v){return v===null||v===undefined||v===expectedLs;};
  const _sameAb=function(v){return v===null||v===undefined||v===expectedAb;};
  const _clearLs=_sameLs(_ls),_clearAb=_sameAb(_ab);
  if(_clearLs&&_clearAb){_recoveryClearSnapshot();return;}
  if(_clearLs){
    try{localStorage.removeItem('Regalia_recovery');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  }
  if(_clearAb){
    try{if(typeof AndroidBridge!=='undefined'&&AndroidBridge.persistentRemove)AndroidBridge.persistentRemove('Regalia_recovery');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  }
}
function _recoveryClearSnapshot(){
  try{localStorage.removeItem('Regalia_recovery');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  try{if(typeof AndroidBridge!=='undefined'&&AndroidBridge.persistentRemove)AndroidBridge.persistentRemove('Regalia_recovery');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
}

/**
 * Give up on a PENDING recovery prompt because the user took over (new game /
 * PGN import / FEN import / setup complete — every one of them funnels
 * through _resetGameUIState()). The snapshot is discarded and the storage
 * key cleared: a crash snapshot must never survive a fresh game.
 *
 * The "cancelled" latch also covers the window BEFORE the prompt appears:
 * if the user starts a new game first, the deferred prompt creation sees the
 * latch and offers nothing at all.
 */
function _recoveryCancelPrompt(){
  const R=(typeof window!=='undefined')?window._recovery:null;
  if(!R)return;
  R.cancelled=true;
  R.olderLocalRaw=null;
  if(R.active){
    R.active=false;
    R.snapshot=null;R.stateRef=null;R.recordsRef=null;
    if(R.timerId){clearTimeout(R.timerId);R.timerId=0;}
    const ownedDialog=R.dialogNode;R.dialogNode=null;
    if(ownedDialog&&typeof _r94ForceRemoveDialog==='function')_r94ForceRemoveDialog(ownedDialog);
  }
  _recoveryClearSnapshot();
}

// v1.2.4 round-156 (N09/N30/N31): the board rules the restore enforces (8x8 board; one
//   king per color unless it is a setup session) are also the read-only test used when
//   choosing between the local and native copies, so an unrestorable newer copy cannot
//   hide a valid older one.
function _recoveryBoardRestorable(snap){
  const gs=snap&&snap.gameState;
  if(!gs||typeof gs!=='object'||Array.isArray(gs))return false;
  const board=gs.board;
  // A snapshot whose board is not 8x8 is corrupt: applying it would break the
  // renderer — the very failure the baseline avoided by discarding it.
  if(!Array.isArray(board)||board.length!==8||!board.every(function(r){return Array.isArray(r)&&r.length===8;}))return false;
  // v1.2.4 round-120 (R120-06): a snapshot that cannot be a live game must not
  //   be loaded into one. Snapshots written before the setupMode field existed
  //   carry no way to say "this was an unfinished setup session", so a board
  //   without exactly one king per color is refused HERE — before
  //   _resetGameUIState() touches the live game, so the current game survives
  //   the refusal intact. A snapshot that DOES declare setupMode is restored
  //   into setup mode instead (below), which is where such a board belongs.
  if(snap.setupMode!==true){
    const _kings=_recoveryKingCounts(board);
    if(_kings.white!==1||_kings.black!==1)return false;
  }
  return true;
}
/**
 * Apply a validated crash snapshot to the LIVE game state.
 *
 * @param {Object} snap - {gameState,moveRecords,playerColor,aiLevel}
 * @returns {boolean} true when the snapshot was applied
 */
function _recoveryApplySnapshot(snap){
  if(!snap||!snap.gameState||typeof snap.gameState!=='object'||Array.isArray(snap.gameState))return false;
  if(!_recoveryBoardRestorable(snap))return false;
  const R=window._recovery;
  try{
    // Deep copy and revive the explicitly encoded repetition Map / marker Set.
    const restored=_recoveryDecodeState(snap.gameState);
    R.applying=true;
    try{
      // v1.2.4 round-125: restoring the SAME game must not throw away review evaluations
      //   the player already paid engine time for — _reviewEvalCache.clear() also
      //   force-writes an EMPTY cache to disk. enterReview() re-validates ownership
      //   (and drops the entries of a different game) once the game is back.
      _resetGameUIState(true);
      gameState=restored;
      moveRecords=Array.isArray(snap.moveRecords)?_recoveryJsonClone(snap.moveRecords):[];
      if(typeof snap.playerColor==='string')playerColor=snap.playerColor;
      if(typeof snap.aiLevel==='number')aiLevel=snap.aiLevel;
      lastMove=snap.lastMove?_recoveryJsonClone(snap.lastMove):null;
      gameOver=(typeof snap.gameOver==='string')?snap.gameOver:null;
      _gameOverStatusKey=(typeof snap.gameOverStatusKey==='string')?snap.gameOverStatusKey:null;

      const history=[];
      if(Array.isArray(snap.stateHistory)){
        for(const rawEntry of snap.stateHistory){
          if(!rawEntry||!rawEntry.state||!Array.isArray(rawEntry.state.board))continue;
          const entry=_recoveryJsonClone(rawEntry);
          entry.state=_recoveryDecodeState(rawEntry.state);
          history.push(entry);
        }
      }
      // v1.2.4 round-120 (R120-10): the fallback entry is SYNTHETIC — it holds
      //   the CURRENT (post-move) position with an EMPTY move list, because the
      //   true pre-move history was not in the snapshot. Undoing into it used to
      //   leave the board untouched while dropping every restored move from
      //   moveRecords, so the following moves and the PGN export lost their
      //   prefix. recoveryBase marks the entry so undoMove() refuses to pop it
      //   (nothing to undo) while review still gets a valid stateHistory[0].
      stateHistory=history.length?history:[{state:cloneS(gameState),selectedSquare:null,legalMvs:[],moveRecords:[],lastMove:null,gameOver:gameOver,clocks:(gameOver?null:(_recoveryJsonClone(snap.gameClocks)||null)),recoveryBase:true}];
      // v1.2.4 round-160 (N26/N27): without stateHistory the synthetic base holds the FINAL
      //   position, so review/repetition would start mid-game. Rebuild the start from the saved
      //   setupFEN and use it ONLY when replaying the saved moves lands on the saved final
      //   position. replayBase marks that verified start for replay; recoveryBase (kept) still
      //   refuses undo, so no reversible history record is invented.
      // v1.2.4 round-161 (N21): a snapshot with NEITHER stateHistory NOR setupFEN (a
      //   position reached by moves from the standard start) left the synthetic base
      //   holding the FINAL position, so enterReview() replayed from mid-game
      //   ("no piece at e2/e7 for move 0/1") and every review step was a placeholder —
      //   the round-160 N26 branch did not cover it. Use initState() as the candidate
      //   start as well (except Chess960, whose start is not the standard position).
      //   Two guards keep the old "unverifiable stays unknown" contract (B8-02, R138b):
      //   (1) an EMPTY record list proves nothing — the candidate equals the saved
      //       position by construction, so it is still the synthetic base;
      //   (2) every record must be a LEGAL move in the replayed position (the strict
      //       replay), so a position reachable only through illegal moves is rejected.
      if(!history.length){
        let _candStart=null,_strict=false;
        try{
          if(typeof snap.setupFEN==='string'&&snap.setupFEN)_candStart=fenToState(snap.setupFEN);
          else if(snap.gameVariant!=='chess960'&&typeof initState==='function'&&moveRecords.length>0){
            _candStart=initState();
            _strict=true;
          }
        }catch(e){_candStart=null;}
        if(_candStart){
          try{
            const _fk=_recoveryKingCounts(_candStart.board);
            const _fr=(_fk&&_fk.white===1&&_fk.black===1)
              ?(_strict?_recoveryReplayLegalCounts(_candStart,moveRecords,new Set([moveRecords.length]))
                       :_recoveryReplayCounts(_candStart,moveRecords,new Set([moveRecords.length])))
              :null;
            if(_fr&&_fr.unverifiedFrom>moveRecords.length&&_fr.keys[_fr.keys.length-1]===_positionKey(gameState)){
              const _base=stateHistory[0];
              _base.state=_candStart;
              _base.lastMove=null;
              // v1.2.4 round-167 (K45): the synthetic base's clocks describe the FINAL position, so
              //   they cannot travel to the start position — a timed continuation from step 0 would
              //   restore the end-of-game balances. Keep replayBase for review / untimed continue.
              _base.clocks=null;
              _base.replayBase=true;
            }
          }catch(e){console.warn('[UI]',e&&e.message?e.message:e);}
        }
      }
      // v1.2.4 round-124 (B7/N03): the snapshot's own repetition maps may carry
      //   keys written by an older scheme or by a different position, so they are
      //   never trusted. Replay from the initial position (the first history
      //   entry that precedes every record) and rebuild every prefix.
      const _first=(stateHistory.length&&stateHistory[0]&&stateHistory[0].state&&Array.isArray(stateHistory[0].state.board)
        &&Array.isArray(stateHistory[0].moveRecords))?stateHistory[0]:null;
      // v1.2.4 round-124 (B5-02): a black-to-move game's first history entry
      //   carries the display placeholder ([null]) — it is still the initial
      //   position, so the replay must start from it.
      // v1.2.4 round-124 (B8-02): the R120-10 fallback entry is SYNTHETIC — it holds
      //   the CURRENT position with an EMPTY move list, so replaying from it counted
      //   that position twice and let the player claim a threefold repetition one
      //   occurrence early. Only a real start (including the black-first placeholder)
      //   may seed the replay; otherwise every prefix stays repetitionUnknown.
      const _initEntry=(_first&&(!_first.recoveryBase||_first.replayBase===true)&&(_first.moveRecords.length===0
        ||(_first.moveRecords.length===1&&_first.moveRecords[0]===null
           &&_first.state.currentTurn==='black')))?_first:null;
      // v1.2.4 round-125: collect the plies this restore actually reads back — every
      //   history entry, every redo entry and the current position.
      const _needed=new Set([moveRecords.length]);
      for(const _h of stateHistory)if(_h&&Array.isArray(_h.moveRecords))_needed.add(_h.moveRecords.length);
      if(Array.isArray(snap.redoStack))for(const _h of snap.redoStack)if(_h&&Array.isArray(_h.moveRecords))_needed.add(_h.moveRecords.length);
      const _replay=_initEntry?_recoveryReplayCounts(_initEntry.state,moveRecords,_needed):null;
      // v1.2.4 round-125: the shared replay may only be reused when the entry's move
      //   PREFIX is the one it was computed for — two different loops can reach the
      //   same position at the same ply, and the counts belong to the path taken.
      const _mvKey=function(r){return r==null?String(r):JSON.stringify([r.from,r.to,r.promotion||null]);};
      const _samePrefix=function(list,k){
        if(k>moveRecords.length)return false;
        for(let i=0;i<k;i++){if(_mvKey(list[i])!==_mvKey(moveRecords[i]))return false;}
        return true;
      };
      const _replayApply=function(entry){
        if(!entry||!entry.state||!Array.isArray(entry.state.board))return;
        const k=Array.isArray(entry.moveRecords)?entry.moveRecords.length:0;
        let r=null;
        // v1.2.4 round-124 (B9-04): a prefix at or past a skipped token is NOT verified
        //   (see _recoveryReplayCounts) — a matching key alone is not enough.
        if(_replay&&k<_replay.byPly.length&&k<_replay.unverifiedFrom&&_replay.byPly[k]&&_samePrefix(entry.moveRecords,k))r={counts:_replay.byPly[k],key:_replay.keys[k]};
        else if(_initEntry){const own=_recoveryReplayCounts(_initEntry.state,entry.moveRecords,new Set([k]));if(own&&k<own.byPly.length&&k<own.unverifiedFrom&&own.byPly[k])r={counts:own.byPly[k],key:own.keys[k]};}
        if(r&&r.key===_positionKey(entry.state)){entry.state.posCount=new Map(r.counts);entry.state.repetitionUnknown=false;}
        else{entry.state.posCount=new Map();entry.state.repetitionUnknown=true;}
        entry.state.posKey=_positionKey(entry.state);
      };
      for(const _e of stateHistory)_replayApply(_e);
      if(_replay&&moveRecords.length<_replay.unverifiedFrom&&_replay.keys[_replay.keys.length-1]===_positionKey(gameState)){
        gameState.posCount=new Map(_replay.byPly[_replay.byPly.length-1]);
        gameState.repetitionUnknown=false;
      }else{
        gameState.posCount=new Map();
        gameState.repetitionUnknown=true;
      }
      gameState.posKey=_positionKey(gameState);
      // v1.2.4 round-154 (B08): a FEN-imported game carries no start position, so a snapshot
      //   with no moves stayed repetitionUnknown and the game's own start never counted as an
      //   occurrence. The restored position IS that start: seed it once (a real start was
      //   already replayed above, so only an unknown history reaches this branch).
      //   Only a FEN origin qualifies: an untouched game and all-null (skipped) records keep
      //   the round-138b / B9-04 semantics. A black-to-move FEN stores ONE leading null as the
      //   display placeholder (not a move, turn is still black), so it is also a no-move start.
      // v1.2.4 round-159 (N54/N55): distinguish that placeholder from a real skipped token.
      const _fenStartNoMove=moveRecords.length===0
        ||(moveRecords.length===1&&moveRecords[0]===null&&gameState.currentTurn==='black');
      if(gameState.repetitionUnknown&&_fenStartNoMove&&typeof snap.setupFEN==='string'&&snap.setupFEN){
        const _kc=_recoveryKingCounts(gameState.board);
        if(_kc.white===1&&_kc.black===1){
          gameState.posCount=new Map([[gameState.posKey,1]]);
          gameState.repetitionUnknown=false;
          // The synthetic recoveryBase entry is the same position — keep the two in step.
          const _base=(stateHistory.length===1)?stateHistory[0]:null;
          if(_base&&_base.recoveryBase&&_base.state&&Array.isArray(_base.state.board)&&_positionKey(_base.state)===gameState.posKey){
            _base.state.posCount=new Map([[gameState.posKey,1]]);
            _base.state.repetitionUnknown=false;
            // v1.2.4 round-155 (N35/N36): the confirmed FEN start IS the game's start, so a
            //   later restore may replay from it. v1.2.4 round-160 (N27): mark it replayable
            //   WITHOUT dropping recoveryBase — it must still refuse undo, or the placeholder
            //   a black-to-move FEN keeps in moveRecords would be popped away.
            _base.replayBase=true;
          }
        }
      }
      // v1.2.4 round-137c: _resetGameUIState() above cleared the in-memory claim — re-install the
      //   one the snapshot carried, now that posCount is rebuilt and the count check can match.
      if(typeof _setAcceptedDrawClaim==='function'&&snap.acceptedDrawClaim&&snap.acceptedDrawClaim.key!=null&&snap.acceptedDrawClaim.status!=null){
        // v1.2.4 round-138b: an unverifiable history clears the counts, so the count check could
        //   never match — fall back to the position key alone, like gameStatus() does for an
        //   unknown count.
        const _acCount=gameState.repetitionUnknown?null:snap.acceptedDrawClaim.count;
        _setAcceptedDrawClaim(snap.acceptedDrawClaim.key,snap.acceptedDrawClaim.status,_acCount,(snap.acceptedDrawClaim.step!=null)?snap.acceptedDrawClaim.step:null);
      }
      if(gameState.repetitionUnknown&&typeof showToast==='function'){
        try{showToast(T('recovery_repetition_unknown'));}catch(e){console.warn('[Recovery]',e&&e.message?e.message:e);}
      }
      const redo=[];
      if(Array.isArray(snap.redoStack)){
        for(const rawEntry of snap.redoStack){
          if(!rawEntry||!rawEntry.state||!Array.isArray(rawEntry.state.board))continue;
          const entry=_recoveryJsonClone(rawEntry);
          entry.state=_recoveryDecodeState(rawEntry.state);
          redo.push(entry);
        }
      }
      _redoStack=redo;
      // v1.2.4 round-124 (B7/N03): redo entries are prefixes too — rebuild them
      //   the same way (the block above runs before _redoStack is assigned).
      for(const _e of _redoStack)_replayApply(_e);

      if(snap.timeControl&&typeof snap.timeControl==='object')dlgTimeControl=_recoveryJsonClone(snap.timeControl);
      const savedClocks=snap.gameClocks;
      if(snap.setupStartPending===true)gameClocks=null;
      else if(savedClocks&&savedClocks.white&&savedClocks.black&&
         Number.isFinite(savedClocks.white.remainingSec)&&Number.isFinite(savedClocks.black.remainingSec)){
        const now=_monoNow();
        gameClocks=_recoveryJsonClone(savedClocks);
        gameClocks.white.lastMoveTimestamp=now;
        gameClocks.black.lastMoveTimestamp=now;
        // v1.2.4 round-120 (R120-12): same rule as _restoreClocks() — the side
        //   to move must resume from its LIVE value (displayRemainingSec), not
        //   from the value committed at the start of its turn, otherwise the
        //   first tick after the restore computes display = remainingSec and
        //   hands the side to move back everything it had already spent.
        const _toMove=(gameState&&gameState.currentTurn)?gameState.currentTurn:null;
        if((_toMove==='white'||_toMove==='black')&&gameClocks[_toMove]){
          const _c=gameClocks[_toMove];
          const _live=(_c.displayRemainingSec!=null&&Number.isFinite(_c.displayRemainingSec))
            ?Math.min(_c.remainingSec,_c.displayRemainingSec)
            :_c.remainingSec;
          if(Number.isFinite(_live))_c.remainingSec=_live;
        }
        if(!snap.timeControl)dlgTimeControl={type:gameClocks.type||'sudden',baseSec:gameClocks.baseSec||300,
          incrementSec:gameClocks.incrementSec||0,delaySec:gameClocks.delaySec||0};
        if(!gameOver)gameClockTimerId=setInterval(_tickGameClock,200);
      }else gameClocks=null;

      if(typeof _setSetupFEN==='function')_setSetupFEN(typeof snap.setupFEN==='string'?snap.setupFEN:null);
      if(typeof setImportedStartMoveNum==='function')setImportedStartMoveNum(Number.isSafeInteger(snap.importedStartMoveNum)&&snap.importedStartMoveNum>0?snap.importedStartMoveNum:1);
      // _resetGameUIState() deliberately clears imported names. Restore through
      // the owner's setters afterwards; testing typeof playerWhite HERE would
      // always skip the restore because the reset has just made it undefined.
      // v1.2.4 round-139: the bare-write fallbacks are gone — the accessors always exist in the
      //   bundle, and a per-file analyser reads those fallbacks as implicit globals (S2703).
      if(typeof setPlayerWhite==='function')setPlayerWhite(snap.playerWhite);
      if(typeof setPlayerBlack==='function')setPlayerBlack(snap.playerBlack);
      // v1.2.4 round-120 (R120-25): restore the winner of a timeout /
      //   resignation result. _resetGameUIState() clears both, so this must run
      //   AFTER it (it does) and only for a snapshot that actually carries them.
      if(typeof setResignWinnerColor==='function')setResignWinnerColor(snap.resignWinnerColor||null);
      if(typeof setTimeoutWinnerColor==='function')setTimeoutWinnerColor(snap.timeoutWinnerColor||null);
      // v1.2.4 round-159 (N30/N53): _resetGameUIState() clears the imported result; put the snapshot's back
      //   so a restored imported game does not re-export its [Result] as `*`.
      if(typeof window!=='undefined')window._importedGameResult=(typeof _normalizeImportedResult==='function')?_normalizeImportedResult(snap.importedGameResult):((typeof snap.importedGameResult==='string')?snap.importedGameResult:null);
      gameVariant=(typeof snap.gameVariant==='string')?snap.gameVariant:(restored.chess960?'chess960':null);
      gameSPID=snap.gameSPID!=null?snap.gameSPID:(restored.spid!=null?restored.spid:null);
      reviewBaseState=_deriveReviewBaseState();
      // v1.2.4 round-120 (R120-06): a snapshot captured DURING an unfinished
      //   setup session is restored INTO setup mode, mirroring the ENTER branch
      //   of toggleSetup(): the board is the user's work in progress, so no
      //   live-game state may survive it and nothing may be dispatched for it.
      //   _seedSetupMarkersFromState() is deliberately NOT called — it would
      //   re-derive the castle markers from castlingRights, which a setup
      //   session keeps all-false, and would therefore erase the markers the
      //   snapshot carried. The decoded state already owns them.
      if(snap.setupMode===true||snap.setupStartPending===true){
        // v1.2.4 round-169 (#34): a legacy pending-start snapshot carries setupMode:false; it is
        //   restored as the same pending setup session so confirm/cancel follow the normal path.
        setupMode=true;setupPiece='pawn';setupColor='white';
        setupErrors=[];setupHistory=[];setupRedoStack=[];setupMarkerMode=null;
        selectedSquare=null;legalMvs=[];legalSet=new Set();lastMove=null;
        gameOver=null;_gameOverStatusKey=null;gameOverSoundPlayed=false;
        if(!(gameState.setupCastleMarks instanceof Set))gameState.setupCastleMarks=new Set();
        // v1.2.4 round-123 (R123-15): restore the PRE-SETUP baseline the
        //   snapshot carried -- NOT the edited board. The edited board is the
        //   user's work in progress; using it as its own baseline made the
        //   "position modified" gate (ui-interactions.js exitSetup) compare the
        //   board with itself, so it never fired and the game was silently
        //   restarted from the edited position.
        if(typeof window!=='undefined'){
          const _entry=(snap.setupEntrySnap&&snap.setupEntrySnap.state)?snap.setupEntrySnap:null;
          if(_entry){
            // v1.2.4 round-153 (O08): an old snapshot has no over field -> null -> the
            //   existing fallback (game stays unfinished) is unchanged for it.
            window._setupEntrySnap={state:_recoveryDecodeState(_entry.state),fen:_entry.fen||null,over:_entry.over||null};
          }else if(Array.isArray(moveRecords)&&moveRecords.some(function(r){return r!=null;})){
            // Old snapshot (no baseline): the pre-setup position is unknown.
            //   Arm a baseline that cannot match the edited board, so the gate
            //   fires ("position modified") instead of a silent restart.
            //   shortcut: there is no original board to restore for such a
            //   snapshot -- "restore board" is a no-op, while "new game from
            //   this position" and "cancel" still work.
            window._setupEntrySnap={state:null,fen:'8/8/8/8/8/8/8/8 w - - 0 1'};
          }else window._setupEntrySnap=null;
        }
        if(typeof _pauseGameClock==='function')_pauseGameClock();
      }
    }finally{R.applying=false;}
    // v1.2.4 round-117 (R117-03): a recovered Chess960 game must push
    //   UCI_Chess960 to the engine BEFORE any eval/search is dispatched. The only
    //   other call sites are the new-game and setup-commit paths, so a cold-start
    //   recovery used to leave the engine in standard mode while generateFEN()
    //   produced a Shredder-FEN — the two sides then disagreed about castling
    //   rights and moves. setChess960Mode() records the value even when the engine
    //   is not ready yet (Java re-applies it after the handshake).
    try{if(typeof setChess960Mode==='function')setChess960Mode(gameVariant==='chess960');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
    // v1.2.4 round-125: the pending-start flag must be back BEFORE the first render —
    //   otherwise render() can raise the fifty-move claim while no clock exists yet.
    if(snap.setupStartPending===true&&typeof setSetupStartPending==='function')setSetupStartPending(true);
    render();
    // v1.2.4 round-120 (R120-06): a restored setup session must not dispatch
    //   an evaluation or an AI move — the position is not a legal live game
    //   yet, and the engine would be asked to search it. "Done" (exitSetup)
    //   owns the hand-over into a real game.
    if(snap.setupStartPending===true){
      // v1.2.4 round-124 (B8-09) / round-169 (#34): the snapshot was taken while the explicit
      //   start choice was still open (a legacy copy may have setupMode:false). Restore that
      //   state first: ask again, build no clock and dispatch nothing until the player confirms.
      try{if(typeof _askSetupGameStart==='function')_askSetupGameStart();}catch(e){console.warn('[UI]',e?.message?e.message:e);}
      return true;
    }
    if(snap.setupMode===true){
      // v1.2.4 round-120: the restored game is an UNFINISHED setup session, not
      //   a live game — say so instead of leaving the user to discover it.
      try{showToast(T('recovery_restored_setup'),4000);}catch(e){console.warn('[UI]',e?.message?e.message:e);}
      return true;
    }
    // v1.2.4 round-162 (D5): schema v3 restores the review position. enterReview()
    // rebuilds reviewStates from moveRecords and starts its own eval request, so the
    // live position is NOT dispatched here (return before requestEngineEval/doAIMove).
    if(snap.review&&snap.review.active===true){
      try{
        if(typeof enterReview==='function'&&typeof reviewGoTo==='function'){
          enterReview();
          const _maxStep=Math.max(0,reviewStates.length-1);
          const _want=Math.max(0,Math.min(Number(snap.review.step)||0,_maxStep));
          reviewGoTo(_want);
          return true;
        }
      }catch(e){console.warn('[UI] review restore failed:',e?.message?e.message:e);}
    }
    try{if(typeof requestEngineEval==='function')requestEngineEval();}catch(e){console.warn('[UI]',e?.message?e.message:e);}
    // If the engine is already up and it is the AI's turn, let the AI move.
    // (When the engine is not up yet, onEngineReady() does it instead.)
    if(typeof _engineReady!=='undefined'&&_engineReady&&!gameOver&&gameState.currentTurn!==playerColor){
      try{doAIMove();}catch(e){console.warn('[UI]',e?.message?e.message:e);}
    }
    return true;
  }catch(e){console.warn('[UI] recovery apply failed:',e?.message?e.message:e);return false;}
}

/**
 * The user's decision about the crash snapshot.
 *
 * @param {string} kind - 'restore' | 'discard' | 'timeout'
 * @returns {boolean} true when the snapshot was applied
 */
function _recoveryDecision(kind){
  const R=(typeof window!=='undefined')?window._recovery:null;
  if(!R||!R.active)return false;
  R.active=false;
  if(R.timerId){clearTimeout(R.timerId);R.timerId=0;}
  const snap=R.snapshot;
  const stateRef=R.stateRef;
  const recordsRef=R.recordsRef;
  R.snapshot=null;R.stateRef=null;R.recordsRef=null;R.dialogNode=null;
  // v1.2.4 round-169 (#35): a failed restore of the preferred newer native copy must keep the
  //   older local copy that was never overwritten, and drop only the failed native copy.
  const _olderLocal=(kind==='restore'&&typeof R.olderLocalRaw==='string')?R.olderLocalRaw:null;
  R.olderLocalRaw=null;
  let applied=false;
  if(kind==='restore'&&snap){
    // Identity guard: the user may have started a new game or imported a PGN
    // between the prompt and the click. The live game is then NOT the one the
    // snapshot was captured from — restoring would clobber it.
    if(gameState===stateRef&&moveRecords===recordsRef){
      applied=_recoveryApplySnapshot(snap);
    }
  }
  // v1.2.4 round-146: a TIMEOUT is not a decision -- an EXIT save the user never answered
  //   (call, lock screen, notification) must survive, or the game is silently deleted. A
  //   crash snapshot is still consumed (o07 asserts it), as is every other terminal path.
  const _keepForTimeout=(kind==='timeout'&&!!snap&&snap.exitSave===true);
  if(kind==='restore'&&!applied&&_olderLocal){
    try{if(typeof AndroidBridge!=='undefined'&&AndroidBridge.persistentRemove)AndroidBridge.persistentRemove('Regalia_recovery');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
    try{localStorage.setItem('Regalia_recovery',_olderLocal);}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  }else if(!_keepForTimeout)_recoveryClearSnapshot();
  if(kind==='restore'&&!applied){
    try{showToast(T('recovery_restore_failed'));}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  }
  return applied;
}

/**
 * Show the crash-recovery confirm dialog.
 *
 * The shared r94 dialog framework is used on purpose: it is body-appended
 * (z-index 10000, above every #app dialog), it is bilingual (T()), and
 * handleBackPress() treats BACK / the backdrop click as the NEGATIVE choice
 * — which here means "do not restore".
 *
 * @param {Object} snap - the validated snapshot
 * @returns {boolean} true when the prompt was shown
 */
function _showRecoveryPrompt(snap){
  const R=(typeof window!=='undefined')?window._recovery:null;
  if(!R||typeof _r94ShowDialog!=='function')return false;
  // v1.2.4 round-136: a normal EXIT save is not a crash — say so.
  const _exitSave=!!(snap&&snap.exitSave===true);
  const ownedDialog=_r94ShowDialog({
    titleKey:_exitSave?'recovery_prompt_title_exit':'recovery_prompt_title',
    msgKey:_exitSave?'recovery_prompt_msg_exit':'recovery_prompt_msg',
    negative:function(){_recoveryDecision('discard');},
    buttons:[
      {key:'recovery_btn_restore',primary:true,action:function(){_recoveryDecision('restore');}},
      {key:'recovery_btn_discard',primary:false,action:function(){_recoveryDecision('discard');}}
    ]
  });
  // The shared framework refuses to open a second dialog on top of an open
  // one and returns null. Do not arm a timeout for a dialog we do not own.
  if(!ownedDialog){
    // v1.2.4 round-156 (N10/N11/N28/N29): an occupied shared dialog is not a user
    //   decision — keep a normal EXIT save for a later prompt/launch; crash snapshots
    //   keep the round-114 R-07 fail-closed cleanup.
    if(!_exitSave)_recoveryClearSnapshot();
    return false;
  }
  R.active=true;
  R.snapshot=snap;
  R.stateRef=gameState;
  R.recordsRef=moveRecords;
  R.dialogNode=ownedDialog;
  // The user has a bounded window to decide. Without an answer the snapshot
  // is discarded and cleared — the default is ALWAYS "do not restore".
  R.timerId=setTimeout(function(){
    R.timerId=0;
    // Close ONLY our own overlay, without running its negative action twice.
    if(typeof _r94ForceRemoveDialog==='function')_r94ForceRemoveDialog(ownedDialog);
    _recoveryDecision('timeout');
  },R.promptTimeoutMs);
  return true;
}

// Auto-recover from localStorage on startup
// v1.2.1 round-9: the load-and-apply path was intentionally NOT implemented
// (a late restore would race with the normal init path and could resurrect the
// stale gameState that caused the crash).
// v1.2.4 round-112 (O-07): the silent discard became an EXPLICIT,
// USER-CONFIRMED flow — see the block comment above. The validation logic
// below is UNCHANGED, and so is the "no apply without a confirmation"
// default.
(function _tryRecovery() {
  try {
    let saved=null,data=null;
    // v1.2.4 round-155 (N37/N38): each copy must qualify BEFORE it can replace the other —
    //   an invalid newer native copy used to overwrite (and destroy) a valid local one.
    const _recoveryCandidate=function(raw){
      if(!raw)return null;
      let d=null;
      try{d=JSON.parse(raw);}catch(e){console.warn('[UI]',e?.message?e.message:e);return null;}
      // v1.2.4 round-125: a normal exit save is offered regardless of age; the one-hour
      //   limit only bounds a temporary CRASH snapshot.
      return (d&&d.gameState&&(d.exitSave===true||Date.now()-d.timestamp<3600000))?d:null;
    };
    try{saved=localStorage.getItem('Regalia_recovery');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
    // v1.2.4 round-161 (N14): record each backend's startup value separately — the cleanup
    //   compares every copy against ITS OWN value (see _recoveryClearSnapshotIfUnchanged).
    let _lsRaw=saved,_abRaw=null;
    data=_recoveryCandidate(saved);
    // v1.0.4 Round-5 Rev16: Fall back to persistent Java store if HyperOS 3 wiped localStorage.
    // v1.2.4 round-154 (B12): the native store is written first and survives a failed
    //   localStorage write, so it may hold a NEWER snapshot than the key — take the newer.
    let _persisted=null,_persistedData=null;
    try{
      if(typeof AndroidBridge!=='undefined'&&AndroidBridge.persistentGet){
        _persisted=AndroidBridge.persistentGet('Regalia_recovery');
        _abRaw=_persisted;
        if(_persisted&&_persisted!==saved)_persistedData=_recoveryCandidate(_persisted);
      }
    }catch(e){console.warn('[UI]',e?.message?e.message:e);}
    // v1.2.4 round-156 (N09/N30/N31): an unrestorable native copy must not replace a
    //   restorable local one; a restorable native copy still wins over an invalid local
    //   copy or over an older valid one.
    if(_persistedData&&!_recoveryBoardRestorable(_persistedData))_persistedData=null;
    const _preferPersisted=!!_persistedData&&(!data||!_recoveryBoardRestorable(data)
      ||(Number(_persistedData.timestamp)||0)>(Number(data.timestamp)||0));
    const _olderLocalValid=!!data&&_recoveryBoardRestorable(data);
    let _olderLocalRaw=null;
    if(_preferPersisted){
      saved=_persisted;data=_persistedData;
      // v1.2.4 round-169 (#35): do NOT overwrite a distinct older local copy before the newer
      //   native snapshot has actually restored. A valid older local copy stays on disk as the
      //   fallback; a failed restore keeps it (see _recoveryDecision), a success clears both.
      if(_olderLocalValid&&_lsRaw&&_lsRaw!==_persisted)_olderLocalRaw=_lsRaw;
    }else if(!saved&&_persisted){
      saved=_persisted;
    }
    if(typeof window!=='undefined'&&window._recovery)window._recovery.olderLocalRaw=_olderLocalRaw;
    if (!saved) return;
    if (data) {
      // VALID and fresh: ask the user before touching the live game. The
      // decision (restore / discard / timeout) owns the cleanup from here on.
      // Deferred to a macrotask: `gameState` / `moveRecords` are declared
      // far BELOW this code and are still in their temporal dead zone while
      // the bundle is being evaluated.
      setTimeout(function(){
        try{
          const R=(typeof window!=='undefined')?window._recovery:null;
          if(!R)return;
          // The user took over before the prompt appeared (new game / PGN
          // import): the snapshot is stale and must not be offered.
          if(R.cancelled){_recoveryClearSnapshotIfUnchanged(_lsRaw,_abRaw);return;}
          if(R.active)return;
          if(!_showRecoveryPrompt(data)){if(R)R.olderLocalRaw=null;if(data.exitSave!==true)_recoveryClearSnapshot();}
        }catch(e){console.warn('[UI]',e?.message?e.message:e);}
      },0);
      return;
    }
    // INVALID / corrupt / stale: discard it silently, exactly as the baseline
    // did — no dialog, no apply.
    setTimeout(function() {
      if (typeof _engineReady !== 'undefined' && (_engineReady || document.getElementById('board-grid'))) {
        _recoveryClearSnapshotIfUnchanged(_lsRaw,_abRaw);
      }
    }, 5000);
  } catch(e){console.warn('[UI]',e?.message?e.message:e);}
})();

// AI-GEN: AI assisted
// This code was AI-assisted and has been reviewed for AGPL v3 compliance.
//
// v1.0.8 PHASE 22: ChessAudioEngine — personified piece-move sound engine.
// Redesigned per "国际象棋拟人化音效方案" reference. Pure Web Audio API
// synthesis (no audio files), with each piece's timbre matching its animated
// personality. Sound timing is aligned with the animation keyframe timeline.
//
// Piece timbres (matching the animation personalities):
//   pawn  (胆小 timid)      — triangle wave three-stage: hesitate-squeak, wood-tap, soft-landing
//   knight(灵活 agile)      — sine frequency sweep + crisp ding landing
//   bishop(机敏 sharp)      — sawtooth glide + bandpass filter sweep
//   rook  (生猛 fierce)     — square charge + noise dash + impact burst
//   queen (潇洒 elegant)    — three-frequency harmony + LFO vibrato + high overtone
//   king  (庄严 solemn)     — bell partials + four heavy footstep pulses
//
// Interactive sounds (selection, hint, capture, castle rook move/land,
// game-over) are also implemented. All sounds are routed through a master
// gain → dry/reverb → compressor → destination chain for spatial feel and
// anti-clipping protection.
//
// Performance & robustness:
//   - _activeNodes set tracks all live oscillators; onended auto-cleans
//   - All exponentialRampToValueAtTime targets >= 0.0001 (no NaN)
//   - Mobile unlock on first pointerdown/keydown (silent buffer activation)
//   - DynamicsCompressor prevents multi-voice clipping (threshold=-14dB)
//   - Convolution reverb impulse is generated once and shared
//   - Graceful degradation: if init() fails, all play* methods silently no-op
//
// API compatibility:
//   - playSound(type) signature preserved (type ∈ move/capture/check/castle/
//     promote/gameover/hint). Internal dispatch maps to the new engine.
//   - soundOn global + toggleSound() function + toolbar button preserved.
//   - audioEngine is the global engine instance (read by game-logic.js for
//     per-piece sound triggers during animateMove).
class ChessAudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.compressor = null;
    this.reverb = null;
    this.reverbGain = null;
    this.dryGain = null;
    this.enabled = true;
    this.volume = 0.45;
    this._noiseBuf = null;
    this._unlocked = false;
    this._activeNodes = new Set();
  }

  // ============ Initialization & routing ============

  /** Lazy init. Must be called from a user-gesture handler on mobile. */
  init() {
    if (this.ctx) return true;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    try {
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.volume;
      // Compressor: prevent multi-voice clipping
      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -14;
      this.compressor.knee.value = 8;
      this.compressor.ratio.value = 4;
      this.compressor.attack.value = 0.003;
      this.compressor.release.value = 0.12;
      // Convolution reverb: gives the board spatial depth
      this.reverb = this.ctx.createConvolver();
      this.reverb.buffer = this._createImpulse(1.4, 2.8);
      this.reverbGain = this.ctx.createGain();
      this.reverbGain.gain.value = 0.18;
      this.dryGain = this.ctx.createGain();
      this.dryGain.gain.value = 0.88;
      // Routing: master → [dry] + [reverb→reverbGain] → compressor → destination
      this.master.connect(this.dryGain);
      this.master.connect(this.reverb);
      this.reverb.connect(this.reverbGain);
      this.dryGain.connect(this.compressor);
      this.reverbGain.connect(this.compressor);
      this.compressor.connect(this.ctx.destination);
      return true;
    } catch (e) {
      // v1.1.0 Phase 54: Reset ALL fields on partial-init failure so a retry
      // can start fresh. Previously, this.ctx stayed set after a partial
      // failure, making the early `if(this.ctx) return true` guard skip
      // re-init — permanently locking the engine in a broken state.
      console.warn('[ChessAudio] init failed:', e);
      try { if (this.ctx) this.ctx.close(); } catch(_){}
      this.ctx = null;
      this.master = null;
      this.compressor = null;
      this.reverb = null;
      this.reverbGain = null;
      this.dryGain = null;
      this._noiseBuf = null;
      return false;
    }
  }

  /**
   * Generate reverb impulse response buffer.
   * SECURITY-AUDIT (v1.2.1 round-16): Math.random() is intentionally used
   *   for audio noise synthesis (reverb impulse response). This is NOT a
   *   security-sensitive use case — uniform distribution is the only
   *   requirement, and crypto.getRandomValues() would add ~100x overhead
   *   with no security benefit for audio effects.
   */
  _createImpulse(duration, decay) {
    const sr = this.ctx.sampleRate;
    const len = Math.floor(sr * duration);
    const buf = this.ctx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
      }
    }
    return buf;
  }

  /**
   * White-noise buffer (cached & reused).
   * SECURITY-AUDIT (v1.2.1 round-16): Math.random() is intentionally used
   *   for white-noise synthesis. Audio synthesis does not require
   *   cryptographically secure randomness — uniform distribution is the
   *   only requirement. Using crypto.getRandomValues() here would add
   *   unnecessary CPU overhead on every buffer fill.
   */
  _getNoise() {
    if (this._noiseBuf) return this._noiseBuf;
    const sr = this.ctx.sampleRate;
    const buf = this.ctx.createBuffer(1, Math.floor(sr * 0.8), sr);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    this._noiseBuf = buf;
    return buf;
  }

  /** Unlock AudioContext (mobile requires this in a user gesture). */
  unlock() {
    if (!this.init()) return;
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(function(){});
    }
    // Play a silent buffer to force activation
    const buf = this.ctx.createBuffer(1, 1, this.ctx.sampleRate);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.ctx.destination);
    src.start(0);
    this._unlocked = true;
  }

  setEnabled(v) {
    this.enabled = v;
    // v1.1.0 Phase 54: Guard both master AND ctx — after a partial-init
    // failure, master is null but ctx might still be set (now fixed in init(),
    // but defensive guard remains for safety).
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(v ? this.volume : 0, this.ctx.currentTime, 0.02);
    }
  }

  setVolume(v) {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.master && this.ctx && this.enabled) {
      this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.02);
    }
  }

  now() { return this.ctx ? this.ctx.currentTime : 0; }

  // ============ Generic building blocks ============

  /** Create oscillator, connect to target, schedule start/stop. */
  _osc(type, freq, t0, dur, target) {
    const osc = this.ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    osc.connect(target);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
    this._activeNodes.add(osc);
    // v1.2.4 round-116 (P2-34): release the per-sound chain when the LAST
    //   oscillator using it ends. Several sounds share one gain between two
    //   oscillators (the game-start chord, the check chord), so a refcount is
    //   required — disconnecting on the first onended would cut the voice that
    //   is still playing. The oscillator itself is always disconnected.
    if (target) target.__r116Refs = (target.__r116Refs || 0) + 1;
    osc.onended = () => {
      this._activeNodes.delete(osc);
      try { osc.disconnect(); } catch (e) { /* already released */ }
      if (target) {
        target.__r116Refs -= 1;
        if (target.__r116Refs <= 0) {
          target.__r116Refs = 0;
          try { target.disconnect(); } catch (e) { /* already released */ }
        }
      }
    };
    return osc;
  }

  /** ADSR envelope on a gain node. */
  _env(gainNode, t0, attack, peak, decay, sustainLevel, sustainTime, release) {
    const g = gainNode.gain;
    g.setValueAtTime(0.0001, t0);
    g.linearRampToValueAtTime(Math.max(0.0001, peak), t0 + attack);
    g.linearRampToValueAtTime(Math.max(0.0001, peak * sustainLevel), t0 + attack + decay);
    g.setValueAtTime(Math.max(0.0001, peak * sustainLevel), t0 + attack + decay + sustainTime);
    g.exponentialRampToValueAtTime(0.0001, t0 + attack + decay + sustainTime + release);
  }

  /** Noise source + biquad filter combo. */
  _noise(t0, dur, filterType, freqStart, freqEnd, q, peak) {
    const src = this.ctx.createBufferSource();
    src.buffer = this._getNoise();
    const filt = this.ctx.createBiquadFilter();
    filt.type = filterType;
    filt.frequency.setValueAtTime(freqStart, t0);
    if (freqEnd !== freqStart) {
      filt.frequency.exponentialRampToValueAtTime(Math.max(1, freqEnd), t0 + dur);
    }
    filt.Q.value = q;
    const g = this.ctx.createGain();
    src.connect(filt); filt.connect(g); g.connect(this.master);
    src.start(t0);
    src.stop(t0 + dur + 0.02);
    this._env(g, t0, 0.002, peak, 0.04, 0.3, dur * 0.5, dur * 0.4);
    this._activeNodes.add(src);
    // v1.2.4 round-116 (P2-34): the noise chain is single-source, so the whole
    //   chain is released as soon as the buffer source ends.
    src.onended = () => {
      this._activeNodes.delete(src);
      try { src.disconnect(); filt.disconnect(); g.disconnect(); }
      catch (e) { /* already released */ }
    };
    return { src: src, filt: filt, g: g };
  }

  // ============ Interactive sounds ============

  /** Selection: crisp short tone. */
  playSelect() {
    if (!this.enabled || !this.ctx) return;
    const t0 = this.now();
    const g = this.ctx.createGain();
    g.connect(this.master);
    const osc = this._osc('sine', 880, t0, 0.1, g);
    osc.frequency.exponentialRampToValueAtTime(1320, t0 + 0.08);
    this._env(g, t0, 0.005, 0.22, 0.02, 0.4, 0.04, 0.05);
  }

  /** Hint: soft triangle wave. */
  playHint() {
    if (!this.enabled || !this.ctx) return;
    const t0 = this.now();
    const g = this.ctx.createGain();
    g.connect(this.master);
    this._osc('triangle', 660, t0, 0.12, g);
    this._env(g, t0, 0.008, 0.1, 0.04, 0.3, 0.05, 0.06);
  }

  /** Capture: noise burst + low-freq impact. */
  playCapture() {
    if (!this.enabled || !this.ctx) return;
    const t0 = this.now();
    this._noise(t0, 0.22, 'bandpass', 1000, 400, 0.8, 0.35);
    const g = this.ctx.createGain();
    g.connect(this.master);
    const osc = this._osc('square', 130, t0, 0.18, g);
    osc.frequency.exponentialRampToValueAtTime(55, t0 + 0.14);
    this._env(g, t0, 0.002, 0.28, 0.04, 0.3, 0.06, 0.1);
  }

  // ============ Piece-move sounds (aligned with animation timeline) ============

  /** Pawn · timid (animation 250ms in v1.0.8; reference 430ms)
   *  0ms: hesitate squeak (freq dips slightly)
   *  ~80ms: mid-section wood tap
   *  ~160ms: soft landing "da" */
  playPawn() {
    if (!this.enabled || !this.ctx) return;
    const t0 = this.now();
    // v1.0.8 PHASE 26: pawn sound now "瑟瑟发抖" (quivering/shivering) to match
    //   the trembling animation. Three quick wavering squeaks (frequency jitter)
    //   + a soft feather-light landing. Low gain throughout (the pawn is timid).
    // Tremor squeaks: three short triangle tones with slight pitch jitter
    for (let i = 0; i < 3; i++) {
      const ts = t0 + i * 0.045;
      const g = this.ctx.createGain();
      g.connect(this.master);
      const baseFreq = 360 + i * 20;
      const o = this._osc('triangle', baseFreq, ts, 0.04, g);
      // Frequency jitter (the "发抖" quiver)
      o.frequency.setValueAtTime(baseFreq, ts);
      o.frequency.linearRampToValueAtTime(baseFreq + 15, ts + 0.01);
      o.frequency.linearRampToValueAtTime(baseFreq - 10, ts + 0.025);
      o.frequency.linearRampToValueAtTime(baseFreq + 8, ts + 0.04);
      this._env(g, ts, 0.002, 0.06, 0.01, 0.2, 0.008, 0.02);
    }
    // Soft feather-light landing (sine, low gain, quick decay)
    const tL = t0 + 0.16;
    const gL = this.ctx.createGain();
    gL.connect(this.master);
    const oL = this._osc('sine', 240, tL, 0.08, gL);
    oL.frequency.exponentialRampToValueAtTime(160, tL + 0.06);
    this._env(gL, tL, 0.002, 0.10, 0.02, 0.15, 0.02, 0.05);
  }

  /** Knight · agile (animation 380ms; reference 680ms)
   *  0ms: rising "whoosh" (300→900→600Hz)
   *  ~250ms: crisp landing "ding" (1200Hz + 2400Hz overtone) */
  playKnight() {
    if (!this.enabled || !this.ctx) return;
    const t0 = this.now();
    // Rising whoosh
    const g1 = this.ctx.createGain();
    g1.connect(this.master);
    const o1 = this._osc('sine', 300, t0, 0.24, g1);
    o1.frequency.exponentialRampToValueAtTime(900, t0 + 0.12);
    o1.frequency.exponentialRampToValueAtTime(600, t0 + 0.22);
    this._env(g1, t0, 0.01, 0.16, 0.1, 0.5, 0.1, 0.07);
    // Crisp ding
    const t1 = t0 + 0.25;
    const g2 = this.ctx.createGain();
    g2.connect(this.master);
    this._osc('sine', 1200, t1, 0.13, g2);
    this._env(g2, t1, 0.001, 0.22, 0.05, 0.3, 0.04, 0.08);
    // High overtone
    const g3 = this.ctx.createGain();
    g3.connect(this.master);
    this._osc('sine', 2400, t1, 0.09, g3);
    this._env(g3, t1, 0.001, 0.08, 0.03, 0.2, 0.03, 0.05);
  }

  /** Bishop · sharp (animation 270ms; reference 460ms)
   *  0ms: sawtooth glide (500→1400→900Hz)
   *       lowpass filter sweep (800→3000→1200Hz, Q=6) */
  playBishop() {
    if (!this.enabled || !this.ctx) return;
    const t0 = this.now();
    const g = this.ctx.createGain();
    g.connect(this.master);
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(500, t0);
    osc.frequency.exponentialRampToValueAtTime(1400, t0 + 0.09);
    osc.frequency.exponentialRampToValueAtTime(900, t0 + 0.25);
    const filt = this.ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.setValueAtTime(800, t0);
    filt.frequency.exponentialRampToValueAtTime(3000, t0 + 0.12);
    filt.frequency.exponentialRampToValueAtTime(1200, t0 + 0.27);
    filt.Q.value = 6;
    osc.connect(filt); filt.connect(g);
    osc.start(t0);
    osc.stop(t0 + 0.29);
    this._activeNodes.add(osc);
    osc.onended = () => {
      this._activeNodes.delete(osc);
      // v1.2.4 round-152 (R14): explicit disconnect for consistency with other paths.
      try { osc.disconnect(); filt.disconnect(); g.disconnect(); } catch(e) {}
    };
    this._env(g, t0, 0.005, 0.18, 0.05, 0.6, 0.16, 0.06);
  }

  /** Rook · fierce (animation 290ms; reference 500ms)
   *  0ms: charge low-freq (80→60Hz square)
   *  ~50ms: dash whoosh (noise + bandpass sweep 400→1500Hz)
   *  ~250ms: heavy impact (140→50Hz square + lowpass noise) */
  playRook() {
    if (!this.enabled || !this.ctx) return;
    const t0 = this.now();
    // Charge low-freq
    const g1 = this.ctx.createGain();
    g1.connect(this.master);
    const o1 = this._osc('square', 80, t0, 0.06, g1);
    o1.frequency.linearRampToValueAtTime(60, t0 + 0.05);
    this._env(g1, t0, 0.003, 0.22, 0.04, 0.2, 0.01, 0.025);
    // Dash whoosh
    const t1 = t0 + 0.05;
    const src = this.ctx.createBufferSource();
    src.buffer = this._getNoise();
    const nf = this.ctx.createBiquadFilter();
    nf.type = 'bandpass';
    nf.frequency.setValueAtTime(400, t1);
    nf.frequency.exponentialRampToValueAtTime(1500, t1 + 0.18);
    nf.Q.value = 2;
    const ng = this.ctx.createGain();
    src.connect(nf); nf.connect(ng); ng.connect(this.master);
    src.start(t1);
    src.stop(t1 + 0.22);
    this._env(ng, t1, 0.01, 0.14, 0.05, 0.7, 0.13, 0.05);
    this._activeNodes.add(src);
    src.onended = () => {
      this._activeNodes.delete(src);
      // v1.2.4 round-152 (R14): explicit disconnect for consistency with other paths.
      try { src.disconnect(); nf.disconnect(); ng.disconnect(); } catch(e) {}
    };
    // Heavy impact
    const t2 = t0 + 0.25;
    const g2 = this.ctx.createGain();
    g2.connect(this.master);
    const o2 = this._osc('square', 140, t2, 0.09, g2);
    o2.frequency.exponentialRampToValueAtTime(50, t2 + 0.07);
    this._env(g2, t2, 0.001, 0.38, 0.03, 0.3, 0.03, 0.06);
    this._noise(t2, 0.09, 'lowpass', 600, 300, 0.5, 0.28);
  }

  /** Queen · resounding/heavy (animation 520ms in v1.0.8; reference 740ms)
   *  v1.0.8 PHASE 26: queen sound now "铿锵有声、掷地有声" (clanking/resounding,
   *    ground-shaking) to match the heavier-than-rook animation + massive shake.
   *  0ms: low brass-like growl (110Hz sawtooth + 165Hz fifth) — the "铿锵" weight
   *  ~80ms: metallic clang (880+1320Hz square, bandpass, quick decay) — the "clank"
   *  ~400ms: massive impact (60Hz square + lowpass noise burst) — the "掷地有声" */
  playQueen() {
    if (!this.enabled || !this.ctx) return;
    const t0 = this.now();
    // Low brass-like growl (the weight of the queen)
    const gG = this.ctx.createGain();
    gG.connect(this.master);
    const oG1 = this._osc('sawtooth', 110, t0, 0.45, gG);
    const oG2 = this._osc('sawtooth', 165, t0, 0.45, gG); // perfect fifth
    oG1.frequency.linearRampToValueAtTime(90, t0 + 0.4);
    oG2.frequency.linearRampToValueAtTime(135, t0 + 0.4);
    this._env(gG, t0, 0.03, 0.22, 0.08, 0.4, 0.3, 0.1);
    // Metallic clang (the "铿锵" clank)
    const tC = t0 + 0.08;
    const gC = this.ctx.createGain();
    gC.connect(this.master);
    const oC1 = this._osc('square', 880, tC, 0.15, gC);
    const oC2 = this._osc('square', 1320, tC, 0.12, gC);
    const fC = this.ctx.createBiquadFilter();
    fC.type = 'bandpass';
    fC.frequency.value = 1100;
    fC.Q.value = 4;
    // v1.2.4 round-150: _osc() already connected both oscillators to gC, so without a
    //   disconnect the dry signal bypassed the bandpass entirely (playFlip does it this way).
    oC1.disconnect(); oC2.disconnect();
    oC1.connect(fC); oC2.connect(fC);
    fC.connect(gC);
    this._env(gC, tC, 0.001, 0.18, 0.04, 0.5, 0.08, 0.06);
    // Massive impact (the "掷地有声" ground-shaking landing) — synced with animation
    const tI = t0 + 0.42;
    const gI = this.ctx.createGain();
    gI.connect(this.master);
    const oI = this._osc('square', 60, tI, 0.12, gI);
    oI.frequency.exponentialRampToValueAtTime(35, tI + 0.10);
    this._env(gI, tI, 0.001, 0.32, 0.03, 0.4, 0.04, 0.08);
    // Lowpass noise burst for the impact "thud"
    this._noise(tI, 0.14, 'lowpass', 500, 200, 0.6, 0.3);
  }

  /** King · solemn/regal (animation 560ms in v1.0.8; reference 920ms)
   *  v1.0.8 PHASE 26: king sound now "威严庄重" (regal/majestic) to match the
   *    more solemn-than-rook animation. Deeper bell partials (90Hz fundamental),
   *    longer decay, four measured footsteps (slower, deeper — the king does
   *    not hurry). The footsteps are synced with the animation's 4-step wobble. */
  playKing() {
    if (!this.enabled || !this.ctx) return;
    const t0 = this.now();
    // Deeper bell partials (90Hz fundamental — more regal than 110Hz)
    const partials = [
      { f: 90,  g: 0.26, d: 0.58 },
      { f: 180, g: 0.16, d: 0.46 },
      { f: 270, g: 0.09, d: 0.32 },
      { f: 360, g: 0.05, d: 0.25 },
      { f: 450, g: 0.03, d: 0.19 }
    ];
    partials.forEach((p) => {
      const g = this.ctx.createGain();
      g.connect(this.master);
      this._osc('sine', p.f, t0, p.d, g);
      this._env(g, t0, 0.06, p.g, 0.12, 0.3, p.d * 0.4, p.d * 0.4);
    });
    // Four measured footsteps (slower + deeper — synced with 560ms animation's
    // 4-step wobble at ~140ms intervals). Deeper freq (80Hz) than before (95Hz).
    for (let i = 0; i < 4; i++) {
      const t = t0 + 0.10 + i * 0.12;
      const g = this.ctx.createGain();
      g.connect(this.master);
      const osc = this._osc('sine', 80, t, 0.06, g);
      osc.frequency.exponentialRampToValueAtTime(50, t + 0.05);
      this._env(g, t, 0.002, 0.13, 0.02, 0.22, 0.015, 0.03);
    }
  }

  // ============ Castle sounds (three-stage narrative) ============
  // v1.0.8 PHASE 29: Castle rook move redesigned to be RAPID and IMPACTFUL.
  //   Previous design: a soft 200→350Hz triangle wave rising over 250ms —
  //   sounded more like a gentle slide than a decisive royal maneuver.
  //   New design: two-stage "snap + slam" within ~135ms:
  //     Stage 1 (0-45ms): sharp low-frequency impact (sine 110Hz thump +
  //                       bandpass noise crack) — the rook snapping to attention
  //     Stage 2 (45-135ms): metallic crash (sawtooth 220→80Hz down-sweep +
  //                        highpass noise burst) — the rook slamming into place
  //   The haptic feedback (CASTLE in StockfishNative.java) mirrors this:
  //     Stage 1: short intense burst (amplitude 255, 35ms)
  //     Stage 2: longer heavy rumble (amplitude 200, 60ms)
  //   Together they convey the king's decisive command and the rook's heavy
  //   obedience — "威严的迅猛".

  /** Castle rook move: rapid snap + slam (two-stage impact). */
  playCastleRookMove() {
    if (!this.enabled || !this.ctx) return;
    const t0 = this.now();
    // Stage 1: low-freq thump (110Hz sine, 45ms) — the "snap"
    const g1 = this.ctx.createGain();
    g1.connect(this.master);
    const osc1 = this._osc('sine', 110, t0, 0.05, g1);
    osc1.frequency.exponentialRampToValueAtTime(80, t0 + 0.04);
    this._env(g1, t0, 0.001, 0.42, 0.005, 0.3, 0.01, 0.03);
    // Stage 1 companion: bandpass noise crack (1000Hz center, 35ms)
    this._noise(t0, 0.04, 'bandpass', 1800, 600, 1.2, 0.32);
    // Stage 2: metallic down-sweep (sawtooth 220→80Hz, 90ms) — the "slam"
    const t1 = t0 + 0.045;
    const g2 = this.ctx.createGain();
    g2.connect(this.master);
    const osc2 = this._osc('sawtooth', 220, t1, 0.10, g2);
    osc2.frequency.exponentialRampToValueAtTime(80, t1 + 0.08);
    this._env(g2, t1, 0.002, 0.30, 0.01, 0.4, 0.04, 0.05);
    // Stage 2 companion: highpass noise burst (2500Hz, 80ms) — metallic shimmer
    this._noise(t1, 0.08, 'highpass', 2500, 1200, 0.7, 0.22);
  }

  // (v1.0.8 PHASE 30: playCastleRookLand() removed — Phase 29 combined into playCastleRookMove.)

  /** Promotion: ascending major arpeggio (C-E-G-C). */
  playPromote() {
    if (!this.enabled || !this.ctx) return;
    const t0 = this.now();
    const notes = [523, 659, 784, 1047];
    notes.forEach((freq, i) => {
      const t = t0 + i * 0.08;
      const g = this.ctx.createGain();
      g.connect(this.master);
      this._osc('sine', freq, t, 0.18, g);
      this._env(g, t, 0.005, 0.15, 0.03, 0.3, 0.06, 0.09);
    });
  }

  /** Check: attention-grabbing two-tone alert. */
  playCheck() {
    if (!this.enabled || !this.ctx) return;
    const t0 = this.now();
    const g = this.ctx.createGain();
    g.connect(this.master);
    const osc = this._osc('sawtooth', 440, t0, 0.18, g);
    osc.frequency.setValueAtTime(554, t0 + 0.06);
    osc.frequency.setValueAtTime(659, t0 + 0.12);
    this._env(g, t0, 0.005, 0.18, 0.04, 0.4, 0.08, 0.08);
  }

  /** Game over: descending minor arpeggio (C-A-F-C low). */
  playGameover() {
    if (!this.enabled || !this.ctx) return;
    const t0 = this.now();
    const notes = [523, 440, 349, 262];
    const durs = [0.12, 0.14, 0.18, 0.30];
    notes.forEach((freq, i) => {
      const t = t0 + (i === 0 ? 0 : [0.12, 0.26, 0.44][i - 1] || 0);
      const g = this.ctx.createGain();
      g.connect(this.master);
      this._osc('sine', freq, t, durs[i], g);
      this._env(g, t, 0.01, 0.20, 0.04, 0.3, durs[i] * 0.4, durs[i] * 0.5);
    });
  }

  /** Stop all active nodes immediately. */
  stopAll() {
    if (!this.ctx) return;
    this._activeNodes.forEach(function(node) {
      try { node.stop(); } catch (e) {}
    });
    this._activeNodes.clear();
  }

  // ============ v1.0.8 PHASE 22 (supplement): Scene / interaction sounds ============
  //延续拟人化音效风格：每个音效都用 Web Audio API 纯合成，与棋子音效共享
  //   同一套路由链（master → dry+reverb → compressor → destination）。音色设计
  //   遵循「典雅庄重」美学——金色调 + 木质质感 + 空间混响。
  // Note: playSelect / playHint / playCapture 等已在上方"Interactive sounds"段定义。

  /** 取消选中：下行短音（选中音的逆行）。 */
  playDeselect() {
    if (!this.enabled || !this.ctx) return;
    const t0 = this.now();
    const g = this.ctx.createGain();
    g.connect(this.master);
    const osc = this._osc('sine', 880, t0, 0.08, g);
    osc.frequency.exponentialRampToValueAtTime(560, t0 + 0.06);
    this._env(g, t0, 0.005, 0.16, 0.02, 0.4, 0.03, 0.04);
  }

  /** 悔棋：逆向回旋音（高→低，体现"撤回"）。 */
  playUndo() {
    if (!this.enabled || !this.ctx) return;
    const t0 = this.now();
    const g = this.ctx.createGain();
    g.connect(this.master);
    const osc = this._osc('triangle', 660, t0, 0.18, g);
    osc.frequency.exponentialRampToValueAtTime(330, t0 + 0.14);
    this._env(g, t0, 0.005, 0.18, 0.04, 0.4, 0.06, 0.08);
  }

  /** 撤悔：正向回旋音（低→高，体现"重做"）。 */
  playRedo() {
    if (!this.enabled || !this.ctx) return;
    const t0 = this.now();
    const g = this.ctx.createGain();
    g.connect(this.master);
    const osc = this._osc('triangle', 330, t0, 0.18, g);
    osc.frequency.exponentialRampToValueAtTime(660, t0 + 0.14);
    this._env(g, t0, 0.005, 0.18, 0.04, 0.4, 0.06, 0.08);
  }

  /** 翻转棋盘：嗖声（带通滤波器扫频，体现"旋转"）。 */
  playFlip() {
    if (!this.enabled || !this.ctx) return;
    const t0 = this.now();
    const g = this.ctx.createGain();
    g.connect(this.master);
    const osc = this._osc('sawtooth', 200, t0, 0.22, g);
    osc.frequency.exponentialRampToValueAtTime(800, t0 + 0.10);
    osc.frequency.exponentialRampToValueAtTime(200, t0 + 0.20);
    const filt = this.ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.setValueAtTime(400, t0);
    filt.frequency.exponentialRampToValueAtTime(2000, t0 + 0.10);
    filt.frequency.exponentialRampToValueAtTime(400, t0 + 0.20);
    filt.Q.value = 3;
    osc.disconnect();
    osc.connect(filt);
    filt.connect(g);
    this._env(g, t0, 0.01, 0.14, 0.05, 0.5, 0.08, 0.08);
  }

  /** 新游戏开始：号角式三音和弦（C-E-G，庄重开局）。 */
  playNewGame() {
    if (!this.enabled || !this.ctx) return;
    const t0 = this.now();
    const notes = [392, 523, 659]; // G-C-E (号角感)
    notes.forEach((freq, i) => {
      const t = t0 + i * 0.04;
      const g = this.ctx.createGain();
      g.connect(this.master);
      this._osc('triangle', freq, t, 0.30, g);
      this._env(g, t, 0.02, 0.16, 0.06, 0.5, 0.12, 0.12);
    });
  }

  /** 进入复盘：沉思音（低频钟声 + 混响，体现"回顾"）。 */
  playEnterReview() {
    if (!this.enabled || !this.ctx) return;
    const t0 = this.now();
    const g = this.ctx.createGain();
    g.connect(this.master);
    this._osc('sine', 220, t0, 0.50, g);
    this._env(g, t0, 0.05, 0.20, 0.10, 0.4, 0.20, 0.20);
    const g2 = this.ctx.createGain();
    g2.connect(this.master);
    this._osc('sine', 330, t0 + 0.08, 0.40, g2);
    this._env(g2, t0 + 0.08, 0.05, 0.12, 0.08, 0.4, 0.16, 0.16);
  }

  /** 退出复盘：归位音（上行二音，体现"返回"）。 */
  playExitReview() {
    if (!this.enabled || !this.ctx) return;
    const t0 = this.now();
    const g1 = this.ctx.createGain();
    g1.connect(this.master);
    this._osc('sine', 330, t0, 0.12, g1);
    this._env(g1, t0, 0.01, 0.16, 0.03, 0.4, 0.05, 0.05);
    const g2 = this.ctx.createGain();
    g2.connect(this.master);
    this._osc('sine', 440, t0 + 0.08, 0.15, g2);
    this._env(g2, t0 + 0.08, 0.01, 0.18, 0.03, 0.4, 0.06, 0.06);
  }

  /** 进入/退出摆棋：木质放置音（短促三角波，体现"摆放棋子"）。 */
  playSetupToggle() {
    if (!this.enabled || !this.ctx) return;
    const t0 = this.now();
    const g = this.ctx.createGain();
    g.connect(this.master);
    const osc = this._osc('triangle', 180, t0, 0.06, g);
    osc.frequency.exponentialRampToValueAtTime(120, t0 + 0.04);
    this._env(g, t0, 0.002, 0.20, 0.02, 0.3, 0.02, 0.03);
  }

  /** 认输：降旗音（下行三音，庄重而哀伤）。 */
  playResign() {
    if (!this.enabled || !this.ctx) return;
    const t0 = this.now();
    const notes = [440, 349, 262]; // A-F-C
    const durs = [0.18, 0.22, 0.40];
    notes.forEach((freq, i) => {
      const t = t0 + (i === 0 ? 0 : [0.18, 0.40][i - 1] || 0);
      const g = this.ctx.createGain();
      g.connect(this.master);
      this._osc('sine', freq, t, durs[i], g);
      this._env(g, t, 0.02, 0.18, 0.05, 0.3, durs[i] * 0.4, durs[i] * 0.5);
    });
  }

  /** 复制成功：清脆叮声（高频正弦波短促上行）。 */
  playCopy() {
    if (!this.enabled || !this.ctx) return;
    const t0 = this.now();
    const g = this.ctx.createGain();
    g.connect(this.master);
    const osc = this._osc('sine', 1200, t0, 0.08, g);
    osc.frequency.exponentialRampToValueAtTime(1800, t0 + 0.05);
    this._env(g, t0, 0.002, 0.16, 0.02, 0.3, 0.03, 0.04);
  }

  /** 操作错误：低沉错误音（方波下行 + 噪声爆破）。 */
  playError() {
    if (!this.enabled || !this.ctx) return;
    const t0 = this.now();
    const g = this.ctx.createGain();
    g.connect(this.master);
    const osc = this._osc('square', 220, t0, 0.15, g);
    osc.frequency.exponentialRampToValueAtTime(110, t0 + 0.10);
    this._env(g, t0, 0.003, 0.20, 0.04, 0.3, 0.05, 0.07);
    this._noise(t0, 0.08, 'bandpass', 800, 400, 1.5, 0.12);
  }

  /** AI 开始思考：轻微滴声（短促高频，体现"引擎启动"）。 */
  playAiThinkStart() {
    if (!this.enabled || !this.ctx) return;
    const t0 = this.now();
    const g = this.ctx.createGain();
    g.connect(this.master);
    this._osc('sine', 1000, t0, 0.05, g);
    this._env(g, t0, 0.002, 0.10, 0.01, 0.3, 0.02, 0.02);
  }

  /** AI 找到走法：轻微答声（中频双音，体现"有了"）。 */
  playAiThinkEnd() {
    if (!this.enabled || !this.ctx) return;
    const t0 = this.now();
    const g1 = this.ctx.createGain();
    g1.connect(this.master);
    this._osc('sine', 600, t0, 0.06, g1);
    this._env(g1, t0, 0.002, 0.12, 0.02, 0.3, 0.02, 0.03);
    const g2 = this.ctx.createGain();
    g2.connect(this.master);
    this._osc('sine', 800, t0 + 0.04, 0.06, g2);
    this._env(g2, t0 + 0.04, 0.002, 0.10, 0.02, 0.3, 0.02, 0.03);
  }

  /** Release resources. */
  dispose() {
    this.stopAll();
    if (this.ctx) {
      this.ctx.close().catch(function(){});
      this.ctx = null;
    }
  }
}

// v1.0.8 PHASE 22: Global audio engine instance.
// Lazy-initialized on first user gesture (see _unlockAudio below).
let audioEngine = null;
function _ensureAudioEngine() {
  if (audioEngine) return audioEngine;
  try {
    audioEngine = new ChessAudioEngine();
  } catch (e) {
    audioEngine = null;
  }
  return audioEngine;
}

// v1.0.8 PHASE 22: Unlock audio on first user gesture (mobile requirement).
// Attached as one-shot listeners on pointerdown/keydown. After unlock, the
// engine is ready for all subsequent playSound calls.
function _unlockAudio() {
  const eng = _ensureAudioEngine();
  if (eng) eng.unlock();
  document.removeEventListener('pointerdown', _unlockAudio);
  document.removeEventListener('keydown', _unlockAudio);
}
document.addEventListener('pointerdown', _unlockAudio, { once: false, passive: true });
document.addEventListener('keydown', _unlockAudio, { once: false });

// v1.0.8 PHASE 22: playSound(type) — preserved signature for ui.js callers.
// Maps the legacy 7 sound types + v1.0.8 supplement scene sounds to the new
// personified engine. For 'move', the actual piece-type sound is triggered by
// game-logic.js's animateMove via audioEngine.play<pieceType>() — this 'move'
// case is a fallback for any caller that doesn't go through animateMove.
// v1.0.8 supplement: added deselect/undo/redo/flip/newgame/enterReview/
//   exitReview/setupToggle/resign/copy/error/aiThinkStart/aiThinkEnd.
function playSound(type) {
  if (!soundOn) return;
  const eng = _ensureAudioEngine();
  if (!eng) return;
  try {
    switch (type) {
      case 'move':         eng.playPawn();          break; // fallback (animateMove triggers per-piece)
      case 'capture':      eng.playCapture();       break;
      case 'check':        eng.playCheck();         break;
      case 'castle':       eng.playCastleRookMove();break;
      case 'promote':      eng.playPromote();       break;
      case 'gameover':     eng.playGameover();      break;
      case 'hint':         eng.playHint();          break;
      case 'select':       eng.playSelect();        break;
      case 'deselect':     eng.playDeselect();      break;
      case 'undo':         eng.playUndo();          break;
      case 'redo':         eng.playRedo();          break;
      case 'flip':         eng.playFlip();          break;
      case 'newgame':      eng.playNewGame();       break;
      case 'enterReview':  eng.playEnterReview();   break;
      case 'exitReview':   eng.playExitReview();    break;
      case 'setupToggle':  eng.playSetupToggle();   break;
      case 'resign':       eng.playResign();        break;
      case 'copy':         eng.playCopy();          break;
      case 'error':        eng.playError();         break;
      case 'aiThinkStart': eng.playAiThinkStart();  break;
      case 'aiThinkEnd':   eng.playAiThinkEnd();    break;
      default: break;
    }
  } catch (e) {}
}

// v1.0.8 PHASE 22: Close audio context on page unload (resource cleanup).
window.addEventListener('beforeunload', function() {
  if (audioEngine) {
    try { audioEngine.dispose(); } catch (e) {}
    audioEngine = null;
  }
});



// ECO UI helper functions — already defined in game-logic.js with correct const declarations.

// ===================== PHASE 18 TASK 2: VIRTUAL LIST HELPERS =====================
// v1.0.8 PHASE 18 Task 2: Virtual list helpers for the review move list.
// v1.2.3 round-48 (RED-7): _resetRvVirtualState/_rvVirtualState/
//   _rvScrollRefreshTimer DELETED — the virtual list is disabled by design
//   (RV_VIRTUAL_THRESHOLD=Infinity, see the constant below), so the
//   per-session reset bookkeeping (formerly called from enterReview/
//   exitReview/startGame/_doPastePGN/FEN+PGN-file import) was dead work.
//   _buildReviewMovesInnerHTML below remains the SINGLE SOURCE OF TRUTH for
//   review-moves row rendering; it is always called with the full range
//   [0, moveRecords.length).

// v1.1.0 Phase 54 rev14: _computeVirtualWindow removed (dead code after
//   virtual list disabled). When virtual list is off, the full range
//   [0, moveRecords.length) is always used.

// Build the inner HTML for the review move list, rendering only rows in
// [startIdx, endIdx). When the virtual list is enabled, top/bottom spacer
// <div>s are added so the total scroll height matches the full list.
//
// This function is the SINGLE SOURCE OF TRUTH for review-moves row rendering
// — it replaces the two duplicated for-loops that previously existed in the
// landscape and portrait branches of render(). Both branches now call this
// helper, eliminating ~40 lines of code duplication.
function _evalWhiteScoreLabel(e){
  if(!e||!Number.isFinite(e.eval))return '—';
  const ml=(typeof _reviewEvalMateLabel==='function')?_reviewEvalMateLabel(e):null;
  if(ml)return ml;
  const cp=Math.trunc(e.eval),raw=cp/100;
  return (raw>0?'+':'')+(Math.abs(cp)===0?'0.0':raw.toFixed(1));
}
function _evalPlayerEntryReportSafe(e){
  if(!e||!Number.isFinite(e.eval))return null;
  const pc=(typeof playerColor!=='undefined')?playerColor:'white';
  if(typeof evalPlayerEntryReport==='function')return evalPlayerEntryReport(e,pc);
  if(typeof evalPlayerReport==='function'){
    const wv=(typeof _reviewEvalWhiteValue==='function')?_reviewEvalWhiteValue(e):Math.trunc(e.eval);
    return evalPlayerReport(wv,pc);
  }
  return null;
}
function _evalPlayerReportBadgeHTML(e){
  const rep=_evalPlayerEntryReportSafe(e);
  if(!rep)return '';
  const desc=T(rep.descKey), wLbl=_evalWhiteScoreLabel(e);
  const a11y=T('player_eval')+': '+rep.emoji+' '+desc+' · '+T('white_eval')+' '+wLbl;
  return '<span class="player-report-badge" data-player-report="1" title="'+_esc(a11y)+'" aria-label="'+_esc(a11y)+'" style="font-size:.62rem;margin-left:4px;color:var(--text)">'+_esc(rep.emoji)+' '+_esc(desc)+'</span>';
}
function _buildReviewMovesInnerHTML(startIdx,endIdx){
  // v1.1.0 Phase 54 rev14: Virtual list disabled — spacers never render.
  const _end=Math.min(endIdx,moveRecords.length);
  const _start=Math.max(0,Math.min(startIdx,_end));
  let h='';
  // Critical-move lookup tables (computed once, used for every row).
  const _criticalSteps=new Set(reviewCritical.map(c=>c.step));
  const _criticalReasons=new Map();
  reviewCritical.forEach(c=>_criticalReasons.set(c.step,c.reason));
  // v1.0.3: Use _importedStartMoveNum offset for move-pair display numbering.
  const _rvMvStartOffset=(typeof _importedStartMoveNum!=='undefined'&&_importedStartMoveNum>0)?_importedStartMoveNum:1;
  for(let i=_start;i<_end;i++){
    const mr=moveRecords[i];const isW=i%2===0;const moveNum=Math.floor(i/2)+_rvMvStartOffset;
    if(mr===null){
      h+='<div class="rmv-block" style="opacity:.5" data-step="'+(i+1)+'"><span class="rmv-num">'+(isW?moveNum+'.':'')+'</span><div class="rmv-detail"><span class="rmv-notation" style="font-style:italic">...</span></div></div>';
      continue;
    }
    const isAct=reviewStep===i+1;
    const isCritical=_criticalSteps.has(i+1);
    // v1.1.2 Phase 68 (Issue 30 P2): Add long-press handler to prioritize
    //   this step's eval during an active analyze-all batch. The handler is
    //   attached via oncontextmenu (right-click / long-press on Android) —
    //   this is the most reliable cross-platform long-press signal in WebView
    //   (touchstart-based timers conflict with the existing board long-press
    //   handler in the global touchstart listener). Returning false prevents
    //   the default context menu.
    const criticalFlag=isCritical?' style="border-left:3px solid var(--accent2);padding-left:7px"':'';
    h+='<div class="rmv-block'+(isAct?' act':'')+'" onclick="reviewGoTo('+(i+1)+')" oncontextmenu="_prioritizeReviewStep('+(i+1)+');return false" data-step="'+(i+1)+'"'+criticalFlag+'>';
    h+='<span class="rmv-num">'+(isW?moveNum+'.':'')+'</span>';
    h+='<div class="rmv-detail"><span class="rmv-notation">'+_esc(mr.notation)+'</span>';
    if(isCritical&&_criticalReasons.has(i+1)){h+='<span style="font-size:.65rem;color:var(--accent);display:block;margin-top:1px">'+_esc(_criticalReasons.get(i+1))+'</span>';}
    if(showVariations&&mr.variations&&mr.variations.length>0){h+=_formatVariationGroups(mr.variations,moveNum,isW);}
    const _mvEval=_reviewEvalCache.peek(i+1);
    const _prevMvEval=_reviewEvalCache.peek(i);
    if(_mvEval!=null&&_prevMvEval!=null){
      const _isMoverWhite=(i%2)===0;
      const _vm=_buildReviewEvalViewModel(_mvEval,_prevMvEval,_isMoverWhite);
      if(_vm){
        h+=_formatReviewEvalDelta(_vm,'.6rem');
        // Numeric text remains White-POV; only the internal quality label uses
        // mover-POV (Black improving therefore lowers the displayed number).
        // v1.2.4 round-123 (R123-22): a mate / terminal step carries NO cp
        //   delta (classificationDeltaCp stays null) -- Math.abs(null) is 0,
        //   so the cp classification labelled the most severe mistake as
        //   "book". A step without a cp delta gets no cp label at all.
        if(_vm.classificationDeltaCp!=null){
          const _mcls=_classifyMove(_vm.classificationDeltaCp,_isMoverWhite);
          h+=`<span style="font-size:.6rem;font-weight:700;color:${_esc(_mcls.color)};margin-left:4px">${_esc(_mcls.label)}</span>`;
        }
      }
    }
    if(_mvEval!=null)h+=_evalPlayerReportBadgeHTML(_mvEval);
    const _rvRes=(typeof _reviewImportedResultLabel==='function')?_reviewImportedResultLabel(i+1):'';
    if(_rvRes)h+='<span style="font-size:.65rem;color:var(--muted);margin-left:4px">'+_esc(_rvRes)+'</span>';
    h+='</div></div>';
  }
  return h;
}

// v1.2.3 round-57 (batch UX fix): lightweight move-list refresh used while an
//   analyze-all batch runs. Rebuilds ONLY #reviewMovesList's innerHTML via
//   _buildReviewMovesInnerHTML (the single source of truth for row rendering)
//   so each freshly-cached eval — delta + classification label — appears the
//   moment its step completes. Previously the rows waited for the
//   every-10-steps full render() in _reviewAnalyzeAdvance, so the list lagged
//   up to 10 steps behind the chart. Scroll position is preserved across the
//   swap. Cost is one O(n) string build + one innerHTML write per step —
//   trivial next to a multi-second engine search, and far cheaper than the
//   full-DOM render() that Issue 30 root-cause A flagged for memory pressure.
function _refreshReviewMoveListEvals(){
  const ml=document.getElementById('reviewMovesList');
  if(!ml)return;
  const st=ml.scrollTop;
  ml.innerHTML=_buildReviewMovesInnerHTML(0,moveRecords.length);
  ml.scrollTop=st;
}

// v1.1.0 Phase 54 rev14: Virtual list scroll-driven refresh functions removed.
//   _suppressScrollRefresh, _refreshReviewMovesOnly, _onReviewMovesScroll,
//   _forceReviewWindowToStep were all dead code after RV_VIRTUAL_THRESHOLD=Infinity.
//   The virtual list is disabled — all moves are always in the DOM, so there's
//   no need for scroll-driven partial refresh, window forcing, or suppression
//   guards. These functions caused numerous bugs (pull-back, selection loss,
//   >90 steps revert) and are now eliminated at the source.

// ===================== KNOWLEDGE ====================
// P2 PERF: ECO_OPENINGS is lazily parsed on first access to avoid blocking main thread
// during initial page load. The JSON string (~125KB) is parsed only when first needed.
// ===================== EVAL TREND CHART =====================
/**
 * v1.2.3 (S2703 fix): Shared review-chart height formula, extracted to top
 *   level. Previously _refreshEvalTrendChart referenced `_trendH`, which is a
 *   const LOCAL to _renderReviewMode — an undeclared global in this scope.
 *   The reference was only reached when the container had zero layout height
 *   (clientHeight falsy), producing a latent ReferenceError on that path.
 *   Formula mirrors the render path: landscape 120-200px (30% of height-28),
 *   portrait 100-120px (18% of height-200).
 */
function _computeTrendChartHeight(){
  return window.innerWidth > window.innerHeight
    ? Math.max(120, Math.min(200, Math.floor((window.innerHeight - 28) * 0.30)))
    : Math.max(100, Math.min(120, Math.floor((window.innerHeight - 200) * 0.18)));
}
/**
 * v1.1.1 Phase 59 Task 59.3: Lightweight refresh of the eval trend chart's
 *   SVG content without triggering a full render(). Called from onEngineEval
 *   when a stale callback (e.g. step 0's eval) gets cached — the chart
 *   previously didn't update until the next full render, leaving step 0's
 *   data point missing. This function rebuilds the SVG from the current
 *   _reviewEvalCache and replaces the .review-chart container's innerHTML.
 *   Safe to call when not in review mode or when the chart container
 *   doesn't exist (no-op).
 */
function _refreshEvalTrendChart(){
  if(!reviewMode||!reviewStates||reviewStates.length<2)return;
  const _container=document.querySelector('.review-chart');
  if(!_container)return;
  // Measure the container's current pixel width (same logic as the render path)
  let _w=Math.max(120,window.innerWidth-28);
  const _actualW=_container.clientWidth;
  if(_actualW>0)_w=_actualW;
  const _h=_container.clientHeight||_computeTrendChartHeight();
  // Rebuild the SVG
  const _svg=_buildEvalTrendSVG(_w,_h);
  if(_svg){
    _container.innerHTML=_svg;
  }
  const _sumEl=document.getElementById('eval-trend-player-summary');
  if(_sumEl)_sumEl.innerHTML=_buildEvalTrendPlayerSummaryHTML();
}
function _buildEvalTrendPlayerSummaryHTML(){
  const rep=_evalPlayerEntryReportSafe(typeof _reviewEvalCache!=='undefined'?_reviewEvalCache.peek(reviewStep):null);
  const body=rep?('<span style="font-size:.85rem">'+_esc(rep.emoji)+'</span> <span style="color:var(--text);font-weight:600">'+_esc(T(rep.descKey))+'</span> <span>'+_esc(T('player_eval'))+'</span>'):_esc(T('trend_pov_hint'));
  return body;
}

/**
 * Build an SVG evaluation trend chart for review mode.
 * v1.1.0 Phase 54 rev11: Uses preserveAspectRatio="xMidYMid slice" with a
 *   DYNAMIC viewBox that matches the container's pixel aspect ratio. The
 *   viewBox is "0 0 <width> <height>" where width is measured from the
 *   existing .review-chart container (or estimated on first render) and
 *   height is _trendH. Since the viewBox aspect ratio matches the container,
 *   "slice" scales 1:1 with NO cropping and NO centering gaps. Data points
 *   at x=0 and x=width are at the left/right edges (clipped by overflow:hidden
 *   for symmetric edge alignment with the slider).
 * @param {number} trendW - Chart width in pixels (measured from container)
 * @param {number} trendH - Chart height in pixels
 * @returns {string} SVG string for the eval trend chart
 */
// v1.2.0 Phase 76+: Extracted chart color reading from _buildEvalTrendSVG.
// v1.2.3 round-48 (PERF-3b): cache the result — getComputedStyle ran on every
//   call (every review render / chart refresh). Keyed on html[data-theme].
//   v1.2.3 round-49 Stage-3 (review-2 P3-3, comment correction): the previous
//   comment referenced "ui-toolbar.js switchTheme" — that module/function does
//   NOT exist in this codebase. data-theme is written exactly once at startup
//   by ai-bridge.js _applySystemTheme, and per that function's contract an
//   OS-level scheme change requires an app restart. The attribute therefore
//   fully determines the computed values for the app's entire lifetime, so
//   this cache can never go stale. (If a runtime theme switcher is ever added,
//   it MUST update data-theme — which flips the cache key — or explicitly
//   invalidate _getChartColors._cache.)
//   Cache lives on the function object (no new top-level identifier).
function _getChartColors(){
  const _theme=document.documentElement.getAttribute('data-theme')||'';
  const _cc=_getChartColors._cache;
  if(_cc&&_cc.theme===_theme)return _cc.colors;
  const _cs = getComputedStyle(document.documentElement);
  const colors={
    line: _cs.getPropertyValue('--chart-line').trim() || '#5dade2',
    fill: _cs.getPropertyValue('--chart-fill').trim() || '#e74c3c',
    grid: _cs.getPropertyValue('--chart-grid').trim() || '#4a3020',
    axis: _cs.getPropertyValue('--chart-axis').trim() || '#8a6a3a',
    stroke: _cs.getPropertyValue('--chart-text-stroke').trim() || '#1a0a0a',
    critical: _cs.getPropertyValue('--chart-critical').trim() || '#ffd700',
    label: _cs.getPropertyValue('--chart-label').trim() || '#f5e6c8'
  };
  _getChartColors._cache={theme:_theme,colors:colors};
  return colors;
}

// v1.2.0 Phase 76+: Extracted grid-line rendering.
function _buildEvalTrendGrid(svg, colors, width, height, padding, midY, _reviewEvalGlobal, reviewStates, stepToX){
  svg += '<line x1="' + padding.left + '" y1="' + midY + '" x2="' + (width - padding.right) + '" y2="' + midY + '" stroke="'+colors.axis+'" stroke-width="0.5" stroke-dasharray="2,2"/>';
  if (_reviewEvalGlobal && reviewStates.length > 2) {
    for (let i = 0; i < reviewStates.length; i++) {
      const x = stepToX(i);
      svg += '<line x1="' + x.toFixed(1) + '" y1="' + padding.top + '" x2="' + x.toFixed(1) + '" y2="' + (height - padding.bottom) + '" stroke="'+colors.grid+'" stroke-width="0.3"/>';
    }
  }
  return svg;
}

// v1.2.0 Phase 76+: Extracted line-segment rendering with color-by-sign.
function _buildEvalTrendSegments(svg, colors, points, stepToX, evalToY, _reviewEvalGlobal){
  for (let i = 1; i < points.length; i++) {
    const p0 = points[i-1];
    const p1 = points[i];
    // Round 193: holes (terminal draws, unconfirmed results, invalid samples)
    // break the polyline — never bridge or interpolate across a hole.
    if (p1.step - p0.step !== 1) continue;
    const x0 = stepToX(p0.step);
    const y0 = evalToY(p0.eval);
    const x1 = stepToX(p1.step);
    const y1 = evalToY(p1.eval);
    const avgEval = (p0.eval + p1.eval) / 2;
    let strokeColor;
    if (p0.eval * p1.eval < 0) {
      strokeColor = colors.axis;
    } else if (avgEval > 0) {
      strokeColor = colors.line;
    } else if (avgEval < 0) {
      strokeColor = colors.fill;
    } else {
      strokeColor = colors.axis;
    }
    svg += '<line x1="' + x0.toFixed(1) + '" y1="' + y0.toFixed(1) + '" x2="' + x1.toFixed(1) + '" y2="' + y1.toFixed(1) + '" stroke="' + strokeColor + '" stroke-width="1.5" stroke-linecap="round"/>';
    // In global mode: fill gaps with interpolated dots
    if (_reviewEvalGlobal && p1.step - p0.step > 1) {
      for (let s = p0.step + 1; s < p1.step; s++) {
        const t = (s - p0.step) / (p1.step - p0.step);
        const interpEval = p0.eval + (p1.eval - p0.eval) * t;
        const sx = stepToX(s);
        const sy = evalToY(interpEval);
        svg += '<circle cx="' + sx.toFixed(1) + '" cy="' + sy.toFixed(1) + '" r="1" fill="' + (interpEval > 0 ? colors.line+'44' : colors.fill+'44') + '"/>';
      }
    }
  }
  return svg;
}

// v1.2.0 Phase 76+: Extracted data-point circle rendering.
function _buildEvalTrendPoints(svg, colors, points, stepToX, evalToY){
  for (const p of points) {
    const x = stepToX(p.step);
    const y = evalToY(p.eval);
    let fillColor, strokeColor;
    if (p.eval > 0) {
      fillColor = colors.line;
      strokeColor = colors.stroke;
    } else if (p.eval < 0) {
      fillColor = colors.fill;
      strokeColor = colors.stroke;
    } else {
      fillColor = colors.axis;
      strokeColor = colors.axis;
    }
    svg += '<circle cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="2.5" fill="' + fillColor + '" stroke="' + strokeColor + '" stroke-width="0.5"/>';
  }
  return svg;
}

// v1.2.0 Phase 76+: Extracted label rendering with two-pass overlap prevention.
function _buildEvalTrendLabels(svg, colors, points, stepToX, evalToY, width, height, reviewStep){
  // Pass 1: Collect candidates with priority
  const candidates = [];
  for (const p of points) {
    const x = stepToX(p.step);
    const y = evalToY(p.eval);
    const ev = _reviewEvalCache.peek(p.step);
    const isCurrentStep = (p.step === reviewStep);
    if (!ev||!Number.isFinite(ev.eval)) continue;
    let label = '', textColor, fontSize = 6.5, fontWeight = ''; // v1.2.4 round-168 (B07g): both branches assign textColor
    let labelY;
    const mateLabel=_reviewEvalMateLabel(ev);
    if (mateLabel) {
      // v1.2.4 round-113: #+ always means White wins/forces mate; #- Black.
      // Use the same complete-entry helper as the eval score and move rows.
      label=mateLabel;
      textColor = colors.critical;
      fontSize = 7;
      fontWeight = ' font-weight="bold"';
      const extraY = isCurrentStep ? 4 : 0;
      labelY = (p.eval > 0) ? Math.min(y + 12 + extraY, height - 2) : Math.max(y - 4 - extraY, 9);
    } else {
      const cpVal = Math.trunc(ev.eval);
      const displayEval = (cpVal / 100).toFixed(cpVal % 100 === 0 ? 0 : 1);
      const sign = cpVal > 0 ? '+' : '';
      label = sign + displayEval;
      textColor = colors.label;
      const extraY = isCurrentStep ? 3 : 0;
      labelY = (p.eval > 0) ? Math.min(y + 11 + extraY, height - 2) : Math.max(y - 3 - extraY, 9);
    }
    if (label) {
      const estHalfW = fontSize * label.length * 0.32;
      const clampedX = Math.max(estHalfW, Math.min(x, width - estHalfW));
      candidates.push({
        x: clampedX, y: labelY,
        label, textColor, fontSize, fontWeight,
        priority: isCurrentStep ? 3 : (Math.abs(ev.eval) >= 90000 ? 2 : 1),
        step: p.step
      });
    }
  }
  // Pass 2: Render with overlap prevention
  candidates.sort((a, b) => b.priority - a.priority);
  const placed = [];
  const minGapX = 36, minGapY = 10;
  for (const cand of candidates) {
    let overlaps = false;
    for (const p of placed) {
      if (Math.abs(cand.x - p.x) < minGapX && Math.abs(cand.y - p.y) < minGapY) {
        overlaps = true;
        break;
      }
    }
    if (!overlaps) placed.push(cand);
  }
  placed.sort((a, b) => a.step - b.step);
  for (const lbl of placed) {
    svg += '<text x="' + lbl.x.toFixed(1) + '" y="' + lbl.y.toFixed(1) + '" fill="' + lbl.textColor + '" font-size="' + lbl.fontSize + '"' + lbl.fontWeight + ' font-family="sans-serif" text-anchor="middle" paint-order="stroke" stroke="'+colors.stroke+'" stroke-width="2">' + lbl.label + '</text>';
  }
  return svg;
}

// v1.2.0 Phase 76+: Extracted current-position marker rendering.
function _isTrendChartDrawableEntry(ev){
  if(!ev||!Number.isFinite(ev.eval))return false;
  if(typeof _reviewEvalKind==='function'&&_reviewEvalKind(ev)==='terminal'){
    if(ev.result!=='1-0'&&ev.result!=='0-1')return false;
    if(ev.mateConfirmed!==true)return false;
  }
  return true;
}
function _buildEvalTrendCurrentMarker(svg, colors, reviewStep, reviewStates, stepToX, evalToY){
  if (reviewStep < 0 || reviewStep >= reviewStates.length) return svg;
  const curEv = _reviewEvalCache.peek(reviewStep);
  if (!_isTrendChartDrawableEntry(curEv)) return svg;
  const cx = stepToX(reviewStep);
  const cy = evalToY(_reviewEvalWhiteValue(curEv));
  svg += '<circle cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="4" fill="none" stroke="'+colors.critical+'" stroke-width="1.5"/>';
  return svg;
}

function _buildEvalTrendSVG(trendW, trendH) {
  if (!reviewStates || reviewStates.length < 2) return '';
  if (!trendW || trendW < 10) trendW = 300;
  if (!trendH || trendH < 10) trendH = 120;
  const width = trendW;
  const height = trendH;
  const colors = _getChartColors();
  const padding = {top: 12, right: 0, bottom: 4, left: 0};
  const chartW = width - padding.left - padding.right;
  const chartH = height - padding.top - padding.bottom;
  const midY = padding.top + chartH / 2;
  const maxEval = 10;
  function evalToY(ev) {
    const clamped = Math.max(-maxEval, Math.min(maxEval, ev / 100));
    return midY - (clamped / maxEval) * (chartH / 2);
  }
  // Determine visible window (local vs global mode)
  let localStepMin = 0, localStepMax = reviewStates.length - 1;
  let displayStepCount = reviewStates.length;
  if (!_reviewEvalGlobal) {
    const windowSize = Math.min(15, reviewStates.length);
    localStepMax = reviewStep;
    localStepMin = Math.max(0, localStepMax - windowSize + 1);
    displayStepCount = localStepMax - localStepMin + 1;
  }
  function stepToX(step) {
    if (_reviewEvalGlobal) {
      if (reviewStates.length <= 1) return padding.left + chartW / 2;
      return padding.left + (step / (reviewStates.length - 1)) * chartW;
    } else {
      const idx = step - localStepMin;
      const count = Math.max(1, displayStepCount);
      if (count <= 1) return padding.left + chartW;
      return padding.left + (idx / (count - 1)) * chartW;
    }
  }
  // Collect eval data points
  const points = [];
  for (let i = localStepMin; i <= localStepMax; i++) {
    const ev = _reviewEvalCache.peek(i);
    if (_isTrendChartDrawableEntry(ev)) {
      points.push({step: i, eval: _reviewEvalWhiteValue(ev), mate: ev.mate, mateDistance: ev.mateDistance});
    }
  }
  if (points.length < 1) return '';
  // Build SVG using sub-functions
  const _curEntry=_reviewEvalCache.peek(reviewStep);
  const _curRep=_evalPlayerEntryReportSafe(_curEntry);
  const _trendAria=T('trend_pov_hint')+(_curRep?(' · '+T('player_eval')+': '+_curRep.emoji+' '+T(_curRep.descKey)):'');
  let svg = '<svg width="100%" height="100%" viewBox="0 0 ' + width + ' ' + height + '" preserveAspectRatio="xMidYMid slice" role="img" aria-label="' + _escapeHTML(_trendAria) + '" style="display:block;overflow:hidden"><title>' + _escapeHTML(_trendAria) + '</title>';
  svg = _buildEvalTrendGrid(svg, colors, width, height, padding, midY, _reviewEvalGlobal, reviewStates, stepToX);
  svg = _buildEvalTrendSegments(svg, colors, points, stepToX, evalToY, _reviewEvalGlobal);
  svg = _buildEvalTrendPoints(svg, colors, points, stepToX, evalToY);
  if (!_reviewEvalGlobal) {
    svg = _buildEvalTrendLabels(svg, colors, points, stepToX, evalToY, width, height, reviewStep);
  }
  svg = _buildEvalTrendCurrentMarker(svg, colors, reviewStep, reviewStates, stepToX, evalToY);
  svg += '</svg>';
  return svg;
}
// v1.2.3 round-36 (dedup): thresholds centralized in game-logic.js evalBucket().
//   Lookup uses _POV_LABEL_KEYS_PLAYER[bucket] for the player-POV label.
function posDesc(ev){const k=evalPlayerDescKey(evalBucket(ev));return T(k!==undefined?k:'equal_pos');}

// Helper: get position of king that is currently in check, or null (eliminates 3x duplication)
function getCheckKingPos(s){
  if(gameOver||setupMode)return null;
  const k=s.currentTurn==='white'?s.wk:s.bk;
  return(k&&inCheck(s.board,s.currentTurn,k))?k:null;
}

// Helper: format eval display as {emoji, desc, score} — shared by render and _updateEvalDisplay
// _sfEval is always from White's perspective (converted in onEngineEval).
// score: displayed from White's perspective (+/- pawn units)
// emoji/desc: from the player's perspective via evP
function formatEval(){
  if(gameOver&&!reviewMode){
    // v1.2.3 P1 (Round 18 i18n-P1-2): Rely solely on _gameOverStatusKey for
    //   branching. The previous code also did `gameOver.includes('将杀')` /
    //   `.includes('Checkmate')` as a fallback, which breaks when the UI is
    //   English (gameOver would say "Checkmate!", not "将杀!") and silently
    //   fell through to the wrong branch. _gameOverStatusKey is the language-
    //   independent status set by _applyGameOver() / _gameOverStrFromStatus(),
    //   so it is the authoritative source.
    if(_gameOverStatusKey==='checkmate'){
      const whiteWins=gameState.currentTurn==='black';
      const playerWins=(playerColor==='white')===whiteWins;
      // Checkmate already on the board — show mate distance if available
      // v1.2.1 round-12 (S3358): refactored nested ternary into if/else for clarity.
      const md=Math.abs(_sfMateDistance||0);
      const mateSign=whiteWins?'+':'-';
      const mateStr=md>0?('#'+mateSign+md):('#'+mateSign);
      return{emoji:playerWins?'🏆':'💀',desc:playerWins?T('winning'):T('losing'),score:mateStr};
    }
    // v1.0.4 LATEST FIX: timeout win was incorrectly showing as draw (🤝).
    // The timeout case has _gameOverStatusKey==='timeout' and gameOver text
    // like "白方超时胜" / "White wins by timeout". Detect it and show the
    // correct win/lose emoji (🏆/💀) instead of the draw emoji (🤝).
    // v1.0.4 Rev46: changed eval bar emoji from 🏆/💀 to ⌛ for timeout —
    // the game-over overlay also shows ⌛ for timeout (not 🤝).
    if(_gameOverStatusKey==='timeout'){
      // v1.2.3 round-40 (FIDE 6.9): null winner = timeout draw (insufficient
      //   mating material). The round-25 contract restored by round-40 keeps
      //   _gameOverStatusKey='timeout' for that case too, so guard on
      //   _timeoutWinnerColor==null and show the draw display (🤝/draw/0.0)
      //   instead of win/lose.
      if(typeof _timeoutWinnerColor!=='undefined'&&_timeoutWinnerColor==null){
        return{emoji:'🤝',desc:T('draw_game'),score:'0.0'};
      }
      const whiteWins=_timeoutWinnerColor==='white';
      const playerWins=(playerColor==='white')===whiteWins;
      // v1.2.3 round-22: score stays White-POV (+∞ = White wins) so it agrees
      //   with the emoji/desc and the rest of the eval bar's convention
      //   (positive = White advantage). Previously this used playerWins, which
      //   made a black player who won by timeout see "+∞" (a White-advantage
      //   score) next to a 🏆 (player-winning emoji) — a contradictory
      //   perspective report. emoji/desc remain player-POV as designed.
      return{emoji:'⌛',desc:playerWins?T('winning'):T('losing'),score:whiteWins?'+∞':'-∞'};
    }
    // v1.0.4 FIX: resignation also needs win/lose emoji, not draw.
    if(_gameOverStatusKey==='resign'){
      // v1.0.4 Rev27: Use _resignWinnerColor directly (set by _resignGame()).
      // The gameOver text only contains "resigns", not "wins", so the old
      // .includes('White wins') check always returned false — making the
      // player always appear to lose even when they won (e.g. AI resigns).
      const whiteWins=(typeof _resignWinnerColor!=='undefined'&&_resignWinnerColor==='white');
      const playerWins=(playerColor==='white')===whiteWins;
      // v1.2.3 round-22: score is White-POV (+∞ = White wins) — see timeout
      //   branch above for the rationale. Keeps the score/emoji perspectives
      //   consistent for the player regardless of which side they played.
      return{emoji:playerWins?'🏆':'💀',desc:playerWins?T('winning'):T('losing'),score:whiteWins?'+∞':'-∞'};
    }
    // Genuine draws (stalemate, 50-move, repetition, insufficient material, agreement)
    return{emoji:'🤝',desc:T('draw_game'),score:'0.0'};
  }
  // v1.0.4 ROUND-5 REV15: In review mode, check cache FIRST before showing "analyzing".
  // If the cache has the eval for the current reviewStep, return it immediately —
  // don't show "analyzing" even if _evalLoading is true (e.g. from a stale debounce
  // timer or a race condition between reviewGoTo and render throttle).
  if(reviewMode&&reviewStep!==undefined&&_reviewEvalCache !== undefined){
    const cachedReview=_reviewEvalCache.peek(reviewStep);
    if(cachedReview!=null){
      // v1.2.4 round-113: current and previous entries belong to THIS review
      // step. Never mix the cached score with the batch-global _sfEval.
      const previous=reviewStep>0?_reviewEvalCache.peek(reviewStep-1):null;
      const vm=_buildReviewEvalViewModel(cachedReview,previous,reviewStep%2===1);
      if(vm)return{
        emoji:vm.emoji,desc:vm.desc,score:vm.score,
        playerEvalCp:vm.playerEvalCp,deltaCp:vm.deltaCp,
        moverImprovement:vm.moverImprovement,deltaText:vm.deltaText,
        delta:_formatReviewEvalDelta(vm),
        // v1.2.4 round-158 (N16/N17): shown BESIDE the score, never replacing the eval.
        gameResult:(typeof _reviewImportedResultLabel==='function')?_reviewImportedResultLabel(reviewStep):''
      };
    }
  }
  // v1.2.4 round-103 (T-14): distinguish "正在分析" from "没有结果". _evalLoading
  //   is the only proof that a search is running; !_sfEvalReady on its own just
  //   means there is no result to show. After a discarded callback nothing is
  //   searching, so the bar used to sit on 分析中 until the next dispatch.
  if(_evalLoading)return{emoji:'🔬',desc:T('analyzing_ellipsis'),score:'--'};
  if(!_sfEvalReady)return{emoji:'🔬',desc:T('eval_not_available'),score:'--'};
  const evP=playerColor==='white'?_sfEval:-_sfEval;
  if(Math.abs(_sfEval)>=90000){
    // Show mate distance — White's perspective: #+N means White forces mate, #-N means Black forces mate
    // v1.2.3 round-25 (S3358): nested ternary flattened to if/else.
    let mateLabel;
    if(_sfMateDistance>0){mateLabel='#+'+Math.abs(_sfMateDistance);}
    else if(_sfMateDistance<0){mateLabel='#-'+Math.abs(_sfMateDistance);}
    else{mateLabel=_sfEval>0?'#+':'#-';}
    return{emoji:posEmoji(evP),desc:posDesc(evP),score:mateLabel};
  }
  const raw=_sfEval/100;
  let s=raw.toFixed(1);
  if(s==='0.0'||s==='+0.0'||s==='-0.0')s='0.0';
  else if(raw>0)s='+'+s;
  return{emoji:posEmoji(evP),desc:posDesc(evP),score:s};
}

// Helper: convert game status string to game-over display text
function _gameOverStrFromStatus(st){
if(st==='checkmate'){const w=gameState.currentTurn==='white'?T('black_side'):T('white_short');return T('checkmate_excl')+w+T('wins_excl');}
// Note: _gameOverStrFromStatus already returns 'Checkmate!' with capital C;
if(st==='draw_stalemate')return T('stalemate');
if(st==='draw_50move')return T('fifty_move_draw');
if(st==='draw_75move')return T('seventy_five_move_draw');
if(st==='draw_repetition')return T('threefold_draw');
if(st==='draw_5fold')return T('fivefold_draw');
if(st==='draw_insufficient')return T('insufficient_draw');
// v1.2.4 round-86 (P0-39): player accepted the draw claim (FIDE 5.1.1 by agreement).
if(st==='draw_agreement')return T('draw_agreement');
// v1.0.4 Rev27: Resign — display "白方认输" / "White resigns" style.
// The resigner color is stored in _resignWinnerColor ('white' or 'black'
// meaning which color WINS). The loser is the opposite.
if(st==='resign'){
  if(typeof _resignWinnerColor!=='undefined'&&_resignWinnerColor){
    // The winner is _resignWinnerColor; the resigner is the opposite color.
    const resignerColor=_resignWinnerColor==='white'?'black':'white';
    const resignerStr=resignerColor==='white'?T('white_short'):T('black_side');
    // Returns e.g. "⚪ 白方认输" / "⚪ White resigns"
    return resignerStr+T('resigns_suffix');
  }
  return T('resigns_suffix');
}
// v1.0.4 Rev47: Timeout — display "白方超时胜" / "White wins by timeout" style.
// The winner color is stored in _timeoutWinnerColor ('white' or 'black').
// This was previously set directly in _onGameClockExpired() using _lang
// instead of T(), so switching language didn't re-localize the text.
// Now _gameOverStrFromStatus handles it, and the render-time re-localization
// (line ~1019: `if(gameOver&&_gameOverStatusKey){const _reLocStr=...}`)
// will call this function to re-localize on language toggle.
if(st==='timeout'){
  if(typeof _timeoutWinnerColor!=='undefined'&&_timeoutWinnerColor){
    const winnerStr=_timeoutWinnerColor==='white'?T('white_short'):T('black_side');
    return winnerStr+T('timeout_win_suffix');
  }
  // v1.2.3 round-40 (FIDE 6.9): null winner = timeout DRAW (the winner had
  //   insufficient mating material). ui-gameflow.js round-40 restored the
  //   round-25 contract that routes this case through status key 'timeout'
  //   with _timeoutWinnerColor=null, so this branch is reachable again —
  //   return the timeout-draw text instead of the bare win suffix.
  //   v1.2.3 round-42 (42-1): banner wording finalized in game-logic.js to
  //   strict FIDE 6.9 semantics (no possible legal mating sequence → draw).
  return T('pgn_timeout_draw_insufficient');
}
return null;
}
// Helper: apply game-over string and ensure checkmate notation (accepts cached status to avoid redundant gameStatus() call)
function _applyGameOver(cachedSt){
  const st=cachedSt||gameStatus(gameState);
  // v1.2.4 round-86 (P0-39): FIDE 9.2 / 9.3 are CLAIMABLE. The game must not
  //   end on its own — raise the claim prompt instead. The clock is frozen and
  //   the AI is held while the player decides (see _declineDrawClaim /
  //   _acceptDrawClaim and the back-press handler in ui-interactions.js).
  // v1.2.4 round-117 (PR#68 Major): FIDE 9.2 / 9.3 — only the side TO MOVE may
  //   claim. The prompt used to be raised regardless of whose turn it was, so the
  //   player could accept and end the game by "agreement" while the engine was
  //   to move. When it is the engine's turn no claim is offered and the game
  //   continues; the automatic endings (fivefold / 75-move) are untouched.
  if((st==='claim_50move'||st==='claim_repetition')
     &&typeof gameState!=='undefined'&&gameState
     &&typeof playerColor!=='undefined'
     &&gameState.currentTurn!==playerColor){
    return;   // engine to move: no claim prompt, the game continues
  }
  // v1.2.4 round-124 (B8-01): the game has NOT started yet (the explicit time-control
  //   choice is still open) — there is no clock to freeze, so no claim may be offered.
  if((st==='claim_50move'||st==='claim_repetition')
     &&typeof isSetupStartPending==='function'&&isSetupStartPending())return;
  if(st==='claim_50move'||st==='claim_repetition'){
    if(!showDrawClaimPrompt){
      // v1.2.4 round-122 (R122-06): 先结实行棋方棋钟；已归零就走正常超时路径，不显示申领
      if(_settleClockBeforeClaimPrompt())return;
      showDrawClaimPrompt=true;
      // v1.2.4 round-123 (R123-13): stamp the prompt's open time here too --
      //   the wait must not count towards the next move's %emt.
      _claimPromptMarkOpened();
      _drawClaimStatusKey=st;
    }
    return;   // <- deliberately does NOT set gameOver
  }
  const goStr=_gameOverStrFromStatus(st);
  if(goStr){gameOver=goStr;_gameOverStatusKey=st;
    // v1.2.4 round-108 (B-01): drop the promotion selector when the game ends,
    //   so it cannot be clicked afterwards. _resetGameUIState() already does the
    //   same on a new game. Together with the executeMove guard this closes the
    //   "selector outlives the game" half of B-01.
    pendingPromotion=null;
    // v1.2.3 P1 (Round 18 i18n-P1-2): Use _gameOverStatusKey instead of
    //   `goStr.includes('将杀')` — the localized text varies with language,
    //   but the status key is language-independent. Patching the move
    //   notation with '#' is correct whenever st==='checkmate'.
    if(st==='checkmate'&&moveRecords.length>0){
      const last=moveRecords[moveRecords.length-1];// v1.0.2 FIX: null-safe — last entry may be the black-to-move null placeholder
      // in pathological edge cases (no real moves executed). Skip notation patching if so.
      if(last?.notation&&!last.notation.endsWith('#')){last.notation=last.notation.replace(/\+$/,'')+'#';}
      _sfMateDistance=0;_sfDepth=0;_sfSeldepth=0;_sfEval=gameState.currentTurn==='black'?99999:-99999;_sfEvalReady=true;
    }
  }
}

// v1.2.1 round-12 (S3358): Extracted game-over icon + style computation into
// helpers to eliminate a 4-way nested ternary in renderInternal's game-over
// overlay. Behavior is identical to the previous inline expression; the helpers
// just give each branch a name so the dispatch is readable.
function _gameOverIconStyle(){
  // Checkmate: render the mated side's king glyph. v1.2.4 round-180 (C06):
  // the glyph follows the theme tokens (--king-w-color / --king-b-*) so it
  // stays readable on the dark and light --overlay-bg backdrops.
  if(_gameOverStatusKey==='checkmate'){
    if(gameState.currentTurn==='black'){
      // White gave checkmate — black king glyph
      return 'color:var(--king-b-color,#1A1A2E);background:var(--king-b-bg,transparent);padding:var(--king-b-pad,0);border-radius:var(--king-b-radius,0);-webkit-text-stroke:.3px rgba(255,230,150,.85);text-shadow:var(--king-b-shadow,none)';
    }
    // Black gave checkmate — white king glyph
    return 'color:var(--king-w-color,#E8E8F0);-webkit-text-stroke:.3px rgba(30,15,0,.85);text-shadow:var(--king-w-shadow,0 0 .8px rgba(30,15,0,.55))';
  }
  return 'font-family:system-ui,sans-serif';
}
function _gameOverIconChar(){
  if(_gameOverStatusKey==='checkmate'){
    return gameState.currentTurn==='black'?'♔\uFE0E':'♚\uFE0E';
  }
  if(_gameOverStatusKey==='resign') return '🏳️';
  if(_gameOverStatusKey==='timeout') return '⌛';
  return '🤝'; // draw / stalemate / unknown
}

// ===================== GAME STATE =====================
// Core game state
let gameState=initState(),stateHistory=[],playerColor='white',selectedSquare=null,
    legalMvs=[],legalSet=new Set(),moveRecords=[],gameOver=null,_gameOverStatusKey=null,lastMove=null,
    pendingPromotion=null,isAIThinking=false,showNewGameDialog=false,
    showCtrlMap=false,aiLevel=4;

// v1.2.4 round-103 (T-13): cross-module write accessors for the PGN-import
//   rollback manifest. round-100 (T-32) drove snapshot+restore from ONE
//   manifest, but its setters used bare cross-module assignment - SonarJS
//   S2703 reads that per-file as an implicit global. round-85/93 established
//   "single let + accessor" for cross-module writes; the manifest now follows
//   it. NO duplicate let is introduced: the declaration stays in this module
//   and only the write is re-routed.
function setGameOverStatusKey(v){_gameOverStatusKey=v;}
function setGameOver(v){gameOver=v;}
function setGameState(v){gameState=v;}
function setIsAIThinking(v){isAIThinking=v;}
function setLastMove(v){lastMove=v;}
function setLegalMvs(v){legalMvs=v;}
function setLegalSet(v){legalSet=v;}
function setMoveRecords(v){moveRecords=v;}
function setPendingPromotion(v){pendingPromotion=v;}
function setSelectedSquare(v){selectedSquare=v;}
function setShowNewGameDialog(v){showNewGameDialog=v;}
function setStateHistory(v){stateHistory=v;}
// v1.0.2: PGN save prompt state — when true, shows "💾是否保存PGN文件？" dialog
let showSavePGNPrompt=false,_pendingActionAfterSave=null,_skipPGNSavePrompt=false;

// v1.2.4 round-103 (T-13): cross-module write accessors for the PGN-import
//   rollback manifest. round-100 (T-32) drove snapshot+restore from ONE
//   manifest, but its setters used bare cross-module assignment - SonarJS
//   S2703 reads that per-file as an implicit global. round-85/93 established
//   "single let + accessor" for cross-module writes; the manifest now follows
//   it. NO duplicate let is introduced: the declaration stays in this module
//   and only the write is re-routed.
function setShowSavePGNPrompt(v){showSavePGNPrompt=v;}
// v1.2.4 round-86 (P0-39) + round-87 (T-01): FIDE 9.2 / 9.3 draw-claim prompt
//   state. These MUST live at module scope: _applyGameOver() (declared
//   above) reads/writes them, and a function-local `let` would shadow the
//   real state and leave the module-scope binding undeclared -> ReferenceError
//   at the first claim detection. Verified by the round-87 guardrail
//   (verifier/v13/draw-claim-scope-test.js).
let showDrawClaimPrompt=false;   // is the claim prompt visible?
let _drawClaimStatusKey='';      // 'claim_50move' | 'claim_repetition'
let _drawClaimPausedClock=false; // did WE freeze the clock (so we must resume it)?
// v1.2.4 round-120 (R120-09): true while the open prompt is the PRE-MOVE
//   fifty-move claim (raised before the move that completes the 50 moves).
//   Declared AFTER the three draw-claim `let` lines on purpose — see the note
//   below: draw-claim-scope-test.js mutates that block with a regex that
//   requires those three declarations to stay CONSECUTIVE.
let _drawClaimPreMove=false;
// v1.2.4 round-122 (R122-10): 走棋前三次重复申领的「拟走着法之后」局面哈希。拒绝记录
//   与再次弹出判断都用它：同一走棋前局面可能走出不同的结果局面，不能一并拒绝。
let _drawClaimPreMoveKey=null;

// v1.2.4 round-103 (T-13): cross-module write accessors for the PGN-import
//   rollback manifest. round-100 (T-32) drove snapshot+restore from ONE
//   manifest, but its setters used bare cross-module assignment - SonarJS
//   S2703 reads that per-file as an implicit global. round-85/93 established
//   "single let + accessor" for cross-module writes; the manifest now follows
//   it. NO duplicate let is introduced: the declaration stays in this module
//   and only the write is re-routed.
//
//   NOTE: these two sit AFTER the three draw-claim `let` lines on purpose.
//   verifier/v13/draw-claim-scope-test.js mutates that block with a regex that
//   requires the three declarations to stay CONSECUTIVE; an accessor between
//   them made the mutation throw and the guardrail went RED (8/9).
function setShowDrawClaimPrompt(v){showDrawClaimPrompt=v;}
function setDrawClaimStatusKey(v){_drawClaimStatusKey=v;}
function setDrawClaimPausedClock(v){_drawClaimPausedClock=!!v;}
function setDrawClaimPreMove(v){_drawClaimPreMove=!!v;}
function setDrawClaimPreMoveKey(v){_drawClaimPreMoveKey=v;}
// v1.2.4 round-91 (Sonar #21 / PR#68 failure): REVIEWED, NOT CHANGED.
//   The binding is already declared at module scope in game-logic.js:46
//   and build-chess.py inlines that module BEFORE ui.js, so the combined
//   chess.html has one global declaration. The PR-head annotation was a
//   single-file false positive; adding it here would be a SyntaxError
//   (Identifier has already been declared). See round91 planning §1.
// Setup mode state
let setupMode=false,setupPiece=null,setupColor='white',setupErrors=[],
    setupHistory=[],setupRedoStack=[];

// v1.2.4 round-103 (T-13): cross-module write accessors for the PGN-import
//   rollback manifest. round-100 (T-32) drove snapshot+restore from ONE
//   manifest, but its setters used bare cross-module assignment - SonarJS
//   S2703 reads that per-file as an implicit global. round-85/93 established
//   "single let + accessor" for cross-module writes; the manifest now follows
//   it. NO duplicate let is introduced: the declaration stays in this module
//   and only the write is re-routed.
function setSetupErrors(v){setupErrors=v;}
function setSetupHistory(v){setupHistory=v;}
function setSetupMode(v){setupMode=v;}
function setSetupRedoStack(v){setupRedoStack=v;}
// v1.0.8: setupMarkerMode — when active, clicking a board square toggles a
// 🔁 castle-rights marker ('castle') or a ⚡ en-passant marker ('ep') instead
// of placing the currently-selected piece. setupPiece and setupMarkerMode
// are mutually exclusive: activating one clears the other.
let setupMarkerMode=null;
// Hint & UI state
// v1.2.4 round-85 review-2 (SonarCloud S3504+S2703, PR #64): `let` (was
//   `var`) — a top-level let binding IS shared across the concatenated
//   single-script bundle at runtime; per-file static analysis flags only the
//   OTHER files' bare assignments (S2703), not reads, so the round-85
//   per-module `var` re-declarations are gone (var triggered S3504) and the
//   cross-module writes that are new code (ui-interactions.js's hint-state
//   resets) route through the setHintText/setHintLoading accessors below.
let hintText='',isHintLoading=false,hoveredSquare=null,aiThinkInfo='',
    gameOverSoundPlayed=false;

// v1.2.4 round-103 (T-13): cross-module write accessors for the PGN-import
//   rollback manifest. round-100 (T-32) drove snapshot+restore from ONE
//   manifest, but its setters used bare cross-module assignment - SonarJS
//   S2703 reads that per-file as an implicit global. round-85/93 established
//   "single let + accessor" for cross-module writes; the manifest now follows
//   it. NO duplicate let is introduced: the declaration stays in this module
//   and only the write is re-routed.
function setAiThinkInfo(v){aiThinkInfo=v;}
function setGameOverSoundPlayed(v){gameOverSoundPlayed=v;}
function setIsHintLoading(v){isHintLoading=v;}
function setHintText(v){hintText=v;}
function setHintLoading(v){isHintLoading=v;}
let soundOn=true;
// Review & cache state
let reviewBaseState=null,_cachedStatus=null,_cachedStatusKey='';

// v1.2.4 round-103 (T-13): cross-module write accessors for the PGN-import
//   rollback manifest. round-100 (T-32) drove snapshot+restore from ONE
//   manifest, but its setters used bare cross-module assignment - SonarJS
//   S2703 reads that per-file as an implicit global. round-85/93 established
//   "single let + accessor" for cross-module writes; the manifest now follows
//   it. NO duplicate let is introduced: the declaration stays in this module
//   and only the write is re-routed.
function setCachedStatus(v){_cachedStatus=v;}
function setCachedStatusKey(v){_cachedStatusKey=v;}
function setReviewBaseState(v){reviewBaseState=v;}
// v1.2.4 round-100 (T-40): the SINGLE source of truth for the review base
//   position. Two incompatible definitions used to exist:
//     (a) ui-gameflow.js set reviewBaseState=cloneS(gameState) at game
//         start — AFTER the ECO opening moves had been applied, i.e. the
//         position AFTER the first ECO ply — while its comment claimed
//         "must reflect THIS game's initial state (ECO moves included)".
//     (b) ui.js enterReview() derived it from stateHistory[0].state — the
//         position BEFORE the first recorded move, i.e. the true starting
//         position (the ECO moves are part of moveRecords and are replayed
//         on top of the base by the review builder).
//   (b) is the correct one: the review builder starts at reviewBaseState
//   and replays moveRecords on top of it, so the base has to be the
//   position BEFORE moveRecords[0]; (a) double-applied the ECO moves.
//   Both sites now call this helper, and the misleading comment in
//   ui-gameflow.js was corrected to match the real behaviour.
function _deriveReviewBaseState(){
  if(stateHistory!==undefined&&stateHistory&&stateHistory.length>0){
    const _s0=stateHistory[0];
    if(_s0?.state)return cloneS(_s0.state);
    if(_s0?.board)return cloneS(_s0);
  }
  return cloneS(gameState);
}
// Control map cache
let cachedCtrlMap=null,cachedCtrlKey='',renderPending=false,
    lastRenderTime=0,renderTimerId=null;

// v1.2.4 round-103 (T-13): cross-module write accessors for the PGN-import
//   rollback manifest. round-100 (T-32) drove snapshot+restore from ONE
//   manifest, but its setters used bare cross-module assignment - SonarJS
//   S2703 reads that per-file as an implicit global. round-85/93 established
//   "single let + accessor" for cross-module writes; the manifest now follows
//   it. NO duplicate let is introduced: the declaration stays in this module
//   and only the write is re-routed.
function setCachedCtrlKey(v){cachedCtrlKey=v;}
// v1.2.3 round-30 (redundant): removed `lastRenderRequest` — it was written
//   but never read anywhere (leftover from the removed DIRTY_* incremental-
//   render subsystem, see line-161 comment block).
let _animRetryCount=0; // v1.1.0 Phase 54: guard against stuck animationInProgress
// v1.2.3 round-18 (bug fix): tracks "user is typing in the Chess960 SP-ID
//   input" so the full re-render triggered by each keystroke can restore
//   focus afterwards (mirrors the _ecoSearchFocused mechanism). Previously
//   every keystroke destroyed the input → focus/soft-keyboard lost →
//   multi-digit SP-IDs were effectively un-typeable.
function _tcFieldSpec(kind){
  if(kind==='base')return {key:'baseSec',mult:60,min:1,max:600,rangeKey:'time_control_base_range',zeroInvalid:true};
  if(kind==='inc')return {key:'incrementSec',mult:1,min:0,max:60,rangeKey:'time_control_inc_range',zeroInvalid:false};
  return {key:'delaySec',mult:1,min:0,max:60,rangeKey:'time_control_delay_range',zeroInvalid:false};
}
function _tcFieldRead(el){
  const raw=(el&&el.value!=null)?String(el.value).trim():'';
  if(raw==='')return {raw:raw,n:NaN};
  let n=Number.NaN;
  if(el&&typeof el.valueAsNumber==='number'&&Number.isFinite(el.valueAsNumber))n=el.valueAsNumber;
  else n=Number(raw);
  return {raw:raw,n:n};
}
function _tcFieldSetInvalid(el,bad){
  if(!el)return;
  el._tcInvalid=!!bad;
  if(typeof el.setAttribute==='function'){
    try{
      if(bad)el.setAttribute('aria-invalid','true');
      else if(typeof el.removeAttribute==='function')el.removeAttribute('aria-invalid');
      else el.setAttribute('aria-invalid','false');
    }catch(e){}
  }
}
// v1.2.4 round-181 (D5): one validation path for the three new-game time fields.
function _tcFieldHandle(el,kind,commit){
  const spec=_tcFieldSpec(kind);
  if(!spec||!el||typeof dlgTimeControl==='undefined'||!dlgTimeControl)return;
  const fallback=kind==='base'?300:0;
  const curSec=(Number.isFinite(Number(dlgTimeControl[spec.key])))?Number(dlgTimeControl[spec.key]):fallback;
  const curDisplay=kind==='base'?Math.round(curSec/60):Math.trunc(curSec);
  const rd=_tcFieldRead(el);
  const invalid=(rd.raw===''||!Number.isFinite(rd.n)||!Number.isInteger(rd.n)||(spec.zeroInvalid&&rd.n<spec.min));
  if(invalid){
    _tcFieldSetInvalid(el,true);
    if(commit){
      showToast(T('time_control_invalid'));
      el.value=String(curDisplay);
      _tcFieldSetInvalid(el,false);
    }
    return;
  }
  _tcFieldSetInvalid(el,false);
  if(rd.n<spec.min||rd.n>spec.max){
    const clamped=Math.max(spec.min,Math.min(spec.max,rd.n));
    el.value=String(clamped);
    dlgTimeControl[spec.key]=clamped*spec.mult;
    showToast(T(spec.rangeKey));
    return;
  }
  dlgTimeControl[spec.key]=rd.n*spec.mult;
}
function _validateNewGameTimeFields(){
  if(typeof dlgTimeControl==='undefined'||!dlgTimeControl||dlgTimeControl.type==='off')return true;
  const fields=[['tcBaseInput','base'],['tcIncInput','inc'],['tcDelayInput','delay']];
  for(const f of fields){
    const el=document.getElementById(f[0]);
    if(!el)continue;
    const spec=_tcFieldSpec(f[1]);
    const raw=(el.value!=null)?String(el.value).trim():'';
    let n=Number.NaN;
    if(typeof el.valueAsNumber==='number'&&Number.isFinite(el.valueAsNumber))n=el.valueAsNumber;
    else if(raw!=='')n=Number(raw);
    if(raw===''||!Number.isFinite(n)||!Number.isInteger(n)){
      showToast(T('time_control_invalid'));
      try{el.focus();}catch(e){}
      return false;
    }
    if(n<spec.min||n>spec.max){
      showToast(T(spec.rangeKey));
      try{el.focus();}catch(e){}
      return false;
    }
    dlgTimeControl[spec.key]=n*spec.mult;
  }
  return true;
}
let _spidEditing=false;
let _spidInvalidToastShown=false;
function _spidResetInvalidToast(){_spidInvalidToastShown=false;}
let _heartbeatIntervalId=null; // Interval ID for engine heartbeat monitor
let _heartbeatRunning=false; // Flag for engine heartbeat monitor state
// Dialog state
// v1.2.4 round-85 (PR #64 review + SonarCloud S2703) + round-85 review-2
//   (S3504): `let` (back from the var interlude — see the hint/UI note
//   above) and `_monoNow()` (was `Date.now()`) — the move-execution site in
//   ui-interactions.js resets this with _monoNow(); a Date.now()
//   initialization gave the first move of a game a huge NEGATIVE elapsed
//   time (monotonic minus wall-clock epoch). _monoNow is a function
//   declaration in game-logic.js (first module) — hoisted across the whole
//   concatenated script, so calling it during ui.js's top-level evaluation
//   is safe.
let _turnStartTime=_monoNow(),dlgPlayerColor='white',dlgOpeningId=null,
    dlgBookMoves=false;
// v1.2.4 round-85 review-2 (SonarCloud S2703): cross-module writes (the
//   move-execution site in ui-interactions.js) go through this accessor;
//   reads stay bare (see the hint/UI note above for the full rationale).
function setTurnStartTime(v){_turnStartTime=v;}
// v1.0.4 NEW: Chess960 (Fischer Random Chess) dialog state
//   dlgChess960      — boolean: is the user starting a Chess960 game?
//   dlgChess960SPID  — integer 0..959: the user-selected SP-ID, or -1 for random
//   gameVariant      — 'chess960' or null: tracks the current game's variant for PGN export
//   gameSPID         — the actual SP-ID of the current game (set when dlgChess960SPID is -1 → random)
let dlgChess960=false,dlgChess960SPID=-1;
let gameVariant=null,gameSPID=null;

// v1.2.4 round-103 (T-13): cross-module write accessors for the PGN-import
//   rollback manifest. round-100 (T-32) drove snapshot+restore from ONE
//   manifest, but its setters used bare cross-module assignment - SonarJS
//   S2703 reads that per-file as an implicit global. round-85/93 established
//   "single let + accessor" for cross-module writes; the manifest now follows
//   it. NO duplicate let is introduced: the declaration stays in this module
//   and only the write is re-routed.
function setGameSPID(v){gameSPID=v;}
function setGameVariant(v){gameVariant=v;}
// v1.0.4 EXPANSION (this round): Time Control state
//   dlgTimeControl      — object describing the chosen time control (null = untimed)
//                          {type:'off'|'sudden'|'fischer'|'bronstein'|'usdelay', baseSec, incrementSec, delaySec}
//   gameClocks          — {white:{remainingSec, lastMoveTimestamp}, black:{...}}
//                          null when game is untimed
//   gameClockTimerId    — interval ID for the per-second clock display refresh
//   gameClockExpired    — 'white' | 'black' | null  (which side flagged out)
let dlgTimeControl={type:'off',baseSec:300,incrementSec:3,delaySec:3};
// v1.2.4 round-124 (P14): a setup commit only fixes the position. While this
//   flag is set no clock may be created and no engine/AI move dispatched — the
//   game starts only after the explicit choice in _askSetupGameStart().
let _setupStartPending=false;
function setSetupStartPending(v){_setupStartPending=!!v;}
function isSetupStartPending(){return _setupStartPending;}
function setDlgTimeControl(v){dlgTimeControl=v;}
let gameClocks=null;

// v1.2.4 round-103 (T-13): cross-module write accessors for the PGN-import
//   rollback manifest. round-100 (T-32) drove snapshot+restore from ONE
//   manifest, but its setters used bare cross-module assignment - SonarJS
//   S2703 reads that per-file as an implicit global. round-85/93 established
//   "single let + accessor" for cross-module writes; the manifest now follows
//   it. NO duplicate let is introduced: the declaration stays in this module
//   and only the write is re-routed.
function setGameClocks(v){gameClocks=v;}
let gameClockTimerId=null;
// v1.2.4 round-104 (T-10..14): cross-module write accessors. SonarJS S2703 flags bare
//   cross-module assignment as an implicit global; round-85/93 established
//   "single let + accessor". NO duplicate let — the declaration stays here.
function setGameClockTimerId(v){gameClockTimerId=v;}
let gameClockExpired=null;

// v1.2.4 round-103 (T-13): cross-module write accessors for the PGN-import
//   rollback manifest. round-100 (T-32) drove snapshot+restore from ONE
//   manifest, but its setters used bare cross-module assignment - SonarJS
//   S2703 reads that per-file as an implicit global. round-85/93 established
//   "single let + accessor" for cross-module writes; the manifest now follows
//   it. NO duplicate let is introduced: the declaration stays in this module
//   and only the write is re-routed.
function setGameClockExpired(v){gameClockExpired=v;}
let reviewMode=false,reviewStep=0,reviewStates=[],reviewCritical=[];

// v1.2.4 round-103 (T-13): cross-module write accessors for the PGN-import
//   rollback manifest. round-100 (T-32) drove snapshot+restore from ONE
//   manifest, but its setters used bare cross-module assignment - SonarJS
//   S2703 reads that per-file as an implicit global. round-85/93 established
//   "single let + accessor" for cross-module writes; the manifest now follows
//   it. NO duplicate let is introduced: the declaration stays in this module
//   and only the write is re-routed.
function setReviewCritical(v){reviewCritical=v;}
function setReviewMode(v){reviewMode=v;}
function setReviewStates(v){reviewStates=v;}
function setReviewStep(v){reviewStep=v;}
// v1.0.3-p6: track the last reviewStep we scrolled into view, so scrollIntoView
// only fires when the user navigates to a DIFFERENT step — not on every render
// (which would yank the move list back to the active move and prevent the user
// from scrolling the move list independently).
let _lastReviewStepScrolled=-2;
let _reviewAnalyzeAllActive=false; // Flag for reviewAnalyzeAll batch analysis
// v1.1.2 Phase 68 (Issue 30 P2): Priority queue for long-press-to-prioritize
//   during analyze-all. When the user long-presses an uncached move while a
//   batch is running, the step index is pushed here. The batch's advance
//   function checks this queue BEFORE continuing the normal sequence and
//   evaluates the prioritized step first. Entries are deduplicated (a second
//   long-press on an already-queued step is a no-op). The queue is cleared on
//   batch completion, batch cancel (exitReview/new game), and engine restart.
let _reviewAnalyzePriorityQueue=[];
// v1.1.0 Phase 54 rev14: _lastRenderReviewStep removed (dead code after virtual
//   list disabled). Was used to detect reviewStep changes for window recompute.
// v1.0.8 PHASE 18 Task 2 (HISTORICAL — the state object this introduces was
//   deleted in v1.2.3 round-48, RED-7; analysis kept as design rationale):
//   Virtual list state for the review move list.
// When a game has more than RV_VIRTUAL_THRESHOLD moves, only the visible
// window (plus RV_OVERSCAN rows above/below) is rendered as DOM nodes; the
// rest are represented by two tall placeholder <div>s (top spacer + bottom
// spacer) so the scrollbar still reflects the full content height and the
// user can scroll naturally.
//
// FIRST-PRINCIPLES ANALYSIS:
//   - The existing render pipeline builds a single HTML string and assigns to
//     app.innerHTML, which recreates the entire DOM. For a 200-move game this
//     is ~400 DOM nodes for the move list alone, rebuilt on every render().
//   - The cost scales with O(total moves), not O(visible moves), so long
//     games (analyzed endgames, 200+ moves) feel sluggish during navigation.
//   - A virtual list reduces the move-list DOM cost to O(visible + overscan),
//     decoupling render cost from game length.
//   - Threshold 80 is conservative — short games never pay the virtual-list
//     overhead (window math + scroll listener + spacer measurement); long
//     games get the full benefit.
//   - avgRowH is INITIALLY estimated at 44px (typical .rmv-block height
//     without variations). After the first virtual render, we measure the
//     actual height of the first few rendered rows and update avgRowH. This
//     makes the spacer heights accurate even when variations (🌿) expand
//     rows to 2-3x normal height.
//   - The scroll listener is passive — it does NOT call preventDefault or
//     stopPropagation, so it cannot break the existing scroll-restore
//     mechanism (_savedContainerScrolls). It only schedules a debounced
//     _refreshReviewMovesOnly() that swaps .review-moves innerHTML.
//   - _refreshReviewMovesOnly ONLY replaces .review-moves innerHTML, NOT
//     app.innerHTML — so the board, eval bar, chart, nav buttons, and dialog
//     state are all preserved. The scroll position is captured BEFORE the
//     swap and restored AFTER, so the user sees no jump.
// v1.1.0 Phase 54 rev14: DISABLED the virtual list entirely.
//   The virtual list (windowed rendering with spacers) caused numerous bugs:
//   - Can't scroll past ~40 moves (window computation with inaccurate avgRowH)
//   - Fast nav-button clicks cause pull-back (throttled render + window recompute)
//   - Selection state lost (active move outside virtual window)
//   - >90 steps revert (window recompute discarding scroll-based window)
//   - Periodic pull-back from _refreshReviewMovesOnly innerHTML rebuilds
//   First-principles analysis: the virtual list optimizes for >80 moves, but
//   a typical chess game has 40-80 moves (20-40 pairs). Even a 200-move game
//   renders fine as a full list — each row is a simple <div> with text, and
//   modern WebView handles 200 DOM nodes trivially. The complexity of virtual
//   list (window tracking, spacer heights, scroll-driven refresh, measurement
//   rAF, suppression guards) far outweighs the negligible performance gain.
//   Setting threshold to Infinity disables virtual list for ALL games —
//   eliminating ALL virtual-list-related bugs at once.
const RV_VIRTUAL_THRESHOLD=Infinity;   // v1.1.0 rev14: disabled — render full list always
// v1.2.3 round-48 (RED-7): _rvVirtualState and _rvScrollRefreshTimer DELETED.
//   SENTINEL — do NOT reintroduce the per-session/per-render bookkeeping
//   without re-enabling the pipeline: with the threshold pinned to Infinity
//   the virtual list can never engage, so the bookkeeping (5 reset call sites
//   + a window recompute in every review render) was pure dead work. The
//   constant and the design analysis above are retained as documentation of
//   why the pipeline is disabled and what re-enabling it would require.
// Track the game-over status key so we can re-localize gameOver on language switch.
// Toggle for global eval trend display in review mode.
// When true: shows the entire game's eval trend uniformly aligned with the progress bar.
// When false: shows only evaluated positions (sparse, with gaps).
let _reviewEvalGlobal=true;
// Snapshot of game state before entering review mode.
// Used by exitReview() to restore the exact position the player was at,
// instead of reverting to the initial position (reviewBaseState).
let _preReviewSnapshot=null;

// v1.2.4 round-103 (T-13): cross-module write accessors for the PGN-import
//   rollback manifest. round-100 (T-32) drove snapshot+restore from ONE
//   manifest, but its setters used bare cross-module assignment - SonarJS
//   S2703 reads that per-file as an implicit global. round-85/93 established
//   "single let + accessor" for cross-module writes; the manifest now follows
//   it. NO duplicate let is introduced: the declaration stays in this module
//   and only the write is re-routed.
function setPreReviewSnapshot(v){_preReviewSnapshot=v;}
let useBookMoves=false; // ECO BookMove: off by default, player opts in via New Game dialog
let _ecoEnabled=true; // ECO opening recognition enabled — only true for free/ECO-selected openings
// v1.2.4 round-100 (T-26): the ECO switches — ONE source of truth.
//   Two INDEPENDENT flags used to gate the ECO features:
//     useBookMoves — the PLAYER's opt-in ("use ECO book moves", New Game
//                   dialog). It was read by the AI dispatcher
//                   (game-logic.js _requestStockfishMove).
//     _ecoEnabled — the per-game ECO gate (false in Chess960, after a FEN
//                   import, in setup mode). It was read by the ECO UI
//                   (the opening-info card and the recommendation bar)
//                   and written from three other modules.
//   They were never LINKED, so a FEN import or a setup-mode commit left
//   the AI dispatcher free to apply a STANDARD opening continuation to a
//   position the standard array never produced.
//   This module owns both bindings, and the DECISION "may the AI play an
//   ECO book move in this game?" now has exactly ONE source of truth —
//   isEcoBookAllowed() below, which combines the player's opt-in with the
//   per-game ECO gate. Every other module asks this accessor instead of
//   reading one half of the switch on its own, so the AI and the UI can
//   no longer disagree. No second `let` is introduced: the two existing
//   bindings remain the single owners of their values, and cross-module
//   WRITES go through the setters below (project convention).
function getUseBookMoves(){return useBookMoves;}
function setUseBookMoves(v){useBookMoves=!!v;}
function getEcoEnabled(){return _ecoEnabled;}
function setEcoEnabled(v){_ecoEnabled=!!v;}
function isEcoBookAllowed(){return !!(useBookMoves&&_ecoEnabled);}

// ===================== CAPTURED PIECES DISPLAY =====================
/**
 * Compute captured pieces for a given color.
 *
 * v1.0.4 FIX (this round): The previous implementation compared the current
 * board piece counts against the standard starting counts. This was WRONG in
 * two scenarios involving pawn promotion:
 *
 *   1. Pawn promotes to Queen: board shows 2Q + 7P (started 1Q + 8P).
 *      Old code: diff_Q = 1-2 = -1 → 0 captured queens (correct, but
 *      coincidentally); diff_P = 8-7 = 1 → 1 captured pawn (WRONG: the
 *      pawn wasn't captured, it promoted).
 *
 *   2. Pawn promotes to Rook/Knight/Bishop: e.g. promote to Rook → board
 *      shows 3R + 7P. Old code: diff_R = 2-3 = -1 → 0 captured rooks
 *      (coincidentally correct); diff_P = 8-7 = 1 → 1 captured pawn (WRONG).
 *
 *   3. A queen is captured AND a pawn promotes to queen: board shows 1Q + 7P.
 *      Old code: diff_Q = 1-1 = 0 → 0 captured queens (WRONG: 1 queen was
 *      captured, but the promoted pawn masked it); diff_P = 1 → 1 captured
 *      pawn (WRONG: the pawn promoted, wasn't captured).
 *
 * The fix: use moveRecords (which records the ACTUAL captured piece for each
 * move, including the promoted-piece type at the moment of capture) as the
 * source of truth. The board-diff method is retained ONLY as a fallback for
 * setup-mode / FEN-imported positions where no moveRecords exist.
 *
 * @param {Array} board — 8x8 board array (used only for fallback)
 * @param {string} color — color of the captured pieces to return
 * @param {Array} [moveRecordsArg] — optional moveRecords array; if present,
 *        used as the authoritative source (handles promotion correctly).
 * @returns {Array} piece type strings in order: queen, rook, bishop, knight, pawn
 */
function getCapturedPieces(board, color, moveRecordsArg) {
  // v1.0.4 FIX: prefer moveRecords-based accounting when available.
  // moveRecords[i].captured is the actual piece object {type, color} that was
  // captured on move i (or undefined if no capture). This correctly handles:
  //   - pawn promotion (the captured piece is whatever was on the destination,
  //     which may be a promoted queen/rook/etc.)
  //   - en passant (captured is the enemy pawn)
  //   - no-capture moves (captured is undefined, skipped)
  // The color parameter is the color of the pieces we want to DISPLAY as
  // captured — i.e., the OPPONENT of the side whose bar we're rendering.
  // moveRecords[i].captured.color tells us which side lost the piece.
  if (moveRecordsArg && Array.isArray(moveRecordsArg) && moveRecordsArg.length > 0) {
    // v1.2.3 round-48 (PERF-3a): cache the scan result keyed by (moveRecords
    //   array identity, length, color). render() triggers this twice per pass
    //   (once each from _renderAIBar/_renderPlayerBar via capturedPiecesHtml)
    //   and every call used to re-scan the whole move list. The cache lives on
    //   the function object (no new top-level identifier in the concatenated
    //   global scope) and self-invalidates: a move/undo changes length; a
    //   rebuild (new game / FEN/PGN import / setup / review snapshot restore)
    //   replaces the array (identity). moveRecords entries are never mutated
    //   in place (verified by grep — `captured` is only set in literals).
    let _cc=getCapturedPieces._capCache;
    if(!_cc||_cc.arr!==moveRecordsArg||_cc.len!==moveRecordsArg.length){
      _cc={arr:moveRecordsArg,len:moveRecordsArg.length,white:null,black:null};
      getCapturedPieces._capCache=_cc;
    }
    const _cachedRes=(color==='white')?_cc.white:(color==='black'?_cc.black:null);
    if(_cachedRes)return _cachedRes;
    const order = ['queen','rook','bishop','knight','pawn'];
    const counts = { queen:0, rook:0, bishop:0, knight:0, pawn:0 };
    for (let i = 0; i < moveRecordsArg.length; i++) {
      const mr = moveRecordsArg[i];
      if (!mr || !mr.captured) continue;
      // mr.captured is {type, color} — verify color matches the requested color
      if (mr.captured.color !== color) continue;
      const t = mr.captured.type;
      if (t && counts[t] !== undefined) counts[t]++;
    }
    // Build captured list in canonical order
    const result = [];
    for (const t of order) {
      for (let i = 0; i < counts[t]; i++) result.push(t);
    }
    if(color==='white')_cc.white=result;else if(color==='black')_cc.black=result;
    return result;
  }
  // v1.0.8 PHASE 38: When there are no moveRecords (setup mode / FEN import /
  //   PGN import initial position), we CANNOT know which pieces were "captured"
  //   vs "never placed" — the board-diff method assumed standard starting counts
  //   (1Q, 2R, 2B, 2N, 8P) which is wrong for custom positions. For example,
  //   a FEN with only K+Q vs K would show "captured: 1Q, 2R, 2B, 2N, 8P" which
  //   is misleading. Return empty — no captures to display when there's no
  //   move history.
  return [];
}

/**
 * Render captured pieces HTML for a player bar.
 * Uses the same color/stroke/glow style as the ♔/♚ icon in the bar header.
 * Pieces are rendered at the same font-size as .pico (1.4rem desktop).
 * Left-aligned on first row; other bar info wraps below.
 *
 * v1.0.4 FIX (this round): now passes moveRecords to getCapturedPieces() so
 * pawn promotions are handled correctly (the captured list reflects ACTUAL
 * captures, not board-diff inferences).
 *
 * v1.0.4 Rev37: AI opponent bar captured pieces split into two rows when
 * count > 7. Pieces 1-7 on the first captured row; pieces 8+ on a second
 * captured row (which becomes line 3 of the AI bar, left-aligned). The
 * player bar keeps the original single-row wrap behavior (unchanged).
 * The `splitAt` parameter controls the split point (0 = no split).
 *
 * v1.2.4 round-108 (C-02): the `playerColor` parameter is removed — it had zero
 * references in the body, yet both callers passed it. An unused parameter makes
 * callers believe the value matters; the perspective is expressed by `pieceColor`
 * alone. Both call sites updated accordingly.
 */
function capturedPiecesHtml(board, pieceColor, splitAt) {
  // v1.0.4 FIX: pass moveRecords (global) as the authoritative source
  const captured = getCapturedPieces(board, pieceColor, (moveRecords !== undefined) ? moveRecords : null);
  if (!captured.length) return '';
  // Style: same color scheme as the king icon in the bar
  const isW = pieceColor === 'white';
  const symStyle = isW
    ? 'color:#E8E8F0;-webkit-text-stroke:.3px rgba(30,15,0,.85);text-shadow:0 0 .8px rgba(30,15,0,.55)'
    : 'color:#1A1A2E;-webkit-text-stroke:.3px rgba(255,230,150,.85);text-shadow:0 0 .8px rgba(255,230,150,.55)';

  // v1.0.4 Rev37: If splitAt > 0 and captured count exceeds splitAt, render
  // two separate flex rows. The first row contains pieces 1..splitAt; the
  // second row contains pieces splitAt+1..end. Each row is a separate div
  // so the AI bar layout can place search/ponder info on the same lines
  // (right-aligned) via the parent flex container.
  if (splitAt > 0 && captured.length > splitAt) {
    let html = '<div style="display:flex;flex-wrap:wrap;align-items:center;gap:1px;padding-top:2px;line-height:1">';
    for (let i = 0; i < splitAt; i++) {
      html += '<span style="font-size:.85rem;font-family:\'DejaVu Sans\',\'Noto Sans\',\'Segoe UI Symbol\',sans-serif;font-variant-emoji:text;' + symStyle + '">' + SYM[pieceColor][captured[i]] + '</span>';
    }
    html += '</div>';
    // Second row: pieces 8+ (left-aligned, will be on line 3 of AI bar)
    // v1.0.4 Rev39 FIX: was width:100% + flex:0 0 auto — caused overflow div to
    // take ALL width, pushing #ai-ponder-info off-screen.
    // v1.0.4 Rev40 FIX: was flex-wrap:wrap — caused pieces to stack VERTICALLY.
    // v1.0.4 Rev42 FIX: overflow:hidden was CLIPPING the overflow pieces so they
    // didn't display at all. Removed overflow:hidden from this div — the parent
    // line-3 container handles clipping. Also removed flex:0 1 auto (which caused
    // shrink-to-fit that could make pieces invisible when space was tight).
    // Now using flex:0 0 auto (natural width, no shrink) so all pieces display.
    // The parent container's overflow:hidden clips anything truly exceeding the
    // bar width, but the pieces themselves are never hidden by their own div.
    html += '<div id="ai-cap-overflow" style="display:flex;flex-wrap:nowrap;align-items:center;gap:1px;padding-top:1px;line-height:1;flex:0 0 auto">';
    for (let i = splitAt; i < captured.length; i++) {
      html += '<span style="font-size:.85rem;font-family:\'DejaVu Sans\',\'Noto Sans\',\'Segoe UI Symbol\',sans-serif;font-variant-emoji:text;' + symStyle + '">' + SYM[pieceColor][captured[i]] + '</span>';
    }
    html += '</div>';
    return html;
  }

  // Default: single flex-wrap row (player bar, or AI bar with ≤7 pieces)
  // v1.0.4 Rev41: font-size reduced from 1.1rem to 0.85rem to match AI bar
  // overflow pieces font-size (Rev40), keeping both bars visually consistent.
  let html = '<div style="display:flex;flex-wrap:wrap;align-items:center;gap:1px;padding-top:2px;line-height:1">';
  for (const t of captured) {
    html += '<span style="font-size:.85rem;font-family:\'DejaVu Sans\',\'Noto Sans\',\'Segoe UI Symbol\',sans-serif;font-variant-emoji:text;' + symStyle + '">' + SYM[pieceColor][t] + '</span>';
  }
  html += '</div>';
  return html;
}

// ===================== RENDER =====================
/**
 * Render the full application UI. Triggers renderInternal() with throttling.
 * Multiple rapid calls are coalesced via requestAnimationFrame.
 * @side-effect Rebuilds the entire app DOM
 */
// v1.0.8 PHASE 22: Header king icon — switches ♔ (dark mode) / ♚ (light mode).
// _isLightMode() is defined in ai-bridge.js (loaded before ui.js); reuse it
// to avoid duplicate definitions. The piece styling matches the on-board
// pieces exactly (same color, stroke, glow). The icon is wrapped in a gold
// gradient border (unchanged in both modes) — only the king symbol and its
// piece styling change with the theme.
// _KING_PIECE_STYLE lives in game-logic.js (shared constants region, first
// module in the bundle) since round-60 — see F-1: when it was declared here
// (last module), ai-bridge.js's top-level _showLoadingOverlay() hit the TDZ
// and silently fell back to an inline copy on every app start.
function _hdrKingIconHTML(){
  // Gold gradient border + piece-styled king. Same border in both modes; only
  // the king symbol + piece color/stroke/glow differ.
  const borderStyle='border:3px solid transparent;border-image:linear-gradient(145deg,#8b6914,#d4a017,#ffd700,#fff8dc,#ffd700,#d4a017,#8b6914) 1;padding:3px 6px;background:linear-gradient(145deg,rgba(139,105,20,.18),rgba(255,215,0,.08),rgba(139,105,20,.18));box-shadow:0 0 6px rgba(212,160,23,.35),0 0 12px rgba(255,215,0,.12),inset 0 0 3px rgba(255,215,0,.1),inset 0 1px 0 rgba(255,248,220,.15);position:relative';
  // Dark mode → white king ♔; Light mode → black king ♚
  const color=_isLightMode()?'black':'white';
  return _kingGlyphHTML(color,'1.3',borderStyle);
}
// v1.0.4 ROUND-5 REV12: Unified render throttle — 8ms (120fps cap), single
// renderInternal per frame (removed the double-renderInternal that caused
// the scroll-to-top bug). The previous code called renderInternal() TWICE
// in the same rAF callback when _reqAtTick>lastRenderTime — the second
// call's save phase read scrollTop=0 from the just-rebuilt DOM.
function render(){
  if(renderPending){return;}
  // v1.0.8 PHASE 22: throttle render while piece-move animation is in
  //   progress (Web Animations API overlay is on screen). Landing anim is
  //   no longer a separate phase — the overlay covers the destination
  //   square until animateMove's _finishAnim removes it.
  // v1.1.0 Phase 54: Added _animRetryCount guard (max 10 retries = 2s) to
  //   prevent infinite loop if animationInProgress gets stuck true.
  if(animationInProgress){
    // v1.2.3 round-48 (RED-8): removed the inner `if(!renderPending)` wrapper —
    //   it was always true here (the early return at the top of render()
    //   guarantees renderPending===false on this path). Body kept verbatim.
    _animRetryCount=(_animRetryCount||0)+1;
    if(_animRetryCount>10){
      // Stuck — force-clear and render immediately
      animationInProgress=false;_animRetryCount=0;
      lastRenderTime=Date.now();
      renderInternal();
      return;
    }
    renderPending=true;
    // v1.2.3 round-18 (bug fix): do NOT reset _animRetryCount here — the
    //   reset made the counter oscillate 0→1 so the ">10 retries →
    //   force-clear stuck animationInProgress" guard above could never
    //   fire (dead code, infinite 200ms spin instead of 2s self-heal).
    //   The healthy-path reset at the non-animating branch below suffices.
    // v1.2.3 round-48 (ROB-4a): store the timeout id on window (no new
    //   top-level let/const in the concatenated global scope) so
    //   _cleanupEventListeners() can cancel it on teardown.
    window._animRetryTimerId=setTimeout(()=>{window._animRetryTimerId=null;renderPending=false;lastRenderTime=Date.now();render();},200);
    return;
  }
  _animRetryCount=0;
  const now=Date.now();
  if(now-lastRenderTime<8){
    renderPending=true;
    renderTimerId=requestAnimationFrame(()=>{
      renderPending=false;renderTimerId=null;
      lastRenderTime=Date.now();
      // v1.0.4 REV12: Only call renderInternal() ONCE per frame.
      // The previous "if(_reqAtTick>lastRenderTime){renderInternal()}" double-call
      // was the root cause of the recurring scroll-to-top bug.
      renderInternal();
    });
    return;
  }
  lastRenderTime=now;
  renderInternal();
}

/**
 * v1.2.0 Phase 82: Render all modal dialogs as a single group.
 *
 * Extracted from renderInternal() to reduce God Function size. Each dialog is
 * triggered by an independent boolean flag and produces self-contained HTML
 * overlay markup appended to the `h` string. All dialogs use global state only
 * (no local variables from renderInternal's main body), making this extraction
 * safe and reversible.
 *
 * Dialogs rendered (in order):
 *   - showNewGameDialog: New game settings (color, Chess960, time control, openings)
 *   - showEngineConfig: Engine configuration (delegates to renderEngineConfig)
 *   - showResignConfirm: Resignation confirmation
 *   - showAboutPage: About / license information
 *   - showImportDialog: FEN/PGN import options
 *   - pendingPromotion: Pawn promotion piece selector
 *   - showSavePGNPrompt: Save PGN before clearing move records
 *   - showPGNCacheManager: PGN cache manager (delegates to _renderPGNCacheManager)
 *
 * @param {string} h - Current HTML string
 * @returns {string} h with dialog HTML appended
 */
/**
 * v1.2.1 round-14 (S3776): Render the New Game dialog.
 *
 * Extracted from _renderDialogs() to reduce its cognitive complexity (was CC=71).
 * This is the largest dialog (~118 lines) and the primary source of complexity
 * due to the Chess960-vs-Classic-Openings if/else, the time-control conditional
 * inputs, and the mutual-exclusivity gray-out logic.
 *
 * @param {string} h - Current HTML string
 * @returns {string} h with New Game dialog HTML appended
 */
function _renderNewGameDialog(h){
h+=`<div class="dov" role="dialog" aria-modal="true" aria-label="${T('new_game_settings')}" onclick="if(event.target===this){showNewGameDialog=false;render()}"><div class="dlg"><h2>⚔️ ${T('new_game_settings')}</h2><div class="dlg-content">`;
h+=`<div class="dlg-sec"><h3>${T('play_color')}</h3><div class="clr-row"><button type="button" class="clr-btn${dlgPlayerColor==='white'?' act':''}" aria-pressed="${dlgPlayerColor==='white'?'true':'false'}" data-a11y-key="newgame:color_white" onclick="dlgPlayerColor='white';render()"><span aria-hidden="true" style="color:var(--king-w-color,#E8E8F0);-webkit-text-stroke:.3px rgba(30,15,0,.85);text-shadow:var(--king-w-shadow,0 0 .8px rgba(30,15,0,.55));font-family:&#x27;DejaVu Sans&#x27;,&#x27;Noto Sans&#x27;,&#x27;Segoe UI Symbol&#x27;,sans-serif;font-variant-emoji:text;font-size:1.6rem">♔&#xFE0E;</span>${T('white_first')}</button><button type="button" class="clr-btn${dlgPlayerColor==='black'?' act':''}" aria-pressed="${dlgPlayerColor==='black'?'true':'false'}" data-a11y-key="newgame:color_black" onclick="dlgPlayerColor='black';render()"><span aria-hidden="true" style="color:var(--king-b-color,#1A1A2E);background:var(--king-b-bg,transparent);padding:var(--king-b-pad,0);border-radius:var(--king-b-radius,0);-webkit-text-stroke:.3px rgba(255,230,150,.85);text-shadow:var(--king-b-shadow,none);font-family:&#x27;DejaVu Sans&#x27;,&#x27;Noto Sans&#x27;,&#x27;Segoe UI Symbol&#x27;,sans-serif;font-variant-emoji:text;font-size:1.6rem">♚&#xFE0E;</span>${T('black_second')}</button></div></div>`;
const _ch960Grayed=dlgBookMoves;
// v1.2.4 round-108 (7.4): javascript:S4624 — the nested template literals are
//   lifted into named consts so the outer literal holds only ${var} references.
//   Output is byte-identical; this is the shape the rule asks for.
const _ch960Onclick=_ch960Grayed?'':`dlgChess960=!dlgChess960;HapticManager.fire(dlgChess960?'TOGGLE_ON':'TOGGLE_OFF');if(dlgChess960){dlgOpeningId=null;}render()`;
const _ch960GrayStyle=_ch960Grayed?'opacity:.4;pointer-events:none':'';
const _ch960GrayNote=_ch960Grayed?`<div style="font-size:.7rem;color:var(--red);margin-top:-4px;margin-bottom:6px">${T('gray_disabled_by_eco_book')}</div>`:'';
h+=`<div class="dlg-sec"><h3>${T('chess960_label')}</h3><div class="toggle" role="switch" tabindex="0" aria-checked="${dlgChess960?'true':'false'}" aria-label="${T('chess960_enable')}" data-a11y-key="toggle:newgame_chess960" onclick="${_ch960Onclick}" style="margin-bottom:10px;${_ch960GrayStyle}"><span>${T('chess960_enable')}</span><div class="toggle-sw${dlgChess960?' on':''}"></div></div>${_ch960GrayNote}</div>`;
h+=`<div class="dlg-sec"><h3>${T('time_control_label')}</h3>`;
h+=`<select id="timeControlType" aria-label="${T('time_control_label')}" style="width:100%;padding:8px 12px;border-radius:10px;border:1px solid var(--border);background:var(--card);color:var(--text);font-size:.85rem;cursor:pointer;margin-bottom:10px" onchange="HapticManager.fire('BUTTON_PRESS');dlgTimeControl.type=this.value;render()">`;
const _tcTypes=[['off','time_control_off'],['sudden','time_control_sudden'],['fischer','time_control_fischer'],['bronstein','time_control_bronstein'],['usdelay','time_control_usdelay']];
for(const [v,key] of _tcTypes){
  h+=`<option value="${v}"${dlgTimeControl.type===v?' selected':''}>${T(key)}</option>`;
}
h+=`</select>`;
if(dlgTimeControl.type!=='off'){
  h+=`<div class="portrait-stack" style="display:flex;align-items:center;gap:8px;margin-bottom:8px"><label for="tcBaseInput" style="font-size:.78rem;color:var(--muted);flex:1">${T('time_control_base_min')}</label><input type="number" id="tcBaseInput" inputmode="numeric" autocomplete="off" aria-label="${T('time_control_base_min')}" min="1" max="600" value="${Math.round((dlgTimeControl.baseSec||300)/60)}" style="width:80px;padding:4px 8px;border-radius:6px;border:1px solid var(--border);background:var(--card);color:var(--text);font-size:.85rem;text-align:center" oninput="_tcFieldHandle(this,'base',false)" onchange="_tcFieldHandle(this,'base',true)" onblur="_tcFieldHandle(this,'base',true)"></div>`;
  if(dlgTimeControl.type==='fischer'){
    h+=`<div class="portrait-stack" style="display:flex;align-items:center;gap:8px;margin-bottom:8px"><label for="tcIncInput" style="font-size:.78rem;color:var(--muted);flex:1">${T('time_control_inc_sec')}</label><input type="number" id="tcIncInput" inputmode="numeric" autocomplete="off" aria-label="${T('time_control_inc_sec')}" min="0" max="60" value="${dlgTimeControl.incrementSec||0}" style="width:80px;padding:4px 8px;border-radius:6px;border:1px solid var(--border);background:var(--card);color:var(--text);font-size:.85rem;text-align:center" oninput="_tcFieldHandle(this,'inc',false)" onchange="_tcFieldHandle(this,'inc',true)" onblur="_tcFieldHandle(this,'inc',true)"></div>`;
  }
  if(dlgTimeControl.type==='bronstein'||dlgTimeControl.type==='usdelay'){
    h+=`<div class="portrait-stack" style="display:flex;align-items:center;gap:8px;margin-bottom:8px"><label for="tcDelayInput" style="font-size:.78rem;color:var(--muted);flex:1">${T('time_control_delay_sec')}</label><input type="number" id="tcDelayInput" inputmode="numeric" autocomplete="off" aria-label="${T('time_control_delay_sec')}" min="0" max="60" value="${dlgTimeControl.delaySec||0}" style="width:80px;padding:4px 8px;border-radius:6px;border:1px solid var(--border);background:var(--card);color:var(--text);font-size:.85rem;text-align:center" oninput="_tcFieldHandle(this,'delay',false)" onchange="_tcFieldHandle(this,'delay',true)" onblur="_tcFieldHandle(this,'delay',true)"></div>`;
  }
}
h+=`<div style="font-size:.7rem;color:var(--muted);margin-top:4px">${T('time_control_note')}</div>`;
h+=`</div>`;
const _ecoGrayed=dlgChess960;
// v1.2.4 round-106 (T-01): the AI-book section used to close its .dlg-sec BEFORE
//   emitting the eco_book_desc note and then closed ONCE MORE, which over-closed
//   .dlg-content -- .dlg-btns (below) escaped .dlg and became its flex SIBLING
//   inside .dov. On a tablet that put Cancel/Start BESIDE the card instead of
//   inside it, pushed the card off-centre, and in portrait squeezed the desc
//   line into a horizontally sliced sliver (Redmi K Pad, 2026-12-04). The stray
//   closing tag is gone: the note now sits inside .dlg-sec and the section closes once.
// round-108 (7.4): S4624 — same lift as the Chess960 toggle above.
const _ecoBookOnclick=_ecoGrayed?'':`dlgBookMoves=!dlgBookMoves;HapticManager.fire(dlgBookMoves?'TOGGLE_ON':'TOGGLE_OFF');render()`;
const _ecoGrayStyle=_ecoGrayed?'opacity:.4;pointer-events:none':'';
const _ecoGrayNote=_ecoGrayed?`<div style="font-size:.7rem;color:var(--red);margin-top:-4px;margin-bottom:6px">${T('gray_disabled_by_chess960')}</div>`:'';
h+=`<div class="dlg-sec"><h3>${T('ai_book')}</h3><div class="toggle" role="switch" tabindex="0" aria-checked="${dlgBookMoves?'true':'false'}" aria-label="${T('book_moves')}" data-a11y-key="toggle:newgame_book" onclick="${_ecoBookOnclick}" style="margin-bottom:10px;${_ecoGrayStyle}"><span>${T('book_moves')}</span><div class="toggle-sw${dlgBookMoves?' on':''}"></div></div>${_ecoGrayNote}<div style="font-size:.72rem;color:var(--muted);margin-bottom:10px">${T('eco_book_desc')}</div></div>`;
if(dlgChess960&&!dlgBookMoves){
  h=_renderChess960Settings(h);
}else{
  h=_renderClassicOpeningsList(h);
}
h+=`</div>`; // close .dlg-content
h+=`<div class="dlg-btns"><button type="button" class="btn btn-s" onclick="showNewGameDialog=false;dlgOpeningId=null;render()">${T('cancel')}</button><button type="button" class="btn btn-p" onclick="startGame()">${T('start_game_pawn')}</button></div>`;
h+=`</div></div>`;
return h;
}

/**
 * v1.2.1 round-14 (S3776): Render Chess960 SP-ID settings section (inside New Game dialog).
 * Extracted from _renderNewGameDialog to further reduce cognitive complexity.
 */
function _spidPreviewHtml(spid){
  const backRank=spidToBackRank(spid);
  const pieceSym={rook:'♖',knight:'♘',bishop:'♗',queen:'♕',king:'♔'};
  const pieceStyle="color:#E8E8F0;-webkit-text-stroke:.3px rgba(30,15,0,.85);text-shadow:0 0 .8px rgba(30,15,0,.55);font-family:'DejaVu Sans','Noto Sans','Segoe UI Symbol',sans-serif;font-variant-emoji:text;font-weight:400";
  let out=`<div style="font-size:.7rem;color:var(--muted);margin-bottom:4px">${T('chess960_preview')} (SP-ID ${spid})</div><div style="display:grid;grid-template-columns:repeat(8,1fr);gap:0;font-size:1.4rem;background:#3a2a1a;padding:4px;border-radius:4px">`;
  for(let c=0;c<8;c++)out+=`<span style="text-align:center;${pieceStyle}">${pieceSym[backRank[c]]||''}</span>`;
  out+=`</div><div style="display:grid;grid-template-columns:repeat(8,1fr);gap:0;font-size:.6rem;color:var(--muted);margin-top:2px">`;
  for(let c=0;c<8;c++)out+=`<span style="text-align:center">${'abcdefgh'[c]}</span>`;
  return out+'</div>';
}
function _spidUpdatePreview(){
  const preview=document.getElementById('spidPreview');
  if(preview)preview.innerHTML=_spidPreviewHtml(dlgChess960SPID>=0?dlgChess960SPID:518);
}
function _spidHandleInput(el){
  _spidEditing=true;
  const raw=String(el.value==null?'':el.value).trim();
  let next=-1;
  if(raw!==''){
    // v1.2.4 round-181 (D06): numeric out-of-range clamps with a toast; non-integer
    // text clears the field with a debounced toast. No re-render here.
    if(!/^-?\d+$/.test(raw)){
      el.value='';
      if(!_spidInvalidToastShown){
        showToast(T('spid_invalid'));
        _spidInvalidToastShown=true;
      }
    }else{
      const n=Number(raw);
      if(Number.isSafeInteger(n)&&n>=0&&n<=959){
        next=n;
        _spidInvalidToastShown=false;
      }else{
        next=Math.max(0,Math.min(959,Number.isFinite(n)?Math.trunc(n):518));
        el.value=String(next);
        showToast(T('spid_out_of_range').replace('{value}',String(next)));
        _spidInvalidToastShown=false;
      }
    }
  }else{
    _spidInvalidToastShown=false;
  }
  dlgChess960SPID=next;
  _spidUpdatePreview();
  // v1.2.4 round-122 (R122-09): 输入编号时同步「随机」按钮的高亮。整页 render 会让
  //   type=number 的光标反转（见上），所以只局部改这个按钮的样式。
  if(typeof document!=='undefined'){
    const _rb=document.getElementById('spidRandomBtn');
    if(_rb)_rb.style.cssText='padding:4px 10px;font-size:.78rem;'+(next<0?'background:var(--accent);color:var(--bg);font-weight:700':'');
  }
}
function _renderChess960Settings(h){
  const curSPID=dlgChess960SPID>=0?dlgChess960SPID:-1;
  const previewSPID=curSPID>=0?curSPID:518;
  h+=`<div class="dlg-sec">`;
  h+=`<div class="portrait-stack" style="display:flex;gap:6px;align-items:center;margin-bottom:8px;flex-wrap:wrap">`;
  h+=`<label for="spidInput" style="font-size:.78rem;color:var(--muted)">${T('chess960_spid')}: </label>`;
  h+=`<button id="spidRandomBtn" class="btn" style="padding:4px 10px;font-size:.78rem;${curSPID===-1?'background:var(--accent);color:var(--bg);font-weight:700':''}" onclick="HapticManager.fire('BUTTON_PRESS');dlgChess960SPID=-1;render()">${T('chess960_random')}</button>`;
  h+=`<div style="display:flex;gap:6px;align-items:center;flex:1;min-width:120px">`;
  h+=`<input id="spidInput" type="number" min="0" max="959" step="1" inputmode="numeric" value="${curSPID>=0?curSPID:''}" placeholder="0-959" style="flex:1;width:80px;min-width:0;padding:4px 8px;border-radius:6px;border:1px solid var(--border);background:var(--card);color:var(--text);font-size:.85rem;text-align:center" oninput="_spidHandleInput(this)" onblur="_spidEditing=false;_spidResetInvalidToast()">`;
  h+=`<button class="btn" aria-label="🎲" style="padding:4px 10px;font-size:.78rem;flex-shrink:0" onclick="HapticManager.fire('BUTTON_PRESS');dlgChess960SPID=secureRandomInt(960);render();">🎲</button>`;
  h+=`</div>`;
  h+=`</div>`;
  h+=`<div id="spidPreview" style="background:var(--card);border:1px solid var(--border);border-radius:6px;padding:6px;margin-bottom:6px">${_spidPreviewHtml(previewSPID)}</div>`;
  h+=`<div style="font-size:.7rem;color:var(--muted);margin-top:4px">${T('chess960_note')}</div>`;
  h+=`</div>`;
  return h;
}

/**
 * v1.2.1 round-14 (S3776): Render Classic Openings list section (inside New Game dialog).
 * Extracted from _renderNewGameDialog to further reduce cognitive complexity.
 */
function _renderClassicOpeningsList(h){
  // round-108 (7.4): S4624 — the per-family <option> map is built first, then
  //   spliced into the outer literal. Byte-identical output.
  const _ecoFamilyOpts=Object.keys(ECO_BY_FAMILY).sort((a,b)=>a.localeCompare(b)).map(f=>`<option value="${f}"${(window.ecoFamilyFilter||'')===f?' selected':''}>${f}</option>`).join('');
  h+=`<div class="dlg-sec"><div class="portrait-stack" style="display:flex;gap:8px;margin-bottom:10px;flex-wrap:wrap"><form onsubmit="event.preventDefault();if(!_ecoComposing){_ecoDoSearch()}" style="flex:1;min-width:160px;display:flex;gap:4px"><input id="ecoSearch" type="text" inputmode="search" aria-label="${T('eco_search_ph')}" placeholder="${T('eco_search_ph')}" style="flex:1;padding:8px 12px;border-radius:10px;border:1px solid var(--border);background:var(--card);color:var(--text);font-size:.85rem;touch-action:manipulation" enterkeyhint="search" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" oninput="if(!_ecoComposing){setEcoQuery(this.value)}" onfocus="_ecoSearchFocused=true;if(_ecoBlurTimer){clearTimeout(_ecoBlurTimer);_ecoBlurTimer=0}" onblur="_ecoBlurTimer=setTimeout(function(){_ecoSearchFocused=false;_ecoBlurTimer=0},200)" oncompositionstart="_ecoComposing=true" oncompositionend="_ecoComposing=false;setEcoQuery(this.value)" onkeydown="if((event.key==='Enter'||event.keyCode===13)&&!event.isComposing&&!_ecoComposing){event.preventDefault();setEcoQuery(this.value);_ecoDoSearch()}" value="${(window.ecoSearchQuery||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":"&#39;"}[c]))}"></form><select id="ecoFamily" aria-label="${T('eco_family_label')}" style="padding:8px 12px;border-radius:10px;border:1px solid var(--border);background:var(--card);color:var(--text);font-size:.85rem;cursor:pointer;flex-shrink:0" onchange="window.ecoFamilyFilter=this.value;ecoShowCount=30;_ecoUpdateResults()"><option value="">${T('all_categories')}</option>${_ecoFamilyOpts}</select></div><div class="op-list"><button class="op-btn${!dlgOpeningId?' act':''}" onclick="dlgOpeningId=null;window.ecoSearchQuery='';window.ecoFamilyFilter='';ecoShowCount=30;_ecoUpdateResults()"><div class="on">${T('free_opening_btn')}</div><div class="os">${T('from_start')}</div></button>`;
  _ensureEcoParsed();ecoDisplayList=ECO_OPENINGS;
  if(window.ecoSearchQuery){const q=window.ecoSearchQuery.trim().toUpperCase();
    // v1.2.4 round-154 (B23): the family goes INTO the search — filtering after its 20-hit
    //   cap dropped every match of a family that ranked below the cap, leaving an empty list.
    ecoDisplayList=searchEco(q,window.ecoFamilyFilter||'');
    // v1.2.4 round-150: the partial update filters by family AFTER the search (AND); the
    //   full render used OR, so any re-render silently dropped the selected family.
    if(window.ecoFamilyFilter)ecoDisplayList=ecoDisplayList.filter(o=>o.family===window.ecoFamilyFilter);}
  else if(window.ecoFamilyFilter){ecoDisplayList=ECO_BY_FAMILY[window.ecoFamilyFilter]||[]}
  for(const o of ecoDisplayList.slice(0,ecoShowCount))h+=`<button class="op-btn${dlgOpeningId===o.id+'|'+o.name?' act':''}" onclick="dlgOpeningId='${_escJs(o.id)}|${_escJs(o.name)}';_ecoUpdateResults()"><div class="on">${_esc(o.id)} ${_esc(o.name)}</div><div class="os">${_esc(o.family)}</div></button>`;
  if(ecoDisplayList.length>ecoShowCount)h+=`<button class="btn btn-d" style="width:100%;margin-top:4px" onclick="ecoShowCount+=30;_ecoUpdateResults()">${T('load_more')} (+${ecoDisplayList.length-ecoShowCount})</button>`;
  h+=`</div></div>`;
  return h;
}

/**
 * v1.2.1 round-14 (S3776): Render the Resign confirmation dialog.
 * Extracted from _renderDialogs() to reduce its cognitive complexity.
 */
/**
 * v1.2.4 round-86 (P0-39): render the FIDE 9.2 / 9.3 draw-claim prompt.
 * Mirrors _renderResignConfirmDialog's structure (same .dov / .dlg / .dlg-btns
 * classes) so the two modals are visually identical. The "Continue Playing"
 * action is also what the Android back button does.
 */
function _renderDrawClaimDialog(h){
  const _msg=_drawClaimPreMove
    ?(_drawClaimStatusKey==='claim_50move'?T('draw_claim_msg_50move_premove'):T('draw_claim_msg_repetition_premove'))
    :(_drawClaimStatusKey==='claim_50move'?T('draw_claim_msg_50move'):T('draw_claim_msg_repetition'));
  h+=`<div class="dov" role="dialog" aria-modal="true" aria-label="${T('draw_claim_title')}" onclick="if(event.target===this){_declineDrawClaim();}"><div class="dlg" style="max-width:380px"><h2>${T('draw_claim_title')}</h2><div class="dlg-sec"><p style="font-size:.9rem;line-height:1.6;color:var(--text)">${_msg}</p></div><div class="dlg-btns"><button type="button" class="btn" onclick="HapticManager.fire(&apos;BUTTON_PRESS&apos;);_declineDrawClaim()" style="flex:1;justify-content:center">${T('draw_claim_continue')}</button><button type="button" class="btn btn-p" onclick="HapticManager.fire(&apos;BUTTON_PRESS&apos;);_acceptDrawClaim()" style="flex:1;justify-content:center">${T('draw_claim_accept')}</button></div></div></div>`;
  return h;
}

/**
 * v1.2.4 round-86 (P0-39): player declined the draw claim — the game continues.
 * The declined position is remembered by hash so the prompt does not reappear
 * for the same position; a DIFFERENT position may raise it again (FIDE 9.2/9.3
 * are still claimable there). The cached status is cleared because
 * gameStatus() would otherwise keep returning the same claim_* key and the
 * prompt would reappear immediately.
 */
// v1.2.4 round-120 (R120-09): FIDE 9.3.1 — the side to move may claim the
//   fifty-move draw BEFORE playing the move that completes the 50 moves.
//   At halfMoveClock 99 the only way to reach 100 is the player's own move, and
//   after that move it is the ENGINE's turn, where round-117 deliberately offers
//   no claim prompt — so without this gate the player never got a chance to
//   claim at all. The prompt is raised from the move funnel BEFORE the move is
//   applied; declining simply consumes the click (the player may then play the
//   same move again, and the declined position is remembered so the prompt does
//   not reappear for it). Automatic endings (75-move / fivefold) and the
//   post-move claim are untouched, and nothing is ever claimed on the engine's
//   behalf: the gate requires the human to be the side to move.
//
//   @param {Object} from - origin square {row,col}
//   @param {Object} to   - destination square {row,col}
//   @returns {boolean} true when the prompt was raised and the move must wait
function _preClaimRepetitionCount(from,to,piece,promotion){
  // v1.2.4 round-121 (R121-01): how many times would the position AFTER this
  //   move have occurred? Counted from the PRE-move repetition map plus one, so
  //   the answer does not depend on whether makeMv() already bumped the cloned
  //   map. A simulation failure returns 0 (no claim) — never a false prompt.
  try{
    if(typeof makeMv!=='function')return 0;
    const ns=makeMv(gameState,{from:from,to:to,piece:piece,promotion:promotion||null});
    if(!ns)return 0;
    if(typeof syncHash==='function')syncHash(ns);
    _drawClaimPreMoveKey=ns.posKey; // v1.2.4 round-122 (R122-10): 供拒绝记录使用
    // v1.2.4 round-124 (B7/N03): an unreplayable history offers no repetition claim.
    if(gameState.repetitionUnknown)return 0;
    const base=(gameState.posCount instanceof Map&&gameState.posCount.get(ns.posKey))||0;
    return base+1;
  }catch(e){console.warn('[UI]',e?.message?e.message:e);return 0;}
}
// v1.2.4 round-123 (R123-13): the wait for the draw-claim prompt is NOT
//   thinking time. In a timed game the chess clock is frozen by
//   _pauseGameClock()/_resumeGameClock(), but an untimed game has no
//   gameClocks at all -- there the whole wait was folded into this turn's
//   elapsed time and exported as an inflated %emt. Stamp the moment the
//   prompt opens and, when it closes, push _turnStartTime forward by the
//   wait. The timed game's clock-freeze path is untouched.
function _claimPromptMarkOpened(){
  if(typeof window!=='undefined')window._claimPromptOpenedAt=_monoNow();
}
// Exclude the prompt wait from the current turn's elapsed time (%emt).
function _claimPromptExcludeWait(){
  if(typeof window==='undefined')return;
  const _opened=window._claimPromptOpenedAt;
  if(!_opened)return;
  window._claimPromptOpenedAt=0;
  const _wait=Math.max(0,_monoNow()-_opened);
  if(_wait>0&&typeof setTurnStartTime==='function')setTurnStartTime(_turnStartTime+_wait);
}
// v1.2.4 round-122 (R122-06): 显示申领提示前先结实行棋方棋钟。暂停提交后若该方余额已归零，
//   走正常超时路径（_onGameClockExpired），不显示申领——否则「申领和棋」会抢在超时之前结束对局。
//   返回 true 表示已超时，调用方不得再显示申领提示。
function _settleClockBeforeClaimPrompt(){
  if(typeof _pauseGameClock==='function'){_pauseGameClock();_drawClaimPausedClock=true;}
  const _turn=(typeof gameState!=='undefined'&&gameState)?gameState.currentTurn:null;
  const _c=(_turn==='white'||_turn==='black')&&typeof gameClocks!=='undefined'&&gameClocks?gameClocks[_turn]:null;
  if(_c&&typeof _c.remainingSec==='number'&&_c.remainingSec<=0){
    if(typeof gameClockExpired!=='undefined'&&!gameClockExpired){
      gameClockExpired=_turn;
      if(typeof _onGameClockExpired==='function')_onGameClockExpired(_turn);
    }
    // v1.2.4 round-136: no prompt opens on this path, so the pause taken above must be released
    //   here — a leftover marker makes the NEXT claim skip the clock settlement (an expired
    //   clock could then be claimed as a draw after an undo).
    if(typeof _resumeGameClock==='function')_resumeGameClock();
    _drawClaimPausedClock=false;
    return true;
  }
  // v1.2.4 round-123 (R123-13): the prompt is about to open -- stamp it so the
  //   wait can be excluded from this turn's elapsed time.
  _claimPromptMarkOpened();
  return false;
}

function _offerPreMoveDrawClaim(from,to,promotion){
  if(gameOver||setupMode||reviewMode)return false;
  // v1.2.4 round-136: one move, one prompt — a second offer for the same move must not replace
  //   the open prompt's state.
  if(showDrawClaimPrompt)return true;
  // v1.2.4 round-124 (B8-01): see _applyGameOver — nothing is claimable before the
  //   explicit start choice.
  if(typeof isSetupStartPending==='function'&&isSetupStartPending())return false;
  if(typeof playerColor==='undefined'||!gameState||gameState.currentTurn!==playerColor)return false;
  const piece=gameState.board[from.row]&&gameState.board[from.row][from.col];
  if(!piece)return false;
  const target=gameState.board[to.row]&&gameState.board[to.row][to.col];
  // v1.2.4 round-121 (R121-01): only an OPPONENT piece is a capture. In
  //   Chess960 a legal castling destination can hold the mover's OWN castling
  //   rook (or the king itself); treating that as a capture silently skipped
  //   the pre-move claim, and after the move it is the engine's turn.
  const _isCapture=!!target&&target.color!==piece.color;
  // FIDE 9.3.1 — the counter must reach 100 through THIS move.
  const _reachesFifty=gameState.halfMoveClock===99&&piece.type!=='pawn'&&!_isCapture
    &&!_isDrawClaimDeclined(gameState.hash,'claim_50move_premove');
  // FIDE 9.2.2 — THIS move must create the third occurrence of a position.
  // v1.2.4 round-122 (R122-10): 拒绝记录与再次弹出判断都按「拟走着法的结果局面」走
  //   （_preClaimRepetitionCount 顺带写入 _drawClaimPreMoveKey），否则同一走棋前局面下
  //   另一个结果局面的合法申领会被一并吞掉。
  _drawClaimPreMoveKey=null;
  const _repCount=_preClaimRepetitionCount(from,to,piece,promotion);
  const _reachesThreefold=_repCount>=3&&_drawClaimPreMoveKey!=null
    &&!_isDrawClaimDeclined(_drawClaimPreMoveKey,'claim_repetition_premove');
  if(!_reachesFifty&&!_reachesThreefold)return false;
  // v1.2.4 round-122 (R122-06): 先结实行棋方棋钟；已归零就走正常超时路径，不显示申领
  if(_settleClockBeforeClaimPrompt())return true;
  showDrawClaimPrompt=true;
  _drawClaimStatusKey=_reachesFifty?'claim_50move':'claim_repetition';
  _drawClaimPreMove=true;
  render();
  return true;
}

function _declineDrawClaim(){
  showDrawClaimPrompt=false;
  // v1.2.4 round-123 (R123-13): exclude the wait for the prompt from this
  //   turn's elapsed time (%emt).
  _claimPromptExcludeWait();
  // v1.2.4 round-120 (R120-09): a PRE-MOVE claim is remembered under its own
  //   reason, so the move can be played right afterwards without the prompt
  //   reappearing while a genuine post-move claim for that position stays
  //   available.
  // v1.2.4 round-121 (R121-01): the pre-move key is derived from the claim
  //   reason, so BOTH pre-move claims (fifty-move / threefold) are remembered
  //   under their own reason without suppressing a post-move claim.
  // v1.2.4 round-122 (R122-10): 走棋前的三次重复按结果局面记录，其余情况仍按当前局面
  // v1.2.4 round-124 (B5-04): a POST-move claim is looked up by gameStatus()
  //   under the position key (game-logic.js `_pk`), so it must be RECORDED
  //   under the same key — recording the Zobrist hash made every decline a
  //   no-op and the prompt reopened at once. Pre-move claims keep hash /
  //   _drawClaimPreMoveKey (that is what _offerPreMoveDrawClaim checks).
  let _declinedHash;
  if(_drawClaimPreMove&&_drawClaimStatusKey==='claim_repetition'&&_drawClaimPreMoveKey!=null)_declinedHash=_drawClaimPreMoveKey;
  else if(_drawClaimPreMove)_declinedHash=gameState.hash;
  else _declinedHash=gameState.posKey||_positionKey(gameState);
  _setDrawClaimDeclinedKey(_declinedHash+'|'+(_drawClaimPreMove?(_drawClaimStatusKey+'_premove'):_drawClaimStatusKey));
  _drawClaimPreMoveKey=null;
  _drawClaimPreMove=false;
  _cachedStatus=null;_cachedStatusKey='';
  if(_drawClaimPausedClock&&typeof _resumeGameClock==='function'){_resumeGameClock();_drawClaimPausedClock=false;}
  render();
  // v1.2.4 round-87 (T-03, IN-04 Major): declining the claim must hand the
  //   turn back to whoever is to move. The prompt can be raised while the
  //   ENGINE is to move (the claim is detected after the engine's own move),
  //   and the prompt suppressed the AI's reply — without this reschedule the
  //   game froze with the AI to move and no engine request pending.
  //   Guarded exactly like the normal AI dispatch (ui-interactions.js):
  //   not terminal, no prompt open, and it is not the human's turn.
  if(!gameOver&&!setupMode&&!reviewMode
     &&gameState.currentTurn!==playerColor
     &&typeof doAIMove==='function'){
    setTimeout(doAIMove,0);
  }
}

/**
 * v1.2.4 round-86 (P0-39): player accepted the draw claim — the game ends as a
 * draw by agreement. The clock is resumed first (so the pause marker is
 * cleared) and gameOver is set afterwards; _resumeGameClock() skips the
 * rebase when gameOver is set, so the order matters.
 */
function _acceptDrawClaim(){
  showDrawClaimPrompt=false;
  // v1.2.4 round-123 (R123-13): exclude the wait for the prompt from this
  //   turn's elapsed time (%emt).
  _claimPromptExcludeWait();
  if(_drawClaimPausedClock&&typeof _resumeGameClock==='function'){_resumeGameClock();_drawClaimPausedClock=false;}
  // v1.2.4 round-120 (R120-16): record the REAL termination. Accepting a
  //   fifty-move / threefold claim used to end the game as "draw by agreement"
  //   and export [Termination "Agreement"], mislabelling a rule-based draw as a
  //   negotiated one. draw_50move / draw_repetition already exist end to end
  //   (status text, PGN Termination tag, annotation text) — only this mapping
  //   was missing. An unknown key still falls back to the agreement draw.
  const _acceptStatus=_drawClaimStatusKey==='claim_50move'?'draw_50move'
    :(_drawClaimStatusKey==='claim_repetition'?'draw_repetition':'draw_agreement');
  _drawClaimPreMove=false;
  // v1.2.4 round-137c: the terminal step must not keep an ordinary cached eval — re-selecting it in
  //   review would hit the cache (reviewGoTo) and never take the draw branch.
  if((_acceptStatus==='draw_50move'||_acceptStatus==='draw_repetition')
     &&typeof _reviewEvalCache!=='undefined'&&_reviewEvalCache&&typeof _reviewEvalCache.set==='function'
     &&typeof _terminalReviewEvalEntry==='function'){
    try{_reviewEvalCache.set(moveRecords.length,_terminalReviewEvalEntry('1/2-1/2',0,0,0,1000,0));}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  }
  const _accPk=gameState.posKey||_positionKey(gameState);
  if(typeof _setAcceptedDrawClaim==='function')_setAcceptedDrawClaim(_accPk,_acceptStatus,(gameState.posCount&&typeof gameState.posCount.get==='function')?(gameState.posCount.get(_accPk)||0):null,moveRecords.length);
  _applyGameOver(_acceptStatus);
  render();
}

function _renderResignConfirmDialog(h){
h+=`<div class="dov" role="dialog" aria-modal="true" aria-label="${T('resign_confirm_title')}" onclick="if(event.target===this){showResignConfirm=false;render()}"><div class="dlg" style="max-width:380px"><h2>${T('resign_confirm_title')}</h2><div class="dlg-sec"><p style="font-size:.9rem;line-height:1.6;color:var(--text)">${T('resign_confirm_msg')}</p></div><div class="dlg-btns"><button type="button" class="btn" onclick="HapticManager.fire(&apos;BUTTON_PRESS&apos;);showResignConfirm=false;render()" style="flex:1;justify-content:center">${T('resign_no')}</button><button type="button" class="btn btn-p" onclick="HapticManager.fire(&apos;BUTTON_PRESS&apos;);showResignConfirm=false;_resignGame();render()" style="flex:1;justify-content:center;background:#c0392b;border-color:#a93226;color:#fff">${T('resign_yes')}</button></div></div></div>`;
return h;
}

/**
 * v1.2.1 round-14 (S3776): Render the About / license dialog.
 * Extracted from _renderDialogs() to reduce its cognitive complexity.
 */
function _renderAboutDialog(h){
let _gplSvgSrc='';
try{if(typeof AndroidBridge!=='undefined'&&AndroidBridge.loadAssetAsBase64){const b64=AndroidBridge.loadAssetAsBase64('AGPLv3_Logo.svg');if(b64)_gplSvgSrc='data:image/svg+xml;base64,'+b64;}}catch(e){console.warn('[About] AGPL SVG load failed:',e.message);_gplSvgSrc='';}
h+=`<div class="dov" role="dialog" aria-modal="true" aria-label="${T('about_title_aria')}" onclick="if(event.target===this){showAboutPage=false;render()}"><div class="dlg" style="max-width:460px"><h2>${T('about_title')}</h2><div class="dlg-sec"><div class="crow"><span class="lb">${T('about_app')}</span><span class="vl">${T("app_name")} v1.2.5</span></div><div class="crow"><span class="lb">${T('about_engine')}</span><span class="vl">Stockfish 19 (arm64-v8a universal)</span></div><div class="crow"><span class="lb">${T('about_platform')}</span><span class="vl">Android arm64-v8a</span></div></div><div class="dlg-sec"><h3>${T('copyright_license')}</h3>`+(_gplSvgSrc?`<div style="text-align:center;margin-bottom:10px"><img src="${_gplSvgSrc}" alt="AGPL v3 Logo" style="width:120px;height:auto;opacity:.9" /></div>`:'')+`<div style="font-size:.75rem;color:var(--text);line-height:1.6"><p style="margin-bottom:8px">${T('about_copyright')}</p><p style="margin-bottom:8px">${T('about_source_code_prefix')}<a href="${T('about_source_code_url')}" style="color:var(--accent2);text-decoration:underline;word-break:break-all" target="_blank" rel="noopener">${T('about_source_code_url')}</a></p><p style="margin-bottom:8px">${T('about_agpl')} <a href="https://www.gnu.org/licenses/agpl-3.0.html" style="color:var(--accent2);text-decoration:underline" target="_blank" rel="noopener">GNU AGPL v3</a>${T('about_agpl_desc')}</p><p style="margin-bottom:8px">${T('about_droidfish')}<a href="https://github.com/peterosterlund2/droidfish" style="color:var(--accent2);text-decoration:underline;word-break:break-all" target="_blank" rel="noopener">DroidFish</a>${T('about_droidfish_desc')} <a href="https://www.gnu.org/licenses/gpl-3.0.html" style="color:var(--accent2);text-decoration:underline" target="_blank" rel="noopener">GPL v3</a>${T('about_droidfish_tail')}</p><p style="margin-bottom:8px">${T('about_stockfish')}<a href="https://github.com/official-stockfish/Stockfish" style="color:var(--accent2);text-decoration:underline;word-break:break-all" target="_blank" rel="noopener">Stockfish</a>${T('about_stockfish_desc')} <a href="https://www.gnu.org/licenses/gpl-3.0.html" style="color:var(--accent2);text-decoration:underline" target="_blank" rel="noopener">GPL v3</a> ${T('about_gplv3')}</p><p style="margin-bottom:8px">${T('about_stockfish_build')}</p><p style="margin-bottom:8px">${T('about_rules_prefix')}<a href="${T('about_rules_url')}" style="color:var(--accent2);text-decoration:underline;word-break:break-all" target="_blank" rel="noopener">${T('about_rules_link')}</a></p><p style="margin-bottom:8px;color:var(--muted)">${T('about_disclaimer')}</p><p style="margin-bottom:8px;color:var(--muted)">${T('about_ai')}</p></div></div><div class="dlg-btns"><button type="button" class="btn btn-p" onclick="showAboutPage=false;render()" style="flex:1;justify-content:center">${T('close')}</button></div></div></div>`;
return h;
}

/**
 * v1.2.1 round-14 (S3776): Render the Import (FEN/PGN) dialog.
 * Extracted from _renderDialogs() to reduce its cognitive complexity.
 */
function _renderImportDialog(h){
h+=`<div class="dov" role="dialog" aria-modal="true" aria-label="${T('import_title')}" onclick="if(event.target===this){showImportDialog=false;render()}"><div class="dlg" style="max-width:420px"><h2>${T('import_title')}</h2><div class="dlg-sec" style="gap:10px;display:flex;flex-direction:column">
<button class="btn" style="width:100%;justify-content:center;gap:8px;padding:12px;font-size:.9rem" onclick="showImportDialog=false;_importFENWithSaveCheck()"><span style="font-size:1.3rem">📋</span> ${T('paste_fen_opt')}</button>
<button class="btn" style="width:100%;justify-content:center;gap:8px;padding:12px;font-size:.9rem" onclick="showImportDialog=false;_doPastePGN()"><span style="font-size:1.3rem">📜</span> ${T('paste_pgn_opt')}</button>
<button class="btn" style="width:100%;justify-content:center;gap:8px;padding:12px;font-size:.9rem" onclick="showImportDialog=false;_importPGNFileWithSaveCheck()"><span style="font-size:1.3rem">📂</span> ${T('select_pgn_file')}</button>
</div><div class="dlg-btns"><button type="button" class="btn btn-s" onclick="showImportDialog=false;render()" style="flex:1;justify-content:center">${T('cancel')}</button></div></div></div>`;
return h;
}

/**
 * v1.2.1 round-14 (S3776): Render the pawn-promotion piece-selector dialog.
 * Extracted from _renderDialogs() to reduce its cognitive complexity.
 */
function _renderPromotionDialog(h){
const co=pendingPromotion.piece.color;const pcls=co==='white'?'w-prom':'bk-prom';
h+=`<div class="prom-dov" role="dialog" aria-modal="true" aria-label="${T('select_promotion')}" onclick="if(event.target===this){pendingPromotion=null;render()}"><div class="prom-dlg"><h2>${T('select_promotion')}</h2><div class="prom-row">`;
for(const t of['queen','rook','bishop','knight'])h+=`<button class="prom-btn ${pcls}" onclick="doPromotion('${t}')">${SYM[co][t]}</button>`;
h+=`</div><button class="btn" style="margin-top:12px;font-size:.8rem" onclick="pendingPromotion=null;render()">${T('cancel')}</button></div></div>`;
return h;
}

/**
 * v1.2.1 round-14 (S3776): Render the "Save PGN?" prompt dialog.
 * Extracted from _renderDialogs() to reduce its cognitive complexity.
 */
function _renderSavePGNPromptDialog(h){
h+=`<div class="dov" role="dialog" aria-modal="true" aria-label="${T('save_pgn_prompt')}" onclick="if(event.target===this){_savePGNCancel()}"><div class="dlg" style="max-width:320px"><h2>${T('save_pgn_prompt')}</h2><div class="dlg-btns" style="flex-wrap:wrap;gap:6px"><button type="button" class="btn btn-p" onclick="HapticManager.fire('BUTTON_PRESS');_savePGNYes()">${T('save_pgn_yes')}</button><button type="button" class="btn btn-s" onclick="HapticManager.fire('BUTTON_PRESS');_savePGNNo()">${T('save_pgn_no')}</button><button type="button" class="btn" onclick="HapticManager.fire('BUTTON_PRESS');_savePGNCancel()" style="flex:1 1 100%;margin-top:4px">${T('cancel')}</button></div></div></div>`;
return h;
}

/**
 * v1.2.1 round-14 (S3776): Render all modal dialogs.
 *
 * Refactored from a 181-line function (CC=71) into a thin dispatcher that
 * delegates to per-dialog helpers. Each dialog is triggered by an independent
 * boolean flag and produces self-contained HTML overlay markup.
 *
 * @param {string} h - Current HTML string
 * @returns {string} h with any active dialog HTML appended
 */
function _renderDialogs(h){
if(showNewGameDialog){h=_renderNewGameDialog(h);}
if(showEngineConfig){h+=renderEngineConfig();}
if(showResignConfirm){h=_renderResignConfirmDialog(h);}
if(showAboutPage){h=_renderAboutDialog(h);}
if(showImportDialog){h=_renderImportDialog(h);}
if(pendingPromotion){h=_renderPromotionDialog(h);}
if(showSavePGNPrompt){h=_renderSavePGNPromptDialog(h);}
if(showPGNCacheManager){h+=_renderPGNCacheManager();}
// v1.2.4 round-100 (T-38): the draw-claim prompt is the TOPMOST layer.
//   It used to CLAIM that in a comment ("drawn last (on top)") but was
//   actually rendered 4th of 9 — the dialogs after it (about / import /
//   promotion / save-PGN / PGN-cache) were painted ON TOP of it, while
//   the BACK route (ui-interactions.js handleBackPress) closed it LAST.
//   The two paths therefore disagreed about which layer was on top: BACK
//   dismissed a layer the user could not even see, and the visible layer
//   stayed open.
//   Now the prompt is really drawn last (on top) AND really closed first
//   by BACK — the "topmost" layer is the same one on both paths.
if(showDrawClaimPrompt){h=_renderDrawClaimDialog(h);}
return h;
}

/**
 * Internal render function — builds the entire UI HTML string and sets innerHTML.
 * @side-effect Rebuilds entire app DOM, invalidates element cache
 */
/**
 * v1.2.1 round-15 (S3776): Build the review board's file labels (a-h row).
 * Extracted from _renderReviewMode to reduce its cognitive complexity.
 * @param {boolean} flip - Whether the board is flipped (black perspective)
 * @param {number} labelW - Label area width in px
 * @param {number} labelGap - Gap between label and board in px
 * @param {number} boardPx - Board pixel size (cell*8)
 * @param {number} labelH - Label area height in px
 * @param {number} fontSize - Label font size in px
 * @returns {string} HTML string for the file labels row
 */
function _buildRvFileLabels(flip,labelW,labelGap,boardPx,labelH,fontSize){
  let s='<div style="position:absolute;left:'+(labelW+labelGap)+'px;top:0;width:'+boardPx+'px;height:'+labelH+'px;display:flex;flex-direction:row;pointer-events:none;z-index:11">';
  for(let fc=0;fc<8;fc++){
    const fileChar=flip?String.fromCodePoint(104-fc):String.fromCodePoint(97+fc);
    s+='<div style="flex:1;display:flex;align-items:center;justify-content:center;font:'+fontSize+'px sans-serif;color:var(--text,#f5e6c8);user-select:none">'+fileChar+'</div>';
  }
  s+='</div>';
  return s;
}

/**
 * v1.2.1 round-15 (S3776): Build the review board's rank labels (1-8 column).
 * Extracted from _renderReviewMode to reduce its cognitive complexity.
 * @param {boolean} flip - Whether the board is flipped (black perspective)
 * @param {number} labelW - Label area width in px
 * @param {number} labelH - Label area height in px
 * @param {number} labelGap - Gap between label and board in px
 * @param {number} boardPx - Board pixel size (cell*8)
 * @param {number} fontSize - Label font size in px
 * @returns {string} HTML string for the rank labels column
 */
function _buildRvRankLabels(flip,labelW,labelH,labelGap,boardPx,fontSize){
  let s='<div style="position:absolute;left:0;top:'+(labelH+labelGap)+'px;width:'+labelW+'px;height:'+boardPx+'px;display:flex;flex-direction:column;pointer-events:none;z-index:11">';
  for(let fr=0;fr<8;fr++){
    const rankNum=flip?(fr+1):(8-fr);
    s+='<div style="flex:1;display:flex;align-items:center;justify-content:center;font:'+fontSize+'px sans-serif;color:var(--text,#f5e6c8);user-select:none">'+rankNum+'</div>';
  }
  s+='</div>';
  return s;
}

/**
 * v1.2.1 round-15 (S3776): Prepare visual annotations ([%csl]/[%cal]) for the
 * review board. Extracted from _renderReviewMode to reduce its cognitive complexity.
 *
 * Returns {va, cslMap, calList}:
 *   - va: the raw visual annotations object (or null)
 *   - cslMap: {squareKey -> [colors]} for O(1) lookup during cell render
 *   - calList: array of {color, from, to} for SVG rendering
 *
 * When showCtrlMap is true (heatmap mode), returns all-null (annotations are
 * not shown — the heatmap replaces them).
 */
function _prepareRvVisualAnnotations(showCtrlMap){
  let va=null;
  let cslMap=null;
  let calList=null;
  if(showCtrlMap||typeof _getVisualAnnotations!=='function'||typeof reviewStep==='undefined'){
    return {va,cslMap,calList};
  }
  if(reviewStep>0){
    va=_getVisualAnnotations(reviewStep-1);
  }else if(reviewStep===0){
    va=_getVisualAnnotations('_initial');
    if(!va&&typeof _computeInitialPositionAnnotations==='function'){
      _computeInitialPositionAnnotations();
      va=_getVisualAnnotations('_initial');
    }
  }
  if(va){
    if(va.csl&&va.csl.length>0){
      cslMap={};
      for(const h of va.csl){
        if(h?.color&&h.square){
          if(!cslMap[h.square])cslMap[h.square]=[];
          cslMap[h.square].push(h.color);
        }
      }
    }
    if(va.cal&&va.cal.length>0){
      calList=va.cal;
    }
  }
  return {va,cslMap,calList};
}


// v1.2.3 round-24 (God Function split — S3776): extracted from _renderReviewMode.
//   These helpers are pure (take explicit params, return strings/objects, no
//   side effects beyond reading module-level globals). Function declarations
//   are hoisted bundle-wide so call order is safe.
// _RV_VA_COLORS: visual-annotation color palette. Moved to module level so
//   _renderRvBoardCells and _renderRvArrowSvg can share it without parameter
//   passing. Must match stats.html's per-color value colors exactly.
const _RV_VA_COLORS={B:'#4a90d9',R:'#e74c3c',Y:'#f1c40f',G:'#27ae60'};

// Compute review-board sizing metrics (cell size, label dimensions, full board height).
// Reads REVIEW_CELL (game-logic.js) and window dimensions. Pure function.
function _computeRvBoardMetrics(){
  const _isLandscapeReview = window.innerWidth > window.innerHeight;
  let _rvCell = REVIEW_CELL;
  if (_isLandscapeReview) {
    const _rvMaxCellW = Math.floor((window.innerWidth * 0.60) / 8);
    _rvCell = Math.max(22, _rvMaxCellW);
  }
  const _rvLabelW=Math.floor(_rvCell*0.4);
  const _rvLabelH=Math.floor(_rvCell*0.4);
  const _rvLabelGap=2;
  const _rvBoardPx=_rvCell*8;
  const _rvFullBoardH=_rvBoardPx+_rvLabelH+_rvLabelGap;
  return {_isLandscapeReview, _rvCell, _rvLabelW, _rvLabelH, _rvLabelGap, _rvBoardPx, _rvFullBoardH};
}

// Render the 8×8 review board cells with control-map coloring, [%csl] highlights,
// coordinate labels, piece symbols, and 🔁/⚡ markers. Returns the HTML string.
function _renderRvBoardCells(rBoard, flip, _rvCell, _rvCm, _rvCslMap, _rvVisibleCastle, _rvVisibleEp, _rvCoordFontSize){
  let h='';
  for(let r=0;r<8;r++){for(let c=0;c<8;c++){
    const rr=flip?7-r:r;const cc=flip?7-c:c;
    const p=rBoard[rr][cc];const isL=(r+c)%2===0;
    let bg=isL?SQ_LIGHT:SQ_DARK;
    if(_rvCm){
      const e=_rvCm[rr][cc];
      if(e){
        const wc=e.white.length,bc=e.black.length;
        const myC=playerColor==='white'?wc:bc;
        const opC=playerColor==='white'?bc:wc;
        const net=myC-opC;
        const total=myC+opC;
        const adv=total>0?net/total:0;
        const str=Math.min(1,total/8);
        let hue;
        if(myC===0&&opC===0){
          bg='#3a2020';
        }else{
          if(adv>=0)hue=280-adv*60;else hue=280-adv*80;
          if(hue>=360)hue-=360;
          const sat=0.50+str*0.40;
          const lit=0.48-str*0.12;
          bg='hsl('+Math.round(hue)+','+Math.round(sat*100)+'%,'+Math.round(lit*100)+'%)';
        }
      }
    }
    let _boxShadowParts=[];
    let _isYellowSquare=false;
    if(_rvCslMap){
      const _sqKey=String.fromCodePoint(97+cc)+(8-rr);
      const _colors=_rvCslMap[_sqKey];
      if(_colors&&Array.isArray(_colors)){
        for(const _color of _colors){
          if(_color==='Y'){
            _isYellowSquare=true;
          }else{
            const _col=_RV_VA_COLORS[_color]||'#ffffff';
            _boxShadowParts.push('inset 0 0 0 3px '+_col+',inset 0 0 6px '+_col+'66');
          }
        }
      }
    }
    let _boxShadow=_boxShadowParts.length?'box-shadow:'+_boxShadowParts.join(',')+';':'';
    h+='<div style="background:'+bg+';'+_boxShadow+'width:'+_rvCell+'px;height:'+_rvCell+'px;display:flex;align-items:center;justify-content:center;font-size:1.5rem;position:relative">';
    {
      const _sqName=String.fromCodePoint(97+cc)+(8-rr);
      const _coordColor=isL?'#4a3a0a':'#f0dcb0';
      const _coordStroke=isL?'rgba(255,230,150,.85)':'rgba(30,15,0,.85)';
      h+='<span style="position:absolute;left:2px;top:2px;font:'+_rvCoordFontSize+'px/'+_rvCoordFontSize+'px sans-serif;color:'+_coordColor+';text-shadow:0 0 2px '+_coordStroke+',0 0 2px '+_coordStroke+';pointer-events:none;z-index:1;user-select:none">'+_sqName+'</span>';
    }
    if(p){h+='<span class="'+(p.color==='white'?'rv-w':'rv-bk')+'" style="pointer-events:none;z-index:2">'+SYM[p.color][p.type]+'</span>';}
    if(_isYellowSquare){
      const _inset=Math.max(3, _rvCell*0.10);
      const _radius=Math.max(3, _rvCell*0.15);
      const _yw=_rvCell-_inset*2;
      const _yh=_rvCell-_inset*2;
      h+='<div style="position:absolute;left:'+_inset.toFixed(1)+'px;top:'+_inset.toFixed(1)+'px;width:'+_yw.toFixed(1)+'px;height:'+_yh.toFixed(1)+'px;border-radius:'+_radius.toFixed(1)+'px;border:2px solid '+_RV_VA_COLORS.Y+';box-shadow:0 0 4px '+_RV_VA_COLORS.Y+'66;pointer-events:none;z-index:5"></div>';
    }
    if(_rvVisibleCastle.has(String(rr*8+cc))){
      h+='<span class="setup-castle-mark" aria-hidden="true" style="font-size:'+(_rvCell*0.4).toFixed(1)+'px">🔁</span>';
    }
    if(_rvVisibleEp?.row===rr&&_rvVisibleEp.col===cc){
      h+='<span class="setup-ep-mark" aria-hidden="true" style="font-size:'+(_rvCell*0.4).toFixed(1)+'px">⚡</span>';
    }
    h+='</div>';
  }}
  return h;
}

// Render the SVG arrow overlay for [%cal] visual annotations. Returns the SVG
// string (empty if no arrows). Arrows are deduplicated by (color, from, to)
// and offset per-color so different-color arrows never overlap on the same line.
function _renderRvArrowSvg(_rvCalList, flip, _rvCell, _rvBoardPx, _rvLabelW, _rvLabelGap, _rvLabelH){
  if(!_rvCalList||_rvCalList.length===0) return '';
  let h='';
  const _rvSvgLeft=_rvLabelW+_rvLabelGap;
  const _rvSvgTop=_rvLabelH+_rvLabelGap;
  h+='<svg style="position:absolute;left:'+_rvSvgLeft+'px;top:'+_rvSvgTop+'px;width:'+_rvBoardPx+'px;height:'+_rvBoardPx+'px;pointer-events:none;z-index:10" width="'+_rvBoardPx+'" height="'+_rvBoardPx+'" viewBox="0 0 '+_rvBoardPx+' '+_rvBoardPx+'">';
  h+='<defs>';
  for(const _col of ['B','R','Y','G']){
    const _hex=_RV_VA_COLORS[_col];
    h+='<marker id="rvah-'+_col+'" markerWidth="4" markerHeight="3" refX="3.5" refY="1.5" orient="auto"><polygon points="0 0,4 1.5,0 3" fill="'+_hex+'"/></marker>';
  }
  h+='</defs>';
  const _colorOffsetMag=_rvCell*0.12;
  const _colorOffset={
    B:{x:-_colorOffsetMag, y:-_colorOffsetMag},
    Y:{x:-_colorOffsetMag, y: _colorOffsetMag},
    R:{x: _colorOffsetMag, y:-_colorOffsetMag},
    G:{x: _colorOffsetMag, y: _colorOffsetMag}
  };
  const _seenArrowKeys=new Set();
  const _allArrows=[];
  for(const _a of _rvCalList){
    if(!_a||!_a.color||!_a.from||!_a.to)continue;
    if(_a.from.length!==2||_a.to.length!==2)continue;
    const _fc=_a.from.charCodeAt(0)-97, _fr=8-Number.parseInt(_a.from[1],10);
    const _tc=_a.to.charCodeAt(0)-97, _tr=8-Number.parseInt(_a.to[1],10);
    if(_fc<0||_fc>7||_fr<0||_fr>7||_tc<0||_tc>7||_tr<0||_tr>7)continue;
    const _dedupKey=_a.color+'|'+_a.from+'|'+_a.to;
    if(_seenArrowKeys.has(_dedupKey))continue;
    _seenArrowKeys.add(_dedupKey);
    _allArrows.push(_a);
  }
  for(const _a of _allArrows){
    const _fc=_a.from.charCodeAt(0)-97, _fr=8-Number.parseInt(_a.from[1],10);
    const _tc=_a.to.charCodeAt(0)-97, _tr=8-Number.parseInt(_a.to[1],10);
    const _dfc=flip?7-_fc:_fc, _dfr=flip?7-_fr:_fr;
    const _dtc=flip?7-_tc:_tc, _dtr=flip?7-_tr:_tr;
    let _fx=_dfc*_rvCell+_rvCell/2, _fy=_dfr*_rvCell+_rvCell/2;
    let _tx=_dtc*_rvCell+_rvCell/2, _ty=_dtr*_rvCell+_rvCell/2;
    const _co=_colorOffset[_a.color]||{x:0,y:0};
    _fx+=_co.x; _fy+=_co.y;
    _tx+=_co.x; _ty+=_co.y;
    // v1.2.3 round-38 (SonarCloud S7769): use Math.hypot(_dx,_dy) instead of
    //   Math.sqrt(_dx*_dx + _dy*_dy) — clearer intent, native implementation,
    //   avoids overflow/underflow for extreme values.
    const _dx=_tx-_fx, _dy=_ty-_fy, _len=Math.hypot(_dx,_dy);
    const _sh=4, _rt=_len>0?(_len-_sh)/_len:1;
    const _ex=_fx+_dx*_rt, _ey=_fy+_dy*_rt;
    const _hex=_RV_VA_COLORS[_a.color]||'#ffffff';
    h+='<line x1="'+_fx.toFixed(1)+'" y1="'+_fy.toFixed(1)+'" x2="'+_ex.toFixed(1)+'" y2="'+_ey.toFixed(1)+'" stroke="'+_hex+'" stroke-width="1.5" stroke-opacity="0.9" stroke-linecap="butt" marker-end="url(#rvah-'+_a.color+')"/>';
  }
  h+='</svg>';
  return h;
}

// Build the review eval-bar HTML string. Takes the pre-computed eval display
// parts (emoji/desc/score via _re, delta string, depth string, progress string,
// WDL string) and wraps them in the .ev container with the review-specific
// font sizes.
function _buildRvEvalBarHTML(_re, _rDelta, _rDepthStr, _rProgressStr, _rWdlStr){
  const _rvEvalFontSize='.8rem';
  const _rvEvalEmojiSize='1.05rem';
  const _rvAria=(typeof _evalBarAriaLabel==='function')?_evalBarAriaLabel(_re):(T('player_eval')+': '+_re.emoji+' '+_re.desc);
  return '<div class="ev" id="review-eval-bar" role="status" aria-label="'+_escapeHTML(_rvAria)+'" style="margin:2px 0;width:100%;box-sizing:border-box;font-size:'+_rvEvalFontSize+'!important;padding:5px 10px!important;gap:5px;max-height:2.4em;overflow:hidden;white-space:nowrap"><span class="ev-e" style="font-size:'+_rvEvalEmojiSize+'">'+_re.emoji+'</span><span>'+_re.desc+'</span><span style="color:var(--muted)">('+_re.score+')</span>'+_rDepthStr+_rProgressStr+_rWdlStr+(_re.gameResult?'<span style="color:var(--muted)">'+_escapeHTML(_re.gameResult)+'</span>':'')+_rDelta+'</div>';
}

// Build the review step-slider HTML. Reads reviewStep and reviewStates (module
// globals). Returns the slider wrapper HTML string.
function _buildRvSliderHTML(){
  const _rvSliderMax=reviewStates.length-1;
  const _rvSliderRatio=_rvSliderMax>0?reviewStep/_rvSliderMax:0;
  const _rvSliderThumbLeft='calc('+_rvSliderRatio+' * 100%)';
  const _rvSliderFillW='calc('+_rvSliderRatio+' * 100%)';
  return '<div class="rv-slider-wrap">'+
    '<div class="rv-slider-container" id="rvSliderContainer">'+
      '<div class="rv-slider-base"></div>'+
      '<div class="rv-slider-fill" id="rvSliderFill" style="width:'+_rvSliderFillW+'"></div>'+
      '<div class="rv-slider-thumb" id="rvSliderThumb" style="left:'+_rvSliderThumbLeft+'"></div>'+
      '<input type="range" class="rv-slider-input" min="0" max="'+_rvSliderMax+'" value="'+reviewStep+'" oninput="reviewGoTo(Number.parseInt(this.value))" aria-label="'+T('review_move_slider')+'">'+
    '</div>'+
    '<div class="rv-slider-labels"><span>'+T('start_pos')+'</span><span>'+T('step_label')+' '+ reviewStep + ' / ' + _rvSliderMax + '</span><span>'+T('end_pos')+'</span></div>'+
    '</div>';
}

// Build the eval-trend chart HTML wrapper. Takes the chart height, width, and
// pre-built SVG string. Returns empty string if no SVG.
function _buildRvChartHTML(_trendH, _trendW, _trendSVG){
  if(!_trendSVG) return '';
  let h='';
  h+='<div style="display:flex;justify-content:flex-start;padding:0 4px">';
  h+='<div class="toggle" role="switch" tabindex="0" aria-checked="'+(_reviewEvalGlobal?'true':'false')+'" aria-label="'+T('chart_global')+'" data-a11y-key="toggle:review_chart" style="font-size:.6rem;padding:2px 4px;gap:4px" onclick="_reviewEvalGlobal=!_reviewEvalGlobal;HapticManager.fire(_reviewEvalGlobal?\'TOGGLE_ON\':\'TOGGLE_OFF\');render()"><span>'+T('chart_global')+'</span><div class="toggle-sw sm'+(_reviewEvalGlobal?' on':'')+'"></div></div>';
  h+='</div>';
  h+='<div class="review-chart" style="width:100%;height:'+_trendH+'px;margin:4px 0;background:var(--input-bg);border:1px solid var(--border);border-radius:4px;padding:0;overflow:hidden">';
  h+=_trendSVG;
  h+='</div>';
  h+='<div id="eval-trend-player-summary" data-player-report-summary="1" style="font-size:.68rem;color:var(--muted);padding:2px 4px;line-height:1.4">'+_buildEvalTrendPlayerSummaryHTML()+'</div>';
  return h;
}

// Build the review navigation buttons (⏮ ◀ ▶ ⏭). Returns the HTML string.
function _buildRvNavHTML(){
  return '<div class="review-nav" style="display:flex;gap:4px;margin-top:6px">'+
    '<button class="btn btn-d" onclick="reviewGoTo(0)">⏮</button>'+
    '<button class="btn btn-d" onclick="reviewGoTo(Math.max(0,reviewStep-1))">◀</button>'+
    '<button class="btn btn-d" onclick="reviewGoTo(Math.min(reviewStates.length-1,reviewStep+1))">▶</button>'+
    '<button class="btn btn-d" onclick="reviewGoTo(reviewStates.length-1)">⏭</button>'+
    '</div>';
}

// Build the analyze-all button HTML. Reads _reviewEvalCache and moveRecords
// (module globals) to compute the cached/total counts. Returns the button HTML.
function _buildRvAnalyzeBtnHTML(){
  // v1.2.4 round-162 (D7): greyed + inert while the engine file is missing.
  const _dis=(typeof _engineUnavailableNow==='function'&&_engineUnavailableNow());
  return '<button id="review-analyze-btn" class="btn"'+(_dis?' disabled':'')+' style="margin-top:4px;width:100%;font-size:.8rem;min-height:34px;padding:6px 10px;display:flex;align-items:center;justify-content:space-between;gap:8px'+(_dis?';opacity:.4;cursor:not-allowed':'')+'" onclick="reviewAnalyzeAll()">'+_rvAnalyzeBtnInnerHTML()+'</button>';
}


/**
 * v1.2.0 Phase 82+: Render review mode UI (board, eval bar, slider, chart, nav, analyze).
 *
 * Extracted from renderInternal() to further reduce God Function size. This block
 * renders the entire review-mode overlay: the review board (with coordinate labels,
 * control map, visual annotations, SVG arrows), the eval bar, the move slider, the
 * eval trend chart, the navigation buttons, and the analyze-all button.
 *
 * Uses global state only (no local variables from renderInternal's main body),
 * making this extraction safe and reversible. The h string concatenation pattern
 * is preserved (receives h, returns h with review HTML appended).
 *
 * @param {string} h - Current HTML string
 * @returns {{h: string, done: boolean}} - {h: updated HTML, done: true if early-return triggered (invalid review state, caller should return immediately)}
 */
function _renderReviewMode(h, flip){
// v1.2.4 round-100 (T-41): the render path is now PURE with respect to the
//   global reviewStep. It used to WRITE the clamped value back
//   (`reviewStep=safeStep`) — a render mutated the game state, and the
//   clamp it performed was the only thing keeping reviewStep inside
//   [0, reviewStates.length-1].
//   The clamp now lives in the state transitions that can move the step:
//   reviewGoTo() clamps its argument before assigning it, and
//   enterReview() / _resetGameUIState() reset the step to 0 together
//   with the reviewStates rebuild. The renderer only READS the step.
const safeStep=Math.max(0,Math.min(reviewStep,reviewStates.length-1));
const rs=reviewStates[safeStep];
if(!rs){reviewMode=false;
// v1.2.3 round-48 (BUG-1): this bailout exits review mode without going
//   through exitReview(), so resume the clock here too (rebase the
//   side-to-move's lastMoveTimestamp before the next tick).
if(typeof _resumeGameClock==='function')_resumeGameClock();
render();return{h,done:true}}
// v1.2.3 round-39 (SonarCloud S1481): removed unused `const rLast=rs.lastMove;`
//   — rLast was declared but never referenced in _renderReviewMode. The review
//   board rendering uses rBoard (rs.state.board) but not rs.lastMove (the
//   last move is displayed via the move list, not the board renderer).
const rBoard=rs.state.board;
// v1.2.4 round-180 (B05): the review overlay is a real modal dialog landmark
//   (role=dialog, aria-modal, aria-labelledby -> the <h2 id="rvTitle"> heading).
//   Its host container carries data-a11y-container="1" so the B04 Tab trap can
//   recognise it without relying on class names.
h+='<div class="review-overlay" role="dialog" aria-modal="true" aria-labelledby="rvTitle" tabindex="-1" data-a11y-container="1">';
// v1.2.4 round-162 (A1): "continue from here" — the king glyph follows the PLAYER'S
// own color (same source as the header "Free Play" button: playerColor), not the side
// to move on the board; disabled on the live position (last step) and while the AI is
// thinking. D1: no confirmation.
const _contTurn=(typeof playerColor!=='undefined'&&playerColor==='black')?'black':'white';
const _contBaseBad=!_reviewContinueBaseReplayable();
const _contNoClocks=_reviewContinueClockBlocked(safeStep);
const _contDisabled=(safeStep>=reviewStates.length-1)||(typeof isAIThinking!=='undefined'&&isAIThinking===true)||_contBaseBad||_contNoClocks;
const _contTitle=_contBaseBad?T('continue_base_unavailable'):(_contNoClocks?T('continue_clocks_unavailable'):T('continue_from_here_hint'));
const _continueBtn='<button class="btn" id="rvContinueBtn" onclick="continueFromReview('+safeStep+')" title="'+_contTitle+'"'+( _contDisabled?' disabled style="opacity:.45;cursor:not-allowed"':'')+'>'+_kingGlyphHTML(_contTurn,'1.2')+' '+T('continue_from_here')+'</button>';
h+=`<div class="review-hdr"><h2 id="rvTitle">${T('review_analysis')}</h2><div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap"><div class="toggle" role="switch" tabindex="0" aria-checked="${showVariations?'true':'false'}" aria-label="${T('variation_toggle')}" data-a11y-key="toggle:review_variations" style="padding:2px 6px;font-size:.65rem" onclick="showVariations=!showVariations;HapticManager.fire(showVariations?'TOGGLE_ON':'TOGGLE_OFF');render()"><span>${T('variation_toggle')}</span><div class="toggle-sw sm${showVariations?' on':''}"></div></div><button class="btn" onclick="showCtrlMap=!showCtrlMap;cachedCtrlKey=&quot;&quot;;render()" title="${T('ctrl_range')}">${showCtrlMap?'🌈':'🌗'}</button><button class="btn" onclick="copyReviewPGN()" title="${T('copy_review_pgn')}">📝 PGN</button><button class="btn" onclick="exportPGNToFile()" title="${T('export_pgn')}">💾</button><button class="btn" onclick="openPGNCacheManager()" title="${T('pgn_cache_manager')}" style="font-weight:700">📚</button><button class="btn" onclick="copyReviewFEN()" title="${T('copy_review_fen')}">📝 FEN</button><button class="btn" onclick="showImportDialog=true;render()" title="${T('import_label')}">🗃️</button><button class="btn" onclick="openStatsPage()" title="${T('stats')}">📊</button>${_continueBtn}<button class="btn" id="rvExitBtn" onclick="exitReview()">${T('return_game')}</button></div></div>`;
// v1.2.3 round-24 (God Function split): board metrics extracted to
//   _computeRvBoardMetrics() — pure function, no side effects.
const _rvM=_computeRvBoardMetrics();
// v1.2.3 round-29 (PR52 S1481): removed dead local `_isLandscapeReview` —
//   round-12 unified the portrait/landscape DOM skeleton (the conditional
//   branch was deleted), and the only remaining reference was the
//   declaration itself. The mockup at line 1945-1953 of the manual still
//   shows the flag in _computeRvBoardMetrics's return signature for
//   backward compatibility, but the render path no longer consumes it.
const _rvCell=_rvM._rvCell;
const _rvLabelW=_rvM._rvLabelW;
const _rvLabelH=_rvM._rvLabelH;
const _rvLabelGap=_rvM._rvLabelGap;
const _rvBoardPx=_rvM._rvBoardPx;
const _rvFullBoardH=_rvM._rvFullBoardH;
// v1.1.0 Phase 53: Portrait and landscape now use the same DOM skeleton.
// v1.2.1 round-12 (S3923): Removed duplicate if/else — both branches produced
// the exact same markup, leaving a redundant conditional that hid the unified
// layout intent. The .review-top wrapper is now always emitted (it was
// previously missing in the portrait branch — a v1.1.2 bug fixed in round-1).
h+='<div class="review-body" style="--rv-board-h:'+_rvFullBoardH+'px">';
h+='<div class="review-top">';
// .review-left holds ONLY the board (no inline controls — they moved to .review-bottom)
h+='<div class="review-left">';
// v1.2.0 Phase 83: inline padding reserves space for absolute-positioned coordinate labels.
// Overrides CSS .review-board{padding:12px} (portrait) and .review-left .review-board{padding:0} (landscape).
h+='<div class="review-board" style="padding-top:'+(_rvLabelH+_rvLabelGap)+'px;padding-left:'+(_rvLabelW+_rvLabelGap)+'px;padding-right:0;padding-bottom:0">';
h+='<div class="bgrid" role="img" aria-label="'+T('board')+'" style="grid-template-columns:repeat(8,'+_rvCell+'px);grid-template-rows:repeat(8,'+_rvCell+'px)">';
// v1.0.2: When showCtrlMap is enabled (🌈), color the review board squares with
// the control map — same as the main board. Compute the control map for the
// review position's board state.
const _rvCtrlKey=showCtrlMap?(rs.state.hash||'rv'):'off';
let _rvCm=null;
if(showCtrlMap){
  // Use a separate cache key for review positions to avoid collision with main board cache
  if(cachedCtrlKey!==_rvCtrlKey){
    cachedCtrlMap=getCtrlMap(rBoard);
    cachedCtrlKey=_rvCtrlKey;
  }
  _rvCm=cachedCtrlMap;
}
// v1.0.4 Round-5 Rev48 NEW: When heatmap is OFF, display [%csl]/[%cal] visual
// annotations on the review board. Per user spec (备忘1.md):
//   - High-highlight squares use CSS box-shadow inset (3px, matching the
//     last-move hint width)
//   - Arrows drawn in an SVG overlay layer (same style as the main board's
//     heatmap-on selected-square arrows)
// The visual annotations come from _visualAnnotationsCache (populated either
// by _computeAndCacheVisualAnnotations during play, or by importPGN from PGN
// comments). The cache key is moveRecords index (0-based); review step N
// corresponds to moveIdx = N-1 for N≥1. Step 0 (initial position) uses the
// '_initial' sentinel key (handled at line ~1618).
let _rvVa=null;
let _rvCslMap=null; // {squareKey -> color} for O(1) lookup during cell render
let _rvCalList=null; // array of {color, from, to} for SVG rendering
const _rvAnnResult=_prepareRvVisualAnnotations(showCtrlMap);
_rvVa=_rvAnnResult.va;
_rvCslMap=_rvAnnResult.cslMap;
_rvCalList=_rvAnnResult.calList;
// v1.2.3 round-24: _RV_VA_COLORS moved to module level (shared by
//   _renderRvBoardCells and _renderRvArrowSvg).
// v1.0.8 PHASE 3: compute visible 🔁/⚡ markers for the review position.
// reviewStates[safeStep].state is the source-of-truth game state at step N.
const _rvVisibleCastle=(typeof computeVisibleCastleMarks==='function')?computeVisibleCastleMarks(rs.state):new Set();
const _rvVisibleEp=(typeof computeVisibleEpMark==='function')?computeVisibleEpMark(rs.state):null;
// v1.2.0 Phase 77 → Phase 83 FIX: 添加复盘棋盘坐标标注（左侧1-8数字 + 上方a-h字母 + 格子坐标）
// 与主界面棋盘和统计数据界面棋盘同款，颜色/位置/字体完全一致。
//
// ⚠️ Phase 77 BUG FIX (Phase 83): 原实现将 flex 布局的标签 div 放在 .bgrid（CSS Grid）
// 内部，破坏了网格布局（Grid 期望 64 个直接子节点，却得到了 flex 包装器），导致棋盘
// 格子排列异常。同时 SVG 箭头叠加层的 position:absolute 锚点也因此错位。
//
// 修复方案：坐标标签改为 position:absolute 定位，放在 .bgrid 外部（.review-board 内部），
// 不影响网格布局。.review-board 添加 padding 为标签预留空间。SVG 叠加层位置同步调整。
//
// 标签尺寸 (_rvLabelW/_rvLabelH/_rvLabelGap/_rvBoardPx) 已在上方 .review-board 开启前
// 计算（Phase 83），此处仅计算字体大小和构建标签 HTML 字符串。
const _rvCoordFontSize=Math.max(8,Math.floor(_rvCell*0.25));
const _rvLabelFontSize=Math.max(10,Math.floor(_rvCell*0.25));
// 标签 HTML 字符串（稍后在 .bgrid 关闭后插入，作为 .review-board 的绝对定位子元素）
// 标签位于 .review-board 的 padding 区域：上方 a-h 行（top:0，padding-top 区域），
// 左侧 1-8 列（left:0，padding-left 区域）。.bgrid 自然流动到 padding 之后，即
// (padding-left, padding-top) = (_rvLabelW+_rvLabelGap, _rvLabelH+_rvLabelGap) 位置。
const _rvFileLabelsHtml=_buildRvFileLabels(flip,_rvLabelW,_rvLabelGap,_rvBoardPx,_rvLabelH,_rvLabelFontSize);
const _rvRankLabelsHtml=_buildRvRankLabels(flip,_rvLabelW,_rvLabelH,_rvLabelGap,_rvBoardPx,_rvLabelFontSize);
// v1.2.3 round-24 (God Function split): 8×8 cell rendering extracted to
//   _renderRvBoardCells() — pure function taking explicit params.
h+=_renderRvBoardCells(rBoard, flip, _rvCell, _rvCm, _rvCslMap, _rvVisibleCastle, _rvVisibleEp, _rvCoordFontSize);
h+='</div>'; // close .bgrid
// v1.2.0 Phase 83: Insert coordinate labels as absolute-positioned siblings of .bgrid.
// Labels are OUTSIDE .bgrid (in .review-board's padding area), so they don't
// participate in the CSS Grid layout. This fixes the Phase 77 bug where flex
// label wrappers inside .bgrid broke the grid's 64-cell layout.
h+=_rvFileLabelsHtml;
h+=_rvRankLabelsHtml;
// SVG arrow overlay for [%cal] visual annotations. Drawn when heatmap is OFF
// and the current review step has cached visual annotations with arrows. The
// SVG uses the same coordinate system as the bgrid (8*_rvCell pixels square),
// positioned absolutely over the board.
//
// v1.2.0 Phase 83: SVG position offset by (_rvLabelW+_rvLabelGap, _rvLabelH+_rvLabelGap)
// to align with .bgrid (which is in .review-board's padding box, after the label space).
//
// Arrow design (minimal): a thin colored line + small triangular arrowhead at
// the target end. The line's color communicates the type (B/Y/R/G). No origin
// dot, no round linecap — those added visual noise without information.
//
// Per-color diagonal offset (applied equally to start and end so arrow
// direction is preserved):
//   Blue  (B) → Upper-Left  (−X, −Y)
//   Yellow(Y) → Lower-Left  (−X, +Y)
//   Red   (R) → Upper-Right (+X, −Y)
//   Green (G) → Lower-Right (+X, +Y)
// These four distinct diagonal biases guarantee different-color arrows never
// overlap on the same line (they become parallel-but-distinct lines). Same-
// color arrows sharing the same source+target pair overlap exactly (correct —
// they represent the same threat). The offset magnitude is 12% of cell size,
// which scales proportionally across screen sizes and stays within cell bounds.
// v1.2.3 round-24 (God Function split): SVG arrow overlay extracted to
//   _renderRvArrowSvg() — pure function taking explicit params.
h+=_renderRvArrowSvg(_rvCalList, flip, _rvCell, _rvBoardPx, _rvLabelW, _rvLabelGap, _rvLabelH);
// v1.2.0 Phase 83: close .review-board (Phase 77's flex wrapper closing divs removed —
// the flex wrappers were inside .bgrid and broke the grid layout; labels are now
// absolute-positioned siblings of .bgrid, no extra wrappers to close).
h+='</div>'; // close .review-board

// v1.0.3 patch: build the eval bar, slider, chart, nav buttons, and analyze
// button HTML as STRINGS so they can be placed in either .review-left (portrait)
// or .review-bottom (landscape) depending on orientation.

// Rich eval display — reuse formatEval() for consistency with in-game eval bar
const _re=formatEval();
// v1.2.4 round-87 (T-01, IN-05 Critical): the three draw-claim state
//   variables are declared at MODULE level (see the GAME STATE block above),
//   NOT here. Declaring them inside _renderReviewMode made them function
//   locals that shadowed the real state, and left _applyGameOver() reading
//   an identifier that was never declared at module scope — a bare
//   `showDrawClaimPrompt` read there threw
//   "ReferenceError: showDrawClaimPrompt is not defined" the first time a
//   50-move / threefold-repetition claim was detected, breaking the board
//   render. Measured: _applyGameOver('claim_50move') threw that ReferenceError
//   before this move; after it, the same call succeeds.
let _rDelta='';
// v1.2.4 round-113 (R-23): formatEval() has already bound score and delta to
// the SAME reviewStep. In particular, never substitute the batch-global _sfEval.
// v1.2.4 round-134: formatEval() binds score AND delta to the SAME reviewStep and returns the
//   cached pair even while another step is still analysing — the delta must not wait for it.
// v1.2.4 round-136: the delta is bound to the CACHED pair of this step — an engine error that
//   cleared _sfEvalReady must not hide it.
if(reviewStep>0&&_re.delta)_rDelta=' '+_re.delta;
// v1.0.4 Rev33: review eval bar now shows real-time depth (D), seldepth (SD),
// nodes, and nps — matching the main eval bar's display style. During active
// analysis (_evalLoading), the depth/seldepth/nodes/nps update in real-time
// via onEngineProgress; when analysis completes, the final values are shown.
// SD only shown when > 0 AND > depth (seldepth == depth is redundant).
// v1.0.8 PHASE 14: removed the .65rem font-size override so D/SD inherit the
// eval-bar title size (.75rem / .7rem). Keeps the bar visually uniform.
const _rBarParts=(typeof _reviewEvalBarParts==='function')?_reviewEvalBarParts():{depthStr:'',progressStr:'',wdlStr:''};
const _rDepthStr=_rBarParts.depthStr;
const _rProgressStr=_rBarParts.progressStr;
const _rWdlStr=_rBarParts.wdlStr;
// v1.0.8 PHASE 14: enlarge review eval-bar fonts and cap the bar's height
// so it never grows beyond a single line of text. Previously the bar used
// .62rem / .58rem with flex-wrap:wrap, which let long content (emoji + desc
// + score + D + SD + progress + WDL + delta) wrap to 2-3 lines and eat
// vertical space. Now:
//   - Title font: .75rem (portrait) / .7rem (landscape) — was .62 / .58
//   - Emoji: .95rem — was .78rem
//   - All child spans inherit the title size (removed the .58/.6/.65rem
//     overrides on depth/progress/WDL/delta so the bar reads uniformly)
//   - max-height + overflow:hidden + white-space:nowrap force exactly one
//     line; content that doesn't fit is clipped rather than wrapped
//   - flex-wrap removed (no longer needed)
// The landscape CSS override (.review-bottom #review-eval-bar) is updated
// to match — see index.html.tpl.
//
// v1.0.8 PHASE 20 (UX): Further enlarged fonts and min-height so text + emoji
// display fully with comfortable breathing room (was feeling cramped).
//   - Portrait eval bar: .75rem → .85rem; emoji .95rem → 1.1rem
//   - Landscape eval bar: .7rem → .8rem; emoji .95rem → 1.05rem
//   - max-height 1.9em → 2.4em (accommodate larger font + slight padding)
//   - padding 3px 8px → 5px 10px (more vertical breathing room)
//   - Analyze button font .7rem → .8rem; min-height 28px → 34px
// v1.1.0 Phase 53: Use the SAME font sizes for both portrait and landscape
// (previously portrait used .85rem/1.1rem, landscape used .8rem/1.05rem).
// The .review-bottom #review-eval-bar CSS rule also sets .8rem via !important,
// so this inline style is the fallback for when .review-bottom CSS hasn't
// loaded yet (first render).
// v1.2.3 round-24 (God Function split): eval-bar HTML extracted to
//   _buildRvEvalBarHTML() — pure function taking the pre-computed eval parts.
const _rvEvalBarHTML=_buildRvEvalBarHTML(_re, _rDelta, _rDepthStr, _rProgressStr, _rWdlStr);
// v1.2.3 round-20 (relocation): the round-19 standalone #review-batch-hint
//   line under the eval bar was replaced by a hint RIGHT-ALIGNED INSIDE the
//   "Analyze All" button itself (see _rvAnalyzeBtnInnerHTML below) — shown
//   only while _reviewAnalyzeAllActive. No separate DOM line anymore.

// Review step slider — custom slider with pixel-perfect alignment to chart data points.
// v1.1.0 Phase 54: Replaced the native <input type="range"> visual with a custom
// track/fill/thumb rendered as divs. The native input is now a transparent overlay
// (opacity:0) that handles all touch/drag/keyboard interaction.
//
// v1.1.0 Phase 54 (revision 2): Edge-to-edge alignment. Both the chart and slider
// now fill the full width — first data point at x=0 (left edge), last at x=width
// (right edge). The slider thumb center goes from 0% to 100%, matching the chart
// points exactly. The thumb (6px wide) overflows the container by 3px on each side
// at min/max; the container's overflow:visible lets the thumb show. The chart's
// first/last data point circles (r=2.75) are half-clipped by the chart container's
// overflow:hidden — this is the intended edge-to-edge look.
//
// ALIGNMENT MATH:
//   The slider wrapper has IDENTICAL CSS to the chart container (border:1px,
//   padding:2px, box-sizing:border-box, width:100%). So both have the same content
//   box width = W-6 (where W = .review-bottom content width).
//   The chart's SVG viewBox is 0 0 (W-6) _trendH with padding=0 (left/right), so:
//     - First data point at viewBox x=0 → at the left edge of the SVG content area
//     - Last data point at viewBox x=W-6 → at the right edge of the SVG content area
//   The slider container fills the wrapper's content box (width = W-6).
//   The thumb CENTER is at: calc(ratio * 100%) where ratio = reviewStep / maxStep.
//     - At ratio=0: thumbCenter = 0% = left edge = first data point ✓
//     - At ratio=1: thumbCenter = 100% = right edge = last data point ✓
//   The fill spans from 0 to the thumb's center.
// v1.2.3 round-24 (God Function split): slider HTML extracted to
//   _buildRvSliderHTML() — reads reviewStep/reviewStates module globals.
const _rvSliderHTML=_buildRvSliderHTML();

// v1.1.0 Phase 54: The slider thumb and fill positions are set via CSS calc()
// in the inline style (see _rvSliderHTML above). CSS calc() automatically
// adjusts on resize/orientation change (since 100% tracks the container width),
// so no JS post-render update is needed. This eliminates flicker on render
// and handles layout changes without requiring a re-render.

// Eval trend chart — v1.0.3 patch: in landscape, the chart now lives in
// .review-bottom which spans the FULL viewport width. This gives the chart
// a much wider canvas (edge-to-edge) than the previous design where it was
// squeezed under the board.
// v1.1.0 Phase 54 rev8: _buildEvalTrendSVG no longer takes width/height —
//   it uses a fixed viewBox="0 0 100 100" with preserveAspectRatio="xMidYMid
//   slice", so the SVG always fills the container edge-to-edge regardless of
//   the container's pixel dimensions. No width measurement needed. The chart
//   container's height (_trendH) is still needed for the container's CSS height.
// v1.0.8 PHASE 25 (portrait chart height fix): In portrait, the chart was
//   too tall (up to 200px), leaving too little room for the move list. Reduced
//   the portrait max to 120px (from 200px). Landscape unchanged (120-200px).
//   min stays 120px so the trend line + labels remain readable.
// v1.2.3 (S2703 fix): formula shared with _refreshEvalTrendChart via helper.
const _trendH = _computeTrendChartHeight();
// v1.1.0 Phase 54 rev11: Measure the existing .review-chart container's
//   clientWidth so the viewBox width == container pixel width. With
//   preserveAspectRatio="xMidYMid slice", when the viewBox aspect ratio
//   matches the container, "slice" scales 1:1 — no cropping, no gaps.
//   On first render (.review-chart doesn't exist yet), estimate from window.
let _trendW = Math.max(120, window.innerWidth - 28);
try{
  const _existingChart=document.querySelector('.review-chart');
  if(_existingChart){
    // clientWidth = content-box width (padding=0, so = border-box - 2px border)
    const _actualW=_existingChart.clientWidth;
    if(_actualW>0)_trendW=_actualW;
  }
}catch(e){/* measurement failed — use estimate */}
// v1.2.3 round-24 (God Function split): chart HTML extracted to
//   _buildRvChartHTML() — pure function taking height/width/SVG.
const _trendSVG = _buildEvalTrendSVG(_trendW, _trendH);
const _rvChartHTML=_buildRvChartHTML(_trendH, _trendW, _trendSVG);

// Nav buttons — v1.0.3 patch: wrapped in .review-nav for landscape stretching
// v1.2.3 round-24 (God Function split): nav HTML extracted to _buildRvNavHTML().
const _rvNavHTML=_buildRvNavHTML();
// v1.1.0 Phase 54 rev16: nav buttons now force scrollIntoView even when the
//   target step equals the current step (e.g. ▶ at last step, ⏮ at step 0).
//   reviewGoTo() clamps the step, so calling reviewGoTo(reviewStep) at the
//   boundary is a no-op for reviewStep but still triggers render(). The
//   _lastReviewStepScrolled guard would skip scrollIntoView in that case.
//   Fix: force _lastReviewStepScrolled=-2 in reviewGoTo so the guard always
//   fires and scrollIntoView runs.

// Analyze-all button.
// v1.0.6 FIX: _totalSteps was moveRecords.length (off-by-one — reviewStates
// includes the initial position at index 0, so a fully-analyzed game has
// moveRecords.length cache entries for steps 1..N). This caused
// "全部分析完成" to never display after PGN re-import.
// v1.0.8 PHASE 15: Analyze-all now includes step 0 (the initial position).
// Rationale: the eval of the initial position is genuinely useful — it's
// the baseline against which the first move's delta is computed, and
// without it the first move in the move list shows no delta/classification
// (the _prevMvEval=peek(0) lookup returns null). Including step 0 makes
// the move list complete and the trend chart start from x=0 with a real
// data point instead of a gap.
// _totalSteps is now moveRecords.length + 1 (steps 0..N, inclusive).
// v1.0.8 PHASE 17: Button now has id="review-analyze-btn" so _updateReviewAnalyzeBtn()
// can refresh its label in-place after each manual eval (without a full re-render).
// Previously, when the user manually evaluated each step by clicking through the
// move list, the cache was filled by onEngineEval but the button text stayed at
// "Analyze All Steps N (k/N+1)" instead of switching to "All Analyzed" once
// complete. The id + helper function close this gap.
// v1.2.3 round-47 (S1481): removed the unused _cachedCount/_totalSteps/
//   _allCached locals — nothing here reads them anymore; the analyze-all
//   button logic lives in _buildRvAnalyzeBtnHTML() (which computes its own
//   copies), so only the call below remains.
// v1.0.8 PHASE 20 (UX): Enlarged font .7rem → .8rem and min-height 28px → 34px
// so the button text + emoji display fully with comfortable breathing room.
// v1.2.3 round-24 (God Function split): analyze button HTML extracted to
//   _buildRvAnalyzeBtnHTML().
const _rvAnalyzeHTML=_buildRvAnalyzeBtnHTML();

// v1.0.8 PHASE 18 Task 2 (HISTORICAL — the virtual list this describes was
// disabled in v1.1.0 Phase 54 rev14 and its bookkeeping removed in v1.2.3
// round-48 (RED-7); kept for design rationale): Enable virtual list when the
// move list exceeds the
// threshold. When enabled, only the visible window (plus overscan) is rendered
// as DOM nodes; the rest are represented by top/bottom spacer <div>s so the
// scrollbar still reflects the full content height.
//
// v1.0.8 PHASE 18 Task 3 (bug fix): Only force the window to contain the
// active step when reviewStep CHANGED (not on every render). Previously, every
// render forced the window to the active step — discarding the user's scroll
// position and causing a flicker (active-step rows → blank spacer → user-scrolled
// rows). Now we track _lastRenderReviewStep and only re-center when the step
// v1.1.0 Phase 54 rev14: Virtual list disabled (RV_VIRTUAL_THRESHOLD=Infinity).
//   Always render the full move list — no windowing, no spacers.
// v1.2.3 round-48 (RED-7): _rvVirtualState window bookkeeping removed — the
//   pipeline is disabled by design, so the per-render window recompute (which
//   always produced the full range) was pure overhead. The range is now
//   computed directly.
const _rvStart=0;
const _rvEnd=moveRecords.length;

// v1.1.0 Phase 53 (round-12 S3923 cleanup): Unified layout — both portrait and
// landscape close .review-left, emit .review-moves, close .review-top, then open
// .review-bottom with the eval bar + slider + chart + nav + analyze controls.
// The previous if/else produced identical markup in both branches; the only
// remaining orientation-specific logic is the cell-width calculation above.
h+='</div>'; // close .review-left
// v1.0.8 PHASE 18 Task 2: _buildReviewMovesInnerHTML centralizes the row-rendering
// code and the virtual-list spacer logic in one place.
h+='<div class="review-moves" id="reviewMovesList">';
h+=_buildReviewMovesInnerHTML(_rvStart,_rvEnd);
h+='</div>'; // close .review-moves
h+='</div>'; // close .review-top
// .review-bottom: full-width chart + controls, edge-to-edge
h+='<div class="review-bottom">';
h+=_rvEvalBarHTML;
h+=_rvSliderHTML;
h+=_rvChartHTML;
h+=_rvNavHTML;
h+=_rvAnalyzeHTML;
h+='</div>'; // close .review-bottom
h+='</div></div>'; // close .review-body, .review-overlay
return{h,done:false};
} // end _renderReviewMode

/**
 * v1.2.0 Phase 82++: Render the main game board grid (file/rank labels + 8×8 cells).
 *
 * Extracted from renderInternal() to further reduce God Function size. Renders:
 *   - File labels (a-h) row above the board
 *   - Rank labels (1-8) column left of the board
 *   - .bgrid container with 8×8 square cells
 *   - Per cell: background color, piece glyph, legal-move dot/ring, castling-rook
 *     marker, check highlight, castle-rights (🔁) and en-passant (⚡) badges,
 *     square coordinate label
 *
 * Uses global state only (gameState, selectedSquare, legalMvs, legalSet, lastMove,
 * reviewMode, CELL, SQ_SEL, LBL_*, SYM, etc.). The flip flag and control map (cm)
 * are passed as parameters because they are local to renderInternal.
 *
 * @param {string} h - Current HTML string
 * @param {boolean} flip - Whether the board is flipped (playerColor === 'black')
 * @param {Object|null} cm - Cached control map (from cachedCtrlMap)
 * @returns {string} h with board grid HTML appended
 */
function _renderBoardGrid(h, flip, cm){
// round-108 (7.4): S4624 — the per-file span map is built first, then spliced.
const _fileLblSpans=(flip?'hgfedcba':'abcdefgh').split('').map(f=>`<span style="width:${CELL}px">${f}</span>`).join('');
h+=`<div class="flbl" style="margin-left:28px">${_fileLblSpans}</div>`;
// round-108 (7.4): S4624 — same lift for the rank labels.
const _rankLblSpans=(flip?'12345678':'87654321').split('').map(r=>`<span style="height:${CELL}px">${r}</span>`).join('');
h+=`<div style="display:flex"><div class="rlbl">${_rankLblSpans}</div>`;
h+=`<div class="bwrap"><div class="bgrid" id="board-grid" role="grid" aria-label="${T('a11y_board')}" style="grid-template-columns:repeat(8,${CELL}px);grid-template-rows:repeat(8,${CELL}px)">`;
// Determine check state for king highlighting
let _checkKingPos=getCheckKingPos(gameState);
// v1.0.6: Identify castling rook squares for the selected king (if any).
// These squares get a distinct golden ring marker so the user knows they
// can click the rook to trigger castling (essential for Chess960).
// v1.0.6 OPTIMIZATION: _getCastlingRookSquares() was redundantly re-iterating
// legalMvs and re-calling chess960CastlingRookMove() to reconstruct the 'side'
// field that _computeCastlingRookSetForSelection already computed but discarded.
// Since renderInternal only needs the Set of row*8+col keys (the .side field
// was never used), we now call _computeCastlingRookSetForSelection directly.
const _castlingRookSet=_computeCastlingRookSetForSelection(selectedSquare,legalMvs);
// v1.0.8 PHASE 3: Compute visible 🔁 / ⚡ markers ONCE per render pass.
// These are derived from gameState.castlingRights / gameState.enPassantTarget
// (during play) or from the user's setupCastleMarks / setupEpMark (during
// setup mode). See computeVisibleCastleMarks/computeVisibleEpMark in
// game-logic.js. The markers display in setup and play modes.
// In review mode the main board is covered by the .review-overlay (a
// 98%-opaque fixed-position layer), so we skip the computation for the main
// board here as a minor performance optimization — the review board renders
// its own markers from rs.state.
const _visibleCastleMarks=(!reviewMode&&typeof computeVisibleCastleMarks==='function')?computeVisibleCastleMarks(gameState):new Set();
const _visibleEpMark=(!reviewMode&&typeof computeVisibleEpMark==='function')?computeVisibleEpMark(gameState):null;
// v1.2.4 round-180 (A01): every visual row is wrapped in a role="row"
//   container (display:contents keeps it out of the grid layout) so the
//   role="grid" -> role="row" -> role="gridcell" ownership chain holds.
//   (A02) each cell carries its spoken aria-label (file+rank, piece,
//   selected/legal state), aria-selected and the single roving tab stop
//   from a11yTabFor() -- in review mode the covered main board emits no
//   tabindex="0" cell at all (B05 degradation path).
const _a11yRowOpen='<div role="row" style="display:contents">';
const _a11yInReview=(typeof reviewMode!=='undefined'&&reviewMode);
const _a11ySelSq=selectedSquare;
for(let r=0;r<8;r++){h+=_a11yRowOpen;for(let c=0;c<8;c++){
const rr=flip?7-r:r;const cc=flip?7-c:c;
const p=gameState.board[rr][cc];const isL=(r+c)%2===0;
const _a11ySel=!!(_a11ySelSq&&rr===_a11ySelSq.row&&cc===_a11ySelSq.col);
const _a11yLeg=legalSet.has(rr*8+cc);
const _a11yTab=_a11yInReview?-1:a11yTabFor(rr,cc);
let bg=_getSqBg(rr,cc,cm,isL,lastMove);if(selectedSquare&&rr===selectedSquare.row&&cc===selectedSquare.col)bg=SQ_SEL;
const lastFrom=lastMove&&rr===lastMove.from.row&&cc===lastMove.from.col;
const lastTo=lastMove?.to.row===rr&&lastMove.to.col===cc;
const isLegal=legalSet.has(rr*8+cc);
const isCheckSq=_checkKingPos&&rr===_checkKingPos.row&&cc===_checkKingPos.col;
const isCastlingRook=_castlingRookSet.has(rr*8+cc);
// v1.0.8 PHASE 3: visible markers (work in all modes — setup, play, review)
const hasCastleMark=_visibleCastleMarks.has(String(rr*8+cc));
const hasEpMark=_visibleEpMark?.row===rr&&_visibleEpMark.col===cc;
const lbl=String.fromCodePoint(97+cc)+(8-rr);
h+=`<div class="sq${lastFrom?' last-from':''}${lastTo?' last-to':''}${isCheckSq?' in-check':''}${isCastlingRook?' castle-rook':''}" role="gridcell" aria-label="${a11ySqLabel(rr,cc,p,_a11ySel,_a11yLeg,isCastlingRook)}" aria-selected="${_a11ySel?'true':'false'}" tabindex="${_a11yTab}" style="background:${bg}" data-r="${rr}" data-c="${cc}" onclick="sqClick(${rr},${cc})">`;
h+=`<span class="lbl" aria-hidden="true" style="color:${isL?LBL_LIGHT:LBL_DARK};-webkit-text-stroke:.6px ${isL?LBL_STROKE_LIGHT:LBL_STROKE_DARK};paint-order:stroke fill;text-shadow:0 0 2px ${isL?LBL_STROKE_LIGHT:LBL_STROKE_DARK}">${lbl}</span>`;
// v1.0.8 PHASE 22: landing animation removed — the Web Animations API
//   overlay (created in animateMove) handles the entire piece-move motion.
//   The destination square's piece is rendered normally here; the overlay
//   sits on top until animateMove's _finishAnim removes it.
if(p){
h+=`<span class="pc ${p.color==='white'?'w':'bk'}" aria-hidden="true">${SYM[p.color][p.type]}</span>`;
}
if(isLegal&&!p)h+=`<div class="dot"></div>`;
if(isLegal&&p&&!isCastlingRook)h+=`<div class="ring"></div>`;
// v1.0.6: Castling rook marker — a golden dashed ring (distinct from the
// solid green capture ring) that signals "click me to castle". Style
// matches the existing ring/dot design language (CSS in index.html.tpl).
if(isCastlingRook)h+=`<div class="castle-ring" aria-hidden="true"></div>`;
// v1.0.8 PHASE 3: 🔁 castle-rights marker and ⚡ en-passant marker.
// Both render as a small badge anchored to the bottom-right corner of the
// square, so they don't obstruct the piece glyph (centered) or the legal-
// move ring (also centered). See .sq .setup-castle-mark / .sq .setup-ep-mark
// in index.html.tpl for the styling.
// These markers now display in ALL modes (setup, play, review), derived from
// gameState.castlingRights / gameState.enPassantTarget by computeVisibleCastleMarks
// / computeVisibleEpMark (called once per render pass above). Markers auto-
// remove when the underlying rights/target are lost (e.g., after the king or
// rook moves, or after the en-passant opportunity passes).
if(hasCastleMark)h+=`<span class="setup-castle-mark" aria-hidden="true">🔁</span>`;
if(hasEpMark)h+=`<span class="setup-ep-mark" aria-hidden="true">⚡</span>`;
h+=`</div>`}h+=`</div>`}
h+=`</div>`;
return h;
} // end _renderBoardGrid

/**
 * v1.2.0 Phase 82++: Render the setup mode panel (piece buttons, color/turn selectors,
 * undo/redo/reset/clear buttons, copy/import FEN buttons, setup errors).
 *
 * Extracted from renderInternal() to further reduce God Function size. Renders the
 * setup-mode control panel below the board when setupMode is true. The panel allows
 * the user to place/remove pieces, toggle castle-rights (🔁) and en-passant (⚡)
 * markers, select piece color and side-to-move, undo/redo setup actions, reset/clear
 * the board, and copy/import FEN.
 *
 * Uses global state only (setupMode, gameState, CELL, T, setupPiece, setupColor,
 * setupMarkerMode, setupHistory, setupRedoStack, setupErrors, etc.).
 *
 * @param {string} h - Current HTML string
 * @returns {string} h with setup panel HTML appended (if setupMode is true)
 */
function _renderSetupPanel(h){
if(setupMode){
const spPieces=[{t:'pawn',w:'♙\uFE0E',b:'♟\uFE0E'},{t:'knight',w:'♘\uFE0E',b:'♞\uFE0E'},{t:'bishop',w:'♗\uFE0E',b:'♝\uFE0E'},{t:'rook',w:'♖\uFE0E',b:'♜\uFE0E'},{t:'queen',w:'♕\uFE0E',b:'♛\uFE0E'},{t:'king',w:'♔\uFE0E',b:'♚\uFE0E'}];
// v1.0.8: Ensure setupCastleMarks (Set) and setupEpMark ({row,col}|null) exist
// on gameState. They are the source of truth for the manual 🔁 castle markers
// and the ⚡ en-passant marker. Initialize once per setup session if missing.
if(!gameState.setupCastleMarks||!(gameState.setupCastleMarks instanceof Set))gameState.setupCastleMarks=new Set();
if(typeof gameState.setupEpMark==='undefined')gameState.setupEpMark=null;
h+=`<div class="setup-panel" style="width:${8*CELL+8}px;max-width:100%;box-sizing:border-box"><div class="setup-row" style="justify-content:flex-start"><span class="setup-label">${T('piece')}</span>`;
// v1.0.8 PHASE 8: piece buttons toggle — clicking the already-selected piece
// again deselects it (sets setupPiece=null). This matches the behavior of the
// 🔁 and ⚡ marker buttons.
// v1.2.4 round-122 (R122-01): 颜色被返回键取消后 setupColor===null（round114-back-runtime-contract 钉住该状态），
// 而 setupClick() 按 setupColor||'white' 落子；面板必须渲染同一个有效颜色，
// 否则棋子字形显示为黑、颜色行无高亮，摆出来却是白棋。
const _effSetupColor=setupColor||'white';
for(const p of spPieces)h+=`<button class="setup-btn${setupPiece===p.t?' act':''} ${_effSetupColor==='white'?'sw':'sb'}" onclick="setupPiece=(setupPiece==='${p.t}'?null:'${p.t}');render()">${_effSetupColor==='white'?p.w:p.b}</button>`;
// v1.0.8: 🔁 castle-rights marker toggle + ⚡ en-passant marker toggle.
// v1.0.8 PHASE 8: 🗑️ delete button is MUTUALLY EXCLUSIVE with 🔁 and ⚡ markers.
// Selecting 🗑️ clears any active marker mode, and selecting a marker clears 🗑️.
// Piece selection and marker selection remain independent (can co-exist),
// but 🗑️ cannot co-exist with either marker because deleting a piece also
// clears its markers — mixing them would be confusing.
h+=`<button class="setup-btn${setupMarkerMode==='castle'?' act':''}" onclick="HapticManager.fire(&apos;BUTTON_PRESS&apos;);setupMarkerMode=(setupMarkerMode==='castle'?null:'castle');if(setupMarkerMode&&setupPiece==='delete')setupPiece=null;render()" title="${T('setup_castle_marker_tip')}" aria-label="${T('setup_castle_marker')}" style="font-size:1.2rem">🔁</button>`;
h+=`<button class="setup-btn${setupMarkerMode==='ep'?' act':''}" onclick="HapticManager.fire(&apos;BUTTON_PRESS&apos;);setupMarkerMode=(setupMarkerMode==='ep'?null:'ep');if(setupMarkerMode&&setupPiece==='delete')setupPiece=null;render()" title="${T('setup_ep_marker_tip')}" aria-label="${T('setup_ep_marker')}" style="font-size:1.2rem;font-variant-emoji:emoji;-webkit-font-variant-emoji:emoji">⚡</button>`;
h+=`<button class="setup-del${setupPiece==='delete'?' act':''}" onclick="setupPiece=(setupPiece==='delete'?null:'delete');if(setupPiece==='delete')setupMarkerMode=null;render()">🗑️</button></div>`;
// v1.0.8: small-font usage hints for the two new marker buttons.
h+=`<div class="setup-row" style="justify-content:center;gap:8px;margin-top:2px"><span style="font-size:.62rem;color:var(--muted);line-height:1.3;text-align:center;flex:1 1 100%;word-break:break-word">${T('setup_castle_marker_tip')}</span></div>`;
h+=`<div class="setup-row" style="justify-content:center;gap:8px;margin-top:2px"><span style="font-size:.62rem;color:var(--muted);line-height:1.3;text-align:center;flex:1 1 100%;word-break:break-word">${T('setup_ep_marker_tip')}</span></div>`;
h+=`<div class="setup-row"><span class="setup-label">${T('color')}</span><button class="setup-clr${_effSetupColor==='white'?' act':''}" onclick="setupColor='white';render()">${T('white_side')}</button><button class="setup-clr${_effSetupColor==='black'?' act':''}" onclick="setupColor='black';render()">${T('black_side')}</button></div>`;
h+=`<div class="setup-row"><span class="setup-label">${T('turn_side')}</span><button class="setup-clr${gameState.currentTurn==='white'?' act':''}" onclick="gameState.currentTurn='white';_refreshStateAfterSetup(gameState);render()">${T('white_side')}</button><button class="setup-clr${gameState.currentTurn==='black'?' act':''}" onclick="gameState.currentTurn='black';_refreshStateAfterSetup(gameState);render()">${T('black_side')}</button></div>`;
h+=`<div class="setup-row" style="justify-content:center;gap:12px"><button class="btn" onclick="undoSetupClick()"${setupHistory.length===0?' disabled style="opacity:0.4"':''}><span style="font-size:1.4rem">↩️</span> ${T('undo_setup')}</button><button class="btn" onclick="redoSetupClick()"${setupRedoStack.length===0?' disabled style="opacity:0.4"':''}><span style="font-size:1.4rem">↪️</span> ${T('redo_setup')}</button><button class="btn" onclick="gameState=initState();gameState.moveHistory=[];setupErrors=[];setupHistory=[];setupRedoStack=[];gameState.setupCastleMarks=new Set([String(7*8+0),String(7*8+7),String(0*8+0),String(0*8+7)]);gameState.setupEpMark=null;render()"><span style="font-size:1.4rem">♻️</span> ${T('reset_board')}</button><button class="btn" onclick="for(let r=0;r<8;r++)for(let c=0;c<8;c++)gameState.board[r][c]=null;gameState.wk=null;gameState.bk=null;gameState.enPassantTarget=null;gameState.halfMoveClock=0;gameState.setupCastleMarks=new Set();gameState.setupEpMark=null;_refreshStateAfterSetup(gameState);setupErrors=[];setupHistory=[];setupRedoStack=[];render()"><span style="font-size:1.4rem">🧹</span> ${T('clear_board')}</button></div><div class="setup-row" style="justify-content:center;gap:8px;margin-top:6px"><button class="btn" onclick="copyFEN()"><span style="font-size:1.4rem">📝</span> ${T('copy_fen_btn')}</button><button class="btn" onclick="_importFENWithSaveCheck()"><span style="font-size:1.4rem">📋</span> ${T('import_fen_btn')}</button></div></div>`;
// round-108 (7.4): S4624 — the <li> map is built first. It is still built even
//   when setupErrors is empty (an empty array maps to an empty string), which
//   matches the original expression's evaluation exactly.
const _setupErrItems=setupErrors.map(e=>`<li>${_esc(e)}</li>`).join('');
if(setupErrors.length>0)h+=`<div class="setup-errors" role="alert"><strong>${T('setup_error_title')}</strong><ul>${_setupErrItems}</ul><button class="btn" onclick="setupErrors=[];render()" style="margin-top:4px">${T('understood')}</button></div>`;
}
return h;
} // end _renderSetupPanel

/**
 * v1.2.0 Phase 82++: Render the side panel (control info, ECO info, move history, tips).
 *
 * Extracted from renderInternal() to further reduce God Function size. Renders the
 * right-side .panel container with four cards:
 *   1. Control info card (when showCtrlMap is on) — square control breakdown
 *   2. ECO opening info card (when _ecoEnabled and not Chess960)
 *   3. Move history card — PGN-format move list with copy/export/stats buttons
 *   4. Tips card — chess principles
 *
 * Uses global state only (showCtrlMap, gameState, playerColor, _ecoEnabled,
 * gameVariant, moveRecords, showVariations, etc.). The infoSq, infoCtrl, and oppC
 * values are passed as parameters because they are local to renderInternal.
 *
 * @param {string} h - Current HTML string
 * @param {Object|null} infoSq - Hovered or selected square ({row, col} or null)
 * @param {Object|null} infoCtrl - Control map entry for infoSq ({white, black} or null)
 * @param {string} oppC - Opponent color ('white' or 'black')
 * @returns {string} h with side panel HTML appended
 */
// v1.2.4 round-108 (7.3): the control-info card body, shared by the full-page
//   renderer (_renderSidePanel) and the lightweight hover path
//   (_updateCtrlInfoPanel). They had each built the same card independently —
//   card-t + five .crow rows + the .plist controller list — and they had ALREADY
//   DIVERGED: only the lightweight path carried the v1.1.0 Phase 53 king filter
//   ("Exclude a king from the control list if the target square is controlled by
//   the opposite color — the king cannot legally move there, so listing it as a
//   controller would misrepresent an illegal king move as a valid control").
//   So a full render listed such a king as a controller while a hover on the same
//   square did not — and the symptom only appeared on the lightweight path (hover,
//   then refresh to see it change), which is why it went unnoticed.
//   The shared function carries the filter, so the Phase 53 intent is now the
//   behaviour of BOTH paths.
//   This is the same class of drift round-100 (T-39) hit in undoMove's inline
//   fallback, and the reason two copies of a template are a liability even when
//   they start identical.
function _ctrlInfoCardHTML(infoSq, infoCtrl, oppC){
  if(!infoSq)return `<div class="card-t"><span class="ico">📍</span>${T('ctrl_info')}</div><div style="color:var(--muted);font-size:.85rem">${T('click_sq')}</div>`;
  const al=posAlg(infoSq);const pc=gameState.board[infoSq.row][infoSq.col];
  const wt=infoCtrl?infoCtrl.white.length:0;const bt=infoCtrl?infoCtrl.black.length:0;
  const myCtrl=playerColor==='white'?wt:bt;const opCtrl=playerColor==='white'?bt:wt;const netCtrl=myCtrl-opCtrl;
  let h=`<div class="card-t"><span class="ico">📍</span>${T('ctrl_info')}</div>`;
  h+=`<div class="crow"><span class="lb">${T('cur_square')}</span><span class="vl">${al} ${pc?pieceName(pc.type):''}</span></div>`;
  h+=`<div class="crow"><span class="lb">${T('total_ctrl')}</span><span class="vl">${wt+bt}</span></div>`;
  h+=`<div class="crow"><span class="lb">${T('my_ctrl')}</span><span class="vl b">${myCtrl}</span></div>`;
  h+=`<div class="crow"><span class="lb">${T('op_ctrl')}</span><span class="vl r">${opCtrl}</span></div>`;
  h+=`<div class="crow"><span class="lb">${T('net_ctrl')}</span><span class="vl ${netCtrl>0?'b':netCtrl<0?'r':''}">${netCtrl>0?'+':''}${netCtrl}</span></div>`;
  if(infoCtrl){
    h+=`<div class="plist">`;
    // v1.1.0 Phase 53 (revision): exclude a king from the control list when the
    //   target square is controlled by the opposite colour — the king cannot
    //   legally move there, so listing it would misrepresent an illegal king move
    //   as a valid control.
    for(const c of infoCtrl[playerColor]){
      if(c.piece.type==='king' && infoCtrl[oppC].length>0)continue;
      h+=`<div class="pitem"><span class="dot2 b"></span>${pieceName(c.piece.type)}@${posAlg(c.position)}</div>`;
    }
    for(const c of infoCtrl[oppC]){
      if(c.piece.type==='king' && infoCtrl[playerColor].length>0)continue;
      h+=`<div class="pitem"><span class="dot2 r"></span>${pieceName(c.piece.type)}@${posAlg(c.position)}</div>`;
    }
    h+=`</div>`;
  }
  return h;
}
// v1.2.4 round-180 (A07/B03): remembered roving tab stop of the move listbox
//   (MoveRecord index). Kept across renders so a Tab back into the list lands
//   on the same move; reset with the game state (0 = first move option).
let _a11yMoveCur=0;
function _renderSidePanel(h, infoSq, infoCtrl, oppC){
h+=`<div class="panel">`;
// Control info
if(showCtrlMap){
// round-108 (7.3): body comes from the shared helper; this path only wraps it in
//   the card element. The helper now applies the Phase 53 king filter here too —
//   this path previously omitted it while the hover path applied it.
h+=`<div class="card" id="ctrl-info-card">`+_ctrlInfoCardHTML(infoSq,infoCtrl,oppC)+`</div>`;}
// ECO Opening Info (only when _ecoEnabled)
// v1.0.6: Also suppress in Chess960 mode (no fixed opening theory).
if(_ecoEnabled&&!(gameVariant !== undefined&&gameVariant==='chess960')){
const ecoInfo=queryECO(gameState);
if(ecoInfo){h+=`<div class="card"><div class="card-t"><span class="ico">📖</span>${T('eco_id')}</div><div style="padding:12px"><div style="display:flex;align-items:center;gap:8px;margin-bottom:8px"><span class="opening-tag">${_esc(ecoInfo.id)}</span><span style="font-weight:600;font-size:.9rem">${_esc(ecoInfo.name)}</span></div><div style="color:var(--muted);font-size:.82rem">${_esc(ecoInfo.family)}</div></div></div>`}
}

// Move history
h+=`<div class="card"><div class="card-t"><span class="ico">📜</span>${T('move_history')}<button class="btn" style="margin-left:auto;padding:3px 10px;font-size:.7rem;min-height:24px" onclick="copyMoveHistory()" title="${T('copy_review_pgn')}">📝 PGN</button><button class="btn" style="margin-left:4px;padding:3px 10px;font-size:.7rem;min-height:24px" onclick="exportPGNToFile()" title="${T('export_pgn')}">💾</button><button class="btn" style="margin-left:4px;padding:3px 10px;font-size:.7rem;min-height:24px" onclick="openStatsPage()" title="${T('stats')}">📊</button><div class="toggle" role="switch" tabindex="0" aria-checked="${showVariations?'true':'false'}" aria-label="${T('variation_toggle')}" data-a11y-key="toggle:side_variations" style="margin-left:6px;padding:2px 6px;font-size:.65rem" onclick="showVariations=!showVariations;HapticManager.fire(showVariations?'TOGGLE_ON':'TOGGLE_OFF');render()"><span>${T('variation_toggle')}</span><div class="toggle-sw sm${showVariations?' on':''}"></div></div></div><div class="mlist" role="${(typeof moveRecords!=='undefined'&&moveRecords.length)?'listbox':'group'}" aria-label="${T('move_history')}">`;
// v1.0.3: Use _importedStartMoveNum as the move-pair number offset, so PGN
// imports with [FEN "... w ... 4"] display "4. <move> 5. <move>" instead of
// "1. <move> 2. <move>". Defaults to 1 (standard initial position).
const _mvStartOffset=(typeof _importedStartMoveNum!=='undefined'&&_importedStartMoveNum>0)?_importedStartMoveNum:1;
// v1.0.3: pairs store the moveRecords index `i` so the onclick handlers can
// compute the correct reviewStep (= i + 1, since reviewStates[0] is the
// starting position) regardless of the FEN-based move-number offset.
const pairs=[];for(let i=0;i<moveRecords.length;i+=2){pairs.push({n:Math.floor(i/2)+_mvStartOffset,wi:i,bi:i+1,w:moveRecords[i],b:moveRecords[i+1]})}
// v1.2.4 round-180 (A07/B03): the move list is a listbox of roving-tabindex
//   options. Exactly one .mw/.mb carries tabindex="0"; ArrowUp/Down/Home/End
//   move the roving stop (B04) and data-a11y-key lets B01 restore focus on
//   the same move after the review overlay re-renders.
const _a11yMoveOpts=[];
for(const pr of pairs){if(pr.w||pr.w===null)_a11yMoveOpts.push(pr.wi);if(pr.b)_a11yMoveOpts.push(pr.bi);}
const _a11yMoveOn=_a11yMoveOpts.indexOf(_a11yMoveCur)>=0?_a11yMoveCur:(_a11yMoveOpts.length?_a11yMoveOpts[0]:0);
const _a11yMoveAttr=function(k){return ' role="option" aria-selected="'+(k===_a11yMoveOn?'true':'false')+'" tabindex="'+(k===_a11yMoveOn?0:-1)+'" data-a11y-key="move:'+k+'"';};
for(const pr of pairs){h+='<div class="mrow" role="presentation"><span class="mnum">'+pr.n+'.</span>';if(pr.w){h+='<span class="mw"'+_a11yMoveAttr(pr.wi)+' onclick="if(!isAIThinking&&!setupMode&&!reviewMode){showNewGameDialog=false;enterReview();reviewGoTo('+(pr.wi+1)+');event.stopPropagation()}">'+_esc(pr.w.notation)+(pr.w.time?'<span style="font-size:.6rem;color:var(--muted);margin-left:2px">'+pr.w.time+'s</span>':'')+'</span>';if(showVariations&&pr.w&&pr.w.variations&&pr.w.variations.length>0){h+=_formatVariationGroups(pr.w.variations,pr.n,true);}}else{if(pr.w===null){const _wStep=(function(){const _sk=(typeof _getSkippedMoveRecordIdx==='function')?_getSkippedMoveRecordIdx():null;const _skipped=(_sk&&_sk.size>0)?_sk.has(pr.wi):!(pr.wi===0&&reviewBaseState&&reviewBaseState.currentTurn==='black');return _skipped?(pr.wi+1):0;})();h+='<span class="mw"'+_a11yMoveAttr(pr.wi)+' style="opacity:.55;font-style:italic;cursor:pointer;border-bottom:1px dotted rgba(100,116,139,.45)" onclick="if(!isAIThinking&&!setupMode&&!reviewMode){showNewGameDialog=false;enterReview();reviewGoTo('+_wStep+');event.stopPropagation()}" title="'+T('white_concedes_move')+' · '+T('enter_review_hint')+'">...</span>';}}if(pr.b){h+='<span class="mb"'+_a11yMoveAttr(pr.bi)+' onclick="if(!isAIThinking&&!setupMode&&!reviewMode){showNewGameDialog=false;enterReview();reviewGoTo('+(pr.bi+1)+');event.stopPropagation()}">'+_esc(pr.b.notation)+(pr.b.time?'<span style="font-size:.6rem;color:var(--muted);margin-left:2px">'+pr.b.time+'s</span>':'')+'</span>';if(showVariations&&pr.b&&pr.b.variations&&pr.b.variations.length>0){h+=_formatVariationGroups(pr.b.variations,pr.n,false);}}h+='</div>'}
if(!pairs.length)h+=`<div style="color:var(--muted);font-size:.85rem;cursor:pointer;padding:4px 0;text-decoration:underline dotted rgba(100,116,139,.4);text-underline-offset:3px" onclick="if(!isAIThinking&&!setupMode&&!reviewMode){showNewGameDialog=false;enterReview();event.stopPropagation()}" title="${T('enter_review_hint')}">${T('no_moves')}</div>`;
h+=`</div></div>`;
// Tips
h+=`<div class="card"><div class="card-t"><span class="ico">💡</span>${T('chess_tips')}</div><div class="tips">`;
h+=_principlesHTML();
h+=`</div></div>`;
h+=`</div></main>`;
return h;
} // end _renderSidePanel

/**
 * v1.2.1: Compute the render state shared across all render sub-functions.
 * Fixes critical scoping bug where oppC/flip/cm/infoSq/infoCtrl were declared
 * inside _renderHeader() and inaccessible to other sub-functions.
 */
function _computeRenderState(){
if(!gameState||!gameState.board){console.error('renderInternal: gameState is invalid, resetting');gameState=initState();stateHistory=[];_redoStack=[];}
if(setupMode){gameOver=null;_gameOverStatusKey=null;}
if(gameOver&&_gameOverStatusKey){const _reLocStr=_gameOverStrFromStatus(_gameOverStatusKey);if(_reLocStr)gameOver=_reLocStr;}
if(!gameOver&&!setupMode&&!isAIThinking&&!reviewMode){// v1.2.4 round-87 (T-05): the status cache key MUST include the move
//   counters, not only hash+side. computeHash() covers the board,
//   side and castling/ep, but NOT halfMoveClock and NOT the
//   repetition count — so the cached status survived a 50-move or
//   threefold-repetition transition and the draw-claim prompt was
//   never raised (or was raised one move late).
const _gsKey=(gameState.posKey||gameState.hash)+'|'+gameState.currentTurn+'|'+gameState.halfMoveClock+'|'+(gameState.posCount?(gameState.posCount.get(gameState.posKey)||0):0);if(_cachedStatusKey!==_gsKey){_cachedStatus=gameStatus(gameState);_cachedStatusKey=_gsKey;}_applyGameOver(_cachedStatus);}
// v1.2.3 round-18 (perf): skip the main-board control map entirely in review
//   mode — the main board isn't rendered then, and the review board maintains
//   its own cache key below. Previously both paths shared cachedCtrlKey/
//   cachedCtrlMap and ping-ponged between the main and review position
//   hashes, forcing TWO full getCtrlMap() recomputes per render while
//   reviewing with 🌈 enabled.
let cm=null;
if(showCtrlMap&&!reviewMode){
  const ctrlKey=gameState.hash;
  if(ctrlKey!==cachedCtrlKey){cachedCtrlMap=getCtrlMap(gameState.board);cachedCtrlKey=ctrlKey;}
  cm=cachedCtrlMap;
}
const infoSq=hoveredSquare||selectedSquare;let infoCtrl=null;
if(infoSq&&cm){const e=cm[infoSq.row][infoSq.col];if(e)infoCtrl=e;}
const oppC=OPP_COLOR[playerColor];
// v1.2.4 round-94 (P1-40): XOR keeps the original black-to-move-down
//   default while allowing a pure camera flip that does NOT change sides.
const flip=(playerColor==='black')!==(typeof boardFlipped!=='undefined'&&boardFlipped);
return {cm, infoSq, infoCtrl, oppC, flip};
} // end _computeRenderState

// v1.2.4 round-85 review-3 (SonarCloud S7721+S2486, PR #64): extracted from
//   _renderHeader to module scope — inner functions that reference nothing
//   from the enclosing scope belong at the outer scope (S7721; _hdrLevelBadge
//   moves along because after the move it references only globals too), and
//   the catch is comment-only — the SonarJS-accepted form for a deliberately
//   ignored exception — with the default level returned after the try/catch.
//   Still evaluated lazily: only when the SL7 button is actually rendered.
function _hdrSlBadgeLevel(){
  try{
    if(typeof engineSettingsData!=='undefined'&&(engineSettingsData?.skillLevel)!=null){return engineSettingsData.skillLevel;}
    else if(typeof AndroidBridge!=='undefined'&&AndroidBridge.getEngineSkillLevel){return AndroidBridge.getEngineSkillLevel();}
  }catch(_e){
    // The badge value is cosmetic — a failing lookup (unavailable bridge,
    // unexpected type) must not break the header render; the exception is
    // deliberately ignored and the default level is returned below.
  }
  return 20;
}
function _hdrLevelBadge(l){
  if(l.id===8)return '⚙️';
  if(l.id===7)return 'SL'+_hdrSlBadgeLevel();
  return l.id;
}

// v1.2.4 round-152 (S04): king span styles extracted to constants — identical
//   strings were inlined four times across the AI and player bars.
// v1.2.4 round-153 (O01): MODULE scope — _renderHeader(), _renderAIBar() and
//   _renderPlayerBar() all read them. A header-local const made every render
//   with the AI/player bars throw ReferenceError (error page instead of board).
// v1.2.4 round-180 (A08/C06): decorative bar glyphs are aria-hidden and use
//   the theme tokens (white king readable on silver, black king gold plaque).
const _KING_W_HTML='<span aria-hidden="true" style="color:var(--king-w-color,#E8E8F0);-webkit-text-stroke:.3px rgba(30,15,0,.85);text-shadow:var(--king-w-shadow,0 0 .8px rgba(30,15,0,.55))">♔&#xFE0E;</span>';
const _KING_B_HTML='<span aria-hidden="true" style="color:var(--king-b-color,#1A1A2E);background:var(--king-b-bg,transparent);padding:var(--king-b-pad,0);border-radius:var(--king-b-radius,0);-webkit-text-stroke:.3px rgba(255,230,150,.85);text-shadow:var(--king-b-shadow,none)">♚&#xFE0E;</span>';

/**
 * v1.2.0 Phase 82++: Render the header toolbar (app title, eval display, difficulty
 * selector, new game / free play / sound / FEN / import / setup buttons).
 *
 * Extracted from renderInternal() to further reduce God Function size. Computes the
 * eval display (emoji, description, score, depth, seldepth, nodes, nps) and builds
 * the .hdr toolbar HTML string. This is the FIRST h contribution — the function
 * initializes h and returns it.
 *
 * Uses global state only (formatEval, _sfDepth, _sfSeldepth, _evalLoading,
 * _lastProgressNodes, _lastProgressNps, T, _lang, setupMode, isAIThinking,
 * getAI_LEVELS, getEffectiveAILevel, playerColor, soundOn, etc.).
 *
 * @returns {string} h — the header toolbar HTML string (caller continues appending)
 */
function _renderHeader(){
// v1.2.4 round-180 (A03/B05): real <header> landmark; in review mode it is
//   inert + aria-hidden so the modal overlay owns keyboard focus.
const _hdrA11yAttr=reviewMode?' inert aria-hidden="true"':'';
const _fe=formatEval();const pe=_fe.emoji,pd=_fe.desc,scoreStr=_fe.score;
// v1.0.4 Rev33: display "D15 SD22" — depth + seldepth (tactical depth).
// SD only shown when > 0 AND > depth (seldepth == depth is redundant).
const _hdrDepthStr=_sfDepth>0?'<span style="font-size:.65rem;color:var(--muted);margin-left:4px">D'+_sfDepth+'</span>'+(_sfSeldepth>0&&_sfSeldepth>_sfDepth?'<span style="font-size:.65rem;color:var(--muted);margin-left:2px">SD'+_sfSeldepth+'</span>':''):'';
let _hdrProgressStr='';if(_evalLoading&&_sfDepth>0){let _hpp=[];if(_lastProgressNodes!=null){const _ns=_lastProgressNodes>=1000000?(_lastProgressNodes/1000000).toFixed(1)+'M':_lastProgressNodes>=1000?Math.round(_lastProgressNodes/1000)+'K':String(_lastProgressNodes);_hpp.push(_ns);}if(_lastProgressNps!=null){const _ns=_lastProgressNps>=1000000?(_lastProgressNps/1000000).toFixed(1)+'M/s':_lastProgressNps>=1000?Math.round(_lastProgressNps/1000)+'K/s':String(_lastProgressNps);_hpp.push(_ns);}if(_hpp.length)_hdrProgressStr='<span style="font-size:.6rem;color:var(--muted);margin-left:3px">'+_hpp.join(' ')+'</span>';}

// v1.2.1: Defensive checks, _applyGameOver, and cm/infoSq/infoCtrl/oppC/flip computation
// moved to _computeRenderState() to fix critical scoping bug.

// v1.2.4 round-85 review-2 (SonarCloud S3358+S6535+S6660+S6582+S2486,
//   PR #64): the header template's nested ternaries (the eval display and
//   the level badge), the unnecessary quote-backslash escapes in the king
//   spans, the nested else-if and the silent catch in the SL7 badge lookup
//   are extracted into named locals/helpers — the template below is now a
//   flat concat of single-level ternaries only.
let _hdrEvalHtml;
if(setupMode){_hdrEvalHtml=T('setup_label');}
else if(isAIThinking){_hdrEvalHtml='<span class="ev-e">⏳</span><span>'+T('analyzing')+'</span>';}
else{_hdrEvalHtml='<span class="ev-e">'+pe+'</span><span>'+pd+'</span><span style="color:var(--muted)">('+scoreStr+')</span>'+_hdrDepthStr+_hdrProgressStr;}
// v1.2.4 round-85 review-3 (SonarCloud S3358, PR #64): the diff-selector
//   and the sound button are extracted into their own statements — their
//   inner conditionals (per-level active class, sound-on icon) sat nested
//   inside the setupMode conditional's branches. setupMode renders neither.
//   The SL7 badge lookup and the level badge now live at module scope (see
//   above) — still lazily evaluated only when the SL7 button is rendered.
let _hdrDiffSelHtml='';
if(!setupMode){
  const _strengthKnown=(typeof _isStrengthKnown==='function')?_isStrengthKnown():true;
const _aiUnavail=(typeof _engineUnavailableNow==='function')&&_engineUnavailableNow();
const _effDisplayLevel=_strengthKnown?getEffectiveAILevel():-1;
_hdrDiffSelHtml='<div class="diff-sel" role="radiogroup" aria-label="AI">'+( _strengthKnown?'':'<span class="diff-loading" role="status" style="font-size:.62rem;color:var(--muted);margin-right:4px">'+T('strength_loading')+'</span>')+getAI_LEVELS().map(l=>'<button class="diff-b'+( _effDisplayLevel===l.id?' act':'')+'" onclick="setDifficultyLevel('+l.id+')" title="'+l.desc+'" role="radio" aria-checked="'+(_effDisplayLevel===l.id)+'"'+(_aiUnavail?' disabled style="opacity:.4;cursor:not-allowed"':'')+'>'+_hdrLevelBadge(l)+'</button>').join('')+'</div>';
}
let _hdrSoundBtnHtml='';
if(!setupMode){
  _hdrSoundBtnHtml='<button class="btn" onclick="toggleSound()" id="btnSound" aria-label="'+T('sound')+'">'+(soundOn?'<span style="font-size:1.4rem">🔊</span> '+T('sound'):'<span style="font-size:1.4rem">🔇</span> '+T('sound'))+'</button>';
}
// v1.2.4 round-182 (F3): high-contrast setting stays reachable in every mode
//   (including setup mode) and exposes an ARIA switch state.
// v1.2.4 round-186 (UI-1): the switch sits immediately left of the language button in
//   .hdr-top-actions and shares its hdr-btn-lg sizing (height/font/padding/radius/44px
//   target); width stays content-sized so neither bilingual label is truncated.
const _hdrContrastBtnHtml='<button type="button" class="hdr-btn-lg" style="white-space:nowrap" id="btnContrast" role="switch" aria-checked="'+(a11yContrastOn?'true':'false')+'" aria-label="'+T('contrast')+'" onclick="toggleA11yContrast()">'+_a11yContrastBtnInner()+'</button>';
const _hdrTopActionsHtml='<div class="hdr-top-actions">'+_hdrContrastBtnHtml+'<button onclick="toggleLang()" class="hdr-btn-lg" style="cursor:pointer;white-space:nowrap">'+(_lang==='zh'?'↔️中':'↔️EN')+'</button></div>';
const _hdrKingW=_kingGlyphHTML('white','1.4');
const _hdrKingB=_kingGlyphHTML('black','1.4');
let h='<header class="hdr"'+_hdrA11yAttr+'><div class="hdr-top"><div class="hdr-l">'+_hdrKingIconHTML()+'<h1>'+T('app_name')+'<span class="ver">v1.2.5</span><button onclick="HapticManager.fire(&apos;BUTTON_PRESS&apos;);showAboutPage=true;render()" class="hdr-btn" style="margin-left:4px;cursor:pointer" aria-label="'+T('about')+'">ℹ️</button></h1></div>'+_hdrTopActionsHtml+'<div class="ev" id="eval-disp" role="status" aria-label="'+T('evaluating')+'">'+_hdrEvalHtml+'</div></div><div class="hdr-tools" role="toolbar" aria-label="'+T('ctrl_range')+'">'+_hdrDiffSelHtml+'<button type="button" class="btn" onclick="showNewGameDialog=true;dlgPlayerColor=playerColor;dlgOpeningId=null;ecoShowCount=30;dlgBookMoves=useBookMoves;render()" aria-label="'+T('new_game')+'"><span style="font-size:1.4rem">⚔️</span> '+T('new_game')+'</button>'+'<button class="btn" onclick="quickFreeOpening()" aria-label="'+T('free_opening')+'">'+(playerColor==='white'?_hdrKingW:_hdrKingB)+' '+T('free_opening')+'</button>'+_hdrSoundBtnHtml+'<button class="btn" onclick="copyFEN()" title="'+T('copy_fen')+'" aria-label="'+T('copy_fen')+'"><span style="font-size:1.4rem">📝</span> FEN</button><button class="btn" onclick="showImportDialog=true;render()" title="'+T('import_fen')+'" aria-label="'+T('import_fen')+'"><span style="font-size:1.4rem">🗃️</span> '+T('import_label')+'</button><button id="setupDoneBtn" class="btn" onclick="'+(setupMode?'exitSetup()':'toggleSetup()')+'" aria-label="'+(setupMode?T('setup_done'):T('setup_mode'))+'">'+(setupMode?'<span style="font-size:1.4rem">✓</span> '+T('setup_done'):'<span style="font-size:1.4rem">🏗️</span> '+T('setup_mode'))+'</button></div></header>';
return h;
} // end _renderHeader

/**
 * v1.2.0 Phase 82+++: Render the AI opponent bar (name, level, clock, captured
 * pieces, search info, ponder info).
 *
 * Extracted from renderInternal() to further reduce God Function size. Renders
 * the .pbar#ai-bar element with:
 *   - AI opponent icon + name + level (Lv.N / SLN / ⚙️ manual config)
 *   - Clock display (when game is timed)
 *   - Waiting/thinking indicators
 *   - Captured pieces (split at 7: pieces 1-7 on line 2, pieces 8+ on line 3)
 *   - Engine search info (#ai-search-info, right-aligned)
 *   - Ponder info (#ai-ponder-info, right-aligned on line 3)
 *
 * Uses global state only (gameState, playerColor, gameClocks, formatClock, T,
 * getEffectiveAILevel, engineSettingsData, AndroidBridge, isAIThinking, gameOver,
 * _aiBarInfo, _esc, isHintLoading, hintText, _ponderMoveSAN, _ponderBarInfo,
 * setupMode, reviewMode, capturedPiecesHtml). The oppC (opponent color) value
 * is passed as a parameter because it is local to renderInternal.
 *
 * @param {string} h - Current HTML string
 * @param {string} oppC - Opponent color ('white' or 'black')
 * @returns {string} h with AI bar HTML appended
 */
// v1.2.4 round-89 (CodeRabbit PR#68 review 2026-12-01 10:59, Major):
//   the shared clock badge helper used to be declared INSIDE _renderAIBar().
//   _renderPlayerBar() also calls it, so a timed game rendered the player bar
//   with `ReferenceError: _clockSpanHtml is not defined` and renderInternal()
//   replaced the board with its error page. The helper is module-scoped now;
//   non-timed games still emit no clock markup (the callers keep their guards).
function _clockSpanHtml(id,color){
  const _c=(gameClocks!==undefined&&gameClocks)?gameClocks[color]:null;
  // v1.2.4 round-93 (Sonar #6): extract the nested ternary.
  let _sec=0;
  if(_c)_sec=(_c.displayRemainingSec!=null)?_c.displayRemainingSec:_c.remainingSec;
  return `<span id="${id}" style="font-family:monospace,system-ui,-apple-system,sans-serif;font-size:.85rem;font-weight:700;color:var(--text);background:rgba(0,0,0,.3);padding:2px 8px;border-radius:4px;border:1px solid var(--border);min-width:48px;text-align:center">${formatClock(_sec)}</span>`;
}

function _renderAIBar(h, oppC){
// v1.0.4 Rev37: AI bar captured pieces split at 7 — pieces 8+ go to line 3.
{const _aiCapHtml=capturedPiecesHtml(gameState.board,oppC,7);
// v1.0.4 FIX (this round): render the AI's clock display element when the game is timed.
// The element has id="clock-black" or "clock-white" depending on which color the AI plays.
// _updateClockDisplay() updates its textContent live (200ms poll) without full re-render.
const _aiClockColor=oppC;
const _aiClockId=_aiClockColor==='white'?'clock-white':'clock-black';
// v1.2.4 round-86 (P0-4): live clock first (displayRemainingSec), committed as
//   fallback — matches ui-gameflow.js:528-529 so the bar never shows a stale
//   value that the 200ms poll would immediately overwrite (visible jump-back).
// v1.2.4 round-87 (T-26): the clock badge markup was duplicated verbatim in
//   the AI bar and the player bar — two long template literals that had to
//   stay in step (a style change in one and not the other was invisible in
//   review). One helper renders both. round-89 moved it to module scope.
const _aiClockHtml=(gameClocks !== undefined&&gameClocks)?_clockSpanHtml(_aiClockId,_aiClockColor):'';
// v1.0.4 Rev36 LAYOUT: AI opponent bar restructured for cleaner multi-line display.
// Line 1: AI name + level + clock + waiting/thinking indicator (compact status).
// Line 2: Engine search real-time info (_aiBarInfo / _hintBarInfo) — right-aligned.
// Line 3: Ponder info (🔮 move + progress) — right-aligned.
// v1.0.4 Rev37: When AI captured pieces > 7, pieces 8+ go on line 3 left-aligned
// (sharing the line with ponder info which is right-aligned). The _aiCapHtml
// may contain two divs: the first (pieces 1-7) and #ai-cap-overflow (pieces 8+).
// We extract the overflow div and place it in line 3 alongside #ai-ponder-info.
// v1.0.4 Rev38 FIX: Overflow issues — search info and ponder info could exceed
// the bar width because the inner column div didn't have overflow:hidden, and
// the search/ponder text used white-space:nowrap without a bounded max-width.
// Fix: add overflow:hidden to the inner column, add max-width:100% to search/
// ponder info, and make the line-3 container properly shrinkable (min-width:0).
// v1.0.4 Rev40 FIX: Line-3 layout — was justify-content:space-between which put
// #ai-ponder-info at LEFT when no overflow (single child). Changed to
// margin-left:auto on #ai-ponder-info so it's ALWAYS right-aligned regardless
// of whether overflow pieces exist. Also removed justify-content from container.
// Extract overflow captured pieces (if any) from _aiCapHtml for line 3 placement.
const _aiCapOverflowMatch=_aiCapHtml.match(/<div id="ai-cap-overflow"[^>]*>[\s\S]*?<\/div>/);
const _aiCapOverflow=_aiCapOverflowMatch?_aiCapOverflowMatch[0]:'';
const _aiCapMain=_aiCapOverflowMatch?_aiCapHtml.replace(_aiCapOverflowMatch[0],''):_aiCapHtml;
h+=`<div class="pbar" id="ai-bar" role="status" aria-label="AI" style="flex-wrap:wrap"><span class="pico">${playerColor==='white'?_KING_B_HTML:_KING_W_HTML}</span><div style="flex:1;min-width:0;display:flex;flex-direction:column;overflow:hidden"><div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap"><div class="pname">${T('ai_opponent')}</div><div class="pbar-sub">${getEffectiveAILevel()===8?T('manual_config'):getEffectiveAILevel()===7?('SL'+_hdrSlBadgeLevel()):('Lv.'+getEffectiveAILevel())}</div>${_aiClockHtml}${gameState.currentTurn!==playerColor&&!gameOver&&!isAIThinking?'<span class="tind">'+T('waiting')+'</span>':''}${isAIThinking?'<span class="tind">'+T('thinking')+'</span>':''}</div>${_aiCapMain}<div id="ai-search-info" style="display:flex;justify-content:flex-end;text-align:right;font-size:.65rem;color:var(--accent2);font-family:monospace,system-ui,-apple-system,sans-serif;letter-spacing:.5px;padding-top:2px;line-height:1.3;min-height:1.3em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%;width:100%;box-sizing:border-box">${isAIThinking&&_aiBarInfo?_esc(_aiBarInfo):''}</div><div style="display:flex;align-items:center;width:100%;gap:6px;min-width:0;overflow:hidden">${_aiCapOverflow}<div id="ai-ponder-info" style="text-align:right;font-size:.65rem;color:var(--muted);font-family:monospace,system-ui,-apple-system,sans-serif;letter-spacing:.5px;padding-top:1px;line-height:1.3;min-height:1.3em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:0 1 auto;min-width:0;margin-left:auto">${(!isAIThinking&&!isHintLoading&&!hintText&&_ponderMoveSAN&&_ponderBarInfo&&!gameOver&&!setupMode&&!reviewMode)?('🔮 '+_esc(_ponderMoveSAN)+' '+_esc(_ponderBarInfo)):''}</div></div></div></div>`;}
return h;
} // end _renderAIBar

/**
 * v1.2.0 Phase 82+++: Render the quick toolbar and player bar.
 *
 * Extracted from renderInternal() to further reduce God Function size. Renders:
 *   - Quick toolbar (.qtoolbar) with 5 buttons: undo / redo / flip / hint /
 *     control-map toggle. Hidden in review mode. Undo/redo hidden in setup mode.
 *   - Player bar (.pbar#player-bar) with player icon, name (clickable to rename),
 *     clock display, captured pieces, your-turn indicator, resign button.
 *
 * Uses global state only (capturedPiecesHtml, gameState, playerColor, gameClocks,
 * formatClock, _humanPlayerName, T, _escapeHTML, reviewMode, setupMode,
 * HapticManager, undoMove, redoMove, flipBoard, getHint, showCtrlMap, cachedCtrlKey,
 * render, isAIThinking, gameOver, showResignConfirm).
 *
 * @param {string} h - Current HTML string
 * @returns {string} h with quick toolbar + player bar HTML appended
 */
function _renderPlayerBar(h){
{const _plCapHtml=capturedPiecesHtml(gameState.board,playerColor);
// v1.0.4 FIX (this round): render the player's clock display element when timed.
const _plClockColor=playerColor;
const _plClockId=_plClockColor==='white'?'clock-white':'clock-black';
const _plClockHtml=(gameClocks !== undefined&&gameClocks)?_clockSpanHtml(_plClockId,_plClockColor):'';
// v1.0.4 Rev24: Player name display — uses _humanPlayerName (rename feature)
// if set, otherwise the default "你"/"You". Clicking the name opens a rename
// prompt. The name is persisted via AndroidBridge.persistentSet and used in
// all PGN text ([White "..."] / [Black "..."]).
const _plName=(typeof _humanPlayerName!=='undefined'&&_humanPlayerName)?_humanPlayerName:T('you');
const _plNameEsc=_escapeHTML(_plName);
// v1.0.8: Quick Toolbar — sits between the board and the player bar.
// Originally these 5 buttons (↩️悔棋 / ↪️撤悔 / 🔃翻转 / 💡AI提示 / 🌗🌈控制范围)
// lived in the top header toolbar. They have been MOVED here so the header
// stays focused on game-level actions (New Game, Free Play, Sound, FEN,
// Import, Setup) while in-game / over-the-board actions live next to the
// board where the user's thumb naturally rests.
// In setup mode, ↩️/↪️ are hidden (no moves to undo/redo), but 🔃/💡/🌗🌈 stay.
// Review mode has its own toolbar inside .review-hdr, so this quick toolbar
// is hidden entirely when reviewMode === true.
if(!reviewMode){
  h+=`<div class="qtoolbar" role="toolbar" aria-label="${T('quick_toolbar')}">`;
  if(!setupMode){
    h+=`<button class="btn" onclick="HapticManager.fire(&apos;BUTTON_PRESS&apos;);undoMove()" aria-label="${T('undo')}" title="${T('undo')}"><span style="font-size:1.4rem">↩️</span> ${T('undo')}</button>`;
    h+=`<button class="btn" onclick="HapticManager.fire(&apos;BUTTON_PRESS&apos;);redoMove()" aria-label="${T('redo')}" id="redoBtnQt" title="${T('redo')}"><span style="font-size:1.4rem">↪️</span> ${T('redo')}</button>`;
  }
  h+=`<button class="btn" onclick="HapticManager.fire(&apos;BUTTON_PRESS&apos;);flipBoard()" aria-label="${T('flip')}" title="${T('flip')}"><span style="font-size:1.4rem">🔃</span> ${T('flip')}</button>`;
  h+=`<button class="btn" onclick="HapticManager.fire(&apos;BUTTON_PRESS&apos;);getHint()" aria-label="${T('ai_hint')}" title="${T('ai_hint')}"><span style="font-size:1.4rem">💡</span> ${T('ai_hint')}</button>`;
  h+=`<button class="btn" onclick="HapticManager.fire(&apos;BUTTON_PRESS&apos;);showCtrlMap=!showCtrlMap;cachedCtrlKey=&quot;&quot;;render()" aria-label="${T('ctrl_range')}" title="${T('ctrl_range')}">${showCtrlMap?'<span style="font-size:1.4rem">🌈</span> '+T('ctrl_range'):'<span style="font-size:1.4rem">🌗</span> '+T('ctrl_range')}</button>`;
  h+=`</div>`;
}
h+=`<div class="pbar" id="player-bar" style="flex-wrap:wrap"><span class="pico">${playerColor==='white'?_KING_W_HTML:_KING_B_HTML}</span><div style="flex:1;min-width:0;display:flex;flex-direction:column"><div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap"><div class="pname" style="cursor:pointer;text-decoration:underline dotted rgba(212,160,23,.5);text-underline-offset:3px" onclick="_renameHumanPlayer()" title="${T('rename_player_hint')}">${_plNameEsc}</div>${_plClockHtml}</div>${_plCapHtml}</div>${gameState.currentTurn===playerColor&&!gameOver&&!setupMode?'<span class="tind" style="color:var(--tind-ok,#4ade80)">'+T('your_turn')+'</span><button type="button" class="btn" onclick="HapticManager.fire(&apos;BUTTON_PRESS&apos;);showResignConfirm=true;render()" title="'+T('resign_btn')+'" aria-label="'+T('resign_btn')+'" style="padding:4px 10px;font-size:.75rem;min-height:30px;border-color:rgba(192,57,43,.6);color:var(--resign-color,#e57373);background:rgba(192,57,43,.12)">'+T('resign_btn')+'</button>':''}</div>`;}
return h;
} // end _renderPlayerBar

/**
 * v1.2.0 Phase 82+++: Render the info bars below the board (tablebase status,
 * ECO opening recommendation, AI hint with MultiPV).
 *
 * Extracted from renderInternal() to further reduce God Function size. Renders
 * three optional info bars between the board and the player bar:
 *   1. Tablebase status bar (when ≤7 pieces and player's turn) — shows Syzygy
 *      category (win/draw/loss), DTZ/DTM distance, best move recommendation.
 *   2. ECO opening recommendation bar (when _ecoEnabled, not Chess960, player's
 *      turn) — shows the recommended opening move from the ECO book.
 *   3. AI hint area (when isHintLoading or hintText set) — shows hint text,
 *      search info, and MultiPV alternative lines.
 *
 * Uses global state only (gameOver, reviewMode, pieceCountLE7, gameState,
 * generateFEN, _tbCache, _tbLoading, T, isTbOffline, _triggerTbQuery,
 * _jsAttrEncode, _esc, setupMode, _ecoEnabled, gameVariant, playerColor,
 * getECORecommendation, isHintLoading, hintText, _hintBarInfo, _multiPVLines,
 * _convertPVtoSAN).
 *
 * @param {string} h - Current HTML string
 * @returns {string} h with info bars HTML appended
 */
/**
 * v1.2.4 round-112 (WORK-03): the MultiPV score text of the info bar.
 *
 * The score is always shown from WHITE's point of view: the engine reports
 * the score from the side to move, so a black-to-move score has to be
 * negated. A mate score keeps its sign the same way. Mate 0 means "the side
 * to move is mated", which renders as '#+0' when Black is to move and '#-0'
 * when White is to move.
 *
 * @param {Object} pv - a MultiPV line ({scoreCp, scoreMate})
 * @param {boolean} isBTM - true when Black is to move
 * @returns {string} the score text ('' when the line carries no usable score)
 */
function _multiPVScoreText(pv,isBTM){
  if(pv.scoreMate!=null){
    const m=Number.parseInt(pv.scoreMate,10);
    if(!Number.isNaN(m)){
      const wM=isBTM?-m:m;
      return wM>0?'#+'+Math.abs(wM):wM<0?'#-'+Math.abs(wM):(isBTM?'#+0':'#-0');
    }
    // A malformed mate score yields no text at all (the centipawn score of
    // the same line is NOT used as a fallback -- that was the old
    // behaviour too).
    return '';
  }
  if(pv.scoreCp!=null){
    const wCp=isBTM?-pv.scoreCp:pv.scoreCp;
    const pd=(wCp/100).toFixed(1);
    return (wCp>0?'+':'')+pd;
  }
  return '';
}

/**
 * v1.2.4 round-112 (WORK-03): the first three moves of a MultiPV line.
 *
 * SAN is the pretty form. When the conversion throws (an illegal move in the
 * PV, a malformed PV string) the raw UCI moves are shown instead: the
 * information is still worth displaying, so the failure degrades the preview
 * instead of hiding the whole line.
 *
 * @param {Object} pv - a MultiPV line ({pv: "<uci moves>"})
 * @returns {string} up to three moves, SAN when available, UCI otherwise
 */
function _multiPVPreviewText(pv){
  if(!pv||!pv.pv)return '';
  try{
    // v1.2.4 round-116 (P2-36): the preview re-converted the whole PV on every
    //   info-bar render. _convertPVtoSANCached() reuses the shared prefix cache
    //   (keyed by state hash + UCI prefix), so repeated renders of the same line
    //   cost a lookup instead of a full re-conversion. Any failure (cache not
    //   initialised yet, illegal move) falls back to the uncached conversion and
    //   then to the raw UCI preview — the previous behaviour.
    let conv;
    try{ conv=_convertPVtoSANCached(pv.pv,gameState,gameState&&gameState.hash); }
    catch(_cachedFailure){ conv=_convertPVtoSAN(pv.pv,gameState); }
    return conv.sanMoves.split(/\s+/).slice(0,3).join(' ');
  }catch(e){
    return pv.pv.split(/\s+/).slice(0,3).join(' ');
  }
}

/**
 * v1.2.4 round-112 (WORK-03): the MultiPV block of the info bar.
 *
 * Extracted from _renderInfoBars() -- the block used to be one 1149-character
 * line that mixed the score formatting, the SAN preview and the HTML
 * assembly. The behaviour is unchanged: the primary line (index 1) is
 * highlighted, the preview is HTML-escaped, and an empty line set renders
 * nothing at all.
 *
 * @returns {string} the HTML ('' when there is no MultiPV line)
 */
function _multiPVInfoBarHtml(){
  if(!_multiPVLines||_multiPVLines.length<1)return '';
  const isBTM=gameState&&gameState.currentTurn==='black';
  let h='<div style="margin-top:6px;border-top:1px solid rgba(212,160,23,.15);padding-top:6px"><div style="font-size:.65rem;color:var(--muted);margin-bottom:4px">'+T('multi_analysis')+'</div>';
  for(const pv of _multiPVLines){
    const scoreStr=_multiPVScoreText(pv,isBTM);
    const pvSAN=_multiPVPreviewText(pv);
    let mpBadge='';
    if(pv&&scoreStr&&typeof evalPlayerMateReport==='function'&&typeof evalPlayerReport==='function'){
      let pr=null;
      if(pv.scoreMate!=null){
        const m=Number.parseInt(pv.scoreMate,10);
        if(!Number.isNaN(m))pr=evalPlayerMateReport(isBTM?-m:m,typeof playerColor!=='undefined'?playerColor:'white');
      }else if(pv.scoreCp!=null&&Number.isFinite(Number(pv.scoreCp))){
        const wc=isBTM?-Number(pv.scoreCp):Number(pv.scoreCp);
        pr=evalPlayerReport(wc,typeof playerColor!=='undefined'?playerColor:'white');
      }
      if(pr){
        const mpDesc=T(pr.descKey);
        const mpA11y=T('player_eval')+': '+pr.emoji+' '+mpDesc+'; '+T('white_eval')+': '+scoreStr;
        mpBadge=' <span class="multipv-player-report" data-player-report="1" title="'+_esc(mpA11y)+'" aria-label="'+_esc(mpA11y)+'" style="margin-left:3px">'+_esc(pr.emoji)+' '+_esc(mpDesc)+'</span>';
      }
    }
    h+='<div style="font-size:.65rem;color:'+(pv.index===1?'var(--accent2)':'var(--muted)')+';margin-bottom:2px">'+(pv.index===1?'⭐':'·')+' '+scoreStr+mpBadge+(pvSAN?' <span style="font-family:monospace;font-size:.6rem">'+_esc(pvSAN)+'</span>':'')+'</div>';
  }
  h+='</div>';
  return h;
}

function _renderInfoBars(h){
// Tablebase status bar (player turn only, ≤7 pieces, manual query)
// v1.2.3 round-18: typeof guard for cross-module symbol (round-11 defensive
//   pattern, same as game-logic.js:2794 — a failed tablebase.js load should
//   not cascade into a full-page render error).
if(!gameOver&&!reviewMode&&typeof pieceCountLE7==='function'&&pieceCountLE7(gameState.board)){
const _tbFen=generateFEN(gameState);
let _tbBarHtml='';
const _cachedTb=_tbCache.get(_tbFen);
if(_tbLoading){_tbBarHtml='<span style="color:var(--accent)">'+T('tb_querying')+'</span>';}
else if(_cachedTb){
// API returns moves[] already sorted best-first; use moves[0] directly
const _cat=_cachedTb.category||'';
const _catMap={'win':T('tb_cat_win'),'syzygy-win':T('tb_cat_syzygy_win'),'maybe-win':T('tb_cat_maybe_win'),'cursed-win':T('tb_cat_cursed_win'),'draw':T('tb_cat_draw'),'blessed-loss':T('tb_cat_blessed_loss'),'maybe-loss':T('tb_cat_maybe_loss'),'syzygy-loss':T('tb_cat_syzygy_loss'),'loss':T('tb_cat_loss')};
// v1.2.3 round-18 (XSS hardening): escape the fallback — an unknown
//   `category` from the tablebase API would otherwise flow raw into
//   innerHTML below (same threat model as the _best.uci escaping noted in
//   the v1.0.8 PHASE 30 comment below).
const _catLabel=_catMap[_cat]||_esc(_cat);
let _dtzLabel='';
const _dtm=_cachedTb.dtm;
const _dtz=_cachedTb.precise_dtz!=null?_cachedTb.precise_dtz:_cachedTb.dtz;
const _isWinCat=_cat==='win'||_cat==='syzygy-win'||_cat==='maybe-win'||_cat==='cursed-win';
const _isLossCat=_cat==='loss'||_cat==='syzygy-loss'||_cat==='maybe-loss'||_cat==='blessed-loss';
if(_isWinCat){
  if(_dtm!=null&&_dtm>0){_dtzLabel=T('tb_mate_dist')+': '+Math.ceil(Math.abs(_dtm)/2)+T('tb_steps');}
  else if(_dtz!=null&&_dtz>0){_dtzLabel=T('tb_dtz_dist')+': '+Math.ceil(_dtz/2)+T('tb_steps');}
}else if(_cat==='draw'){_dtzLabel=T('tb_theory_draw');}
else if(_isLossCat){
  if(_dtm!=null&&_dtm<0){_dtzLabel=T('tb_mate_dist')+': '+Math.ceil(Math.abs(_dtm)/2)+T('tb_steps');}
  else if(_dtz!=null&&_dtz<0){_dtzLabel=T('tb_resist_dist')+': '+Math.ceil(Math.abs(_dtz)/2)+T('tb_steps');}
}
// Declare _best outside the if-block to avoid ReferenceError
let _bestMoveLabel='';
let _best=null;
if(_cachedTb.moves&&_cachedTb.moves.length){
_best=_cachedTb.moves[0]; // API sorts best-first
_bestMoveLabel=_best.san||_best.uci;
}
// v1.0.8 PHASE 30: escape _best.uci (in onclick attr) and _bestMoveLabel (in
//   text content) — both come from the tablebase.lichess.ovh API response and
//   could be XSS vectors if the API is compromised or returns malformed data.
_tbBarHtml=`<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap"><span style="color:${(_cat==='win'||_cat==='syzygy-win')?'#27ae60':_cat==='draw'?'var(--accent)':'#c0392b'};font-weight:700">${_catLabel}</span><span style="color:var(--muted);font-size:.72rem">${_dtzLabel}</span>${_bestMoveLabel&&_best?'<span style="cursor:pointer;color:var(--accent2);font-size:.78rem" onclick="autoSelectTablebaseMove('+_jsAttrEncode(_best.uci)+')">🌟 '+T('recommend')+': '+_esc(_bestMoveLabel)+'</span>':''}</div>`;
}else if(isTbOffline()){_tbBarHtml='<span style="color:var(--muted)">'+T('tb_unavailable')+'</span>';}
else{_tbBarHtml='<span style="cursor:pointer;color:var(--accent);text-decoration:underline" onclick="_triggerTbQuery()">'+T('tb_query')+'</span>';}
h+=`<div style="padding:6px 12px;background:var(--card);border:1px solid var(--border);border-radius:6px;font-size:.8rem;font-family:system-ui,-apple-system,sans-serif"><div style="display:flex;align-items:center;gap:6px;margin-bottom:3px"><span style="font-size:.85rem">🌐</span><span style="color:var(--accent2);font-weight:700;font-size:.75rem">${T('tb_library')}</span></div>${_tbBarHtml}</div>`;
}
// ECO Opening Recommendation bar (only when _ecoEnabled)
// v1.0.6: Suppress in Chess960 mode — Chess960 has no fixed opening theory,
// so ECO recommendations are meaningless and were already disabled in the
// new-game dialog (the ECO book toggle is grayed out when Chess960 is on).
// This same gate now also covers the in-game recommendation bar so a game
// that started as Chess960 (or was imported from a Chess960 PGN) never
// shows ECO recommendations.
if(!setupMode&&!gameOver&&!reviewMode&&_ecoEnabled&&!(gameVariant !== undefined&&gameVariant==='chess960')&&gameState.currentTurn===playerColor){
const _ecoRec=getECORecommendation(gameState);
if(_ecoRec){
// v1.0.8 PHASE 30: escape _ecoRec.notation and _ecoRec.name for defense-in-depth
//   (ECO data is bundled/trusted, but consistent escaping is safer).
h+=`<div style="padding:6px 12px;background:var(--card);border:1px solid var(--purple);border-radius:6px;font-size:.8rem;font-family:system-ui,-apple-system,sans-serif"><div style="display:flex;align-items:center;gap:6px;margin-bottom:3px"><span style="font-size:.85rem">📖</span><span style="color:var(--accent2);font-weight:700;font-size:.75rem">${T('opening_rec')}</span></div><span style="color:var(--muted);font-size:.85rem;margin-right:4px">🔍</span><span style="color:var(--text)">${_esc(_ecoRec.notation)}</span><span style="color:var(--muted);font-size:.7rem;margin-left:6px">(${_esc(_ecoRec.name)})</span></div>`;
}
}
// Hint area: only shown when user clicked hint button (isHintLoading or hintText set)
// Search info in hint area only shown during hint loading, NOT during AI thinking
{if(isHintLoading||hintText){h+='<div class="hint-area"><div style="display:flex;align-items:center;gap:8px"><span style="font-size:.85rem">💡</span><span style="font-size:.75rem;color:var(--accent2)">'+T('ai_hint')+'</span></div>';if(isHintLoading){h+='<div class="hint-text" style="animation:pulse 1.2s infinite">'+T('hint_thinking')+'</div>';}else{if(hintText){h+='<div class="hint-text">'+_esc(hintText)+'</div>';}}if(isHintLoading&&_hintBarInfo)h+='<div id="hint-search-info" style="font-size:.72rem;color:var(--accent);margin-top:4px;font-family:monospace;letter-spacing:.5px">'+_esc(_hintBarInfo)+'</div>';
// Ponder move is now displayed inline in hintText (set by onHintMove)
// when the engine provides "bestmove X ponder Y". No separate display needed here.
// Show MultiPV alternative lines if available
h+=_multiPVInfoBarHtml(); h+='</div>';}}// Player bar
return h;
} // end _renderInfoBars

/**
 * v1.2.1 round-13 (S3776): Build the full HTML string for the current render.
 *
 * Extracted from renderInternal() to reduce its cognitive complexity (was CC=122).
 * Delegates to the existing _renderHeader / _renderAIBar / _renderBoardGrid /
 * _renderSetupPanel / _renderInfoBars / _renderPlayerBar / _renderSidePanel /
 * _renderDialogs / _renderReviewMode helpers (each already extracted in earlier
 * rounds). This function just sequences them and inserts the game-over overlay
 * at the correct DOM position (inside .bwrap, after the board grid).
 *
 * Returns {h, done} — when done=true, the review state was invalid and a
 * re-render has already been triggered; renderInternal must return immediately
 * to skip the scroll-save/innerHTML/scroll-restore logic (which would operate
 * on stale DOM state).
 *
 * @param {Object} _rs - Render state from _computeRenderState()
 * @returns {{h: string, done: boolean}}
 */
function _buildRenderHTML(_rs){
const {cm, infoSq, infoCtrl, oppC, flip}=_rs;
// v1.2.4 round-180 (A09/A03/B05): skip link is the first child inside #app;
//   the page has exactly one <main> landmark, and in review mode the covered
//   header/main are inert + aria-hidden so the modal overlay owns focus.
let h=(reviewMode?'':'<a class="skip-link" id="_a11ySkip" href="#board-grid" onclick="return _a11ySkipClick(event)">'+T('a11y_skip')+'</a>')+_renderHeader();
// v1.2.4 round-162 (D7): persistent notice when the engine file is missing.
if(typeof _engineUnavailableNow==='function'&&_engineUnavailableNow())h+='<div role="status" style="margin:6px 8px;padding:8px 12px;border-radius:8px;background:rgba(192,57,43,.18);border:1px solid rgba(192,57,43,.5);color:var(--text);font-size:.8rem;line-height:1.5">'+T('engine_unavailable_banner')+'</div>';
h+=`<main class="main"${reviewMode?' inert aria-hidden="true"':''}><div class="bsec">`;
h=_renderAIBar(h, oppC);
h=_renderBoardGrid(h, flip, cm);
// Game-over overlay renders INSIDE .bwrap (anchors to .bwrap via position:absolute)
if(gameOver&&lastMove&&!gameOverSoundPlayed){gameOverSoundPlayed=true;playSound('gameover');HapticManager.fire('GAME_OVER');}
if(gameOver&&!setupMode){h+=`<div class="gover" role="alert" aria-live="assertive"><div class="ge" aria-hidden="true" style="${_gameOverIconStyle()};font-family:'DejaVu Sans','Noto Sans','Segoe UI Symbol',sans-serif;font-variant-emoji:text;font-weight:400">${_gameOverIconChar()}</div><div class="gt">${gameOver}</div><button type="button" class="btn btn-p" onclick="showNewGameDialog=true;dlgPlayerColor=playerColor;dlgOpeningId=null;ecoShowCount=30;dlgBookMoves=useBookMoves;render()">⚔️ ${T('play_again')}</button><button type="button" class="btn btn-g" onclick="enterReview()">📑 ${T('review')}</button></div>`;}
h=_renderSetupPanel(h);
h+=`</div></div>`; // close .bwrap + .display:flex
h=_renderInfoBars(h);
h=_renderPlayerBar(h);
h+=`</div>`; // close .bsec
h=_renderSidePanel(h, infoSq, infoCtrl, oppC); // opens .panel, closes .panel + .main
h=_renderDialogs(h);
if(reviewMode){
  const _rvResult=_renderReviewMode(h, flip);
  h=_rvResult.h;
  if(_rvResult.done) return {h, done:true};
}
return {h, done:false};
}

/**
 * v1.2.1 round-13 (S3776): Snapshot scroll positions of all scrollable containers
 * BEFORE the DOM is rebuilt (app.innerHTML=h resets all scrollTop to 0).
 *
 * Extracted from renderInternal() to reduce its cognitive complexity. Captures:
 *   - .mlist scrollTop + atBottom flag (main-UI move list)
 *   - .review-body scrollTop (outer review scroll container)
 *   - .review-moves scrollTop (inner review move list)
 *   - .dlg / .panel / .op-list scrollTop (dialogs, side panel, opening list)
 *
 * Returns a context object consumed by _restoreScrollState().
 */
function _saveScrollState(){
const ctx={
  wasEcoFocused:_ecoSearchFocused&&typeof document!=='undefined'&&document.activeElement&&document.activeElement.id==='ecoSearch',
  reviewBodyScroll:0,
  reviewMovesScroll:0,
  containerScrolls:[],
};
// v1.2.4 round-166 (S-03): keep the in-flight blur timer running; clearing it here
//   left _ecoSearchFocused true and stole focus back after the user clicked away.
// v1.2.3 round-48 (RED-7): `_rvScrollRefreshTimer` clear removed — the virtual
//   list pipeline is disabled by design and the timer was deleted.
try{
  const _selectors=['.dlg','.panel','.op-list'];
  for(const _sel of _selectors){
    const _els=document.querySelectorAll(_sel);
    for(let _i=0;_i<_els.length;_i++){
      const _el=_els[_i];
      if(_el?.scrollHeight>0&&_el.clientHeight>0&&_el.scrollTop>0){
        ctx.containerScrolls.push({sel:_sel,idx:_i,scrollTop:_el.scrollTop,scrollHeight:_el.scrollHeight,clientHeight:_el.clientHeight});
      }
    }
  }
}catch(e){console.warn('[UI]',e?.message?e.message:e);}
if(!reviewMode){
  const _oldMlist=document.querySelector('.mlist');
  if(_oldMlist?.scrollHeight>0&&_oldMlist.clientHeight>0){
    _mlistScrollState.scrollTop=_oldMlist.scrollTop;
    _mlistScrollState.atBottom=(_oldMlist.scrollTop + _oldMlist.clientHeight >= _oldMlist.scrollHeight - 40);
    _mlistScrollState.valid=true;
  }
}else{
  const _oldReviewBody=document.querySelector('.review-body');
  if(_oldReviewBody){ctx.reviewBodyScroll=_oldReviewBody.scrollTop;}
  const _oldReviewMoves=document.getElementById('reviewMovesList');
  if(_oldReviewMoves){ctx.reviewMovesScroll=_oldReviewMoves.scrollTop;}
}
return ctx;
}

/**
 * v1.2.1 round-13 (S3776): Restore scroll positions AFTER the DOM is rebuilt.
 *
 * Extracted from renderInternal() to reduce its cognitive complexity. Restores
 * all scroll positions captured by _saveScrollState(), in the correct order:
 *   1. Re-attach active animations (must happen before any scroll restore)
 *   2. .mlist (main-UI move list) — synchronous, with scroll-restore guard
 *   3. .review-body (outer review scroll) — synchronous
 *   4. .review-moves (inner review move list) — synchronous
 *   5. .dlg / .panel / .op-list — deferred to rAF (non-critical)
 *
 * @param {Object} ctx - Context from _saveScrollState()
 */
function _restoreScrollState(ctx){
if(typeof _reattachActiveAnimations==='function'){try{_reattachActiveAnimations();}catch(e){console.warn('[UI]',e?.message?e.message:e);}}
if(!reviewMode){
  const _newMlist=document.querySelector('.mlist');
  if(_newMlist){
    _newMlist.addEventListener('scroll',_onMlistScroll,{passive:true});
    if(_mlistScrollState.valid){
      _scrollRestoreGuard=true;
      const _savedBehavior=_newMlist.style.scrollBehavior;
      _newMlist.style.scrollBehavior='auto';
      try{
        if(_mlistScrollState.atBottom){
          _newMlist.scrollTop=_newMlist.scrollHeight;
        }else{
          const _maxScroll=Math.max(0,_newMlist.scrollHeight-_newMlist.clientHeight);
          _newMlist.scrollTop=Math.min(_mlistScrollState.scrollTop,_maxScroll);
        }
      }catch(e){console.warn('[UI]',e?.message?e.message:e);}
      _newMlist.style.scrollBehavior=_savedBehavior;
      requestAnimationFrame(()=>{requestAnimationFrame(()=>{_scrollRestoreGuard=false;});});
    }
  }
}
if(reviewMode&&ctx.reviewBodyScroll>0&&!_skipReviewBodyScrollRestore){
  const _newReviewBody=document.querySelector('.review-body');
  if(_newReviewBody){
    _newReviewBody.style.scrollBehavior='auto';
    try{_newReviewBody.scrollTop=ctx.reviewBodyScroll;}catch(e){console.warn('[UI]',e?.message?e.message:e);}
    _newReviewBody.style.scrollBehavior='';
  }
}
_skipReviewBodyScrollRestore=false;
if(reviewMode&&ctx.reviewMovesScroll>0){
  const _newReviewMoves=document.getElementById('reviewMovesList');
  if(_newReviewMoves){
    _newReviewMoves.style.scrollBehavior='auto';
    try{
      const _maxScroll=Math.max(0,_newReviewMoves.scrollHeight-_newReviewMoves.clientHeight);
      _newReviewMoves.scrollTop=Math.min(ctx.reviewMovesScroll,_maxScroll);
    }catch(e){console.warn('[UI]',e?.message?e.message:e);}
    _newReviewMoves.style.scrollBehavior='';
  }
}
if(ctx.containerScrolls.length>0){
  const _toRestore=ctx.containerScrolls;
  requestAnimationFrame(function(){
    for(const _entry of _toRestore){
      try{
        const _els=document.querySelectorAll(_entry.sel);
        const _el=_els[_entry.idx];
        if(!_el)continue;
        const _maxScroll=Math.max(0,_el.scrollHeight-_el.clientHeight);
        const _target=Math.min(_entry.scrollTop,_maxScroll);
        if(_target>0){
          const _savedBehavior=_el.style.scrollBehavior;
          _el.style.scrollBehavior='auto';
          _el.scrollTop=_target;
          _el.style.scrollBehavior=_savedBehavior;
        }
      }catch(e){console.warn('[UI]',e?.message?e.message:e);}
    }
  });
}
}

/**
 * v1.2.1 round-13 (S3776): Post-render finalization.
 *
 * Extracted from renderInternal() to reduce its cognitive complexity. Runs
 * AFTER the DOM is rebuilt and scroll positions are restored:
 *   1. Invalidate cached DOM refs (rebuilt DOM has new element identities)
 *   2. Update prev-state tracking for _updateBoardLightweight diffing
 *   3. Center the active review move in the .review-moves viewport (double-rAF)
 *   4. Render arrows into the new SVG overlay
 *   5. Invalidate eval-display signature + cache review-moves-list element
 *   6. Restore ECO search input focus
 *   7. Auto-scroll opening list to selected opening
 *
 * @param {boolean} wasEcoFocused - Whether ECO search was focused before render
 */
// v1.2.3 round-19: One-time startup hint — "long-press the board toggles
//   board anti-shake" (the sensor stabilization added in v1.0.5 Rev49, see
//   the long-press handler at the top of this file). Fires once per app
//   launch (page load) on the first completed render after the loading
//   overlay is gone — i.e. the moment the board is actually visible.
//   _hideLoadingOverlay (ai-bridge.js) also schedules a delayed call so the
//   hint still appears when no render follows soon (e.g. a long first AI
//   think before onBestMove triggers the next render).
let _boardDebounceHintShown=false;
function _maybeShowBoardDebounceHint(){
  if(_boardDebounceHintShown)return;
  if(document.getElementById('_loadingOverlay'))return;
  _boardDebounceHintShown=true;
  setTimeout(function(){
    try{showToast(T('board_debounce_hint'),6750);}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  },400);
}

function _postRenderFinalize(wasEcoFocused){
_cachedBwrap=null;_cachedSvgEl=null;_cachedSvgLines=[];_cachedArrowKey='';
_prevHoverSq=hoveredSquare?{row:hoveredSquare.row,col:hoveredSquare.col}:null;
_prevSelSq=selectedSquare?{row:selectedSquare.row,col:selectedSquare.col}:null;
_prevLegalSet=new Set();if(selectedSquare){for(const m of legalMvs)_prevLegalSet.add(m.row*8+m.col);}
if(reviewMode && reviewStep !== _lastReviewStepScrolled){
  _lastReviewStepScrolled = reviewStep;
  requestAnimationFrame(function(){
    requestAnimationFrame(function(){
      const _rList=_rListEl||document.getElementById('reviewMovesList');
      if(_rList){
        const _rAct=_rList.querySelector('.rmv-block.act');
        if(_rAct){
          const _listH=_rList.clientHeight;
          const _actH=_rAct.offsetHeight||0;
          let _actTop=-1;
          try{
            const _listRect=_rList.getBoundingClientRect();
            const _actRect=_rAct.getBoundingClientRect();
            if(_listRect.width>0||_listRect.height>0){
              _actTop=(_actRect.top-_listRect.top)+_rList.scrollTop;
            }
          }catch(e){console.warn('[UI]',e?.message?e.message:e);}
          if(_actTop>=0){
            const _target=Math.max(0,_actTop+(_actH/2)-(_listH/2));
            _rList.style.scrollBehavior='auto';
            try{_rList.scrollTop=_target;}catch(e){console.warn('[UI]',e?.message?e.message:e);}
            _rList.style.scrollBehavior='';
          }
        }
      }
    });
  });
}
_updateArrows(hoveredSquare||selectedSquare);
_invalidateElCache();
_rListEl = document.getElementById('reviewMovesList');
if(wasEcoFocused){const el=document.getElementById('ecoSearch');if(el){el.focus();_ecoSearchFocused=true;try{el.setSelectionRange(el.value.length,el.value.length)}catch(e){console.warn('[UI]',e?.message?e.message:e);}}}
// v1.2.3 round-18: restore SP-ID input focus after keystroke-triggered
//   re-render (same pattern as the ECO search restore above).
if(_spidEditing){_spidEditing=false;const _spEl=document.getElementById('spidInput');if(_spEl&&document.activeElement!==_spEl){_spEl.focus();try{_spEl.setSelectionRange(_spEl.value.length,_spEl.value.length)}catch(e){console.warn('[UI]',e?.message?e.message:e);}}}
if(showNewGameDialog&&dlgOpeningId&&!reviewMode){setTimeout(()=>{const list=document.querySelector('.op-list');if(list){const active=list.querySelector('.op-btn.act');if(active)active.scrollIntoView({block:'center',behavior:'smooth'})}},50)}
// v1.2.4 round-180 (B05): on the transition into review mode, move focus
//   into the modal overlay (Continue when enabled, else Return).
if(reviewMode&&!_a11yWasReview)_a11yReviewFocus();
_a11yWasReview=!!reviewMode;
// v1.2.3 round-19: fire the one-time board anti-shake hint once the board
//   is visible (no-op until the loading overlay is gone; see above).
_maybeShowBoardDebounceHint();
}

// v1.2.1 round-13 (S3776): renderInternal refactored into a thin orchestrator.
//   The God Function (CC=122, ~347 lines) is split into 4 named helpers:
//     1. _buildRenderHTML(_rs) — sequences the existing _render* helpers
//     2. _saveScrollState() — snapshots all scroll positions before DOM rebuild
//     3. _restoreScrollState(ctx) — restores scroll positions after DOM rebuild
//     4. _postRenderFinalize(wasEcoFocused) — cache invalidation + arrows + focus
//   renderInternal now just coordinates the 4 phases + the error catch.
//   Behavior is byte-identical to the pre-refactor version; only the structure
//   changed. See the long comments in each helper for the original rationale.
// v1.2.4 round-180 (B01/B03): identity of a focus owner across a full
//   #app.innerHTML rebuild. id wins; otherwise the stable data-a11y-key that
//   the round-180 widgets (toggles, squares, move options) carry. Native
//   controls without either are considered not worth stealing back (the
//   browser's own activation already ran their handler).
function _a11yKeyOf(el){
  try{
    if(!el||el===document.body)return '';
    if(el.id)return 'id:'+el.id;
    if(typeof el.getAttribute==='function'){
      const k=el.getAttribute('data-a11y-key');
      if(k)return 'k:'+k;
      const cls=(typeof el.className==='string')?el.className:'';
      const dr=el.getAttribute('data-r'),dc=el.getAttribute('data-c');
      if(/(^|\s)sq(\s|$)/.test(cls)&&dr!==null&&dc!==null)return 'cell:'+dr+','+dc;
      const al=el.getAttribute('aria-label');
      if(al)return 'al:'+al;
    }
  }catch(e){}
  return '';
}
function _saveFocus(){
  try{return _a11yKeyOf(document.activeElement);}catch(e){return '';}
}
function _a11yResolveKey(key){
  try{
    if(!key)return null;
    if(key.indexOf('id:')===0)return document.getElementById(key.slice(3));
    if(key.indexOf('k:')===0){
      const k=key.slice(2);
      const list=document.querySelectorAll('[data-a11y-key]');
      for(let i=0;i<list.length;i++){if(list[i].getAttribute('data-a11y-key')===k)return list[i];}
      return null;
    }
    if(key.indexOf('cell:')===0){
      const p=key.slice(5).split(',');
      return document.querySelector('#board-grid .sq[data-r="'+p[0]+'"][data-c="'+p[1]+'"]');
    }
    if(key.indexOf('al:')===0){
      const al=key.slice(3);
      const list=document.querySelectorAll('[aria-label]');
      for(let i=0;i<list.length;i++){if(list[i].getAttribute('aria-label')===al)return list[i];}
      return null;
    }
  }catch(e){}
  return null;
}
function _restoreFocus(key){
  try{
    if(!key)return false;
    const cur=(typeof document!=='undefined')?document.activeElement:null;
    if(cur&&cur!==document.body&&typeof document.contains==='function'&&document.contains(cur)&&_a11yKeyOf(cur)===key)return true;
    let el=null;
    if(typeof _a11yResolveKey==='function')el=_a11yResolveKey(key);
    if(!el&&key.indexOf('id:')===0)el=document.getElementById(key.slice(3));
    else if(!el&&key.indexOf('k:')===0){
      const k=key.slice(2);
      const list=document.querySelectorAll('[data-a11y-key]');
      for(let i=0;i<list.length;i++){if(list[i].getAttribute('data-a11y-key')===k){el=list[i];break;}}
    }
    if(!el||typeof el.focus!=='function')return false;
    try{el.focus({preventScroll:true});}catch(e){try{el.focus();}catch(_e){}}
    return true;
  }catch(e){return false;}
}
// v1.2.4 round-180 (B05): entering review focuses the first meaningful
//   control inside the modal overlay (Continue when enabled, else Return).
let _a11yWasReview=false;
function _a11yReviewFocus(){
  try{
    if(typeof document==='undefined'||!document.querySelector)return;
    const ov=document.querySelector('.review-overlay');
    if(!ov)return;
    if(document.querySelector('.dov'))return; // an explicit dialog owns focus
    const cont=document.getElementById('rvContinueBtn');
    let target=(cont&&!cont.disabled)?cont:document.getElementById('rvExitBtn');
    if(!target||typeof target.focus!=='function')target=ov;
    try{target.focus({preventScroll:true});}catch(e){try{target.focus();}catch(_e){}}
  }catch(e){}
}
function renderInternal(){try{
const _rs=_computeRenderState();
const app=document.getElementById('app');if(!app)return;
const _htmlResult=_buildRenderHTML(_rs);
if(_htmlResult.done) return;
const _a11yFocus=_saveFocus()||(typeof window!=='undefined'&&window._a11yFocusKey)||'';
const _a11yHadDlgBefore=(typeof _a11yTopDialog==='function'&&!!_a11yTopDialog());
// v1.2.4 round-180 (B03): remember who opened a rendered dialog so closing it
//   can restore focus even when the trigger carries only an aria-label.
if(!_a11yHadDlgBefore&&typeof window!=='undefined')window._a11yReturnKey=_a11yFocus||'';
const _scrollCtx=_saveScrollState();
app.innerHTML=_htmlResult.h;
_restoreScrollState(_scrollCtx);
_postRenderFinalize(_scrollCtx.wasEcoFocused);
// v1.2.4 round-180 (B01): put keyboard focus back on the control that owned
//   it before the rebuild (by id, data-a11y-key, cell or aria-label).
_restoreFocus(_a11yFocus);
const _a11yHasDlgNow=(typeof _a11yTopDialog==='function'&&!!_a11yTopDialog());
// v1.2.4 round-180 (B02): a freshly rendered modal dialog always receives initial focus.
if(_a11yHasDlgNow&&!_a11yHadDlgBefore&&typeof _a11yArmRenderedDialogs==='function')_a11yArmRenderedDialogs();
if(_a11yHadDlgBefore&&!_a11yHasDlgNow&&typeof window!=='undefined'&&window._a11yReturnKey){
  _restoreFocus(window._a11yReturnKey);
  window._a11yReturnKey='';
}
}catch(e){const _app=document.getElementById('app');if(_app){_app.innerHTML='<div style="color:red;padding:20px;font-family:monospace;background:#1a0000;border:2px solid red;border-radius:8px;margin:20px"><h3>'+T('render_error_title')+'</h3><pre style="white-space:pre-wrap;font-size:12px">'+_esc(e.toString())+'\n\n'+_esc(e.stack)+'</pre></div>';}console.error('Render error:',e)}}



// Lightweight post-move update: targeted DOM updates instead of innerHTML rebuild
// Only updates squares that actually changed — avoids 5-15ms DOM rebuild per move
let _fullRenderTimer=0;

// v1.0.2 REDUNDANCY (first-principles): removed unused `_sqBgCache` declaration
// — it was declared but never assigned or read (leftover from an abandoned
// caching attempt). The actual background computation is cheap enough that
// per-square caching wasn't worth the bookkeeping, especially now that
// _updateSingleSq skips the DOM write entirely when the square's signature
// hasn't changed.
function _getSqBg(rr,cc,cm,isL,lastMove){
  let bg=isL?SQ_LIGHT:SQ_DARK;
  let ctrlBg=null;
  if(cm){const e=cm[rr][cc];if(e){const wc=e.white.length,bc=e.black.length;const myC=playerColor==='white'?wc:bc;const opC=playerColor==='white'?bc:wc;const net=myC-opC;const total=myC+opC;const adv=total>0?net/total:0;const str=Math.min(1,total/8);let hue;if(myC===0&&opC===0){ctrlBg='#3a2020'}else{if(adv>=0){hue=280-adv*60;}else{hue=280-adv*80;}if(hue>=360){hue-=360;}const sat=0.50+str*0.40;const lit=0.48-str*0.12;ctrlBg=`hsl(${Math.round(hue)},${Math.round(sat*100)}%,${Math.round(lit*100)}%)`}}}
  if(ctrlBg){bg=ctrlBg}
  return bg;
}

function _updateSingleSq(el,p,rr,cc,cm,isL,lastMove,_checkKingPos){
  // v1.0.2 PERF (first-principles): build a cheap signature string capturing
  // everything that affects this square's visual state. Only when the signature
  // changes do we touch the DOM (style.background, className, innerHTML).
  // Previously this function unconditionally rebuilt innerHTML for all 64
  // squares on every engine-progress callback (~10-50/sec), even though most
  // squares don't change between callbacks.
  const isSel=selectedSquare&&rr===selectedSquare.row&&cc===selectedSquare.col;
  const lastFrom=lastMove&&rr===lastMove.from.row&&cc===lastMove.from.col;
  const lastTo=lastMove?.to.row===rr&&lastMove.to.col===cc;
  const isCheckSq=_checkKingPos&&rr===_checkKingPos.row&&cc===_checkKingPos.col;
  const isLegal=legalSet.has(rr*8+cc);
  // v1.0.8 BUG FIX:
  // This lightweight single-square update path was missing the castle-rook
  // marker logic that renderInternal() and _updateChangedSquares() have.
  // Although the auto-clear-selection behavior after a move usually prevents
  // this path from rendering the marker, the inconsistency is a latent bug
  // that would surface if selection clearing changes. Use the same source of
  // truth (_computeCastlingRookSetForSelection) so all four render paths
  // produce identical output for castling-rook squares.
  const isCastlingRook=(function(){
    try{
      if(!selectedSquare||!legalMvs||!legalMvs.length)return false;
      const sp=gameState.board[selectedSquare.row]&&gameState.board[selectedSquare.row][selectedSquare.col];
      if(!sp||sp.type!=='king')return false;
      // Compute lazily and cache for the duration of one render pass via a
      // closure-scoped field on the function object (cheap, avoids leaking
      // to global scope and avoids recompute per square).
      if(_updateSingleSq._cachedSelKey!==selectedSquare){
        _updateSingleSq._cachedSelKey=selectedSquare;
        _updateSingleSq._cachedSet=_computeCastlingRookSetForSelection(selectedSquare,legalMvs);
      }
      return _updateSingleSq._cachedSet.has(rr*8+cc);
    }catch(e){return false;}
  })();
  // v1.0.8 PHASE 22: landing animation removed (Web Animations API handles motion)
  // v1.0.8 PHASE 3: visible 🔁/⚡ markers (computed once per render pass and
  // cached on the function object — see caller). Added to the signature so
  // the marker is added/removed when the underlying rights/target change.
  if(!_updateSingleSq._vmCache || _updateSingleSq._vmState!==gameState){
    _updateSingleSq._vmCache={
      castle:(typeof computeVisibleCastleMarks==='function')?computeVisibleCastleMarks(gameState):new Set(),
      ep:(typeof computeVisibleEpMark==='function')?computeVisibleEpMark(gameState):null
    };
    _updateSingleSq._vmState=gameState;
  }
  const hasCM=_updateSingleSq._vmCache.castle.has(String(rr*8+cc));
  const hasEM=_updateSingleSq._vmCache.ep&&_updateSingleSq._vmCache.ep.row===rr&&_updateSingleSq._vmCache.ep.col===cc;
  // Signature: piece color+type, selection, last-move from/to, check, legal,
  // control-map presence (cm), castling-rook marker, visible 🔁/⚡.
  // v1.0.8: isCastlingRook added to signature so the marker flips on/off
  // correctly when selection changes.
  // v1.0.8 PHASE 3: hasCM/hasEM added so markers flip on/off when rights/target change.
  // v1.0.8 PHASE 22: animCls removed from signature (landing animation removed —
  //   Web Animations API overlay handles piece-move motion independently).
  const _cmE=cm&&cm[rr]&&cm[rr][cc];
  const _cmSig=_cmE?_cmE.white.length+'.'+_cmE.black.length:'0.0';
  const sig=(p?p.color[0]+p.type:'--')+'|'+(isSel?1:0)+(lastFrom?1:0)+(lastTo?1:0)+(isCheckSq?1:0)+(isLegal?1:0)+(cm?1:0)+(isCastlingRook?1:0)+(hasCM?1:0)+(hasEM?1:0)+'|'+_cmSig;
  if(el._sig===sig)return; // No change — skip DOM writes entirely
  el._sig=sig;
  // Compute background only when we're going to write
  const bg=_getSqBg(rr,cc,cm,isL,lastMove);
  el.style.background=isSel?SQ_SEL:bg;
  el.className='sq'+(lastFrom?' last-from':'')+(lastTo?' last-to':'')+(isCheckSq?' in-check':'')+(isCastlingRook?' castle-rook':'');
  // v1.2.4 round-180 (A02): keep the cell's spoken label, selected state and
  //   roving tabindex in sync with the lightweight DOM update (guarded for
  //   the minimal element stubs used by the Node harness).
  if(typeof el.setAttribute==='function'){
    const _aLbl=a11ySqLabel(rr,cc,p,!!isSel,isLegal,isCastlingRook);
    if(typeof el.getAttribute!=='function'||el.getAttribute('aria-label')!==_aLbl)el.setAttribute('aria-label',_aLbl);
    el.setAttribute('aria-selected',isSel?'true':'false');
    el.setAttribute('tabindex',String((typeof reviewMode!=='undefined'&&reviewMode)?-1:a11yTabFor(rr,cc)));
  }
  const lbl=String.fromCodePoint(97+cc)+(8-rr);
  let inner=`<span class="lbl" aria-hidden="true" style="color:${isL?LBL_LIGHT:LBL_DARK};-webkit-text-stroke:.6px ${isL?LBL_STROKE_LIGHT:LBL_STROKE_DARK};paint-order:stroke fill;text-shadow:0 0 2px ${isL?LBL_STROKE_LIGHT:LBL_STROKE_DARK}">${lbl}</span>`;
  if(p){
    inner+=`<span class="pc ${p.color==='white'?'w':'bk'}" aria-hidden="true">${SYM[p.color][p.type]}</span>`;
  }
  if(isLegal&&!p&&!isCastlingRook)inner+=`<div class="dot"></div>`;
  if(isLegal&&p&&!isCastlingRook)inner+=`<div class="ring"></div>`;
  // v1.0.8: castle-ring marker, identical to renderInternal / _updateChangedSquares.
  if(isCastlingRook)inner+=`<div class="castle-ring" role="img" aria-label="${T('castle_rook_hint')}"></div>`;
  // v1.0.8 PHASE 3: visible 🔁/⚡ markers (all modes)
  if(hasCM)inner+=`<span class="setup-castle-mark" aria-hidden="true">🔁</span>`;
  if(hasEM)inner+=`<span class="setup-ep-mark" aria-hidden="true">⚡</span>`;
  el.innerHTML=inner;
}

/**
 * Update the UI after a move is made. Uses incremental DOM updates for the board
 * and eval display, then schedules a full render for move history updates.
 * @side-effect Modifies DOM incrementally, schedules delayed full render
 */
function updateAfterMove(){requestEngineEval();
  try{
  // If game over or in special modes, fall back to full render
  // v1.0.8 PHASE 22: landing animation state removed (Web Animations API)
  if(gameOver||setupMode||reviewMode||showNewGameDialog||pendingPromotion){render();return;}
  const gridEl=document.getElementById('board-grid');
  if(!gridEl){render();return;}
  // Update control map cache (board has changed after a move)
  const ctrlKey=showCtrlMap?gameState.hash:'off';
  if(ctrlKey!==cachedCtrlKey){cachedCtrlMap=showCtrlMap?getCtrlMap(gameState.board):null;cachedCtrlKey=ctrlKey;}
  // v1.2.4 round-94 (P1-40): XOR keeps the original black-to-move-down
  //   default while allowing a pure camera flip that does NOT change sides.
  const flip=(playerColor==='black')!==(typeof boardFlipped!=='undefined'&&boardFlipped);
  let _checkKingPos=getCheckKingPos(gameState);
  const cm=showCtrlMap?cachedCtrlMap:null;
  // Targeted update: only update squares that actually changed
  const sqEls=gridEl.querySelectorAll('.sq');
  if(sqEls.length===64){
    for(let r=0;r<8;r++){for(let c=0;c<8;c++){
      const rr=flip?7-r:r;const cc=flip?7-c:c;
      const el=sqEls[r*8+c];
      const p=gameState.board[rr][cc];
      const isL=(r+c)%2===0;
      _updateSingleSq(el,p,rr,cc,cm,isL,lastMove,_checkKingPos);
    }}
  }else{
    // Fallback: rebuild if grid structure is wrong
    let bh='';
    // v1.0.8 PHASE 3: compute visible markers once per fallback rebuild
    const _fbCastleMarks=(typeof computeVisibleCastleMarks==='function')?computeVisibleCastleMarks(gameState):new Set();
    const _fbEpMark=(typeof computeVisibleEpMark==='function')?computeVisibleEpMark(gameState):null;
    // v1.2.4 round-108 (R-04): the castling-rook set was the ONE thing this
    //   fallback path never computed, so it produced squares without the
    //   `castle-rook` class, without `.castle-ring`, and with the plain legal-move
    //   dot/ring — i.e. a green capture ring where the golden castling marker
    //   belongs. The comment at _updateSingleSq claims "all four render paths
    //   produce identical output for castling-rook squares"; only three did.
    const _fbCastlingRookSet=(typeof _computeCastlingRookSetForSelection==='function')?_computeCastlingRookSetForSelection(selectedSquare,legalMvs):new Set();
    for(let r=0;r<8;r++){for(let c=0;c<8;c++){
      const rr=flip?7-r:r;const cc=flip?7-c:c;
      const p=gameState.board[rr][cc];const isL=(r+c)%2===0;
      const bg=_getSqBg(rr,cc,cm,isL,lastMove);
      const isSel=selectedSquare&&rr===selectedSquare.row&&cc===selectedSquare.col;
      const lastFrom=lastMove&&rr===lastMove.from.row&&cc===lastMove.from.col;
      const lastTo=lastMove?.to.row===rr&&lastMove.to.col===cc;
      const isCheckSq=_checkKingPos&&rr===_checkKingPos.row&&cc===_checkKingPos.col;
      const isLegal=legalSet.has(rr*8+cc);
      const isCastlingRook=_fbCastlingRookSet.has(rr*8+cc);
      const _hasCM=_fbCastleMarks.has(String(rr*8+cc));
      const _hasEM=_fbEpMark?.row===rr&&_fbEpMark.col===cc;
      const lbl=String.fromCodePoint(97+cc)+(8-rr);
      bh+=`<div class="sq${lastFrom?' last-from':''}${lastTo?' last-to':''}${isCheckSq?' in-check':''}${isCastlingRook?' castle-rook':''}" style="background:${isSel?SQ_SEL:bg}" data-r="${rr}" data-c="${cc}" onclick="sqClick(${rr},${cc})">`;
      bh+=`<span class="lbl" aria-hidden="true" style="color:${isL?LBL_LIGHT:LBL_DARK};-webkit-text-stroke:.6px ${isL?LBL_STROKE_LIGHT:LBL_STROKE_DARK};paint-order:stroke fill;text-shadow:0 0 2px ${isL?LBL_STROKE_LIGHT:LBL_STROKE_DARK}">${lbl}</span>`;
      if(p){bh+=`<span class="pc ${p.color==='white'?'w':'bk'}" aria-hidden="true">${SYM[p.color][p.type]}</span>`;}
      // round-108 (R-04): the !isCastlingRook guards match the other three paths —
      //   a castling rook square must not also get the plain legal-move marker.
      if(isLegal&&!p&&!isCastlingRook)bh+=`<div class="dot"></div>`;
      if(isLegal&&p&&!isCastlingRook)bh+=`<div class="ring"></div>`;
      if(isCastlingRook)bh+=`<div class="castle-ring" role="img" aria-label="${T('castle_rook_hint')}"></div>`;
      if(_hasCM)bh+=`<span class="setup-castle-mark" aria-hidden="true">🔁</span>`;
      if(_hasEM)bh+=`<span class="setup-ep-mark" aria-hidden="true">⚡</span>`;
      bh+=`</div>`}}
    gridEl.innerHTML=bh;
    // v1.2.3 round-48 (RED-5): `_sqElCache=null` removed — the cache was dead
    //   (zero readers); no invalidation needed anymore.
    // v1.0.2 (qw3.7max audit): clear _rListEl too — the board-only rebuild
    // path doesn't touch the review-moves list, but clearing keeps the cache
    // honest if the element was removed from the DOM by a higher-level rebuild.
    _rListEl=null;
  }
  // Update eval display
  _updateEvalDisplay();
  // Invalidate arrow cache since board state changed
  _invalidateArrowCache();
  _updateArrows(hoveredSquare||selectedSquare);

  // v1.0.8 PHASE 22: landing animation state removed (Web Animations API).
  // Schedule a full render later for move history + other side panel updates.
  //   (v1.2.3 round-20: markDirty removed as dead code — it always routed to
  //   render() anyway, so call render() directly.)
  if(_fullRenderTimer)clearTimeout(_fullRenderTimer);
  // v1.2.4 round-94 (P1-38): the 350ms timer fired while isAIThinking was
  //   true (doAIMove is scheduled right after updateAfterMove), so render()
  //   was DROPPED with no re-arm — the move list stayed stale for the whole
  //   engine search. Re-schedule (bounded) instead of discarding.
  const _scheduleFullRender=(delay,_tries)=>{
    _fullRenderTimer=setTimeout(function(){
      if((animationInProgress||isAIThinking)&&(_tries||0)<40){_scheduleFullRender(250,(_tries||0)+1);return;}
      try{render();}catch(e){console.warn('[UI] full render failed:',e?.message?e.message:e);}
    },delay||350);
  };
  _scheduleFullRender(350,0);
  }catch(e){render();}
}

// ===================== INTERACTIONS =====================
// Fast arrow-only update: persistent SVG with pre-built markers, only line elements change
let _cachedSvgEl=null;    // persistent SVG element
let _cachedSvgLines=[];   // cached line elements for quick removal
let _cachedArrowKey='';   // cache key to skip redundant updates
let _prevHoverSq=null;    // track previous hovered square for targeted update
let _prevSelSq=null;      // track previous selected square for targeted update

// Initialize or retrieve the persistent SVG overlay
function _getSvgOverlay(){
  // Validate cached bwrap: if detached from DOM, re-query
  // v1.0.2 FIX (audit): use document.body.contains() instead of parentNode —
  // parentNode is still set if the node was moved into an off-DOM fragment.
  if(_cachedBwrap&&!document.body.contains(_cachedBwrap))_cachedBwrap=null;
  const bwrapEl=_cachedBwrap||(_cachedBwrap=document.querySelector('.bwrap'));
  if(!bwrapEl)return null;
  if(_cachedSvgEl?.parentNode===bwrapEl){_cachedSvgEl.setAttribute('width',8*CELL);_cachedSvgEl.setAttribute('height',8*CELL);return _cachedSvgEl;}
  // Create persistent SVG with pre-built defs/markers (created once, never recreated)
  const svgEl=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svgEl.style.cssText='position:absolute;inset:0;pointer-events:none;z-index:10';
  svgEl.setAttribute('width',8*CELL);svgEl.setAttribute('height',8*CELL);
  const defs=document.createElementNS('http://www.w3.org/2000/svg','defs');
  const mk1=document.createElementNS('http://www.w3.org/2000/svg','marker');
  mk1.setAttribute('id','ah-b');mk1.setAttribute('markerWidth','8');mk1.setAttribute('markerHeight','6');
  mk1.setAttribute('refX','7');mk1.setAttribute('refY','3');mk1.setAttribute('orient','auto');
  // Arrow marker colors match the arrow stroke colors.
  // ah-b (friendly/player): warm gold (#D4A017) — matches friendly arrow stroke
  // ah-r (opponent): cool silver-blue (#8A9BAE) — matches opponent arrow stroke
  const pg1=document.createElementNS('http://www.w3.org/2000/svg','polygon');
  pg1.setAttribute('points','0 0,8 3,0 6');pg1.setAttribute('fill','#D4A017');
  mk1.appendChild(pg1);defs.appendChild(mk1);
  const mk2=document.createElementNS('http://www.w3.org/2000/svg','marker');
  mk2.setAttribute('id','ah-r');mk2.setAttribute('markerWidth','8');mk2.setAttribute('markerHeight','6');
  mk2.setAttribute('refX','7');mk2.setAttribute('refY','3');mk2.setAttribute('orient','auto');
  const pg2=document.createElementNS('http://www.w3.org/2000/svg','polygon');
  pg2.setAttribute('points','0 0,8 3,0 6');pg2.setAttribute('fill','#8A9BAE');
  mk2.appendChild(pg2);defs.appendChild(mk2);
  svgEl.appendChild(defs);
  // Insert SVG after bgrid
  const bgrid=bwrapEl.querySelector('.bgrid');
  if(bgrid?.nextSibling){bwrapEl.insertBefore(svgEl,bgrid.nextSibling)}
  else{bwrapEl.appendChild(svgEl)}
  _cachedSvgEl=svgEl;_cachedSvgLines=[];
  return svgEl;
}

// Update only arrow lines in the persistent SVG (fast path)
function _updateArrows(infoSq){
  const cm=showCtrlMap?cachedCtrlMap:null;
  // v1.2.4 round-94 (P1-40): XOR keeps the original black-to-move-down
  //   default while allowing a pure camera flip that does NOT change sides.
  const flip=(playerColor==='black')!==(typeof boardFlipped!=='undefined'&&boardFlipped);
  // Build cache key to skip redundant updates
  const arrowKey=(!infoSq||!cm)?'none':infoSq.row+','+infoSq.col;
  if(arrowKey===_cachedArrowKey)return; // nothing changed, skip
  _cachedArrowKey=arrowKey;
  // If no arrows needed, just clear existing ones
  if(!infoSq||!cm){
    for(let i=0;i<_cachedSvgLines.length;i++)_cachedSvgLines[i].remove();
    _cachedSvgLines=[];
    return;
  }
  const svgEl=_getSvgOverlay();
  if(!svgEl)return;
  // Remove old lines quickly (no DOM search, just cached refs)
  for(let i=0;i<_cachedSvgLines.length;i++)_cachedSvgLines[i].remove();
  _cachedSvgLines=[];
  const e=cm[infoSq.row][infoSq.col];
  if(!e)return;
  const oppC=OPP_COLOR[playerColor];
  // v1.1.0 Phase 53 (revision): Exclude arrows from a king whose destination
  //   (infoSq) is controlled by the opponent — the king cannot legally move
  //   there, so showing an arrow to it would misrepresent an illegal king
  //   move as a valid control/threat. This applies to BOTH player's king and
  //   opponent's king (a king never moves into check, regardless of side).
  //   For non-king pieces, all control arrows are shown (they represent
  //   attacks/defenses, not moves — a pinned piece still "controls" squares).
  const arrows=[];
  for(const c of e[playerColor]){
    // Skip king→infoSq arrow if infoSq is controlled by opponent (illegal king move)
    if(c.piece.type==='king' && e[oppC].length>0)continue;
    arrows.push({from:c.position,to:infoSq,isFriendly:true});
  }
  for(const c of e[oppC]){
    // Skip king→infoSq arrow if infoSq is controlled by player (illegal king move for opponent)
    if(c.piece.type==='king' && e[playerColor].length>0)continue;
    arrows.push({from:c.position,to:infoSq,isFriendly:false});
  }
  for(const ar of arrows){
    const _afc=flip?7-ar.from.col:ar.from.col,_afr=flip?7-ar.from.row:ar.from.row;
    const _atc=flip?7-ar.to.col:ar.to.col,_atr=flip?7-ar.to.row:ar.to.row;
    const fx=_afc*CELL+CELL/2,fy=_afr*CELL+CELL/2,tx=_atc*CELL+CELL/2,ty=_atr*CELL+CELL/2;
    // v1.2.3 round-38 (SonarCloud S7769): use Math.hypot(dx,dy) instead of
    //   Math.sqrt(dx*dx + dy*dy).
    const dx=tx-fx,dy=ty-fy,len=Math.hypot(dx,dy),sh=14,rt=len>0?(len-sh)/len:1;
    const ex=fx+dx*rt,ey=fy+dy*rt;
    const line=document.createElementNS('http://www.w3.org/2000/svg','line');
    line.setAttribute('x1',fx);line.setAttribute('y1',fy);
    line.setAttribute('x2',ex);line.setAttribute('y2',ey);
    // Friendly arrows: warm gold; Opponent arrows: cool silver-blue
    line.setAttribute('stroke',ar.isFriendly?'#D4A017':'#8A9BAE');
    line.setAttribute('stroke-width','4');line.setAttribute('stroke-opacity','0.85');line.setAttribute('stroke-linecap','round');
    line.setAttribute('marker-end',ar.isFriendly?'url(#ah-b)':'url(#ah-r)');
    svgEl.appendChild(line);
    _cachedSvgLines.push(line);
  }
}

// Invalidate arrow cache (call when board state changes)
function _invalidateArrowCache(){
  // Remove old line elements from DOM before clearing cache
  if(_cachedSvgEl){
    for(let i=0;i<_cachedSvgLines.length;i++){
      try{_cachedSvgLines[i].remove();}catch(e){console.warn('[UI]',e?.message?e.message:e);}
    }
  }
  _cachedArrowKey='';_cachedSvgLines=[];
}

// Update only the squares that visually changed (old hover/sel → new hover/sel)
// oldLegalSet/newLegalSet track legal move dots that need adding/removing
function _updateChangedSquares(oldInfoSq,newInfoSq,oldLegalSet,newLegalSet){
  const gridEl=document.getElementById('board-grid');
  if(!gridEl){return;}
  // v1.2.4 round-94 (P1-40): XOR keeps the original black-to-move-down
  //   default while allowing a pure camera flip that does NOT change sides.
  const flip=(playerColor==='black')!==(typeof boardFlipped!=='undefined'&&boardFlipped);
  let _checkKingPos=getCheckKingPos(gameState);
  const cm=showCtrlMap?cachedCtrlMap:null;
  const sqEls=gridEl.querySelectorAll('.sq');
  if(sqEls.length!==64)return; // safety check
  // v1.0.6 FIX: Compute the castling-rook square set for the CURRENT selection
  // state. This must match the logic in renderInternal() so the golden dashed
  // ring marker stays in sync with selection changes. Without this, the marker
  // was only added during full renders (renderInternal) and never updated by
  // the lightweight path — causing it to not appear on king selection, and to
  // get stuck after appearing (since _updateChangedSquares didn't remove it).
  const _curCastlingRookSet=_computeCastlingRookSetForSelection(selectedSquare,legalMvs);
  // Compute the PREVIOUS castling-rook set (based on the old selection state).
  // We need this to know which squares to CLEAR the marker from when the
  // selection changes away from a castling-capable king.
  // v1.0.6 PERF: Instead of recomputing legalMoves() for the previous selection
  // (which calls pseudoMoves + makeMvInPlace/unmakeMv for every candidate —
  // expensive on rapid clicks), we derive the castling rooks from _prevLegalSet
  // (the Set of row*8+col keys we already track). If the previous selection was
  // a king and _prevLegalSet contains col 6 (kingside) or col 2 (queenside) on
  // the home row, we know castling was legal and can compute the rook column
  // without re-running the full legal-move generator.
  let _prevCastlingRookSet=new Set();
  if(_prevSelSq){
    try{
      const _prevPiece=gameState.board[_prevSelSq.row]&&gameState.board[_prevSelSq.row][_prevSelSq.col];
      if(_prevPiece?.type==='king'&&_prevPiece.color===playerColor){
        const _homeRow=_prevPiece.color==='white'?7:0;
        if(_prevSelSq.row===_homeRow){
          // Check if kingside (col 6) or queenside (col 2) was in the legal set
          const _ksKey=_homeRow*8+6;
          const _qsKey=_homeRow*8+2;
          if(_prevLegalSet.has(_ksKey)){
            // Kingside castling was legal — find the rook column
            let rCol=7; // standard chess default
            if(gameVariant !== undefined&&gameVariant==='chess960'&&typeof chess960CastlingRookMove==='function'){
              const rm=chess960CastlingRookMove(gameState,_prevPiece.color,'kingside');
              if(rm)rCol=rm.rookFrom;
            }
            _prevCastlingRookSet.add(_homeRow*8+rCol);
          }
          if(_prevLegalSet.has(_qsKey)){
            let rCol=0; // standard chess default
            if(gameVariant !== undefined&&gameVariant==='chess960'&&typeof chess960CastlingRookMove==='function'){
              const rm=chess960CastlingRookMove(gameState,_prevPiece.color,'queenside');
              if(rm)rCol=rm.rookFrom;
            }
            _prevCastlingRookSet.add(_homeRow*8+rCol);
          }
        }
      }
    }catch(e){console.warn('[UI]',e?.message?e.message:e);}
  }
  // Collect logical positions that need updating
  const logicPositions=new Set();
  if(oldInfoSq)logicPositions.add(oldInfoSq.row*8+oldInfoSq.col);
  if(newInfoSq)logicPositions.add(newInfoSq.row*8+newInfoSq.col);
  // Old legal dots need removal, new legal dots need addition
  for(const pos of oldLegalSet)logicPositions.add(pos);
  for(const pos of newLegalSet)logicPositions.add(pos);
  // Also include selected square itself
  if(selectedSquare)logicPositions.add(selectedSquare.row*8+selectedSquare.col);
  // v1.0.6 FIX: Include castling-rook squares (both old and new) so the
  // marker is added when a king is selected and removed when deselected.
  for(const pos of _curCastlingRookSet)logicPositions.add(pos);
  for(const pos of _prevCastlingRookSet)logicPositions.add(pos);
  // v1.0.8 PHASE 3: Include squares with visible 🔁/⚡ markers so they get
  // updated by the lightweight path (not just by full re-renders). Also
  // include any PREVIOUS marker squares (we'd need a previous-state cache
  // for that — for simplicity we rely on the signature check inside
  // _updateSingleSq / _updateChangedSquares to skip unchanged squares).
  const _ucsCastleMarks=(typeof computeVisibleCastleMarks==='function')?computeVisibleCastleMarks(gameState):new Set();
  const _ucsEpMark=(typeof computeVisibleEpMark==='function')?computeVisibleEpMark(gameState):null;
  for(const pos of _ucsCastleMarks)logicPositions.add(pos);
  if(_ucsEpMark)logicPositions.add(_ucsEpMark.row*8+_ucsEpMark.col);
  for(const posKey of logicPositions){
    const lr=Math.floor(posKey/8),lc=posKey%8; // logical row, col
    // Convert logical position to display position (same formula as renderInternal)
    const dr=flip?7-lr:lr; const dc=flip?7-lc:lc;
    // Display position to grid index
    const el=sqEls[dr*8+dc];
    if(!el)continue;
    const p=gameState.board[lr][lc];
    const isL=(dr+dc)%2===0;
    let bg=_getSqBg(lr,lc,cm,isL,lastMove);
    const isSel=selectedSquare&&lr===selectedSquare.row&&lc===selectedSquare.col;
    if(isSel)bg=SQ_SEL;
    const isLegal=newLegalSet.has(lr*8+lc);
    const isCheckSq=_checkKingPos&&lr===_checkKingPos.row&&lc===_checkKingPos.col;
    const lastFrom=lastMove&&lr===lastMove.from.row&&lc===lastMove.from.col;
    const lastTo=lastMove?.to.row===lr&&lastMove.to.col===lc;
    // v1.0.6 FIX: Add castle-rook class when this square is a castling rook
    // for the currently-selected king. This keeps the marker in sync with
    // selection changes via the lightweight update path.
    const isCastlingRook=_curCastlingRookSet.has(lr*8+lc);
    // v1.0.8 PHASE 3: visible markers
    const _hasCM=_ucsCastleMarks.has(String(lr*8+lc));
    const _hasEM=_ucsEpMark?.row===lr&&_ucsEpMark.col===lc;
    // v1.2.3 round-48 (BUG-7): keep el._sig in sync with the DOM writes below.
    //   _updateSingleSq (the updateAfterMove path) skips a square entirely when
    //   its recomputed signature matches el._sig; this path previously wrote
    //   dots/rings WITHOUT updating _sig, so a later updateAfterMove compared
    //   against the stale signature, saw a false match, and skipped the DOM
    //   write — leaving ghost legal-move dots/rings until the next full render.
    //   The signature components must stay identical to _updateSingleSq's.
    const _cmE=cm&&cm[lr]&&cm[lr][lc];
    const _cmSig=_cmE?_cmE.white.length+'.'+_cmE.black.length:'0.0';
    const sig=(p?p.color[0]+p.type:'--')+'|'+(isSel?1:0)+(lastFrom?1:0)+(lastTo?1:0)+(isCheckSq?1:0)+(isLegal?1:0)+(cm?1:0)+(isCastlingRook?1:0)+(_hasCM?1:0)+(_hasEM?1:0)+'|'+_cmSig;
    el._sig=sig;
    el.style.background=bg;
    el.className='sq'+(lastFrom?' last-from':'')+(lastTo?' last-to':'')+(isCheckSq?' in-check':'')+(isCastlingRook?' castle-rook':'');
    // v1.2.4 round-180 (A02): mirror the full render's gridcell aria state.
    if(typeof el.setAttribute==='function'){
      const _aLbl=a11ySqLabel(lr,lc,p,!!isSel,isLegal,isCastlingRook);
      if(typeof el.getAttribute!=='function'||el.getAttribute('aria-label')!==_aLbl)el.setAttribute('aria-label',_aLbl);
      el.setAttribute('aria-selected',isSel?'true':'false');
      el.setAttribute('tabindex',String((typeof reviewMode!=='undefined'&&reviewMode)?-1:a11yTabFor(lr,lc)));
    }
    const lbl=String.fromCodePoint(97+lc)+(8-lr);
    let inner=`<span class="lbl" aria-hidden="true" style="color:${isL?LBL_LIGHT:LBL_DARK};-webkit-text-stroke:.6px ${isL?LBL_STROKE_LIGHT:LBL_STROKE_DARK};paint-order:stroke fill;text-shadow:0 0 2px ${isL?LBL_STROKE_LIGHT:LBL_STROKE_DARK}">${lbl}</span>`;
    if(p){inner+=`<span class="pc ${p.color==='white'?'w':'bk'}" aria-hidden="true">${SYM[p.color][p.type]}</span>`;}
    if(isLegal&&!p&&!isCastlingRook)inner+=`<div class="dot"></div>`;
    if(isLegal&&p&&!isCastlingRook)inner+=`<div class="ring"></div>`;
    // v1.0.6 FIX: Add castle-ring marker when this square is a castling rook.
    // This matches renderInternal's logic. The marker is a golden dashed ring
    // that signals "click me to castle".
    if(isCastlingRook)inner+=`<div class="castle-ring" role="img" aria-label="${T('castle_rook_hint')}"></div>`;
    // v1.0.8 PHASE 3: visible 🔁/⚡ markers (all modes)
    if(_hasCM)inner+=`<span class="setup-castle-mark" aria-hidden="true">🔁</span>`;
    if(_hasEM)inner+=`<span class="setup-ep-mark" aria-hidden="true">⚡</span>`;
    el.innerHTML=inner;
  }
}

// v1.0.6 NEW: Pure helper that computes the castling-rook square set for a
// given selection + legalMoves, WITHOUT mutating global state. Used by both
// _updateChangedSquares (for current and previous selection) to keep the
// marker in sync. Returns a Set of row*8+col keys.
function _computeCastlingRookSetForSelection(selPos,moves){
  const result=new Set();
  if(!selPos||!gameState||!gameState.board)return result;
  try{
    const _p=gameState.board[selPos.row]&&gameState.board[selPos.row][selPos.col];
    if(!_p||_p.type!=='king'||_p.color!==playerColor)return result;
    if(gameOver||isAIThinking||reviewMode||setupMode||pendingPromotion)return result;
    if(gameState.currentTurn!==playerColor)return result;
    const _moves=moves||[];
    for(const m of _moves){
      if(m?.castle){
        let rookCol=-1;
        if(gameVariant !== undefined&&gameVariant==='chess960'&&typeof chess960CastlingRookMove==='function'){
          try{
            const rm=chess960CastlingRookMove(gameState,_p.color,m.castle);
            if(rm)rookCol=rm.rookFrom;
          }catch(e){console.warn('[UI]',e?.message?e.message:e);}
        }else{
          rookCol=m.castle==='kingside'?7:0;
        }
        if(rookCol>=0){
          result.add(selPos.row*8+rookCol);
        }
      }
    }
  }catch(e){console.warn('[UI]',e?.message?e.message:e);}
  return result;
}

// Fast combined update for hover/selection changes: arrows + changed squares only
// Also need to track previous legal moves for proper dot/ring cleanup
let _prevLegalSet=new Set();
/**
 * Lightweight board update for hover/selection changes.
 * Only updates arrows and changed squares, avoiding full DOM rebuild.
 * @side-effect Updates DOM incrementally via _updateChangedSquares and _updateArrows
 */
function _updateBoardLightweight(){
  const oldInfoSq=_prevHoverSq||_prevSelSq;
  const newInfoSq=hoveredSquare||selectedSquare;
  // P2 PERF: Early-exit when nothing meaningful changed (avoids unnecessary DOM work)
  // v1.0.2 (qw3.7max audit): use optional chaining for cleaner null-safe comparison.
  // When both are null, undefined !== undefined is false — covers all edge cases.
  // Renamed _newHover → _infoChanged (the variable tracks info-square changes, not just hover).
  const _selChanged=(selectedSquare?.row!==_prevSelSq?.row)||(selectedSquare?.col!==_prevSelSq?.col);
  const _infoChanged=(oldInfoSq?.row!==newInfoSq?.row)||(oldInfoSq?.col!==newInfoSq?.col);
  // Compute current legal positions
  const curLegalSet=new Set();
  if(selectedSquare){for(const m of legalMvs)curLegalSet.add(m.row*8+m.col);}
  // Check if legal moves changed
  let _legalChanged=_selChanged;
  if(!_legalChanged){if(curLegalSet.size!==_prevLegalSet.size){_legalChanged=true;}else{for(const p of curLegalSet){if(!_prevLegalSet.has(p)){_legalChanged=true;break;}}}}
  if(!_selChanged&&!_infoChanged&&!_legalChanged)return; // Nothing changed, skip
  // Invalidate arrow cache if selection changed
  if(_selChanged)_invalidateArrowCache();
  // Update only changed squares
  _updateChangedSquares(oldInfoSq,newInfoSq,_prevLegalSet,curLegalSet);
  // Update arrows (uses cache internally)
  _updateArrows(newInfoSq);
  // Update control info panel
  _updateCtrlInfoPanel();
  // Track state for next update
  _prevHoverSq=hoveredSquare?{row:hoveredSquare.row,col:hoveredSquare.col}:null;
  _prevSelSq=selectedSquare?{row:selectedSquare.row,col:selectedSquare.col}:null;
  _prevLegalSet=curLegalSet;
}

// v1.2.3 round-30 (perf): the ctrl-info-card element has a stable id
//   (rendered at line 3104). The previous text-scan fallback
//   (querySelectorAll('.card') + .textContent.includes('控制')/'Control')
//   ran on every hover/selection change and was O(cards) per call.
//   Removed the _cachedCtrlCard cache — getElementById is O(1) and the
//   element lookup is already cheap.
function _updateCtrlInfoPanel(){
  const ctrlCard=document.getElementById('ctrl-info-card');
  if(!ctrlCard)return;
  // round-109 (CodeRabbit PR#68 #2): the synchronous hide is NOT unreachable.
  //   render() defers in two ways -- animationInProgress (up to 10 x 200ms
  //   retries, 2s self-heal) and the 'now-lastRenderTime<8' rAF throttle -- so
  //   after 'showCtrlMap=false;render()' the OLD #ctrl-info-card can survive for
  //   that window. A hover / selection change in it reaches this function and
  //   would write an empty control map into a card that must be hidden.
  //   round-108 (7.3) removed this branch as "unreachable"; that was wrong.
  if(!showCtrlMap){ctrlCard.style.display='none';return;}
  const infoSq=hoveredSquare||selectedSquare;
  const cm=showCtrlMap?cachedCtrlMap:null;
  let infoCtrl=null;
  // v1.0.2 FIX (audit): reuse the control-map entry directly (no new object).
  if(infoSq&&cm){const e=cm[infoSq.row][infoSq.col];if(e)infoCtrl=e;}
  const oppC=OPP_COLOR[playerColor];
  // round-108 (7.3): body from the shared helper — identical to the full-page
  //   path by construction, which is the entire point.
  ctrlCard.innerHTML=_ctrlInfoCardHTML(infoSq,infoCtrl,oppC);
}


let _redoStack=[]; // Stack for redo (stores states pushed by undoMove)

// v1.2.4 round-103 (T-13): cross-module write accessors for the PGN-import
//   rollback manifest. round-100 (T-32) drove snapshot+restore from ONE
//   manifest, but its setters used bare cross-module assignment - SonarJS
//   S2703 reads that per-file as an implicit global. round-85/93 established
//   "single let + accessor" for cross-module writes; the manifest now follows
//   it. NO duplicate let is introduced: the declaration stays in this module
//   and only the write is re-routed.
function setRedoStack(v){_redoStack=v;}

/**
 * Enter review mode — replay all moves and prepare review states.
 * @side-effect Sets reviewMode=true, populates reviewStates, requests engine eval
 */
function enterReview(){_cachedStatus=null;_cachedStatusKey='';
// v1.2.4 round-84 (R77 BUG-01): entering review swaps the board to the
//   review position — any in-flight engine request for the live position is
//   void. (exitReview restores the live position and re-triggers doAIMove
//   when it is the AI's turn, which re-synchronizes the request identity.)
if(typeof _invalidateAiRequest==='function')_invalidateAiRequest('enter-review');
// v1.2.4 round-125: review voids the live position — the hint watchdog must not restart
//   an engine search for it, and a late onHintMove must be dropped with the state.
if(typeof _clearHintSafetyTimer==='function')_clearHintSafetyTimer();
// v1.2.4 round-136: a hint whose 10 ms dispatch timer is still pending must not reach the
//   engine after the board switched to the review position.
if(typeof window!=='undefined'&&window._hintDispatchTimer){clearTimeout(window._hintDispatchTimer);window._hintDispatchTimer=0;}
isHintLoading=false;hintText='';setHintBarInfo('');
// v1.0.8 PHASE 24 (bug fix): clear any in-progress animation so the overlay
//   doesn't persist into review mode.
_clearAnimationState();
// v1.0.8 PHASE 22 supplement: enter-review sound (沉思音)
try{if(typeof playSound==='function')playSound('enterReview');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
// v1.1.0 Phase 57 FIX (visual annotation residue): Clear the '_initial' key
//   from the visual annotations cache to ensure fresh computation. The cached
//   '_initial' annotations may be stale from a previous review session:
//     - The '_initial' key is populated lazily by _computeInitialPositionAnnotations()
//       on the first render at reviewStep=0.
//     - That function (after the Phase 57 fix below) reads reviewStates[0].state
//       (the initial position), but in PREVIOUS review sessions it may have read
//       the LIVE gameState (mid-game), producing annotations for the mid-game
//       position rather than the initial position.
//     - The '_initial' key is NEVER cleared by _invalidateCachesForUndoneMoves
//       (which only deletes NUMERIC keys >= N). It IS cleared by _resetGameUIState
//       (called by new game / import / setup-complete / FEN import), but if the
//       user re-enters review WITHOUT one of those entry points in between
//       (e.g., continues playing the same game and re-enters review), the stale
//       '_initial' cache would persist and the wrong annotations would render.
//   We deliberately do NOT clear the NUMERIC keys (0..N-1) — those were computed
//   during play (via _computeAndCacheVisualAnnotations after each move) and are
//   still valid for the current moveRecords.
if(typeof _visualAnnotationsCache!=='undefined'&&_visualAnnotationsCache){
  try{_visualAnnotationsCache.delete('_initial');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
}
// v1.2.3 round-48 (RED-7): _resetRvVirtualState() call removed — the virtual
// list pipeline is disabled by design (RV_VIRTUAL_THRESHOLD=Infinity) and its
// per-session bookkeeping was deleted.
// v1.0.4 Round-5 Rev19: Allow entering review mode with zero move records.
// Previously this returned early, blocking the user from reaching the review
// toolbar (which hosts the 📚 PGN Cache Manager and 🗃️ import buttons) when
// no moves had been played yet. Now we fall through — reviewStates will have
// exactly one entry (the starting position), reviewStep=0, and the user can
// immediately use 📚/🗃️ to import a PGN. After import, exitReview()+enterReview()
// re-run with the new moveRecords.
// Save a complete snapshot of the game state before entering review mode.
// exitReview() will restore from this snapshot so the player returns to the
// exact position they were at (not the initial position).
_preReviewSnapshot={
  gameState:cloneS(gameState),
  moveRecords:moveRecords.map(function(r){if(r===null){return null;}const c={...r};if(r.variations){c.variations=r.variations.map(function(v){return {...v};});}return c;}),
  lastMove:lastMove?{from:{row:lastMove.from.row,col:lastMove.from.col},to:{row:lastMove.to.row,col:lastMove.to.col}}:null,
  stateHistory:stateHistory.map(function(s){return{state:cloneS(s.state),selectedSquare:s.selectedSquare?{row:s.selectedSquare.row,col:s.selectedSquare.col}:null,legalMvs:s.legalMvs?[].concat(s.legalMvs):[],moveRecords:s.moveRecords?[].concat(s.moveRecords):[],lastMove:s.lastMove?(s.lastMove.from?{from:{row:s.lastMove.from.row,col:s.lastMove.from.col},to:{row:s.lastMove.to.row,col:s.lastMove.to.col}}:s.lastMove):null,gameOver:s.gameOver,clocks:s.clocks?_recoveryJsonClone(s.clocks):null,recoveryBase:s.recoveryBase===true,replayBase:s.replayBase===true};}),
  // v1.2.4 round-124 (B9-05): history AND redo entries must carry their clocks —
  //   without them _restoreClocks() gets an empty snapshot after a review round trip
  //   and the player resumes from another position's balance / delay state.
  _redoStack:_redoStack.map(function(s){return{state:cloneS(s.state),moveRecords:[].concat(s.moveRecords),lastMove:s.lastMove?(s.lastMove.from?{from:{row:s.lastMove.from.row,col:s.lastMove.from.col},to:{row:s.lastMove.to.row,col:s.lastMove.to.col}}:s.lastMove):null,clocks:s.clocks?_recoveryJsonClone(s.clocks):null};}),
  gameOver:gameOver,
  selectedSquare:selectedSquare?{row:selectedSquare.row,col:selectedSquare.col}:null,
  legalMvs:[].concat(legalMvs),
  legalSet:new Set(legalSet),
  playerColor:playerColor,
  reviewBaseState:reviewBaseState?cloneS(reviewBaseState):null
};
// Derive reviewBaseState from stateHistory[0] (the initial position captured
// at game start). Review replays moves from the initial position, so the
// base must be the initial position — not the current gameState (which may
// be mid-game after an undo). Falls back to gameState only if stateHistory
// is empty (e.g., entering review immediately after game start with no
// stateHistory entries yet).
// v1.2.4 round-100 (T-40): the derivation now lives in ONE place —
//   _deriveReviewBaseState() (declared next to the reviewBaseState binding
//   above), which ui-gameflow.js also uses. The two former definitions
//   were incompatible: this one starts from the position BEFORE
//   moveRecords[0] (the ECO moves are part of moveRecords and are replayed
//   on top of the base), the game-start one started AFTER the ECO moves.
reviewBaseState=_deriveReviewBaseState();
reviewMode=true;reviewStates=[];
// v1.2.4 round-101 (A方案 ④): 绑定「这份缓存属于哪一局」。缓存 key 只有步序、
//   不含对局身份，且会持久化并在模块构造时同步加载；缓存只在「新对局 /
//   _resetGameUIState / PGN 导入」三处清空，本函数又明确保留它（见下方
//   _reviewEvalRequestedStep=-1 注释）。因此页面重载 / 进程恢复后上一局的步序
//   条目仍在 —— 复盘界面分子虚高，甚至可能直接显示「全部分析完成」。
//   这里比对独立持久化的对局 token，不一致就整体清空；同一局重复进入复盘不会清。
if(typeof _reviewEvalCacheBindGame==='function')_reviewEvalCacheBindGame();
// v1.2.3 round-48 (BUG-1): pause the game clock while reviewing — the tick
//   early-returns on reviewMode (ui-gameflow.js), so record the freeze; the
//   matching exit path (exitReview) rebases the side-to-move's
//   lastMoveTimestamp via _resumeGameClock() before the tick resumes.
if(typeof _pauseGameClock==='function')_pauseGameClock();
_reviewEvalRequestedStep=-1; // Preserve _reviewEvalCache across review sessions
let s=cloneS(reviewBaseState);
// v1.2.4 round-149: tag every rebuilt state with the step it stands for (see cloneS).
s.reviewStep=0;
reviewStates.push({state:cloneS(s),lastMove:null});
for(let i=0;i<moveRecords.length;i++){
const mr=moveRecords[i];
s.reviewStep=i+1;
// v1.0.2 FIX: null placeholder (black-to-move opening) — push current state unchanged
// so reviewStates indices stay aligned with moveRecords. No move is applied.
// cloneS is required here because `s` is not reassigned in this branch —
// without it, all null-placeholder entries would share the same `s` reference.
if(mr===null){
  // v1.2.4 round-148: a SKIPPED token is not the black-to-move placeholder — the live
  //   replay marks the repetition history unknown there, and the rebuild must too, or the
  //   review recounts the unchanged positions and invents a fivefold draw.
  // v1.2.4 round-154 (N68): the import's index set is EMPTY after a cold restore, so fall
  //   back to the placeholder rule _recoveryReplayCounts() already uses — index 0 of a
  //   black-to-move game is the placeholder, every other null was a skipped token.
  const _skipIdx=(typeof _getSkippedMoveRecordIdx==='function')?_getSkippedMoveRecordIdx():null;
  const _isSkipped=(_skipIdx&&_skipIdx.size>0)?_skipIdx.has(i)
    :!(i===0&&reviewBaseState&&reviewBaseState.currentTurn==='black');
  if(_isSkipped){
    s.repetitionUnknown=true;
    // v1.2.4 round-153 (O09): importPGN's replay ALSO flips side to move, full move
    //   number (black was to move) and the hash side bit / posKey on a skipped token.
    //   The rebuild must match, or every later review state carries the opposite side
    //   to move and move number from the imported game. The placeholder stays untouched.
    if(s.currentTurn==='black')s.fullMoveNumber++;
    s.currentTurn=OPP_COLOR[s.currentTurn];
    s.hash^=zobrist.side;
    s.posKey=_positionKey(s);
  }
  reviewStates.push({state:cloneS(s),lastMove:null});continue;
}
// Robust from/to parsing: mr.from/mr.to may be strings ("e2") or objects ({row:6,col:4}).
// After PGN import they're always strings (posAlg output). During play they may be objects.
let from=null,to=null;
try{
  if(typeof mr.from==='string'){from=algPos(mr.from);}
  else if(mr.from&&typeof mr.from==='object'&&('row' in mr.from)&&('col' in mr.from)){from=mr.from;}
  if(typeof mr.to==='string'){to=algPos(mr.to);}
  else if(mr.to&&typeof mr.to==='object'&&('row' in mr.to)&&('col' in mr.to)){to=mr.to;}
  // Validate bounds
  if(from&&(typeof from.row!=='number'||typeof from.col!=='number'||from.row<0||from.row>7||from.col<0||from.col>7))from=null;
  if(to&&(typeof to.row!=='number'||typeof to.col!=='number'||to.row<0||to.row>7||to.col<0||to.col>7))to=null;
}catch(e){from=null;to=null;console.error('enterReview: charCodeAt error for move',i,mr,e);}
if(!from||!to){console.error('enterReview: invalid move at index',i,'from=',mr.from,'to=',mr.to);
  // Bug 1 fix: Push a placeholder reviewState entry so indices stay aligned with moveRecords.
  // moveRecords[i] must map to reviewStates[i+1]; skipping would desynchronize them.
  // cloneS required (same reason as the null-placeholder branch above).
  reviewStates.push({state:cloneS(s),lastMove:null});
  continue;}
const piece=s.board[from.row][from.col];
if(piece){
  // Ensure promotion field is properly handled
  const promotion=(mr.promotion&&mr.promotion!=='null')?mr.promotion:null;
  // v1.1.0 Phase 53: Pass the castle flag for Chess960 castling moves
  // (king may move only 1 col, so _castleSide's fallback detection is
  // needed — but the explicit flag is more reliable and consistent with
  // the _computeAndCacheVisualAnnotations replay path).
  const mv={from,to,piece,promotion};
  if(mr.isCastling&&piece.type==='king'){
    mv.castle=(to.col===6)?'kingside':'queenside';
  }
  // makeMv returns a fresh clone, so `s` here is already a new object;
  // the cloneS is defensive (harmless if redundant) and keeps the three
  // push sites uniform.
  const ns=makeMv(s,mv);
  if(ns){
    s=ns;
    reviewStates.push({state:cloneS(s),lastMove:{from,to}});
  }else{
    // v1.1.0 Phase 53: makeMv failed — push placeholder (stale state)
    // but do NOT update `s`, so subsequent moves at least start from the
    // last known-good state. This prevents cascading corruption.
    console.error('enterReview: makeMv failed for move',i,mr);
    reviewStates.push({state:cloneS(s),lastMove:null});
  }
}else{console.error('enterReview: no piece at',mr.from,'for move',i,mr);
  // Bug 1 fix: Push placeholder to keep reviewStates indices aligned with moveRecords.
  // cloneS required (same reason as the null-placeholder branch above — `s`
  // is not reassigned in this branch).
  reviewStates.push({state:cloneS(s),lastMove:null});
}
}
reviewStep=0;
// v1.1.0 Phase 54 rev16: Enter review at step 0 (initial position), not the
//   last step. This matches the ⏮ button (which goes to step 0) and ensures
//   the eval trend chart starts from step 0 with a real data point.
//   The user can press ⏭ to jump to the last step if desired.
// v1.0.3-p6: reset _lastReviewStepScrolled so the first render after entering
// review mode scrolls the active move into view (rather than skipping the
// scroll because _lastReviewStepScrolled happens to equal reviewStep).
_lastReviewStepScrolled=-2;
// FIX: Stop any ongoing ponder before entering review mode.
// When entering review right after the AI makes a move, the engine might still
// be pondering. The eval request sends "stop" then "position fen X" then "go depth 22",
// but the ponder search's bestmove response (from the "stop") may interfere with
// the eval search. Stopping ponder explicitly prevents this race condition.
try{
  if(typeof AndroidBridge!=='undefined'&&typeof AndroidBridge.isPondering==='function'&&AndroidBridge.isPondering()){
    if(typeof AndroidBridge.stopPonder==='function')AndroidBridge.stopPonder();
  }
}catch(e){console.warn('[Review] stopPonder on enterReview failed:',e.message);}
_ponderGen++;_ponderMoveSAN='';_ponderBarInfo='';_pendingPonderMoveUCI=null;
// v1.0.4 ROUND-5 REV14: Clear stale AI thinking state before entering review.
// When returning from stats page, isAIThinking might be true if the AI was
// thinking when the user opened stats. enterReview() must clear it to prevent
// the eval bar from showing "⏳ analyzing" even when the cache has the eval.
isAIThinking=false;_aiBarInfo='';
if(typeof _updateAIThinkDisplay==='function')_updateAIThinkDisplay();
reviewCritical=_findCriticalMoves();requestEngineEval();render();
  try{if(typeof Store!=='undefined'&&Store&&typeof Store.dispatch==='function')Store.dispatch('ENTER_REVIEW',{states:reviewStates,baseState:reviewBaseState});}catch(e){console.warn('[State] ENTER_REVIEW dispatch failed:',e.message);} // _resetEvalState now inside requestEngineEval()
}
/**
 * Find critical moves in the game — moves where the evaluation changed significantly.
 * Returns an array of {step, reason} objects.
 * Uses cached eval data from _reviewEvalCache if available, otherwise returns
 * an empty array (critical moves will be discovered as evals arrive).
 */
function _findCriticalMoves(){
  const critical=[];
  if(!reviewStates||reviewStates.length<2)return critical;
  // v1.2.3 round-39 (SonarCloud S1481/S1854): removed unused `let prevEval=0;`
  //   and unused `const ad=Math.abs(moverDelta);`. prevEval was a leftover
  //   from an earlier version that tracked running eval; the current code
  //   uses prevEv (from cache peek) instead. ad was computed but never
  //   referenced — the threshold checks use moverDelta directly.
  for(let i=1;i<reviewStates.length;i++){
    // v1.0.2 PERF: use peek() — this loop iterates over all review steps to
    // find critical moves, so refreshing LRU on each access is wasteful.
    const ev=_reviewEvalCache.peek(i);
    const prevEv=_reviewEvalCache.peek(i-1);
    if(ev!=null&&prevEv!=null){
      // v1.0.2 (qw3.7max audit): simplified — i%2===1 is equivalent to
      // (i+1)%2===0; since i is 1-based here (loop starts at i=1), odd i
      // means White moved (step 1 = White's first move).
      const isMoverWhite=(i%2)===1; // step is odd → White moved
      // v1.2.4 round-126: reuse the SHARED view model — a terminal draw yields no cp
      //   delta, so its 0 placeholder can no longer fabricate a critical move. An
      //   ordinary change (+500 → 0) still rates normally.
      const vm=(typeof _buildReviewEvalViewModel==='function')?_buildReviewEvalViewModel(ev,prevEv,isMoverWhite):null;
      if(!vm||vm.classificationDeltaCp==null||!Number.isFinite(vm.classificationDeltaCp))continue;
      const delta=vm.classificationDeltaCp;
      const moverDelta=isMoverWhite?delta:-delta;
      if(moverDelta<-300){
        const cls=_classifyMove(delta,isMoverWhite);
        critical.push({step:i,reason:cls.label+' ('+(moverDelta/100).toFixed(1)+')'});
      }else if(moverDelta>300){
        const cls=_classifyMove(delta,isMoverWhite);
        // moverDelta>0 is always true in this branch (entry condition moverDelta>300)
        critical.push({step:i,reason:cls.label+' (+'+(moverDelta/100).toFixed(1)+')'});
      }
    }
  }
  return critical;
}

// Classify a move based on eval delta — ALWAYS from the MOVER's perspective.
// evalDelta is in centipawns from White's perspective.
// For White's move: evalDelta > 0 means White improved → good move
// For Black's move: evalDelta < 0 means Black improved → good move
// This ensures consistent evaluation regardless of which side the player is on.
function _classifyMove(evalDelta,isMoverWhite){
  // Convert to mover's perspective: if Black moved, flip the sign
  const moverDelta=isMoverWhite?evalDelta:-evalDelta;
  const ad=Math.abs(moverDelta);
  // Positive moverDelta = move improved mover's position (good)
  // Negative moverDelta = move worsened mover's position (bad)
  const isGood=moverDelta>=0;
  if(ad>=300){
    if(isGood)return{cls:'brilliant',label:T('brilliant'),color:'#00cfff'};
    return{cls:'blunder',label:T('blunder'),color:'#c0392b'};
  }
  if(ad>=150){
    if(isGood)return{cls:'great',label:T('great'),color:'#27ae60'};
    return{cls:'mistake',label:T('mistake'),color:'#e67e22'};
  }
  if(ad>=50){
    if(isGood)return{cls:'good',label:T('good'),color:'#a0c060'};
    return{cls:'inaccuracy',label:T('inaccuracy'),color:'#f0c040'};
  }
  return{cls:'book',label:T('book'),color:'var(--muted)'};
}

// ===================== MISSING CRITICAL FUNCTIONS =====================


/**
 * Reset all game UI state variables.
 * Called from startGame(), exitReview(), and tablebase.js importFEN().
 *
 * v1.0.2 FIX: Also reset stale AI/ponder/eval/MultiPV state. Previously, if
 * the user started a new game (or imported FEN/PGN) while the AI was thinking,
 * isAIThinking stayed true → the new game's doAIMove() early-returned → the
 * AI never moved on the new game; the old 15s safety timer was still pending
 * and could fire on the new gameState; and stale ponder/MultiPV data leaked
 * into the new game's UI. Resetting everything here ensures a clean slate.
 */
// v1.0.4 EXPANSION (this round): Time Control management
//
// We support 4 time control types:
//   - 'sudden'    : Sudden Death — fixed base time, no increment
//   - 'fischer'   : Fischer Increment — base time + increment sec/move (added AFTER each move)
//   - 'bronstein' : Bronstein Delay — base time + delay sec/move (delay not added to remaining)
//   - 'usdelay'   : US Delay — base time + delay sec/move (delay deducted BEFORE clock starts)
//
// Implementation notes:
//   - The clock only ticks for the side-to-move; we update gameClocks[color].remainingSec
//     on every render tick (1s interval) when it's that color's turn.
//   - For 'fischer': after a move, remaining += incrementSec
//   - For 'bronstein': if elapsedThisMove <= delaySec, no time deducted; otherwise
//     remaining -= (elapsedThisMove - delaySec)
//   - For 'usdelay': remaining -= max(0, elapsedThisMove - delaySec)
//   - For 'sudden': remaining -= elapsedThisMove
//   - When remaining <= 0: gameClockExpired = color, game ends with timeout result
//
// The PGN export uses gameClocks[color].remainingSec AFTER each move to emit [%clk HH:MM:SS].
// For untimed games, moveRecords[i].time (elapsedSec) is emitted as [%emt HH:MM:SS].







// v1.0.4 EXPANSION (this round): Visual Annotations cache & selector
// ===========================================================================
// Per spec extension: [%csl ...] highlights squares, [%cal ...] draws arrows.
// We compute these on each move and cache by moveRecords index, so PGN export
// can include them without recomputing.
//
// v1.0.4 LATEST REVISION (Round-5 Rev48) — full color semantics:
//   SQUARE HIGHLIGHTS ([%csl]):
//     B (Blue)   — player's net-control strong squares (player controls, AI doesn't)
//     R (Red)    — AI opponent's net-control strong squares (AI controls, player doesn't)
//     Y (Yellow) — high total-control squares (both sides combined have many attackers)
//     G (Green)  — center-area squares with NO control from either side (neutral center)
//   ARROWS ([%cal]):
//     B (Blue)   — mover's piece threatens 2+ enemy pieces (multi-threat):
//                  arrows from threatening piece to each threatened piece
//     R (Red)    — checker → checked king path (when current move gives check)
//     Y (Yellow) — mover's piece threatens enemy queen:
//                  arrow from threatening piece to queen's square
//     G (Green)  — checked king position → escape square (avoidance paths)
//
// "Player" = playerColor (the human's color); "AI" = opponent of playerColor.
// The moverColor (side that just moved) is used to determine check/escape logic.
//
// Selection algorithm:
//   1. Compute the control map for the POST-MOVE position.
//   2. For each square, compute: playerAttackers, aiAttackers, totalAttackers.
//   3. Blue squares: top 3 where netCtrl > 0 (player has more attackers than AI).
//      Ranked by netCtrl magnitude, center squares preferred. Consistent with
//      the heatmap control-info panel's "net control" definition.
//   4. Red squares: top 3 where netCtrl < 0 (AI has more attackers than player).
//      Ranked by |netCtrl| magnitude, center squares preferred.
//   5. Yellow squares: top 3 where totalAttackers is highest (both sides combined),
//      ALLOWED to overlap with blue/red. Per user spec: "黄色格子应该为双方总控制
//      数量(攻击该格子的棋子总数，无论棋子颜色)最多的那几个格子" and "应该允许
//      被标记为黄色的格子同时被标记为其它颜色".
//   6. Green squares: center squares (d4/e4/d5/e5) where totalAttackers === 0 (neutral center).
//   7. Red arrow (if check): mover → opponent king.
//   8. Green arrows (if check): opponent king position → each escape square.
//   9. Yellow arrows: for each mover piece threatening an enemy queen, draw
//      arrow from attacker to queen (cap: top 3 attackers by piece value).
//  10. Blue arrows: for each mover piece threatening 2+ enemy pieces, draw
//      arrows from attacker to each threatened piece (cap: top 3 attackers
//      by threat count, max 4 targets per attacker).
// v1.1.1 Phase 62: Each cache entry is {csl:[...], cal:[...], imported:boolean}.
//   - imported=true: extracted from an imported PGN's [%csl]/[%cal] comments
//     (human-authored annotations that SHOULD be exported in PGN).
//   - imported=false: auto-generated by _computeAndCacheVisualAnnotations
//     (UI display aids — arrows/highlights — that should NOT pollute PGN export).
//   _buildPGNString() only exports entries where imported=true, preventing
//   auto-generated annotations from contaminating the PGN.
const _visualAnnotationsCache=new Map(); // moveIdx → {csl:[...], cal:[...], imported:boolean}

// v1.2.0 Phase 76+: Extracted from _computeAndCacheVisualAnnotations to reduce
//   cognitive complexity. Replays moves from the starting position to obtain
//   the post-move state at moveIdx. Returns null if replay fails.
function _replayMovesToState(moveIdx){
  try{
    let st=(typeof _setupFEN!=='undefined'&&_setupFEN)?fenToState(_setupFEN):initState();
    if(!st)return null;
    for(let i=0;i<=moveIdx;i++){
      const mr=moveRecords[i];
      // v1.2.3 round-18 (bug fix): skip the intentional null placeholder
      //   (moveRecords[0] for black-to-move starts) instead of aborting the
      //   whole replay — previously EVERY black-first game got no visual
      //   annotations because the replay bailed at index 0.
      // v1.2.3 round-23 (Q5 fix): only the index-0 placeholder is a valid
      //   null. A null at any other index is corruption (PGN parse error,
      //   concurrent modification, memory corruption) — silently skipping it
      //   would advance the annotation index out of sync with the actual
      //   move sequence, producing a wrong board state. Log + abort so the
      //   caller returns null and the caller's null-handling kicks in.
      if(!mr){
        if(i===0)continue;
        console.error('[replay] null moveRecord at index '+i+' — aborting replay');
        return null;
      }
      const from=algPos(mr.from);
      const to=algPos(mr.to);
      if(!from||!to)return null;
      const piece=st.board[from.row][from.col];
      if(!piece)return null;
      const mv={from,to,piece,promotion:mr.promotion};
      if(mr.isCastling&&piece.type==='king'){
        mv.castle=(to.col===6)?'kingside':'queenside';
      }
      st=makeMv(st,mv);
      if(!st)return null;
    }
    return st;
  }catch(e){
    console.warn('_replayMovesToState: failed to replay moves',e);
    return null;
  }
}

// v1.2.0 Phase 76+: Extracted square-highlight computation (Blue/Red/Yellow/Green).
function _computeSquareHighlights(cm, playerCol, aiCol){
  if(!cm)return [];
  const csl=[];
  const centerSquares=[[3,3],[3,4],[4,3],[4,4]];
  const isCenter=(r,c)=>(r===3||r===4)&&(c===3||c===4);
  const isExtendedCenter=(r,c)=>r>=2&&r<=5&&c>=2&&c<=5;
  const blueCandidates=[];
  const redCandidates=[];
  const yellowCandidates=[];
  for(let r=0;r<8;r++)for(let c=0;c<8;c++){
    const entry=cm[r][c];
    if(!entry)continue;
    const pAtk=entry[playerCol].length;
    const aAtk=entry[aiCol].length;
    const total=pAtk+aAtk;
    const netCtrl=pAtk-aAtk;
    if(netCtrl>0){
      let score=netCtrl*2;
      if(isCenter(r,c))score+=3;
      else if(isExtendedCenter(r,c))score+=1;
      blueCandidates.push({r,c,score});
    }
    if(netCtrl<0){
      let score=(-netCtrl)*2;
      if(isCenter(r,c))score+=3;
      else if(isExtendedCenter(r,c))score+=1;
      redCandidates.push({r,c,score});
    }
    if(total>=2){
      yellowCandidates.push({r,c,total});
    }
  }
  blueCandidates.sort((a,b)=>b.score-a.score);
  redCandidates.sort((a,b)=>b.score-a.score);
  yellowCandidates.sort((a,b)=>b.total-a.total);
  for(const sq of blueCandidates.slice(0,3)){
    csl.push({color:'B',square:posAlg({row:sq.r,col:sq.c})});
  }
  for(const sq of redCandidates.slice(0,3)){
    csl.push({color:'R',square:posAlg({row:sq.r,col:sq.c})});
  }
  for(const sq of yellowCandidates.slice(0,3)){
    csl.push({color:'Y',square:posAlg({row:sq.r,col:sq.c})});
  }
  for(const [r,c] of centerSquares){
    const entry=cm[r][c];
    if(entry?.white.length===0&&entry.black.length===0){
      csl.push({color:'G',square:posAlg({row:r,col:c})});
    }
  }
  return csl;
}

// v1.2.0 Phase 76+: Extracted check-arrow computation (Red + Green arrows).
function _computeCheckArrows(cm, postState, oppKingPos, moverColor, oppColor, moveIdx){
  if(!oppKingPos||!moveRecords[moveIdx].isCheck)return [];
  const cal=[];
  if(cm){
    const checkers=cm[oppKingPos.row][oppKingPos.col][moverColor]||[];
    const checkerSeen=new Set();
    for(const checker of checkers){
      const ck=checker.position.row+','+checker.position.col;
      if(checkerSeen.has(ck))continue;
      checkerSeen.add(ck);
      cal.push({color:'R',from:posAlg(checker.position),to:posAlg(oppKingPos)});
    }
  }else{
    const moverTo=algPos(moveRecords[moveIdx].to);
    if(moverTo){
      cal.push({color:'R',from:posAlg(moverTo),to:posAlg(oppKingPos)});
    }
  }
  try{
    const _postLegalMoves=allLegalMoves(postState);
    for(const m of _postLegalMoves){
      if(m.from.row===oppKingPos.row&&m.from.col===oppKingPos.col){
        cal.push({color:'G',from:posAlg(oppKingPos),to:posAlg(m.to)});
      }
    }
    if(cm){
      const checkers=cm[oppKingPos.row][oppKingPos.col][moverColor]||[];
      if(checkers.length>0){
        const movesByDest=new Map();
        for(const m of _postLegalMoves){
          const k=m.to.row+','+m.to.col;
          let list=movesByDest.get(k);
          if(!list){list=[];movesByDest.set(k,list);}
          list.push(m);
        }
        const checkerSeen=new Set();
        for(const checker of checkers){
          const ck=checker.position.row+','+checker.position.col;
          if(checkerSeen.has(ck))continue;
          checkerSeen.add(ck);
          const captures=movesByDest.get(ck);
          if(!captures)continue;
          for(const m of captures){
            if(m.piece.type==='king')continue;
            cal.push({color:'G',from:posAlg(m.from),to:posAlg(m.to)});
          }
        }
      }
    }
  }catch(e){
    console.warn('visualAnnotations: green arrows (respond-to-check) failed',e);
  }
  return cal;
}

// v1.2.0 Phase 76+: Extracted threat-arrow computation (Yellow + Blue arrows).
function _computeThreatArrows(cm, postState, moverColor, oppColor, _movedToPos, _isQueenMovedIntoThreat){
  if(!cm)return [];
  const cal=[];
  const threatByMover=new Map();
  const threatByOpp=new Map();
  let moverQueens=[];
  let oppQueens=[];
  let _movedPieceThreatened=false;
  if(_movedToPos){
    const _atkOnMoved=cm[_movedToPos.row][_movedToPos.col][oppColor]||[];
    if(_atkOnMoved.length>0)_movedPieceThreatened=true;
  }
  for(let r=0;r<8;r++)for(let c=0;c<8;c++){
    const p=postState.board[r][c];
    if(!p||p.type==='king')continue;
    if(p.color===moverColor){
      const oppAttackers=cm[r][c][oppColor]||[];
      if(oppAttackers.length>0){
        const _legalOppAttackers=oppAttackers.filter(atk=>
          atk.piece.type!=='king'||(cm[r][c][moverColor]||[]).length===0
        );
        for(const atk of _legalOppAttackers){
          const k=atk.position.row+','+atk.position.col;
          if(!threatByOpp.has(k))threatByOpp.set(k,{attacker:atk,targets:[]});
          threatByOpp.get(k).targets.push({piece:p,position:{row:r,col:c}});
        }
        if(p.type==='queen'){
          moverQueens.push({position:{row:r,col:c},attackers:_legalOppAttackers.slice()});
        }
      }
    }else if(p.color===oppColor){
      const moverAttackers=cm[r][c][moverColor]||[];
      if(moverAttackers.length>0){
        const _legalMoverAttackers=moverAttackers.filter(atk=>
          atk.piece.type!=='king'||(cm[r][c][oppColor]||[]).length===0
        );
        for(const atk of _legalMoverAttackers){
          const k=atk.position.row+','+atk.position.col;
          if(!threatByMover.has(k))threatByMover.set(k,{attacker:atk,targets:[]});
          threatByMover.get(k).targets.push({piece:p,position:{row:r,col:c}});
        }
        if(p.type==='queen'){
          oppQueens.push({position:{row:r,col:c},attackers:_legalMoverAttackers.slice()});
        }
      }
    }
  }
  const _pieceVal={pawn:1,knight:3,bishop:3,rook:5,queen:9,king:0};
  const yellowAttackers=[];
  for(const q of oppQueens){
    for(const atk of q.attackers){
      const _isAtMovedDest=_movedToPos&&q.position.row===_movedToPos.row&&q.position.col===_movedToPos.col;
      yellowAttackers.push({attacker:atk,queen:q.position,boost:_isAtMovedDest?1:0});
    }
  }
  for(const q of moverQueens){
    for(const atk of q.attackers){
      const _isMovedQueen=_isQueenMovedIntoThreat
        &&_movedToPos
        &&q.position.row===_movedToPos.row
        &&q.position.col===_movedToPos.col;
      yellowAttackers.push({attacker:atk,queen:q.position,boost:_isMovedQueen?1:0});
    }
  }
  const yaSeen=new Set();
  const yaDedup=[];
  for(const ya of yellowAttackers){
    const k=ya.attacker.position.row+','+ya.attacker.position.col+'->'+ya.queen.row+','+ya.queen.col;
    if(yaSeen.has(k))continue;
    yaSeen.add(k);
    yaDedup.push(ya);
  }
  yaDedup.sort((a,b)=>{
    if(a.boost!==b.boost)return b.boost-a.boost;
    return _pieceVal[b.attacker.piece.type]-_pieceVal[a.attacker.piece.type];
  });
  for(const ya of yaDedup.slice(0,6)){
    cal.push({color:'Y',from:posAlg(ya.attacker.position),to:posAlg(ya.queen)});
  }
  const multiThreats=[];
  for(const v of threatByMover.values()){
    if(v.targets.length>=2)multiThreats.push({attacker:v.attacker,targets:v.targets,boost:0});
  }
  for(const v of threatByOpp.values()){
    if(v.targets.length>=2){
      let _boost=_movedPieceThreatened?1:0;
      if(_movedToPos&&_boost){
        const _threatensMoved=v.targets.some(t=>t.position.row===_movedToPos.row&&t.position.col===_movedToPos.col);
        if(!_threatensMoved)_boost=0;
      }
      multiThreats.push({attacker:v.attacker,targets:v.targets,boost:_boost});
    }
  }
  multiThreats.sort((a,b)=>{
    if(a.boost!==b.boost)return b.boost-a.boost;
    return b.targets.length-a.targets.length;
  });
  for(const mt of multiThreats.slice(0,3)){
    for(const tgt of mt.targets.slice(0,4)){
      cal.push({color:'B',from:posAlg(mt.attacker.position),to:posAlg(tgt.position)});
    }
  }
  return cal;
}

function _computeAndCacheVisualAnnotations(moveIdx){
  if(!moveRecords||moveIdx<0||moveIdx>=moveRecords.length)return;
  if(!moveRecords[moveIdx]){_visualAnnotationsCache.set(moveIdx,{csl:[],cal:[],imported:false});return;}
  // v1.2.0 Phase 76+: Obtain post-move state (reviewStates shortcut or replay)
  let postState=null;
  if(typeof reviewMode!=='undefined'&&reviewMode&&typeof reviewStates!=='undefined'&&reviewStates[moveIdx+1]){
    postState=reviewStates[moveIdx+1].state;
  }
  if(!postState){
    postState=_replayMovesToState(moveIdx);
    if(!postState){
      console.warn('_computeAndCacheVisualAnnotations: replay failed at moveIdx',moveIdx);
      return;
    }
  }
  const moverColor=postState.currentTurn==='white'?'black':'white';
  const oppColor=moverColor==='white'?'black':'white';
  const oppKingPos=moverColor==='white'?postState.bk:postState.wk;
  const playerCol=(typeof playerColor!=='undefined')?playerColor:'white';
  const aiCol=playerCol==='white'?'black':'white';
  const _movedToAlg=moveRecords[moveIdx].to;
  const _movedToPos=algPos(_movedToAlg);
  const _movedPiece=_movedToPos?postState.board[_movedToPos.row][_movedToPos.col]:null;
  const _isQueenMovedIntoThreat=_movedPiece?.type==='queen'&&_movedPiece.color===moverColor;
  let cm=null;
  try{
    if(typeof getCtrlMap==='function')cm=getCtrlMap(postState.board);
  }catch(e){cm=null;}
  const csl=_computeSquareHighlights(cm, playerCol, aiCol);
  const checkArrows=_computeCheckArrows(cm, postState, oppKingPos, moverColor, oppColor, moveIdx);
  const threatArrows=_computeThreatArrows(cm, postState, moverColor, oppColor, _movedToPos, _isQueenMovedIntoThreat);
  const cal=checkArrows.concat(threatArrows);
  _visualAnnotationsCache.set(moveIdx,{csl,cal,imported:false});
}

// Get cached visual annotations for a move (returns {csl:[], cal:[]} or null)
function _getVisualAnnotations(moveIdx){
  return _visualAnnotationsCache.get(moveIdx)||null;
}

// v1.0.5 Rev53: Compute visual annotations for the INITIAL position
// (reviewStep 0). Per user spec, annotations must be computed for the
// initial position too (setup complete / FEN import / PGN with FEN import).
// We inline a simplified version of _computeAndCacheVisualAnnotations's logic
// (which can't be called directly because it reads moveRecords[moveIdx]).
// The result is cached under key '_initial'.
//
// v1.1.0 Phase 57 FIX (visual annotation residue): Use reviewStates[0].state
//   (the actual initial position shown at reviewStep=0) instead of gameState
//   (the LIVE mid-game state). Previously, this function read gameState, which
//   is the LIVE game state — NOT the initial position. When the user entered
//   review during a mid-game, the annotations cached under '_initial' were
//   computed for the mid-game position (e.g., threats to a queen on d4), but
//   the board at reviewStep=0 shows the INITIAL position (queen on d1). The
//   mismatch caused stale, irrelevant annotations to appear at step 0 —
//   perceived by the user as "残留旧对局的过时视觉注解".
//
//   Chess960 compatibility: reviewStates[0].state is built by enterReview()
//   from stateHistory[0].state (captured at game start) or from reviewBaseState
//   (which is the initial position). For Chess960 games, this state has the
//   Chess960 starting position (with spid set). getCtrlMap and attacked both
//   operate on the board state regardless of variant, so the annotations are
//   computed correctly for Chess960 initial positions too.
function _computeInitialPositionAnnotations(){
  if(_visualAnnotationsCache.has('_initial'))return; // already computed
  try{
    // v1.1.0 Phase 57: Prefer reviewStates[0].state (the actual initial
    // position shown at reviewStep=0). Fall back to reviewBaseState (also
    // the initial position), then gameState (defensive — should not happen
    // in review mode, but guards against undefined reviewStates).
    let st=null;
    if(typeof reviewStates!=='undefined'&&reviewStates&&reviewStates.length>0&&reviewStates[0]&&reviewStates[0].state){
      st=reviewStates[0].state;
    }else if(typeof reviewBaseState!=='undefined'&&reviewBaseState){
      st=reviewBaseState;
    }else if(typeof gameState!=='undefined'&&gameState){
      st=gameState; // last-resort fallback
    }
    if(!st)return;
    // We compute annotations from BOTH sides' perspectives (the threat
    // detection below examines both directions for blue/yellow arrows).
    // No red/green check arrows are generated for the initial position
    // (no move was just made).
    // v1.2.3 round-47 (S1481/S1854): removed the unused moverColor/oppColor
    //   locals — the annotation logic below works off playerCol/aiCol and
    //   per-piece colors instead.
    const csl=[];  // [{color, square}]
    const cal=[];  // [{color, from, to}]
    const playerCol=(typeof playerColor!=='undefined')?playerColor:'white';
    const aiCol=playerCol==='white'?'black':'white';
    let cm=null;
    try{
      if(typeof getCtrlMap==='function')cm=getCtrlMap(st.board);
    }catch(e){cm=null;}
    if(cm){
      // v1.2.4 round-152 (S03): delegate square-highlight computation to the
      //   shared helper so thresholds stay in one place.
      const _csl=_computeSquareHighlights(cm,playerCol,aiCol);
      for(const item of _csl)csl.push(item);
      // Arrows: blue (multi-threat) + yellow (queen threat) from both sides.
      // (No red/green check arrows for initial position — no move was just made.)
      const threatByWhite=new Map();
      const threatByBlack=new Map();
      let whiteQueensThreatened=[],blackQueensThreatened=[];
      for(let r=0;r<8;r++)for(let c=0;c<8;c++){
        const p=st.board[r][c];
        if(!p||p.type==='king')continue; // skip kings as TARGETS
        const enemyColor=p.color==='white'?'black':'white';
        const enemyAttackers=cm[r][c][enemyColor]||[];
        if(enemyAttackers.length===0)continue;
        // v1.1.0 Phase 53 (revision): Filter out king-as-attacker arrows whose
        //   target (r,c) is controlled by the opposite color (p.color) — the king
        //   cannot legally move there, so the arrow would misrepresent an illegal
        //   king move as a valid threat.
        const _friendlyCtrl = cm[r][c][p.color]||[];
        const _legalEnemyAttackers = enemyAttackers.filter(atk =>
          atk.piece.type!=='king' || _friendlyCtrl.length===0
        );
        if(_legalEnemyAttackers.length===0)continue;
        const map=p.color==='white'?threatByWhite:threatByBlack;
        for(const atk of _legalEnemyAttackers){
          const k=atk.position.row+','+atk.position.col;
          if(!map.has(k))map.set(k,{attacker:atk,targets:[]});
          map.get(k).targets.push({piece:p,position:{row:r,col:c}});
        }
        if(p.type==='queen'){
          if(p.color==='white')whiteQueensThreatened.push({position:{row:r,col:c},attackers:_legalEnemyAttackers.slice()});
          else blackQueensThreatened.push({position:{row:r,col:c},attackers:_legalEnemyAttackers.slice()});
        }
      }
      const _pieceVal={pawn:1,knight:3,bishop:3,rook:5,queen:9,king:0};
      const yellowAttackers=[];
      for(const q of whiteQueensThreatened)for(const atk of q.attackers)yellowAttackers.push({attacker:atk,queen:q.position});
      for(const q of blackQueensThreatened)for(const atk of q.attackers)yellowAttackers.push({attacker:atk,queen:q.position});
      const yaSeen=new Set();
      const yaDedup=[];
      for(const ya of yellowAttackers){
        const k=ya.attacker.position.row+','+ya.attacker.position.col+'->'+ya.queen.row+','+ya.queen.col;
        if(yaSeen.has(k))continue;
        yaSeen.add(k);yaDedup.push(ya);
      }
      yaDedup.sort((a,b)=>_pieceVal[b.attacker.piece.type]-_pieceVal[a.attacker.piece.type]);
      for(const ya of yaDedup.slice(0,6))cal.push({color:'Y',from:posAlg(ya.attacker.position),to:posAlg(ya.queen)});
      const multiThreats=[];
      for(const v of threatByWhite.values())if(v.targets.length>=2)multiThreats.push(v);
      for(const v of threatByBlack.values())if(v.targets.length>=2)multiThreats.push(v);
      multiThreats.sort((a,b)=>b.targets.length-a.targets.length);
      for(const mt of multiThreats.slice(0,3)){
        for(const tgt of mt.targets.slice(0,4)){
          cal.push({color:'B',from:posAlg(mt.attacker.position),to:posAlg(tgt.position)});
        }
      }
    }
    // v1.1.1 Phase 62: Mark as auto-generated (imported=false)
    _visualAnnotationsCache.set('_initial',{csl,cal,imported:false});
  }catch(e){
    console.warn('_computeInitialPositionAnnotations failed',e);
  }
}

// v1.0.5 Round-6 Rev64 (2026.6.27): Invalidate cached PGN-related data for
// undone moves. Called from undoMove() after moveRecords is restored to a
// shorter length. Removes cache entries whose key (move index) is beyond the
// new moveRecords length — those correspond to moves that no longer exist.
// See the detailed comment in undoMove() for the rationale.
function _invalidateCachesForUndoneMoves(currentMoveCount){
  try{
    // 1. _reviewEvalCache — keyed by reviewStep (0-based since v1.0.8 Phase 15:
    //    step 0 = initial position, steps 1..N = positions after each move).
    //    Delete entries with key > currentMoveCount. Step 0 (the initial
    //    position) is always retained — it doesn't change on undo.
    if(_reviewEvalCache !== undefined&&_reviewEvalCache){
      const _keysToDelete=[];
      if(typeof _reviewEvalCache.keys==='function'){
        for(const k of _reviewEvalCache.keys()){
          if(typeof k==='number'&&k>currentMoveCount)_keysToDelete.push(k);
        }
      }
      for(const k of _keysToDelete)_reviewEvalCache.delete(k);
    }
  }catch(e){console.warn('_invalidateCachesForUndoneMoves: eval cache failed',e);}
  try{
    // 2. _visualAnnotationsCache — keyed by moveIdx (0-based). Delete entries
    //    with key >= currentMoveCount. The '_initial' sentinel is ALWAYS kept
    //    (it describes the starting position, which doesn't change on undo).
    //    It is cleared separately by _resetGameUIState (new game / import /
    //    setup / FEN) and by enterReview (Phase 57: forces fresh computation
    //    each review session to avoid stale-annotation residue).
    if(typeof _visualAnnotationsCache!=='undefined'&&_visualAnnotationsCache){
      const _vaKeysToDelete=[];
      for(const k of _visualAnnotationsCache.keys()){
        if(k==='_initial')continue;
        if(typeof k==='number'&&k>=currentMoveCount)_vaKeysToDelete.push(k);
      }
      for(const k of _vaKeysToDelete)_visualAnnotationsCache.delete(k);
    }
  }catch(e){console.warn('_invalidateCachesForUndoneMoves: visual annotation cache failed',e);}
  try{
    // 3. _cachedOriginalPGN — null it so subsequent PGN operations use
    //    _buildPGNString() (which reads the current, shorter moveRecords).
    if(typeof _cachedOriginalPGN!=='undefined')_cachedOriginalPGN=null;
  }catch(e){console.warn('[UI]',e?.message?e.message:e);}
  try{
    // v1.2.4 round-167 (K53): the last batch's completed-step set is keyed by step too — steps
    //   past the truncation point no longer exist, the untouched prefix keeps its marks.
    if(typeof _reviewBatchCompletedSteps!=='undefined'&&_reviewBatchCompletedSteps
       &&typeof _reviewBatchCompletedSteps.delete==='function'){
      for(const _s of Array.from(_reviewBatchCompletedSteps)){
        if(typeof _s==='number'&&_s>currentMoveCount)_reviewBatchCompletedSteps.delete(_s);
      }
    }
  }catch(e){console.warn('[UI]',e?.message?e.message:e);}
  // v1.0.8 BUG FIX:
  // After undo, the critical-moves list (reviewCritical) still contained
  // entries for the now-undone moves, causing misaligned critical-move
  // markers in review mode. Recompute reviewCritical from the new
  // (shorter) moveRecords so review-mode annotations stay consistent.
  try{
    if(typeof _findCriticalMoves==='function'){
      reviewCritical=_findCriticalMoves();
    }
  }catch(e){console.warn('_invalidateCachesForUndoneMoves: reviewCritical recompute failed',e);}
}

function _resetGameUIState(keepReviewEval){
  // v1.2.4 round-163 (B4): a game-state reset while the save-failed confirmation is open
  // must dismiss it through its owner (remove overlay + clear BACK hook).
  if(typeof window!=='undefined'&&typeof window._exitSaveFailDialogDismiss==='function'){
    try{window._exitSaveFailDialogDismiss(false);}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  }
  // v1.2.4 round-137: an accepted draw claim belongs to the game it ended — a fresh game must not
  //   inherit it (the same position recurring would be judged a terminal draw at once).
  if(typeof _setAcceptedDrawClaim==='function')_setAcceptedDrawClaim(null,null);
  // v1.2.4 round-112 (O-07): cancel a pending crash-recovery prompt.
  // EVERY game-start entry point funnels through this function
  // (_startGameImpl / quickFreeOpening / _exitSetupImpl / _applyImportedFEN /
  // importPGN), so "the user took over" is exactly this hook: the prompt is
  // dismissed, the snapshot is discarded and the storage key is cleared — a
  // crash snapshot must never survive a fresh game, and the recovery prompt
  // must not reappear on top of it. The recovery APPLY path sets
  // window._recovery.applying and is therefore NOT cancelled here.
  if(typeof window!=='undefined'&&window._recovery&&!window._recovery.applying){
    _recoveryCancelPrompt();
  }
  // A new game owns a new PGN-import generation. Cancel and settle the old
  // worker request before any stale parse can be replayed into this game.
  if(typeof cancelPGNImport==='function')cancelPGNImport();
  // v1.2.4 round-120 (R120-11): a new game / FEN import / PGN import also
  //   supersedes a SAF file read that is still running natively — the late
  //   callback must not be able to overwrite what the user just started.
  // v1.2.4 round-122 (R122-04): 导入自身的提交不作废仍在等待的 SAF 请求——用户可能已经打开了
  //   文件选择器，旧解析先提交时新选的文件不能被判为 stale。新局/FEN 导入/粘贴导入仍会作废
  //   （粘贴与缓存导入在 importPGNAsync 被接受时已经作废过一次）。
  if(typeof invalidatePGNFileRequest==='function'
     &&!(typeof window!=='undefined'&&window._pgnImportSelfCommit))invalidatePGNFileRequest();
  // v1.2.4 round-121 (R121-05): a new game must also cancel the review re-entry
  //   a cache import scheduled 100ms after its success — without a handle the
  //   timer fired inside the NEW game and pushed it into review mode.
  if(typeof window!=='undefined'&&window._pgnCacheReviewTimer){
    clearTimeout(window._pgnCacheReviewTimer);window._pgnCacheReviewTimer=0;
  }
  // v1.2.4 round-124 (B6-03b): a pending setup start must not survive a new
  //   game / import. The flag is cleared ONLY by _confirmSetupGameStart(), so a
  //   dialog removed by any other path would block engine dispatch forever —
  //   doAIMove() now checks it at its entry (B5-03).
  if(typeof setSetupStartPending==='function')setSetupStartPending(false);
  // v1.2.4 round-164: the setup-start config/drafts belong to one setup session. A reset
  //   or import clears them even when the start dialog was already cancelled (overlay null);
  //   otherwise the abandoned time-control choice leaked into the next setup session.
  if(typeof window!=='undefined'){
    const _ov=window._setupStartOverlay;
    if(_ov){
      window._setupStartOverlay=null;
      if(typeof _closeModal==='function')_closeModal(_ov);
      else if(_ov.parentNode)_ov.parentNode.removeChild(_ov);
    }
    if(typeof _clearSetupStartDraftState==='function')_clearSetupStartDraftState();
    else{
      window._setupStartOverlay=null;window._setupStartCfg=null;
      window._setupStartBaseDraft=null;window._setupStartIncDraft=null;window._setupStartDelayDraft=null;
    }
  }
  selectedSquare=null;
  legalMvs=[];
  legalSet=new Set();
  lastMove=null;
  pendingPromotion=null;
  _aiBarInfo='';
  _hintBarInfo='';
  hintText='';
  isHintLoading=false;
  aiThinkInfo='';
  gameOverSoundPlayed=false;
  // v1.0.8 PHASE 24 (bug fix): use _clearAnimationState() instead of just
  //   setting animationInProgress=false. This also clears _activeAnimEls and
  //   removes leftover .move-anim overlay nodes, preventing ghost pieces from
  //   being re-attached by _reattachActiveAnimations() on the next render.
  _clearAnimationState();
  _cachedStatus=null;
  _cachedStatusKey='';
  cachedCtrlKey='';
  if(renderTimerId){cancelAnimationFrame(renderTimerId);renderTimerId=null;}
  renderPending=false;
  // Clear redo stack on game reset to prevent stale redo entries
  // from corrupting gameState when redoMove() is called after a new game.
  _redoStack=[];
  // v1.0.4 Rev27: Reset resign state — prevent the previous game's resign
  // result from leaking into the new game's PGN / display.
  showResignConfirm=false;
  // v1.2.4 round-87 (T-04, IN-02): reset the FIDE 9.2 / 9.3 draw-claim
  //   state. A stale showDrawClaimPrompt re-raised the prompt in the new
  //   game (and kept the clock frozen); a stale _drawClaimDeclinedHash
  //   suppressed the prompt for the new game's first claimable position.
  //   The clock is resumed first when WE froze it — a frozen clock would
  //   otherwise stay frozen for the whole new game.
  if(_drawClaimPausedClock!==undefined&&_drawClaimPausedClock){
    if(typeof _resumeGameClock==='function')_resumeGameClock();
    _drawClaimPausedClock=false;
  }
  if(showDrawClaimPrompt!==undefined)showDrawClaimPrompt=false;
  if(_drawClaimStatusKey!==undefined)_drawClaimStatusKey='';
  if(_drawClaimPreMove!==undefined)_drawClaimPreMove=false;
  // v1.2.4 round-123 (R123-13): drop the prompt-wait stamp together with the
  //   rest of the draw-claim state, so a prompt closed by the reset cannot
  //   push the new game's turn start by a stale interval.
  if(typeof window!=='undefined')window._claimPromptOpenedAt=0;
  if(typeof _setDrawClaimDeclinedKey==='function')_setDrawClaimDeclinedKey('');
  if(typeof _resignWinnerColor!=='undefined'){_resignWinnerColor=null;}
  // v1.0.4 Rev47: Reset timeout winner color too
  if(typeof _timeoutWinnerColor!=='undefined'){_timeoutWinnerColor=null;}
  // v1.0.2 FIX: Reset stale AI/ponder/eval/MultiPV state to prevent leak
  // into the new game. Without this, starting a new game during AI thinking
  // left isAIThinking=true (blocking new doAIMove calls) and kept the old
  // safety timer running (which could fire on the new gameState).
  isAIThinking=false;
  // v1.2.4 round-84 (R77 BUG-01/P0): a new game / PGN-FEN import / setup
  //   commit is a new epoch — invalidate any in-flight engine request so a
  //   late bestmove for the OLD game is discarded by onBestMove's identity
  //   guard instead of being applied to the new position.
  if(typeof _invalidateAiRequest==='function')_invalidateAiRequest('game-reset');
  if(typeof _aiSafetyTimerId!=='undefined'&&_aiSafetyTimerId){clearTimeout(_aiSafetyTimerId);_aiSafetyTimerId=null;}
  if(typeof _aiRetryCount!=='undefined')_aiRetryCount=0;
  if(typeof _evalLoading!=='undefined')_evalLoading=false;
  if(typeof _sfEvalReady!=='undefined')_sfEvalReady=false;
  if(typeof _ponderGen!=='undefined')_ponderGen++;
  if(typeof _ponderMoveSAN!=='undefined')_ponderMoveSAN='';
  if(typeof _ponderBarInfo!=='undefined')_ponderBarInfo='';
  if(typeof _pendingPonderMoveUCI!=='undefined')_pendingPonderMoveUCI=null;
  if(typeof _multiPVLines!=='undefined')_multiPVLines=[];
  if(typeof _multiPVResult!=='undefined')_multiPVResult=null;
  if(typeof _lastEngineVariation!=='undefined')_lastEngineVariation=null;
  // v1.0.4 FIX (this round): clear the visual annotations cache on game reset.
  // Without this, stale [%csl]/[%cal] entries from a previous game could leak
  // into the new game's PGN export (the cache is keyed by moveRecords index,
  // and a new game reuses indices 0, 1, 2, ... starting from 0).
  if(typeof _visualAnnotationsCache!=='undefined'&&_visualAnnotationsCache)_visualAnnotationsCache.clear();
  // v1.1.1 Phase 64 ROOT CAUSE FIX: Clear reviewStates and reviewMode.
  //   _computeAndCacheVisualAnnotations (called after each move via
  //   executeMove) checks reviewStates[moveIdx+1] FIRST as a shortcut to
  //   get the post-move state. If reviewStates still holds entries from a
  //   PREVIOUS game's review session (because the user entered review on
  //   game A, exited, then started game B), the function uses the OLD
  //   game's board state at the same move index — producing annotations
  //   that match the old game at that step (not the new game). This is
  //   the TRUE root cause of "old game's visual annotations appearing in
  //   new game's PGN": the annotations are freshly generated but from
  //   stale reviewStates data, not from stale _visualAnnotationsCache.
  //   Fix: clear reviewStates, reviewMode, reviewStep, and reviewBaseState
  //   in _resetGameUIState so _computeAndCacheVisualAnnotations falls
  //   through to the correct replay-from-moveRecords path.
  if(typeof reviewStates!=='undefined')reviewStates=[];
  if(typeof reviewMode!=='undefined')reviewMode=false;
  if(reviewStep!==undefined)reviewStep=0;
  if(typeof reviewBaseState!=='undefined')reviewBaseState=null;
  // v1.1.1 Phase 65: Clear _preReviewSnapshot — if the user was in review mode
  //   when a new game started, this snapshot holds references to the old game's
  //   state (gameState, moveRecords, stateHistory, etc.), preventing GC and
  //   potentially confusing exitReview if it's somehow called later.
  if(typeof _preReviewSnapshot!=='undefined')_preReviewSnapshot=null;
  // v1.1.1 Phase 65: Clear setup history — if the user was in setup mode,
  //   these hold undo/redo snapshots of the setup board that are meaningless
  //   for the new game.
  if(typeof setupHistory!=='undefined')setupHistory=[];
  if(typeof setupRedoStack!=='undefined')setupRedoStack=[];
  // v1.1.1 Phase 65: Clear dialog visibility flags — if a dialog was open
  //   when a new game started, it should be dismissed.
  if(typeof showNewGameDialog!=='undefined')showNewGameDialog=false;
  if(typeof showAboutPage!=='undefined')showAboutPage=false;
  if(typeof showImportDialog!=='undefined')showImportDialog=false;
  if(typeof showEngineConfig!=='undefined')showEngineConfig=false;
  if(typeof showPGNCacheManager!=='undefined')showPGNCacheManager=false;
  if(typeof showSavePGNPrompt!=='undefined')showSavePGNPrompt=false;
  if(typeof showResignConfirm!=='undefined')showResignConfirm=false;
  if(typeof _pendingActionAfterSave!=='undefined')_pendingActionAfterSave=null;
  // v1.1.2 Phase 67 Task 67.2: Clear any pending PGN cache save (set by the
  //   partial-eval-coverage dialog when the user chose "Analyze All first").
  //   A new game invalidates the pending save because the moveRecords it was
  //   tied to no longer exist.
  if(typeof _pendingPGNCacheSave!=='undefined')_pendingPGNCacheSave=null;
  // v1.2.4 round-154 (C02): the delayed save armed by _triggerPendingPostBatchActions must
  //   not fire into the game that just replaced the one it was queued for.
  if(typeof window!=='undefined'&&window._pendingPGNCacheSaveTimer){clearTimeout(window._pendingPGNCacheSaveTimer);window._pendingPGNCacheSaveTimer=0;}
  // v1.2.4 round-156 (N32/N33): cancel the delayed stats-page open with the delayed save handle.
  if(typeof window!=='undefined'&&window._pendingStatsOpenTimer){clearTimeout(window._pendingStatsOpenTimer);window._pendingStatsOpenTimer=0;}
  // v1.2.4 round-154 (B25): the skipped-token index set belongs to the PGN that produced
  //   it — a new game / FEN import must not inherit it, or review flags repetitionUnknown
  //   and swallows half-moves on a game that never had a skipped token.
  if(typeof _resetSkippedMoveRecordIdx==='function')_resetSkippedMoveRecordIdx();
  // v1.1.2 Phase 69 (Bug 3): Clear the PGN cache op-in-progress flag — a new
  //   game invalidates any in-flight cache operation.
  if(typeof _pgnCacheOpInProgress!=='undefined')_pgnCacheOpInProgress=false;
  // v1.1.2 Phase 68 (Issue 30 P2): Clear the long-press priority queue — a
  //   new game invalidates queued step indices because reviewStates will be
  //   rebuilt for the new game.
  _reviewAnalyzePriorityQueue=[];
  // v1.2.3 round-18 (bug fix): terminate any in-flight analyze-all batch.
  //   Previously _resetGameUIState cleared reviewMode/reviewStates but left
  //   the batch state machine running: _reviewAnalyzeAllActive stayed true,
  //   the safety timer kept firing toast+render every 60s (ghost loop), and
  //   the Java-side _evalDeepBatchActive flag was never ended — leaving the
  //   engine in eval-mode options for the next game until engine restart.
  //   Mirror the exitReview() cleanup (function decls are bundle-hoisted).
  if(typeof _reviewAnalyzeAllActive!=='undefined'&&_reviewAnalyzeAllActive){
    _reviewAnalyzeAllActive=false;
    try{if(typeof _endEvalDeepBatchIfActive==='function')_endEvalDeepBatchIfActive();}catch(e){console.warn('[UI]',e?.message?e.message:e);}
    if(typeof _reviewAnalyzeSafetyTimer!=='undefined'&&_reviewAnalyzeSafetyTimer){clearTimeout(_reviewAnalyzeSafetyTimer);_reviewAnalyzeSafetyTimer=null;}
    if(typeof _evalRequestBatchGen!=='undefined')_evalRequestBatchGen=0;
    // v1.2.3 round-44 (T1/G11): drop the dispatch record + flush batch writes.
    if(typeof _batchLastDispatched!=='undefined')_batchLastDispatched=null;
    try{if(typeof _endBatchWriteMode==='function')_endBatchWriteMode();}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  }
  // v1.2.3 round-18 (bug fix): also clear the pending open-stats flag/timer —
  //   exitReview() does this, but _resetGameUIState can run WITHOUT exitReview
  //   (FEN/PGN import from the review dialog). A stale flag would spuriously
  //   open the stats page when the NEXT game's analysis completes.
  if(typeof window!=='undefined'){
    window._pendingOpenStats=false;
    if(window._pendingOpenStatsTimer){clearTimeout(window._pendingOpenStatsTimer);window._pendingOpenStatsTimer=null;}
  }
  // v1.2.3 round-49 Stage-3 (review-2 P1 + P3-2): clear the setup-mode entry
  //   snapshot (BUG-13 baseline) and force-remove a lingering "board modified
  //   during setup" confirm overlay. Every game-start entry point funnels
  //   through here (_startGameImpl / quickFreeOpening / _exitSetupImpl /
  //   _applyImportedFEN / importPGN), so a stale snapshot can never misfire the
  //   modification gate against the NEW game's position.
  //   The overlay is appended to document.body (NOT inside #app), so it
  //   survives render() rebuilds and would otherwise mask the new game behind
  //   a z-index:10000 backdrop (review-2 P3-2). Do NOT route through
  //   window._setupExitDialogDismiss — that callback is the dialog's Cancel
  //   path and would re-arm the stale snapshot. Remove the node and null both
  //   hooks directly.
  if(typeof window!=='undefined'){
    window._setupEntrySnap=null;
    if(window._setupExitDialogOverlay){
      try{
        if(typeof _closeModal==='function')_closeModal(window._setupExitDialogOverlay);
        else window._setupExitDialogOverlay.remove();
      }catch(e){console.warn('[UI]',e?.message?e.message:e);}
      window._setupExitDialogOverlay=null;
    }
    window._setupExitDialogDismiss=null;
    // v1.2.3 round-51 (BACK-A): symmetric removal for the root-level exit
    //   confirmation overlay (same body-appended z-index:10000 pattern as
    //   the setup-exit dialog above). A game-state reset while the exit
    //   dialog is open (e.g. a deferred import completing) must not leave
    //   the backdrop masking the new game. Do NOT route through
    //   window._exitConfirmDialogDismiss — that callback would run
    //   _dismiss(false) → render() (harmless here) — but removing the node
    //   and nulling both hooks directly is the same forced-removal
    //   convention used for the setup-exit overlay.
    if(window._exitConfirmDialogOverlay){
      try{
        if(typeof _closeModal==='function')_closeModal(window._exitConfirmDialogOverlay);
        else window._exitConfirmDialogOverlay.remove();
      }catch(e){console.warn('[UI]',e?.message?e.message:e);}
      window._exitConfirmDialogOverlay=null;
    }
    window._exitConfirmDialogDismiss=null;
    // v1.2.4 round-100 (T-37): the FOUR body-appended overlays must all be
    //   force-removed on a game-state reset — the setup-exit and the
    //   exit-confirm overlays above were already handled, the shared
    //   dialog overlay (ui-interactions.js owner) and the PGN partial-eval
    //   overlay were NOT: both are z-index:10000/100000 backdrops that
    //   survive render() and would keep masking the new game.
    //   The shared dialog is removed through its OWNER's helper (the
    //   ownership stays in ui-interactions.js; this module must not touch
    //   _r94DialogNode directly).
    if(typeof _r94ForceRemoveDialog==='function')_r94ForceRemoveDialog();
    // The PGN partial-eval overlay is owned by THIS module.
    if(_pgnPartialEvalDialogActive!==undefined)_pgnPartialEvalDialogActive=false;
    if(_pgnPartialEvalDialogDismiss!==undefined)_pgnPartialEvalDialogDismiss=null;
    if(typeof _pgnCacheOpInProgress!=='undefined')_pgnCacheOpInProgress=false;
    const _pgnPartialEvalDlg=document.getElementById('_pgnPartialEvalDlg');
    if(_pgnPartialEvalDlg){try{_pgnPartialEvalDlg.remove();}catch(e){console.warn('[UI]',e?.message?e.message:e);}}
  }
  // v1.0.4 REV13: Reset scroll state on new game
  // v1.0.4 Rev30: also reset the restore guard (in case a render is in flight)
  if(typeof _mlistScrollState!=='undefined'){_mlistScrollState.scrollTop=0;_mlistScrollState.atBottom=false;_mlistScrollState.valid=false;}
  if(typeof _scrollRestoreGuard!=='undefined')_scrollRestoreGuard=false;
  // v1.0.4 FIX (this round): also clear the game clocks on game reset.
  // Without this, a timed game's clock timer would keep running after the
  // user starts a new untimed game (or a new timed game with different
  // settings). initGameClocks() is called separately from _startGameImpl()
  // to set up the new game's clocks; here we just stop the old timer.
  if(gameClockTimerId!==undefined&&gameClockTimerId){clearInterval(gameClockTimerId);gameClockTimerId=null;}
  if(typeof gameClockExpired!=='undefined')gameClockExpired=null;
  // v1.1.0 Phase 56 FIX: Reset _turnStartTime so the FIRST move of the new
  //   game (or the first move after FEN/PGN import / setup-complete) has an
  //   accurate [%emt]/{Xs} annotation. Previously _turnStartTime was NEVER
  //   reset at any game-start entry point — it was only set at module-load
  //   time (ui.js line 1781) and re-assigned inside executeMove() after each
  //   move. This meant the first move's elapsed time included the wall-clock
  //   duration since the PREVIOUS game's last move (or since app launch if
  //   no previous game), which could be minutes, hours, or days.
  //   The reset belongs here (in _resetGameUIState) because EVERY game-start
  //   entry point calls _resetGameUIState: _startGameImpl (new game dialog),
  //   quickFreeOpening (free opening button), _exitSetupImpl (setup complete),
  //   _applyImportedFEN (FEN import), importPGN (PGN import). This ensures
  //   _turnStartTime is synchronized with the start of the new game, and —
  //   for timed games — with initGameClocks()'s lastMoveTimestamp reset
  //   (which also happens at game start).
  // v1.2.4 round-85 (PR #64 review): same clock domain as every other
  //   _turnStartTime producer — _monoNow(), not Date.now() (a Date.now()
  //   reset here made the first move of each new game compute a huge
  //   negative elapsed against the _monoNow()-based execution site).
  if(_turnStartTime!==undefined){_turnStartTime=_monoNow();}
  // v1.1.0 Phase 56 FIX: Null gameClocks for non-dialog entry points.
  //   Previously, _resetGameUIState only stopped the timer interval but did
  //   NOT null the gameClocks object itself. So after FEN/PGN import or
  //   setup-complete, gameClocks retained the PREVIOUS game's clock state
  //   (or null if the previous game was untimed). This caused:
  //     (a) Stale [%clk] annotations in PGN export (using the old game's
  //         remaining time).
  //     (b) Stale wtime/btime sent to the engine if the imported position
  //         triggered an AI move.
  //   _startGameImpl() calls initGameClocks() AFTER _resetGameUIState() to
  //   set up fresh clocks for the new timed game — so nulling here is safe
  //   for the dialog path (initGameClocks will overwrite the null). For
  //   non-dialog paths (FEN/PGN/setup), the imported game is treated as
  //   untimed unless the user explicitly starts a new timed game.
  if(gameClocks !== undefined){gameClocks=null;}
  // v1.2.3 round-48 (BUG-1): clear the clock-pause marker too — every
  //   game-start entry point funnels through here, and the fresh game gets
  //   fresh clocks (initGameClocks) or none, so a stale pause marker from a
  //   prior review/setup session must not leak into it.
  if(typeof window!=='undefined')window._clockPauseStart=null;
  // v1.1.1 Phase 61: Clear ALL remaining per-game caches that could pollute
  //   the new game's PGN records, eval display, and statistics. Previously
  //   these were cleared inconsistently across the 5 entry points
  //   (_startGameImpl / quickFreeOpening / _exitSetupImpl / _applyImportedFEN /
  //   importPGN), leading to stale-data leaks. Centralizing them here ensures
  //   every entry point gets the same clean slate.
  //   - _ecoRecCache: ECO recommendation cache (keyed by position hash, but
  //     a new game from the standard start position could collide with a
  //     previous game's hash if both start from the initial position).
  //   - _pvCache: PV-line SAN conversion cache (keyed by hash+UCI-prefix;
  //     low risk but cleared for consistency).
  //   - _pendingEngineSANs/_pendingEnginePVs: engine PV variations indexed
  //     by moveRecords indices — a new game reuses indices 0,1,2,... so
  //     stale entries would attach to the wrong moves.
  //   - _multiPVLines/_multiPVResult/_lastEngineVariation: MultiPV display
  //     state from the previous game's engine search.
  //   - reviewCritical: critical-move markers from the previous game's
  //     review session.
  //   - _sfEval/_sfMateDistance/_sfDepth/_sfSeldepth/_sfWdl*/_sfEvalReady:
  //     eval display variables — reset to defaults so the eval bar starts
  //     fresh instead of showing the previous game's last eval.
  //   - _reviewEvalCache: the LRU eval cache (keyed by per-game reviewStep).
  //     Previously cleared separately in each entry point; now centralized.
  //   - _reviewEvalRequestedStep: the step currently being evaluated.
  //   - _cachedOriginalPGN: the imported PGN text (for stats page / PGN
  //     cache save). Must be nulled so the new game doesn't inherit the
  //     old game's PGN.
  //   - playerWhite/playerBlack: imported player names — a new game uses
  //     the default "你"/"AI对手" (or _humanPlayerName if set via rename).
  //   - _setupFEN: the setup-position FEN — a new game from the initial
  //     position has no setup FEN.
  //   - _importedStartMoveNum: the imported FEN/PGN's starting move number
  //     — a new game from the initial position starts at move 1.
  //   - _needNewGameForEngine: tells the engine to send ucinewgame before
  //     the next search (clears the engine's internal hash tables).
  //   - _tbLoading/_tbRetryCount: tablebase query state.
  //   - _humanPlayerName is NOT cleared here — it's a persistent user
  //     preference (the rename feature) that should survive across games.
  if(typeof _ecoRecCache!=='undefined'&&_ecoRecCache&&typeof _ecoRecCache.clear==='function')_ecoRecCache.clear();
  if(typeof _pvCache!=='undefined'&&_pvCache&&typeof _pvCache.clear==='function')_pvCache.clear();
  if(typeof _pendingEngineSANs!=='undefined')_pendingEngineSANs=[];
  if(typeof _pendingEnginePVs!=='undefined')_pendingEnginePVs=[];
  // v1.2.3 round-18 (cleanup): removed duplicate resets of _multiPVLines/
  //   _multiPVResult/_lastEngineVariation/_sfEvalReady/_evalLoading — each was
  //   already reset earlier in this function (see the AI/ponder/eval block).
  if(typeof reviewCritical!=='undefined')reviewCritical=[];
  if(typeof _sfEval!=='undefined')_sfEval=0;
  if(typeof _sfMateDistance!=='undefined')_sfMateDistance=0;
  if(typeof _sfDepth!=='undefined')_sfDepth=0;
  if(typeof _sfSeldepth!=='undefined')_sfSeldepth=0;
  if(typeof _sfWdlW!=='undefined')_sfWdlW=-1;
  if(typeof _sfWdlD!=='undefined')_sfWdlD=-1;
  if(typeof _sfWdlL!=='undefined')_sfWdlL=-1;
  // v1.2.4 round-125: a snapshot RESTORE of the same game keeps the cache (see
  //   _recoveryApplySnapshot); every other entry point still clears it.
  // v1.2.4 round-163 (C2-2): a fresh game must not inherit the previous batch's
  //   completed-step set (it is seeded fresh at the next analyze-all start).
  if(typeof _reviewBatchCompletedSteps!=='undefined')_reviewBatchCompletedSteps=null;
  if(!keepReviewEval&&_reviewEvalCache !== undefined&&_reviewEvalCache&&typeof _reviewEvalCache.clear==='function'){
    try{_reviewEvalCache.clear();}catch(e){console.warn('_resetGameUIState: review eval cache clear failed',e);}
  }
  if(typeof _reviewEvalRequestedStep!=='undefined')_reviewEvalRequestedStep=-1;
  if(typeof _cachedOriginalPGN!=='undefined')_cachedOriginalPGN=null;
  // v1.2.4 round-158 (N16): the imported [Result] is a per-game attribute — never inherit it.
  if(typeof window!=='undefined')window._importedGameResult=null;
  if(typeof playerWhite!=='undefined')playerWhite=undefined;
  if(typeof playerBlack!=='undefined')playerBlack=undefined;
  if(typeof _setSetupFEN==='function')_setSetupFEN(null);
  if(typeof _importedStartMoveNum!=='undefined')_importedStartMoveNum=1;
  if(typeof _needNewGameForEngine!=='undefined')_needNewGameForEngine=true;
  if(typeof _tbLoading!=='undefined')_tbLoading=false;
  if(typeof _tbRetryCount!=='undefined')_tbRetryCount=0;
  try{if(typeof Store!=='undefined'&&Store&&typeof Store.dispatch==='function'){Store.dispatch('SETUP_EXIT');Store.dispatch('PGN_CLEARED');}}catch(e){console.warn('[UI]',e?.message?e.message:e);}
}

/**
 * Navigate to a specific review step.
 * @param {number} step - The review step index to navigate to
 */
function reviewGoTo(step){
  if(!reviewMode||!reviewStates||reviewStates.length===0)return;
  step=Math.max(0,Math.min(step,reviewStates.length-1));
  // v1.1.0 Phase 54 rev16: Force _lastReviewStepScrolled=-2 so that even when
  //   the step doesn't change (e.g. ▶ at last step, ⏮ at step 0), the
  //   scrollIntoView in render() still fires and re-centers the active move.
  //   Previously, the guard `reviewStep !== _lastReviewStepScrolled` would skip
  //   scrollIntoView when the step was the same, causing the selection to be
  //   scrolled out of view after DOM rebuild.
  _lastReviewStepScrolled=-2;
  reviewStep=step;
  gameState=cloneS(reviewStates[reviewStep].state);
  // v1.0.8 PHASE 18 Task 3 (perf): Removed the redundant _forceReviewWindowToStep
  // call. render()'s window-computation block (search for "_stepChanged")
  // already detects that reviewStep changed and forces the window to contain
  // the new active step. The old call here did an extra innerHTML replacement
  // that was immediately overwritten by render()'s app.innerHTML=h — pure waste.
  // Update eval display from cache if available
  const cached=_reviewEvalCache.get(reviewStep);
  if(cached!=null){
    _sfEval=cached.eval;_sfMateDistance=cached.mate!=null?cached.mate:0;
    _sfWdlW=cached.wdlW!=null?cached.wdlW:-1;_sfWdlD=cached.wdlD!=null?cached.wdlD:-1;_sfWdlL=cached.wdlL!=null?cached.wdlL:-1;
    _sfDepth=cached.depth!=null?cached.depth:0;_sfSeldepth=cached.seldepth!=null?cached.seldepth:0;_sfEvalReady=true;
    // v1.2.4 round-94 (P1-33): only clear _evalLoading when NO search is
    //   actually in flight. The round-58b de-dup guard reads it as "a
    //   search is running"; clearing it here for a cached step let a second
    //   dispatch through and killed the healthy in-flight search.
    if(!(typeof _evalSafetyTimerId!=='undefined'&&_evalSafetyTimerId))_evalLoading=false;
    // v1.2.3 round-18 (bug fix): also restore _sfSeldepth from the cache —
    //   the live-eval path (ai-bridge.js) restores all six fields; omitting
    //   seldepth here left the previous step's value on screen (stale SD).
  }else{
    // v1.2.4 round-154 (B24): no cached eval for THIS step — the batch-globals belong to
    //   another step, so hide the WDL instead of showing the previous step's percentages.
    if(typeof _sfWdlW!=='undefined'){_sfWdlW=-1;_sfWdlD=-1;_sfWdlL=-1;}
    // v1.2.3 round-58b: removed the redundant _resetEvalState() call that
    //   preceded requestEngineEval(). requestEngineEval performs its own
    //   _resetEvalState() on the dispatch path (and the cache/terminal/batch
    //   paths set their display state directly), so this call was pure
    //   duplication — and it force-set _evalLoading=true, destroying the
    //   truthful "a search is actually in flight" signal that
    //   requestEngineEval's same-position in-flight dedup relies on (a
    //   repeat tap on the analyzing step must NOT restart the search).
    // FIX: Auto-start analysis when selecting an unanalyzed move in review mode.
    // Previously, selecting an unanalyzed step would show "分析中" but never actually
    // request the engine eval. The user had to manually trigger analysis.
    // Now we immediately request engine evaluation for the selected step.
    requestEngineEval();
  }
  render();
  // v1.0.3-p6: removed redundant setTimeout scrollIntoView — renderInternal()
  // now handles the scroll via the _lastReviewStepScrolled guard, which only
  // fires when reviewStep changes. The old setTimeout(50) here was redundant
  // and could fight with the renderInternal scroll, causing scroll jank.
}

/**
 * Analyze all steps in review mode using engine evaluation.
 * Uses callback-driven approach: requests eval for one step, advances on completion.
 *
 * v1.0.4 Rev24 FIRST-PRINCIPLES REWRITE — fixes "interrupted at a certain point":
 *   Root cause 1: The old startStep loop set startStep=0 when ALL steps were
 *     cached, but requestEngineEval() then early-returned on the cache hit
 *     WITHOUT calling _reviewAnalyzeAdvance(), stalling the batch silently
 *     until the safety timer fired ("analysis_timeout"). Now we detect the
 *     all-cached case up front and short-circuit to completion instantly.
 *   Root cause 2: The safety timer was set ONCE with min(N*8s, 300s) — capped
 *     at 5 minutes. For long games with depth-22 evals (5-15s/step), the 5min
 *     cap fired mid-analysis. Now the per-step safety timer RESETS on every
 *     advance, and the cap is 60s/step (generous) with no global cap.
 *   Root cause 3: If the engine auto-recovered (onEngineReady after restart)
 *     the batch was silently dropped. Now onEngineReady resumes the batch
 *     if _reviewAnalyzeAllActive is still true.
 *   Root cause 4: If requestEngineEval() hit cache during batch (rare race
 *     or re-entry), it returned without advancing. Now requestEngineEval
 *     detects _reviewAnalyzeAllActive + cache hit and calls _reviewAnalyzeAdvance.
 */
/**
 * v1.0.8 PHASE 17: Compute the "Analyze All" button label.
 * Pulled out so _updateReviewAnalyzeBtn() can re-derive the label without
 * rebuilding the whole review panel HTML.
 *
 * Mirrors the original inline ternary from renderInternal:
 *   all-analyzed      if _cachedCount >= _totalSteps
 *   "Analyze All N (k/N)" if some steps are cached
 *   "Analyze All N"   if none cached
 * Returns the localized HTML string.
 */
function _rvAnalyzeBtnLabel(){
  if(!reviewMode)return '';
  // v1.2.4 round-101 (A方案): 与通知栏统一为 _reviewAnalyzedCount()。
  //   此前这里用 _reviewEvalCache.size（缓存条目总数），而通知栏用
  //   _reviewAnalyzeStep+1（批次位置）—— round-54 只改了通知栏一侧，两侧从此
  //   永久分叉。现在两侧同源，且越界 key / 插队 / 淘汰都不再影响读数。
  const _cachedCount=_reviewAnalyzedCount();
  const _totalSteps=(moveRecords?moveRecords.length:0)+1;
  const _allCached=_cachedCount>=_totalSteps;
  if(_allCached)return T('all_analyzed');
  return T('analyze_all_steps')+' '+_totalSteps+(_cachedCount>0?' ('+_cachedCount+'/'+_totalSteps+')':'');
}
/**
 * v1.2.3 round-20 (user request, supersedes round-19's hint line): inner
 * HTML of the "Analyze All" button. While an analyze-all batch is running
 * (_reviewAnalyzeAllActive), the button shows the label on the LEFT and the
 * hint "批量分析进行中… 长按走法可设为优先 / Batch analysis in progress…
 * Long-press a move to prioritize it" RIGHT-ALIGNED on the same button —
 * surfacing the existing long-press-to-prioritize feature
 * (_prioritizeReviewStep) exactly when it is useful. When no batch runs,
 * the button is just the plain label. Rendered from state on full renders
 * (_rvAnalyzeHTML) and kept in sync in place by _updateReviewAnalyzeBtn().
 */
function _rvAnalyzeBtnInnerHTML(){
  const _label=_rvAnalyzeBtnLabel();
  if(!_reviewAnalyzeAllActive)return _esc(_label);
  return '<span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">'+_esc(_label)+'</span>'
    +'<span style="color:var(--accent);font-size:.66rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex-shrink:1;min-width:0">'+T('review_batch_analyzing_hint')+'</span>';
}
/**
 * v1.0.8 PHASE 17: Live-refresh the "Analyze All" button label without
 * triggering a full render. Called from onEngineEval after each manual eval
 * completes — fixes the bug where the button stayed at "Analyze All (k/N)"
 * even after the user had individually evaluated every step.
 *
 * First-principles analysis: the root cause was that onEngineEval calls
 * _updateAllEvalDisplays() (which only updates the eval bar / move list),
 * never the analyze button. The button label is recomputed ONLY inside the
 * full renderInternal pass. After the user manually evaluates the LAST step
 * by clicking its row, no event triggers a render, so the button never
 * refreshes.
 *
 * Fix: re-derive the label and write it directly to the button's textContent.
 * Cheap (one getElementById + one textContent write per eval), no DOM rebuild,
 * no risk of interfering with the user's current scroll position.
 */
function _updateReviewAnalyzeBtn(){
  if(!reviewMode)return;
  const btn=document.getElementById('review-analyze-btn');
  if(!btn)return;
  // v1.2.3 round-20: innerHTML (not textContent) — while a batch runs the
  //   button carries the right-aligned hint span (_rvAnalyzeBtnInnerHTML).
  btn.innerHTML=_rvAnalyzeBtnInnerHTML();
}

/**
 * v1.1.2 Phase 68 (Issue 30 P2): Long-press-to-prioritize a step during
 *   analyze-all. When the user long-presses a move in the review move list
 *   while an analyze-all batch is running, this function:
 *   1. Validates the step is uncached and the batch is active.
 *   2. Pushes the step onto _reviewAnalyzePriorityQueue.
 *   3. Aborts the current in-flight batch eval via engineStop() so the
 *      priority step can be evaluated next. The in-flight eval's result is
 *      NOT lost — onEngineEval's user-nav stale path caches it for the
 *      original _reviewEvalRequestedStep.
 *   4. Fires a Toast notification + haptic feedback.
 *   5. Triggers _reviewAnalyzeAdvance after a short delay; the advance
 *      function checks the priority queue first and evaluates the prioritized
 *      step before continuing the normal sequence.
 *
 * If no batch is active, the function falls back to navigating to the step
 * and triggering a single eval (graceful degradation).
 *
 * @param {number} step - the review step index to prioritize (1..moveRecords.length)
 */
function _prioritizeReviewStep(step){
  // Validate: must be in review mode
  if(!reviewMode){
    try{showToast(T('priority_eval_not_in_review'),3750);}catch(e){console.warn('[UI]',e?.message?e.message:e);}
    return;
  }
  // Validate: step must be in range
  if(!reviewStates||step<0||step>=reviewStates.length)return;
  // Validate: step must be uncached (no point prioritizing an already-analyzed step)
  if(_reviewEvalCache.has(step)){
    try{showToast(T('priority_eval_already_cached'),3000);}catch(e){console.warn('[UI]',e?.message?e.message:e);}
    try{HapticManager.fire('BUTTON_PRESS');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
    return;
  }
  // Fire haptic feedback (matches the existing long-press pattern)
  try{HapticManager.fire('BUTTON_PRESS');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  // If no batch is active, just navigate to the step and trigger a single eval
  // (the user can manually inspect it). This is a graceful fallback.
  if(!_reviewAnalyzeAllActive){
    reviewGoTo(step);
    try{requestEngineEval();}catch(e){console.warn('[UI]',e?.message?e.message:e);}
    try{showToast(T('priority_eval_toast'),3750);}catch(e){console.warn('[UI]',e?.message?e.message:e);}
    return;
  }
  // Deduplicate: don't add the same step twice
  // v1.2.3 round-38 (SonarCloud S7765): use .includes() instead of .indexOf() >= 0.
  if(_reviewAnalyzePriorityQueue.includes(step)){
    try{showToast(T('priority_eval_toast'),3750);}catch(e){console.warn('[UI]',e?.message?e.message:e);}
    return;
  }
  // Push onto the priority queue
  _reviewAnalyzePriorityQueue.push(step);
  // Show toast notification
  try{showToast(T('priority_eval_toast'),3750);}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  // Abort the current in-flight batch eval so the priority step can be
  // evaluated next. We bump _reviewAnalyzeGen and clear _evalRequestBatchGen
  // so the in-flight onEngineEval callback is treated as stale (its result
  // will be cached for _reviewEvalRequestedStep via the user-nav stale path,
  // NOT lost). The safety timer (60s) will eventually fire if the engine
  // doesn't respond to the stop, advancing the batch.
  // v1.2.3 round-44 (T2): clear the batch dispatch record FIRST — a callback
  //   arriving inside the 150ms stop→advance window below now fails the
  //   _batchLastDispatched validation in onEngineEval (T1) and is dropped as
  //   stale, instead of being claimed by the re-armed gen of the next step.
  if(typeof _batchLastDispatched!=='undefined')_batchLastDispatched=null;
  if(typeof _evalRequestBatchGen!=='undefined')_evalRequestBatchGen=0;
  if(typeof _reviewAnalyzeGen!=='undefined')_reviewAnalyzeGen++;
  // Clear the safety timer — _reviewAnalyzeAdvance will reset it when it
  // picks up the priority entry. Without this clear, the old safety timer
  // could fire and skip the priority step.
  if(_reviewAnalyzeSafetyTimer){clearTimeout(_reviewAnalyzeSafetyTimer);_reviewAnalyzeSafetyTimer=null;}
  // Send engine "stop" — the engine will respond with bestmove, which fires
  // onEngineEval. Because _evalRequestBatchGen is now 0, the batch path in
  // onEngineEval is skipped; the user-nav stale path caches the result for
  // _reviewEvalRequestedStep (the step that was being evaluated when the
  // user long-pressed).
  // v1.2.3 round-36 (dedup + robustness): replaced inline engineStop call
  //   (which was MISSING the sendToEngine('stop') fallback for older builds)
  //   with the canonical _engineStopHard() helper. This closes a real
  //   robustness gap — on builds without engineStop(), the priority-stop
  //   would previously silently no-op.
  try{
    _engineStopHard();
  }catch(e){console.warn('engineStop for priority failed',e);}
  // Trigger _reviewAnalyzeAdvance after a short delay to pick up the priority
  // entry. The delay (150ms) gives the engine time to process the stop
  // command and fire its bestmove callback. If the callback hasn't arrived
  // by then, _reviewAnalyzeAdvance will still pick up the priority entry
  // (because the priority queue check happens BEFORE the normal sequence).
  // v1.2.3 round-44 (T2): a callback arriving INSIDE this 150ms window is no
  //   longer mis-claimed by the next step — _batchLastDispatched was cleared
  //   above, so the T1 validation in onEngineEval drops it as stale.
  // We use a flag to prevent multiple advance triggers if the bestmove
  // callback also fires.
  const _advanceFlag='_priorityAdvancePending';
  if(!window[_advanceFlag]){
    window[_advanceFlag]=true;
    setTimeout(function(){
      window[_advanceFlag]=false;
      if(_reviewAnalyzeAllActive){
        try{_reviewAnalyzeAdvance();}catch(e){console.error('Priority advance failed:',e);}
      }
    },150);
  }
}

// v1.2.3 P1 (Round 17 P1-3 / Round 18 A-P1-2): Helper to end the Java-side
//   eval-deep batch. Idempotent — safe to call when no batch was started.
//   Feature-detected so older AndroidBridge (without engineEvalDeepEndBatch)
//   degrades gracefully to the per-step setoption path.
function _endEvalDeepBatchIfActive(){
  try{
    if(typeof AndroidBridge!=='undefined'&&AndroidBridge&&typeof AndroidBridge.engineEvalDeepEndBatch==='function'){
      AndroidBridge.engineEvalDeepEndBatch();
    }
  }catch(e){console.warn('[UI] engineEvalDeepEndBatch failed:',e?.message?e.message:e);}
}

// v1.2.4 round-161 (N09): "done" for the analyze-all batch means "cached OR completed by
//   this batch". A game longer than the eval-cache cap (MAX_ENTRIES=2000) evicts its
//   oldest entries while the batch runs, so the cache alone could never report
//   completion — the scan found the evicted steps again and re-dispatched them forever.
function _batchStepDone(step){
  if(_reviewEvalCache.has(step))return true;
  return !!(_reviewBatchCompletedSteps&&_reviewBatchCompletedSteps.has(step));
}

function reviewAnalyzeAll(){
  if(!reviewMode||!reviewStates||reviewStates.length===0)return;
  // v1.2.4 round-94 (P1-37): a second click mid-batch used to re-arm the
  //   180s watchdog, wipe _reviewAnalyzePriorityQueue (the user's long-press
  //   priorities), re-dispatch the in-flight step with a NEW generation and
  //   then discard the first search's result as stale. Every other long
  //   operation in this file has an explicit re-entrancy guard.
  if(_reviewAnalyzeAllActive!==undefined&&_reviewAnalyzeAllActive){
    try{showToast(T('analyzing_all'),2500);}catch(e){console.warn('[UI]',e?.message?e.message:e);}
    return;
  }
  // v1.2.3 P1 (Round 17 P1-3 / Round 18 A-P1-2): Begin the Java-side batch
  //   flag so engineEvalDeep() skips the per-step forceFullStrength() +
  //   applyEvalModeOptions() setoption storm. The begin-hook sets the
  //   eval-mode UCI options exactly once; the matching end-hook (called
  //   from every batch-termination path) restores gameplay options via
  //   applySettings(). Wrapped in try/catch + feature-detect so older
  //   AndroidBridge without the new methods still works (per-step fallback).
  try{
    if(typeof AndroidBridge!=='undefined'&&AndroidBridge&&typeof AndroidBridge.engineEvalDeepBeginBatch==='function'){
      AndroidBridge.engineEvalDeepBeginBatch();
    }
  }catch(e){console.warn('[UI] engineEvalDeepBeginBatch failed:',e?.message?e.message:e);}
  // v1.0.4 Rev24: If every step is already cached, complete INSTANTLY.
  // v1.0.8 PHASE 15: Analyze-all now includes step 0 (the initial position).
  // v1.2.4 round-161 (N09): a new batch starts with a fresh completed-step set — the
  //   previous batch's set must not make this one skip steps it never analyzed.
  // v1.2.4 round-163 (C2-2): seed it with the steps currently resident in the cache
  //   (valid integer keys in 0.._lastStep); later evictions still count as completed.
  _reviewBatchCompletedSteps=new Set();
  const _lastStep=moveRecords.length; // = reviewStates.length - 1
  try{
    if(typeof _reviewEvalCache!=='undefined'&&_reviewEvalCache&&typeof _reviewEvalCache.keys==='function'){
      for(const _k of _reviewEvalCache.keys()){
        let _n=NaN;
        if(typeof _k==='number')_n=_k;
        else if(typeof _k==='string'&&/^[0-9]+$/.test(_k))_n=Number(_k);
        if(Number.isInteger(_n)&&_n>=0&&_n<=_lastStep)_reviewBatchCompletedSteps.add(_n);
      }
    }
  }catch(e){console.warn('[UI] seed batch completed steps failed:',e?.message?e.message:e);}
  let _uncachedCount=0;
  for(let i=0;i<=_lastStep;i++){
    if(!_batchStepDone(i))_uncachedCount++;
  }
  if(_uncachedCount===0){
    // v1.2.3 P1: We called engineEvalDeepBeginBatch() above but no actual
    //   eval ran (everything cached). End the batch immediately so the
    //   Java-side flag is cleared and gameplay options are restored.
    _endEvalDeepBatchIfActive();
    // v1.2.4 round-150: everything was cached, so the batch never reaches its normal
    //   completion branch — a pending save would be dropped without a trace.
    // v1.2.4 round-154 (N70): consume the SAME pending set as the normal completion branch —
    //   a stats page waiting behind the batch must still open when the last step was already
    //   cached by the time the batch started.
    {const _ps=_pendingPGNCacheSave;_pendingPGNCacheSave=null;
     const _pst=!!(typeof window!=='undefined'&&window._pendingOpenStats);
     if(typeof window!=='undefined'){
       window._pendingOpenStats=false;
       if(window._pendingOpenStatsTimer){clearTimeout(window._pendingOpenStatsTimer);window._pendingOpenStatsTimer=null;}
     }
     if((_ps||_pst)&&typeof _triggerPendingPostBatchActions==='function')_triggerPendingPostBatchActions(_ps,_pst);}
    showToast(T('analysis_done')+' '+(_lastStep+1)+' '+T('step'));
    try{HapticManager.fire('BUTTON_PRESS');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
    render();
    return;
  }
  _reviewAnalyzeAllActive=true;
  // v1.2.3 round-57c: arm the crash-loop wall clock at batch start — the
  //   safety-timer fire handler terminates the batch when no step completes
  //   for 180s, regardless of the strike count (crash-looping engines reset
  //   the strikes on every recovery — see ai-bridge.js field doc).
  if(typeof _batchLastStepCompletedAt!=='undefined')_batchLastStepCompletedAt=performance.now();
  // v1.2.3 round-20: immediately switch the analyze button to
  //   label + right-aligned "batch in progress" hint (no full render
  //   happens at batch start; the helper rewrites the button in place).
  _updateReviewAnalyzeBtn();
  // v1.1.2 Phase 68 (Issue 30 P2): Clear any stale priority queue at batch
  //   start (defensive — should already be empty if the previous batch
  //   completed normally, but a crashed/canceled batch might have left entries).
  _reviewAnalyzePriorityQueue=[];
  // v1.1.1 Phase 59 Task 59.6: Save the step the user was on so we can return
  //   to it after analysis. The batch runs in the background (decoupled from
  //   reviewStep) — the user can navigate freely during the batch.
  let _preAnalyzeStep=reviewStep;
  window._reviewAnalyzeReturnStep=_preAnalyzeStep;
  // Find first un-analyzed step (skip cached steps for efficiency)
  let startStep=-1;
  for(let i=0;i<=_lastStep;i++){
    if(!_batchStepDone(i)){startStep=i;break;}
  }
  if(startStep<0)startStep=0;
  // v1.1.1 Phase 59 Task 59.6: Don't hijack reviewStep — the batch runs in
  //   the background. The user sees their current step on the board, and
  //   progress is shown via toast. After the batch completes, we return to
  //   the user's pre-batch step (which is the same as their current step
  //   unless they navigated during the batch).
  showToast(T('analyzing_all')+' ('+_reviewAnalyzedCount()+'/'+(_lastStep+1)+')');
  try{HapticManager.fire('BUTTON_PRESS');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  // Start the batch via _requestBatchEval (always exported by ai-bridge.js).
  _requestBatchEval(startStep);
}

// v1.2.3 round-61 (R61-c): the 180s no-step-completed whole-batch wall-clock
//   terminator, extracted from the 60s silence-timer fire handler into a
//   helper so BOTH clock paths can run it: (1) the 60s TRUE-silence fire
//   handler (engine wedged silently mid-step) and (2) every liveness tick —
//   _reviewAnalyzeResetSafetyTimer() is the funnel for ALL of those
//   (onEngineProgress progress lines, per-step advance, engine recovery).
//   Why the move was mandatory: round-57 made every onEngineProgress progress
//   line reset the 60s timer, so an engine that keeps REPORTING progress yet
//   never returns bestmove (and thus never completes a step) starved the
//   fire handler forever — the 180s check inside it never ran, the batch hung
//   indefinitely, and the round-57c three-strike rule (counted on step
//   completions) couldn't fire either. Two clocks, two meanings: the 60s
//   timer measures per-step SILENCE; this 180s clock measures whole-batch
//   NON-PROGRESS — the second must stay reachable even while the first is
//   being perpetually deferred (a liveness signal must not veto a
//   whole-batch watchdog — see guide §6.2 #14). Gated on the batch flag so
//   non-batch callers can never fire it; returns true when the batch was
//   terminated by this call.
// v1.2.4 round-114 (R-05): the 180s no-completed-step limit is independent
// of proof-of-life. Endless `info` lines prove only that output exists, not
// that analysis is completing; they must not keep a doomed batch alive forever.
let _batchLastProofOfLifeAt=0;
function _batchWallClockExceeded(){
  if(typeof _reviewAnalyzeAllActive!=='undefined'&&!_reviewAnalyzeAllActive)return false;
  const now=performance.now();
  const sinceStep=(typeof _batchLastStepCompletedAt!=='undefined'&&_batchLastStepCompletedAt>0)
    ?now-_batchLastStepCompletedAt:0;
  if(sinceStep>180000
     &&typeof _terminateBatchAfterRepeatedFailures==='function'){
    try{_terminateBatchAfterRepeatedFailures('no step completed for 180s');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
    try{showToast(T('batch_terminated_no_progress'));}catch(e){console.warn('[UI]',e?.message?e.message:e);}
    return true;
  }
  return false;
}

/**
 * v1.0.4 Rev24: Reset the per-step safety timer. Called on every advance
 * so a stuck engine on step N doesn't abort the entire batch — only step N.
 * 60 seconds per step is generous; depth-22 evals typically finish in 5-15s.
 * v1.1.1 Phase 59 Task 59.6: Log uses _reviewAnalyzeStep (not reviewStep).
 * v1.2.3 round-61 (R61-c): every reset ALSO runs the 180s whole-batch
 *   terminator first — see _batchWallClockExceeded(). This is the funnel
 *   that onEngineProgress's progress lines reach (via the round-57
 *   progress-aware reset), so a progress-reporting-but-never-completing
 *   engine is now terminated here instead of hanging the batch forever.
 * v1.2.4 round-152 (D15): _batchLastProofOfLifeAt is intentionally NOT read
 *   by _batchWallClockExceeded (round-114/R-05 decided 180s no-completed-step
 *   is independent of proof-of-life). The variable is kept for diagnostic
 *   hooks; the assignment below is a dead store from the perspective of the
 *   termination logic.
 */
function _reviewAnalyzeResetSafetyTimer(){
  _batchLastProofOfLifeAt=performance.now();
  if(_batchWallClockExceeded())return;
  if(_reviewAnalyzeSafetyTimer){clearTimeout(_reviewAnalyzeSafetyTimer);}
  _reviewAnalyzeSafetyTimer=setTimeout(function(){
    if(_reviewAnalyzeAllActive){
      // v1.0.4 Rev24: Don't abort the whole batch — skip the stuck step and
      // continue. This is more resilient than the old behavior (abort all).
      // v1.2.3 round-57c: with the round-57 progress-aware reset in place,
      //   reaching this handler means the engine has been TOTALLY silent for
      //   60s (no progress lines, no bestmove) — almost certainly wedged or
      //   dead. Surface the skip to the user (was console-only: the "stuck
      //   with zero feedback" complaint) and run the crash-loop wall clock.
      console.warn('Analyze-all: step '+_reviewAnalyzeStep+' timed out, skipping');
      // v1.2.3 round-57c (crash-loop terminator): a crash-LOOPING engine
      //   never accumulates 3 strikes — onEngineReady resets
      //   _batchConsecutiveFail on every recovery, so die→recover→dispatch→die
      //   cycles ghost-ran forever with zero new results (the residual
      //   "stuck, nothing happening" after round-57). Terminate when no step
      //   has completed for 180s of wall-clock time, no matter what the
      //   strike counter says. A healthy batch can't trip this: every
      //   completed step re-arms the clock, and a healthy step never sees
      //   60s of silence (progress lines reset this timer). Runs BEFORE the
      //   skip toast so a terminating fire shows only the termination toast.
      // v1.2.3 round-61 (R61-c): the 180s check now lives in
      //   _batchWallClockExceeded() so the progress-reset path (which this
      //   fire handler can never reach when progress keeps arriving) runs
      //   it too. This branch keeps covering the other side: TRUE 60s
      //   silence with no completed step for 180s.
      if(_batchWallClockExceeded())return;
      // v1.2.3 round-57c: reaching here means the engine has been TOTALLY
      //   silent for 60s (no progress lines, no bestmove — the round-57
      //   progress-aware reset only defers on proof-of-life) but the batch
      //   is still making progress overall. Surface the skip to the user
      //   (was console-only: the "stuck with zero feedback" complaint).
      try{showToast(T('batch_step_timeout_skip'));}catch(e){console.warn('[UI]',e?.message?e.message:e);}
      // v1.1.1 Phase 59 Task 59.6: Clear the batch gen so the stale callback
      //   (if it ever arrives) doesn't double-advance.
      if(typeof _evalRequestBatchGen!=='undefined')_evalRequestBatchGen=0;
      // v1.2.3 round-44 (T1): also clear the dispatch record — the timed-out
      //   step's late callback must not be claimed by the next step.
      if(typeof _batchLastDispatched!=='undefined')_batchLastDispatched=null;
      // v1.2.3 round-44 (T4): count the timeout as a dispatch failure; at 3
      //   consecutive failures the batch is terminated (engine likely dead)
      //   instead of ghost-looping on this 60s safety net forever.
      if(typeof _batchConsecutiveFail!=='undefined'){
        _batchConsecutiveFail++;
        if(_batchConsecutiveFail>=3&&typeof _terminateBatchAfterRepeatedFailures==='function'){
          try{_terminateBatchAfterRepeatedFailures('safety-net timeout');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
          return;
        }
      }
      // v1.2.3 round-44 (G11): flush any dirty cache writes before advancing.
      try{if(typeof _endBatchWriteMode==='function')_endBatchWriteMode();}catch(e){console.warn('[UI]',e?.message?e.message:e);}
      _reviewAnalyzeAdvance();
    }else{
      _reviewAnalyzeSafetyTimer=null;
    }
  },60000); // 60s per step
}

// v1.2.3 round-24 (God Function split — S3776): extracted from
//   _reviewAnalyzeAdvance. The completion branch had duplicated pending-save
//   + pending-stats trigger logic (S1192 code duplication) — extracted into
//   a single helper. Also extracts the "find next uncached step" scan.
//
// Find the next uncached step in the review-analyze batch. Fast path: walk
// forward from _reviewAnalyzeStep+1. If that reaches _lastStep, fall back to
// a full-range scan [0.._lastStep] to catch uncached steps BEFORE the current
// position (priority-interruption case). Returns the step index, or -1 if all
// steps are cached.
function _findNextUncachedBatchStep(fromStep, lastStep){
  let nextStep=fromStep+1;
  while(nextStep<=lastStep){
    if(!_batchStepDone(nextStep))break;
    nextStep++;
  }
  if(nextStep>lastStep){
    let _lowestUncached=-1;
    for(let i=0;i<=lastStep;i++){
      if(!_batchStepDone(i)){_lowestUncached=i;break;}
    }
    if(_lowestUncached>=0)nextStep=_lowestUncached;
  }
  return nextStep;
}

// Trigger pending post-batch actions (PGN cache save + stats page open) after
// the analyze-all batch completes. Both actions use a 150ms setTimeout so the
// UI can paint the restored step before the save/stats Activity is pushed.
// Extracted from the duplicated logic in _reviewAnalyzeAdvance's completion branch.
function _triggerPendingPostBatchActions(_pendingSave, _pendingStats){
  if(_pendingSave){
    // v1.2.4 round-154 (C02): the 150ms save used to carry neither a handle nor a game
    //   identity — a new game / import inside the window saved the NEW game under the OLD
    //   name. Keep a handle (cleared by _resetGameUIState / exitReview) and the generation.
    const _gen=(typeof _pgnImportGeneration==='undefined')?0:_pgnImportGeneration;
    try{window._pendingPGNCacheSaveTimer=setTimeout(function(){
      window._pendingPGNCacheSaveTimer=0;
      if(typeof _pgnImportGeneration!=='undefined'&&_pgnImportGeneration!==_gen)return;
      try{_pgnCacheSaveCurrentImpl_SkipCoverageCheck(_pendingSave.name,_pendingSave.includeAnn);}
      catch(e){showToast(T('pgn_cache_save_failed'),3750);}
    },150);}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  }
  if(_pendingStats){
    try{showToast(T('analysis_complete_opening_stats'),3750);}catch(e){console.warn('[UI]',e?.message?e.message:e);}
    // v1.2.4 round-156 (N32/N33): same handle + generation rule as the delayed save above —
    //   a new game / import / exit inside the 150ms window must not open stats for it.
    const _statsGen=(typeof _pgnImportGeneration==='undefined')?0:_pgnImportGeneration;
    try{
      if(window._pendingStatsOpenTimer)clearTimeout(window._pendingStatsOpenTimer);
      // v1.2.4 round-162 (N02/N04): the batch just completed — do NOT re-run the
      // completeness gate (LRU cannot hold every step of a big game, so the gate would
      // start a fresh batch again and again).
      // v1.2.4 round-163 (C2-1): pass the bypass explicitly to THIS call only.
      window._pendingStatsOpenTimer=setTimeout(function(){
        window._pendingStatsOpenTimer=0;
        if(typeof _pgnImportGeneration!=='undefined'&&_pgnImportGeneration!==_statsGen)return;
        try{if(typeof openStatsPage==='function')openStatsPage(true);}
        catch(e){console.error('Deferred openStatsPage failed:',e);}
      },150);
    }catch(e){console.warn('[UI]',e?.message?e.message:e);}
  }
}

/**
 * Advance to the next review step during analyze-all.
 * Called from onEngineEval when _reviewAnalyzeAllActive is true.
 * v1.0.4 Rev24: Also called from requestEngineEval() when a cache hit occurs
 *   during batch mode (previously stalled silently).
 * v1.1.1 Phase 59 Task 59.6: Uses _reviewAnalyzeStep (decoupled from
 *   reviewStep) so user navigation during the batch doesn't hijack progress.
 *   The batch runs in the background; the user's reviewStep is restored
 *   only when the batch completes.
 */
function _reviewAnalyzeAdvance(){
  if(!_reviewAnalyzeAllActive)return;
  const _lastStep=moveRecords.length;
  // v1.1.2 PHASE 72 (bug fix): The completion check previously ONLY walked
  //   forward from _reviewAnalyzeStep+1. When the user long-pressed a step
  //   to prioritize it (Phase 68), the batch would evaluate that single
  //   step, then advance forward and find all subsequent steps already
  //   cached (or reach _lastStep), incorrectly reporting "all analysis
  //   complete" — even though steps BEFORE the prioritized step were still
  //   uncached. The user saw a "完成 N 步" toast with N < total, and the
  //   batch ended prematurely, leaving earlier steps un-analyzed.
  //   Root cause: the completion check was a forward-only walk; it never
  //   scanned steps 0.._reviewAnalyzeStep-1 for uncached entries.
  //   Fix: walk the ENTIRE range [0.._lastStep] to find the next uncached
  //   step. This correctly resumes the batch from the lowest uncached step
  //   after a priority eval completes, regardless of where the priority
  //   step sat in the sequence. The forward-only optimization (skip cached
  //   steps ahead of _reviewAnalyzeStep) is preserved as a fast-path, but
  //   the full-range scan is the source of truth for completion.
  //
  // v1.1.1 Phase 59 Task 59.6 (historical): Walk forward from
  //   _reviewAnalyzeStep (NOT reviewStep) to find the next uncached step.
  //   This decouples batch progress from user navigation. Still correct
  //   under Phase 72 — the full-range scan below supersedes it for the
  //   completion decision but preserves the "start from _reviewAnalyzeStep"
  //   intent for the common (no-priority) case via the fast-path.
  //
  // v1.1.2 Phase 68 (Issue 30 P0): Eval cache skip — if a step somehow has
  //   a cached entry (e.g., prioritized eval just completed for this step),
  //   advance immediately without sending a new engine request. This is the
  //   "breakpoint resume" mechanism: the batch never re-evaluates a step
  //   that already has a cached eval, so an interrupted batch resumes from
  //   the next uncached step.
  // Fast path: try forward from _reviewAnalyzeStep+1 first (common case —
  //   no priority interruption, steps are analyzed in order). If that finds
  //   an uncached step, use it. If it reaches _lastStep, fall through to the
  //   full-range scan to catch any uncached steps BEFORE _reviewAnalyzeStep
  //   (priority-interruption case).
  // v1.2.3 round-24 (God Function split): "find next uncached step"
  //   extracted to _findNextUncachedBatchStep() — handles both the forward
  //   fast-path and the full-range fallback (priority-interruption case).
  const nextStep=_findNextUncachedBatchStep(_reviewAnalyzeStep, _lastStep);
  if(nextStep>_lastStep){
    _reviewAnalyzeAllActive=false;
    // v1.2.3 P1: Batch completed normally — restore gameplay UCI options
    //   that were overridden by engineEvalDeepBeginBatch().
    _endEvalDeepBatchIfActive();
    // v1.2.3 round-51 (BG-3): surface batch completion in the foreground-service
    //   notification. The completion toast below is invisible while the app is
    //   backgrounded (round-51 lets the batch finish in the background), so the
    //   notification is the only user-visible signal that the analysis is done
    //   and the "analysis running" state can be retired. _updateEngineNotification
    //   is defined in ai-bridge.js (loads before this module) and throttles to
    //   1/sec — a single call here is cheap. typeof-guarded per the
    //   cross-module convention.
    try{
      if(typeof _updateEngineNotification==='function'){
        _updateEngineNotification(T('analysis_done')+' '+(_lastStep+1)+' '+T('step'));
      }
    }catch(e){console.warn('[UI]',e?.message?e.message:e);}
    // v1.2.3 round-44 (G11): leave batch write mode + flush pending cache writes.
    try{if(typeof _endBatchWriteMode==='function')_endBatchWriteMode();}catch(e){console.warn('[UI]',e?.message?e.message:e);}
    if(_reviewAnalyzeSafetyTimer){clearTimeout(_reviewAnalyzeSafetyTimer);_reviewAnalyzeSafetyTimer=null;}
    // v1.1.1 Phase 59 Task 59.6: Reset batch state
    _reviewAnalyzeStep=-1;
    if(typeof _evalRequestBatchGen!=='undefined')_evalRequestBatchGen=0;
    // v1.1.2 Phase 68 (Issue 30): Clear any prioritized-step queue (defensive —
    //   should already be empty when batch completes normally).
    _reviewAnalyzePriorityQueue=[];
    // v1.0.8 PHASE 19 (bug fix): Recompute reviewCritical now that the eval cache
    // is fully populated.
    try{if(typeof _findCriticalMoves==='function')reviewCritical=_findCriticalMoves();}catch(e){console.warn('[UI]',e?.message?e.message:e);}
    // v1.1.2 Phase 67 Task 67.2: If a PGN cache save is pending (user chose
    //   "Analyze All first" in the partial-eval dialog), trigger it now.
    //   The save will use the now-fully-populated _reviewEvalCache so every
    //   move gets a [%eval] annotation. Clear the pending flag BEFORE invoking
    //   the save so the save's own coverage check (defensive) doesn't recurse.
    const _pendingSave=_pendingPGNCacheSave;
    _pendingPGNCacheSave=null;
    // v1.2.1 round-11 (Bug #2 fix): If openStatsPage() deferred opening the
    //   stats page until analyze-all completed, the cache is now fully
    //   populated — re-invoke openStatsPage() so it builds the payload with
    //   the complete evals array. Clear the flag BEFORE the call so the
    //   second invocation takes the normal "all cached → open stats" path.
    // v1.2.3 round-37 (SonarCloud S6644): `cond ? true : false` is redundant —
    //   the boolean expression itself is the boolean. Use `!!` to coerce to
    //   boolean (defensive — `window._pendingOpenStats` could be a truthy
    //   non-boolean; the original code returned a strict boolean).
    const _pendingStats=!!(typeof window!=='undefined'&&window._pendingOpenStats);
    if(typeof window!=='undefined'){
      window._pendingOpenStats=false;
      // v1.2.1 round-11 (Bug #2 fix hardening): clear the safety timeout
      //   since the batch completed normally — no need to fire the 10min
      //   timeout warning.
      if(window._pendingOpenStatsTimer){clearTimeout(window._pendingOpenStatsTimer);window._pendingOpenStatsTimer=null;}
    }
    // Return to the step the user was viewing before analysis (or their
    // current step if they navigated during the batch — reviewGoTo restores
    // eval vars from cache).
    const returnStep=window._reviewAnalyzeReturnStep;
    // v1.1.1 Phase 59 Task 59.6: If the user navigated during the batch,
    //   return to their CURRENT step (reviewStep), not the pre-batch step.
    //   This respects the user's intent. If they didn't navigate, reviewStep
    //   === returnStep, so reviewGoTo(returnStep) is correct.
    const _targetStep=(typeof reviewStep==='number'&&reviewStep>=0&&reviewStep<reviewStates.length)?reviewStep:returnStep;
    if(typeof _targetStep==='number'&&_targetStep>=0&&_targetStep<reviewStates.length){
      reviewGoTo(_targetStep);
      showToast(T('analysis_done')+' '+_reviewAnalyzedCount()+' '+T('step'));
      // v1.1.2 Phase 67 Task 67.2: trigger pending save AFTER reviewGoTo so
      //   the UI shows the user's pre-batch step (not the last analyzed step).
      // v1.2.3 round-24: pending-save + pending-stats trigger extracted to
      //   _triggerPendingPostBatchActions() (was duplicated in both branches).
      _triggerPendingPostBatchActions(_pendingSave, _pendingStats);
      return;
    }
    showToast(T('analysis_done')+' '+_reviewAnalyzedCount()+' '+T('step'));
    render();
    // v1.2.3 round-24: pending-save + pending-stats trigger extracted to
    //   _triggerPendingPostBatchActions() (was duplicated in both branches).
    _triggerPendingPostBatchActions(_pendingSave, _pendingStats);
    return;
  }
  _reviewAnalyzeStep=nextStep;
  // v1.0.4 Rev24: Reset the per-step safety timer for the new step.
  _reviewAnalyzeResetSafetyTimer();
  // Update progress toast periodically (every 3 steps or at end)
  if(nextStep%3===0||nextStep>=_lastStep){
    const cachedCount=_reviewAnalyzedCount();
    showToast(T('analyzing_progress')+' ('+cachedCount+'/'+(_lastStep+1)+')');
  }
  // v1.1.2 Phase 68 (Issue 30 P1): Incremental UI update — instead of calling
  //   render() on every step (which rebuilds the entire DOM and causes memory
  //   pressure on long games per Issue 30 root cause A), use lightweight
  //   updates: refresh the eval trend chart + analyze-all button label.
  //   - _refreshEvalTrendChart() rebuilds ONLY the SVG inside .review-chart
  //     (one DOM write), keeping the chart visually in sync with new evals.
  //   - _updateReviewAnalyzeBtn() updates the button label (one textContent).
  // v1.2.3 round-57 (batch UX fix): the every-10-steps full render() is
  //   REPLACED by two per-step targeted refreshes:
  //   - _refreshReviewMoveListEvals() rebuilds ONLY #reviewMovesList's rows
  //     (one innerHTML write, scroll preserved) so each step's eval delta +
  //     classification label appears the moment its analysis completes —
  //     previously the list lagged up to 10 steps behind the chart.
  //   - _updateReviewEvalUI() refreshes the eval bar (score/emoji/depth) so
  //     completing the step the user is currently viewing updates the bar
  //     immediately instead of waiting for the next full render.
  //   The old full render() also handled scroll-into-view for the active step
  //   and layout shifts — neither applies during a batch: reviewStep (the
  //   highlighted/active row) doesn't move while the batch runs, and row
  //   content growth is handled by the innerHTML swap itself.
  try{if(typeof _updateReviewAnalyzeBtn==='function')_updateReviewAnalyzeBtn();}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  try{if(typeof _refreshEvalTrendChart==='function')_refreshEvalTrendChart();}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  // v1.2.4 round-154 (N65): the lightweight refresh below reads the batch-globals while a
  //   full render reads the viewed step's cache — publish that cache into the globals first.
  try{
    const _cw=(reviewMode&&reviewStep!==undefined&&typeof _reviewEvalCache!=='undefined'&&_reviewEvalCache)?_reviewEvalCache.peek(reviewStep):null;
    if(_cw&&typeof _sfWdlW!=='undefined'&&_cw.wdlW!=null&&_cw.wdlD!=null&&_cw.wdlL!=null){_sfWdlW=_cw.wdlW;_sfWdlD=_cw.wdlD;_sfWdlL=_cw.wdlL;}
  }catch(e){console.warn('[UI]',e?.message?e.message:e);}
  try{_refreshReviewMoveListEvals();}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  try{if(typeof _updateReviewEvalUI==='function')_updateReviewEvalUI();}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  // v1.1.2 Phase 68 (Issue 30 P1): Main-thread yield — wrap the next
  //   _requestBatchEval call in setTimeout(0) so the JS main thread can
  //   process pending UI events (touch events, scroll, paint) between batch
  //   steps. Without this yield, a 100-step batch would monopolize the main
  //   thread for 5-15 minutes, making the UI feel frozen and increasing the
  //   risk of ANR (Application Not Responding) triggers on aggressive OEM ROMs.
  //   The 0ms delay is enough for the event loop to drain pending microtasks
  //   and macrotasks (including requestAnimationFrame-driven paints) without
  //   measurably slowing the batch (the engine's search time dominates).
  //   The batch gen counter is preserved across the setTimeout boundary
  //   because _evalRequestBatchGen is only reset by user-nav requests and
  //   onEngineEval batch-path completion, neither of which fire here.
  const _batchStep=nextStep;
  setTimeout(function(){
    if(!_reviewAnalyzeAllActive)return; // batch was canceled during the yield
    if(_reviewAnalyzeStep!==_batchStep)return; // batch was hijacked (e.g., long-press priority)
    // v1.1.2 Phase 68 (Issue 30 P2): Prioritized-step injection — if the user
    //   long-pressed a move to prioritize it, evaluate that step FIRST before
    //   continuing the normal batch sequence. The priority queue is drained
    //   one entry at a time; each entry is a step index that was uncached at
    //   long-press time.
    if(_reviewAnalyzePriorityQueue.length>0){
      const _priorityStep=_reviewAnalyzePriorityQueue.shift();
      // Skip if it got cached in the meantime (e.g., the batch reached it
      // before the priority queue did — unlikely but defensive).
      if(_reviewEvalCache.has(_priorityStep)){
        // Re-invoke _reviewAnalyzeAdvance to either pick up the next priority
        // entry or continue the normal sequence.
        try{_reviewAnalyzeAdvance();}catch(e){console.error('Analyze-all priority advance failed:',e);}
        return;
      }
      _reviewAnalyzeStep=_priorityStep;
      // Don't reset the safety timer here — _requestBatchEval does it.
      _requestBatchEval(_priorityStep);
      return;
    }
    // v1.1.1 Phase 59 Task 59.6: Use _requestBatchEval (NOT requestEngineEval)
    //   so the callback is correctly identified as a batch callback.
    _requestBatchEval(_batchStep);
  },0);
}

/**
 * Exit review mode and restore the game state.
 */
// v1.2.4 round-162 (A1): session cleanup only — no state restore. Shared by
// exitReview() and continueFromReview() so the 40-line cleanup list cannot drift.
function _teardownReviewSession(){
  // v1.0.8 PHASE 24 (bug fix): clear any in-progress animation.
  _clearAnimationState();
  reviewMode=false;
  _reviewAnalyzeAllActive=false;
  // v1.2.3 P1: Exiting review cancels any in-flight batch — restore the
  //   gameplay UCI options that engineEvalDeepBeginBatch() overrode.
  _endEvalDeepBatchIfActive();
  // v1.2.3 round-44 (T1/G11): drop the dispatch record (no callback may be
  //   claimed after exit) and flush any batched cache writes.
  if(typeof _batchLastDispatched!=='undefined')_batchLastDispatched=null;
  try{if(typeof _endBatchWriteMode==='function')_endBatchWriteMode();}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  // v1.1.1 Phase 59 Task 59.6: Clear batch session state so a stale
  //   in-flight callback (if any) doesn't try to advance a canceled batch.
  _reviewAnalyzeStep=-1;
  if(typeof _evalRequestBatchGen!=='undefined')_evalRequestBatchGen=0;
  if(typeof _reviewAnalyzeGen!=='undefined')_reviewAnalyzeGen++;
  // v1.1.2 Phase 68 (Issue 30 P2): Clear the priority queue — exiting review
  //   mode invalidates any pending long-press prioritization because the
  //   reviewStates array it indexes is about to be cleared.
  _reviewAnalyzePriorityQueue=[];
  // v1.1.2 Phase 67 Task 67.2: Clear any pending PGN cache save — exiting
  //   review mode invalidates the save because the rebuild path requires
  //   reviewMode===true and a fully-populated _reviewEvalCache.
  if(typeof _pendingPGNCacheSave!=='undefined')_pendingPGNCacheSave=null;
  // v1.2.4 round-166 (CR#12): exiting review or committing a new branch must not
  //   inherit the completed-step set of the previous batch.
  if(typeof _reviewBatchCompletedSteps!=='undefined')_reviewBatchCompletedSteps=null;
  // v1.2.4 round-154 (C02): same for the delayed save's handle (see _resetGameUIState).
  if(typeof window!=='undefined'&&window._pendingPGNCacheSaveTimer){clearTimeout(window._pendingPGNCacheSaveTimer);window._pendingPGNCacheSaveTimer=0;}
  // v1.2.4 round-156 (N32/N33): same for the delayed stats-page open.
  if(typeof window!=='undefined'&&window._pendingStatsOpenTimer){clearTimeout(window._pendingStatsOpenTimer);window._pendingStatsOpenTimer=0;}
  // v1.2.1 round-11 (Bug #2 fix): Clear the pending-open-stats flag —
  //   exiting review mode invalidates the deferred stats-page opening
  //   because openStatsPage() in review mode requires reviewMode===true
  //   to trigger analyze-all. Without this clear, a stale flag would
  //   cause the next reviewAnalyzeAll() completion (in a future review
  //   session) to spuriously open the stats page.
  // v1.2.1 round-11 (Bug #2 fix hardening): also clear the safety timeout
  //   so it doesn't fire after exit and confuse the user with a stale
  //   "timed out" toast.
  if(typeof window!=='undefined'){
    window._pendingOpenStats=false;
    if(window._pendingOpenStatsTimer){clearTimeout(window._pendingOpenStatsTimer);window._pendingOpenStatsTimer=null;}
  }
  // v1.1.2 Phase 69 (Bug 3): Clear the PGN cache op-in-progress flag — a new
  //   game invalidates any in-flight cache operation.
  if(typeof _pgnCacheOpInProgress!=='undefined')_pgnCacheOpInProgress=false;
  // v1.2.3 round-48 (RED-7): _resetRvVirtualState() call removed — the virtual
  //   list pipeline is disabled by design (RV_VIRTUAL_THRESHOLD=Infinity) and
  //   its per-session bookkeeping was deleted.
  if(_reviewAnalyzeSafetyTimer){clearTimeout(_reviewAnalyzeSafetyTimer);_reviewAnalyzeSafetyTimer=null;}
}

function exitReview(skipResume){
  // v1.0.8 PHASE 22 supplement: exit-review sound (归位音)
  try{if(typeof playSound==='function')playSound('exitReview');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  _teardownReviewSession();
  // Restore the complete game state from the pre-review snapshot.
  // Previously, exitReview() only restored gameState from reviewBaseState (the
  // initial position), which caused all moves to be lost when returning from
  // review mode. Now we restore the full game state including move history,
  // redo stack, and game-over status, so the player returns to exactly where
  // they were before entering review mode.
  if(_preReviewSnapshot){
    gameState=_preReviewSnapshot.gameState;
    moveRecords=_preReviewSnapshot.moveRecords;
    lastMove=_preReviewSnapshot.lastMove;
    stateHistory=_preReviewSnapshot.stateHistory;
    _redoStack=_preReviewSnapshot._redoStack;
    gameOver=_preReviewSnapshot.gameOver;
    selectedSquare=_preReviewSnapshot.selectedSquare;
    legalMvs=_preReviewSnapshot.legalMvs;
    legalSet=_preReviewSnapshot.legalSet;
    playerColor=_preReviewSnapshot.playerColor;
    // Restore reviewBaseState so future enterReview() calls work correctly
    if(_preReviewSnapshot.reviewBaseState){
      reviewBaseState=_preReviewSnapshot.reviewBaseState;
    }
    _preReviewSnapshot=null;
    // Validate selectedSquare — piece must still exist and be player's
    if(selectedSquare){
      const sp=gameState.board[selectedSquare.row]&&gameState.board[selectedSquare.row][selectedSquare.col];
      if(!sp||sp.color!==playerColor||gameOver){
        selectedSquare=null;legalMvs=[];legalSet=new Set();
      }
    }
  }else if(reviewBaseState){
    // Fallback: no snapshot (shouldn't happen, but safe default)
    gameState=cloneS(reviewBaseState);
  }
  _resetEvalState();
  _cachedBwrap=null; // Invalidate cached board HTML
  // v1.2.3 round-48 (BUG-1): resume the game clock BEFORE render() — the next
  //   _tickGameClock tick (200ms interval) must see a rebased
  //   lastMoveTimestamp for the side to move, otherwise the entire review
  //   session's wall-clock duration is deducted in one lump (and can trigger
  //   a spurious flag fall). Pairs with _pauseGameClock() in enterReview().
  // v1.2.4 round-161 (N22): an import calls exitReview(true) — the OLD game is about to
  //   be replaced, so its clock must NOT restart here. The old code resumed it
  //   unconditionally: reviewMode=false then let _tickGameClock keep deducting while the
  //   Worker parsed a large PGN, and the old game could flag-fall before the import
  //   finished. The settle hook resumes the clock only when the old game stays live.
  if(!skipResume&&typeof _resumeGameClock==='function')_resumeGameClock();
  render();
  // v1.2.4 round-150: an import calls exitReview(true) — it must not resume the old game.
  if(skipResume)return;
  _resumeGameAfterReviewExit();
}

// v1.2.4 round-154 (C03): the resume tail of exitReview(). A PGN cache import calls
//   exitReview(true) and then replaces the game; when that import FAILS the OLD game is
//   still live, so the caller must resume it explicitly — otherwise its engine eval and the
//   AI's turn stay stopped while the clock keeps running.
function _resumeGameAfterReviewExit(){
  // v1.2.4 round-164: a failed import may settle while the user has already re-entered
  //   review mode. Keep the pause marker and stay idle until exitReview() resumes; calling
  //   _resumeGameClock()/requestEngineEval() here would let the review interval tick.
  if(typeof reviewMode!=='undefined'&&reviewMode===true)return;
  if(typeof _resumeGameClock==='function')_resumeGameClock();
  requestEngineEval();
  if(!gameOver&&gameState.currentTurn!==playerColor){
    doAIMove();
  }
}

// v1.2.4 round-163 (C1-4): shared record-prefix helpers for continueFromReview().
// stateHistory entries snapshot the moveRecords BEFORE their move, so a history
// entry is located by matching its recorded prefix (not by its array index),
// which stays correct for black-to-move [null] placeholders, skipped tokens,
// undo-reordered histories and the 200-entry cap.
function _moveRecordTokenSame(a,b){
  if(a===b)return true;
  if(a==null||b==null)return false;
  const _pos=function(p){
    if(typeof p==='string')return p;
    if(p&&typeof p==='object'&&typeof p.row==='number'&&typeof p.col==='number')return p.row+','+p.col;
    return String(p);
  };
  return _pos(a.from)===_pos(b.from)&&_pos(a.to)===_pos(b.to)
    &&(a.promotion||null)===(b.promotion||null)
    &&!!a.isCastling===!!b.isCastling
    &&String(a.notation||'')===String(b.notation||'');
}
function _recordsPrefixMatch(prefix,full,maxLen){
  if(!Array.isArray(prefix)||!Array.isArray(full))return false;
  if(typeof maxLen==='number'&&prefix.length>maxLen)return false;
  if(prefix.length>full.length)return false;
  for(let i=0;i<prefix.length;i++){
    if(!_moveRecordTokenSame(prefix[i],full[i]))return false;
  }
  return true;
}
function _rebuildReviewContinueHistory(history,keptRecords,keepState,keepLM,clocks){
  const kept=[];
  if(Array.isArray(history)){
    for(const entry of history){
      if(!entry||!Array.isArray(entry.moveRecords))continue;
      if(entry.moveRecords.length>=keptRecords.length)continue;
      if(_recordsPrefixMatch(entry.moveRecords,keptRecords))kept.push(entry);
    }
  }
  if(!kept.length){
    // Preserve stateHistory[0] as the fallback base (e.g. step 0 / black-first [null]).
    const fallback=(Array.isArray(history)&&history[0])?history[0]:null;
    if(fallback&&typeof fallback==='object'){
      kept.push(fallback);
    }else{
      kept.push({state:cloneS(keepState),selectedSquare:null,legalMvs:[],moveRecords:keptRecords.slice(),lastMove:keepLM?{from:{...keepLM.from},to:{...keepLM.to}}:null,gameOver:null,clocks:clocks||null});
    }
  }
  return kept;
}
function _initialReviewClocks(){
  // v1.2.4 round-169 (#38): the start position's exact handoff clock is the state
  //   initGameClocks() builds — both sides at baseSec with the full delay allowance.
  if(typeof gameClocks==='undefined'||!gameClocks)return null;
  const base=Number(gameClocks.baseSec);
  if(!Number.isFinite(base))return null;
  const ts=(typeof _monoNow==='function')?_monoNow():0;
  const side=function(){return {remainingSec:base,displayRemainingSec:base,lastMoveTimestamp:ts};};
  return {type:gameClocks.type,baseSec:base,incrementSec:gameClocks.incrementSec||0,delaySec:gameClocks.delaySec||0,delayUsedSec:0,
    white:side(),black:side()};
}
function _findReviewContinueClocks(history,fullRecords,k){
  // v1.2.4 round-169 (#14/#39): only a snapshot taken AT the handoff is exact. A stateHistory
  //   entry holding k records is the PRE-move snapshot of move k+1 (captured after the mover's
  //   thinking time), so it must never seed the branch — old saves without turnClocks now fall
  //   through to the existing "no exact clock" disable path.
  if(!Array.isArray(fullRecords))return null;
  if(k>0){
    const _clkRec=fullRecords[k-1];
    return (_clkRec&&_clkRec.turnClocks)?_clkRec.turnClocks:null;
  }
  // k===0: the initial position — a recorded initial snapshot when the game has one,
  //   otherwise the freshly-started clock (what initGameClocks() created).
  if(Array.isArray(history)&&history[0]&&history[0].clocks)return history[0].clocks;
  return _initialReviewClocks();
}
// v1.2.4 round-164: helpers for the review "Continue from here" gate.
function _reviewContinueTimedGame(){
  return typeof gameClocks!=='undefined'&&!!gameClocks&&gameClocks.type!=='off';
}
function _reviewContinueBaseReplayable(){
  if(typeof stateHistory==='undefined'||!Array.isArray(stateHistory)||!stateHistory.length)return true;
  const _b=stateHistory[0];
  // A recovery snapshot without a replayable pre-setup baseline arms a synthetic sentinel
  // base (stateHistory[0].recoveryBase && !replayBase). Continuing from it would resume an
  // unverified board reconstructed from an unknown position.
  return !(_b&&_b.recoveryBase===true&&_b.replayBase!==true);
}
function _reviewContinueClockBlocked(k){
  if(!_reviewContinueTimedGame())return false;
  return !_findReviewContinueClocks(stateHistory,Array.isArray(moveRecords)?moveRecords:[],k);
}

// v1.2.4 round-162 (A1): "continue from here" — truncate the game at review
// step k and keep playing from that position. D1: no confirmation dialog.
// The button is disabled at the live step and while the AI is thinking.
function continueFromReview(k){
  if(typeof reviewMode==='undefined'||reviewMode!==true)return;
  if(typeof isAIThinking!=='undefined'&&isAIThinking===true)return;
  if(typeof k!=='number'||!isFinite(k))return;
  k=Math.floor(k);
  if(k<0||k>=reviewStates.length-1)return;
  if(!reviewStates[k]||!reviewStates[k].state)return;
  // v1.2.4 round-164: a synthetic recovery base is not a verified replayable starting point.
  if(!_reviewContinueBaseReplayable()){
    try{showToast(T('continue_base_unavailable'),3750);}catch(e){}
    return false;
  }
  // v1.2.4 round-164: a timed game needs the exact clock snapshot for this step; do not
  //   silently reuse an earlier step's clock.
  if(_reviewContinueClockBlocked(k)){
    try{showToast(T('continue_clocks_unavailable'),3750);}catch(e){}
    return false;
  }
  // v1.2.4 round-166 (CR#05): committing a new branch invalidates any pending
  //   PGN import; cancel it before the branch replaces the game state.
  try{if(typeof cancelPGNImport==='function')cancelPGNImport();}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  // v1.2.4 round-167 (K51/K54): a SAF file read that has not been delivered yet belongs to the
  //   old branch — its late result would otherwise overwrite the committed one.
  try{if(typeof invalidatePGNFileRequest==='function')invalidatePGNFileRequest();}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  const _keepState=cloneS(reviewStates[k].state);
  // v1.2.4 round-169 (#15): reviewStep is review-only metadata (cloneS copies it); the live
  //   state must not carry it or review-tagged states break gameStatus()'s draw-claim step check.
  delete _keepState.reviewStep;
  const _keepLM=reviewStates[k].lastMove?{from:{row:reviewStates[k].lastMove.from.row,col:reviewStates[k].lastMove.from.col},to:{row:reviewStates[k].lastMove.to.row,col:reviewStates[k].lastMove.to.col}}:null;
  // v1.2.4 round-163 (C1-4): capture the FULL records/history and the branch-point
  // clocks BEFORE teardown/truncation; locate them by record prefix (not index).
  const _fullRecords=Array.isArray(moveRecords)?moveRecords.slice():[];
  const _origHistory=Array.isArray(stateHistory)?stateHistory.slice():[];
  const _branchClocks=_findReviewContinueClocks(_origHistory,_fullRecords,k);
  try{if(typeof playSound==='function')playSound('exitReview');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  _teardownReviewSession();
  // Truncate the game record at k moves (keeping [null]/skipped placeholders).
  gameState=_keepState;
  lastMove=_keepLM;
  // v1.2.4 round-167 (K52): a black-first game keeps its leading [null] placeholder at step 0,
  //   so the resumed records keep the same index convention; a white-first step 0 stays empty.
  const _keepLeadingNull=k===0&&Array.isArray(_fullRecords)&&_fullRecords.length>0
    &&_fullRecords[0]===null&&_keepState&&_keepState.currentTurn==='black';
  moveRecords=_keepLeadingNull?[null]:_fullRecords.slice(0,k);
  _redoStack=[];
  stateHistory=_rebuildReviewContinueHistory(_origHistory,moveRecords,_keepState,_keepLM,_branchClocks);
  // A kept skipped-move placeholder keeps the repetition history unknown.
  try{
    if(typeof _getSkippedMoveRecordIdx==='function'){
      const _sk=_getSkippedMoveRecordIdx();
      if(_sk&&typeof _sk.forEach==='function'){
        const _drop=[];
        _sk.forEach(function(v,i){if(typeof v==='number'&&v>=k)_drop.push(v);else if(typeof i==='number'&&i>=k)_drop.push(i);});
        for(const _i of _drop)_sk.delete(_i);
        if(_sk.size>0)gameState.repetitionUnknown=true;
      }
    }
  }catch(e){console.warn('[UI]',e?.message?e.message:e);}
  // Clear every terminal marker: continuing from BEFORE the end must not carry
  // "this game is over" residue into the live game.
  gameOver=null;_gameOverStatusKey=null;gameOverSoundPlayed=false;
  if(typeof _resignWinnerColor!=='undefined')_resignWinnerColor=null;
  if(typeof _timeoutWinnerColor!=='undefined')_timeoutWinnerColor=null;
  if(typeof window!=='undefined')window._importedGameResult=null;
  if(typeof clearDrawClaimDeclined==='function')clearDrawClaimDeclined();
  selectedSquare=null;legalMvs=[];legalSet=new Set();
  if(typeof pendingPromotion!=='undefined')pendingPromotion=null;
  // Void every in-flight AI / hint / eval request for the old branch.
  try{if(typeof _invalidateAiRequest==='function')_invalidateAiRequest('continue-from-review');}catch(e){}
  try{if(typeof _clearHintSafetyTimer==='function')_clearHintSafetyTimer();}catch(e){}
  if(typeof window!=='undefined'&&window._hintDispatchTimer){clearTimeout(window._hintDispatchTimer);window._hintDispatchTimer=0;}
  if(typeof isHintLoading!=='undefined'&&isHintLoading){if(typeof setHintLoading==='function')setHintLoading(false);if(typeof setHintText==='function')setHintText('');if(typeof setHintBarInfo==='function')setHintBarInfo('');}
  reviewBaseState=_deriveReviewBaseState();
  _preReviewSnapshot=null;
  // Invalidate eval/annotation caches for the discarded suffix (also recomputes reviewCritical).
  if(typeof _invalidateCachesForUndoneMoves==='function')_invalidateCachesForUndoneMoves(moveRecords.length);
  if(typeof _resetEvalState==='function')_resetEvalState();
  _cachedBwrap=null;_cachedStatus=null;_cachedStatusKey='';
  // v1.2.4 round-163 (C1-4): restore the branch point's clock snapshot (found by
  // record prefix), then rebase so the review time is not deducted.
  if(_branchClocks&&typeof _restoreClocks==='function'){
    try{_restoreClocks(_branchClocks);}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  }
  try{if(typeof _resumeGameClock==='function')_resumeGameClock();}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  if(typeof setTurnStartTime==='function'&&typeof _monoNow==='function')setTurnStartTime(_monoNow());
  render();
  requestEngineEval();
  if(!gameOver&&gameState.currentTurn!==playerColor){
    doAIMove();
  }
  return true;
}

// ===================== PGN CACHE MANAGER (v1.0.4 Round-5 Rev18) =====================
// Modal dialog that lets the user:
//   - View all saved PGN cache entries (name, size, mtime)
//   - Save the current game's PGN to the cache with a user-chosen name
//   - Click an entry to import it (review + main move list are both updated)
//   - Select multiple entries via checkbox and delete them
//
// Backed by Java-side AndroidBridge.listPGNCaches / savePGNCache / getPGNCache /
// deletePGNCaches (files in /data/data/com.Regalia/files/pgn_cache/, HyperOS-proof).
// v1.1.2 Phase 69 (Bug 3): _pgnCacheOpInProgress guards against re-entrant
//   operations (save/import/delete/rename/tags) to prevent race conditions
//   where a user clicks multiple operations before the first completes.
let _pgnCacheOpInProgress=false;
// v1.2.4 round-91 (P0-7): an epoch token that _resetGameUIState()
//   does NOT clear. The completion callback must distinguish 'superseded by
//   a newer cache operation' from 'the import itself reset the busy flag'.
let _pgnCacheImportEpoch=0;
function openPGNCacheManager(){
  try{HapticManager.fire('BUTTON_PRESS');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  _pgnCacheSelected=new Set();
  // v1.0.4 Rev21: Reset filter state when (re)opening the manager.
  _pgnCacheFilter='';
  _pgnCacheFilterInput='';
  setPgnCacheTagSel(new Set());
  setPgnCacheTagSpecial('');
  _refreshPGNCacheList();
  showPGNCacheManager=true;
  render();
}

function _refreshPGNCacheList(){
  _pgnCacheList=[];
  _pgnCacheListError=false;
  try{
    if(typeof AndroidBridge==='undefined'||!AndroidBridge.listPGNCaches){
      _pgnCacheListError=true;
      return;
    }
    const json=AndroidBridge.listPGNCaches();
    if(typeof json!=='string'||!json.trim()){
      _pgnCacheListError=true;
      return;
    }
    const parsed=JSON.parse(json);
    if(!Array.isArray(parsed)){
      _pgnCacheListError=true;
      return;
    }
    _pgnCacheList=parsed;
    // v1.2.4 round-162 (A6): drop selected tags whose tag no longer exists on any entry.
    try{
      const _all=new Set();
      for(const _e of _pgnCacheList)if(Array.isArray(_e.tags))for(const _t of _e.tags)if(_t)_all.add(_t);
      const _ts=getPgnCacheTagSel();
      if(_ts&&_ts.size>0){
        let _changed=false;
        for(const _t of [..._ts])if(!_all.has(_t)){_ts.delete(_t);_changed=true;}
        if(_changed){setPgnCacheTagSel(_ts);_pgnCacheSelected.clear();}
      }
    }catch(e){console.warn('[UI]',e?.message?e.message:e);}
  }catch(e){
    _pgnCacheList=[];
    _pgnCacheListError=true;
  }
}

function _formatPGNCacheSize(bytes){
  if(bytes<1024)return bytes+' B';
  if(bytes<1024*1024)return (bytes/1024).toFixed(1)+' KB';
  return (bytes/(1024*1024)).toFixed(1)+' MB';
}

function _formatPGNCacheMtime(mtime){
  try{
    const d=new Date(mtime);
    const now=new Date();
    const yyyy=d.getFullYear();
    const mm=String(d.getMonth()+1).padStart(2,'0');
    const dd=String(d.getDate()).padStart(2,'0');
    const hh=String(d.getHours()).padStart(2,'0');
    const mi=String(d.getMinutes()).padStart(2,'0');
    if(yyyy===now.getFullYear()){
      return mm+'-'+dd+' '+hh+':'+mi;
    }
    return yyyy+'-'+mm+'-'+dd;
  }catch(e){return '';}
}

function _pgnCacheToggleSel(name){
  if(_pgnCacheSelected.has(name))_pgnCacheSelected.delete(name);
  else _pgnCacheSelected.add(name);
  try{HapticManager.fire('TOGGLE_ON');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  render();
}

function _pgnCacheSelectAll(){
  // v1.0.4 Rev21: Only select visible (filtered) entries, not all entries.
  // Rationale: if a filter is active, "select all" should mean "select all
  // visible" — selecting hidden entries would be confusing (the delete count
  // wouldn't match what the user sees).
  const list=_pgnCacheVisibleEntries();
  for(const e of list)_pgnCacheSelected.add(e.name);
  render();
}

function _pgnCacheSelectNone(){
  _pgnCacheSelected.clear();
  render();
}

function _pgnCacheSaveCurrent(){
  // v1.1.2 Phase 69 (Bug 3): Guard against re-entrant operations.
  // The guard is set here and reset in all completion paths:
  //   - _pgnCachePersistSave (synchronous save completes)
  //   - _pgnCacheShowPartialEvalDialog cancel/overlay-click (dialog dismissed without save)
  //   - export annotation dialog cancel (includeAnn===null)
  //   - _reviewAnalyzeAdvance pending-save completion (async save after analyze-all)
  //   - _pgnCacheClose / _resetGameUIState (UI teardown)
  if(_pgnCacheOpInProgress)return;
  let name='';
  try{name=prompt(T('pgn_cache_name_prompt'),T('pgn_cache_save_default'))||'';}catch(e){name='';}
  name=name.trim();
  if(!name)return;
  // v1.2.1: 与 _renameHumanPlayer 保持一致的输入校验 —— 长度上限 60、禁止
  //   文件系统危险字符 / \ : * ? " < > | 与控制字符。否则恶意/误输入可能
  //   逃逸出沙箱路径或破坏 PGN 缓存索引。
  if(name.length>60){
    try{showToast(T('pgn_cache_name_too_long'));}catch(e){console.warn('[UI]',e?.message?e.message:e);}
    return;
  }
  // v1.2.3 round-38 (SonarCloud S6535): inside a character class, '/' does
  //   not need escaping (only ']', '\\', '^' at start, and '-' in certain
  //   positions need escaping inside []). Removed the unnecessary '\\/' → '/'.
  if(/[/\\:*?"<>|\x00-\x1f\x7f]/.test(name)){
    try{showToast(T('pgn_cache_name_invalid'));}catch(e){console.warn('[UI]',e?.message?e.message:e);}
    return;
  }
  _pgnCacheOpInProgress=true;
  try{
    // v1.1.1 Phase 63: Ask whether to include annotations
    if(typeof _showPGNExportAnnotationDialog==='function'){
      _showPGNExportAnnotationDialog(function(includeAnn){
        if(includeAnn===null){_pgnCacheOpInProgress=false;return;} // cancelled
        // v1.2.4 round-175 (P1-09): an exception here used to escape the callback
        //   with _pgnCacheOpInProgress latched true, freezing every cache action.
        try{
          _pgnCacheSaveCurrentImpl(name,includeAnn);
        }catch(e){
          console.warn('[UI] pgn cache save failed:',e?.message?e.message:e);
          try{showToast(T('pgn_cache_save_failed'),3750);}catch(e2){console.warn('[UI]',e2?.message?e2.message:e2);}
        }finally{
          // _pgnCacheSaveCurrentImpl may have: (a) saved synchronously via
          // _pgnCachePersistSave (which resets the guard), or (b) shown the
          // partial-eval dialog (async — guard is reset by the dialog's dismiss
          // handlers). If it returned without doing either (e.g. empty PGN),
          // reset here as a safety net — also after an exception.
          if(!_pendingPGNCacheSave && !_pgnPartialEvalDialogActive){
            _pgnCacheOpInProgress=false;
          }
        }
      });
    }else{
      // Fallback (shouldn't happen — _showPGNExportAnnotationDialog is always exported)
      _pgnCacheSaveCurrentImpl(name,true);
      if(!_pendingPGNCacheSave && !_pgnPartialEvalDialogActive){
        _pgnCacheOpInProgress=false;
      }
    }
  }catch(e){
    _pgnCacheOpInProgress=false;
    throw e;
  }
}
function _pgnCacheSaveCurrentImpl(name,includeAnn){
  // v1.1.1 Phase 61: Fix "imported PGN cannot be correctly saved to PGN cache".
  //   For a pure import (no new moves played after import), use _cachedOriginalPGN
  //   to preserve the original PGN's full text. Otherwise rebuild via _buildPGNString.
  // v1.1.1 Phase 63: Pass includeAnn to _buildPGNString. For pure imports,
  //   _cachedOriginalPGN is used as-is (it already contains whatever annotations
  //   the original PGN had — the user's choice doesn't affect it).
  // v1.1.2 Phase 67 Task 67.2: ROOT-CAUSE FIX for "save with annotations loses [%eval]".
  //   When the user is in review mode and saves with includeAnn=true via the rebuild
  //   path (not pure import), _buildPGNString can only emit [%eval] for steps that
  //   already have an entry in _reviewEvalCache. If the user hasn't navigated to
  //   every step OR run "Analyze All", some steps lack cached evals, and the saved
  //   PGN is missing those [%eval] annotations. We detect this coverage gap and
  //   prompt the user to run "Analyze All" first (with options to save as-is or cancel).
  // v1.1.2 Phase 69 Bug 1+2 ROOT-CAUSE FIX: The Phase 67 coverage check was gated
  //   on `!_useOriginal`, but `_useOriginal` is almost always true for imported PGNs
  //   (because importPGN sets time:null on all moves). This meant the dialog never
  //   appeared (Bug 1) AND the pure-import path saved _cachedOriginalPGN verbatim,
  //   ignoring _reviewEvalCache (Bug 2 — [%eval] lost after reload).
  //   Fix: decouple the coverage check from _useOriginal. When the user has ANY
  //   cached evals (_reviewEvalCache.size > 0) and is in review mode with
  //   includeAnn=true, we (a) run the coverage check regardless of _useOriginal,
  //   and (b) force the rebuild path so [%eval] annotations are included. The
  //   pure-import (_cachedOriginalPGN) path is now only used when there are NO
  //   cached evals at all (truly un-analyzed import).
  const _ctx=_pgnCacheBuildSaveContext(includeAnn);
  // Coverage check (may show dialog and return early)
  if(_ctx.needsCoverageCheck && !_pendingPGNCacheSave){
    const _missing=(_ctx.totalSteps+1)-_ctx.cachedCount;
    if(_missing>0){
      _pgnCacheShowPartialEvalDialog(name, includeAnn, _ctx.totalSteps+1, _ctx.cachedCount);
      return;
    }
  }
  // Build the PGN text
  const pgn=_pgnCacheBuildPGNText(_ctx, includeAnn);
  if(!pgn){
    showToast(T('pgn_cache_save_failed'),3750);
    return;
  }
  _pgnCachePersistSave(name, pgn);
}

// v1.1.2 Phase 69: Build the save context — shared by _pgnCacheSaveCurrentImpl
//   and _pgnCacheSaveCurrentImpl_SkipCoverageCheck. Centralizes the pure-import
//   detection and eval-cache coverage analysis so both paths use identical logic.
//   Returns { useOriginal, hasCachedEvals, needsCoverageCheck, totalSteps, cachedCount }.
function _pgnCacheBuildSaveContext(includeAnn){
  let _useOriginal=false;
  if(typeof _cachedOriginalPGN!=='undefined'&&_cachedOriginalPGN&&moveRecords&&moveRecords.length>0){
    let _allImported=true;
    for(let i=0;i<moveRecords.length;i++){
      const mr=moveRecords[i];
      // v1.2.4 round-175 (P1-09): black-to-move placeholder and skipped PGN tokens
      //   are null entries; reading mr.time on them threw TypeError inside the save
      //   callback and latched _pgnCacheOpInProgress forever.
      if(mr==null)continue;
      if(mr.time!==null&&mr.time!==undefined){_allImported=false;break;}
    }
    if(_allImported)_useOriginal=true;
  }
  // Phase 69: Check eval-cache coverage. This is INDEPENDENT of _useOriginal.
  const _inReview = typeof reviewMode!=='undefined' && reviewMode
    && typeof reviewStates!=='undefined' && reviewStates && reviewStates.length>0
    && _reviewEvalCache !== undefined && _reviewEvalCache;
  let _cachedCount=0;
  const _totalSteps = (moveRecords?.length>0) ? moveRecords.length : 0;
  if(_inReview){
    for(let i=0;i<=_totalSteps;i++){
      if(_reviewEvalCache.has(i))_cachedCount++;
    }
  }
  const _hasCachedEvals = _cachedCount>0;
  // v1.1.2 Phase 70 (Bug 2 edge case fix): if _reviewEvalCache has ANY entries
  //   (even if the user exited review mode — reviewMode=false but the cache
  //   persists until _resetGameUIState), force rebuild path so [%eval] annotations
  //   are included. _buildPGNString reads _reviewEvalCache.peek(i+1) regardless
  //   of reviewMode (it only checks size>0), so the evals WILL be emitted.
  //   Previously, the force was gated on _inReview, which meant exiting review
  //   mode before saving would lose all [%eval] annotations.
  const _hasAnyCachedEvals = _reviewEvalCache !== undefined && _reviewEvalCache?.size>0;
  if(_hasAnyCachedEvals && _useOriginal){
    _useOriginal=false;
  }
  // Coverage check is needed when: includeAnn=true, in review mode, has cached
  // evals (meaning user cares about evals), and there are uncached steps.
  // We only run the coverage dialog when _inReview is true because the dialog's
  // "Analyze All first" option requires review mode to work. If the user exited
  // review mode, we silently force rebuild (no dialog) — the evals from the
  // previous review session are included as-is.
  const _needsCoverageCheck = includeAnn && _inReview && _hasCachedEvals;
  return {
    useOriginal: _useOriginal,
    hasCachedEvals: _hasCachedEvals,
    needsCoverageCheck: _needsCoverageCheck,
    totalSteps: _totalSteps,
    cachedCount: _cachedCount
  };
}

// v1.1.2 Phase 69: Build the PGN text from the save context.
function _pgnCacheBuildPGNText(_ctx, includeAnn){
  let pgn='';
  if(_ctx.useOriginal){
    // Use the original imported PGN text — preserves all comments/tags/NAGs.
    // Only reached when there are NO cached evals (truly un-analyzed import).
    pgn = (typeof _cachedOriginalPGN!=='undefined') ? _cachedOriginalPGN : '';
  }else{
    try{
      if(typeof _buildPGNString==='function')pgn=_buildPGNString(true,includeAnn);
    }catch(e){pgn='';}
  }
  return pgn;
}

// v1.1.2 Phase 69: Persist the PGN save via AndroidBridge + post-save UI update.
//   Shared by _pgnCacheSaveCurrentImpl and _pgnCacheSaveCurrentImpl_SkipCoverageCheck.
function _pgnCachePersistSave(name, pgn){
  if(!pgn){
    showToast(T('pgn_cache_save_failed'),3750);
    _pgnCacheOpInProgress=false; // Phase 69 (Bug 3): reset guard on failure
    return;
  }
  let ok=false;
  try{
    if(typeof AndroidBridge!=='undefined'&&AndroidBridge.savePGNCache){
      ok=!!AndroidBridge.savePGNCache(name,pgn);
    }
  }catch(e){ok=false;}
  if(ok){
    _refreshPGNCacheList();
    showToast(T('pgn_cache_saved')+'：'+name,3000);
    try{HapticManager.fire('BUTTON_PRESS');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
    render();
  }else{
    showToast(T('pgn_cache_save_failed'),3750);
  }
  _pgnCacheOpInProgress=false; // Phase 69 (Bug 3): reset guard on completion
}

// v1.1.2 Phase 67 Task 67.2: Pending save state — set when user chooses
// "Analyze All first" in the partial-eval dialog. The analyze-all completion
// path (_reviewAnalyzeAdvance) checks this and triggers the deferred save.
let _pendingPGNCacheSave=null;
// v1.2.4 round-154 (N34): the owner's accessor. A cross-module WRITE to this binding is an
//   implicit global for the per-file analyser (S2703) — other modules go through this.
function setPendingPGNCacheSave(v){_pendingPGNCacheSave=v;}
// v1.1.2 Phase 68: Partial-eval dialog active flag + dismiss handler — registered
//   so handleBackPress() can dismiss the dialog on Android back-button press
//   (matches the pattern used by _pgnExportDialogActive/_pgnExportDialogDismiss).
let _pgnPartialEvalDialogActive=false;
let _pgnPartialEvalDialogDismiss=null;

// v1.1.2 Phase 67 Task 67.2 + Phase 68: Partial-eval-coverage dialog. Shows
//   total/cached step counts and offers three actions: analyze-all-first /
//   save-as-is / cancel. The title now includes a 💾 emoji prefix (Phase 68),
//   and the dialog supports Android back-button dismissal (Phase 68).
function _pgnCacheShowPartialEvalDialog(name, includeAnn, totalSteps, cachedCount){
  // Build a modal dialog similar to _showPGNExportAnnotationDialog in ai-bridge.js.
  // We use a DHTML overlay so it works without any framework.
  try{
    // Remove any existing dialog (defensive)
    const _old=document.getElementById('_pgnPartialEvalDlg');
    if(_old)_old.remove();
    const overlay=document.createElement('div');
    overlay.id='_pgnPartialEvalDlg';
    overlay.className='dov';
    overlay.setAttribute('role','dialog');
    overlay.setAttribute('aria-modal','true');
    overlay.setAttribute('aria-label',T('pgn_cache_partial_eval_title'));
    overlay.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;z-index:100000';
    const dlg=document.createElement('div');
    dlg.className='dlg';
    dlg.style.cssText='max-width:440px;background:var(--card,#221015);border:1px solid var(--border,#3a1a1a);border-radius:12px;padding:20px;width:90%;color:var(--text,#f5e6c8)';
    const title=document.createElement('h2');
    title.textContent=T('pgn_cache_partial_eval_title');
    title.style.cssText='color:var(--accent2,#ffd700);margin:0 0 14px 0;font-size:1.05rem';
    dlg.appendChild(title);
    const msg=document.createElement('p');
    msg.style.cssText='font-size:.9rem;line-height:1.6;margin:0 0 16px 0';
    msg.textContent=T('pgn_cache_partial_eval_msg')
      .replace('N1',String(totalSteps))
      .replace('N2',String(cachedCount));
    dlg.appendChild(msg);
    const btns=document.createElement('div');
    btns.style.cssText='display:flex;flex-direction:column;gap:8px';
    // v1.1.2 Phase 68: Centralized dismiss function — used by all buttons AND
    //   the back-button handler. Sets the active flag to false BEFORE removing
    //   the overlay so a synchronous back-press during a button click doesn't
    //   double-dismiss.
    // v1.1.2 Phase 69 (Bug 3): Also reset _pgnCacheOpInProgress so the cancel
    //   path doesn't leave the guard locked.
    const _dismiss=function(){
      _pgnPartialEvalDialogActive=false;
      _pgnPartialEvalDialogDismiss=null;
      if(_pgnCacheOpInProgress!==undefined)_pgnCacheOpInProgress=false;
      if(overlay.parentNode)overlay.remove();
    };
    _pgnPartialEvalDialogActive=true;
    _pgnPartialEvalDialogDismiss=_dismiss;
    const makeBtn=function(label, isPrimary, onClick){
      const b=document.createElement('button');
      b.type='button';
      b.className='btn'+(isPrimary?' btn-p':'');
      b.textContent=label;
      b.style.cssText='width:100%;justify-content:center;gap:8px;padding:12px;font-size:.9rem';
      b.onclick=function(){
        try{HapticManager.fire('BUTTON_PRESS');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
        _dismiss();
        onClick();
      };
      return b;
    };
    btns.appendChild(makeBtn(T('pgn_cache_partial_eval_analyze_first'), true, function(){
      // Set pending save; reviewAnalyzeAll() will trigger the save on completion.
      _pendingPGNCacheSave={name:name, includeAnn:includeAnn};
      // v1.2.4 round-166 (B19): keep the re-entry guard armed while the analyze-
      //   first path is pending, so a second save/analyze cannot bypass it.
      _pgnCacheOpInProgress=true;
      showToast(T('pgn_cache_analyze_then_save'),3750);
      try{
        if(typeof reviewAnalyzeAll==='function'){
          reviewAnalyzeAll();
        }else{
          // Fallback — shouldn't happen
          _pendingPGNCacheSave=null;
          _pgnCacheSaveCurrentImpl(name, includeAnn);
        }
      }catch(e){
        _pendingPGNCacheSave=null;
        // v1.2.4 round-166 acceptance (B19): a synchronous throw from
        //   reviewAnalyzeAll must release the re-entry guard too, otherwise
        //   every later PGN-cache save/import would be refused forever.
        _pgnCacheOpInProgress=false;
        showToast(T('pgn_cache_save_failed'),3750);
      }
    }));
    btns.appendChild(makeBtn(T('pgn_cache_partial_eval_save_as_is'), false, function(){
      // Save with whatever is cached (current behavior pre-fix).
      _pgnCacheSaveCurrentImpl_SkipCoverageCheck(name, includeAnn);
    }));
    btns.appendChild(makeBtn(T('cancel'), false, function(){
      // Just dismiss — no action.
    }));
    dlg.appendChild(btns);
    overlay.appendChild(dlg);
    // Click on overlay (outside dialog) = cancel
    overlay.addEventListener('click', function(e){
      if(e.target===overlay){
        try{HapticManager.fire('BUTTON_PRESS');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
        _dismiss();
      }
    });
    document.body.appendChild(overlay);
  }catch(e){
    // Fallback: just save as-is if dialog fails to render
    _pgnPartialEvalDialogActive=false;
    _pgnPartialEvalDialogDismiss=null;
    _pgnCacheSaveCurrentImpl_SkipCoverageCheck(name, includeAnn);
  }
}

// v1.1.2 Phase 67 Task 67.2 + Phase 69: Inner save routine that skips the
//   coverage check. Called by the "Save anyway" button OR by the post-analyze-all
//   pending-save path. Phase 69: refactored to use _pgnCacheBuildSaveContext +
//   _pgnCacheBuildPGNText + _pgnCachePersistSave so the PGN-building logic is
//   identical to the with-coverage-check path (fixes Bug 2 — previously this
//   function had its own copy of the pure-import detection that didn't force
//   rebuild when cached evals existed).
function _pgnCacheSaveCurrentImpl_SkipCoverageCheck(name, includeAnn){
  const _ctx=_pgnCacheBuildSaveContext(includeAnn);
  const pgn=_pgnCacheBuildPGNText(_ctx, includeAnn);
  _pgnCachePersistSave(name, pgn);
}


function _pgnCacheImport(name){
  // v1.1.2 Phase 69 (Bug 3): Guard against re-entrant operations.
  if(_pgnCacheOpInProgress)return;
  if(!name)return;
  _pgnCacheOpInProgress=true;
  const _importEpoch=++_pgnCacheImportEpoch;
  let pgn=null;
  try{
    if(typeof AndroidBridge!=='undefined'&&AndroidBridge.getPGNCache){
      pgn=AndroidBridge.getPGNCache(name);
    }
  }catch(e){pgn=null;}
  if(!pgn){
    _pgnCacheOpInProgress=false;
    showToast(T('pgn_cache_import_failed'),3750);
    return;
  }
  showPGNCacheManager=false;
  // Import via the standard PGN import path — this updates both the main move
  // list (moveRecords) and (if currently in review mode) the review state.
  // After importPGN, if we were in review mode we re-enter review on the new game.
  const wasReviewMode=typeof reviewMode!=='undefined'&&reviewMode;
  try{
    // v1.2.4 round-150: skipResume — the import replaces the game, so resuming the OLD game's
    //   eval/AI here only flashes a move from a game that is being discarded.
    if(wasReviewMode&&typeof exitReview==='function'){
      exitReview(true);
      // v1.2.4 round-160 (N13): the import that takes over (even one that supersedes this
      //   one) now owns the skipped resume; it resumes eval + AI if it fails while this
      //   game is still live, and drops it when a new game is committed.
      if(typeof window!=='undefined')window._reviewExitResumeState=gameState;
    }
  }catch(e){console.warn('[UI]',e?.message?e.message:e);}
  // v1.2.4 round-150: exitReview() clears the re-entrancy guard; re-arm it for this import.
  _pgnCacheOpInProgress=true;
  // v1.0.8 PHASE 34: use async import with worker offloading to prevent UI jank
  //   on large PGN files. Falls back to sync importPGN if importPGNAsync unavailable.
  // v1.1.2 Phase 69 (Bug 3): The .then callback checks _pgnCacheOpInProgress to
  //   ensure the operation wasn't superseded. It also resets the flag on completion.
  try{
    if(typeof importPGNAsync==='function'){
      // v1.2.4 round-121 (R121-05): a NEW GAME cancels the in-flight import
      //   (cancelPGNImport()). That settles the promise with false exactly like
      //   a parse failure, so the callback must tell them apart — a user
      //   cancellation must not raise "import failed" in the new game.
      const _cancelsAtStart=(typeof pgnImportCancelCount==='function')?pgnImportCancelCount():0;
      // v1.2.4 round-123 (R123-19): a NEWER import supersedes this one and
      //   flags the token, so a superseded import can be told apart from a
      //   FAILED one: report nothing at all -- no "import failed" toast and
      //   no success UI -- and release the re-entrancy guard, because a
      //   cancelled import must not latch the PGN cache manager.
      const _tok={};
      importPGNAsync(pgn,_tok).then(function(ok){
        // v1.2.4 round-124 (B14/M02 + B5-08): the generation check comes FIRST.
        //   A newer cache import owns the re-entrancy flag now, so this callback
        //   must not clear it — the old order cleared the NEWER operation's flag
        //   and let a third cache operation start while it was still parsing.
        if(_importEpoch!==_pgnCacheImportEpoch)return;
        if(_tok.superseded){_pgnCacheOpInProgress=false;return;}   // superseded by a non-cache op -- still ours
        // v1.2.4 round-91 (P0-7): importPGN -> _resetGameUIState() clears
        //   _pgnCacheOpInProgress on the SUCCESS path, so testing that flag here
        //   skipped the whole callback (no success toast, no review re-entry).
        //   Only a genuinely newer cache operation may supersede this one.
        if(typeof pgnImportCancelCount==='function'&&pgnImportCancelCount()!==_cancelsAtStart){
          _pgnCacheOpInProgress=false;
          return;   // superseded by a new game / pick — not a failure
        }
        _pgnCacheOpInProgress=false;
        // v1.0.8 PHASE 35: check success flag — importPGN shows its own error
        //   toast on invalid PGN, so only show success UI if import succeeded.
        if(!ok){
          showToast(T('pgn_cache_import_failed'),3750);
          render();
          // v1.2.4 round-154 (C03) + round-160 (N13): the failed import already handed the
          //   skipped resume to _pgnSettleReviewExitResume (which also covers a takeover
          //   import that superseded this one), so no second resume here.
          return;
        }
        // After import, if we were in review mode, re-enter review on the new game
        if(wasReviewMode){
          try{
            if(typeof enterReview==='function'){
              // v1.2.4 round-124 (B4-07): the user may have entered review by hand
          //   inside this 100 ms window — entering again would overwrite
          //   _preReviewSnapshot.gameState with the older position.
          // v1.2.4 round-136: a NEWER import accepted inside this 100 ms window supersedes this one —
  //   entering review now would show the older game.
  const _genAtImport=(typeof _pgnImportGeneration==='undefined')?0:_pgnImportGeneration;
  window._pgnCacheReviewTimer=setTimeout(()=>{window._pgnCacheReviewTimer=0;try{if(typeof _pgnImportGeneration!=='undefined'&&_pgnImportGeneration!==_genAtImport)return;if(typeof reviewMode==='undefined'||!reviewMode)enterReview();}catch(e){console.warn('[UI]',e?.message?e.message:e);}},100);
            }
          }catch(e){console.warn('[UI]',e?.message?e.message:e);}
        }
        showToast(T('pgn_cache_imported')+'：'+name,3000);
        try{HapticManager.fire('BUTTON_PRESS');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
        render();
      }).catch(function(e){
        // v1.2.4 round-150: a superseded import must not clear the guard or raise a toast.
        if(_importEpoch!==_pgnCacheImportEpoch)return;
        _pgnCacheOpInProgress=false;
        // v1.0.8 PHASE 35: defensive catch in case .then() callback throws
        console.error('PGN cache import .then failed:',e);
        showToast(T('pgn_cache_import_failed'),3750);
        render();
        // v1.2.4 round-154 (C03): same as the !ok branch — the old game is still live.
        // v1.2.4 round-160 (N13): the throw bypassed the promise's settle hook, so clear
        //   the obligation here before resuming explicitly.
        if(typeof window!=='undefined')window._reviewExitResumeState=null;
        // v1.2.4 round-161 (N22): the skipped clock resume is part of the same obligation —
        //   the old game stays live after this failure, so its clock is rebased here too.
        if(wasReviewMode){
          // v1.2.4 round-164: _resumeGameAfterReviewExit() resumes the clock itself, and
          //   only when not still in review mode (preserving the pause marker otherwise).
          _resumeGameAfterReviewExit();
        }
      });
      return;
    }
    if(typeof importPGN==='function'){
      const _syncOk=importPGN(pgn);
      if(typeof window!=='undefined')window._reviewExitResumeState=null;
      // v1.2.4 round-161 (N22): same as the async failure path — resume the old game's clock
      //   together with its eval/AI when the synchronous import failed and the game is live.
      if(!_syncOk&&wasReviewMode){
        _resumeGameAfterReviewExit();
      }
    }
    _pgnCacheOpInProgress=false;
  }catch(e){
    _pgnCacheOpInProgress=false;
    showToast(T('pgn_cache_import_failed'),3750);
    return;
  }
  // After import, if we were in review mode, re-enter review on the new game
  if(wasReviewMode){
    try{
      if(typeof enterReview==='function'){
        // Slight delay to let importPGN settle
        window._pgnCacheReviewTimer=setTimeout(()=>{window._pgnCacheReviewTimer=0;try{enterReview();}catch(e){console.warn('[UI]',e?.message?e.message:e);}},100);
      }
    }catch(e){console.warn('[UI]',e?.message?e.message:e);}
  }
  showToast(T('pgn_cache_imported')+'：'+name,3000);
  try{HapticManager.fire('BUTTON_PRESS');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  render();
}

function _pgnCacheDeleteSelected(){
  // v1.1.2 Phase 69 (Bug 3): Guard against re-entrant operations.
  if(_pgnCacheOpInProgress)return;
  if(_pgnCacheSelected.size===0)return;
  let ok=confirm(T('pgn_cache_confirm_delete'));
  if(!ok)return;
  _pgnCacheOpInProgress=true;
  const names=Array.from(_pgnCacheSelected);
  let deleted=0;
  try{
    if(typeof AndroidBridge!=='undefined'&&AndroidBridge.deletePGNCaches){
      deleted=AndroidBridge.deletePGNCaches(JSON.stringify(names));
    }
  }catch(e){deleted=0;}
  _pgnCacheSelected.clear();
  _refreshPGNCacheList();
  _pgnCacheOpInProgress=false;
  try{HapticManager.fire('BUTTON_PRESS');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  showToast(T('pgn_cache_deleted')+'：'+deleted,3000);
  render();
}

function _pgnCacheClose(){
  // v1.1.2 Phase 69 (Bug 3): Reset the op-in-progress flag on close so a
  //   stale async operation (e.g. importPGNAsync .then) doesn't lock the UI.
  _pgnCacheOpInProgress=false;
  showPGNCacheManager=false;
  _pgnCacheSelected.clear();
  // v1.0.4 Rev21: Reset filter state on close so next open shows all entries.
  _pgnCacheFilter='';
  _pgnCacheFilterInput='';
  setPgnCacheTagSel(new Set());
  setPgnCacheTagSpecial('');
  render();
}

// v1.0.4 Round-5 Rev20: Rename a PGN cache entry.
// Prompts for a new name; refuses to overwrite an existing entry.
function _pgnCacheRename(oldName){
  // v1.1.2 Phase 69 (Bug 3): Guard against re-entrant operations.
  if(_pgnCacheOpInProgress)return;
  if(!oldName)return;
  let newName='';
  try{newName=prompt(T('pgn_cache_rename_prompt'),oldName)||'';}catch(e){newName='';}
  newName=newName.trim();
  if(!newName||newName===oldName)return;
  // v1.2.4 round-150: the rename path must apply the SAME name rules as the save path —
  //   otherwise "../../x" or a 500-char name reaches renamePGNCache and can escape the sandbox.
  if(newName.length>60){try{showToast(T('pgn_cache_name_too_long'));}catch(e){console.warn('[UI]',e?.message?e.message:e);}return;}
  if(/[/\\:*?"<>|\x00-\x1f\x7f]/.test(newName)){try{showToast(T('pgn_cache_name_invalid'));}catch(e){console.warn('[UI]',e?.message?e.message:e);}return;}
  _pgnCacheOpInProgress=true;
  // v1.2.4 round-84 (R77 BUG-10/FUNC-04): Java's renamePGNCache now returns a
  //   structured status — "OK" | "PARTIAL" (renamed but tags lost) | "FAILED".
  //   The old boolean folded PARTIAL into false, so this UI could only say
  //   "rename failed" even when the new name was already on disk. Match the
  //   exact strings; anything else (old bridge, exception) falls to failure.
  let status='FAILED';
  try{
    if(typeof AndroidBridge!=='undefined'&&AndroidBridge.renamePGNCache){
      status=String(AndroidBridge.renamePGNCache(oldName,newName)||'FAILED');
    }
  }catch(e){status='FAILED';}
  // v1.2.4 round-85 (SonarCloud S3776, PR #64): the three-outcome handling
  //   lives in _pgnCacheRenameOutcome — identical behavior, extracted to
  //   keep this function under the cognitive-complexity ceiling.
  _pgnCacheRenameOutcome(status,newName);
  _pgnCacheOpInProgress=false;
}

// v1.2.4 round-85 (SonarCloud S3776, PR #64): extracted from
//   _pgnCacheRename — the OK / PARTIAL / FAILED outcome reporting for the
//   structured rename status (R77 BUG-10/FUNC-04).
function _pgnCacheRenameOutcome(status,newName){
  if(status==='OK'){
    _refreshPGNCacheList();
    showToast(T('pgn_cache_renamed')+'：'+newName,3000);
    try{HapticManager.fire('BUTTON_PRESS');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
    render();
  }else if(status==='PARTIAL'){
    // RENAMED_WITHOUT_TAGS: the entry EXISTS under the new name (tags lost) —
    //   refresh the list and tell the user the truthful partial outcome.
    _refreshPGNCacheList();
    render();
    showToast(T('pgn_cache_renamed_without_tags')+'：'+newName,3750);
    try{HapticManager.fire('BUTTON_PRESS');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  }else{
    // v1.2.3 round-79 (ROB-09, CodeRabbit PR#60): rename may be a PARTIAL
    //   success — the Java side renames the PGN but loses the tags and then
    //   returns false. The old-name entry no longer exists on disk, so the
    //   list MUST be refreshed here; otherwise it keeps the old name and
    //   opening it from the list fails until the next manual refresh.
    _refreshPGNCacheList();
    render();
    showToast(T('pgn_cache_rename_failed'),3750);
  }
}

// v1.0.4 Round-5 Rev20: Tag editor for a PGN cache entry.
// Shows a prompt pre-filled with current tags (comma-separated);
// the user can add/remove tags. Tags are stored as a JSON array on the Java side.
function _pgnCacheEditTags(name){
  // v1.1.2 Phase 69 (Bug 3): Guard against re-entrant operations.
  if(_pgnCacheOpInProgress)return;
  if(!name)return;
  // Find current tags from the in-memory list
  let currentTags=[];
  for(const e of _pgnCacheList){
    if(e.name===name&&Array.isArray(e.tags)){currentTags=e.tags;break;}
  }
  const promptStr=T('pgn_cache_tags_prompt');
  const defaultStr=currentTags.join(', ');
  let input=null;
  try{input=prompt(promptStr,defaultStr);}catch(e){input=null;}
  // v1.2.4 round-175 (P1-10): prompt cancellation returns null and MUST NOT be
  //   folded into '' — that saved an empty tag array and erased every tag.
  if(input==null)return;
  if(typeof input!=='string')input=String(input);
  // Parse comma-separated input into tags (trim, dedupe, limit length)
  const tags=[];
  const seen=new Set();
  for(const raw of input.split(',')){
    const t=raw.trim();
    if(!t)continue;
    if(t.length>30)continue; // Skip overly long tags
    if(seen.has(t.toLowerCase()))continue; // Dedupe (case-insensitive)
    seen.add(t.toLowerCase());
    tags.push(t);
    if(tags.length>=10)break; // Max 10 tags per entry
  }
  _pgnCacheOpInProgress=true;
  let ok=false;
  try{
    if(typeof AndroidBridge!=='undefined'&&AndroidBridge.setPGNCacheTags){
      ok=!!AndroidBridge.setPGNCacheTags(name,JSON.stringify(tags));
    }
  }catch(e){ok=false;}
  if(ok){
    _refreshPGNCacheList();
    showToast(T('pgn_cache_tags_saved')+'：'+name,3000);
    try{HapticManager.fire('BUTTON_PRESS');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
    render();
  }else{
    showToast(T('pgn_cache_tags_save_failed'),3750);
  }
  _pgnCacheOpInProgress=false;
}

// v1.0.4 Round-5 Rev21: Tag filter / search functions.
// _pgnCacheFilterInput handles live typing in the search box (no re-render
// to preserve cursor focus). _pgnCacheApplyFilter commits the input as the
// active filter (re-renders the list). _pgnCacheClearFilter clears it.
// _pgnCacheFilterByTag(tag) sets the filter to a specific tag (used when
// clicking a tag chip).
function _pgnCacheOnSearchInput(v){
  _pgnCacheFilterInput=v||'';
  // No render — would lose input focus. The user must press Enter (search key
  // on soft keyboard, via enterkeyhint="search") to apply the filter
  // (calls _pgnCacheApplyFilter). Rev22 removed the redundant 🔍 button.
}
function _pgnCacheApplyFilter(){
  _pgnCacheFilter=_pgnCacheFilterInput.trim();
  // Clear selection — selected items might no longer be visible after filter.
  _pgnCacheSelected.clear();
  try{HapticManager.fire('BUTTON_PRESS');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  render();
}
function _pgnCacheClearFilter(){
  _pgnCacheFilter='';
  _pgnCacheFilterInput='';
  setPgnCacheTagSel(new Set());
  setPgnCacheTagSpecial('');
  try{HapticManager.fire('BUTTON_PRESS');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  render();
}
// v1.2.4 round-162 (A6): chip click toggles a tag in the AND-filter set. It no
// longer writes the tag into the search box (text search is name-only now).
function _pgnCacheFilterByTag(tag){
  if(!tag)return;
  setPgnCacheTagSpecial('');
  const ts=new Set(getPgnCacheTagSel());
  if(ts.has(tag))ts.delete(tag);else ts.add(tag);
  setPgnCacheTagSel(ts);
  _pgnCacheSelected.clear();
  try{HapticManager.fire('BUTTON_PRESS');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  render();
}
// v1.0.8 PHASE 39: Filter by tag presence (has any tags / has no tags).
// v1.2.4 round-162 (A6): mutually exclusive with the multi-tag selection.
function _pgnCacheFilterByTagPresence(hasTags){
  setPgnCacheTagSpecial(hasTags?'__has_tags__':'__no_tags__');
  setPgnCacheTagSel(new Set());
  _pgnCacheSelected.clear();
  try{HapticManager.fire('BUTTON_PRESS');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  render();
}
// v1.2.4 round-162 (A6): text search matches the NAME only; tag chips filter tags
// (all selected tags must be present — AND). Presence special value is exclusive.
function _pgnCacheEntryMatchesFilter(entry,filter,tagSel,tagSpecial){
  if(filter){
    if(!(entry.name&&String(entry.name).toLowerCase().includes(String(filter).toLowerCase())))return false;
  }
  const ts=(tagSel instanceof Set)?tagSel:new Set();
  if(ts.size>0){
    const tags=Array.isArray(entry.tags)?entry.tags:[];
    for(const t of ts){if(!tags.includes(t))return false;}
  }
  if(tagSpecial==='__has_tags__')return Array.isArray(entry.tags)&&entry.tags.length>0;
  if(tagSpecial==='__no_tags__')return !Array.isArray(entry.tags)||entry.tags.length===0;
  return true;
}
function _pgnCacheVisibleEntries(){
  const f=_pgnCacheFilter, ts=getPgnCacheTagSel(), sp=getPgnCacheTagSpecial();
  if(!f&&(!ts||ts.size===0)&&!sp)return _pgnCacheList;
  return _pgnCacheList.filter(e=>_pgnCacheEntryMatchesFilter(e,f,ts,sp));
}
// Collect all unique tags across all entries (for the tag-chips quick filter row).
function _pgnCacheCollectAllTags(){
  const set=new Set();
  for(const e of _pgnCacheList){
    if(Array.isArray(e.tags)){
      for(const t of e.tags){
        if(t)set.add(t);
      }
    }
  }
  return Array.from(set).sort((a,b)=>a.localeCompare(b));
}

function _renderPGNCacheManager(){
  if(!showPGNCacheManager)return '';
  // Use the same .dov / .dlg modal pattern as the rest of the app
  const total=_pgnCacheList.length;
  const selCount=_pgnCacheSelected.size;
  // v1.0.4 Rev21: Apply filter to get the visible subset.
  // v1.2.4 round-162 (A6): name text search AND all selected tags (AND).
  const filtered=_pgnCacheVisibleEntries();
  const visibleCount=filtered.length;
  const allTags=_pgnCacheCollectAllTags();
  const _tsSel=getPgnCacheTagSel();
  const _tsSpecial=getPgnCacheTagSpecial();
  // Build search/filter row HTML (Rev21)
  let filterHtml='';
  if(total>0){
    // Search box with enterkeyhint="search" (keyboard Enter shows as 🔍 search key).
    // v1.0.4 FIX (this round): Removed the redundant 🔍 button — Enter key on the
    // soft keyboard now triggers the search directly (handled by onkeydown + the
    // input's enterkeyhint="search" attribute which makes the IME show a search
    // icon instead of "Enter"). The ✕ clear button still appears when a filter
    // is active.
    const filterActive=_pgnCacheFilter!==''||_tsSel.size>0||_tsSpecial!=='';
    // Encode current filter input for safe embedding in the input value attribute
    const filterInputEsc=_escapeHTML(_pgnCacheFilterInput);
    // round-108 (7.4): S4624 — the conditional clear button is built first.
    const _pgnClearBtn=filterActive?`<button class="btn" style="padding:5px 10px;font-size:.75rem;color:#ff8080;border-color:rgba(255,100,100,.4)" onclick="_pgnCacheClearFilter()" title="${T('pgn_cache_search_clear')}">✕</button>`:'';
    filterHtml=`<div style="display:flex;gap:6px;margin:8px 0;align-items:center;flex-wrap:wrap">
      <input type="search" id="_pgnCacheSearchInput" placeholder="${T('pgn_cache_search_placeholder')}" value="${filterInputEsc}" enterkeyhint="search" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" oninput="_pgnCacheOnSearchInput(this.value)" onkeydown="if(event.key==='Enter'||event.keyCode===13){event.preventDefault();_pgnCacheApplyFilter()}" style="flex:1;min-width:120px;background:var(--input-bg);color:var(--text);border:1px solid var(--border);border-radius:4px;padding:5px 8px;font-size:.78rem;font-family:inherit" />
      ${_pgnClearBtn}
    </div>`;
    // Tag-chip quick filter row — always show (even if no tags yet) so the
    // "All" + "Tagged" + "Untagged" buttons are always available.
    // v1.0.8 PHASE 38: horizontal layout — buttons flow left-to-right, wrap only when needed
    // v1.0.8 PHASE 39: added "Tagged" and "Untagged" filter buttons after "All"
    {
      let chipsHtml=`<div class="btn-row" style="display:flex;flex-wrap:wrap;gap:4px;margin:4px 0 8px;font-size:.68rem;align-items:center">`;
      // "All" chip to clear the filter
      const allActive=_pgnCacheFilter===''&&_tsSel.size===0&&_tsSpecial==='';
      chipsHtml+=`<button class="btn-compact ${allActive?'chip-active':'chip-inactive'}" style="padding:2px 8px;font-size:.68rem;border-radius:4px;border:1px solid var(--border);cursor:pointer" onclick="_pgnCacheClearFilter()">${T('pgn_cache_filter_all')}</button>`;
      // v1.0.8 PHASE 39: "Tagged" and "Untagged" buttons
      const hasTagsActive=_tsSpecial==='__has_tags__';
      const noTagsActive=_tsSpecial==='__no_tags__';
      chipsHtml+=`<button class="btn-compact ${hasTagsActive?'chip-active':'chip-inactive'}" aria-pressed="${hasTagsActive}" style="padding:2px 8px;font-size:.68rem;border-radius:4px;border:1px solid var(--border);cursor:pointer" onclick="_pgnCacheFilterByTagPresence(true)">${T('pgn_cache_filter_has_tags')}</button>`;
      chipsHtml+=`<button class="btn-compact ${noTagsActive?'chip-active':'chip-inactive'}" aria-pressed="${noTagsActive}" style="padding:2px 8px;font-size:.68rem;border-radius:4px;border:1px solid var(--border);cursor:pointer" onclick="_pgnCacheFilterByTagPresence(false)">${T('pgn_cache_filter_no_tags')}</button>`;
      // Individual tag chips (only if there are tags); v1.2.4 round-162 (A6): multi-select toggle
      for(const t of allTags){
        // Encode tag for safe embedding in onclick attribute
        const tagJs=_jsAttrEncode(t);
        const isActive=_tsSel.has(t);
        chipsHtml+=`<button class="btn-compact ${isActive?'chip-active':'chip-inactive'}" aria-pressed="${isActive}" style="padding:2px 8px;font-size:.68rem;border-radius:4px;border:1px solid var(--border);cursor:pointer" onclick="_pgnCacheFilterByTag(${tagJs})" title="${T('pgn_cache_filter_by_tag')}">${_escapeHTML(t)}</button>`;
      }
      chipsHtml+=`</div>`;
      filterHtml+=chipsHtml;
    }
    // Filter status line (when filter active)
    if(filterActive){
      // v1.2.4 round-162 (A6): segmented label — text term, presence filter, tags (AND).
      const _fp=[];
      if(_pgnCacheFilter)_fp.push(_pgnCacheFilter);
      if(_tsSpecial==='__has_tags__')_fp.push(T('pgn_cache_filter_has_tags'));
      else if(_tsSpecial==='__no_tags__')_fp.push(T('pgn_cache_filter_no_tags'));
      if(_tsSel.size>0)_fp.push(T('pgn_cache_tag_prefix')+[..._tsSel].join(' + '));
      const filterLabel=_fp.join(' · ');
      filterHtml+=`<div style="font-size:.72rem;color:var(--muted);margin:0 0 6px;padding:3px 8px;background:rgba(212,160,23,.08);border-radius:3px;border-left:2px solid var(--accent)">${T('pgn_cache_filter_status').replace('{count}',visibleCount).replace('{total}',total).replace('{filter}',_escapeHTML(filterLabel))}</div>`;
    }
  }
  let listHtml='';
  if(_pgnCacheListError){
    listHtml=`<div style="text-align:center;padding:30px 10px;color:var(--muted);font-size:.85rem;line-height:1.6">${T('pgn_cache_read_failed')}</div>`;
  }else if(total===0){
    listHtml=`<div style="text-align:center;padding:30px 10px;color:var(--muted);font-size:.85rem;line-height:1.6">${T('pgn_cache_empty')}</div>`;
  }else if(visibleCount===0){
    // Filter active but no matches
    listHtml=`<div style="text-align:center;padding:30px 10px;color:var(--muted);font-size:.85rem;line-height:1.6">${T('pgn_cache_filter_no_match')}</div>`;
  }else{
    listHtml='<div style="display:flex;flex-direction:column;gap:6px;max-height:50vh;overflow-y:auto;padding:4px 4px 4px 0">';
    for(const e of filtered){
      const checked=_pgnCacheSelected.has(e.name);
      const sizeStr=_formatPGNCacheSize(e.size);
      const timeStr=_formatPGNCacheMtime(e.mtime);
      // v1.0.4 Round-5 Rev19 FIX: HTML-escape the JSON string's double quotes
      // so they don't terminate the double-quoted onclick attribute.
      const nameJs=_jsAttrEncode(e.name);
      // v1.0.4 Round-5 Rev20: Display tags (if any) below the name.
      // v1.0.4 Rev21: Tag chips are now CLICKABLE to filter by that tag.
      const tagsArr=Array.isArray(e.tags)?e.tags:[];
      const tagsHtml=tagsArr.length>0
        ?'<div style="font-size:.68rem;color:var(--accent);margin-top:2px;display:flex;flex-wrap:wrap;gap:3px">'
          +tagsArr.map(t=>{
            const tagJs=_jsAttrEncode(t);
            return `<span style="background:rgba(212,160,23,.18);padding:1px 6px;border-radius:8px;border:1px solid rgba(212,160,23,.3);white-space:nowrap;cursor:pointer" onclick="event.stopPropagation();_pgnCacheFilterByTag(${tagJs})" title="${T('pgn_cache_filter_by_tag')}">${_escapeHTML(t)}</span>`;
          }).join('')
          +'</div>'
        :'';
      listHtml+=`<div style="display:flex;align-items:flex-start;gap:10px;padding:10px 12px;background:rgba(42,21,32,.5);border:1px solid rgba(212,160,23,.25);border-radius:6px;cursor:pointer" onclick="_pgnCacheToggleSel(${nameJs})">`;
      listHtml+=`<input type="checkbox" ${checked?'checked':''} onclick="event.stopPropagation();_pgnCacheToggleSel(${nameJs})" style="cursor:pointer;flex-shrink:0;width:18px;height:18px;margin-top:2px" />`;
      listHtml+=`<div style="flex:1;min-width:0" onclick="event.stopPropagation();_pgnCacheImport(${nameJs})">`;
      listHtml+=`<div style="font-weight:600;color:var(--text);font-size:.9rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${_escapeHTML(e.name)}</div>`;
      // v1.0.8 PHASE 38: use var(--text) with opacity for better contrast (was var(--muted) which is too faint)
      listHtml+=`<div style="font-size:.72rem;color:var(--text);opacity:.75;margin-top:2px">${sizeStr} · ${timeStr}</div>`;
      listHtml+=tagsHtml;
      listHtml+=`</div>`;
      // v1.0.4 Rev24: Removed the redundant 📥 Import button. Clicking the
      // entry's name (the inner div above with onclick="_pgnCacheImport(...)")
      // already imports the entry — the separate 📥 button was redundant and
      // took horizontal space. The ✏️ Rename and 🔖 Tags buttons remain.
      // Horizontal layout matches the toolbar pattern.
      listHtml+=`<div style="display:flex;flex-direction:row;gap:4px;flex-shrink:0;align-items:flex-start">`;
      listHtml+=`<button class="btn" style="padding:4px 8px;font-size:.7rem" onclick="event.stopPropagation();_pgnCacheRename(${nameJs})" title="${T('pgn_cache_rename')}">✏️</button>`;
      listHtml+=`<button class="btn" style="padding:4px 8px;font-size:.7rem" onclick="event.stopPropagation();_pgnCacheEditTags(${nameJs})" title="${T('pgn_cache_tags')}">🔖</button>`;
      listHtml+=`</div>`;
      listHtml+=`</div>`;
    }
    listHtml+='</div>';
  }
  // Toolbar: select all/none, count info
  let toolbarHtml='';
  if(total>0){
    // v1.0.8 PHASE 38: horizontal layout — buttons use plain styling (no .btn class
    //   which has min-height:40px wasting vertical space). Buttons flow left-to-right.
    // v1.0.8 PHASE 50: added .btn-row class — opts out of the portrait grid
    //   transform so the buttons shrink to content width instead of stretching.
    toolbarHtml=`<div class="btn-row" style="display:flex;align-items:center;gap:6px;margin:8px 0;font-size:.78rem;color:var(--muted);flex-wrap:wrap">
      <button class="btn-compact" style="padding:4px 10px;font-size:.75rem;border-radius:4px;border:1px solid var(--border);cursor:pointer;background:var(--btn-bg);color:var(--text)" onclick="_pgnCacheSelectAll()">${T('pgn_cache_select_all')}</button>
      <button class="btn-compact" style="padding:4px 10px;font-size:.75rem;border-radius:4px;border:1px solid var(--border);cursor:pointer;background:var(--btn-bg);color:var(--text)" onclick="_pgnCacheSelectNone()">${T('pgn_cache_select_none')}</button>
      <span style="margin-left:auto">${visibleCount===total?total+' '+T('pgn_cache_count'):visibleCount+'/'+total+' '+T('pgn_cache_count')}${selCount>0?(' · '+selCount+' '+T('pgn_cache_delete_sel')):''}</span>
    </div>`;
  }
  // Bottom buttons
  let bottomBtns='';
  bottomBtns+=`<button type="button" class="btn btn-p" onclick="_pgnCacheSaveCurrent()" style="flex:1;justify-content:center"><span style="font-size:1.1rem">💾</span> ${T('pgn_cache_save_current')}</button>`;
  if(selCount>0){
    bottomBtns+=`<button type="button" class="btn" onclick="_pgnCacheDeleteSelected()" style="flex:1;justify-content:center;color:#ff8080;border-color:rgba(255,100,100,.4)"><span style="font-size:1.1rem">🗑️</span> ${T('pgn_cache_delete_sel')} (${selCount})</button>`;
  }
  bottomBtns+=`<button type="button" class="btn btn-s" onclick="_pgnCacheClose()" style="flex:1;justify-content:center">${T('pgn_cache_close')}</button>`;
  return `<div class="dov" role="dialog" aria-modal="true" aria-label="${T('pgn_cache_manager')}" onclick="if(event.target===this){_pgnCacheClose()}"><div class="dlg" style="max-width:520px"><h2>${T('pgn_cache_manager')}</h2><div class="dlg-sec" style="padding-top:8px">${filterHtml}${toolbarHtml}${listHtml}</div><div style="font-size:.68rem;color:var(--muted);margin-top:6px;text-align:center">${T('pgn_cache_retention_note')}</div><div class="dlg-btns" style="flex-wrap:wrap;gap:6px">${bottomBtns}</div></div></div>`;
}

// Simple HTML escape for cache names (prevent XSS from user-controlled strings)
// v1.0.8 REDUNDANCY: Unified with
// _esc() (defined in ai-bridge.js). _esc uses a single-pass regex + lookup
// table (faster, less allocation); _escapeHTML previously duplicated the
// same logic with a slower 5-case replace callback. Now _escapeHTML simply
// delegates to _esc, so there is one source of truth for HTML escaping.
// Both names are kept for backward compatibility with existing call sites.
function _escapeHTML(s){
  if(s==null)return '';
  return _esc(s);
}

// v1.0.4 Round-5 Rev19: Encode a string for safe embedding as a JS string literal
// inside a double-quoted HTML attribute (e.g. onclick="func(ENCODED)").
// Produces a JSON string ("...") with all double quotes HTML-escaped to &quot;,
// so the HTML attribute parser doesn't terminate early. When the browser parses
// the attribute, it decodes &quot; back to " before passing to the JS engine,
// so JS sees a valid string literal: func("name").
// Also handles & < > to be safe in attribute context.
function _jsAttrEncode(s){
  if(s==null)s='';
  return JSON.stringify(String(s)).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}



// v1.0.8 PHASE 30: expose globally so Java's evaluateJavascript("typeof _showStatsImportBackPrompt==='function'...")
//   works. ES module exports aren't global; the bundled chess.html masks this (top-level funcs become global).
window._showStatsImportBackPrompt=_showStatsImportBackPrompt;


/**
 * Start a heartbeat monitor to detect engine crashes.
 * Checks every 30s if the engine has responded; if no response for 120s,
 * attempts to restart the engine.
 */
function _startEngineHeartbeat(){
  _heartbeatRunning=true;
  _lastEngineCallbackTime=performance.now();
  if(_heartbeatIntervalId){clearInterval(_heartbeatIntervalId);}
  _heartbeatIntervalId=setInterval(function(){
    if(!_heartbeatRunning)return;
    const elapsed=performance.now()-_lastEngineCallbackTime;
    // v1.2.4 round-84 (R77 BUG-03/P1): a legitimately busy engine is not a
    //   stuck engine. Long AI thinks, hint searches, eval batches and
    //   review analyze-all sessions can legitimately produce no
    //   engine→JS callback for minutes (info lines are suppressed in batch
    //   mode and the heartbeat only counts bestmove/hintmove/engine-info/
    //   ponder-progress callbacks). Restarting mid-search used to kill the
    //   in-flight request — the UI never received its bestmove and the
    //   360s AI safety timer fired a redundant retry against a healthy,
    //   freshly-restarted engine. Each busy state owns its own watchdog
    //   (AI safety timer, eval watchdog, review analyze safety timer), so
    //   the heartbeat only handles the IDLE-stuck case.
    // v1.2.4 round-85 (PR #64 review): the isHintLoading exclusion is now
    //   bounded — getHint arms _armHintSafetyTimer (ui-interactions.js): a
    //   hint with a dead engine clears isHintLoading and restarts the
    //   engine after 30s (6x Java's `go movetime 5000`), so the flag can no
    //   longer stay true forever with the heartbeat silently skipping it.
    // v1.2.4 round-87 (T-14, IN-06): a review eval that was REQUESTED but
    //   never DISPATCHED (the engine was not ready) is not a running
    //   search -- the `!_evalLoading` exclusion exists to protect a
    //   legitimately long one. With the flag latched, the heartbeat could
    //   never restart a wedged engine: the app was stuck on "analyzing" and
    //   the engine was never revived.
    const _evalRunning=_evalLoading&&!_reviewEvalPending;
    if(elapsed>120000&&!isAIThinking&&!isHintLoading&&!_evalRunning&&!_reviewAnalyzeAllActive){
      console.warn('Engine heartbeat: no response for 120s, attempting restart');
      try{
        if(typeof AndroidBridge!=='undefined'&&typeof AndroidBridge.restartEngine==='function'){
          AndroidBridge.restartEngine();
          // CRITICAL FIX: Reset stale state on heartbeat-initiated restart
          _engineReady=false;
          isAIThinking=false;_aiBarInfo='';
          isHintLoading=false;_hintBarInfo='';
          _evalLoading=false;_sfEvalReady=false;
          _ponderGen++;_ponderMoveSAN='';_ponderBarInfo='';_pendingPonderMoveUCI=null;
          _lastEngineCallbackTime=performance.now();
        }
      }catch(e){console.error('Heartbeat restart failed:',e);}
    }
  },30000);
}

/**
 * Clean up event listeners, timers, and intervals on destroy.
 */
function _cleanupEventListeners(){
  _heartbeatRunning=false;
  if(_heartbeatIntervalId){clearInterval(_heartbeatIntervalId);_heartbeatIntervalId=null;}
  if(renderTimerId){cancelAnimationFrame(renderTimerId);renderTimerId=null;}
  // v1.0.8 PHASE 22: landing animation timer removed (Web Animations API)
  if(_fullRenderTimer){clearTimeout(_fullRenderTimer);_fullRenderTimer=0;}
  if(_reviewAnalyzeSafetyTimer){clearTimeout(_reviewAnalyzeSafetyTimer);_reviewAnalyzeSafetyTimer=null;}
  if(_reviewEvalDebounceTimer){clearTimeout(_reviewEvalDebounceTimer);_reviewEvalDebounceTimer=null;}
  if(_aiSafetyTimerId){clearTimeout(_aiSafetyTimerId);_aiSafetyTimerId=null;}
  // FIX: Clean up notification throttle timer to prevent callback after context destruction
  if(typeof _notificationThrottleTimer!=='undefined'&&_notificationThrottleTimer){clearTimeout(_notificationThrottleTimer);_notificationThrottleTimer=0;}
  // v1.2.3 round-13 (P1): clear the game-clock interval so a timed game in
  //   progress doesn't keep firing _tickGameClock (200ms) after the Activity
  //   is destroyed. The interval is set at _startGameClock and was previously
  //   only cleared in the resign/timeout paths, not in the destroy-cleanup.
  if(gameClockTimerId!==undefined&&gameClockTimerId){clearInterval(gameClockTimerId);gameClockTimerId=null;}
  // v1.2.3 round-44 (G8): clear the remaining module timers so nothing fires
  //   after the Activity/WebView is destroyed.
  if(typeof _loadingFallbackTimerId!=='undefined'&&_loadingFallbackTimerId){clearTimeout(_loadingFallbackTimerId);_loadingFallbackTimerId=null;}
  if(typeof _emergencyFallbackTimerId!=='undefined'&&_emergencyFallbackTimerId){clearTimeout(_emergencyFallbackTimerId);_emergencyFallbackTimerId=null;}
  if(typeof _toastTimer!=='undefined'&&_toastTimer){clearTimeout(_toastTimer);_toastTimer=0;}
  if(typeof _toastRemoveTimer!=='undefined'&&_toastRemoveTimer){clearTimeout(_toastRemoveTimer);_toastRemoveTimer=0;}
  if(typeof _evalSafetyTimerId!=='undefined'&&_evalSafetyTimerId){clearTimeout(_evalSafetyTimerId);_evalSafetyTimerId=null;}
  if(typeof _pbmiTimerId!=='undefined'&&_pbmiTimerId){clearTimeout(_pbmiTimerId);_pbmiTimerId=null;}
  // v1.2.3 round-48 (ROB-4a): clear the render() animation-retry timeout — its
  //   id is now stored on window._animRetryTimerId (see render()).
  if(window._animRetryTimerId){clearTimeout(window._animRetryTimerId);window._animRetryTimerId=null;}
  // v1.2.3 round-48 (ROB-4b): clear the resize debounce timer owned by
  //   game-logic.js (typeof guard per cross-module convention).
  if(typeof _resizeTimer!=='undefined'&&_resizeTimer){clearTimeout(_resizeTimer);_resizeTimer=0;}
  // v1.2.4 round-100 (T-36): the 30s HINT watchdog is owned by
  //   ui-interactions.js (_hintSafetyTimerId / _armHintSafetyTimer /
  //   _clearHintSafetyTimer). This module must NOT declare a second timer
  //   with the same name — it only asks the OWNER to clear the one it
  //   armed, so the ownership stays single-source. Without this the
  //   watchdog survived the Activity teardown and fired against a dead
  //   WebView (it would even call AndroidBridge.restartEngine() then).
  if(typeof _clearHintSafetyTimer==='function')_clearHintSafetyTimer();
  renderPending=false;
}




// ---- Exports ----
// v1.2.1 round-9: Removed doAIMove and _requestStockfishMove — both are
// defined in game-logic.js, NOT ui.js. In source-module mode the previous
// list would throw SyntaxError; in bundled mode build-chess.py strips the
// whole `export {...}` line via regex, so there was no production impact,
// but the list was misleading. Verified by grep — neither symbol is
// declared in ui.js.
export {_a11yKeyOf,_a11yResolveKey,_saveFocus,_restoreFocus,_a11yReviewFocus,render,enterReview,reviewGoTo,reviewAnalyzeAll,exitReview,_resetGameUIState,_buildEvalTrendSVG,_refreshEvalTrendChart,_startEngineHeartbeat,_cleanupEventListeners,_reviewAnalyzeAdvance,_rvAnalyzeBtnLabel,_updateReviewAnalyzeBtn,
// v1.2.3 round-18: added posDesc — defined in this module and previously
//   (incorrectly) exported from game-logic.js.
posDesc};
