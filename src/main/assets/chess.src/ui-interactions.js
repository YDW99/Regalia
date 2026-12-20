// ===================== MODULE: ui-interactions =====================
// Board click handling (sqClick/setupClick & helpers), move execution &
// undo/redo (executeMove/_clearAnimationState/undoMove/redoMove), toolbar
// actions (flipBoard/quickFreeOpening/toggleSound/doPromotion/getHint/
// setDifficultyLevel), setup-mode entry/exit (toggleSetup/exitSetup/
// _exitSetupImpl), PGN-save prompt chain (_withPGNSaveCheck/_savePGNYes/
// _savePGNNo/_savePGNCancel), back-press routing (handleBackPress), import
// wrappers (_doPastePGN/_importFENWithSaveCheck/_importPGNFileWithSaveCheck),
// player rename & stats-import prompt (_renameHumanPlayer/
// _showStatsImportBackPrompt) and resign (_resignGame).
// Depends on: game-logic, ai-bridge, ui (globals).
//
// Copyright (C) 2026 Regalia
//
// UI interaction patterns derived from DroidFish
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

// Regalia Chess — User interactions (ui-interactions.js)

// v1.2.3 round-23 (Q3 fix): clock snapshot helpers for stateHistory/redoStack.
//   gameClocks is a global from ui-gameflow.js (typeof guard follows the
//   round-11 cross-module defensive pattern). Returns a deep-ish copy of the
//   per-side clock state (remainingSec/displayRemainingSec/lastMoveTimestamp
//   + the type/baseSec/increment/delay fields) so undo/redo can restore it
//   exactly. v1.2.3 round-28: added baseSec to the snapshot (was missing —
//   only mattered for PGN [TimeControl] tag which reads gameClocks.baseSec,
//   but restoring it keeps the snapshot complete).
function _snapshotClocks(turnOverride){
  if(typeof gameClocks==='undefined'||!gameClocks)return null;
  // v1.2.4 round-123 (R123-14 / F47): 一次读数算两件事 —— 行棋方的「有效余额」
  //   与本回合「已用宽限」。旧实现用一次新的 _monoNow() 算宽限，却把上一次
  //   tick（200ms 周期）留下的显示值写进快照，恢复时最多多还一个 tick 周期。
  //   v1.2.4 round-122 (R122-05): 快照要带上「本回合至今已消耗的延迟」，**含尚未提交的这一段**。
  //   只记已提交段的话，撤销/恢复后同一回合的宽限会被重新发放，分段落子比连续计时少扣。
  const _now=(typeof _monoNow==='function')?_monoNow():null;
  // 棋钟已暂停：_pauseGameClock 已把暂停前的时间结算进 remainingSec，
  //   冻结期不能按当前时间重算，否则暂停越久快照里的余额越低。
  // v1.2.4 round-124 (M05 / B5-10): a FINISHED game is frozen too — resign and
  //   timeout stop the tick interval without setting _clockPauseStart, so the
  //   snapshot kept recomputing the balance from the last timestamp and
  //   deducted the wall-clock time that passed after the game ended.
  const _paused=(typeof window!=='undefined'&&window._clockPauseStart!=null)
    ||(typeof gameOver!=='undefined'&&!!gameOver);
  // v1.2.4 round-169 (#32): a post-move handoff snapshot is taken while gameState is still the
  //   pre-move state, so the caller passes the side that is to move after the turn change.
  const _turn=(turnOverride==='white'||turnOverride==='black')?turnOverride:((typeof gameState!=='undefined'&&gameState)?gameState.currentTurn:null);
  const _side=(_turn==='white'||_turn==='black')?gameClocks[_turn]:null;
  let _delayUsed=gameClocks.delayUsedSec||0;
  const _delayTotal=(gameClocks.type==='bronstein'||gameClocks.type==='usdelay')?(gameClocks.delaySec||0):0;
  let _effective=null;
  if(_side&&!_paused&&_now!=null&&typeof _side.lastMoveTimestamp==='number'&&typeof _side.remainingSec==='number'){
    const _el=Math.max(0,(_now-_side.lastMoveTimestamp)/1000);
    // 本回合开始时还没用掉的宽限（复用 ui-gameflow.js 的同一口径）
    const _allow=(typeof _clockDelayAllowance==='function')?_clockDelayAllowance():0;
    if(_delayTotal>0){
      _delayUsed=Math.min(_delayTotal,_delayUsed+Math.min(_el,Math.max(0,_delayTotal-_delayUsed)));
    }
    // 有效余额 = 已提交余额 - 本回合实际扣掉的时间（与 _tickGameClock 同一公式）
    _effective=Math.max(0,_side.remainingSec-Math.max(0,_el-_allow));
  }
  const _sideSnap=function(c,isToMove){
    const _eff=(isToMove&&_effective!=null)?_effective:null;
    return {
      remainingSec:_eff!=null?_eff:c.remainingSec,
      displayRemainingSec:_eff!=null?_eff:c.displayRemainingSec,
      lastMoveTimestamp:c.lastMoveTimestamp
    };
  };
  return {
    type:gameClocks.type,
    baseSec:gameClocks.baseSec||0,
    incrementSec:gameClocks.incrementSec||0,
    delaySec:gameClocks.delaySec||0,
    delayUsedSec:_delayUsed,
    white:_sideSnap(gameClocks.white,_turn==='white'),
    black:_sideSnap(gameClocks.black,_turn==='black')
  };
}
// Restore clocks from a snapshot, rebasing lastMoveTimestamp to the monotonic
//   now (_monoNow, v1.2.4 round-84 / R77 ROB-08 — same clock domain as the
//   snapshot's timestamps) so the resumed clock doesn't immediately deduct
//   the elapsed time between snapshot and restore. Also clears
//   gameClockExpired and restarts the tick interval (we clear any prior
//   interval before starting a new one — see the round-29 PR52 fix note
//   inside the function body for why we no longer delegate to
//   initGameClocks).
function _restoreClocks(snap){
  if(!snap){
    // No snapshot (pre-round-23 history entry or no clock game) — leave
    // gameClocks untouched.
    return;
  }
  if(typeof gameClocks==='undefined'||!gameClocks){
    // Clocks were torn down (e.g. between games); don't reinitialize.
    return;
  }
  // v1.2.4 round-136: a restored live clock must not inherit the pause marker a timeout judged
  //   before a claim left behind — the next _pauseGameClock() would skip the settlement.
  // v1.2.4 round-176 (PR #82 redo claim-prompt follow-up): a redo landing on a claimable position
  //   runs _applyGameOver() BEFORE _restoreClocks(), and that opens the draw-claim prompt and
  //   freezes the clock. Clearing that freeze here charged the prompt wait to the player on
  //   decline (and could flag-fall). Keep the pause marker while the prompt is still open; the
  //   tick interval keeps running because _tickGameClock early-returns on the marker and on
  //   showDrawClaimPrompt — stopping it left the clock dead after a decline (round-177).
  //   Normal undo/redo without a prompt keeps the round-136 reset.
  //   NOTE: `showDrawClaimPrompt` is NOT a local/parameter of this function — it is the
  //   module-level `let` declared in ui.js. All chess.src/*.js files are inlined into ONE
  //   <script> block by build-chess.py, so that binding is visible here at runtime; the
  //   typeof guard keeps this safe if the modules are ever loaded separately.
  const _claimPauseLive=(typeof showDrawClaimPrompt!=='undefined'&&!!showDrawClaimPrompt);
  if(typeof window!=='undefined'&&!_claimPauseLive)window._clockPauseStart=null;
  const now=_monoNow();
  gameClocks.type=snap.type;
  if(snap.baseSec!==undefined)gameClocks.baseSec=snap.baseSec;
  gameClocks.incrementSec=snap.incrementSec||0;
  gameClocks.delaySec=snap.delaySec||0;
  gameClocks.delayUsedSec=snap.delayUsedSec||0; // v1.2.4 round-122 (R122-05): 撤销/重做不得重新发放本回合延迟
  gameClocks.white.remainingSec=snap.white.remainingSec;
  gameClocks.white.displayRemainingSec=snap.white.displayRemainingSec;
  gameClocks.white.lastMoveTimestamp=now;
  gameClocks.black.remainingSec=snap.black.remainingSec;
  gameClocks.black.displayRemainingSec=snap.black.displayRemainingSec;
  gameClocks.black.lastMoveTimestamp=now;
  // v1.2.4 round-120 (R120-12): remainingSec is the value COMMITTED at the
  //   start of the turn (recordMoveEnd commits it on a move) while
  //   displayRemainingSec is the LIVE value _tickGameClock derives as
  //   remainingSec - elapsed. Rebasing lastMoveTimestamp to now therefore made
  //   the first tick recompute display = remainingSec and jump the clock BACK
  //   to the turn-start value — the side to move got back everything it had
  //   already spent. Commit the live value as the new baseline for the side to
  //   move so it keeps counting down from where it actually was; the other side
  //   is not ticking, so its committed value is already its live value.
  const _toMove=(typeof gameState!=='undefined'&&gameState)?gameState.currentTurn:null;
  if((_toMove==='white'||_toMove==='black')&&gameClocks[_toMove]){
    const _c=gameClocks[_toMove];
    const _live=(_c.displayRemainingSec!=null&&Number.isFinite(_c.displayRemainingSec))
      ?Math.min(_c.remainingSec,_c.displayRemainingSec)
      :_c.remainingSec;
    if(Number.isFinite(_live))_c.remainingSec=_live;
  }
  // Clear any prior timeout state so the resumed clock can tick afresh.
  if(typeof gameClockExpired!=='undefined')gameClockExpired=null;
  // Restart the tick interval if the clock UI is active (gameClockTimerId
  // is owned by ui-gameflow.js). typeof guard — round-11 cross-module safety.
  // v1.2.3 round-29 (PR52): we used to call initGameClocks() here, but that
  //   rebuilds gameClocks from dlgTimeControl.baseSec — overwriting the
  //   restored remainingSec / displayRemainingSec values from the snapshot.
  //   This broke Undo/Redo clock restoration. Now we only restart the tick
  //   interval (setInterval(_tickGameClock, 200)) without touching the
  //   clock values. Matches initGameClocks's interval setup exactly.
  if(typeof gameClockTimerId!=='undefined'){
    if(gameClockTimerId){clearInterval(gameClockTimerId);gameClockTimerId=null;}
    if(typeof _tickGameClock==='function'&&!gameOver){
      gameClockTimerId=setInterval(_tickGameClock,200);
    }
  }
  if(typeof _updateClockDisplay==='function')_updateClockDisplay();
}

function sqClick(r,c){
if(animationInProgress)return;
// v1.0.5 Round-6 Rev49: if a long-press just fired (toggling stabilization),
// suppress this click so the square doesn't also get selected/deselected.
if(window._suppressNextBoardClick){
  window._suppressNextBoardClick=false;
  return;
}
if(setupMode){setupClick(r,c);return}
const pos={row:r,col:c};const p=gameState.board[r][c];
const _reviewExitWaiting=(typeof window!=='undefined'&&window._reviewExitResumeState!=null&&window._reviewExitResumeState===gameState);
const canMove=!gameOver&&!isAIThinking&&!pendingPromotion&&!reviewMode&&!_reviewExitWaiting&&gameState.currentTurn===playerColor;
// v1.0.6 NEW: King-then-rook castling gesture.
// When the user has selected a king that can castle, the castling-capable
// rooks are visually marked (see _getCastlingRookSquares() below). Clicking
// a marked rook triggers the castling move directly — this is essential for
// Chess960 where some positions can ONLY be castled this way (e.g. when the
// king's destination square is the same as the rook's source square, the
// standard "click the king's destination" gesture is ambiguous).
if(selectedSquare&&canMove){
  const _selPiece=gameState.board[selectedSquare.row]&&gameState.board[selectedSquare.row][selectedSquare.col];
  if(_selPiece?.type==='king'&&_selPiece.color===playerColor){
    // Check if the clicked square is a castling rook for the selected king.
    // v1.2.4 round-124 (N02): the engine already says which legal move this rook
    //   click means — execute THAT entry, never a UI-computed destination.
    const _crEntry=_getCastlingRookForClick(selectedSquare,{row:r,col:c});
    if(_crEntry){
      executeMove(selectedSquare,{row:selectedSquare.row,col:_crEntry.col},null,_crEntry);
      return;
    }
  }
}
// Toggle deselection — clicking the already-selected piece deselects it.
// Previously, clicking the selected piece would re-select it (same legalMvs, same highlight),
// making it impossible to deselect. This was especially problematic after AI hint auto-selection,
// where the user had no way to clear the selection highlight.
if(selectedSquare?.row===r&&selectedSquare.col===c){
  selectedSquare=null;legalMvs=[];legalSet=new Set();
  HapticManager.fire('BUTTON_PRESS');
  // v1.0.8 PHASE 22 supplement: deselect sound (下行短音)
  try{if(typeof playSound==='function')playSound('deselect');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  _updateBoardLightweight();return
}
if(selectedSquare&&canMove){
  const isLegal=legalSet.has(r*8+c);
  if(isLegal){
    const mp=gameState.board[selectedSquare.row][selectedSquare.col];
    if(mp?.type==='pawn'){
      const pr=mp.color==='white'?0:7;
      if(r===pr){pendingPromotion={from:selectedSquare,to:pos,piece:mp};render();return}
    }
    // v1.2.4 round-124 (N02): a king can have TWO legal entries for one target
    //   square (ordinary move + castling destination). Ask, never pick silently.
    const _cands=(legalMvs||[]).filter(function(m){return m&&m.row===r&&m.col===c;});
    if(mp?.type==='king'&&_cands.length>1){_askCastleDisambiguation(selectedSquare,pos,_cands);return}
    executeMove(selectedSquare,pos,null,_cands.length===1?_cands[0]:null);
    return
  }
  // Clicked a non-legal square while a piece is selected.
  // If it's another own piece, switch selection to it (not "simultaneous selection").
  // If it's an empty/opponent square (not a legal move target), deselect the old
  // piece AND select the new square in one step — this shows control info for the
  // clicked square while clearing the old selection highlight.
  if(p?.color===playerColor){
    selectedSquare=pos;legalMvs=legalMoves(gameState,pos);legalSet=new Set(legalMvs.map(m=>m.row*8+m.col));
    HapticManager.fire('PIECE_SELECT');
    // v1.0.8 PHASE 22 supplement: piece-select sound (清脆短音)
    try{if(typeof playSound==='function')playSound('select');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
    _updateBoardLightweight();return
  }
  // Clicked empty/opponent square that's not a legal move → deselect old & select new
  selectedSquare=pos;legalMvs=[];legalSet=new Set();
  HapticManager.fire('BUTTON_PRESS');_updateBoardLightweight();return
}
// No piece currently selected — allow selecting own piece or any square for control info
if(canMove&&p?.color===playerColor){selectedSquare=pos;legalMvs=legalMoves(gameState,pos);legalSet=new Set(legalMvs.map(m=>m.row*8+m.col));HapticManager.fire('PIECE_SELECT');
  // v1.0.8 PHASE 22 supplement: piece-select sound (清脆短音)
  try{if(typeof playSound==='function')playSound('select');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  _updateBoardLightweight();return}
// Clicked empty/opponent square with no selection — allow for control info, but prefer deselect
if(selectedSquare){selectedSquare=null;legalMvs=[];legalSet=new Set();HapticManager.fire('BUTTON_PRESS');_updateBoardLightweight();return}
// While moves are blocked (game over, AI thinking, review or the opponent's
// turn), do not leave a selection with an empty legal-move set behind. Such a
// stale selection can intercept the first legal click when play resumes.
if(!canMove){selectedSquare=null;legalMvs=[];legalSet=new Set();_updateBoardLightweight();return}
selectedSquare=pos;legalMvs=[];legalSet=new Set();HapticManager.fire('BUTTON_PRESS');_updateBoardLightweight();return
}

// v1.0.6 NEW: King-then-rook castling gesture helpers.
// When a king is selected and can castle, we identify the rook(s) that
// participate in castling. These rooks are visually marked (golden ring)
// so the user can click them to trigger castling — essential for Chess960
// positions where the king's castling destination is occupied by the rook.
// v1.0.6 CLEANUP: _getCastlingRookSquares() was removed (dead code after
// renderInternal switched to calling _computeCastlingRookSetForSelection
// directly). The .side field it returned was never used by any caller.
/**
 * Given a clicked square, returns the LEGAL move entry (the engine's own
 * object, carrying .castle) whose participating rook stands on that square, or
 * null. v1.2.4 round-124 (N02): the caller executes exactly that entry — the UI
 * no longer derives a king destination of its own.
 */
/**
 * v1.2.4 round-124 (N02): one target square, two legal meanings (an ordinary
 * king move and the castling destination). The player chooses; when the engine
 * offers only one meaning the move runs directly.
 */
function _askCastleDisambiguation(from,to,cands){
  const castleEntry=cands.find(function(m){return m&&m.castle;})||null;
  const plainEntry=cands.find(function(m){return !m||!m.castle;})||null;
  if(!castleEntry||!plainEntry||typeof _r94ShowDialog!=='function'){
    executeMove(from,to,null,cands[0]||null);
    return;
  }
  const _node=_r94ShowDialog({
    titleKey:'castle_ambiguity_title',
    msgKey:'castle_ambiguity_msg',
    buttons:[
      {key:'castle_ambiguity_plain',primary:true,action:function(){executeMove(from,to,null,plainEntry);}},
      {key:'castle_ambiguity_castle',action:function(){executeMove(from,to,null,castleEntry);}},
      {key:'btn_cancel',wide:true}
    ]
  });
  window._castleDisambigNode=_node;
  // v1.2.4 round-179 (B-01 / #7): _r94ShowDialog returns null when another
  //   modal is already open (singleton). Silently continuing dropped the
  //   user's click, and auto-playing either candidate would choose for them.
  //   Tell the user to close the current dialog and let them retry.
  if(!_node){
    try{showToast(T('dialog_close_first'));}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  }
}
// v1.2.4 round-136: a clock timeout must not leave the modal castling choice covering the result —
//   _r94ShowDialog is a singleton, so a later dialog (the game-over prompt) could not open either.
function _closeCastleDisambigDialog(){
  const _n=(typeof window!=='undefined')?window._castleDisambigNode:null;
  if(!_n)return;
  window._castleDisambigNode=null;
  if(typeof _r94ForceRemoveDialog==='function')_r94ForceRemoveDialog(_n);
}

/**
 * v1.2.4 round-124 (P14): the setup commit fixed the position; starting a game
 * needs an EXPLICIT time-control choice. Untimed is the default and the previous
 * game's dlgTimeControl is never inherited.
 */
function _askSetupGameStart(){
  if(typeof document==='undefined'||!document.body||typeof document.createElement!=='function')return;
  // v1.2.4 round-163 (C1-3): cancel keeps the user's in-progress time-control choice,
  //   so only seed the default when there is no preserved config. Confirming clears it.
  if(!window._setupStartCfg||typeof window._setupStartCfg!=='object'){
    window._setupStartCfg={type:'off',baseSec:300,incrementSec:0,delaySec:0};
    // v1.2.4 round-139b: the base field keeps its OWN edit draft (see _refreshSetupStartFields).
    window._setupStartBaseDraft=null;
    window._setupStartIncDraft=null;window._setupStartDelayDraft=null;
  }
  const ov=document.createElement('div');ov.className='dov app-modal';
  ov.setAttribute('role','dialog');ov.setAttribute('aria-modal','true');ov.setAttribute('aria-label',T('setup_start_title'));
  const dlg=document.createElement('div');dlg.className='dlg';dlg.style.maxWidth='380px';
  const types=[['off','time_control_off'],['sudden','time_control_sudden'],['fischer','time_control_fischer'],['bronstein','time_control_bronstein'],['usdelay','time_control_usdelay']];
  let html='<h2 style="color:var(--accent2,#ffd700);margin-bottom:12px;font-size:1.05rem">'+T('setup_start_title')+'</h2>'
    +'<div style="font-size:.88rem;color:var(--text,#f5e6c8);line-height:1.6;margin-bottom:14px">'+T('setup_start_msg')+'</div>'
    // v1.2.4 round-124 (B10-06): the selector gets a visible label associated by id.
    +'<label for="setupStartType" style="display:block;font-size:.78rem;color:var(--muted);margin-bottom:4px">'+T('time_control_type')+'</label>'
    +'<select id="setupStartType" style="width:100%;padding:8px 12px;border-radius:10px;border:1px solid var(--border);background:var(--card);color:var(--text);font-size:.85rem;margin-bottom:10px" onchange="window._setupStartCfg.type=this.value;_refreshSetupStartFields()">';
  for(const pair of types){html+='<option value="'+pair[0]+'"'+(pair[0]===window._setupStartCfg.type?' selected':'')+'>'+T(pair[1])+'</option>';}
  html+='</select><div id="setupStartFields"></div>'
    +'<div class="dlg-btns" style="display:flex;gap:6px;flex-wrap:wrap"><button type="button" class="btn btn-s" style="flex:1 1 auto;justify-content:center;margin-top:4px" onclick="_cancelSetupGameStart()">'+T('btn_cancel')+'</button><button type="button" class="btn btn-p" style="flex:1 1 auto;justify-content:center;margin-top:4px" onclick="_confirmSetupGameStart()">'+T('setup_start_begin')+'</button></div>';
  dlg.innerHTML=html;ov.appendChild(dlg);
  // v1.2.4 round-162 (B1): the player can now back out of the start dialog and
  //   stay in setup mode. Backdrop click and Escape both cancel.
  ov.addEventListener('click',function(e){if(e.target===ov)_cancelSetupGameStart();});
  _openModal(ov,dlg,function(){_cancelSetupGameStart();});
  window._setupStartOverlay=ov;
  _refreshSetupStartFields();
}
// v1.2.4 round-162 (B1): cancel the setup-start dialog WITHOUT leaving setup mode.
// Keeps setupMode and _setupFEN so the board stays in the editor.
function _cancelSetupGameStart(){
  const ov=(typeof window!=='undefined')?window._setupStartOverlay:null;
  // v1.2.4 round-164: render() below replaces the setup panel button that opened this
  //   dialog; remember the modal's return-focus selector before closing and restore it
  //   on the NEW node (the same pattern as _showSetupModifiedDialog).
  const _reopenSel=(ov&&typeof _appModalStates!=='undefined'&&_appModalStates.get(ov))
    ?_appModalStates.get(ov).previousSelector:null;
  if(ov){
    if(typeof _closeModal==='function')_closeModal(ov);
    else if(ov.parentNode)ov.parentNode.removeChild(ov);
  }
  if(typeof window!=='undefined'){
    window._setupStartOverlay=null;
    // v1.2.4 round-163 (C1-3): keep _setupStartCfg and the field drafts intact so a
    //   cancelled dialog can be reopened with the same time-control selection; setup
    //   mode, the board, pieces and the pending flag are left exactly as they were.
  }
  try{if(typeof render==='function')render();}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  if(_reopenSel&&typeof _restoreFocusBySelector==='function')_restoreFocusBySelector(_reopenSel);
}
// v1.2.4 round-164: drop the setup-start time-control selection and its raw field drafts.
//   Cancel deliberately preserves them within the setup session (C1-3); this helper runs
//   when the session itself ends (commit, reset/import, or leaving setup mode).
function _clearSetupStartDraftState(){
  if(typeof window==='undefined')return;
  window._setupStartCfg=null;
  window._setupStartBaseDraft=null;
  window._setupStartIncDraft=null;
  window._setupStartDelayDraft=null;
}
// v1.2.4 round-139e: the draft read and the listener wiring moved out of
//   _refreshSetupStartFields — the round-139b/139d drafts pushed it past the cognitive
//   complexity budget (Sonar S3776).
function _setupStartDraft(key,fallback){
  return (typeof window!=='undefined'&&window[key]!=null)?window[key]:fallback;
}
function _wireSetupStartDrafts(box){
  for(const _d of [['#setupStartBase','_setupStartBaseDraft'],['#setupStartInc','_setupStartIncDraft'],['#setupStartDelay','_setupStartDelayDraft']]){
    const _el=(box&&typeof box.querySelector==='function')?box.querySelector(_d[0]):null;
    if(_el&&typeof _el.addEventListener==='function'){
      _el.addEventListener('input',function(){if(typeof window!=='undefined')window[_d[1]]=this.value;});
    }
  }
}
function _refreshSetupStartFields(){
  const box=(typeof document!=='undefined')?document.getElementById('setupStartFields'):null;
  const cfg=window._setupStartCfg;if(!box||!cfg)return;
  if(cfg.type==='off'){box.innerHTML='';return;}
  // v1.2.4 round-124 (B8-06 / B10-06): every input has an id its visible label points
  //   at (a screen reader can name the two numbers).
  // v1.2.4 round-137b: the scaled branch must use the DECLARED value — round-137 dropped the clamp
  //   helper but still emitted `k*scale`, so editing the base-time field threw a ReferenceError.
  // v1.2.4 round-137c: editing must be able to CLEAR a field. Refilling it on input glued the next
  //   keystrokes onto the old value (5 → backspace → type 12 = 512 minutes). An empty or out-of-range
  //   field is refused at confirm time instead (time_control_invalid).
  const num=function(id,label,value,min,max,key,scale){return '<div class="portrait-stack" style="display:flex;align-items:center;gap:8px;margin-bottom:8px"><label for="'+id+'" style="font-size:.78rem;color:var(--muted);flex:1">'+label+'</label><input id="'+id+'" type="number" min="'+min+'" max="'+max+'" value="'+value+'" style="width:80px;padding:4px 8px;border-radius:6px;border:1px solid var(--border);background:var(--card);color:var(--text);font-size:.85rem;text-align:center" oninput="const v=this.valueAsNumber;if(Number.isNaN(v)||v<'+min+'||!Number.isInteger(v)||v>'+max+'){return;}window._setupStartCfg.'+key+'='+(scale?('v*'+scale):'v')+';"></div>';};
  // v1.2.4 round-139b: rebuilding from the config alone would silently replace an UNCONFIRMED
  //   entry (empty / out-of-range) with the previous value when the time-control type changes.
  //   The raw text stays in its own draft and is re-displayed; confirm still validates the field.
  let h=num('setupStartBase',T('time_control_base_min'),_setupStartDraft('_setupStartBaseDraft',Math.round(cfg.baseSec/60)),1,600,'baseSec',60);
  if(cfg.type==='fischer')h+=num('setupStartInc',T('time_control_inc_sec'),_setupStartDraft('_setupStartIncDraft',cfg.incrementSec),0,60,'incrementSec',0);
  if(cfg.type==='bronstein'||cfg.type==='usdelay')h+=num('setupStartDelay',T('time_control_delay_sec'),_setupStartDraft('_setupStartDelayDraft',cfg.delaySec),0,60,'delaySec',0);
  box.innerHTML=h;
  _wireSetupStartDrafts(box);
}
function _confirmSetupGameStart(){
  const cfg=window._setupStartCfg;if(!cfg)return;
  // v1.2.4 round-132: the field's oninput handler uses parseInt, which silently truncates
  //   a decimal entry — validate the REAL value here and refuse to start until it is whole.
  // v1.2.4 round-133: the clock config is built from the VALIDATED field values, not from
  //   the parseInt-derived cfg the oninput handler left behind.
  const _readField=function(id,fallback){
    if(typeof document==='undefined')return {present:false,value:fallback};
    const _el=document.getElementById(id);
    if(!_el)return {present:false,value:fallback};
    const _n=(typeof _el.valueAsNumber==='number')?_el.valueAsNumber:Number.parseFloat(_el.value);
    return {present:true,value:_n};
  };
  // v1.2.4 round-134: the range belongs to the SAME parsed value the clock is built from.
  //   The oninput clamp reads parseInt, which turns "1e3" into 1 and leaves the raw text in the
  //   field, so the confirm step used to see 1000 and start a 1000-minute game. Only a value that
  //   came from a real field is range-checked; a field-less type (off) keeps the stored config.
  // v1.2.4 round-164: report a non-integer value and an out-of-range value separately, naming
  //   the offending field's allowed range instead of reusing the generic whole-number message.
  const _fieldSpecs=[
    [_readField('setupStartBase',Math.round(cfg.baseSec/60)),'setupStartBase',1,600,'time_control_base_range'],
    [_readField('setupStartInc',cfg.incrementSec),'setupStartInc',0,60,'time_control_inc_range'],
    [_readField('setupStartDelay',cfg.delaySec),'setupStartDelay',0,60,'time_control_delay_range']
  ];
  if(!_fieldSpecs[0][0].present||!_fieldSpecs[1][0].present||!_fieldSpecs[2][0].present){
    // Field-less time-control types keep their stored defaults; still reject non-integers.
    for(const _sp of _fieldSpecs){
      if(!_sp[0].present&&!Number.isInteger(_sp[0].value)){
        try{showToast(T('time_control_invalid'));}catch(e){console.warn('[UI]',e?.message?e.message:e);}
        return;
      }
    }
  }
  for(const _sp of _fieldSpecs){
    const _info=_sp[0];
    if(!_info.present)continue;
    const _badInt=!Number.isFinite(_info.value)||!Number.isInteger(_info.value);
    const _badRange=!_badInt&&(_info.value<_sp[2]||_info.value>_sp[3]);
    if(_badInt||_badRange){
      try{showToast(T(_badInt?'time_control_invalid':_sp[4]));}catch(e){console.warn('[UI]',e?.message?e.message:e);}
      try{if(typeof document!=='undefined')document.getElementById(_sp[1]).focus();}catch(e){}
      return;
    }
  }
  const _baseMin=_fieldSpecs[0][0].value;
  const _incSec=_fieldSpecs[1][0].value;
  const _delaySec=_fieldSpecs[2][0].value;
  // v1.2.4 round-163 (C1-3): re-validate the position before committing. An invalid
  //   position stays in setup mode and shows the editor errors (dialog closed).
  setupErrors=validateSetupPosition(gameState);
  if(!Array.isArray(setupErrors))setupErrors=[];
  if(setupErrors.length>0){
    try{showToast(T('setup_error_title'));}catch(e){}
    _cancelSetupGameStart();
    return;
  }
  const ov=window._setupStartOverlay;
  if(ov&&typeof _closeModal==='function')_closeModal(ov);
  else if(ov&&ov.parentNode)ov.parentNode.removeChild(ov);
  window._setupStartOverlay=null;
  _clearSetupStartDraftState();
  // v1.2.4 round-163 (C1-3): destructive commit + toggleSetup now happen only here,
  // after both the time fields and the position validated.
  _commitSetupGameStart({type:cfg.type,baseSec:_baseMin*60,incrementSec:_incSec,delaySec:_delaySec});
}

function _getCastlingRookForClick(kingPos,clickedPos){
  if(!kingPos||!clickedPos||!gameState||!gameState.board)return null;
  try{
  const _p=gameState.board[kingPos.row]&&gameState.board[kingPos.row][kingPos.col];
  if(!_p||_p.type!=='king'||_p.color!==playerColor)return null;
  const _moves=legalMvs||[];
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
      if(rookCol>=0&&clickedPos.row===kingPos.row&&clickedPos.col===rookCol){
        return m;
      }
    }
  }
  return null;
  }catch(e){return null;}
}

function executeMove(from,to,promotion,interp){
try{
// Terminal state is the FIRST gate at the single move funnel. A late engine
// bestmove must not create a promotion overlay (or touch ponder state) after
// the game has already ended.
if(gameOver){console.warn('[executeMove] rejected: the game is already over');return false;}
// v1.2.4 round-164: while exitReview(true) waits for an import to settle, the old game
//   is paused and must not accept a move (which would otherwise mutate the board and
//   race the import rollback). The AI dispatch path already has the same guard.
if(typeof window!=='undefined'&&window._reviewExitResumeState!=null&&window._reviewExitResumeState===gameState){
  console.warn('[executeMove] rejected: review exit import is still settling');
  return false;
}
// v1.2.4 round-120 (R120-09): FIDE 9.3.1 — the side to move may claim the
//   fifty-move draw before playing the move that completes the 50 moves. The
//   gate runs before any side effect of this call (ponder handling, promotion
//   overlay, state mutation), so a raised prompt leaves the game exactly as it
//   was; declining consumes the click and the player may play again.
if(typeof _offerPreMoveDrawClaim==='function'&&_offerPreMoveDrawClaim(from,to,promotion))return false;
// Handle Ponder mode — if engine is pondering, check if the move matches the ponder move
if(typeof AndroidBridge!=='undefined'&&typeof AndroidBridge.isEngineReady==='function'&&AndroidBridge.isEngineReady()&&typeof AndroidBridge.isPondering==='function'){
  if(AndroidBridge.isPondering()){
    // v1.0.2 CRITICAL FIX (audit): getLastPonderMove() is a one-shot read that
    // CLEARS the Java field after returning. onBestMove() already consumed it
    // (ai-bridge.js:778) and stored the value in _lastPonderMoveFromEngine.
    // Re-calling getLastPonderMove() here always returned null → ponderHit()
    // never fired → every player move stopPonder()'d and started a fresh
    // search, defeating the entire ponder optimization.
    // Fix: use the JS-side cached value (_lastPonderMoveFromEngine) instead.
    const ponderMove=(typeof _lastPonderMoveFromEngine!=='undefined'&&_lastPonderMoveFromEngine)?_lastPonderMoveFromEngine:null;
    // v1.0.2 FIX: Map promotion piece-type names to UCI letters (q/r/b/n).
    // Previously this appended the full piece name (e.g., "e7e8queen") which
    // never matched the engine's UCI ponder move (e.g., "e7e8q"), so ponderHit
    // never fired for any promotion move — every promotion fell back to
    // stopPonder() + a fresh search, defeating the ponder optimization.
    const promoChar=promotion?{queen:'q',rook:'r',bishop:'b',knight:'n'}[promotion]||'':'';
    const moveUCI=String.fromCodePoint(97+from.col)+(8-from.row)+String.fromCodePoint(97+to.col)+(8-to.row)+promoChar;
    if(ponderMove&&ponderMove===moveUCI){
      // Player played the expected move — hit ponder and continue analysis
      AndroidBridge.ponderHit();
    }else{
      // Player played a different move — stop pondering
      AndroidBridge.stopPonder();
    }
  }
}
// Clear stale ponder info — player's move invalidates previous ponder data
// FIX: Also update DOM immediately to prevent stale ponder info from lingering
// in #ai-ponder-info until the next render() call
// Increment _ponderGen to invalidate any in-flight onPonderProgress() callbacks
_ponderGen++;_ponderBarInfo='';_ponderMoveSAN='';_pendingPonderMoveUCI=null;
if(typeof _updateAIThinkDisplay==='function')_updateAIThinkDisplay();
// Clear Stockfish bridge emergency timer (move is being executed)
const piece=gameState.board[from.row][from.col];
if(piece?.type==='pawn'&&!promotion){
const pr=piece.color==='white'?0:7;
if(to.row===pr){pendingPromotion={from,to,piece};render();return false}
}
if(!piece)return false;
// v1.2.4 round-108 (B-01): game-over guard at the single move funnel.
//   The two checks below (turn ownership, legal-move membership) do NOT catch
//   this: a finished game does not change gameState.currentTurn and does not
//   make moves illegal, so both still pass. Three reachable paths got here with
//   gameOver already set:
//   1. The promotion selector outlives a draw claim — halfMoveClock=100, pick a
//      pawn, click the 8th rank, then accept the draw: pendingPromotion stays
//      true and .prom-dov (z-index 110) sits ABOVE .gover (20), so the buttons
//      stay clickable and doPromotion() calls executeMove directly.
//   2. The promotion selector outlives a clock timeout.
//   3. A LATE bestmove callback (round-84 BUG-01 documented exactly this window)
//      whose move is legal and matches the side to move reaches the promotion
//      branch INSIDE executeMove, which SETS pendingPromotion itself — so this
//      path opens the selector with no user action at all.
//   Each one appended a move after the game ended, corrupting moveRecords and
//   the exported PGN while gameOver still read "draw"/"timeout".
//   Reproduced on the real bundle in headless Chromium for paths 1 and 2.
//   The guard itself now runs at function entry, BEFORE this promotion branch.
// Defense-in-depth: only pawns can be promoted — discard spurious promotion
// from any source (e.g., corrupted UCI parsing, tablebase, etc.)
if(promotion&&piece.type!=='pawn')promotion=null;
// v1.2.4 round-84 (R77 BUG-02/P1): executeMove is the single funnel for every
//   move-application path (UI click, king-then-rook castling gesture,
//   promotion prompt, AI bestmove, ECO book move, tablebase move). It
//   previously trusted its callers completely: no turn-ownership check, no
//   legality check, no promotion-consistency check. A stale or corrupted
//   source (a late bestmove across a game reset — BUG-01's window — a
//   malformed bridge payload, or a tablebase hit for the wrong position)
//   could push an ILLEGAL move into moveRecords while makeMv() silently
//   no-opped (returning the unchanged state clone), corrupting the PGN, the
//   clock accounting and the game-over detection.
//   Validation runs against the CURRENT gameState via a fresh legalMoves()
//   call — the module-global legalMvs is the UI selection cache and is
//   cleared after every move (see below), so it can never be relied on here.
if(piece.color!==gameState.currentTurn){
  console.warn('[executeMove] rejected: piece color does not match the side to move');
  return false;
}
const _vLegal=legalMoves(gameState,{row:from.row,col:from.col});
let _vHit=null;
// v1.2.4 round-124 (N02): an explicit interpretation (the engine entry the UI
//   chose) must be honoured exactly — a square that is BOTH an ordinary king
//   move and the castling destination has two entries and the first match is
//   not a valid answer for the other meaning.
const _hasInterp=!!interp;
const _wantCastle=interp?(interp.castle||null):null;
for(const _vlm of _vLegal){
  if(_vlm.row!==to.row||_vlm.col!==to.col)continue;
  if((_vlm.promotion||null)!==(promotion||null))continue;
  if(_hasInterp&&(_vlm.castle||null)!==_wantCastle)continue;
  _vHit=_vlm;break;
}
if(!_vHit){
  console.warn('[executeMove] rejected: move not in the legal move list for the current position');
  return false;
}
// Promotion consistency: adopt the legal entry's own promotion field. A
//   legal non-promotion target never carries .promotion, so a spurious
//   promotion argument for a non-promotion pawn move (which makeMv would
//   otherwise honor unconditionally — it writes {type:promotion} whenever
//   the field is truthy) is normalized away here.
promotion=_vHit.promotion||null;
stateHistory.push({state:cloneS(gameState),selectedSquare:selectedSquare?{...selectedSquare}:null,legalMvs:[...legalMvs],moveRecords:[...moveRecords],lastMove:lastMove?{...lastMove}:null,gameOver,clocks:_snapshotClocks()});
_redoStack=[];
// v1.2.3 round-56 (A4): splice(1,1) not shift() — see ui-gameflow.js for the
//   full rationale (stateHistory[0] must always remain the initial position).
if(stateHistory.length>200)stateHistory.splice(1,1);
// v1.0.6 FIX: Build mv with the castle flag preserved from legalMvs.
// Without this, makeMv/moveAlg/_castleSide cannot detect Chess960 castling
// where the king moves only 1 column (e.g. f1→g1). We look up the matching
// legal move (same from/to) and copy its castle flag. This is O(n) but n is
// small (max ~27 legal moves for a king) and executeMove is called at most
// once per user interaction.
const mv={from,to,piece,promotion};
if(piece.type==='king'){
  // v1.1.2 PHASE 71 (bug fix): Primary source of the castle flag is now
  // `to.castle` (set by uciToCoords when it rewrites Chess960 castling UCI
  // moves, and by pseudoMoves for user-click castling). This covers AI moves
  // where `legalMvs` is empty (cleared after the player's previous move) —
  // previously the legalMvs lookup failed silently and `mv.castle` was
  // undefined, causing `_castleSide` to fall back to the distance heuristic
  // which rejects 0-distance king moves (king already on g1/c1) → king nulled
  // in `makeMv`. The legalMvs lookup remains as a fallback for the case where
  // `to` is a plain {row,col} object without the castle flag.
  if(to?.castle){
    mv.castle=to.castle;
  }else if(_hasInterp){
    // v1.2.4 round-124 (N02): the chosen interpretation is authoritative — null
    //   means "ordinary king move"; the stale-legalMvs fallback below would
    //   otherwise re-attach the castling flag for the same square.
    mv.castle=_vHit.castle||null;
  }else if(_vHit?.castle){
    // v1.2.4 round-84 (BUG-02 companion): the fresh legal hit carries the
    //   authoritative castle flag for Chess960 — checked BEFORE the stale
    //   UI-selection legalMvs fallback below.
    mv.castle=_vHit.castle;
  }else{
    for(const _lm of (legalMvs||[])){
      if(_lm?.castle&&_lm.row===to.row&&_lm.col===to.col){
        mv.castle=_lm.castle;
        break;
      }
    }
  }
}
const ns=makeMv(gameState,mv);const notation=moveAlg(gameState,mv,ns);
// v1.0.6: Use _castleSide() for Chess960 correctness (king may move 1 col).
const opp=OPP_COLOR[piece.color];const ic=inCheck(ns.board,opp,opp==='white'?ns.wk:ns.bk);const cast=!!(typeof _castleSide==='function'&&_castleSide(mv));
const epCap=piece.type==='pawn'&&gameState.enPassantTarget&&to.row===gameState.enPassantTarget.row&&to.col===gameState.enPassantTarget.col;
// v1.2.4 round-85 review-2 (SonarCloud S3358, PR #64): the remaining inner
//   ternary (the white/black en-passant direction) is extracted too — the
//   en-passant capture square (if any) is resolved from a direction local,
//   then the ordinary capture-or-ep expression is a single ||.
const _epDir=piece.color==='white'?1:-1;
const _epCapSq=epCap?gameState.board[to.row+_epDir][to.col]:undefined;
const _capturedSq=gameState.board[to.row][to.col]||_epCapSq;
// v1.2.4 round-160 (N11): continuing an imported game also drops the terminal record the
//   import left on the old last step — a real eval stays and only loses its gameResult.
const _prevEvalStep=moveRecords.length;
if(typeof window!=='undefined'&&window._importedGameResult&&typeof _reviewEvalCache!=='undefined'&&_reviewEvalCache&&typeof _reviewEvalCache.peek==='function'){
  const _pe=_reviewEvalCache.peek(_prevEvalStep);
  if(_pe&&_pe.kind==='terminal'&&typeof _reviewEvalCache.delete==='function')_reviewEvalCache.delete(_prevEvalStep);
  else if(_pe&&_pe.gameResult&&typeof _reviewEvalCache.set==='function'){const _ne=Object.assign({},_pe);delete _ne.gameResult;_reviewEvalCache.set(_prevEvalStep,_ne);}
}
const _elapsed=((_monoNow()-_turnStartTime)/1000).toFixed(1);moveRecords.push({notation,from:posAlg(from),to:posAlg(to),piece,captured:_capturedSq,isCheck:ic,isCastling:cast,promotion:promotion||null,time:_elapsed});setTurnStartTime(_monoNow());
// v1.2.4 round-159 (N18/N19): continuing an imported game invalidates its imported [Result].
if(typeof window!=='undefined')window._importedGameResult=null;
// v1.0.4 EXPANSION (this round): commit the elapsed time to the moving side's clock.
// This applies Fischer increment / Bronstein-US-delay deduction rules.
if(typeof recordMoveEnd==='function')recordMoveEnd(piece.color);
// v1.2.4 round-167 (K50) / round-169 (#32/#33): the clock state right AFTER this move completed
//   (the turn change) is stored on the record itself. gameState is still the pre-move state here,
//   so the NEW side to move is passed explicitly — otherwise the snapshot recomputes the mover's
//   already-committed clock and reports the wrong side to move. The pre-move undo snapshot pushed
//   into stateHistory above is unchanged.
try{
  if(typeof _snapshotClocks==='function'&&typeof gameClocks!=='undefined'&&gameClocks&&moveRecords.length){
    const _clkRec=moveRecords[moveRecords.length-1];
    const _nextTurn=(typeof OPP_COLOR!=='undefined'&&OPP_COLOR[piece.color])?OPP_COLOR[piece.color]:(piece.color==='white'?'black':'white');
    if(_clkRec&&typeof _clkRec==='object'&&!_clkRec.turnClocks)_clkRec.turnClocks=_snapshotClocks(_nextTurn);
  }
}catch(e){console.warn('[UI]',e?.message?e.message:e);}
// v1.2.4 round-123 (R123-11): 拒绝记录只在本回合有效 —— 落子提交后清空，
//   否则同一局面以后再出现时会被旧记录挡住（函数由 game-logic.js 提供）。
if(typeof clearDrawClaimDeclined==='function')clearDrawClaimDeclined();
// v1.0.4 EXPANSION (this round): compute and cache visual annotations
// ([%csl]/[%cal]) for this move. The cache key is the moveRecords index.
// Selection rules:
//   - Blue arrows: top piece→square control paths (e.g., knight to center)
//   - Red arrow: if this move gives check, the checker → checked king path
//   - Green arrows: the checked king's escape squares
//   - Yellow arrows: if this move threatens the opponent's queen, the mover → queen path
if(typeof _computeAndCacheVisualAnnotations==='function')_computeAndCacheVisualAnnotations(moveRecords.length-1);
// v1.0.8 PHASE 22: Sound dispatch — animateMove now triggers the per-piece
// personified sound (playPawn/playKnight/playBishop/playRook/playQueen/
// playKing), the capture sound (playCapture), and the castle rook-move
// sound (playCastleRookMove) internally via _playPieceSound() /
// _playCastleSound(). So we only handle the SPECIAL cases here that
// animateMove doesn't cover:
//   - promote: playSound('promote')  — promotion arpeggio (animateMove doesn't
//                                       know about promotion; it animates the
//                                       pawn reaching the 8th rank)
//   - check:   playSound('check')    — check alert tone (overlaid on top of
//                                       the piece sound; animateMove plays the
//                                       mover's piece sound, then this adds
//                                       the check alert)
// Haptics for all move types are fired here (animateMove doesn't do haptics).
// v1.0.8 PHASE 26: piece-specific haptics for pawn/queen/king to match the
//   personified animation + sound. Pawn = light quiver (瑟瑟发抖),
//   queen = massive impact (铿锵有声), king = heavy regal (威严庄重).
// Sounds don't cancel — fire both promote+check if both apply.
// Haptics DO cancel (Android vibrator) — fire only one per turn.
if(promotion)playSound('promote');
if(ic)playSound('check');
// Haptics DO cancel (Android vibrator) — fire only one, priority: special > castle > capture > piece.
if(promotion)HapticManager.fire('PROMOTION');
else if(ic)HapticManager.fire('CHECK_ALERT');
else if(cast)HapticManager.fire('CASTLE');
else if(gameState.board[to.row][to.col]||epCap)HapticManager.fire('PIECE_CAPTURE');
else HapticManager.fire(piece.type.toUpperCase()+'_MOVE');
// v1.0.6: Set _lastAnimMv so animateMove can detect castling via _castleSide()
// (needed for Chess960 where the king may move only 1 column when castling).
_lastAnimMv=mv;
animateMove(from,to,SYM[piece.color][piece.type],piece.type,!!(gameState.board[to.row][to.col]||epCap),ic,piece.color);gameState=ns;_cachedStatus=null;_cachedStatusKey='';lastMove={from,to};selectedSquare=null;legalMvs=[];legalSet=new Set();
// v1.0.8 PHASE 24 (bug fix): Immediately mark eval as stale so the eval bar
// shows "分析中" during the 560ms animation window, NOT the pre-move eval.
// Previously only _updateEvalDisplay() was called (which re-renders with the
// STALE eval data); _resetEvalState() was deferred to requestEngineEval()
// inside the setTimeout callback, leaving the bar showing the old eval.
_resetEvalState();
_updateEvalDisplay();

// Heavy computation deferred until after animation completes
// v1.0.2 FIX (audit): Capture gameState.hash BEFORE the timeout — if the user
// undoes/redoes/flips during the 420ms animation window, the stale callback
// would otherwise compute gameStatus() on the OLD state and overwrite the new
// gameOver/_cachedStatus, manifesting as a "ghost" game-over banner.
// Also moved doAIMove() out of the rAF callback into setTimeout(0) so the
// browser can paint the post-move UI before the engine starts computing.
// v1.0.8 PHASE 26: ANIMATION_DEFER_MS=600 matches the v1.0.8 PHASE 26 animation
//   system. The two longest piece animations are King (560ms) and Queen (520ms).
//   Per-piece landing shakes (SHAKE_DURATIONS in game-logic.js, round-58) may
//   outlive this defer (king 680ms) — harmless: the shake plays on .bwrap and
//   a render() here is throttled by the animationInProgress guard anyway.
//   If this fires too early, updateAfterMove() calls render() which gets
//   throttled by the animationInProgress guard, so it is safe — but increasing
//   the delay avoids the unnecessary throttle cycle.
const ANIMATION_DEFER_MS=600;
// v1.0.8 PHASE 49: when prefers-reduced-motion is on, animateMove returns
//   immediately (no WAAPI motion, no shake) — see game-logic.js:1064-1073.
//   The 600ms defer was sized to let the longest animation + shake settle
//   before updateAfterMove fires. With no animation, 600ms is pure latency
//   that delays the AI's reply and the game-over check for no reason.
//   Reduce to 30ms (one frame + tiny buffer) under reduced-motion.
let _deferMs=ANIMATION_DEFER_MS;
try{if(window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches)_deferMs=30;}catch(e){console.warn('[UI]',e?.message??e);}
const _hashAtSched=gameState.hash;
setTimeout(()=>{
try{
if(gameState.hash!==_hashAtSched)return; // stale — abort
const gsr=!setupMode&&gameStatus(gameState);
// v1.2.4 round-87 (T-05): include the move counters — see ui.js.
const _gsKey=(gameState.posKey||gameState.hash)+'|'+gameState.currentTurn+'|'+gameState.halfMoveClock+'|'+(gameState.posCount?(gameState.posCount.get(gameState.posKey)||0):0);_cachedStatus=gsr;_cachedStatusKey=_gsKey;
if(gsr&&!gameOver){
gameOverSoundPlayed=false;_applyGameOver(gsr);
requestAnimationFrame(()=>{updateAfterMove();});
// v1.0.2 NEW FEATURE: After a player move, check if any pending engine PV
// has diverged from the actual game. This must be called AFTER the move is
// pushed to moveRecords (which happens before this setTimeout).
// We call it here (in the deferred callback) because the move record needs
// to be fully populated first.
try{if(typeof _checkPVDivergence==='function')_checkPVDivergence();}catch(e){console.warn('PVDivergence check failed:',e);}
try{if(typeof _checkPVDivergenceSANs==='function')_checkPVDivergenceSANs();}catch(e){console.warn('PVDivergenceSANs check failed:',e);}
// v1.2.4 round-86 (P0-39): do not start the AI move while the draw-claim
  //   prompt is up -- the game is suspended until the player decides.
  if(!gameOver&&!(typeof showDrawClaimPrompt!=='undefined'&&showDrawClaimPrompt)&&gameState.currentTurn!==playerColor){setTimeout(doAIMove,0);}
}
}catch(e){console.error('executeMove deferred callback error:',e)}
},_deferMs);
return true;
}catch(e){console.error('executeMove error:',e);return false;}}

// P3: Common animation cleanup for undo/redo/flip operations
function _clearAnimationState(){
  // v1.0.8 PHASE 23: clear _activeAnimEls and remove any leftover .move-anim
  //   overlay nodes from the DOM. Without this, if the user undoes/flips during
  //   an animation, _reattachActiveAnimations() (called by render) would
  //   re-append the stale overlay to the new DOM, showing a ghost piece.
  //   Also bump _animGen so any in-flight _finishAnim closure self-invalidates.
  animationInProgress=false;
  _activeAnimEls=[];
  ++_animGen;
  try{
    const bwrap=_cachedBwrap||(_cachedBwrap=document.querySelector('.bwrap'));
    if(bwrap){
      const old=bwrap.querySelectorAll('.move-anim');
      for(let i=0;i<old.length;i++)old[i].remove();
    }
  }catch(e){console.warn('[UI]',e?.message?e.message:e);}
  if(_fullRenderTimer){clearTimeout(_fullRenderTimer);_fullRenderTimer=0;}
}

function undoMove(){
if(isAIThinking&&!setupMode)return;
// v1.2.4 round-167 (K36): while exitReview(true) waits for an import to settle, the old game is
//   paused — an undo would mutate the state the import is about to replace or roll back.
//   Same gate as executeMove().
if(typeof window!=='undefined'&&window._reviewExitResumeState!=null&&window._reviewExitResumeState===gameState){
  console.warn('[undoMove] rejected: review exit import is still settling');
  return;
}
// v1.0.2 FIX: When undo is at the end (no more history), give BUTTON_PRESS
// feedback instead of the normal undo (PIECE_SELECT) feedback.
// v1.2.4 round-120 (R120-10): a crash-recovered snapshot without a real
//   stateHistory is restored with ONE synthetic base entry (recoveryBase) that
//   holds the current position and an empty move list. Popping it would leave
//   the board unchanged while deleting every restored move from moveRecords,
//   so it is treated exactly like "nothing to undo". Real entries pushed after
//   the restore stay fully undoable; the guard only fires at the base.
const _undoTail=stateHistory.length?stateHistory[stateHistory.length-1]:null;
if(stateHistory.length<=1||(_undoTail&&_undoTail.recoveryBase===true)){
  HapticManager.fire('BUTTON_PRESS');
  // v1.0.8 PHASE 22 supplement: error sound (nothing to undo)
  try{if(typeof playSound==='function')playSound('error');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  return;
}
// v1.2.4 round-139d: only a REAL undo voids the in-flight request and the pending hint — a
//   no-op undo (empty history or the synthetic recoveryBase) must leave the hint usable.
// v1.2.4 round-84 (R77 BUG-01): undo rewinds the position, so any in-flight
//   engine request for the pre-undo position is void — invalidate the epoch
//   (a bestmove can sit in the Java postJsCallback queue even though the AI
//   is no longer thinking), and retire a pending hint: its result was
//   computed for the pre-undo position and onHintMove's isHintLoading guard
//   would otherwise still accept it as current.
if(typeof _invalidateAiRequest==='function')_invalidateAiRequest('undo');
if(isHintLoading){setHintLoading(false);setHintBarInfo('');setHintText('');}
// v1.2.4 round-139h: a hint whose 10 ms dispatch timer is still pending must be cancelled too,
//   or its callback asks the engine about the post-undo position nobody asked about.
if(typeof window!=='undefined'&&window._hintDispatchTimer){clearTimeout(window._hintDispatchTimer);window._hintDispatchTimer=0;}
// v1.0.8 PHASE 22 supplement: undo sound (逆向回旋音)
try{if(typeof playSound==='function')playSound('undo');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
_cachedStatus=null;_cachedStatusKey='';_updateEvalDisplay(); // _resetEvalState now inside requestEngineEval()
_clearAnimationState();
if(pendingPromotion)pendingPromotion=null;
let steps=0;
// Track the from-position of the most recent PLAYER move being undone.
// v1.0.1 FIX: We must capture `lastMove` BEFORE popping — that's the move actually
// being undone in this iteration. After the pop, gameState is restored to the
// PRE-move state, and the piece that moved is now BACK at lastMove.from.
// (The previous code read `prev.lastMove.from`, which is the move from BEFORE the
// one being undone — that pointed to the wrong square, so auto-select never fired.)
let _playerMoveFrom=null;
let _undonePlayerMove=false;
const _aiOpeningUndo=playerColor==='black'&&moveRecords.length===1&&stateHistory.length===2&&gameState.currentTurn===playerColor;
while(stateHistory.length>1&&steps<3){
// v1.2.4 round-121 (R121-02): the synthetic recovery base must never be popped
//   — not even in a LATER iteration of this loop. The entry guard above only
//   protected the FIRST pop: after undoing the player's own move it can still
//   be the engine's turn, and the loop would continue into the synthetic base
//   and wipe the restored move list.
if(stateHistory[stateHistory.length-1]&&stateHistory[stateHistory.length-1].recoveryBase===true)break;
// Capture the move being undone BEFORE we pop the state history entry.
// After we restore, gameState will be the pre-move state — and the piece
// that was moved will be back at this from-square.
const _undoneMove=lastMove?{from:{row:lastMove.from.row,col:lastMove.from.col},to:{row:lastMove.to.row,col:lastMove.to.col}}:null;
const prev=stateHistory.pop();
// Validate prev before using it — if invalid, push back and stop
if(!prev||!prev.state){
  console.error('undoMove: invalid stateHistory entry, stopping undo');
  // Push back the invalid entry to prevent data loss
  if(prev)stateHistory.push(prev);
  break;
}
// Push current state to redo stack BEFORE restoring (a player move is redoable;
// an AI-only opening move that is popped below must not leave a redo entry).
const _redoSnapshot={state:cloneS(gameState),moveRecords:[...moveRecords],lastMove:lastMove?{...lastMove}:null,clocks:_snapshotClocks()};
gameState=prev.state;
// If the move being undone was a PLAYER move, capture its from-position.
// The piece is now back at that square in the restored gameState.
let _wasPlayerMove=false;
if(_undoneMove?.from){
  const fromRow=_undoneMove.from.row,fromCol=_undoneMove.from.col;
  const pieceAtFrom=gameState.board[fromRow]&&gameState.board[fromRow][fromCol];
  if(pieceAtFrom?.color===playerColor){
    _wasPlayerMove=true;_undonePlayerMove=true;
    _playerMoveFrom={row:fromRow,col:fromCol};
  }
}
if(!_aiOpeningUndo)_redoStack.push(_redoSnapshot);
moveRecords=prev.moveRecords||[];lastMove=prev.lastMove;gameOver=null;_gameOverStatusKey=null;gameOverSoundPlayed=false;
// v1.2.3 round-23 (Q3 fix): restore clocks from snapshot so the clock
//   state stays in sync with the board state after undo.
_restoreClocks(prev.clocks);
steps++;
if(gameState.currentTurn===playerColor)break;
}
// v1.2.4 round-159 (N18/N19): undoing changes the line, so the imported [Result] no longer applies.
if(typeof window!=='undefined'&&steps>0)window._importedGameResult=null;
// v1.2.4 round-123 (R123-11): 撤销后本回合的拒绝记录失效（只在本回合有效）。
if(typeof clearDrawClaimDeclined==='function')clearDrawClaimDeclined();
// v1.0.5 Round-6 Rev64 (2026.6.27): Invalidate cached PGN-related data for the
// undone moves. After undo, moveRecords is shorter; any cache entries keyed by
// move index beyond the new length correspond to moves that no longer exist.
// Without this, the user could undo a move, then re-play a different move at
// the same index, and see stale eval/annotation data from the undone move.
//
// Three caches are invalidated:
//   1. _reviewEvalCache — keyed by reviewStep (0-based since v1.0.8 Phase 15:
//      step 0 = initial position, steps 1..N = positions after each move).
//      Entries with key > moveRecords.length are for undone moves and must
//      be deleted. Step 0 is always retained (initial position doesn't
//      change on undo). This is the "后台实时缓存的PGN" the user referred
//      to — the real-time per-move evaluation cache that backs the
//      review-mode eval bar and the PGN's [%eval ...] annotations.
//   2. _visualAnnotationsCache — keyed by moveIdx (0-based). Entries with
//      key >= moveRecords.length are for undone moves and must be deleted.
//      These back the [%csl]/[%cal] annotations in the PGN.
//   3. _cachedOriginalPGN — if set (from a PGN import), it represents the
//      imported text. After undo, the current game diverges from the import,
//      so we null it to ensure _buildPGNString() (which reads moveRecords)
//      is used for all subsequent PGN operations (stats page, 📚 save, etc.).
//      This was already partially handled by openStatsPage()/_pgnCacheSaveCurrent()
//      which always use _buildPGNString(true), but nulling here is belt-and-
//      suspenders and makes the intent explicit.
//
// Note: _redoStack preserves the undone moves' data so redoMove() can restore
// them. We do NOT clear _redoStack here — that would make undo irreversible.
// If the user redoes, the cache entries will be re-created as needed (eval
// re-requested, annotations re-computed).
if(typeof _invalidateCachesForUndoneMoves==='function'){
  _invalidateCachesForUndoneMoves(moveRecords.length);
}
// v1.2.4 round-108 (C-01): the 43-line "Inline fallback" else-branch that used
//   to sit here is REMOVED. _invalidateCachesForUndoneMoves is a function
//   DECLARATION in ui.js, and build-chess.py concatenates every module into one
//   <script>, so declarations hoist across the whole bundle — the
//   typeof guard was always 'function' and the else branch was 100% unreachable
//   in the shipped bundle. round-100 (T-39) had already recorded that this copy
//   had DRIFTED from the authoritative implementation (it missed the
//   '_initial' sentinel and the reviewCritical recompute) and was hand-fixed
//   back into agreement — i.e. the same logic was maintained twice, which is the
//   drift mechanism itself. A bundle-level load failure would mean no script runs
//   at all, so there is nothing to defend against here.
// After undo, select the piece at the player's original (from) position.
// This is the position the piece was at BEFORE the player moved it, so the user
// can see its legal moves and potentially make a different move.
// v1.0.1: Removed the fallback that selected lastMove.to — that was pointing
// to an AI piece (wrong color), so selection silently failed. Now we only
// select if we successfully tracked a player move's from-square.
if(_playerMoveFrom&&!gameOver){
  const tp=gameState.board[_playerMoveFrom.row]&&gameState.board[_playerMoveFrom.row][_playerMoveFrom.col];
  if(tp?.color===playerColor){
    selectedSquare={row:_playerMoveFrom.row,col:_playerMoveFrom.col};
    legalMvs=legalMoves(gameState,selectedSquare);legalSet=new Set(legalMvs.map(m=>m.row*8+m.col));
    HapticManager.fire('PIECE_SELECT');
  }else{
    selectedSquare=null;legalMvs=[];legalSet=new Set();
  }
}else{
  selectedSquare=null;legalMvs=[];legalSet=new Set();
}
render();requestEngineEval();if(steps>0&&!gameOver&&!setupMode&&gameState.currentTurn!==playerColor){doAIMove();}}

function redoMove(){
if(isAIThinking)return;
// v1.2.4 round-167 (K36): a redo during a settling review-exit import would mutate the paused game.
if(typeof window!=='undefined'&&window._reviewExitResumeState!=null&&window._reviewExitResumeState===gameState){
  console.warn('[redoMove] rejected: review exit import is still settling');
  return;
}
// v1.0.2 FIX: When redo is at the end (empty redo stack), give BUTTON_PRESS
// feedback instead of the normal redo feedback — consistent with undo behavior.
if(_redoStack.length===0){
  HapticManager.fire('BUTTON_PRESS');
  // v1.0.8 PHASE 22 supplement: error sound (nothing to redo)
  try{if(typeof playSound==='function')playSound('error');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  return;
}
// v1.2.4 round-139f: only a REAL redo voids the in-flight request and the pending hint — a
//   no-op redo (empty redo stack) must leave the hint usable.
// v1.2.4 round-84 (R77 BUG-01): redo advances the position from the redo
//   stack — same invalidation contract as undoMove (void in-flight engine
//   requests computed for the pre-redo position, retire a pending hint).
if(typeof _invalidateAiRequest==='function')_invalidateAiRequest('redo');
if(isHintLoading){setHintLoading(false);setHintBarInfo('');setHintText('');}
// v1.2.4 round-139h: a hint whose 10 ms dispatch timer is still pending must be cancelled too,
//   or its callback asks the engine about the post-redo position nobody asked about.
if(typeof window!=='undefined'&&window._hintDispatchTimer){clearTimeout(window._hintDispatchTimer);window._hintDispatchTimer=0;}
// v1.0.8 PHASE 22 supplement: redo sound (正向回旋音)
try{if(typeof playSound==='function')playSound('redo');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
_cachedStatus=null;_cachedStatusKey='';_updateEvalDisplay();
_clearAnimationState();
// Pop from redo stack and restore
const nxt=_redoStack.pop();
// Validate redo entry before using it
if(!nxt||!nxt.state){
  console.error('redoMove: invalid redoStack entry, discarding');
  render();return;
}
// Save current state to history so we can undo again
stateHistory.push({state:cloneS(gameState),moveRecords:[...moveRecords],lastMove:lastMove?{...lastMove}:null,selectedSquare:null,clocks:_snapshotClocks()});
gameState=nxt.state;
// Preserve selectedSquare after redo
if(selectedSquare){
  const sp=gameState.board[selectedSquare.row][selectedSquare.col];
  if(sp?.color===playerColor&&!gameOver){
    legalMvs=legalMoves(gameState,selectedSquare);legalSet=new Set(legalMvs.map(m=>m.row*8+m.col));
  }else{
    selectedSquare=null;legalMvs=[];legalSet=new Set();
  }
}else{legalMvs=[];legalSet=new Set();}
moveRecords=nxt.moveRecords;lastMove=nxt.lastMove;gameOver=null;_gameOverStatusKey=null;gameOverSoundPlayed=false;
// v1.2.4 round-175 (P1-06): redo can land on a terminal position (mate/stalemate/
//   75-move/fivefold). Re-derive gameOver BEFORE _restoreClocks so the finished
//   game does not disappear and its clock interval is not restarted.
try{const _redoSt=gameStatus(gameState);if(_redoSt)_applyGameOver(_redoSt);}catch(e){console.warn('[UI] redo terminal status failed:',e?.message?e.message:e);}
// v1.2.3 round-23 (Q3 fix): restore clocks from snapshot after redo too.
_restoreClocks(nxt.clocks);
// v1.2.4 round-123 (R123-11): 重做后本回合的拒绝记录失效（只在本回合有效）。
if(typeof clearDrawClaimDeclined==='function')clearDrawClaimDeclined();
// v1.0.2 FIX (first-principles): Redo must NOT trigger AI.
// The redo stack contains moves that were ALREADY played (and then undone).
// Each redo pops one entry and restores the corresponding state. Undo always
// runs in pairs (player move + AI reply) so that after undo it's the player's
// turn; therefore redo also runs in pairs (AI reply + player move), so after
// redo it's STILL the player's turn — AI has nothing to do.
// The previous `if(gameState.currentTurn!==playerColor){doAIMove();}` was a
// misfire: in the rare case where the redo stack only had ONE entry (e.g.,
// player undid right after their own move, before AI replied), this would
// trigger a FRESH AI search instead of letting the user redo the AI's
// pre-recorded reply from the stack — corrupting the redo stack and losing
// the original AI move. Removed entirely; requestEngineEval() still refreshes
// the eval bar for the restored position.
render();requestEngineEval();
// v1.0.2: Haptic feedback for successful redo (matching undo's PIECE_SELECT)
HapticManager.fire('PIECE_SELECT');
}


// ==========================================================================
// v1.2.4 round-94: shared bilingual dialog framework.
//   Style is deliberately the SAME as the existing .dov/.dlg/.dlg-btns
//   modals (see _withPGNSaveCheck / stats.html _showStatsImportBackPrompt):
//   z-index 10000, aria-modal, primary/secondary .btn, haptic feedback.
//   EVERY multi-option dialog's BACK key and backdrop click execute the
//   NEGATIVE choice (cancel / discard / later / no flip / do not enable).
// ==========================================================================
// round-114 (R-28): ARIA alone does not make a modal keyboard-accessible.
// Keep focus ownership with each overlay so forced teardown follows the same
// listener cleanup and focus-restoration path as an ordinary dismiss.
const _appModalStates=new WeakMap();
function _appModalFocusables(dlg){
  return Array.from(dlg.querySelectorAll('button:not([disabled]),a[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')).filter(function(el){
    return !el.disabled&&el.getAttribute('aria-hidden')!=='true'&&el.tabIndex!==-1;
  });
}
// v1.2.4 round-123 (R123-16): 焦点恢复必须落在「最后一次重绘之后」—— render()
//   会整体重建 #app，把刚聚焦的节点换掉。render() 可能同步执行，也可能被节流
//   到下一帧，所以连等两帧再定位：第一帧让已排队的重绘落地，第二帧在新 DOM
//   上聚焦。
function _restoreFocusBySelector(selector){
  const _focus=function(){
    // v1.2.4 round-154 (B11): if a modal opened after this close, it already owns the
    //   focus — restoring the old trigger two frames later would steal it back.
    const _ae=document.activeElement;
    if(_ae&&_ae!==document.body&&typeof _ae.closest==='function'&&_ae.closest('.dov'))return false;
    let el=null;
    // v1.2.4 round-180 (B01): _a11yKeyOf() keys -- "id:<id>" or "k:<data-a11y-key>".
    try{
      if(typeof selector==='string'&&selector.indexOf('id:')===0)el=document.getElementById(selector.slice(3));
      else if(typeof selector==='string'&&selector.indexOf('k:')===0){
        const _k=selector.slice(2);const _l=document.querySelectorAll('[data-a11y-key]');
        for(let _i=0;_i<_l.length;_i++){if(_l[_i].getAttribute('data-a11y-key')===_k){el=_l[_i];break;}}
      }else el=document.querySelector(selector);
    }catch(e){return false;}
    if(!el||typeof el.focus!=='function')return false;
    try{el.focus({preventScroll:true});}catch(e){try{el.focus();}catch(_){}}
    return true;
  };
  requestAnimationFrame(function(){requestAnimationFrame(_focus);});
}
function _openModal(overlay,dlg,onEscape){
  if(!overlay||!dlg)return null;
  // v1.2.4 round-123 (R123-16): 记下可重定位的 selector —— 触发控件常被
  //   render() 重建，旧节点断开后只能按 selector 找回新节点（头部「完成」
  //   按钮的 id 由 ui.js 提供）。
  const _prev=document.activeElement;
  // v1.2.4 round-180 (B01): restore by stable key (id: or k:data-a11y-key) so
  //   triggers rebuilt by render() are found again after the modal closes.
  const _prevKey=(typeof _a11yKeyOf==='function')?_a11yKeyOf(_prev):((_prev&&_prev.id)?('id:'+_prev.id):'');
  const state={previousFocus:_prev,previousSelector:_prevKey||null,onEscape:onEscape,keydown:null};
  if(typeof dlg.hasAttribute!=='function'||!dlg.hasAttribute('tabindex'))dlg.setAttribute('tabindex','-1');
  state.keydown=function(e){
    if(_appModalStates.get(overlay)!==state)return;
    if(e.key==='Escape'||e.key==='Esc'){
      e.preventDefault();e.stopPropagation();
      if(typeof state.onEscape==='function')state.onEscape();else _closeModal(overlay);
      return;
    }
    if(e.key!=='Tab')return;
    const items=_appModalFocusables(dlg);
    if(!items.length){e.preventDefault();dlg.focus();return;}
    const first=items[0],last=items[items.length-1],active=document.activeElement;
    if(e.shiftKey&&(active===first||!dlg.contains(active))){e.preventDefault();last.focus();}
    else if(!e.shiftKey&&(active===last||!dlg.contains(active))){e.preventDefault();first.focus();}
  };
  overlay.addEventListener('keydown',state.keydown);
  _appModalStates.set(overlay,state);
  if(!overlay.parentNode)document.body.appendChild(overlay);
  const items=_appModalFocusables(dlg),target=items.length?items[0]:dlg;
  try{target.focus({preventScroll:true});}catch(e){try{target.focus();}catch(_){}}
  return overlay;
}
function _closeModal(overlay){
  if(!overlay)return false;
  const state=_appModalStates.get(overlay);
  if(state){
    try{overlay.removeEventListener('keydown',state.keydown);}catch(e){}
    _appModalStates.delete(overlay);
  }
  const removed=!!overlay.parentNode;
  try{overlay.remove();}catch(e){}
  const previous=state&&state.previousFocus;
  if(previous&&previous.isConnected&&typeof previous.focus==='function'){
    try{previous.focus({preventScroll:true});}catch(e){try{previous.focus();}catch(_){}}
  }else if(state&&state.previousSelector){
    // v1.2.4 round-123 (R123-16): 旧节点已被 render() 换掉 —— 在最后一次
    //   重绘之后按 selector 重新定位并聚焦新节点。
    _restoreFocusBySelector(state.previousSelector);
  }
  return removed;
}

let _r94DialogVisible=false;
let _r94DialogNode=null;
let _r94DialogNegative=null;

function _r94Esc(text){
  return String(text==null?'':text).replace(/[&<>"']/g,function(c){
    return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];
  });
}

/** Dismiss = NEGATIVE choice. Shared by BACK, backdrop and Cancel buttons. */
function _r94DialogDismiss(expectedNode){
  if(!_r94DialogVisible)return;
  if(expectedNode&&_r94DialogNode!==expectedNode)return;
  _r94DialogVisible=false;
  const closingNode=_r94DialogNode;
  if(closingNode)_closeModal(closingNode);
  _r94DialogNode=null;
  const negative=_r94DialogNegative;
  _r94DialogNegative=null;
  if(typeof negative==='function'){
    try{negative();}catch(e){console.warn('[UI] r94 negative action failed:',e?.message?e.message:e);}
  }
}

/**
 * @param {object} opts {titleKey, msgKey|text, negative, buttons[]}
 *   button = {key, primary, wide, action}. `action` runs AFTER the overlay
 *   is removed so it may open a follow-up dialog (_showStatsImportBackPrompt).
 */
// v1.2.4 round-100 (T-37): force-remove the shared dialog overlay
//   WITHOUT running its negative action. The overlay is body-appended
//   (z-index:10000) and therefore survives render()'s innerHTML rebuild —
//   a game-state reset (ui.js _resetGameUIState) would otherwise leave the
//   backdrop masking the new game. This is the same "forced removal"
//   convention the setup-exit / exit-confirm overlays use, and it keeps
//   the overlay's ownership in this module (ui.js only calls this helper).
function _r94ForceRemoveDialog(expectedNode){
  // A caller that owns a dialog may remove ONLY that instance. In particular,
  // a recovery timeout must never delete a newer dialog created by somebody
  // else after the recovery prompt was dismissed.
  if(expectedNode&&_r94DialogNode!==expectedNode)return false;
  const removed=_r94DialogNode;
  _r94DialogVisible=false;
  _r94DialogNegative=null;
  if(removed)_closeModal(removed);
  _r94DialogNode=null;
  return !!removed;
}
function _r94ShowDialog(opts){
  if(_r94DialogVisible){
    // v1.2.4 round-95 (C3): a stale "visible" flag (an older safety-net
    //   removed our node) must not block EVERY later dialog. Recover.
    if(!_r94DialogNode?.parentNode){
      const staleNode=_r94DialogNode;
      _r94DialogVisible=false;
      _r94DialogNode=null;
      _r94DialogNegative=null;
      if(staleNode)_closeModal(staleNode);
    }else return null;            // 真正已有弹窗，防重入
  }
  // Invalidate any pending onSettingsImported safety-net timers: they were
  //   captured under an older generation and must not remove this dialog.
  // round-98 (Sonar #12): call the accessor declared with the binding in
  //   ai-bridge.js instead of a bare write to a name this file never declares.
  if(typeof _bumpSettingsImportGen==='function')_bumpSettingsImportGen();
  _r94DialogVisible=true;
  _r94DialogNegative=(typeof opts.negative==='function')?opts.negative:null;
  const title=T(opts.titleKey);
  const msg=(opts.text!=null)?opts.text:T(opts.msgKey);
  const ov=document.createElement('div');
  ov.className='dov app-modal';
  ov.setAttribute('role','dialog');
  ov.setAttribute('aria-modal','true');
  ov.setAttribute('aria-label',title);
  const dlg=document.createElement('div');
  dlg.className='dlg';
  // v1.2.4 round-123 (R123-17 / F12): 竖屏规则 .dlg:not([style*="max-width"])
  //   把没有内联 max-width 的弹窗拉成通栏全屏；这三个 JS 建的弹窗按 round-114
  //   的约定写成 380px 卡片。
  dlg.style.maxWidth='380px';
  let html='<h2 style="color:var(--accent2,#ffd700);margin-bottom:12px;font-size:1.05rem">'
    +_r94Esc(title)+'</h2>'
    +'<div style="font-size:.88rem;color:var(--text,#f5e6c8);line-height:1.6;margin-bottom:14px">'
    +_r94Esc(msg)+'</div>'
    +'<div class="dlg-btns" style="display:flex;gap:6px;flex-wrap:wrap">';
  const buttons=opts.buttons||[];
  buttons.forEach(function(b,i){
    html+='<button type="button" class="btn '+(b.primary?'btn-p':'btn-s')
      +'" data-r94="'+i+'" style="flex:1 1 '+(b.wide?'100%':'auto')
      +';justify-content:center;margin-top:4px">'+_r94Esc(T(b.key))+'</button>';
  });
  html+='</div>';
  dlg.innerHTML=html;
  ov.appendChild(dlg);
  // Backdrop = negative choice (same handler as BACK).
  ov.addEventListener('click',function(e){if(e.target===ov)_r94DialogDismiss(ov);});
  buttons.forEach(function(b,i){
    const el=dlg.querySelector('[data-r94="'+i+'"]');
    if(!el)return;
    el.addEventListener('click',function(){
      // A detached button from an older dialog cannot close a newer one.
      if(_r94DialogNode!==ov)return;
      try{HapticManager.fire('BUTTON_PRESS');}catch(e){}
      // Clear BEFORE the action: a positive action may open another dialog.
      _r94DialogVisible=false;
      _r94DialogNegative=null;
      _closeModal(ov);
      _r94DialogNode=null;
      if(typeof b.action==='function'){
        try{b.action();}catch(e){console.warn('[UI] r94 button action failed:',e?.message?e.message:e);}
      }
    });
  });
  _r94DialogNode=ov;
  _openModal(ov,dlg,function(){_r94DialogDismiss(ov);});
  return ov;
}

/** P1-17: stats-page PGN did not reach the main page. BACK = Discard. */
function _showStatsPgnHandoffPrompt(pgnText,reqNo){
  const _handoffOv=_r94ShowDialog({
    titleKey:'stats_pgn_handoff_title',
    msgKey:'stats_pgn_handoff_msg',
    negative:null,
    buttons:[
      {key:'btn_retry',primary:true,action:function(){
        if(typeof _showStatsImportBackPrompt==='function'){
          // An explicit retry must re-take the request the handoff already recorded.
          // v1.2.4 round-161 (N20): but ONLY its own request. The direct path records the
          //   newer reqNo it took over; clearing that mark here let this old dialog's retry
          //   re-import its old PGN over the newer game. A later request refuses the retry.
          const _taken=(typeof window!=='undefined')?window._statsImportBackTakenReq:null;
          if(_taken!=null&&reqNo!=null&&_taken>reqNo){
            try{showToast(T('stats_import_back_superseded'),3750);}catch(e){console.warn('[UI]',e?.message?e.message:e);}
            return;
          }
          if(typeof window!=='undefined')window._statsImportBackTakenReq=null;
          _showStatsImportBackPrompt(pgnText,reqNo);
        }
      }},
      {key:'btn_discard',primary:false,action:function(){/* 放弃导入内容 */}}
    ]
  });
  // v1.2.4 round-139g: the fallback owns this request — without recording it, a delayed
  //   receipt lets onResume() dispatch the same request again through the direct path, which
  //   would import it twice or show a second prompt.
  // v1.2.4 round-154 (N56): only a dialog that REALLY opened owns it — a refused handoff
  //   must leave the number free for the direct path, not swallow the import silently.
  if(_handoffOv&&typeof window!=='undefined'&&reqNo!=null)window._statsImportBackTakenReq=reqNo;
  // v1.2.4 round-163 (C1-8): explicit takeover result for the Java receipt protocol.
  return !!_handoffOv;
}

/** P1-18: engine exists but JS bridge is gone. BACK = Later (no retry). */
function _showBridgeUnavailableDialog(){
  _r94ShowDialog({
    titleKey:'bridge_unavailable_title',
    msgKey:'bridge_unavailable_msg',
    negative:null,
    buttons:[
      {key:'btn_retry',primary:true,action:function(){
        try{
          // v1.2.4 round-100 (T-04/T-24): call the dedicated re-arm entry
          //   point. The old code called _attemptEngineInit(), whose
          //   _engineInitAttempted guard made the Retry button a NO-OP after
          //   a successful startup init (the dialog is shown when the engine
          //   RE-CREATION threw, i.e. initEngine() had already succeeded).
          //   The unreachable else-if branch (AndroidBridge.initEngine) was
          //   removed: _attemptEngineInit is a function declaration, so the
          //   'typeof ... === function' test never fell through to it.
          if(typeof _retryEngineInit==='function')_retryEngineInit();
        }catch(e){console.warn('[UI] engine re-init failed:',e?.message?e.message:e);}
      }},
      {key:'btn_later',primary:false,action:function(){/* 消极：不重试 */}}
    ]
  });
}

/** P1-14: single-button detail for a FAILED settings import. BACK = close. */
function _showImportFailureDetail(msg){
  _r94ShowDialog({
    titleKey:'import_failed_title',
    text:msg,
    negative:null,
    buttons:[{key:'btn_cancel',primary:false,action:function(){}}]
  });
}

/** P1-11: enabling autoConfig recomputes live Threads/Hash. BACK = Cancel. */
function _showAutoConfigConfirm(onConfirm){
  _r94ShowDialog({
    titleKey:'autoconfig_overwrite_title',
    msgKey:'autoconfig_overwrite_msg',
    negative:null,
    buttons:[
      {key:'btn_continue',primary:true,action:function(){
        if(typeof onConfirm==='function')onConfirm();
      }},
      {key:'btn_cancel',primary:false,action:function(){/* 不开启 */}}
    ]
  });
}

/** P1-40: three-way flip. BACK = Cancel (no flip at all). */
function _showFlipModeDialog(){
  _r94ShowDialog({
    titleKey:'flip_mode_title',
    msgKey:'flip_mode_msg',
    negative:function(){/* 消极：不翻转 */},
    buttons:[
      {key:'flip_view_only',primary:false,action:function(){_applyFlipViewOnly();}},
      {key:'flip_switch_side',primary:false,action:function(){_applyFlipSwitchSide();}},
      {key:'btn_cancel',primary:false,wide:true,action:function(){}}
    ]
  });
}

function _r94IsFlipped(){
  return (typeof playerColor!=='undefined'&&playerColor==='black')
    !==(typeof boardFlipped!=='undefined'&&boardFlipped);
}

/** Camera only — playerColor (and therefore AI turn / PGN names) is untouched. */
function _applyFlipViewOnly(){
  try{if(typeof playSound==='function')playSound('flip');}catch(e){}
  _clearAnimationState();
  // round-98 (Sonar #14): accessor declared with the binding in game-logic.js.
  if(typeof _flipBoardFlipped==='function')_flipBoardFlipped();
  selectedSquare=null;legalMvs=[];legalSet=new Set();
  _cachedBwrap=null;
  render();
  showToast(_r94IsFlipped()?T('view_black'):T('view_white'));
}

/** Explicit side switch — kept behind the dialog so the consequence is clear. */
function _applyFlipSwitchSide(){
  _clearAnimationState();
  playerColor=OPP_COLOR[playerColor];
  // v1.2.4 round-131: the side really changed, so an in-flight AI request belongs to the
  //   OLD side — invalidate it, stop the engine and drop the safety timer before the new
  //   side dispatches. _applyFlipViewOnly() stays camera-only.
  if(typeof _invalidateAiRequest==='function')_invalidateAiRequest('flip-switch-side');
  try{
    if(typeof _engineStopHard==='function')_engineStopHard();
    else if(typeof AndroidBridge!=='undefined'&&typeof AndroidBridge.engineStop==='function')AndroidBridge.engineStop();
  }catch(e){console.warn('[UI]',e?.message?e.message:e);}
  if(typeof _aiSafetyTimerId!=='undefined'&&_aiSafetyTimerId){clearTimeout(_aiSafetyTimerId);setAiSafetyTimerId(null);}
  isAIThinking=false;
  // v1.2.4 round-136: an invalidated request is not a timeout — the next search must start with
  //   a fresh retry budget, or the third dispatch reports a timeout without dispatching at all.
  setAiRetryCount(0);
  // v1.2.4 round-132: a pending HINT request of the old side is void too — its watchdog
  //   must not restart an engine search and a late onHintMove must be dropped.
  if(typeof _clearHintSafetyTimer==='function')_clearHintSafetyTimer();
  setHintLoading(false);setHintText('');setHintBarInfo('');
  selectedSquare=null;legalMvs=[];legalSet=new Set();
  _cachedBwrap=null;
  render();
  requestEngineEval();
  if(!gameOver&&!setupMode&&!isAIThinking&&gameState.currentTurn!==playerColor){doAIMove();}
  showToast(_r94IsFlipped()?T('view_black'):T('view_white'));
}
// ==========================================================================

// v1.2.4 round-94 (P1-40): 🔃 used to swap playerColor (the human's SIDE),
//   which made the engine immediately play a move the human never asked
//   for and flipped the eval bar / control map / exported PGN names.
//   Now the button opens an explicit mode dialog; BACK = Cancel.
function flipBoard(){
  if(typeof _showFlipModeDialog==='function')_showFlipModeDialog();
}

// === Quick free opening: start new game with current color, no opening ===
function quickFreeOpening(){
  if(isAIThinking)return;
  // v1.0.8 PHASE 7: If in setup mode, exit setup FIRST before starting a new
  // game. Previously, startGame() replaced gameState with initState() but
  // left setupMode=true. When the user then exited setup, exitSetup() ran
  // validateSetupPosition() on the new (standard) gameState which had no
  // setupCastleMarks — causing _validateSetupCastleMarks to reset ALL
  // castlingRights to false, making the 🔁 markers disappear.
  // Fix: clear setupMode and related state BEFORE calling startGame(), so
  // exitSetup() is never called on the new gameState.
  // v1.2.4 round-152 (B04): DO NOT clear setup state here — startGame() calls
  //   _withPGNSaveCheck(_startGameImpl), which shows a save prompt when there
  //   is an existing game. If the user cancels, they should remain in setup mode.
  //   The cleanup is already done inside _startGameImpl (ui-gameflow.js:59-66).
  showNewGameDialog=false;
  dlgPlayerColor=playerColor;
  dlgOpeningId=null;
  dlgBookMoves=useBookMoves;
  // v1.2.3 round-48 (BUG-12): reset the Chess960 dialog flags — _startGameImpl
  //   decides solely from dlgChess960/dlgChess960SPID, and quickFreeOpening
  //   bypasses the dialog, so without this a previous 960 game (and its SP-ID)
  //   would silently carry over into the "free opening" game.
  dlgChess960=false;dlgChess960SPID=-1; // round-54 (PR56 CR#3): -1 is the "random" sentinel (ui.js declaration); null coerces to 0 in >= comparisons and broke both the dialog preview and _startGameImpl's randomSPID pick.
  startGame();
  showToast(T('new_game_free'));
}

// === v1.2.4 round-182 (F3): visible high-contrast switch ===
// Shared by the header toolbar button and language re-renders. The visible
// state text is aria-hidden; the role=switch + aria-checked state carries the
// state for assistive technology.
function _a11yContrastBtnInner(){
  const stateTxt=T(a11yContrastOn?'contrast_state_on':'contrast_state_off');
  return '<span style="font-size:1.1rem" aria-hidden="true">◐</span> '+T('contrast')+' <span aria-hidden="true">('+stateTxt+')</span>';
}
function _refreshA11yContrastButton(){
  const btn=document.getElementById('btnContrast');
  if(!btn)return;
  if(typeof btn.setAttribute==='function'){
    btn.setAttribute('aria-checked',a11yContrastOn?'true':'false');
    btn.setAttribute('aria-label',T('contrast'));
  }
  btn.innerHTML=_a11yContrastBtnInner();
}
function toggleA11yContrast(){
  const on=!a11yContrastOn;
  _applyA11yContrast(on);
  _persistA11yContrastPreference(on);
  try{if(typeof Store!=='undefined'&&Store&&typeof Store.dispatch==='function')Store.dispatch('SET_A11Y_CONTRAST',on);}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  _refreshA11yContrastButton();
  try{if(typeof showToast==='function')showToast(on?T('contrast_on'):T('contrast_off'),1800);}catch(e){console.warn('[UI]',e?.message?e.message:e);}
}

// === Toggle sound on/off (toolbar button) ===
function toggleSound(){
  soundOn=!soundOn;
  try{if(typeof Store!=='undefined'&&Store&&typeof Store.dispatch==='function')Store.dispatch('TOGGLE_SOUND',soundOn);}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  const btn=document.getElementById('btnSound');
  if(btn)btn.innerHTML=soundOn?'<span style=\"font-size:1.4rem\">🔊</span> '+T('sound'):'<span style=\"font-size:1.4rem\">🔇</span> '+T('sound');
  HapticManager.fire(soundOn?'TOGGLE_ON':'TOGGLE_OFF');
  // v1.0.8 PHASE 22 (bug fix): Sync audioEngine.enabled with soundOn. The
  // ChessAudioEngine's play* methods check this.enabled, and _playPieceSound /
  // _playCastleSound in game-logic.js check soundOn. Both must be in sync so
  // that muting truly silences ALL sounds (including move/castle sounds that
  // bypass playSound()). setEnabled() smoothly ramps the master gain to 0.
  try{
    if(typeof audioEngine!=='undefined'&&audioEngine){
      audioEngine.setEnabled(soundOn);
    }
  }catch(e){console.warn('[UI]',e?.message?e.message:e);}
  // v1.0.8 PHASE 22 supplement: when turning sound ON, play a select sound
  // so the user immediately hears confirmation that sound is now active.
  // (When turning OFF, no sound — by definition.)
  if(soundOn){
    try{if(typeof playSound==='function')playSound('select');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  }
  showToast(soundOn?T('sound_on'):T('sound_off'),1800);
}

function doPromotion(type){if(pendingPromotion){try{executeMove(pendingPromotion.from,pendingPromotion.to,type);}finally{pendingPromotion=null;render();}}}

// v1.2.4 round-85 review-2 (SonarCloud S3504, PR #64): the round-85 `var`
//   re-declarations are REMOVED — ui.js declares the hint/UI state with a
//   single top-level `let` per name (shared across the concatenated
//   single-script bundle at runtime), and cross-module WRITES that are new
//   code route through ui.js's setHintText/setHintLoading and ai-bridge.js's
//   setHintBarInfo accessors instead of bare assignments (per-file analysis
//   flags a bare assignment to a name declared in another file as an
//   implicit global — S2703). Older untouched assignment lines in this file
//   still resolve to the same ui.js/ai-bridge.js `let` bindings.
// v1.2.4 round-85 (PR #64 review): hint safety timer — Java's engineHint uses
//   `go movetime 5000`; a dead engine means onHintMove never fires and
//   isHintLoading would stay true forever (the round-84 heartbeat excludes
//   busy states from restart, so nothing recovered it). 30s bound: 6x the
//   movetime, generous for slow devices. On timeout: clear the hint state and
//   restart the engine (the pre-round-84 heartbeat behavior for this case).
// The handler self-disarms via the isHintLoading check when the hint
//   resolved normally.
// v1.2.4 round-85 review-2 (SonarCloud S3504, PR #64): `let` (was `var`) —
//   single-file binding (assigned and read only in this module).
let _hintSafetyTimerId=null;
function _armHintSafetyTimer(){
  if(_hintSafetyTimerId){clearTimeout(_hintSafetyTimerId);}
  _hintSafetyTimerId=setTimeout(function(){
    _hintSafetyTimerId=null;
    if(!isHintLoading)return;
    console.warn('Hint safety timer fired (30s) — clearing hint state and restarting engine');
    setHintLoading(false);setHintBarInfo('');setHintText('');
    try{
      if(typeof AndroidBridge!=='undefined'&&typeof AndroidBridge.restartEngine==='function'){
        AndroidBridge.restartEngine();
        setEngineReady(false);
      }
    }catch(e){console.error('Hint timeout restart failed:',e);}
    _updateAIThinkDisplay();
    render();
  },30000);
}
function _clearHintSafetyTimer(){
  if(_hintSafetyTimerId){clearTimeout(_hintSafetyTimerId);_hintSafetyTimerId=null;}
}

function getHint(){
  if(gameOver||isAIThinking||reviewMode||gameState.currentTurn!==playerColor)return;
  // v1.2.4 round-150: a second click while a hint search is in flight re-armed the watchdog
  //   and sent a second engineHint, so the first answer was dropped by the JS side.
  if(isHintLoading)return;
  if(!_engineReady){showToast(T('engine_not_ready'));return;}
  // v1.0.8 PHASE 22 supplement: hint sound (柔和三角波) — requesting AI hint
  try{if(typeof playSound==='function')playSound('hint');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  isHintLoading=true;hintText='';_aiBarInfo='';aiThinkInfo='';_hintBarInfo='';
  // v1.2.4 round-85 (PR #64 review): arm the hint watchdog (see
  //   _armHintSafetyTimer above). Cleared on normal completion paths by its
  //   own isHintLoading re-check.
  _armHintSafetyTimer();
  // Clear stale ponder info when starting a new hint search
  _ponderGen++;_ponderBarInfo='';_ponderMoveSAN='';_pendingPonderMoveUCI=null;
  // Clear previous MultiPV data
  _multiPVLines=[];_multiPVResult=null;
  // v1.2.4 round-112 (F-05a): the MultiPV DISPLAY cache must be cleared as
  //   well. The per-line display cache (_multiPVDisplayCache) is keyed by
  //   the line signature; the first progress tick of the new hint search
  //   produces the SAME signature as the previous search (same position,
  //   same PV), so the cache reported "nothing changed" and the hint bar
  //   stayed stuck on "思考中..." instead of showing the new line.
  //   Only the DISPLAY cache is cleared here -- no engine state is touched.
  _clearMultiPVDisplayCache();
  _updateAIThinkDisplay();
  render();
  const _hintFenAtDispatch=(typeof generateFEN==='function')?generateFEN(gameState):'';
  window._hintDispatchTimer=setTimeout(()=>{
    window._hintDispatchTimer=0;
    // v1.2.4 round-139h: only send while the request still belongs to this position — an
    //   undo/redo retires it (and cancels this timer); anything else that moved the board
    //   must not get a hint nobody is waiting for.
    if(!isHintLoading)return;
    if(_hintFenAtDispatch&&typeof generateFEN==='function'&&generateFEN(gameState)!==_hintFenAtDispatch)return;
    if(typeof AndroidBridge!=='undefined'&&typeof AndroidBridge.isEngineReady==='function'&&AndroidBridge.isEngineReady()){
      try{AndroidBridge.engineHint((typeof _sanitizeFenForEngine==='function')?_sanitizeFenForEngine(generateFEN(gameState)):generateFEN(gameState));}catch(e){console.error('engineHint error:',e);_clearHintSafetyTimer();setHintLoading(false);setHintBarInfo('');setHintText(T('hint_request_failed'));render();}
      return;
    }
    _clearHintSafetyTimer();
    isHintLoading=false;hintText=T('engine_unavailable_hint');
    render();
  },10);
}

// === Set AI difficulty level (toolbar difficulty button) ===
// v1.2.3 P0 FIX (user-reported "Unexpected end of input" JS error):
//   Refactored from an inline onclick attribute to a named global function.
//   The previous inline onclick used a JS string literal of the form
//   console.warn("...") inside a double-quoted HTML attribute. The HTML
//   parser terminated the attribute at the first inner double quote,
//   producing a truncated JS expression that the browser evaluated as
//   "Uncaught SyntaxError: Unexpected end of input". Moving the logic
//   into a function eliminates the entire class of HTML/JS quote-nesting
//   bugs and makes the difficulty button testable.
function setDifficultyLevel(level){
  if(isAIThinking)return;
  if(level===8){
    openEngineConfig();
    return;
  }
  aiLevel=level;
  let _synced=false;
  try{
    if(typeof AndroidBridge!=='undefined'&&AndroidBridge&&typeof AndroidBridge.syncGameDifficulty==='function'){
      AndroidBridge.syncGameDifficulty(level);
      _synced=true;
    }
  }catch(e){
    console.warn('[AI] syncGameDifficulty failed:',e?.message?e.message:e);
  }
  // v1.2.4 round-148: only a selection that actually reached Java is "pending"; without a
  //   bridge there is no callback to clear it, so it must not be armed.
  if(_synced&&typeof setPendingDifficultyLevel==='function')setPendingDifficultyLevel(level);
  render();
}

// v1.2.3 round-49 Stage-3 (BUG-13 follow-up): seed setupCastleMarks /
//   setupEpMark on gameState from the current castlingRights / enPassantTarget.
//   Extracted VERBATIM from toggleSetup's enter branch so the setup-modified
//   confirm dialog's "restore" choice can re-seed the markers after rolling
//   the board back to the pre-setup snapshot — otherwise the next Done would
//   re-derive castlingRights/enPassantTarget from the user's MODIFIED markers
//   (validateSetupPosition reads setupCastleMarks/setupEpMark, not
//   castlingRights), desyncing the markers from the restored board.
// Original docs: if the user is entering setup mode from a normal game (e.g.,
//   to tweak the position), seed the markers from the existing
//   castlingRights + enPassantTarget so the user sees the current state
//   instead of an empty marker set. For Chess960 positions, the king may be
//   on any column; the kingside rook is the rightmost same-color rook
//   (col > king.col), the queenside rook is the leftmost (col < king.col).
function _seedSetupMarkersFromState(){
if(!gameState.setupCastleMarks)gameState.setupCastleMarks=new Set();
else gameState.setupCastleMarks.clear();
if(typeof gameState.setupEpMark==='undefined')gameState.setupEpMark=null;
// Seed castle markers from existing castlingRights — Chess960-aware.
// For Chess960, the king may be on any column of the initial rank; the
// kingside rook is the closest same-color rook to the right of the king,
// the queenside rook is the closest to the left.
if(gameState.castlingRights){
  // White: scan rank 1 (row 7) for king and rooks
  if(gameState.wk&&gameState.wk.row===7){
    const wkCol=gameState.wk.col;
    if(gameState.castlingRights.whiteKingside){
      let best=-1;
      for(let c=wkCol+1;c<8;c++){
        const p=gameState.board[7][c];
        if(p?.type==='rook'&&p.color==='white'){best=c;break;}
      }
      if(best>=0)gameState.setupCastleMarks.add(String(7*8+best));
    }
    if(gameState.castlingRights.whiteQueenside){
      let best=-1;
      for(let c=wkCol-1;c>=0;c--){
        const p=gameState.board[7][c];
        if(p?.type==='rook'&&p.color==='white'){best=c;break;}
      }
      if(best>=0)gameState.setupCastleMarks.add(String(7*8+best));
    }
  }
  // Black: scan rank 8 (row 0) for king and rooks
  if(gameState.bk&&gameState.bk.row===0){
    const bkCol=gameState.bk.col;
    if(gameState.castlingRights.blackKingside){
      let best=-1;
      for(let c=bkCol+1;c<8;c++){
        const p=gameState.board[0][c];
        if(p?.type==='rook'&&p.color==='black'){best=c;break;}
      }
      if(best>=0)gameState.setupCastleMarks.add(String(0*8+best));
    }
    if(gameState.castlingRights.blackQueenside){
      let best=-1;
      for(let c=bkCol-1;c>=0;c--){
        const p=gameState.board[0][c];
        if(p?.type==='rook'&&p.color==='black'){best=c;break;}
      }
      if(best>=0)gameState.setupCastleMarks.add(String(0*8+best));
    }
  }
}
// v1.0.8 PHASE 12 FIX: Seed ep marker from existing enPassantTarget.
// BUG: The previous code did `{...gameState.enPassantTarget}` directly — but
// enPassantTarget is the SKIPPED square (where a capturing pawn lands), while
// setupEpMark must be the PAWN's current square (the double-stepped pawn).
// This caused the ⚡ marker to render on the wrong square (the en-passant
// capture target) when entering setup mode from an in-progress game.
// Fix: convert enPassantTarget back to the pawn's square.
//   White pawn (row 4) → enPassantTarget.row === 5
//   Black pawn (row 3) → enPassantTarget.row === 2
// We also defensively verify the pawn is actually on the expected square —
// if not (state inconsistency), we leave setupEpMark null.
if(gameState.enPassantTarget){
  const _epT=gameState.enPassantTarget;
  let _pawnRow=null;
  if(_epT.row===5){
    // White pawn just double-stepped; pawn sits on row 4
    const _p=gameState.board[4]&&gameState.board[4][_epT.col];
    if(_p?.type==='pawn'&&_p.color==='white')_pawnRow=4;
  }else if(_epT.row===2){
    // Black pawn just double-stepped; pawn sits on row 3
    const _p=gameState.board[3]&&gameState.board[3][_epT.col];
    if(_p?.type==='pawn'&&_p.color==='black')_pawnRow=3;
  }
  gameState.setupEpMark=_pawnRow!==null?{row:_pawnRow,col:_epT.col}:null;
}else{
  gameState.setupEpMark=null;
}
}

function toggleSetup(){if(isAIThinking&&!setupMode){return;}_cachedStatus=null;_cachedStatusKey='';setupMode=!setupMode;
// v1.0.8 PHASE 24 (bug fix): clear any in-progress animation.
_clearAnimationState();
// v1.0.8 PHASE 22 supplement: setup-toggle sound (木质放置音)
try{if(typeof playSound==='function')playSound('setupToggle');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
// v1.2.4 round-124 (B9-03): freeze the clock BEFORE the terminal state is cleared —
//   _pauseGameClock()'s !gameOver guard must still see a finished game, otherwise the
//   wait after a resignation / timeout is committed into the old clock. A LIVE game
//   still settles the time spent so far.
// v1.2.3 round-48 (BUG-1): pause the game clock while in setup mode — the
//   tick early-returns on setupMode (ui-gameflow.js), so record the freeze;
//   the matching exit branch below calls _resumeGameClock().
if(setupMode&&typeof _pauseGameClock==='function')_pauseGameClock();
// v1.2.4 round-150: remember the terminal state BEFORE the common reset below — entering
//   setup clears gameOver, and the exit tail would then revive a finished game.
const _preSetupOver={gameOver:gameOver,status:_gameOverStatusKey};
// v1.0.2 FIX (audit): extract common reset out of both branches.
gameOver=null;_gameOverStatusKey=null;
if(setupMode){setupPiece='pawn';setupColor='white';selectedSquare=null;legalMvs=[];legalSet=new Set();lastMove=null;gameOverSoundPlayed=false;setupErrors=[];setupHistory=[];
// v1.0.8: Initialize castle-marker set and en-passant marker on gameState.
// v1.2.3 round-49 Stage-3 (BUG-13 follow-up): the seeding logic was extracted
//   VERBATIM to _seedSetupMarkersFromState() (shared with the setup-modified
//   confirm dialog's "restore" choice) — this call is behavior-identical to
//   the former inline block.
_seedSetupMarkersFromState();
// v1.2.3 round-49 (BUG-13): snapshot the pre-setup position + FEN as the
//   baseline for the toggle-exit path's "board actually modified?" check and
//   for its "restore board & continue" choice. Stored on window (NOT on
//   gameState): the setup panel's ♻️ reset button REPLACES the gameState
//   object (ui.js setup toolbar: gameState=initState()), which would silently
//   drop a gameState-attached baseline. window.* matches the round-48
//   convention (window._animRetryTimerId) — no new top-level let/const in the
//   concatenated global scope.
if(typeof window!=='undefined'&&typeof cloneS==='function'){
  window._setupEntrySnap={state:cloneS(gameState),fen:(typeof generateFEN==='function')?generateFEN(gameState):null,over:_preSetupOver};
}
// Reset marker mode
setupMarkerMode=null;
}else{
// Leaving setup mode via the toggle button (not via "Done"/exitSetup).
// Re-validate castlingRights from setupCastleMarks before clearing them.
// (_refreshStateAfterSetup reset them to all-false during setup.)
if(gameState.setupCastleMarks&&gameState.setupCastleMarks.size>0){
  try{validateSetupPosition(gameState);}catch(e){console.warn('[UI]',e?.message?e.message:e);}
}
// v1.2.3 round-49 (BUG-13): if the game already has move history AND the
//   position was actually modified during this setup session, silently
//   resuming would desync moveRecords/stateHistory from the board (PGN export
//   would have no [FEN] anchor reconciling them — the full capture flow lives
//   in _exitSetupImpl, reachable via the dialog's "restart" choice which
//   routes through exitSetup()). Compare only the first 4 FEN fields
//   (board / side-to-move / castling / en-passant): _refreshStateAfterSetup
//   never touches halfMoveClock/fullMoveNumber, so ignoring the counters
//   avoids false positives after place-then-undo sequences.
//   Unchanged position → fall through to the old silent "quick peek" exit.
// v1.2.3 round-49 Stage-3 (review-2 P1 hardening):
//   (1) the history test is moveRecords.some(r!=null) — the black-to-move
//       null placeholder ([null], pushed by _prependBlackToMovePlaceholder)
//       must NOT count as "history" (it previously made moveRecords.length
//       === 1 and guaranteed a misfire after a black-first Done);
//   (2) _exitSetupImpl and _resetGameUIState now clear window._setupEntrySnap
//       BEFORE the destructive restart, so this gate can no longer fire from
//       _exitSetupImpl's tail toggleSetup() call AFTER moveRecords/stateHistory
//       were rebuilt (review-2 P1: that post-destruction firing made "restore"
//       write the pre-setup board over the NEW game's rebuilt anchors). The
//       UI-reachable Done path is gated earlier, inside exitSetup() itself;
//       this branch now only covers the bare toggleSetup exit (no UI binding
//       reaches it in setup mode — the header uses exitSetup() — but it stays
//       as the safety net for console/evaluateJavascript invocation).
const _entrySnap=(typeof window!=='undefined')?window._setupEntrySnap:null;
const _entryOver=_entrySnap?_entrySnap.over:null;
if(_entrySnap&&_entrySnap.fen&&moveRecords&&moveRecords.some(function(r){return r!=null;})&&typeof generateFEN==='function'){
  const _fenPosKey=function(f){return String(f).split(' ').slice(0,4).join(' ');};
  if(_fenPosKey(generateFEN(gameState))!==_fenPosKey(_entrySnap.fen)){
    // Stay in setup mode while the user decides (undo the flip above).
    setupMode=true;
    _showSetupModifiedDialog(_entrySnap);
    render();
    return;
  }
}
window._setupEntrySnap=null;
_finishToggleSetupExit(_entryOver)}render()}

// v1.2.3 round-49 (BUG-13): shared tail of the toggle-exit path (clock resume
//   + marker cleanup + cache invalidation + AI-move kickoff).
// v1.2.3 round-49 Stage-3 (review-2 P1): the dialog's "restore" choice no
//   longer routes here — restore now rolls back IN PLACE and stays in setup
//   mode, so this helper is only the fall-through epilogue of the silent
//   (unmodified-position) toggle exit above.
function _finishToggleSetupExit(entryOver){
if(typeof _clearSetupStartDraftState==='function')_clearSetupStartDraftState();
// v1.2.3 round-48 (BUG-1): resume the game clock — rebase the side-to-move's
//   lastMoveTimestamp before the next 200ms tick, otherwise the whole setup
//   session is deducted in one lump. This tail is ALSO the exit path for
//   "Done"/exitSetup: _exitSetupImpl ends by calling toggleSetup(). (In that
//   case _resetGameUIState has already nulled gameClocks and cleared the
//   pause marker, so this is a harmless no-op there.)
if(typeof _resumeGameClock==='function')_resumeGameClock();
setupMarkerMode=null;
gameState.setupEpMark=null;
gameState.setupCastleMarks=new Set();
// v1.0.2 SIMPLIFY (audit): _applyGameOver() already no-ops for non-terminal
// statuses (returns null from _gameOverStrFromStatus for 'check'/'ongoing').
// The previous `if(_exitSt && _exitSt!=='play')` guard was checking against
// a 'play' value that gameStatus() never returns — dead check. Simplified to
// a direct call which internally decides whether to apply game-over.
_applyGameOver(gameStatus(gameState));
// v1.2.4 round-150: an untouched setup exit must not revive a finished game — restore the
//   terminal state the entry captured (the tail's !gameOver guard then skips doAIMove).
if(entryOver&&entryOver.gameOver){gameOver=entryOver.gameOver;_gameOverStatusKey=entryOver.status;}
setSfEvalReady(false);
// v1.2.4 round-126: a pending setup start dispatches NOTHING — do not mark the eval as
//   running while the player is still choosing the time control.
if(typeof isSetupStartPending==='function'&&isSetupStartPending()){render();return;}
// v1.2.4 round-100 (T-35): only PRE-SET the "evaluating" flag when the
//   engine is actually ready. requestEngineEval() returns early while the
//   engine is not ready (ai-bridge.js) and does NOT clear _evalLoading, so
//   a pre-set true latched FOREVER: the eval bar stayed stuck on
//   "analyzing" and the engine heartbeat's `_evalRunning` exclusion
//   (ui.js) blinded the restart watchdog for the rest of the session.
//   When the engine is not ready the flag stays false and the eventual
//   onEngineReady -> requestEngineEval() re-arms it.
setEvalLoading(!!_engineReady);
requestEngineEval();if(!gameOver&&gameState.currentTurn!==playerColor){doAIMove()}}

// v1.2.3 round-49 (BUG-13): bilingual strings for the setup-modified confirm
//   dialog. The canonical _i18n T-table lives in game-logic.js, which is OUT
//   OF SCOPE for this fix round — so the zh/en pairs are inlined here. Lookup
//   still goes through T() FIRST: T() returns the key itself for missing
//   keys, which is the fallback signal. If these keys are later moved into
//   _i18n, this helper transparently prefers the table (no call-site change).
function _tSetupExit(key){
  const viaT=T(key);
  if(viaT!==key)return viaT;
  const local={
    setup_exit_modified_title:{zh:'♟️ 棋盘已被改动',en:'♟️ Position modified'},
    setup_exit_modified_msg:{zh:'你在摆棋模式中修改了局面，但当前对局已有棋谱记录。直接继续对局会让棋盘与棋谱不再对应（PGN 导出将缺少 [FEN] 标记）。',en:'You modified the position in setup mode, but this game already has a move history. Resuming directly would desync the board from the recorded moves (PGN export would lack a [FEN] tag).'},
    setup_exit_restart:{zh:'🔄 重开新局（以此局面）',en:'🔄 New game from this position'},
    setup_exit_restore:{zh:'↩️ 还原棋盘，继续本局',en:'↩️ Restore board, continue game'},
    setup_exit_restore_unavailable:{zh:'此存档未记录摆棋前的原始棋盘，无法自动还原。你可以取消后手动调整，或直接以此局面开始新局。',en:'This saved game did not record the pre-setup position, so the board cannot be restored automatically. Cancel to adjust it manually, or start a new game from this position.'}
  };
  const cur=(typeof _lang!=='undefined')?_lang:'zh';
  const e=local[key];
  return e?(e[cur]||e.zh):key;
}

// v1.2.3 round-49 (BUG-13): restore the pre-setup snapshot into the LIVE
//   gameState object, field by field (the setup panel's ♻️ reset button may
//   have replaced gameState entirely, so identity cannot be assumed).
//   Mirrors cloneS()'s field set so the restored state is exactly the
//   pre-setup game — board, turn, castling rights, en-passant, clocks,
//   moveHistory, posCount, king caches, hash, and Chess960 identity fields.
function _restoreSetupEntrySnap(snap){
  if(!snap||!snap.state)return;
  const st=snap.state;
  gameState.board=st.board.map(r=>r.slice()); // piece objects are immutable (see cloneB)
  gameState.currentTurn=st.currentTurn;
  gameState.castlingRights={...st.castlingRights};
  gameState.enPassantTarget=st.enPassantTarget?{...st.enPassantTarget}:null;
  gameState.halfMoveClock=st.halfMoveClock;
  gameState.fullMoveNumber=st.fullMoveNumber;
  gameState.moveHistory=st.moveHistory?st.moveHistory.slice():[];
  gameState.posCount=new Map(st.posCount);
  // v1.2.4 round-141: cloneS() carries posKey and gameStatus() prefers it over a
  //   recompute, so restoring without it made repetition counting read the EDITED
  //   setup position until the next syncHash().
  gameState.posKey=st.posKey;
  gameState.wk=st.wk?{...st.wk}:null;
  gameState.bk=st.bk?{...st.bk}:null;
  gameState.hash=st.hash||0;
  if(st.chess960)gameState.chess960=true;else delete gameState.chess960;
  if(st.spid!=null)gameState.spid=st.spid;else delete gameState.spid;
  // v1.2.4 round-154 (B30): cloneS() carries the flag, so a restore that dropped it made
  //   repetition counting read the setup-edited position as if it were fully known.
  if(st.repetitionUnknown)gameState.repetitionUnknown=true;else delete gameState.repetitionUnknown;
}

// v1.2.3 round-49 (BUG-13): "position modified during setup" confirm dialog.
//   Reuses the dynamic-overlay dialog pattern of _showPGNExportAnnotationDialog
//   (ai-bridge.js): createElement overlay with .dov/.dlg classes, buttons
//   dispatch through this.closest('.dov')._cb(choice), dismissal exposed via a
//   window.* hook so handleBackPress can treat Back as Cancel.
//   Choices: 'restart' = run the normal Done/exitSetup flow (validates →
//   optional PGN-save prompt → _exitSetupImpl captures _setupFEN and clears
//   moveRecords); 'restore' = roll back to the pre-setup snapshot and STAY in
//   setup mode; null (Cancel button / backdrop / Back) = stay in setup.
// v1.2.3 round-49 Stage-3 (review-2 P1): 'restore' semantics changed —
//   the old version exited setup and resumed the game, which desynced
//   board/moveRecords/PGN-anchor/undo 4 ways whenever the dialog fired after
//   _exitSetupImpl's destructive restart. Now restore rolls the board back
//   IN PLACE (setup mode stays active, snapshot stays armed): the restored
//   board compares EQUAL to snap.fen, so the next Done exits silently.
// v1.2.3 round-49 Stage-3 (review-2 P3-2): the overlay node handle is
//   published on window._setupExitDialogOverlay so _resetGameUIState can
//   force-remove the (body-appended, render()-surviving) overlay without
//   routing through the dismiss callback (which is the Cancel path and would
//   re-arm the stale snapshot).
function _showSetupModifiedDialog(snap){
  const overlay=document.createElement('div');
  overlay.className='dov app-modal';
  overlay.setAttribute('role','dialog');
  overlay.setAttribute('aria-modal','true');
  overlay.setAttribute('aria-label',_tSetupExit('setup_exit_modified_title'));
  overlay.onclick=function(e){if(e.target===overlay){_dismiss(null);}};
  const dlg=document.createElement('div');
  dlg.className='dlg';
  // v1.2.4 round-123 (R123-17 / F12): 竖屏规则 .dlg:not([style*="max-width"])
  //   把没有内联 max-width 的弹窗拉成通栏全屏；这三个 JS 建的弹窗按 round-114
  //   的约定写成 380px 卡片。
  dlg.style.maxWidth='380px';
  // v1.2.4 round-164: an old snapshot may carry a sentinel baseline with state:null
  //   (no original board to restore). Hiding the no-op restore button avoids a dead choice;
  //   restart-from-this-position and cancel stay available unchanged.
  const _canRestore=!!(snap&&snap.state);
  let html='<h2 style="color:var(--accent2,#7eb8da);margin-bottom:14px;font-size:1.05rem">'+_tSetupExit('setup_exit_modified_title')+'</h2>';
  html+='<p style="font-size:.82rem;line-height:1.6;margin-bottom:16px">'+_tSetupExit('setup_exit_modified_msg')+'</p>';
  if(!_canRestore)html+='<p style="font-size:.78rem;line-height:1.55;color:var(--muted);margin:-6px 0 14px">'+_tSetupExit('setup_exit_restore_unavailable')+'</p>';
  html+='<div style="display:flex;flex-direction:column;gap:8px">';
  html+='<button class="btn btn-p" style="width:100%;justify-content:center;gap:8px;padding:12px;font-size:.9rem" onclick="try{HapticManager.fire(\'BUTTON_PRESS\')}catch(_){};this.closest(\'.dov\')._cb(\'restart\')">'+_tSetupExit('setup_exit_restart')+'</button>';
  if(_canRestore)html+='<button class="btn" style="width:100%;justify-content:center;gap:8px;padding:12px;font-size:.9rem" onclick="try{HapticManager.fire(\'BUTTON_PRESS\')}catch(_){};this.closest(\'.dov\')._cb(\'restore\')">'+_tSetupExit('setup_exit_restore')+'</button>';
  html+='</div>';
  html+='<div style="margin-top:10px;text-align:center"><button class="btn" style="font-size:.78rem;padding:6px 14px" onclick="try{HapticManager.fire(\'BUTTON_PRESS\')}catch(_){};this.closest(\'.dov\')._cb(null)">'+T('cancel')+'</button></div>';
  dlg.innerHTML=html;
  overlay.appendChild(dlg);
  function _dismiss(choice){
    window._setupExitDialogDismiss=null;
    window._setupExitDialogOverlay=null;
    // v1.2.4 round-125: the branches below repaint, and renderInternal() replaces the
    //   button that opened this dialog — _closeModal() focuses the STILL-CONNECTED old
    //   node, so the focus has to be re-applied on the NEW node after the repaint.
    const _reopenSel=(typeof _appModalStates!=='undefined'&&_appModalStates.get(overlay))
      ?_appModalStates.get(overlay).previousSelector:null;
    _closeModal(overlay);
    if(choice==='restart'){
      // Null the snapshot FIRST: this bypasses the modification gate now
      // living in exitSetup() (and the legacy toggle-exit gate), so the
      // user's explicit "restart" choice cannot loop back into this dialog.
      window._setupEntrySnap=null;
      // Same flow as the setup panel's "Done" button: validate → optional
      // PGN-save prompt → _exitSetupImpl (captures _setupFEN, clears
      // moveRecords, rebuilds stateHistory/reviewBaseState) → toggleSetup().
      exitSetup();
      // Still in setup mode = validation failed (errors now displayed) or
      // the PGN-save prompt is pending/cancelled. Re-arm the baseline so a
      // later exit attempt re-prompts instead of silently desyncing.
      if(setupMode)window._setupEntrySnap=snap;
      return;
    }
    if(choice==='restore'&&_canRestore){
      // v1.2.3 round-49 Stage-3 (review-2 P1): roll the board back to the pre-setup
      //   snapshot and re-seed the castle/ep markers from the restored rights.
      // v1.2.4 round-171 (#47): "还原棋盘，继续本局" must continue the ORIGINAL game, not
      //   stay in setup mode or start a new one — after rolling back, take the silent
      //   toggle-exit epilogue (state cleared + snapshot dropped + clock/eval/AI resumed).
      //   Only 'restart' routes through _exitSetupImpl (which commits a NEW game).
      _restoreSetupEntrySnap(snap);
      _seedSetupMarkersFromState();
      setupMode=false;
      window._setupEntrySnap=null;
      if(typeof _finishToggleSetupExit==='function')_finishToggleSetupExit(snap.over);
      render();
      if(_reopenSel)_restoreFocusBySelector(_reopenSel);
      return;
    }
    // Cancel / backdrop / Back: stay in setup mode; re-arm the baseline so
    // the next toggle-exit still detects the modification.
    window._setupEntrySnap=snap;
    render();
    if(_reopenSel)_restoreFocusBySelector(_reopenSel);
  }
  overlay._cb=_dismiss;
  window._setupExitDialogDismiss=function(){_dismiss(null);};
  window._setupExitDialogOverlay=overlay;
  _openModal(overlay,dlg,function(){_dismiss(null);});
  try{HapticManager.fire('BUTTON_PRESS');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
}

function exitSetup(){setupErrors=validateSetupPosition(gameState);if(setupErrors.length>0){render();return}
// v1.2.3 round-49 Stage-3 (review-2 P1 ROOT FIX): the "board was modified
//   during setup" gate must run HERE — BEFORE _exitSetupImpl's destructive
//   restart — not in toggleSetup's exit branch (which the old A2 fix only
//   reached from _exitSetupImpl's TAIL toggleSetup() call, i.e. after
//   moveRecords/stateHistory/_setupFEN/reviewBaseState were already rebuilt;
//   'restore' then desynced board/moveRecords/PGN-anchor/undo 4 ways, and
//   'cancel' looped back into the dialog via the [null] black-to-move
//   placeholder making moveRecords.length===1).
//   Same trigger condition as the toggle-exit gate (which stays as the
//   console-only safety net): a setup-entry snapshot exists AND the game has
//   REAL history (some(r!=null) — the black-first null placeholder does not
//   count) AND the first 4 FEN fields differ from the entry snapshot.
//   On hit: show the confirm dialog and STAY in setup mode (setupMode was
//   never flipped on this path). The dialog's 'restart' choice nulls the
//   snapshot first, which bypasses this gate — no dialog loop.
const _doneSnap=(typeof window!=='undefined')?window._setupEntrySnap:null;
if(_doneSnap&&_doneSnap.fen&&moveRecords&&moveRecords.some(function(r){return r!=null;})&&typeof generateFEN==='function'){
  const _fenPosKey=function(f){return String(f).split(' ').slice(0,4).join(' ');};
  if(_fenPosKey(generateFEN(gameState))!==_fenPosKey(_doneSnap.fen)){
    _showSetupModifiedDialog(_doneSnap);
    render();
    return;
  }
}
if(_withPGNSaveCheck(_exitSetupImpl)===false)return;} // round-176 (B-13)

// v1.0.8 PHASE 29 (task 4 verification): Castle rights + en passant marker
//   preservation audit. The full data flow has been verified end-to-end:
//
//   ENTER setup mode (toggleSetup, setupMode=false→true):
//     1. setupCastleMarks.clear() then seeded from castlingRights — for each
//        true right, find the same-color rook on the king's side (standard
//        Chess960 convention: king between two rooks, so exactly one rook
//        per side) and add its square to the Set.
//     2. setupEpMark seeded from enPassantTarget — convert the SKIPPED square
//        (enPassantTarget) back to the PAWN's square (row 4 for white, row 3
//        for black), defensively verifying the pawn is actually there.
//
//   DURING setup mode:
//     - _refreshStateAfterSetup resets castlingRights to all-false and
//       enPassantTarget to null on every board mutation (place/delete piece,
//       clear, reset, turn-side change, undo, redo). The markers
//       (setupCastleMarks / setupEpMark) are PRESERVED across these resets
//       so the user's input is not lost.
//     - Deleting a piece also clears any marker on that square (setupClick).
//
//   EXIT setup mode (exitSetup → validateSetupPosition → _exitSetupImpl):
//     1. _validateSetupCastleMarks: re-derives castlingRights from
//        setupCastleMarks. For each marker, validates the square holds a
//        same-color rook on its initial rank, with the king also on its
//        initial rank, and the rook on the correct side of the king. Sets
//        the corresponding right true; all others false.
//     2. _validateSetupEpMark: re-derives enPassantTarget from setupEpMark.
//        Validates the marked square holds a pawn of the correct color on
//        the correct rank (white row 4 / black row 3), that the pawn's color
//        is the OPPOSITE of currentTurn (the pawn just double-stepped), and
//        that an adjacent enemy pawn exists to actually capture en passant.
//        Sets enPassantTarget to the SKIPPED square.
//     3. syncHash(s) re-computes the Zobrist hash with the validated rights.
//     4. If validation passes, _exitSetupImpl:
//        - Generates _setupFEN from the validated gameState (castlingRights
//          and enPassantTarget are now correct, and generateFEN only emits
//          the ep target if an adjacent capturer exists — consistent with
//          the validation check).
//        - Clears setupEpMark=null and setupCastleMarks=new Set() (they're
//          setup-only transient fields; the authoritative state is now in
//          castlingRights / enPassantTarget).
//        - stateHistory=[{state:cloneS(gameState),...}] — cloneS deep-clones
//          castlingRights (spread) and enPassantTarget (spread), so the
//          initial state snapshot retains the validated rights.
//        - reviewBaseState=cloneS(gameState) — same deep-clone.
//
//   PLAY mode (after exit):
//     - computeVisibleCastleMarks: derives visible 🔁 markers from
//       castlingRights (finds the same-color rook on the king's side).
//     - computeVisibleEpMark: derives visible ⚡ marker from
//       enPassantTarget (converts back to the pawn's square).
//     - Both functions check setupCastleMarks / setupEpMark FIRST (for
//       setup-mode input), but in play mode these are empty/null, so they
//       fall through to the castlingRights / enPassantTarget derivation.
//
//   VERDICT: The round-trip is correct. castlingRights and enPassantTarget
//   are preserved through setup mode and correctly reflected in the FEN,
//   state history, and visible markers during play. No code change needed
//   for the core preservation logic — the existing implementation is sound.
//
//   The only defensive improvement added below: after validation succeeds,
//   explicitly assert that castlingRights is non-null and enPassantTarget
//   is either null or a valid {row,col} object before proceeding. This
//   catches any future regression that might leave these fields in an
//   inconsistent state.
// v1.2.4 round-163 (C1-3): opening the start dialog is NON-destructive. The board,
// setupMode, markers and _setupFEN stay untouched until _confirmSetupGameStart().
function _exitSetupImpl(){
  setupErrors=validateSetupPosition(gameState);
  if(!Array.isArray(setupErrors))setupErrors=[];
  if(setupErrors.length>0){render();return;}
  if(typeof setSetupStartPending==='function')setSetupStartPending(false);
  if(typeof _askSetupGameStart==='function')_askSetupGameStart();
}

// v1.2.4 round-163 (C1-3): commit the setup position as a new game. Runs ONLY from
// _confirmSetupGameStart() after validation. toggleSetup() exits setup mode while
// setupStartPending stays true so _finishToggleSetupExit() skips clock/eval/AI; this
// function then finishes those steps with the validated time control.
function _commitSetupGameStart(tc){
// v1.2.3 round-49 Stage-3 (review-2 P1): drop the setup-entry snapshot BEFORE
//   the destructive restart below. The modification gate has already run (in
//   exitSetup(), pre-destruction); a lingering snapshot here could re-trigger
//   the confirm dialog from this function's tail toggleSetup() call AFTER
//   moveRecords/stateHistory were rebuilt. _resetGameUIState() (the very next
//   statement) clears it too — this explicit line anchors the requirement at
//   the point where the destruction begins.
if(typeof window!=='undefined')window._setupEntrySnap=null;
// v1.1.0 Phase 53: Call _resetGameUIState() to clear ALL stale UI state
// from the previous game — same as _applyImportedFEN and importPGN.
// Without this, the following would leak from the previous game:
// - _cachedOriginalPGN (old PGN text → stats page / PGN export pollution)
// - playerWhite/playerBlack (old player names from PGN import)
// - _visualAnnotationsCache (old [%csl]/[%cal] → new game's PGN export)
// - _aiBarInfo/_hintBarInfo/hintText (old AI/hint bar text)
// - _cachedStatus/_cachedStatusKey (old game status cache)
// - isAIThinking/_aiSafetyTimerId (AI thinking state)
// - _evalLoading/_sfEvalReady/_ponderGen (engine eval state)
// - showResignConfirm/_resignWinnerColor (resign state)
// - cachedCtrlKey (control map cache key)
// - _redoStack (old redo entries)
// - _mlistScrollState (old scroll position)
// - gameClockTimerId (old clock timer)
_resetGameUIState();
// v1.1.1 Phase 61: The manual clears below were redundant with the old
//   _resetGameUIState and are now fully covered by it (it clears
//   _pendingEngineSANs/_pendingEnginePVs, reviewCritical, _cachedOriginalPGN,
//   playerWhite/playerBlack, _ecoRecCache, _sfEval/_sfDepth/etc,
//   _evalLoading, _needNewGameForEngine, _tbLoading, _tbRetryCount, etc).
//   Removed to avoid duplication.
if(typeof _updateEvalDisplay==='function')_updateEvalDisplay();
// as the new starting position (step 0). This means:
// - moveRecords is cleared (no move history from before setup)
// - stateHistory is reset with the setup position as the initial state
// - reviewBaseState is set to the setup position
// - lastMove is cleared
// - _redoStack is cleared
// This ensures the user starts fresh from the setup position.
// v1.0.3: Cache the setup position FEN for PGN export with [FEN]/[SetUp] headers.
// v1.0.8 PHASE 3: If the setup position has castle rights on non-standard squares
// (king not on e1/e8, or rook not on a1/h1/a8/h8), use Shredder-FEN castling
// notation (file letters) instead of standard KQkq. Standard KQkq is ambiguous
// in that case — it would imply rook on h1/a1 etc., which is not the actual
// position. Shredder notation explicitly names the rook's source file, so the
// position can be losslessly round-tripped through PGN/FEN.
// v1.2.3 round-36 (dedup + robustness): replaced the inline king-position +
//   corner-rook checks (an UNFIXED copy of _needsShredderFEN that missed
//   the v1.2.3 round-21 per-color gating fix) with a single call to
//   _needsShredderFEN(gameState). Behavior is now byte-for-byte identical
//   across all 4 Shredder-detection sites (tablebase._applyImportedFEN,
//   ai-bridge.generateFEN, this site, and the Chess960-mode detection
//   below).
if(typeof _setupFEN!=='undefined'&&typeof generateFEN==='function'){
  if(typeof _setSetupFEN==='function')_setSetupFEN(generateFEN(gameState));
  if(typeof toShredderCastling==='function'&&typeof _needsShredderFEN==='function'&&gameState.castlingRights){
    if(_needsShredderFEN(gameState)){
      const parts=_setupFEN.split(' ');
      if(parts.length>=3){
        parts[2]=toShredderCastling(gameState.castlingRights,gameState.board);
        if(typeof _setSetupFEN==='function')_setSetupFEN(parts.join(' '));
      }
    }
  }
}
// v1.0.3: Track the setup position's starting move number for display.
// When the user places pieces in setup mode, gameState.fullMoveNumber is
// preserved from the FEN-derived or default value (typically 1). Setting
// this explicitly ensures the move list uses correct numbering even when
// the user starts from a FEN with fullMoveNumber>1.
if(typeof _importedStartMoveNum!=='undefined'){
  _importedStartMoveNum=(gameState.fullMoveNumber&&gameState.fullMoveNumber>0)?gameState.fullMoveNumber:1;
}
// v1.0.8 PHASE 29 (task 4 defensive check): Assert that validateSetupPosition
//   has left castlingRights and enPassantTarget in a consistent state before
//   we snapshot the state into stateHistory/reviewBaseState. If any of these
//   invariants are violated, fix them defensively rather than crash. This
//   guards against future regressions in _validateSetupCastleMarks /
//   _validateSetupEpMark that might leave the state half-mutated.
if(!gameState.castlingRights||typeof gameState.castlingRights!=='object'){
  console.warn('[exitSetup] castlingRights missing after validation — restoring defaults');
  gameState.castlingRights={whiteKingside:false,whiteQueenside:false,blackKingside:false,blackQueenside:false};
}
if(gameState.enPassantTarget){
  if(typeof gameState.enPassantTarget!=='object'||typeof gameState.enPassantTarget.row!=='number'||typeof gameState.enPassantTarget.col!=='number'||gameState.enPassantTarget.row<0||gameState.enPassantTarget.row>7||gameState.enPassantTarget.col<0||gameState.enPassantTarget.col>7){
    console.warn('[exitSetup] enPassantTarget malformed after validation — clearing');
    gameState.enPassantTarget=null;
  }
}
// Setup commit starts a NEW repetition history: no count from the previous
// game may survive, and the committed position itself is the first occurrence.
// v1.2.4 round-124 (B8-14): the previous game's "history could not be rebuilt" marker
//   must not survive either — cloneS() copies it into every later state, which would
//   disable threefold claims and the fivefold draw for this NEW game (whose history
//   is fully known: one occurrence). Ordinary move clones and the original game's
//   restore keep the marker.
gameState.repetitionUnknown=false;
gameState.posCount=new Map([[gameState.posKey,1]]);
// v1.2.4 round-124 (P14): _resetGameUIState() already nulled the old clocks.
//   NONE are rebuilt here — the previous game's dlgTimeControl must never leak
//   into a game the user has not started yet. _askSetupGameStart() asks.
moveRecords=[];
setStateHistory([{state:cloneS(gameState),selectedSquare:null,legalMvs:[],moveRecords:[],lastMove:null,gameOver:null,clocks:_snapshotClocks()}]);
lastMove=null;
_redoStack=[];
gameOver=null;_gameOverStatusKey=null;
gameOverSoundPlayed=false;
_ecoEnabled=false; // Setup mode — disable ECO recognition
// v1.2.4 round-100 (T-26): publish through the owner's setter — after a
//   setup commit the position is not the standard array, so the AI must
//   not apply a standard ECO continuation to it.
if(typeof setEcoEnabled==='function')setEcoEnabled(false);
// Clear the setup-mode transient input fields. setupEpMark and
// setupCastleMarks are the user's marker placements during setup; after
// validation, the authoritative state is enPassantTarget / castlingRights
// (set by _validateSetupEpMark / _validateSetupCastleMarks). These
// transient fields are setup-only and must not leak into play/review mode.
gameState.setupEpMark=null;
gameState.setupCastleMarks=new Set();
reviewBaseState=cloneS(gameState);
_reviewEvalCache.clear();_reviewEvalRequestedStep=-1; // Clear eval cache on board setup complete
// v1.0.8 PHASE 4: Enable UCI_Chess960 on the engine if the setup position
// has any castling rights on non-standard squares (king not on e1/e8, or a
// castle-right rook not on a1/h1/a8/h8). Without UCI_Chess960=true, the
// engine cannot correctly interpret castling in such positions — it would
// assume standard king-on-e1/rook-on-a1h1 castling and either fail to
// generate castling moves or produce illegal ones.
// We ALSO keep UCI_Chess960 enabled for explicit Chess960 games (already
// handled in startGame). For standard-position setups we leave it disabled
// to preserve compatibility with the engine's standard-FEN parsing.
// v1.2.3 round-36 (dedup + robustness): replaced the inline king-position +
//   corner-rook checks (an UNFIXED copy of _needsShredderFEN that missed
//   the v1.2.3 round-21 per-color gating fix) with a single call to
//   _needsShredderFEN(gameState).
if(typeof setChess960Mode==='function'&&typeof isChess960Mode==='function'&&typeof _needsShredderFEN==='function'){
  const _needsChess960=_needsShredderFEN(gameState);
  // Only call setChess960Mode if the desired state differs from the current
  // state, to avoid an unnecessary engine stop/wait cycle.
  if(_needsChess960&&!isChess960Mode()){
    setChess960Mode(true);
    if(gameVariant !== undefined)gameVariant='chess960'; // treat as Chess960 for PGN export
  }else if(!_needsChess960&&isChess960Mode()&&gameVariant!=='chess960'){
    // Setup produced a standard position — disable Chess960 mode unless we're
    // in an explicit Chess960 game (gameVariant === 'chess960').
    // v1.2.4 round-153: the guard above now MATCHES this comment; an explicit
    //   Chess960 game keeps the engine mode and its SP-ID even with no castling rights.
    setChess960Mode(false);
    // v1.2.3 round-23 (Q1 fix): clear gameSPID too. Previously the previous
    //   game's SP-ID persisted when a non-Chess960 setup was applied, so
    //   PGN export / Shredder-FEN generation could read a stale SP-ID.
    if(typeof gameSPID!=='undefined')gameSPID=null;
  }
}
// v1.0.2 FIX: Black-to-move opening move record fix.
// If the setup position has black to move, prepend null placeholder so the first
// real move (black's) lands in the black slot, not the white slot.
_prependBlackToMovePlaceholder();
// v1.2.4 round-163 (C1-3): exit setup with pending=true so _finishToggleSetupExit()
// skips clock resume/eval/AI; the tail below finishes them with the chosen clock.
if(typeof setSetupStartPending==='function')setSetupStartPending(true);
// v1.2.4 round-169 (#34): leave setup explicitly — a legacy pending-start recovery can sit
//   outside setup mode, where toggleSetup() would ENTER setup instead of leaving it.
if(typeof setupMode!=='undefined'&&setupMode)toggleSetup();
else if(typeof _finishToggleSetupExit==='function')_finishToggleSetupExit(null);
if(typeof setSetupStartPending==='function')setSetupStartPending(false);
if(typeof setDlgTimeControl==='function'&&tc)setDlgTimeControl(tc);
if(typeof initGameClocks==='function')initGameClocks();
// v1.2.4 round-124 (B5-12): the first move's elapsed time starts HERE — the
//   wait in this dialog is not thinking time and must not reach %emt.
if(typeof setTurnStartTime==='function')setTurnStartTime(_monoNow());
// The initial undo snapshot was taken before the choice — refresh its clocks.
if(Array.isArray(stateHistory)&&stateHistory.length&&typeof _snapshotClocks==='function')stateHistory[0].clocks=_snapshotClocks();
if(typeof render==='function')render();
if(typeof requestEngineEval==='function')requestEngineEval();
if(!gameOver&&gameState.currentTurn!==playerColor&&typeof doAIMove==='function'){doAIMove();}
}

function setupClick(r,c){
if(!setupMode||isAIThinking)return;
// v1.2.4 round-154 (N57/N58): with no piece tool and no marker tool the click changes
//   nothing, so it must not clear the redo stack or push a no-op undo entry.
if(!setupPiece&&!setupMarkerMode)return;
HapticManager.fire('PIECE_SELECT');
// v1.0.8: Snapshot must also capture setupCastleMarks + setupEpMark so that
// undo/redo correctly restores the marker state alongside the board.
if(!gameState.setupCastleMarks)gameState.setupCastleMarks=new Set();
if(typeof gameState.setupEpMark==='undefined')gameState.setupEpMark=null;
// Save snapshot before each modification for undo
setupRedoStack=[];setupHistory.push({
  board:gameState.board.map(row=>row.map(cell=>cell?{...cell}:null)),
  wk:gameState.wk?{...gameState.wk}:null,
  bk:gameState.bk?{...gameState.bk}:null,
  castlingRights:{...gameState.castlingRights},
  currentTurn:gameState.currentTurn,
  hash:gameState.hash,
  setupCastleMarks:new Set(gameState.setupCastleMarks),
  setupEpMark:gameState.setupEpMark?{...gameState.setupEpMark}:null
});
if(setupHistory.length>50)setupHistory.shift();
// v1.0.8 PHASE 6: Marker mode and piece selection are INDEPENDENT.
// If BOTH are active, we apply the piece first, then toggle the marker.
// If only one is active, only that action is taken.
// Delete mode is exclusive — it clears the square and its markers.
if(setupPiece==='delete'){
if(gameState.board[r][c]&&gameState.board[r][c].type==='king'){
if(gameState.board[r][c].color==='white')gameState.wk=null;
else gameState.bk=null;
}
// v1.0.8: When deleting a piece, also clear any castle/ep markers on that square.
const key=String(r*8+c);
gameState.setupCastleMarks.delete(key);
if(gameState.setupEpMark&&gameState.setupEpMark.row===r&&gameState.setupEpMark.col===c)gameState.setupEpMark=null;
gameState.board[r][c]=null;_refreshStateAfterSetup(gameState);render();return
}
// Place piece if a piece is selected (not delete, not null)
if(setupPiece&&setupPiece!=='delete'){
// v1.2.3 round-48 (BUG-4): setupColor may be null after the new back-button
//   color-cancel branch in handleBackPress — default to 'white' so a placed
//   piece never gets color:null (SYM[null] would crash the board render).
const _effSetupColor=setupColor||'white';
if(setupPiece==='king'){
// Remove existing king of same color before placing new one
if(_effSetupColor==='white'&&gameState.wk){gameState.board[gameState.wk.row][gameState.wk.col]=null;gameState.wk=null}
else if(_effSetupColor==='black'&&gameState.bk){gameState.board[gameState.bk.row][gameState.bk.col]=null;gameState.bk=null}
}
gameState.board[r][c]={type:setupPiece,color:_effSetupColor};
if(setupPiece==='king'){
if(_effSetupColor==='white')gameState.wk={row:r,col:c};
else gameState.bk={row:r,col:c};
}
_refreshStateAfterSetup(gameState);
// v1.0.8 PHASE 6: do NOT return here — fall through to marker toggle.
}
// Toggle marker if a marker mode is active
if(setupMarkerMode==='castle'){
  // Toggle castle marker on this square. Validation happens on "Done".
  const key=String(r*8+c);
  if(gameState.setupCastleMarks.has(key))gameState.setupCastleMarks.delete(key);
  else gameState.setupCastleMarks.add(key);
  setupErrors=[]; // clear stale errors so user sees fresh state
  render();return;
}
if(setupMarkerMode==='ep'){
  // Toggle ep marker. Only one allowed — clicking another square moves it.
  if(gameState.setupEpMark&&gameState.setupEpMark.row===r&&gameState.setupEpMark.col===c){
    gameState.setupEpMark=null;
  }else{
    gameState.setupEpMark={row:r,col:c};
  }
  setupErrors=[];
  render();return;
}
// If we placed a piece but no marker mode, render now (every other path returned above).
if(setupPiece&&setupPiece!=='delete'){render();return}
}

function undoSetupClick(){
if(!setupMode||setupHistory.length===0)return;
// Save current state to redo stack before undoing
var _curSnap={board:gameState.board.map(r=>r.map(c=>c?{...c}:null)),wk:gameState.wk?{...gameState.wk}:null,bk:gameState.bk?{...gameState.bk}:null,castlingRights:{...gameState.castlingRights},currentTurn:gameState.currentTurn,hash:gameState.hash,setupCastleMarks:new Set(gameState.setupCastleMarks||[]),setupEpMark:gameState.setupEpMark?{...gameState.setupEpMark}:null};
setupRedoStack.push(_curSnap);if(setupRedoStack.length>50)setupRedoStack.shift();
const snap=setupHistory.pop();
gameState.board=snap.board;gameState.wk=snap.wk;gameState.bk=snap.bk;gameState.castlingRights=snap.castlingRights;gameState.currentTurn=snap.currentTurn;
// v1.0.8: Restore marker state from snapshot
gameState.setupCastleMarks=snap.setupCastleMarks?new Set(snap.setupCastleMarks):new Set();
gameState.setupEpMark=snap.setupEpMark?{...snap.setupEpMark}:null;
_refreshStateAfterSetup(gameState);
render();
}

function redoSetupClick(){if(!setupMode||setupRedoStack.length===0)return;
const snap=setupRedoStack.pop();
setupHistory.push({board:gameState.board.map(r=>r.map(c=>c?{...c}:null)),wk:gameState.wk?{...gameState.wk}:null,bk:gameState.bk?{...gameState.bk}:null,castlingRights:{...gameState.castlingRights},currentTurn:gameState.currentTurn,hash:gameState.hash,setupCastleMarks:new Set(gameState.setupCastleMarks||[]),setupEpMark:gameState.setupEpMark?{...gameState.setupEpMark}:null});
if(setupHistory.length>50)setupHistory.shift();
gameState.board=snap.board.map(r=>r.map(c=>c?{type:c.type,color:c.color}:null));
gameState.wk=snap.wk?{...snap.wk}:null;gameState.bk=snap.bk?{...snap.bk}:null;
gameState.castlingRights={...snap.castlingRights};
gameState.currentTurn=snap.currentTurn;
gameState.hash=snap.hash;
// v1.0.8: Restore marker state from redo snapshot
gameState.setupCastleMarks=snap.setupCastleMarks?new Set(snap.setupCastleMarks):new Set();
gameState.setupEpMark=snap.setupEpMark?{...snap.setupEpMark}:null;
setupErrors=[];render();}

/**
 * Start a new game based on dialog settings.
 * Called from the new game dialog button "开始游戏".
 */
// v1.0.2: PGN save prompt — called before clearing move records.
// Checks if there are any moves; if so, shows a "💾是否保存PGN文件？" dialog.
// The callback is executed after the user chooses (or immediately if no moves).
function _withPGNSaveCheck(callback){
  // v1.2.4 round-158 (N21): while a save-then-continue export awaits its receipt the
  //   skip flag is held set; refuse instead of letting the next action bypass the prompt.
  if(_pgnExportPendingAction||_pgnExportStaleTimer){
    showSavePGNPrompt=false;
    _pendingActionAfterSave=null;
    _skipPGNSavePrompt=false;
    try{showToast(T('pgn_save_busy'),3750);}catch(e){console.warn('[UI]',e?.message?e.message:e);}
    render();
    // v1.2.4 round-160 (N25): tell the caller this action was refused (not taken over).
    return false;
  }
  if(_skipPGNSavePrompt||!moveRecords||!moveRecords.some(function(r){return r!=null;})){
    callback();
    return true;
  }
  _pendingActionAfterSave=callback;
  showSavePGNPrompt=true;
  render();
  return true;
}

function _savePGNYes(){
  showSavePGNPrompt=false;
  // v1.2.4 round-154 (N59): the export receipt carries no request id, so a second
  //   "save then continue" would be settled by the FIRST export's late receipt and
  //   replace the game before its own file was written. Refuse it instead.
  if(_pgnExportPendingAction||_pgnExportStaleTimer){
    _pendingActionAfterSave=null;
    _skipPGNSavePrompt=false;
    try{showToast(T('pgn_save_busy'),3750);}catch(e){console.warn('[UI]',e?.message?e.message:e);}
    render();
    return;
  }
  _skipPGNSavePrompt=true;
  // v1.1.1 Phase 66: exportPGNToFile now shows an annotation dialog (async).
  //   We must defer the pending action until AFTER the dialog is dismissed,
  //   not on a fixed 200ms timer. The annotation dialog's callback handles
  //   the export; we schedule the pending action to run after the dialog
  //   is dismissed by wrapping it in a function that checks if the dialog
  //   is still active.
  var cb=_pendingActionAfterSave;
  _pendingActionAfterSave=null;
  // v1.2.4 round-153 (O03): park the pending action BEFORE the export starts. The
  //   annotation answer only REQUESTS the write (the SAF picker is still open), so the
  //   follow-up may run only on this export's success receipt — onPGNExported(true).
  // v1.2.4 round-163 (C1-5/C1-6): this save-then-continue path forces variation
  // inclusion (without touching the global showVariations preference) and passes
  // its pending token so the snapshot is refreshed right before PGN construction.
  let _saveExportToken=null;
  if(cb)_saveExportToken=_pgnSaveAwaitReceipt(cb);
  try{exportPGNToFile(true,_saveExportToken);}catch(e){console.warn('PGN export during save prompt failed',e);_pgnExportReceipt(false);}
  if(typeof window!=='undefined')window._pgnExportDialogResult=undefined;
  if(cb){
    // Wait for the annotation dialog to be dismissed before executing cb.
    // Poll every 200ms; if dialog is not active (never opened or dismissed),
    // execute immediately.
    // v1.2.3 round-30 (robustness): cap at 50 iterations (10s). If the
    //   dialog flag is never cleared (e.g. dismiss callback fails to fire),
    //   execute cb anyway and reset _skipPGNSavePrompt — prevents an
    //   unbounded polling loop that leaks memory across the session.
    // v1.2.4 round-160 (N23): this poll may only settle its OWN registration.
    const _myExportToken=_pgnExportPendingToken;
    let _polls=0;
    const MAX_POLLS=50;
    function _waitForDialog(){
      if(_pgnExportPendingToken!==_myExportToken)return;
      const _active=typeof _pgnExportDialogActive!=='undefined'&&_pgnExportDialogActive;
      if(_active&&_polls<MAX_POLLS){
        _polls++;
        setTimeout(_waitForDialog,200);
        return;
      }
      // v1.2.4 round-136: still open after 10 s, or explicitly cancelled → the export
      //   was never requested, so the action is abandoned and the game is kept.
      // v1.2.4 round-153 (O03): a CONFIRMED export is no longer run from here — the
      //   parked action waits for onPGNExported instead (success starts the follow-up,
      //   cancel/failure/timeout keeps the current game).
      if(_active||(typeof window!=='undefined'&&window._pgnExportDialogResult===null)){
        console.warn('[UI] _savePGNYes: the PGN export was not confirmed — the pending action is abandoned.');
        _pgnExportReceipt(false);
      }
    }
    setTimeout(_waitForDialog,200);
  }else{
    _skipPGNSavePrompt=false;
  }
  render();
}

// v1.2.4 round-153 (O03): the save-then-continue follow-up waits for the export receipt.
let _pgnExportPendingAction=null;
let _pgnExportPendingTimer=0;
// v1.2.4 round-154 (N59): a timed-out export may still report back later. Until that receipt
//   (or a bounded grace) has passed, a new follow-up could be settled by it — so the slot is
//   guarded, not just the pending action.
let _pgnExportStaleTimer=0;
// v1.2.4 round-156 (N07/N08): the timed-out export's id, so its late receipt can end the
//   grace window above without running the follow-up that was already cancelled.
let _pgnExportStaleId=null;
// v1.2.4 round-155 (N12/N13): identity of the export this parked action waits for; the
//   native picker announces it via onPGNExportStarted before it can report back.
let _pgnExportPendingId=null;
// v1.2.4 round-158 (N48/N24-N26): the game generation and move count this parked
//   follow-up applies to; a replacement game or later moves invalidate it.
let _pgnExportPendingGen=null;
let _pgnExportPendingMoves=null;
// v1.2.4 round-159 (N51/N52): the move LINE itself, so an equal-length undo+new line is not replaced.
let _pgnExportPendingSeq=null;
// v1.2.4 round-160 (N12): the exported [Result] too — a clock timeout changes it without a move.
let _pgnExportPendingResult=null;
// v1.2.4 round-160 (N23): one identity per registration, so an older dialog poll cannot settle
//   a later parked action (the same callback may be registered twice).
let _pgnExportPendingToken=0;
// v1.2.4 round-166 (CR#07): completeness snapshot of the built PGN (clock/time/annotation
//   tags + their source signatures). The receipt rejects a truncated export and a game
//   whose clock/time/annotation source changed after construction.
let _pgnExportPendingIntegrity=null;
// v1.2.4 round-167 (K41): whether THIS parked action's own export has been requested yet (set
//   when its annotation answer actually builds the PGN). A start receipt that arrives earlier
//   belongs to a normal export still in flight and must not bind the parked action.
let _pgnExportPendingRequested=false;
function _pgnExportMoveSeq(){
  if(typeof moveRecords==='undefined'||!Array.isArray(moveRecords))return null;
  // v1.2.4 round-160 (N24): isCastling separates a plain king move from a Chess960 castle
  //   with the same from/to/promotion.
  // v1.2.4 round-167 (K37/K40): every field the serializer reads from a record travels in the
  //   signature, so a variation/comment added after construction also invalidates it.
  return moveRecords.map(function(r){
    if(r==null)return '-';
    return JSON.stringify([r.from,r.to,r.promotion||null,!!r.isCastling,
      r.notation||null,r.comment||null,r.time==null?null:String(r.time),
      typeof r.clockSec==='number'?r.clockSec:null,r.variations||null]);
  }).join('|');
}
function _pgnExportResultNow(){
  try{return (typeof _deriveGameResult==='function')?_deriveGameResult():null;}catch(e){return null;}
}
function _pgnExportClockTimeSig(){
  return (typeof moveRecords!=='undefined'&&Array.isArray(moveRecords)?moveRecords:[]).map(function(r){
    if(!r)return '-';
    return JSON.stringify([typeof r.clockSec==='number'?r.clockSec:null,r.time==null?null:String(r.time)]);
  }).join('|');
}
function _pgnExportAnnotationsSig(includeAnn){
  // v1.2.4 round-169 (#12): sign the annotation TEXT the serializer would write for the steps
  //   this export covers (0..moveRecords.length) under the SAME include-annotations option.
  //   Depth/seldepth/WDL/mateConfirmed/terminal flags all change [%eval] or the initial /
  //   every-5-moves comment; steps outside the export and unticked annotations must not block.
  const parts=[];
  try{
    const recs=(typeof moveRecords!=='undefined'&&Array.isArray(moveRecords))?moveRecords:[];
    if(includeAnn&&typeof _reviewEvalCache!=='undefined'&&_reviewEvalCache&&typeof _reviewEvalCache.keys==='function'){
      const _off=(typeof _importedStartMoveNum!=='undefined'&&_importedStartMoveNum>0)?_importedStartMoveNum:1;
      for(let i=0;i<=recs.length;i++){
        if(i>0&&!recs[i-1])continue; // the serializer skips null (skipped-token) records
        const e=typeof _reviewEvalCache.peek==='function'?_reviewEvalCache.peek(i):null;
        if(!e)continue;
        const tag=typeof formatEvalTag==='function'?formatEvalTag(e):'';
        const _annStep=(i===0)||((_off+Math.floor((i-1)/2))%5===0);
        const ann=(_annStep&&typeof formatEvalAnnotation==='function')?formatEvalAnnotation(e):'';
        parts.push('e'+String(i)+':'+JSON.stringify([tag,ann,e.kind||null,e.result||null,e.mateConfirmed===true]));
      }
    }
  }catch(e){console.warn('[UI]',e?.message?e.message:e);}
  try{
    // v1.2.4 round-167 (K38): [%csl]/[%cal] come from the visual-annotation cache, not from a
    //   move record — a change there must invalidate the receipt too (only when exported).
    if(includeAnn&&typeof _visualAnnotationsCache!=='undefined'&&_visualAnnotationsCache&&typeof _visualAnnotationsCache.keys==='function'){
      for(const k of _visualAnnotationsCache.keys()){
        const va=_visualAnnotationsCache.get(k)||null;
        if(!va&&k!=='_initial')continue;
        parts.push('v'+String(k)+':'+(va?JSON.stringify([va.csl||null,va.cal||null]):'null'));
      }
    }
  }catch(e){console.warn('[UI]',e?.message?e.message:e);}
  // v1.2.4 round-168 (A00 pre-fix, Sonar javascript:S2871): explicit code-unit comparator —
  //   identical order to the default string sort.
  parts.sort(function(a,b){return a<b?-1:(a>b?1:0);});
  return parts.join(';');
}
function _pgnExportHasSerializableEval(recs){
  try{
    if(typeof _reviewEvalCache==='undefined'||!_reviewEvalCache)return false;
    if(!(typeof _reviewEvalCache.size==='number'&&_reviewEvalCache.size>0))return false;
    if(typeof _reviewEvalCache.peek!=='function'||typeof formatEvalTag!=='function')return true;
    // v1.2.4 round-167 (K39): a terminal entry (draw / resignation / timeout) writes no
    //   [%eval] tag at all, so only an entry the serializer can actually tag makes it required.
    //   Step 0 is the pre-move comment, steps 1..len are the per-move ones.
    for(let i=0;i<=recs.length;i++){
      if(formatEvalTag(_reviewEvalCache.peek(i)))return true;
    }
    return false;
  }catch(e){return false;}
}
function _pgnExportMainlineMoves(text){
  // v1.2.4 round-169 (#13/#29/#30): mainline half-moves with their OWN comment, in order.
  //   Variations (...) are skipped entirely (their tags must never stand in for a mainline
  //   tag) and comments attach to the preceding mainline move. Move numbers, NAGs and the
  //   result token are not moves.
  const out=[];
  const raw=typeof text==='string'?text:'';
  const sep=raw.indexOf('\n\n');
  let body=sep>=0?raw.slice(sep+2):raw;
  if(sep<0){
    // No blank line (header-only blocks in fixtures): drop the leading tag lines so they are
    // not mistaken for mainline moves.
    const lines=raw.split('\n');
    let li=0;
    while(li<lines.length){
      const t=lines[li].trim();
      if(t&&t.charAt(0)==='['&&t.charAt(t.length-1)===']'){li++;continue;}
      break;
    }
    body=lines.slice(li).join('\n');
  }
  let i=0;
  while(i<body.length){
    const ch=body.charAt(i);
    if(ch==='('){
      let depth=0;
      while(i<body.length){
        const c=body.charAt(i);
        if(c==='{'){const e=body.indexOf('}',i+1);i=e<0?body.length:e+1;continue;}
        if(c==='(')depth++;
        else if(c===')')depth--;
        i++;
        if(depth<=0)break;
      }
      continue;
    }
    if(ch==='{'){
      const e=body.indexOf('}',i+1);
      const cbody=e<0?body.slice(i+1):body.slice(i+1,e);
      if(out.length)out[out.length-1].comment+=' '+cbody;
      i=e<0?body.length:e+1;
      continue;
    }
    if(/\s/.test(ch)){i++;continue;}
    let j=i;
    while(j<body.length){
      const c=body.charAt(j);
      if(/\s/.test(c)||c==='{'||c==='('||c===')')break;
      j++;
    }
    const tok=body.slice(i,j);
    i=j;
    if(/^\d+\.+$/.test(tok)||tok==='1-0'||tok==='0-1'||tok==='1/2-1/2'||tok==='*'||/^\$\d+$/.test(tok))continue;
    out.push({san:tok,comment:''});
  }
  return out;
}
function _pgnExportStepTagsOk(text,recs,timed){
  // v1.2.4 round-167 (K37) / round-169 (#13/#29/#30): compare the built text with the tags the
  //   serializer must write for each record that carries source data, at THAT record's mainline
  //   move. A global text.indexOf() accepted a tag written for another move (or inside a
  //   variation) when two moves share the same value.
  try{
    const moves=_pgnExportMainlineMoves(text);
    let mi=0;
    for(let i=0;i<recs.length;i++){
      const r=recs[i];
      if(!r)continue;
      const mv=moves[mi++];
      if(!mv)return false;
      if(timed){
        if(typeof r.clockSec==='number'&&typeof formatClkTag==='function'){
          const t=formatClkTag(r.clockSec);
          if(t&&mv.comment.indexOf(t)<0)return false;
        }
      }else if(r.time&&typeof formatEmtTag==='function'){
        const t=formatEmtTag(Number.parseFloat(r.time));
        if(t&&mv.comment.indexOf(t)<0)return false;
      }
    }
    return mi===moves.length;
  }catch(e){console.warn('[UI]',e?.message?e.message:e);}
  return true;
}
function _pgnSaveRecordBuilt(token,pgn,includeAnn){
  if(token===undefined||token===null)return false;
  if(token!==_pgnExportPendingToken||!_pgnExportPendingAction)return false;
  const recs=(typeof moveRecords!=='undefined'&&Array.isArray(moveRecords))?moveRecords:[];
  const hasMoves=recs.some(Boolean);
  const timed=typeof gameClocks!=='undefined'&&!!gameClocks;
  const needClk=timed&&hasMoves;
  const needEmt=!timed&&recs.some(function(r){return r&&r.time;});
  const needEval=!!includeAnn&&_pgnExportHasSerializableEval(recs);
  const text=typeof pgn==='string'?pgn:'';
  _pgnExportPendingIntegrity={
    pgnOk:text.length>0&&/^\s*\[Event\s+"/.test(text),
    clockOk:!needClk||text.indexOf('[%clk ')>=0,
    timeOk:!needEmt||text.indexOf('[%emt ')>=0,
    annOk:!needEval||text.indexOf('[%eval ')>=0,
    stepOk:_pgnExportStepTagsOk(text,recs,timed),
    clockSig:_pgnExportClockTimeSig(),
    annSig:_pgnExportAnnotationsSig(includeAnn),
    includeAnn:!!includeAnn
  };
  return true;
}
function _pgnSaveAwaitReceipt(cb){
  _pgnExportPendingAction=cb;
  _pgnExportPendingIntegrity=null;
  _pgnExportPendingId=null;
  _pgnExportPendingRequested=false;
  _pgnExportPendingGen=(typeof _pgnImportGeneration==='undefined')?null:_pgnImportGeneration;
  _pgnExportPendingMoves=(typeof moveRecords!=='undefined'&&Array.isArray(moveRecords))?moveRecords.length:null;
  _pgnExportPendingSeq=_pgnExportMoveSeq();
  _pgnExportPendingResult=_pgnExportResultNow();
  _pgnExportPendingToken++;
  const _registeredToken=_pgnExportPendingToken;
  showSavePGNPrompt=false;
  _pendingActionAfterSave=null;
  if(_pgnExportPendingTimer)clearTimeout(_pgnExportPendingTimer);
  // shortcut: a picker that never reports back would strand the action; cancel (keep
  // the game) is the safe outcome, so bound the wait — upgrade if a slower flow exists.
  _pgnExportPendingTimer=setTimeout(function(){
    _pgnExportPendingTimer=0;
    const _timedOutId=_pgnExportPendingId;
    _pgnExportReceipt(false);
    // the abandoned export can still deliver its receipt: refuse follow-ups for one more
    // window instead of letting that receipt settle them (set AFTER the local settle,
    // which clears both timers).
    _pgnExportStaleId=_timedOutId;
    _pgnExportStaleTimer=setTimeout(function(){_pgnExportStaleTimer=0;_pgnExportStaleId=null;},60000);
  },60000);
  return _registeredToken;
}
// v1.2.4 round-163 (C1-6): the annotation dialog can stay open while the AI moves.
// Refresh the parked receipt snapshot at the SAME synchronous instant as
// _buildPGNString() (inside the export callback), so the validation still rejects
// any move arriving AFTER construction but does not misjudge pre-build changes.
function _pgnSaveRefreshSnapshot(token){
  if(token===undefined||token===null)return false;
  if(token!==_pgnExportPendingToken||!_pgnExportPendingAction)return false;
  // v1.2.4 round-167 (K41): the annotation answer is in — THIS action's picker request follows.
  _pgnExportPendingRequested=true;
  _pgnExportPendingIntegrity=null;
  _pgnExportPendingGen=(typeof _pgnImportGeneration==='undefined')?null:_pgnImportGeneration;
  _pgnExportPendingMoves=(typeof moveRecords!=='undefined'&&Array.isArray(moveRecords))?moveRecords.length:null;
  _pgnExportPendingSeq=_pgnExportMoveSeq();
  _pgnExportPendingResult=_pgnExportResultNow();
  return true;
}
function _pgnExportStarted(requestId){
  if(requestId==null)return;
  // v1.2.4 round-167 (K41): a start receipt that arrives before THIS parked action's own
  //   export was requested belongs to a normal export still in flight — binding it would let
  //   that export's receipt run the follow-up and discard the current game.
  if(!_pgnExportPendingRequested)return;
  // v1.2.4 round-158 (N22/N23): a normal export started while a save-then-continue
  //   export is already identified must not replace its id.
  if(_pgnExportPendingAction&&_pgnExportPendingId==null)_pgnExportPendingId=requestId;
}
function _pgnExportReceipt(ok,requestId){
  // v1.2.4 round-176 (B-14): an id-less receipt is meaningful only while a parked
  //   action is actually waiting for it; otherwise it must not clear timers/slots
  //   that another flow just armed.
  if(requestId==null&&!_pgnExportPendingAction)return;
  if(requestId!=null){
    // v1.2.4 round-156 (N07/N08): the timed-out export reporting back ends its grace
    //   window, but its follow-up was cancelled and must not run.
    if(_pgnExportStaleId!=null&&requestId===_pgnExportStaleId){
      if(_pgnExportStaleTimer){clearTimeout(_pgnExportStaleTimer);_pgnExportStaleTimer=0;}
      _pgnExportStaleId=null;
      return;
    }
    // v1.2.4 round-155 (N12/N13): a receipt naming a different export belongs to an
    //   abandoned request and must not settle the one parked now. An id-less receipt
    //   (old APK) keeps the round-154 behaviour.
    if(requestId!==_pgnExportPendingId)return;
  }
  if(_pgnExportPendingTimer){clearTimeout(_pgnExportPendingTimer);_pgnExportPendingTimer=0;}
  if(_pgnExportStaleTimer){clearTimeout(_pgnExportStaleTimer);_pgnExportStaleTimer=0;}
  _pgnExportStaleId=null;
  const cb=_pgnExportPendingAction;
  const _gen=_pgnExportPendingGen;
  const _moves=_pgnExportPendingMoves;
  const _seq=_pgnExportPendingSeq;
  const _res=_pgnExportPendingResult;
  const _integ=_pgnExportPendingIntegrity;
  _pgnExportPendingAction=null;
  _pgnExportPendingId=null;
  _pgnExportPendingGen=null;
  _pgnExportPendingMoves=null;
  _pgnExportPendingSeq=null;
  _pgnExportPendingResult=null;
  _pgnExportPendingIntegrity=null;
  _pgnExportPendingRequested=false;
  _pgnExportPendingToken++;
  _skipPGNSavePrompt=false;
  if(!cb)return;
  if(!ok){
    try{showToast(T('pgn_save_followup_cancelled'),3750);}catch(e){console.warn('[UI]',e?.message?e.message:e);}
    return;
  }
  // v1.2.4 round-158 (N48/N24-N26): a matching id proves the file was written, not that
  //   the game or its moves are still the ones exported — keep the current game then.
  const _genNow=(typeof _pgnImportGeneration==='undefined')?null:_pgnImportGeneration;
  const _movesNow=(typeof moveRecords!=='undefined'&&Array.isArray(moveRecords))?moveRecords.length:null;
  if(_gen!==_genNow){
    console.warn('[UI] _pgnExportReceipt: the game was replaced while the export was pending — follow-up skipped.');
    return;
  }
  if(_moves!==_movesNow||_seq!==_pgnExportMoveSeq()){
    console.warn('[UI] _pgnExportReceipt: moves changed after the export — follow-up skipped, please save again.');
    try{showToast(T('pgn_save_followup_cancelled'),3750);}catch(e){console.warn('[UI]',e?.message?e.message:e);}
    return;
  }
  // v1.2.4 round-160 (N12): a clock timeout changes the result while the moves stay put — the
  //   saved file still reads '*', so keep the current game for a fresh save.
  if(_res!==_pgnExportResultNow()){
    console.warn('[UI] _pgnExportReceipt: the game result changed after the export — follow-up skipped, please save again.');
    try{showToast(T('pgn_save_followup_cancelled'),3750);}catch(e){console.warn('[UI]',e?.message?e.message:e);}
    return;
  }
  // v1.2.4 round-166 (CR#07): a receipt must also reject an export whose built PGN
  //   lost its clock/time/annotation tags (truncated build) or whose clock/time/eval
  //   source changed between construction and the receipt.
  if(!_integ||!_integ.pgnOk||!_integ.clockOk||!_integ.timeOk||!_integ.annOk||!_integ.stepOk
     ||_integ.clockSig!==_pgnExportClockTimeSig()
     ||_integ.annSig!==_pgnExportAnnotationsSig(_integ.includeAnn)){
    console.warn('[UI] _pgnExportReceipt: clock/time/annotation data was truncated or changed — follow-up skipped.');
    try{showToast(T('pgn_save_followup_cancelled'),3750);}catch(e){console.warn('[UI]',e?.message?e.message:e);}
    return;
  }
  try{cb();}catch(e){console.warn('[UI] pending action after PGN save failed:',e?.message??e);}
}

function _savePGNNo(){
  showSavePGNPrompt=false;
  _skipPGNSavePrompt=true;
  var cb=_pendingActionAfterSave;
  _pendingActionAfterSave=null;
  if(cb){cb();}
  setTimeout(function(){_skipPGNSavePrompt=false;},100);
  render();
}

// v1.0.4 LATEST: Cancel button — returns to the original screen WITHOUT
// clearing any cache or executing the pending action. The user stays exactly
// where they were before the save prompt appeared.
function _savePGNCancel(){
  showSavePGNPrompt=false;
  _pendingActionAfterSave=null; // discard the pending action — do NOT execute it
  // Do NOT set _skipPGNSavePrompt=true — we want the prompt to appear again
  // next time the user tries to start a new game / import FEN / import PGN.
  render();
}

/**
 * Handle Android back button press.
 * Closes open dialogs/overlays, exits review/setup modes.
 * v1.2.3 round-51 (BACK-A): full level-by-level (逐级) back routing.
 *   Every screen layer now responds to BACK in strict top-down visual order,
 *   and the root level (no overlay open) shows an exit-confirmation dialog
 *   instead of the old intentional no-op — the final "level" before leaving
 *   the app. The dialog itself is dismissible by BACK (treated as Cancel),
 *   mirroring the _setupExitDialog pattern.
 * v1.2.3 round-51 (BACK-B): the file-browser check moved ABOVE the four
 *   header dialogs (showEngineConfig/showNewGameDialog/showAboutPage/
 *   showImportDialog). The browser overlay is body-appended with an inner
 *   .dov (z-index 300, later in DOM order than #app's dialogs), so it
 *   always paints ON TOP of any open header dialog — BACK must close the
 *   topmost visible layer first. The old order closed the (covered)
 *   engine-config dialog first, an invisible change that made the first
 *   BACK press feel dead while the browser stayed open.
 */
function handleBackPress(){
  // v1.2.4 round-103 (T-20) + round-104 (T-06): BACK must close the VISIBLE
  //   topmost layer. The draw-claim prompt is rendered INSIDE #app as a plain
  //   `.dov` (z-index:300, ui.js _renderDrawClaimDialog), so EVERY body-appended
  //   full-screen overlay covers it. round-103 moved only exit-confirm and r94;
  //   the export-annotation (z:10000), setup-modified (z:10000) and
  //   partial-eval (z:100000) dialogs were still checked AFTER the claim, so a
  //   covered claim was silently declined and the visible dialog stayed open.
  //   The order below now follows the real stacking — highest z-index first —
  //   and only then the in-#app prompt.
  // v1.1.2 Phase 68: Partial-eval-coverage dialog — z-index:100000, the
  //   topmost overlay of all. BACK = Cancel.
  if(typeof _pgnPartialEvalDialogActive!=='undefined'&&_pgnPartialEvalDialogActive){
    if(typeof _pgnPartialEvalDialogDismiss==='function')_pgnPartialEvalDialogDismiss();
    return;
  }
  // v1.2.4 round-162 (B-03): save-failed second confirmation sits above the exit dialog.
  //   BACK = Cancel (stay in the game), matching its visible Cancel button.
  if(typeof window!=='undefined'&&typeof window._exitSaveFailDialogDismiss==='function'){
    window._exitSaveFailDialogDismiss();
    return;
  }
  // v1.2.3 round-51 (BACK-A): exit-confirmation dialog — body-appended
  //   z-index:10000 overlay. BACK = Cancel (stay in the app), matching its
  //   visible Cancel button and the backdrop click.
  if(typeof window!=='undefined'&&typeof window._exitConfirmDialogDismiss==='function'){
    window._exitConfirmDialogDismiss();
    return;
  }
  // v1.2.4 round-94: shared dialogs. BACK always executes the NEGATIVE
  //   choice (cancel / discard / later / no flip / do-not-enable), mirroring
  //   the existing _savePGNCancel / _exitConfirmDialogDismiss pattern.
  if(_r94DialogVisible!==undefined&&_r94DialogVisible){
    _r94DialogDismiss();
    return;
  }
  // v1.1.1 Phase 65: Export annotation dialog — body-appended z-index:10000.
  //   BACK = Cancel.
  if(typeof _pgnExportDialogActive!=='undefined'&&_pgnExportDialogActive){
    if(typeof _pgnExportDialogDismiss==='function')_pgnExportDialogDismiss();
    return;
  }
  // v1.2.3 round-49 (BUG-13): setup-modified confirm dialog — body-appended
  //   z-index:10000. BACK = Cancel (stay in setup mode; matches its visible
  //   Cancel button).
  if(typeof window!=='undefined'&&typeof window._setupExitDialogDismiss==='function'){
    window._setupExitDialogDismiss();
    return;
  }
  // v1.2.4 round-162 (B1): BACK cancels the setup-start dialog (stays in setup
//   mode) instead of being a no-op. Level ordering around this branch is unchanged.
  if(typeof window!=='undefined'&&window._setupStartOverlay){
    if(typeof _cancelSetupGameStart==='function')_cancelSetupGameStart();
    return;
  }
  // Promotion (z-index:320) paints above the draw-claim prompt (z-index:300).
  // BACK therefore dismisses promotion first; accepting/declining a covered
  // draw claim here would close the wrong layer.
  if(pendingPromotion){
    pendingPromotion=null;
    render();
    return;
  }
  // Back press = "Continue Playing" (declining the claim), matching the
  // dialog's secondary button and the product decision that the Android
  // back gesture must never silently ACCEPT a draw.
  if(typeof showDrawClaimPrompt!=='undefined'&&showDrawClaimPrompt){
    _declineDrawClaim();
    return;
  }
  // v1.0.8 UI: Save-PGN prompt — back button = Cancel (matches the visible
  // "Cancel" button behavior, so the user is not surprised by an implicit
  // Yes/No decision).
  if(showSavePGNPrompt){
    if(typeof _savePGNCancel==='function')_savePGNCancel();
    else{showSavePGNPrompt=false;render();}
    return;
  }
  if(showPGNCacheManager){
    _pgnCacheClose();
    return;
  }
  // v1.0.4 Rev27: Close resign confirmation dialog on back press
  if(showResignConfirm){
    showResignConfirm=false;
    render();
    return;
  }
  // v1.2.4 round-100 (T-38): the draw-claim prompt was moved to the
  //   TOP of this function — see the note there. It now matches the
  //   render order (ui.js _renderDialogs draws it last / on top).
  // v1.2.3 round-51 (BACK-B): file browser FIRST among the dialog-group
  //   checks — its overlay (body-appended, inner .dov z-index 300 later in
  //   DOM order) always paints on top of the header dialogs, so it is the
  //   topmost visible layer whenever it exists. Navigates up one directory
  //   level (history stack), or closes the browser at the root — full
  //   level-by-level back inside the browser itself.
  const fileBrowserOverlay=document.getElementById('_fileBrowserOverlay');
  if(fileBrowserOverlay){
    if(typeof _fileBrowserHandleBack==='function'){
      _fileBrowserHandleBack();
    }
    return;
  }
  if(showEngineConfig){
    showEngineConfig=false;
    render();
    return;
  }
  if(showNewGameDialog){
    showNewGameDialog=false;
    render();
    return;
  }
  if(showAboutPage){
    showAboutPage=false;
    render();
    return;
  }
  if(showImportDialog){
    showImportDialog=false;
    render();
    return;
  }
  // v1.0.8 PHASE 6 (moved in v1.2.3 round-48, BUG-4): If ANY setup-mode
  // selection is active (marker mode OR piece selection OR color selection),
  // back button cancels the selection first (instead of exiting setup). This
  // covers:
  //   - setupMarkerMode ('castle' / 'ep')
  //   - setupPiece (any piece type, including 'delete')
  //   - setupColor (the white/black placement-color choice)
  // The user presses back again to actually exit setup mode.
  // We cancel in priority order: marker mode → piece selection → color.
  // v1.2.3 round-48 (BUG-4): this block must stay BELOW all dialog/overlay
  //   checks (the dialog guards above and the file browser) — a visible
  //   dialog always outranks an invisible board selection. Only
  //   reviewMode/setupMode exit remain lower priority.
  if(typeof setupMode!=='undefined'&&setupMode){
    if(typeof setupMarkerMode!=='undefined'&&setupMarkerMode){
      setupMarkerMode=null;
      render();
      return;
    }
    if(typeof setupPiece!=='undefined'&&setupPiece){
      setupPiece=null;
      render();
      return;
    }
    // v1.2.3 round-48 (BUG-4): color-selection cancel branch added. Placement
    //    (setupClick) defensively defaults a null color to 'white'.
    if(typeof setupColor!=='undefined'&&setupColor){
      setupColor=null;
      render();
      return;
    }
  }
  if(reviewMode){
    exitReview();
    return;
  }
  if(setupMode){
    exitSetup();
    return;
  }
  // v1.2.3 round-51 (BACK-A): startup loading overlay (z-index 99999) covers
  //   EVERYTHING including any dialog we would open here — an exit dialog
  //   opened behind it would be invisible and feel like a dead BACK press.
  //   The overlay is transient (engine init progress) and auto-dismisses;
  //   treat BACK as a deliberate no-op while it is showing.
  if(document.getElementById('_loadingOverlay')){
    return;
  }
  // v1.2.3 round-51 (BACK-A): root level — nothing is open. Show the
  //   exit-confirmation dialog (the final level before leaving the app),
  //   replacing the historical intentional no-op ("could show exit
  //   confirmation in the future" — that future is now). The dialog offers
  //   退出/取消; BACK while it is open = Cancel (topmost branch above).
  //   State is safe to lose on exit: MainActivity's pause/stop/destroy
  //   flush chain (_flushReviewEvalCache + persistentFlush) fires on
  //   finish(), and the game clock/PGN restore from persisted state.
  _showExitConfirmDialog();
}

/**
 * v1.2.3 round-51 (BACK-A): root-level exit confirmation dialog.
 *   Rendered with the same dynamic-overlay pattern as
 *   _showSetupModifiedDialog (ui-interactions.js) and
 *   _showPGNExportAnnotationDialog (ai-bridge.js): createElement overlay
 *   with .dov/.dlg classes, dismissal exposed via a window.* hook so
 *   handleBackPress can treat Back as Cancel.
 *   退出 (exit) → AndroidBridge.exitApp() (existing bridge method) →
 *     MainActivity.finish() → full lifecycle flush + WebView teardown.
 *   取消 (Cancel) / backdrop click / BACK → just remove the dialog.
 *   Idempotent: a second call while the dialog is visible is a no-op
 *   (checked via window._exitConfirmDialogDismiss).
 */
function _showExitConfirmDialog(){
  if(typeof window!=='undefined'&&typeof window._exitConfirmDialogDismiss==='function'){
    // Already visible — do not stack a second overlay.
    return;
  }
  const overlay=document.createElement('div');
  overlay.className='dov app-modal';
  overlay.setAttribute('role','dialog');
  overlay.setAttribute('aria-modal','true');
  overlay.setAttribute('aria-label',T('exit_confirm_title'));
  overlay.onclick=function(e){if(e.target===overlay){_dismiss();}};
  const dlg=document.createElement('div');
  dlg.className='dlg';
  // v1.2.4 round-123 (R123-17 / F12): 竖屏规则 .dlg:not([style*="max-width"])
  //   把没有内联 max-width 的弹窗拉成通栏全屏；这三个 JS 建的弹窗按 round-114
  //   的约定写成 380px 卡片。
  dlg.style.maxWidth='380px';
  let html='<h2 style="color:var(--accent2,#ffd700);margin-bottom:14px;font-size:1.05rem">'+_esc(T('exit_confirm_title'))+'</h2>';
  html+='<p style="font-size:.85rem;line-height:1.6;margin-bottom:16px">'+_esc(T('exit_confirm_msg'))+'</p>';
  html+='<div style="display:flex;gap:8px;flex-wrap:wrap">';
  html+='<button class="btn btn-p" style="flex:1;justify-content:center;padding:12px;font-size:.9rem;background:#c0392b;border-color:#a93226" onclick="try{HapticManager.fire(\'BUTTON_PRESS\')}catch(_){};this.closest(\'.dov\')._cb(true)">'+_esc(T('exit_confirm_yes'))+'</button>';
  html+='<button class="btn" style="flex:1;justify-content:center;padding:12px;font-size:.9rem" onclick="try{HapticManager.fire(\'BUTTON_PRESS\')}catch(_){};this.closest(\'.dov\')._cb(false)">'+_esc(T('cancel'))+'</button>';
  html+='</div>';
  dlg.innerHTML=html;
  overlay.appendChild(dlg);
  let _settled=false;
  function _dismiss(exit){
    if(_settled)return;
    _settled=true;
    window._exitConfirmDialogDismiss=null;
    window._exitConfirmDialogOverlay=null;
    _closeModal(overlay);
    if(exit){
      // v1.2.3 round-51 (BACK-A): flush the review eval cache BEFORE the
      //   bridge call — exitApp() finishes the Activity on the main thread,
      //   and MainActivity.onPause's flushAllState ALSO calls
      //   _flushReviewEvalCache, but by then this synchronous JS flush has
      //   already guaranteed the freshest eval data hit disk. Both paths
      //   are idempotent (the cache write is a whole-file replace).
      try{if(typeof _flushReviewEvalCache==='function')_flushReviewEvalCache();}catch(e){console.warn('[UI]',e?.message?e.message:e);}
      // v1.2.4 round-124 (exit save): the dialog promises the game is saved — write
      //   the recovery snapshot before the Activity is finished.
      // v1.2.4 round-162 (B-03): when BOTH backends failed (nativeOk===false && localOk===false)
      //   show a SECOND confirmation ("存档写入失败，仍要退出？") instead of exiting silently.
      // v1.2.4 round-163 (C1-2): suppression is scoped to THIS exit request only (the local
      //   _settled guard above); a NEW explicit exit always runs its own save + failure confirm.
      let _sr=null;
      try{
        if(typeof window!=='undefined'&&typeof window._saveRecoverySnapshot==='function'){
          _sr=window._saveRecoverySnapshot(true);
        }
      }catch(e){
        // v1.2.4 round-166 (CR#03): a throw while building the snapshot is a save
        // failure too — it must enter the second confirmation, never exit silently.
        console.warn('[UI]',e?.message?e.message:e);
        _sr={attempted:true,skipped:false,nativeOk:false,localOk:false,reason:'error'};
      }
      // v1.2.4 round-167 (K43): a snapshot BUILD failure (reason:'error') is a save failure even
      //   when the result reports attempted:false — untouched / applying stay normal skips.
      if(_sr&&((_sr.attempted===true&&_sr.nativeOk!==true&&_sr.localOk!==true)||_sr.reason==='error')){
        _showExitSaveFailedDialog();
        return;
      }
      _doExitAppNow();
      return;
    }
    // Cancel: stay in the app. Do NOT arm a cross-request suppression window:
    // a later explicit exit must still save and confirm normally (C1-2).
    render();
  }
  overlay._cb=_dismiss;
  // v1.2.3 round-51 (BACK-A): publish BOTH hooks (mirroring the
  //   _setupExitDialog pattern) — the dismiss callback for handleBackPress
  //   (BACK = Cancel) and the overlay node for _resetGameUIState's forced
  //   removal (a game-state reset while the dialog is open must not leave
  //   a z-index:10000 backdrop masking the new game).
  window._exitConfirmDialogDismiss=function(){_dismiss(false);};
  window._exitConfirmDialogOverlay=overlay;
  _openModal(overlay,dlg,function(){_dismiss(false);});
  try{HapticManager.fire('BUTTON_PRESS');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
}

// v1.2.4 round-162 (B-03): shared exitApp call (also used after the save-failed confirm).
function _doExitAppNow(){
  try{
    if(typeof AndroidBridge!=='undefined'&&typeof AndroidBridge.exitApp==='function'){
      AndroidBridge.exitApp();
    }else{
      console.error('[UI] AndroidBridge.exitApp unavailable — cannot exit');
    }
  }catch(e){console.error('[UI] exitApp failed:',e);}
}

// v1.2.4 round-162 (B-03): second confirmation when the exit snapshot failed on BOTH
// backends. Its own overlay + own BACK hook (the first dialog's hook is already null).
// BACK / backdrop / Cancel = stay in the game; "仍要退出" = exitApp directly (no recursion).
function _showExitSaveFailedDialog(){
  if(typeof window!=='undefined'&&typeof window._exitSaveFailDialogDismiss==='function')return;
  const overlay=document.createElement('div');
  overlay.className='dov app-modal';
  overlay.setAttribute('role','dialog');
  overlay.setAttribute('aria-modal','true');
  overlay.setAttribute('aria-label',T('exit_save_failed_title'));
  const dlg=document.createElement('div');
  dlg.className='dlg';
  dlg.style.maxWidth='380px';
  let html='<h2 style="color:var(--accent2,#ffd700);margin-bottom:14px;font-size:1.05rem">'+_esc(T('exit_save_failed_title'))+'</h2>';
  html+='<p style="font-size:.85rem;line-height:1.6;margin-bottom:16px">'+_esc(T('exit_save_failed_msg'))+'</p>';
  html+='<div style="display:flex;gap:8px;flex-wrap:wrap">';
  html+='<button class="btn btn-p" style="flex:1;justify-content:center;padding:12px;font-size:.9rem;background:#c0392b;border-color:#a93226" onclick="try{HapticManager.fire(\'BUTTON_PRESS\')}catch(_){};this.closest(\'.dov\')._cb(true)">'+_esc(T('btn_exit_anyway'))+'</button>';
  html+='<button class="btn" style="flex:1;justify-content:center;padding:12px;font-size:.9rem" onclick="try{HapticManager.fire(\'BUTTON_PRESS\')}catch(_){};this.closest(\'.dov\')._cb(false)">'+_esc(T('btn_cancel'))+'</button>';
  html+='</div>';
  dlg.innerHTML=html;
  overlay.appendChild(dlg);
  let _settled=false;
  function _dismiss(exitAnyway){
    if(_settled)return;
    _settled=true;
    // v1.2.4 round-169 (#31): render() below replaces the button that opened this dialog;
    //   capture the modal's return-focus selector before closing and re-apply it on the NEW
    //   node afterwards (same pattern as _cancelSetupGameStart).
    const _reopenSel=(typeof _appModalStates!=='undefined'&&_appModalStates.get(overlay))
      ?_appModalStates.get(overlay).previousSelector:null;
    window._exitSaveFailDialogDismiss=null;
    window._exitSaveFailDialogOverlay=null;
    _closeModal(overlay);
    if(exitAnyway){_doExitAppNow();return;}
    if(typeof render==='function')render();
    if(_reopenSel&&typeof _restoreFocusBySelector==='function')_restoreFocusBySelector(_reopenSel);
  }
  overlay._cb=_dismiss;
  overlay.onclick=function(e){if(e.target===overlay)_dismiss(false);};
  window._exitSaveFailDialogDismiss=function(){_dismiss(false);};
  window._exitSaveFailDialogOverlay=overlay;
  _openModal(overlay,dlg,function(){_dismiss(false);});
}

/**
 * v1.0.4 Rev24 NEW: Rename the human player.
 * Opens a prompt pre-filled with the current name (or default "你"/"You").
 * The new name is:
 *   - Trimmed and length-capped (30 chars)
 *   - Persisted via AndroidBridge.persistentSet('Regalia_humanName', ...)
 *   - Stored in the global _humanPlayerName variable
 *   - Reflected in all subsequent PGN text ([White "..."] / [Black "..."])
 *   - Reflected in PGN cache archives and clipboard copies
 *
 * Passing an empty string or cancelling the prompt RESETS the name to the
 * default "你"/"You" (clears the persisted preference).
 */
function _renameHumanPlayer(){
  try{HapticManager.fire('BUTTON_PRESS');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  const _current=(typeof _humanPlayerName!=='undefined'&&_humanPlayerName)?_humanPlayerName:T('you');
  let _newName='';
  try{_newName=prompt(T('rename_player_prompt'),_current)||'';}catch(e){_newName='';}
  _newName=_newName.trim();
  // v1.2.4 round-176 (B-15): store a PGN-safe value — strip control characters and
  //   replace backslash/double-quote before any consumer sees the stored name. The
  //   export path still runs normalizeTagValue; this keeps the stored value itself safe.
  _newName=_newName.replace(/[\u0000-\u001f\u007f]/g,'').replace(/[\\"]/g,"'");
  if(_newName.length>30)_newName=_newName.substring(0,30);
  // If the user typed the default name or cancelled, clear the rename
  if(!_newName||_newName===T('you')||_newName==='你'||_newName==='You'){
    _humanPlayerName=null;
    try{if(typeof AndroidBridge!=='undefined'&&AndroidBridge.persistentRemove)AndroidBridge.persistentRemove('Regalia_humanName');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
    showToast(T('rename_player_reset'),3000);
  }else{
    _humanPlayerName=_newName;
    try{if(typeof AndroidBridge!=='undefined'&&AndroidBridge.persistentSet)AndroidBridge.persistentSet('Regalia_humanName',_newName);}catch(e){console.warn('[UI]',e?.message?e.message:e);}
    showToast(T('rename_player_saved')+'：'+_newName,3000);
  }
  render();
}

/**
 * v1.0.4 Round-5 Rev28: Show the "💾 Save PGN file?" prompt before importing
 * a PGN that was imported on the stats page.
 *
 * Called from MainActivity.onResume() via evaluateJavascript when
 * StatsActivity.importedPGNOnStats is non-null (i.e., the user tapped "Yes"
 * on the stats page's "🗃️ Import PGN to game?" dialog).
 *
 * Flow:
 *   1. If the current game has move records, show the existing "💾 Save PGN
 *      file?" prompt (showSavePGNPrompt) with the import as the pending
 *      action. This gives the user a chance to save the current game's PGN
 *      before it gets replaced.
 *   2. If the current game is empty (no moves), skip the save prompt and
 *      import directly.
 *   3. The pending action (executed after the save prompt's Yes/No/Cancel)
 *      is: importPGN(pgn). Cancel = don't import (the user stays on the
 *      current game).
 *
 * @param {string} pgnText — The PGN text imported on the stats page.
 */
function _showStatsImportBackPrompt(pgnText,reqNo){
  if(!pgnText){
    showToast(T('stats_import_back_no_pgn'));
    return false;
  }
  // v1.2.4 round-126: the SAME request must not be taken over twice when the handoff
  //   script runs again — only a new request number imports.
  // v1.2.4 round-163 (C1-8): an already-taken duplicate is still handled (true).
  // v1.2.4 round-160 (N25): a request refused because a save is busy has NOT been taken
  //   over, so its number is registered only after _withPGNSaveCheck() accepts the action.
  if(reqNo!=null&&window._statsImportBackTakenReq===reqNo)return true;
  var _markTaken=function(){if(reqNo!=null)window._statsImportBackTakenReq=reqNo;};
  // v1.0.8 PHASE 19 (bug fix): Close over pgnText directly instead of stashing
  // in a module-level global. The global stash had a race: if this function was
  // called twice before the first save-prompt resolved, the second call would
  // overwrite the stash and the first import would be silently lost.
  var importAction=function(){
    _markTaken();
    try{
      // v1.0.8 PHASE 34: use async import with worker offloading
      // v1.2.3 round-53 (S9383): void-marks the intentional fire-and-forget
      //   (the promise never rejects; importPGNAsync handles errors itself).
      if(typeof importPGNAsync==='function'){
        void importPGNAsync(pgnText);
      }else if(typeof importPGN==='function'){
        importPGN(pgnText);
      }else{
        console.error('importPGN function not available for stats import-back');
        showToast(T('pgn_invalid'));
      }
    }catch(e){
      console.error('Stats import-back failed:',e);
      showToast(T('pgn_invalid'));
    }
  };
  // Use the existing _withPGNSaveCheck mechanism: if there are move records,
  // show the "💾 Save PGN file?" prompt first; otherwise import directly.
  if(_withPGNSaveCheck(importAction)===false)return false;   // v1.2.4 round-160 (N25): busy = not taken
  _markTaken();
  return true;
}

/**
 * v1.0.4 Round-5 Rev27: Resign the current game (DeepSeek review 2.1).
 *
 * Called from the resign confirmation dialog when the user taps "Yes, Resign".
 * Implements PGN resignation per the 元宝 PGN report:
 *   - [Result "0-1"] if White (human) resigns → Black (AI) wins
 *   - [Result "1-0"] if Black (human) resigns → White (AI) wins
 *   - [Termination "Resignation"] supplementary tag
 *   - "{White resigns.}" / "{Black resigns.}" comment on the last move
 *
 * Side effects:
 *   - Sets gameOver and _gameOverStatusKey='resign' so the game-over overlay
 *     shows the correct message and the eval display shows win/lose emoji.
 *   - Sets _resignWinnerColor (the color that WINS) so _gameOverStrFromStatus
 *     and _buildPGNString can produce the correct text and tags.
 *   - Stops the engine: send 'stop' + isAIThinking=false so any in-flight
 *     search is aborted.
 *   - Stops the game clock (sets gameClocks.running=false).
 *   - Plays a soft "lose" sound if sound is enabled.
 */
function _resignGame(){
  if(gameOver)return; // Already over — no-op
  // v1.0.8 PHASE 22 supplement: resign sound (降旗音)
  try{if(typeof playSound==='function')playSound('resign');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  // The resigner is the human player (playerColor). The winner is the AI.
  _resignWinnerColor = (playerColor==='white') ? 'black' : 'white';
  // Stop any in-flight engine search
  try{
    isAIThinking=false;
    if(typeof _engineReady!=='undefined'&&_engineReady){
      // v1.0.4 Rev35: prefer engineStop() (hard stop, discards bestmove) over
      // sendToEngine('stop') (soft stop, bestmove still processed). engineStop()
      // was added in Rev35 specifically for cases like resign/game-over where
      // the engine's bestmove should be silently discarded.
      // v1.2.3 round-36 (dedup): replaced inline engineStop+fallback with
      //   the canonical _engineStopHard() helper from ai-bridge.js.
      try{
        if(typeof AndroidBridge!=='undefined'){
          _engineStopHard();
        }
      }catch(e){console.warn('[UI]',e?.message?e.message:e);}
    }
    // v1.2.4 round-176 (B-05): invalidate the engine request epoch for the finished
    //   game (same as _onGameClockExpired) so a late bestmove/go-failure receipt is
    //   discarded at the identity guard instead of touching post-game state.
    if(typeof _invalidateAiRequest==='function')_invalidateAiRequest('resign');
    if(typeof _aiSafetyTimerId!=='undefined'&&_aiSafetyTimerId){clearTimeout(_aiSafetyTimerId);_aiSafetyTimerId=null;}
    // v1.2.4 round-152 (R16): clear hint state so the safety timer doesn't restart
    //   the engine on a game that already ended.
    if(typeof isHintLoading!=='undefined')isHintLoading=false;
    if(typeof _hintBarInfo!=='undefined')_hintBarInfo='';
    if(typeof _hintSafetyTimerId!=='undefined'&&_hintSafetyTimerId){clearTimeout(_hintSafetyTimerId);_hintSafetyTimerId=null;}
    if(typeof window!=='undefined'&&window._hintDispatchTimer){clearTimeout(window._hintDispatchTimer);window._hintDispatchTimer=0;}
  }catch(e){console.warn('[UI]',e?.message?e.message:e);}
  // Stop the game clock
  // v1.0.8 PHASE 19 (bug fix): gameClocks.running=false was a no-op (the field
  // doesn't exist). The 200ms interval kept firing for the rest of the session,
  // wasting CPU. Now properly clear the interval like _onGameClockExpired does.
  try{
    if(typeof gameClockTimerId!=='undefined'&&gameClockTimerId){
      clearInterval(gameClockTimerId);
      gameClockTimerId=null;
    }
  }catch(e){console.warn('[UI]',e?.message?e.message:e);}
  // Set game-over state
  _gameOverStatusKey='resign';
  gameOver=_gameOverStrFromStatus('resign');
  // Play a soft "gameover" sound for the loss.
  try{
    if(soundOn !== undefined&&soundOn&&typeof playSound==='function'){
      playSound('gameover');
    }
  }catch(e){console.warn('[UI]',e?.message?e.message:e);}
  // v1.0.8 PHASE 41: use GAME_OVER haptic (not ERROR) — resignation plays the
  //   same 'gameover' sound as natural game-over, so the haptic should match.
  //   ERROR had no Java case (fell to 15ms default); GAME_OVER has a proper
  //   430ms multi-stage pattern matching the somber arpeggio.
  try{HapticManager.fire('GAME_OVER');}catch(e){console.warn('[UI]',e?.message?e.message:e);}
  // Force a full re-render to show the game-over overlay
  //   (v1.2.3 round-20: markDirty removed as dead code — it always routed to
  //   render() anyway, so call render() directly.)
  render();
  // v1.1.1 Phase 66: Removed stale console.log (was left over from debugging).
}

// Paste PGN from clipboard — uses prompt() for simplicity
// v1.0.2: Wrapped with _withPGNSaveCheck to prompt save before clearing
function _doPastePGN(){
  if(_withPGNSaveCheck(function(){ // round-176 (B-13)
    // v1.2.3 round-48 (RED-7): _resetRvVirtualState() call removed — virtual
    //   list pipeline disabled by design; bookkeeping deleted.
    const text=prompt(T('pgn_paste_hint'));
    if(!text)return;
    const trimmed=text.trim();
    // v1.2.3 round-38 (SonarCloud S5869): removed duplicate 'O' in
    //   [a-zA-ZNBRQOKO] → [a-zA-ZNBRQOK]. The second 'O' was redundant.
    //   (The whole class is technically redundant since a-zA-Z covers all
    //   letters, but kept for semantic clarity — the explicit piece letters
    //   document that this is a SAN-move-start check.)
    // v1.2.3 round-47 (SonarCloud S8786): \d+\. → \d\. — a match exists iff
    //   some digit sits immediately before the '.', so the '+' was redundant
    //   for this boolean test and caused super-linear backtracking on long
    //   digit runs. The result of !!trimmed.match(...) is unchanged.
    const hasPGNMoveNumbers=!!trimmed.match(/\d\.\s*[a-zA-ZNBRQOK]/);
    const hasPGNHeaders=/\[/.test(trimmed);
    const hasPGNVariations=/\(/.test(trimmed);
    const hasPGNMarkers=hasPGNMoveNumbers||hasPGNHeaders||hasPGNVariations;
    const isLikelyFEN=!hasPGNMarkers&&trimmed.includes('/')&&
      (trimmed.split('\n').length<=2)&&
      trimmed.split('/').length>=8;
    if(fenToState(trimmed)||isLikelyFEN){
      showToast(T('pgn_fen_rejected'),3750);
      return;
    }
    // v1.0.8 PHASE 34: use async import with worker offloading
    // v1.2.3 round-53 (S9383): void-marks the intentional fire-and-forget.
    if(typeof importPGNAsync==='function'){
      void importPGNAsync(text);
    }else{
      importPGN(text);
    }
  })===false)return; // round-176 (B-13)
}

// v1.0.2: Wrapper for importFEN with PGN save check
function _importFENWithSaveCheck(){
  if(_withPGNSaveCheck(function(){ // round-176 (B-13)
    // v1.2.3 round-48 (RED-7): _resetRvVirtualState() call removed — virtual
    //   list pipeline disabled by design; bookkeeping deleted.
    importFEN();
  })===false)return;
}

// v1.0.2: Wrapper for importPGNFile with PGN save check
function _importPGNFileWithSaveCheck(){
  if(_withPGNSaveCheck(function(){ // round-176 (B-13)
    // v1.2.3 round-48 (RED-7): _resetRvVirtualState() call removed — virtual
    //   list pipeline disabled by design; bookkeeping deleted.
    importPGNFile();
  })===false)return;
}

// ==========================================================================
// v1.2.4 round-180 (B04/B05): delegated keyboard model.
//   * main board grid: arrows / Home / End move the roving tab stop (logical
//     a11yCurKey), Enter / Space play the focused square (sqClick).
//   * role=switch .toggle and listbox [role=option] items: arrows move the
//     roving stop, Enter / Space activate (click).
//   * review overlay: while reviewMode is on and no .dov dialog is open, Tab
//     is trapped inside .review-overlay.
//   * focusin records window._a11yFocusKey so a render triggered by a touch
//     tap (activeElement already moved to body) can still restore focus.
// ==========================================================================
// v1.2.4 round-180 (B04): pure visual-direction step for the board grid.
//   flip=true means the board is seen from Black's side (matches ui.js flip).
function _a11yStep(r,c,key,flip){
  let vr=r,vc=c;
  if(key==='ArrowUp')vr+=flip?1:-1; else if(key==='ArrowDown')vr+=flip?-1:1;
  else if(key==='ArrowLeft')vc+=flip?1:-1; else if(key==='ArrowRight')vc+=flip?-1:1;
  else if(key==='Home')vc=flip?7:0; else if(key==='End')vc=flip?0:7;
  else return null;
  return (vr<0||vr>7||vc<0||vc>7)?null:{vr:vr,vc:vc};
}
function _a11yBoardKey(t,e){
  const k=e&&e.key;
  const grid=document.getElementById('board-grid');
  if(!grid)return false;
  const squares=grid.querySelectorAll('.sq');
  if(!squares.length)return false;
  const dr=Number(t.getAttribute('data-r')),dc=Number(t.getAttribute('data-c'));
  if(!isFinite(dr)||!isFinite(dc))return false;
  const flip=(typeof playerColor!=='undefined'&&playerColor==='black')!==(typeof boardFlipped!=='undefined'&&boardFlipped);
  const step=_a11yStep(dr,dc,k,flip);
  if(!step)return false;
  const rr=step.vr,cc=step.vc;
  _a11yCurKey=rr*8+cc;
  const vr=flip?7-rr:rr,vc=flip?7-cc:cc,di=vr*8+vc;
  for(let i=0;i<squares.length;i++){squares[i].setAttribute('tabindex',i===di?'0':'-1');}
  try{squares[di].focus();}catch(_e){}
  return true;
}
function _a11yOptionActivatable(el){
  if(!el||typeof el.getAttribute!=='function')return false;
  if(el.classList&&el.classList.contains('mvar'))return false;
  const cls=String(el.getAttribute('class')||'');
  if(/(^|\s)mvar(\s|$)/.test(cls))return false;
  if(el.getAttribute('aria-disabled')==='true'||el.getAttribute('disabled')!==null)return false;
  return el.getAttribute('onclick')!==null;
}
function _a11yMoveRoving(t,opts,idx){
  for(let i=0;i<opts.length;i++){
    opts[i].setAttribute('tabindex',i===idx?'0':'-1');
    opts[i].setAttribute('aria-selected',i===idx?'true':'false');
  }
  const key=(typeof opts[idx].getAttribute==='function')?opts[idx].getAttribute('data-a11y-key'):null;
  if(key&&key.indexOf('move:')===0){const n=parseInt(key.slice(5),10);if(!isNaN(n))_a11yMoveCur=n;}
  try{opts[idx].focus();}catch(_e){}
}
function _a11yKeydown(e){
  try{
    if(!e||e.defaultPrevented)return;
    // v1.2.4 round-180 (B01): Escape dismisses the topmost rendered dialog
    // through the same handleBackPress() route as the Android BACK button.
    // App-modal overlays opened via _openModal run their own Escape handler
    // and stopPropagation, so this branch only sees render-type dialogs and
    // the review overlay (no dialog open => no side effect).
    if(e.key==='Escape'||e.key==='Esc'){
      if(typeof document!=='undefined'&&document.querySelector&&document.querySelector('[role="dialog"][aria-modal="true"]')){
        e.preventDefault();
        if(typeof handleBackPress==='function')handleBackPress();
      }
      return;
    }
    const t=e.target;
    if(!t||typeof t.closest!=='function')return;
    if(t.classList&&t.classList.contains('sq')&&t.closest('#board-grid')){
      if(_a11yBoardKey(t,e)){e.preventDefault();return;}
      if(e.key==='Enter'||e.key===' '||e.key==='Spacebar'){
        e.preventDefault();
        const rr=Number(t.getAttribute('data-r')),cc=Number(t.getAttribute('data-c'));
        if(typeof sqClick==='function'&&isFinite(rr)&&isFinite(cc))sqClick(rr,cc);
      }
      return;
    }
    if(t.classList&&t.classList.contains('toggle')){
      if(e.key==='Enter'||e.key===' '||e.key==='Spacebar'){
        e.preventDefault();
        if(typeof t.click==='function')t.click();
      }
      return;
    }
    if(typeof t.getAttribute==='function'&&t.getAttribute('role')==='option'){
      const list=t.closest('[role="listbox"]');
      if(!list)return;
      if(!_a11yOptionActivatable(t))return;
      const opts=Array.prototype.slice.call(list.querySelectorAll('[role="option"]')).filter(_a11yOptionActivatable);
      const idx=opts.indexOf(t);
      if(idx<0)return;
      if(e.key==='ArrowDown'||e.key==='ArrowUp'||e.key==='Home'||e.key==='End'){
        e.preventDefault();
        let n=idx;
        if(e.key==='ArrowDown')n=Math.min(opts.length-1,idx+1);
        else if(e.key==='ArrowUp')n=Math.max(0,idx-1);
        else if(e.key==='End')n=opts.length-1;
        _a11yMoveRoving(t,opts,n);
      }else if(e.key==='Enter'||e.key===' '||e.key==='Spacebar'){
        e.preventDefault();
        _a11yMoveRoving(t,opts,idx);
        if(typeof t.click==='function'&&t.getAttribute('onclick')!==null)t.click();
      }
    }
  }catch(err){}
}
// v1.2.4 round-180 (B02/B05): topmost rendered dialog + Tab wrap. Covers both
//   render-type .dov dialogs (new game / about / confirm ...) and the review
//   overlay; app-modal .dov dialogs opened via _openModal keep their own trap.
function _a11yTopDialog(){
  try{
    if(typeof document==='undefined'||!document.querySelectorAll)return null;
    const list=document.querySelectorAll('[role="dialog"][aria-modal="true"]');
    for(let i=list.length-1;i>=0;i--){
      const el=list[i];
      if(!el||!el.getAttribute||el.getAttribute('aria-hidden')==='true')continue;
      try{if(typeof _appModalStates!=='undefined'&&_appModalStates.has&&_appModalStates.has(el))continue;}catch(_e){}
      return el;
    }
  }catch(_e){}
  return null;
}
// Pure focus-wrap decision: returns true when Tab / Shift+Tab was handled.
function _a11yTabWrap(e,root){
  if(!e||e.key!=='Tab'||e.defaultPrevented)return false;
  const dlg=root||_a11yTopDialog();
  if(!dlg||typeof dlg.querySelector!=='function')return false;
  const box=dlg.querySelector('.dlg')||dlg;
  const items=_appModalFocusables(box);
  if(!items.length){e.preventDefault();try{box.focus();}catch(_e){}return true;}
  const first=items[0],last=items[items.length-1],active=document.activeElement;
  if(e.shiftKey){
    if(active===first||!box.contains(active)){e.preventDefault();try{last.focus();}catch(_e){}return true;}
  }else if(active===last||!box.contains(active)){
    e.preventDefault();try{first.focus();}catch(_e){}return true;
  }
  return false;
}
// Put initial focus inside a rendered dialog (B02) when focus is not already
// there (e.g. a fresh open, or the previous owner was destroyed by render()).
function _a11yArmRenderedDialogs(){
  try{
    const dlg=_a11yTopDialog();
    if(!dlg)return false;
    const box=dlg.querySelector('.dlg')||dlg;
    if(typeof box.hasAttribute==='function'&&!box.hasAttribute('tabindex'))box.setAttribute('tabindex','-1');
    const active=document.activeElement;
    if(active&&active!==document.body&&typeof dlg.contains==='function'&&dlg.contains(active))return true;
    const items=_appModalFocusables(box);
    const target=items[0]||box;
    try{target.focus({preventScroll:true});}catch(_e){try{target.focus();}catch(__){}}
    return true;
  }catch(_e){return false;}
}
function _a11ySkipClick(ev){
  try{if(ev&&typeof ev.preventDefault==='function')ev.preventDefault();}catch(e){}
  if(ev){try{ev.stopPropagation();}catch(e){}}
  var b=null;
  try{b=document.querySelector('#board-grid .sq[tabindex="0"]');}catch(e){}
  if(!b){try{b=document.querySelector('#board-grid .sq');}catch(e){}}
  if(b&&typeof b.focus==='function'){try{b.focus();}catch(e){}}
  return false;
}
function _a11yReviewTrap(e){
  try{
    if(!e||e.key!=='Tab')return;
    _a11yTabWrap(e);
  }catch(err){}
}
if(typeof document!=='undefined'&&typeof document.addEventListener==='function'){
  document.addEventListener('keydown',_a11yKeydown);
  document.addEventListener('keydown',_a11yReviewTrap,true);
  document.addEventListener('focusin',function(e){
    try{if(typeof window!=='undefined')window._a11yFocusKey=_a11yKeyOf(e.target);}catch(_e){}
  },true);
  // v1.2.4 round-180 (B03/S-03): an actual blur must clear the touch fallback;
  //   otherwise a render right after blur would steal focus back to the old field.
  document.addEventListener('focusout',function(e){
    try{
      const _t=e&&e.target;if(!_t)return;
      const _k=_a11yKeyOf(_t);
      if(!_k||typeof window==='undefined'||window._a11yFocusKey!==_k)return;
      const _ra=e.relatedTarget;
      if(_ra&&_ra!==document.body&&_a11yKeyOf(_ra))return;
      window._a11yFocusKey='';
    }catch(_e){}
  },true);
}

export {_a11yStep,_a11yKeydown,_a11yReviewTrap,_a11yTabWrap,_a11yTopDialog,_a11yArmRenderedDialogs,_a11yBoardKey,_a11yMoveRoving,_openModal,_closeModal,_r94ShowDialog,_r94DialogDismiss,_showStatsPgnHandoffPrompt,_showBridgeUnavailableDialog,_showImportFailureDetail,_showAutoConfigConfirm,_showFlipModeDialog,_applyFlipViewOnly,_applyFlipSwitchSide,sqClick,_getCastlingRookForClick,executeMove,_clearAnimationState,undoMove,redoMove,flipBoard,quickFreeOpening,toggleSound,toggleA11yContrast,doPromotion,getHint,setDifficultyLevel,toggleSetup,exitSetup,_exitSetupImpl,setupClick,undoSetupClick,redoSetupClick,_withPGNSaveCheck,_savePGNYes,_savePGNNo,_savePGNCancel,handleBackPress,_showExitConfirmDialog,_doPastePGN,_importFENWithSaveCheck,_importPGNFileWithSaveCheck,_renameHumanPlayer,_showStatsImportBackPrompt,_resignGame};
