// ===================== MODULE: ui-gameflow =====================
// Game start (startGame/_startGameImpl) and the game-clock subsystem
// (initGameClocks/_tickGameClock/_onGameClockExpired/recordMoveEnd/formatClock/
//  _updateClockDisplay).
// Depends on: game-logic, ai-bridge, ui (globals).
//
// Copyright (C) 2026 Regalia
//
// Game-flow and clock patterns derived from DroidFish
// (Copyright (C) Peter Österlund, GPL v3)
// Modified by Regalia on 2026-06-15
//
// AI-GEN: AI assisted + DroidFish source code logic reference
// This code was AI-assisted and has been reviewed for GPL v3 compliance.
//
// v1.2.3 (God Class refactor round-17): extracted verbatim from ui.js to slim
//   the God Class. Same global-scope module pattern as the other chess.src
//   modules — all functions remain top-level globals; build-chess.py
//   concatenates the modules in MODULES order and strips the export statement
//   for the bundle. No behavior change intended: every function body is moved
//   verbatim.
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
// ============================================================================

// Regalia Chess — Game flow & clocks (ui-gameflow.js)
function startGame(){
  // v1.2.4 round-181 (D05): reject invalid time fields before the PGN save prompt
  // or any game start side effects run.
  if(typeof _validateNewGameTimeFields==='function'&&_validateNewGameTimeFields()===false)return;
  if(_withPGNSaveCheck(_startGameImpl)===false)return; // round-176 (B-13)
}

function _startGameImpl(){
  // v1.0.8 PHASE 22 supplement: new-game sound (号角式三音和弦)
  try{if(typeof playSound==='function')playSound('newgame');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  // v1.2.3 round-49 Stage-3 (review-2 P2): shed ALL setup-mode state when a
  //   new game is started from the ⚔️ dialog while setup mode is active —
  //   same fix as quickFreeOpening (ui-interactions.js, v1.0.8 PHASE 7).
  //   Without this, setupMode stayed true across the gameState=initState()
  //   replacement below: the fresh game rendered the setup panel, and a later
  //   Done ran validateSetupPosition on a state without setupCastleMarks
  //   (resetting ALL castlingRights to false). The stale
  //   window._setupEntrySnap could also misfire the BUG-13 modification gate
  //   (exitSetup / toggleSetup exit branch) against the NEW game's position.
  //   NOTE: this cannot live in _resetGameUIState — _exitSetupImpl calls
  //   _resetGameUIState while setupMode is still true and then flips the
  //   flag itself via its tail toggleSetup(); clearing setupMode there would
  //   invert that flip. A lingering BUG-13 confirm overlay is removed
  //   centrally by _resetGameUIState (called below).
  if(typeof setupMode!=='undefined'&&setupMode){
    setupMode=false;
    setupMarkerMode=null;
    setupPiece=null;
    setupErrors=[];
    setupHistory=[];
    setupRedoStack=[];
  }
  if(typeof window!=='undefined')window._setupEntrySnap=null;
  showNewGameDialog=false;
  playerColor=dlgPlayerColor;
  // v1.2.4 round-100 (T-26): cross-module WRITE goes through the owner's
  //   setter (ui.js setUseBookMoves) — the bare assignment form is only
  //   tolerated for legacy lines.
  setUseBookMoves(dlgBookMoves);
  // v1.2.3 round-48 (RED-7): _resetRvVirtualState() call removed — the virtual
  //   list pipeline is disabled by design (RV_VIRTUAL_THRESHOLD=Infinity) and
  //   its per-session bookkeeping was deleted.
  // v1.0.8 BUG FIX:
  // _reviewEvalCache is keyed by reviewStep (0-based per-game index since
  // v1.0.8 Phase 15: step 0 = initial position, steps 1..N = post-move).
  // When the user starts a new game, the new game's reviewStep 0,1,2,...
  // map to completely different positions than the previous game's, so the
  // cache would return stale evals for the wrong positions. Clear the cache
  // on every new game so review mode re-evaluates from scratch.
  // Note: This intentionally trades cross-session eval persistence for
  // correctness. The previous design assumed "same step index → same
  // position", which is only true within ONE game.
  try{
    if(_reviewEvalCache !== undefined&&_reviewEvalCache){
      _reviewEvalCache.clear();
    }
    if(typeof _reviewEvalRequestedStep!=='undefined')_reviewEvalRequestedStep=-1;
  }catch(e){console.warn('_startGameImpl: review eval cache clear failed',e);}
  // v1.0.6: Disable ECO recognition entirely in Chess960 mode. The new-game
  // dialog already grays out the ECO book toggle when Chess960 is on; this
  // mirror ensures imported Chess960 PGNs (which never set dlgChess960) and
  // any other entry point also keep ECO off. The UI gates in render() check
  // gameVariant==='chess960' for defense in depth, but _ecoEnabled=false
  // here is the primary switch so getECORecommendation() is never even
  // called for Chess960 positions (saves CPU).
  // v1.2.1 round-12 (S2757 false-positive refactor): The original
  // `!(dlgChess960 !== undefined&&dlgChess960)` triggered SonarCloud's
  // '=!' operator typo detector. Rewrite using De Morgan's law for the same
  // semantics: ECO is enabled when dlgChess960 is undefined OR falsy.
  // v1.2.4 round-100 (T-26): cross-module WRITE through the owner's
  //   setter (ui.js setEcoEnabled).
  setEcoEnabled(dlgChess960 === undefined||!dlgChess960);
  // v1.2.3 round-18: The manual clears formerly here (_cachedOriginalPGN,
  //   _setupFEN, _importedStartMoveNum, playerWhite/playerBlack) are covered by
  //   the centralized _resetGameUIState() call below and were removed as
  //   redundant. NOTE: _resetGameUIState() runs LATER in this function (after
  //   the Chess960/ECO init), so any per-game value computed during init must
  //   be captured in a local and assigned AFTER the reset — see
  //   _newGameInitialFEN below.
  // v1.2.3 round-18: Local capture for the Chess960 initial-position FEN
  //   (assigned to _setupFEN after _resetGameUIState(), see below).
  let _newGameInitialFEN=null;
  // v1.0.4 NEW: Chess960 mode handling.
  // - If dlgChess960 is true, build a Chess960 starting position.
  // - If dlgChess960SPID is set (0..959), use it; otherwise pick a random SP-ID.
  // - Tell StockfishNative to enable UCI_Chess960 so castling works correctly.
  // - For Chess960 we skip ECO openings (they assume the standard start position).
  if(dlgChess960 !== undefined&&dlgChess960){
    const spid=(typeof dlgChess960SPID!=='undefined'&&dlgChess960SPID>=0&&dlgChess960SPID<960)?dlgChess960SPID:randomSPID();
    if(typeof setChess960Mode==='function')setChess960Mode(true);
    gameState=initChess960State(spid);
    // Track game variant for PGN export
    if(gameVariant !== undefined)gameVariant='chess960';
    if(typeof gameSPID!=='undefined')gameSPID=spid;
    // v1.0.8 PHASE 24 (bug fix): Store the Chess960 starting FEN so PGN export
    //   emits the correct [FEN] tag. Previously _setupFEN was null for Chess960
    //   games started from the New Game dialog, causing _buildPGNString to
    //   fall back to generateFEN(gameState) (the CURRENT mid-game state),
    //   producing a corrupt [FEN] tag that re-imports to the wrong position.
    // v1.2.3 round-18 (bug fix): Capture into a LOCAL instead of assigning
    //   _setupFEN directly — _resetGameUIState() below centrally nulls
    //   _setupFEN, which silently re-broke this v1.0.8 fix (the FEN tag fell
    //   back to the current mid-game position again). The local is assigned
    //   to _setupFEN AFTER the reset, mirroring the importPGN/_applyImportedFEN
    //   pattern.
    _newGameInitialFEN=generateFEN(gameState);
  }else{
    if(typeof setChess960Mode==='function')setChess960Mode(false);
    gameState=initState();
    if(gameVariant !== undefined)gameVariant=null;
    if(typeof gameSPID!=='undefined')gameSPID=null;
  }
  stateHistory=[{state:cloneS(gameState),selectedSquare:null,legalMvs:[],moveRecords:[],lastMove:null,gameOver:null}];
  moveRecords=[];
  gameOver=null;_gameOverStatusKey=null;
  // If an opening is selected AND we're NOT in Chess960 mode, apply ECO opening moves.
  // (ECO openings assume the standard start position — they don't make sense in Chess960.)
  if(dlgOpeningId&&!(dlgChess960 !== undefined&&dlgChess960)){
    _ensureEcoParsed();
    const pipeIdx=dlgOpeningId.indexOf('|');
    const ecoCode=pipeIdx>=0?dlgOpeningId.substring(0,pipeIdx):dlgOpeningId;
    const ecoName=pipeIdx>=0?dlgOpeningId.substring(pipeIdx+1):'';
    // Find the specific opening variant by code + name
    const opList=ECO_BY_ID[ecoCode];
    if(opList?.length>0){
      let opening=null;
      for(const op of opList){
        if(op.name===ecoName){opening=op;break;}
      }
      // Fallback: if exact name not found, use first variant with that code
      if(!opening)opening=opList[0];
      // Apply all moves from the opening's coordinate array.
      // v1.0.2 NEW FEATURE: ECO openings record every move in their `moves` array,
      // so we auto-fill the in-game moveRecords with proper SAN notation as we
      // replay each move. This means the user sees the full opening sequence in
      // the move history from move #1, with correct PGN numbering — no "..."
      // placeholder is needed even when the opening's last move was Black's.
      // (The black-to-move placeholder only kicks in when NO ECO moves are
      // applied — i.e., for FEN/setup/PGN imports with black to move.)
      const mv=opening.moves;
      for(let i=0;i+3<mv.length;i+=4){
        const from={row:mv[i],col:mv[i+1]};
        const to={row:mv[i+2],col:mv[i+3]};
        const piece=gameState.board[from.row]?gameState.board[from.row][from.col]:null;
        if(piece){
          const moveObj={from:from,to:to,piece:piece};
          // Snapshot state BEFORE the move (matches executeMove's order)
          stateHistory.push({state:cloneS(gameState),selectedSquare:null,legalMvs:[],moveRecords:[...moveRecords],lastMove:lastMove?{...lastMove}:null,gameOver:null});
          // v1.2.3 round-56 (A4): evict index 1, never index 0 — shift() used
          //   to drop the INITIAL position, breaking every stateHistory[0]
          //   consumer (reviewBaseState, chess960 startFEN fallback,
          //   moveRecords[0] placeholder sync). Index-aligned audit: no
          //   consumer indexes stateHistory by ply (all use [0] or tail
          //   push/pop), so evicting index 1 is alignment-safe.
          if(stateHistory.length>200)stateHistory.splice(1,1);
          // Apply the move
          const ns=makeMv(gameState,moveObj);
          const notation=moveAlg(gameState,moveObj,ns);
          const opp=OPP_COLOR[piece.color];
          const ic=inCheck(ns.board,opp,opp==='white'?ns.wk:ns.bk);
          const cast=!!(typeof _castleSide==='function'&&_castleSide(moveObj));
          const epCap=piece.type==='pawn'&&gameState.enPassantTarget&&to.row===gameState.enPassantTarget.row&&to.col===gameState.enPassantTarget.col;
          // Build the move record exactly like executeMove (without the time field
          // since these are pre-played opening moves, not user/AI moves)
          moveRecords.push({
            notation:notation,
            from:posAlg(from),
            to:posAlg(to),
            piece:piece,
            captured:gameState.board[to.row][to.col]||(epCap?gameState.board[piece.color==='white'?to.row+1:to.row-1][to.col]:undefined),
            isCheck:ic,
            isCastling:cast,
            promotion:null,
            time:null
          });
          gameState=ns;
          lastMove={from:{...from},to:{...to}};
        }else{
          console.warn('[startGame] ECO move #'+(i/4+1)+' invalid at',from,'— skipping remaining moves');
          break;
        }
      }
      // v1.2.3 round-56: the comment that was here ("clear the stale
      //   stateHistory[0] entry") described code that no longer exists —
      //   stateHistory[0] IS the initial position and must be preserved
      //   (see the splice(1,1) eviction note above). Nothing to clear.
    }else{
      console.warn('[startGame] ECO code not found:',ecoCode);
    }
  }
  _needNewGameForEngine=true;
  // v1.2.3 round-18: reviewBaseState assignment moved AFTER _resetGameUIState()
  //   below — the reset centrally nulls reviewBaseState (ui.js), so assigning
  //   it here was a dead write (same class of ordering bug as the Chess960
  //   _setupFEN fix in this function).
  // v1.1.1 Phase 61: _resetGameUIState() now clears ALL per-game caches
  //   centrally (including _reviewEvalCache, _pendingEngineSANs/_pendingEnginePVs,
  //   _multiPV*, reviewCritical, _sfEval, _cachedOriginalPGN, playerWhite/
  //   playerBlack, _setupFEN, _importedStartMoveNum, _needNewGameForEngine,
  //   etc). The manual clears that were here are now redundant.
  _resetGameUIState();
  // v1.2.3 round-18 (bug fix): Restore the Chess960 initial-position FEN
  //   captured above — _resetGameUIState() just nulled _setupFEN. Per the PGN
  //   spec, a Chess960 game MUST record [SetUp "1"] + [FEN "<initial pos>"]
  //   so the game can be reconstructed from its true starting position.
  if(_newGameInitialFEN!==null&&typeof _setSetupFEN==='function')_setSetupFEN(_newGameInitialFEN);
  // v1.2.3 round-18: reviewBaseState must reflect THIS game's initial state
  //   (ECO moves included), assigned after the central reset (see above).
  // v1.2.4 round-100 (T-40): the comment above was WRONG — this line ran
  //   AFTER the ECO opening moves had been applied, so it captured the
  //   position AFTER the first ECO ply, while enterReview() derived the
  //   base from stateHistory[0].state (the position BEFORE the first
  //   recorded move). The review builder replays moveRecords on top of the
  //   base, so the base must be the position BEFORE moveRecords[0] —
  //   otherwise the ECO moves were applied twice. Both sites now use the
  //   single source of truth _deriveReviewBaseState() (ui.js).
  // v1.2.4 round-104 (T-11): routed through the accessor (S2703).
  setReviewBaseState((typeof _deriveReviewBaseState==='function')?_deriveReviewBaseState():cloneS(gameState));
  _resetEvalState();
  // v1.0.4 EXPANSION (this round): Initialize the game clocks based on dlgTimeControl.
  // If type === 'off', gameClocks remains null and PGN export will use [%emt] (elapsed
  // move time). Otherwise, both clocks start at baseSec and tick down on each move.
  initGameClocks();
  // v1.0.2 FIX: Black-to-move opening move record fix.
  // Only relevant when NO ECO moves were applied — e.g., a free opening with
  // a custom starting FEN that has black to move. When ECO moves ARE applied
  // (the common case), moveRecords already has all moves correctly placed
  // and _prependBlackToMovePlaceholder() is a no-op (moveRecords is non-empty).
  _prependBlackToMovePlaceholder();
  render();
  requestEngineEval();
  if(gameState.currentTurn!==playerColor){
    doAIMove();
  }
}

function initGameClocks(){
  // Stop any existing clock timer
  if(gameClockTimerId){clearInterval(gameClockTimerId);gameClockTimerId=null;}
  gameClockExpired=null;
  if(!dlgTimeControl||dlgTimeControl.type==='off'){
    gameClocks=null;
    return;
  }
  const base=dlgTimeControl.baseSec||300;
  // v1.2.4 round-84 (R77 ROB-08): game-clock timestamps are monotonic
  //   (_monoNow) — see the accessor's rationale in game-logic.js.
  const _initTs=_monoNow();
  gameClocks={
    white:{remainingSec:base,displayRemainingSec:base,lastMoveTimestamp:_initTs},
    black:{remainingSec:base,displayRemainingSec:base,lastMoveTimestamp:_initTs},
    type:dlgTimeControl.type,
    baseSec:base, // v1.0.4 FIX (this round): store baseSec on gameClocks so PGN export can emit the correct [TimeControl] header without relying on dlgTimeControl (which may be stale after import).
    incrementSec:dlgTimeControl.incrementSec||0,
    delaySec:dlgTimeControl.delaySec||0,
    delayUsedSec:0 // v1.2.4 round-122 (R122-05): 本回合已消耗的延迟宽限
  };
  // Start a 200ms-poll timer (the actual deduction happens on each move; the
  // timer is only for refreshing the displayed clock so the user sees the
  // seconds tick down live for the side to move).
  gameClockTimerId=setInterval(_tickGameClock,200);
}

// v1.2.4 round-122 (R122-05): 本回合还剩多少延迟宽限可用。delayUsedSec 记录本回合
//   已经消耗掉的延迟；暂停/恢复、撤销/恢复都不能把同一回合的宽限重新发放一次
//   （F08/F09：每经过一个边界就白送一整份 delaySec）。
function _clockDelayAllowance(){
  if(typeof gameClocks==='undefined'||!gameClocks)return 0;
  if(gameClocks.type!=='bronstein'&&gameClocks.type!=='usdelay')return 0;
  return Math.max(0,(gameClocks.delaySec||0)-(gameClocks.delayUsedSec||0));
}
// 提交一段用时后，把这段用时消耗掉的延迟记进 delayUsedSec。只有暂停提交会用到
// （落子结算后本回合结束，recordMoveEnd 直接把 delayUsedSec 归零）。
function _clockConsumeDelay(elapsedSec){
  if(typeof gameClocks==='undefined'||!gameClocks)return;
  if(gameClocks.type!=='bronstein'&&gameClocks.type!=='usdelay')return;
  const _d=gameClocks.delaySec||0;
  const _allow=Math.max(0,_d-(gameClocks.delayUsedSec||0));
  gameClocks.delayUsedSec=Math.min(_d,(gameClocks.delayUsedSec||0)+Math.min(elapsedSec,_allow));
}

// Tick function: deduct time from the side-to-move's clock based on wall-clock
// elapsed since the last move. This is the source of truth for "time remaining".
// On each tick we also check for flag-fall (remaining <= 0).
function _tickGameClock(){
  if(!gameClocks||gameClockExpired)return;
  // v1.2.4 round-150: a naturally finished game used to leave the interval idling forever
  //   (five early-returns a second); clear it once the game is over.
  if(gameOver){if(typeof gameClockTimerId!=='undefined'&&gameClockTimerId){clearInterval(gameClockTimerId);gameClockTimerId=null;}return;}
  if(setupMode||reviewMode)return;
  // v1.2.4 round-162 (N01): the tick must respect the pause marker (review/setup/draw-claim
  // pauses set window._clockPauseStart). Without this the frozen interval still deducted time.
  if(typeof window!=='undefined'&&window._clockPauseStart!=null)return;
  // v1.2.4 round-87 (T-02, IN-03 Major): the FIDE 9.2 / 9.3 draw-claim
  //   prompt freezes the game while the player decides. _pauseGameClock()
  //   only records the pause marker and rebases on resume — the tick itself
  //   kept running, so the clock of the side to move was still being
  //   deducted and could even fall (flag fall) behind the open prompt.
  //   Gating the tick here makes the prompt window a true freeze.
  if(typeof showDrawClaimPrompt!=='undefined'&&showDrawClaimPrompt)return;
  const color=gameState.currentTurn;
  const clock=gameClocks[color];
  if(!clock)return;
  // v1.2.4 round-84 (R77 ROB-08): monotonic now — a wall-clock jump must
  //   never invent or erase elapsed clock time.
  const now=_monoNow();
  const elapsedMs=now-clock.lastMoveTimestamp;
  const elapsedSec=elapsedMs/1000;
  // For US delay / Bronstein: subtract the delay still available for THIS turn
  let deductSec=elapsedSec;
  if(gameClocks.type==='bronstein'||gameClocks.type==='usdelay'){
    deductSec=Math.max(0,elapsedSec-_clockDelayAllowance());
  }
  // Update the displayed remaining time (NOT the committed remaining; the
  // committed remaining is updated only on each move via recordMoveEnd).
  clock.displayRemainingSec=Math.max(0,clock.remainingSec-deductSec);
  // Check for flag fall
  if(clock.displayRemainingSec<=0&&!gameClockExpired){
    gameClockExpired=color;
    _onGameClockExpired(color);
  }
  // Update the clock display in the header (lightweight DOM update)
  _updateClockDisplay();
}

// v1.2.3 round-48 (BUG-1): clock pause/resume for review & setup modes.
// _tickGameClock early-returns while setupMode||reviewMode (above), but the
// wall clock keeps aging clock.lastMoveTimestamp during the frozen session —
// on exit, the next tick (or recordMoveEnd) used to deduct the ENTIRE frozen
// interval in one lump, often firing a spurious flag fall
// (_onGameClockExpired). The pause marker lives on window (same pattern as
// window._pendingOpenStats in ui.js) to avoid a new top-level let/const in
// the concatenated global scope.
//
// Pairing contract (all entry/exit paths):
//   ENTER: enterReview (ui.js), toggleSetup false→true (ui-interactions.js)
//   EXIT:  exitReview (ui.js), _renderReviewMode invalid-state bailout (ui.js),
//          toggleSetup true→false (covers "Done"/exitSetup too — _exitSetupImpl
//          ends by calling toggleSetup).
//   Game-start paths (new game / quickFreeOpening / FEN/PGN import /
//   setup-complete) funnel through _resetGameUIState, which nulls gameClocks
//   AND clears the pause marker — no resume needed there.

// Record the freeze. No-op when no clock game is active or a side already
// flagged out; keeps the FIRST pause timestamp if already paused (nested
// entry, e.g. setup entered during review, must not extend the freeze).
function _pauseGameClock(){
  if(typeof gameClocks!=='undefined'&&gameClocks&&!gameClockExpired){
    // v1.2.4 round-121 (R121-07): COMMIT the time already spent before the
    //   freeze. Resuming only rebases lastMoveTimestamp, so without this the
    //   next tick recomputed display = remainingSec and REFUNDED everything
    //   spent before the pause — declining a draw claim gave the player back
    //   the whole turn. The deduction uses the same delay-aware formula as
    //   _tickGameClock/recordMoveEnd, so a consumed Bronstein/US-delay is
    //   preserved. A pause is not a move: no Fischer increment is credited.
    // v1.2.4 round-122 (R122-05): 只在「运行 → 暂停」这一次转换提交。嵌套暂停（标记
    //   已存在）不得把冻结期再扣一次；延迟宽限按本回合余额扣，不再重新发放。
    if(typeof window._clockPauseStart==='undefined'||window._clockPauseStart==null){
      const _turn=(typeof gameState!=='undefined'&&gameState)?gameState.currentTurn:null;
      const _c=(_turn==='white'||_turn==='black')?gameClocks[_turn]:null;
      // v1.2.4 round-124 (M05 / B4-01): entering review/setup after the game
      //   ended must not commit the wall-clock time since the last tick —
      //   nothing was ticking, so there is nothing to deduct.
      if(_c&&typeof _c.lastMoveTimestamp==='number'&&typeof _c.remainingSec==='number'
         &&!(typeof gameOver!=='undefined'&&gameOver)){
        const _now=_monoNow();
        const _elapsedSec=Math.max(0,(_now-_c.lastMoveTimestamp)/1000);
        let _deductSec=_elapsedSec;
        if(gameClocks.type==='bronstein'||gameClocks.type==='usdelay'){
          _deductSec=Math.max(0,_elapsedSec-_clockDelayAllowance());
        }
        _clockConsumeDelay(_elapsedSec);
        if(_deductSec>0){
          _c.remainingSec=Math.max(0,_c.remainingSec-_deductSec);
          _c.displayRemainingSec=_c.remainingSec;
        }
        _c.lastMoveTimestamp=_now;
      }
      window._clockPauseStart=_monoNow();
    }
  }
}

// Resume: clear the pause marker and rebase the side-to-move's
// lastMoveTimestamp to now, so the frozen interval is never deducted. Must be
// called BEFORE the tick can run again (i.e., synchronously inside the exit
// path, after gameState is restored). Only the side to move needs the rebase:
// the other side's timestamp is reset by recordMoveEnd when the mover moves.
//
// v1.2.3 round-49 Stage-3 (review-2 P3-1 — verified UI-UNREACHABLE, documented
//   only, NO code change): the pause marker is a single timestamp, not a
//   reference count. In a NESTED pause (setup entered during an active
//   review), _pauseGameClock keeps the FIRST timestamp, but this resume
//   unconditionally clears the marker + rebases on the INNER exit (setup
//   exit). The outer exitReview()'s resume then no-ops (marker already null),
//   and the next tick deducts the inner-exit→outer-exit wall-clock gap in one
//   lump (a spurious flag fall is only possible on a nearly-empty clock).
//   Reachability audit (round-49 Stage-3): the review UI is a fixed
//   inset:0, z-index:200 overlay (index.html.tpl .review-overlay) that fully
//   covers the main header's setup button; the review header (.review-hdr,
//   ui.js _renderReviewMode) has NO setup button; no keyboard binding calls
//   toggleSetup; handleBackPress exits review BEFORE touching setup mode
//   (ui-interactions.js). toggleSetup itself has no reviewMode guard, so the
//   nested sequence is only constructible via console / evaluateJavascript.
//   Conclusion per review-2.md: NOT UI-reachable → document, don't fix. If a
//   future UI path ever nests the pauses, fix by reference-counting the pause
//   or by gating this rebase on `!setupMode && !reviewMode`.
function _resumeGameClock(){
  if(typeof window._clockPauseStart==='undefined'||window._clockPauseStart==null)return;
  window._clockPauseStart=null;
  if(typeof gameClocks!=='undefined'&&gameClocks&&!gameClockExpired&&!gameOver
     &&typeof gameState!=='undefined'&&gameState&&gameClocks[gameState.currentTurn]){
    gameClocks[gameState.currentTurn].lastMoveTimestamp=_monoNow();
  }
}

// Called when a side's clock runs out
function _onGameClockExpired(color){
  if(gameClockTimerId){clearInterval(gameClockTimerId);gameClockTimerId=null;}
  // v1.2.4 round-136: a modal castling choice would hide the result and block the game-over
  //   prompt (the shared dialog is a singleton).
  if(typeof _closeCastleDisambigDialog==='function')_closeCastleDisambigDialog();
  // v1.2.3 round-42 (42-2, P3-14): zero the flagged side's COMMITTED clock.
  //   The tick path only writes displayRemainingSec (:268) — remainingSec is
  //   committed per-move in recordMoveEnd — so after a tick-detected flag fall
  //   the header clock HTML (ui.js render reads gameClocks[c].remainingSec)
  //   kept showing the stale positive value from the last move instead of
  //   0:00. Sync both fields here so the final render shows 0:00.
  if(gameClocks&&gameClocks[color]){
    gameClocks[color].remainingSec=0;
    gameClocks[color].displayRemainingSec=0;
  }
  // v1.0.4 Rev35 FIX (CRITICAL): Stop the engine IMMEDIATELY when the clock
  // expires. Previously, the engine continued searching after flag-fall
  // because no "stop" command was sent. The engine's internal wtime-based
  // time management may not align perfectly with the GUI's wall-clock
  // deduction (especially under HyperOS 3's aggressive CPU throttling),
  // causing the engine to search far past the 0-second mark. This made
  // timed games feel "broken" — the engine kept thinking after time was up.
  // Now we send a hard "stop" via _engineStopHard() so the engine returns
  // bestmove immediately and the game-over overlay shows promptly.
  // v1.2.3 round-36 (dedup): replaced inline engineStop+fallback with
  //   the canonical _engineStopHard() helper from ai-bridge.js.
  try{
    if(typeof AndroidBridge!=='undefined'&&typeof AndroidBridge.isEngineReady==='function'&&AndroidBridge.isEngineReady()){
      _engineStopHard();
    }
  }catch(e){console.warn('engineStop on clock expiry failed:',e);}
  // v1.2.4 round-159 (N50): LOCAL AI-thinking cleanup — must run even when the bridge call
  //   above throws, otherwise the terminal position stays stuck on "thinking".
  isAIThinking=false;
  if(typeof _aiBarInfo!=='undefined')_aiBarInfo='';
  if(typeof _aiSafetyTimerId!=='undefined'&&_aiSafetyTimerId){clearTimeout(_aiSafetyTimerId);_aiSafetyTimerId=null;}
  // v1.2.4 round-136 + round-155 (N32): the go-ack watchdog must not re-dispatch a search for a
  //   game that just ended on time. LOCAL cleanup, outside the try so a failed bridge call cannot skip it.
  if(typeof _clearGoAckWatchdog==='function')_clearGoAckWatchdog();
  // v1.2.4 round-168 (B02): invalidate the engine request epoch for this finished game.
  //   A late go-WRITE-failure receipt from the stopped search carries the old request
  //   id and is ignored by onEngineGoFailed() (requestId !== _aiMoveRequestId), so the
  //   terminal prompt is never rewritten as "retrying/cancelled". Same LOCAL cleanup
  //   placement as above: outside the bridge try, so a failed engine stop cannot skip it.
  if(typeof _invalidateAiRequest==='function')_invalidateAiRequest('clock-expired',false);
  // v1.2.4 round-152 (R16) + round-154 (N55): clear hint state too — otherwise the 30s hint
  //   safety timer restarts the engine on a game that already ended. This is LOCAL cleanup,
  //   so it must stay outside the bridge try/catch: a failed engine stop skips the try body.
  if(typeof isHintLoading!=='undefined')isHintLoading=false;
  if(typeof _hintBarInfo!=='undefined')_hintBarInfo='';
  if(typeof _hintSafetyTimerId!=='undefined'&&_hintSafetyTimerId){clearTimeout(_hintSafetyTimerId);_hintSafetyTimerId=null;}
  if(typeof window!=='undefined'&&window._hintDispatchTimer){clearTimeout(window._hintDispatchTimer);window._hintDispatchTimer=0;}
  // Game over: the OTHER side wins by time — UNLESS the OTHER side has
  //   insufficient material to checkmate (FIDE 6.9). In that case the game
  //   is drawn, not won. v1.2.3 round-25 introduced this check but used the
  //   symmetric isDeadPosition() (FIDE 5.2.2 — both sides lack material),
  //   which misses the asymmetric case (winner has only K, K+N, or K+B →
  //   cannot mate the loser even with cooperative play; K+N+N is NOT in this
  //   list — v1.2.3 round-40 removed the KNN exemption per strict FIDE 6.9,
  //   since K+N+N can deliver mate with the loser's help). v1.2.3 round-29
  //   (PR52) replaces it
  //   with winnerLacksMatingMaterial(state, winner) which checks the
  //   WINNER's mating ability specifically. We still fall back to
  //   isDeadPosition for the symmetric case (e.g. K vs K) so the existing
  //   FIDE 5.2.2 path stays intact.
  const winner=color==='white'?'black':'white';
  let _isDrawByInsufficientMaterial=false;
  try{
    if(gameState){
      // FIDE 6.9: if the WINNER cannot checkmate the LOSER by any series of
      //   legal moves, the game is drawn (not won on time).
      // v1.2.3 round-47 (S1871): both branches set the same flag, so the two
      //   checks are merged into one condition — FIDE 6.9 (the WINNER lacks
      //   mating material) plus the FIDE 5.2.2 fallback (the whole position
      //   is dead; subsumes K vs K and the rare mutual case).
      if((typeof winnerLacksMatingMaterial==='function'
         && winnerLacksMatingMaterial(gameState,winner))
         ||(typeof isDeadPosition==='function'&&isDeadPosition(gameState))){
        _isDrawByInsufficientMaterial=true;
      }
    }
  }catch(e){console.warn('insufficient-material check on timeout failed:',e);}
  // v1.2.3 round-40 (FIDE 6.9): restore the round-25 contract — the draw
  //   path keeps _gameOverStatusKey='timeout' with _timeoutWinnerColor=null
  //   (instead of 'draw_insufficient'), so the null-winner branches in
  //   ai-bridge.js (PGN Termination / annotation text) and ui.js
  //   (_gameOverStrFromStatus/formatEval) are reachable again and the whole
  //   pipeline reports a timeout-draw consistently.
  // v1.2.3 round-42 (42-1): banner wording finalized in game-logic.js
  //   (key 'pgn_timeout_draw_insufficient') to strict FIDE 6.9 semantics —
  //   no possible legal mating sequence → draw.
  // v1.2.4 round-108 (B-01): drop the promotion selector on timeout too — it
  //   otherwise stays clickable above .gover (z-index 110 vs 20) and its buttons
  //   call doPromotion() -> executeMove() on a finished game.
  setPendingPromotion(null);
  // v1.2.4 round-152 (S05): deduplicate shared assignments.
  if(typeof _timeoutWinnerColor!=='undefined')_timeoutWinnerColor=_isDrawByInsufficientMaterial?null:winner;
  _gameOverStatusKey='timeout';
  gameOver=_gameOverStrFromStatus('timeout');
  render();
}

// Called by executeMove() right AFTER applying a move: commits the elapsed time
// deduction to the moving side's clock, applies increment for Fischer, and
// resets the timestamp for the next side.
function recordMoveEnd(color){
  if(!gameClocks||gameClockExpired)return;
  const clock=gameClocks[color];
  if(!clock)return;
  // v1.2.4 round-84 (R77 ROB-08): monotonic now — flag-fall and per-move
  //   deductions are computed from the same clock that armed them.
  const now=_monoNow();
  const elapsedSec=(now-clock.lastMoveTimestamp)/1000;
  let deductSec=elapsedSec;
  if(gameClocks.type==='bronstein'||gameClocks.type==='usdelay'){
    deductSec=Math.max(0,elapsedSec-_clockDelayAllowance());
  }
  clock.remainingSec=Math.max(0,clock.remainingSec-deductSec);
  // v1.2.4 round-122 (R122-05): 本回合结束，下一回合重新获得完整延迟宽限
  gameClocks.delayUsedSec=0;
  // v1.2.3 round-23 (Q2 fix): detect flag fall BEFORE applying Fischer
  //   increment. Previously the increment was applied immediately after the
  //   deduction, so a player who moved at the exact moment of flag fall
  //   would have their clock bumped from 0 to incrementSec and the timeout
  //   would never fire. Now: if remaining <= 0 after deduction, fire expiry
  //   and return WITHOUT applying the increment. Only when time remains do
  //   we add the Fischer bonus.
  if(clock.remainingSec<=0){
    clock.displayRemainingSec=0;
    clock.lastMoveTimestamp=now;
    const _other=color==='white'?'black':'white';
    if(gameClocks[_other])gameClocks[_other].lastMoveTimestamp=now;
    if(!gameClockExpired){
      gameClockExpired=color;
      _onGameClockExpired(color);
    }
    return;
  }
  // Fischer increment: add AFTER the deduction (only when not expired)
  if(gameClocks.type==='fischer'){
    clock.remainingSec+=gameClocks.incrementSec||0;
  }
  clock.displayRemainingSec=clock.remainingSec;
  clock.lastMoveTimestamp=now;
  // v1.2.4 round-108 (F-02): snapshot the post-move remaining onto the move
  //   record, so the PGN export can emit [%clk] for EVERY move instead of only
  //   the last one. recordMoveEnd() is called by executeMove() right AFTER the
  //   move is applied, so moveRecords' last entry is the move that just
  //   completed. The `!_lastRec.clockSec` guard keeps a second call (e.g. a
  //   re-entrant path) from overwriting the original snapshot.
  //   gameClocks itself only ever holds the CURRENT remaining, which is why the
  //   export previously had nothing to work with for earlier moves.
  try{
    if(typeof moveRecords!=='undefined'&&moveRecords&&moveRecords.length){
      const _lastRec=moveRecords[moveRecords.length-1];
      if(_lastRec&&typeof _lastRec.clockSec!=='number')_lastRec.clockSec=clock.remainingSec;
    }
  }catch(e){/* 时钟快照是导出增强，不应让落子失败 */}
  // Reset the OTHER side's timestamp too (it'll start ticking from now)
  const otherColor=color==='white'?'black':'white';
  if(gameClocks[otherColor])gameClocks[otherColor].lastMoveTimestamp=now;
}

// Format a clock value as M:SS or H:MM:SS
function formatClock(sec){
  if(sec==null||!Number.isFinite(sec))return '--:--';
  const s=Math.max(0,Math.floor(sec));
  const h=Math.floor(s/3600);
  const m=Math.floor((s%3600)/60);
  const ss=s%60;
  // v1.2.3 round-36 (dedup): use _pad2() from pgn-standard.js (loaded
  //   before ui-gameflow.js per build-chess.py MODULES order).
  if(h>0)return h+':'+_pad2(m)+':'+_pad2(ss);
  return m+':'+_pad2(ss);
}

// Lightweight DOM update for clock display (avoid full render() on every tick)
function _updateClockDisplay(){
  if(!gameClocks)return;
  // v1.2.3 round-48 (PERF-4): route the lookups through ui.js's _el() element
  //   cache instead of two getElementById calls per 200ms tick. The cache is
  //   invalidated by _invalidateElCache() on every full render's innerHTML
  //   rebuild (_postRenderFinalize), so element-rebuild staleness is covered;
  //   the lightweight paths (updateAfterMove/_updateChangedSquares) never
  //   rebuild the player bars, so the references stay valid between renders.
  const wEl=_el('clock-white');
  const bEl=_el('clock-black');
  const wRem=gameClocks.white.displayRemainingSec!=null?gameClocks.white.displayRemainingSec:gameClocks.white.remainingSec;
  const bRem=gameClocks.black.displayRemainingSec!=null?gameClocks.black.displayRemainingSec:gameClocks.black.remainingSec;
  if(wEl)wEl.textContent=formatClock(wRem);
  if(bEl)bEl.textContent=formatClock(bRem);
  // Highlight low-time clocks (< 30s)
  if(wEl)wEl.style.color=(wRem<30)?'#e74c3c':'var(--text)';
  if(bEl)bEl.style.color=(bRem<30)?'#e74c3c':'var(--text)';
}

export {startGame,_startGameImpl,initGameClocks,_tickGameClock,_onGameClockExpired,recordMoveEnd,formatClock,_updateClockDisplay,_pauseGameClock,_resumeGameClock};
