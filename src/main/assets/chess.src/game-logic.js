// ===================== MODULE: game-logic =====================
// Core chess logic, i18n, animation, and AI/ECO glue for Regalia.
// Contains: board representation, move generation, move execution, Zobrist
// hashing, FEN generation, game status, constants, i18n (T/toggleLang/_i18n),
// personified move animations (Web Animations API), AI move requests, ECO
// recommendation logic, and setup-mode validation.
// Bundled by build-chess.py as the FIRST module — before chess960.js,
// pgn-standard.js, state-store.js, ai-bridge.js, tablebase.js, eco-data.js,
// ui-gameflow.js, ui-interactions.js and ui.js (build-chess.py's modules
// list is the authoritative order; worker-pool.js has not been bundled since
// round-56 and was deleted in round-66). Being first is a responsibility:
// any constant shared across modules MUST live here or in another early
// module, never in a later one (round-60 F-1). References globals
// (gameState, playerColor, AndroidBridge, audioEngine, …) defined in ui.js —
// ui.js is the LAST module, so those globals exist only at runtime (inside
// function bodies); referencing them during this module's top-level
// evaluation throws TDZ/ReferenceError. See README.license for the merge order.
//
// Copyright (C) 2026 Regalia
//
// PGN disambiguation and SAN notation logic derived from DroidFish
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

// ===================== i18n SYSTEM =====================
let _lang='zh';
// v1.2.4 round-94 (P1-40): PURE VIEW flag. playerColor owns the human's
//   side (AI turn detection, eval-bar perspective, PGN [White]/[Black]);
//   boardFlipped owns ONLY the camera. They were the same variable, so
//   tapping 🔃 silently switched sides and made the engine play for the
//   human. Orientation = (playerColor==='black') XOR boardFlipped.
let boardFlipped=false;
// v1.2.4 round-182 (F3): runtime accessibility preference backing the visible
//   high-contrast switch. True means the round-180 contrast tokens are active
//   (data-a11y-contrast="on"); false opts into the pre-round-180 palette
//   (data-a11y-contrast="off"). Shared across chess.html and stats.html via the
//   Regalia_a11y_contrast preference key.
let a11yContrastOn=true;
// v1.2.4 round-98 (Sonar PR#68 failure #14, Reliability BLOCKER): see the
//   round-93 note below. All chess.src modules share ONE <script>; route this
//   cross-module write through a setter so per-file analysis sees only a call.
function _flipBoardFlipped(){boardFlipped=!boardFlipped;}
// R-25: declined claims are keyed by position AND claim reason. A decline of
// the 50-move claim must not suppress a distinct threefold-repetition claim.
let _drawClaimDeclinedHash='';
// v1.2.4 round-136: a claim the player ACCEPTED is terminal for that position — the review
//   replay re-derives gameStatus() and must not report it as still claimable.
let _acceptedDrawClaim=null;
// v1.2.4 round-137b: `count` is the repetition count of that position when the claim was accepted —
//   the claim belongs to the occurrence that ENDED the game, not to every occurrence of it.
// v1.2.4 round-149: `step` is the moveRecords length when the claim was accepted. Key+count
//   alone cannot tell the occurrence that ended the game from an earlier one (a 50-move claim
//   whose final position occurred before has the SAME key and the SAME count 1, and an unknown
//   count falls back to the key alone), so the review must also match the step.
function _setAcceptedDrawClaim(key,status,count,step){
  _acceptedDrawClaim=(key==null||status==null)?null:{key:String(key),status:String(status),count:(Number.isInteger(count)?count:null),step:(Number.isInteger(step)?step:null)};
}
function _getAcceptedDrawClaim(){return _acceptedDrawClaim;}
function _isDrawClaimDeclined(hash,reason){
  const key=String(hash)+'|'+reason;
  return _drawClaimDeclinedHash.split(';').includes(key);
}
// v1.2.4 round-93 (Sonar PR#68 failure #9, Reliability BLOCKER):
//   build-chess.py concatenates every chess.src module into ONE <script>,
//   but Sonar analyses each file in isolation. A bare write in ui.js to a
//   name declared here was flagged as an "implicit global" and dragged the
//   New Code Reliability Rating down to C (Quality Gate failed). Route ALL
//   writes through this setter -- the single lexical binding is unchanged,
//   and per-file analysis now sees only a function call.
function _setDrawClaimDeclinedKey(v){
  const key=String(v);
  if(!key){_drawClaimDeclinedHash='';return;}
  if(!_isDrawClaimDeclined(key.split('|')[0],key.split('|').slice(1).join('|'))){
    _drawClaimDeclinedHash=_drawClaimDeclinedHash?_drawClaimDeclinedHash+';'+key:key;
  }
}
// v1.2.4 round-123 (R123-11): the declined-claim records are scoped to the
//   CURRENT claim opportunity. They used to accumulate for the whole game
//   (';' appended, never cleared), so a position the player declined at its
//   third occurrence could NEVER be claimed again -- not on its fourth
//   occurrence, not in any later turn. Clearing them after a move is
//   committed (and after undo/redo) lets the same position be claimed again
//   in a later turn, while the prompt stays suppressed for the position that
//   was just declined.
//   Callers: ui-interactions.js executeMove / undoMove / redoMove.
function clearDrawClaimDeclined(){_drawClaimDeclinedHash='';_acceptedDrawClaim=null;}
/**
 * SECURITY FIX v1.0.5 (SonarCloud Hotspot #4):
 * Generate a cryptographically secure random integer in [0, max).
 * Replaces Math.random() for security-sensitive random selection.
 * Uses crypto.getRandomValues with rejection sampling to eliminate modulo bias.
 */
function secureRandomInt(max){
  if(max<=1)return 0;
  // v1.1.2 PHASE 71 (robustness): guard against `crypto` being undefined (e.g.
  // in non-browser test harnesses or if a future WebView config strips it).
  // v1.2.1 round-7 (security hardening): fail-safe by returning 0 instead of
  // falling back to Math.random(). Math.random() is a predictable PRNG; using
  // it for Chess960 SP-ID selection or ECO opening-book picks would defeat the
  // purpose of cryptographic randomization. Returning 0 is safe — it selects
  // the first candidate (a valid game state) rather than a predictable pseudo-
  // random one. Mirrors the fail-safe pattern already used by randomSPID in
  // chess960.js (which returns SP-ID 518 = standard chess position).
  if(typeof crypto==='undefined'||!crypto||typeof crypto.getRandomValues!=='function'){
    console.error('secureRandomInt: crypto API unavailable, returning 0 (fail-safe)');
    return 0;
  }
  const buf=new Uint32Array(1);
  const LIMIT=0xFFFFFFFF - (0xFFFFFFFF % max); // largest multiple of max <= 2^32-1
  for(let i=0;i<8;i++){
    crypto.getRandomValues(buf);
    if(buf[0]<LIMIT)return buf[0]%max;
  }
  return buf[0]%max; // fallback after 8 retries (extremely unlikely)
}

function T(key){return _i18n[key]?.[_lang]||_i18n[key]?.zh||key;}
// v1.2.4 round-84 (R77 ROB-08): monotonic timestamp source for the game-clock
//   domain (initGameClocks / _tickGameClock / _pauseGameClock /
//   _resumeGameClock / recordMoveEnd / _restoreClocks / _turnStartTime).
//   Date.now() jumps on system-clock changes (NTP sync, manual adjustment,
//   timezone travel): a backward jump inflated the elapsed time and false-
//   flagged a player; a forward jump froze the displayed clock. The engine
//   callback heartbeat already switched to performance.now() (round-56 B1)
//   — this extends the same treatment to the game clock. Every consumer of
//   lastMoveTimestamp / _clockPauseStart / _turnStartTime must use THIS
//   accessor so the whole domain stays in one clock (mixing Date.now() and
//   performance.now() against the same timestamp corrupts the delta).
//   Fallback to Date.now() only when the Web Performance API is absent
//   (pre-2015 WebView), where monotonic time simply does not exist.
function _monoNow(){
  return (typeof performance!=='undefined'&&performance&&typeof performance.now==='function')
    ?performance.now()
    :Date.now();
}
function toggleLang(){_lang=(_lang==='zh')?'en':'zh';
  try{if(typeof Store!=='undefined'&&Store&&typeof Store.dispatch==='function')Store.dispatch('SET_LANG',_lang);}catch(e){console.warn('[GameLogic]',e?.message?e.message:e);}try{localStorage.setItem('Regalia_lang',_lang);}catch(e){console.warn('[GameLogic]',e?.message?e.message:e);}try{if(typeof AndroidBridge!=='undefined'&&AndroidBridge.saveLangPref)AndroidBridge.saveLangPref(_lang);}catch(e){console.warn('[GameLogic]',e?.message?e.message:e);}try{if(typeof AndroidBridge!=='undefined'&&AndroidBridge.persistentSet)AndroidBridge.persistentSet('Regalia_lang',_lang);}catch(e){console.warn('[GameLogic]',e?.message?e.message:e);}try{if(typeof HapticManager!=='undefined'&&HapticManager.fire)HapticManager.fire('TOGGLE_ON');}catch(e){console.warn('[GameLogic]',e?.message?e.message:e);}try{if(typeof playSound==='function')playSound('select');}catch(e){console.warn('[GameLogic]',e?.message?e.message:e);}
  // v1.2.3 P1 (Round 18 i18n-P1-3): Sync <html lang> so TalkBack uses the
  //   correct TTS engine for the active UI language. Previously the attribute
  //   stayed at zh-CN forever, so English UI users heard Chinese speech.
  try{document.documentElement.lang=(_lang==='zh')?'zh-CN':'en';}catch(e){console.warn('[GameLogic]',e?.message?e.message:e);}
  render();}
const _i18n={
'app_name':{zh:'Regalia',en:'Regalia'},
'new_game':{zh:'新游戏',en:'New Game'},
'free_opening':{zh:'自由开局',en:'Free Play'},
'undo':{zh:'悔棋',en:'Undo'},
'redo':{zh:'撤悔',en:'Redo'},
'flip':{zh:'翻转',en:'Flip'},
'ai_hint':{zh:'AI提示',en:'AI Hint'},
'sound':{zh:'音效',en:'Sound'},
'ctrl_range':{zh:'控制范围',en:'Control'},
'setup_mode':{zh:'摆棋模式',en:'Setup'},
'setup_done':{zh:'完成',en:'Done'},
'ai_opponent':{zh:'AI对手',en:'AI Opponent'},
'you':{zh:'你',en:'You'},
'your_turn':{zh:'轮到你走',en:'Your turn'},
'thinking':{zh:'思考中...',en:'Thinking...'},
'analyzing':{zh:'即将分析',en:'Analyzing'},
'hint_thinking':{zh:'⏳ 思考中...',en:'⏳ Thinking...'},
'multi_analysis':{zh:'多线分析',en:'Multi-line'},
'eco_id':{zh:'ECO开局识别',en:'ECO Opening'},
'opening_rec':{zh:'开局推荐',en:'Opening Rec.'},
'move_history':{zh:'走法记录',en:'Move History'},
'no_moves':{zh:'暂无走法记录',en:'No moves yet'},
'enter_review_hint':{zh:'点击进入复盘界面（可使用 📚 棋谱库或 🗃️ 导入 PGN）',en:'Click to enter review mode (use 📚 Game Library or 🗃️ to import PGN)'},
'stats':{zh:'统计',en:'Stats'},
'stats_saved':{zh:'HTML统计文件已保存',en:'HTML stats file saved'},
'stats_open_failed':{zh:'统计页打开失败',en:'Stats page failed to open'},
'permission_granted_retry':{zh:'存储权限已授予，请重试刚才的操作',en:'Storage permission granted — please retry the action'},
'permission_denied':{zh:'未授予存储权限',en:'Storage permission not granted'},
'pgn_cache_renamed_without_tags':{zh:'已重命名，但标签未能迁移（新条目无标签）',en:'Renamed, but tags could not be migrated (entry has no tags)'},
'notification_permission_granted':{zh:'通知权限已授予',en:'Notification permission granted'},
'notification_permission_denied':{zh:'未授予通知权限，引擎通知可能不可见',en:'Notification permission not granted — engine notifications may be hidden'},
'save_pgn_prompt':{zh:'💾 是否保存PGN文件？',en:'💾 Save PGN file?'},
'save_pgn_yes':{zh:'是',en:'Yes'},
'save_pgn_no':{zh:'否',en:'No'},
'white_concedes_move':{zh:'白方让先（黑方先走）',en:'White concedes the move (black to move)'},
'chess_tips':{zh:'棋理提示',en:'Chess Tips'},
'ctrl_info':{zh:'格子控制信息',en:'Square Control'},
'cur_square':{zh:'当前格子',en:'Square'},
'total_ctrl':{zh:'总控制数',en:'Total'},
'my_ctrl':{zh:'我方控制',en:'My Ctrl'},
'op_ctrl':{zh:'对方控制',en:'Opp Ctrl'},
'net_ctrl':{zh:'净控制',en:'Net Ctrl'},
'click_sq':{zh:'点击或悬停格子查看控制信息',en:'Click or hover a square'},
'setup_label':{zh:'🏗️ 摆棋模式',en:'🏗️ Setup Mode'},
'waiting':{zh:'等待...',en:'Waiting...'},
'manual_config':{zh:'⚙️ 手动设置',en:'⚙️ Custom'},
'ponder':{zh:'预判',en:'Ponder'},
'ponder_hint':{zh:'预判（Ponder）',en:'Ponder'},
'ponder_desc':{zh:'开启后，引擎在AI走棋后继续分析对手可能的应手，提升后续走棋质量。会增加耗电，建议充电时开启',en:'Engine continues analyzing opponent\'s likely reply after AI moves. Improves subsequent move quality. Uses more battery, recommended when charging'},
'book_moves':{zh:'使用ECO开局库',en:'Use ECO Book'},
'eco_book_desc':{zh:'开启后，AI将优先从ECO开局库中选择开局走法，使开局更规范',en:'AI prioritizes ECO opening book moves for more standard openings'},
// Chess960 (Fischer Random Chess) UI strings
'chess960_label':{zh:'菲舍尔任意制象棋',en:'Fischer Random (Chess960)'},
'chess960_enable':{zh:'启用 Chess960 模式',en:'Enable Chess960 mode'},
'chess960_spid':{zh:'起始位置编号',en:'Start Position ID'},
'chess960_random':{zh:'随机',en:'Random'},
'chess960_preview':{zh:'起始排列预览',en:'Starting arrangement preview'},
'chess960_note':{zh:'Chess960 模式下不使用 ECO 开局库（无固定开局理论）。王车易位规则：王走至 g1/c1，车走至 f1/d1，与标准象棋终点相同。',en:'Chess960 mode disables ECO opening book (no fixed opening theory). Castling: King ends on g1/c1, Rook ends on f1/d1 — same final squares as standard chess.'},
// Time Control UI strings
'time_control_label':{zh:'计时赛设置',en:'Time Control'},
// v1.2.4 round-124 (B10-06): visible label for the setup-start time-control selector.
'time_control_type':{zh:'计时方式',en:'Time control'},
  // v1.2.4 round-132: a decimal entry must be corrected, not silently truncated.
  'time_control_invalid':{zh:'计时数值必须是整数，请修正后再开始',en:'Time values must be whole numbers — fix them before starting'},
  // v1.2.4 round-164: field-specific range hints for setup-start time controls.
  'time_control_base_range':{zh:'基础时间须为 1–600 分钟（整数）',en:'Base time must be a whole number from 1 to 600 minutes'},
  'time_control_inc_range':{zh:'每步加秒须为 0–60 秒（整数）',en:'Increment must be a whole number from 0 to 60 seconds'},
  'time_control_delay_range':{zh:'每步延迟须为 0–60 秒（整数）',en:'Delay must be a whole number from 0 to 60 seconds'},
'spid_out_of_range':{zh:'Chess960 编号范围为 0–959，已调整为 {value}',en:'Chess960 ID must be 0–959; adjusted to {value}'},
'spid_invalid':{zh:'Chess960 编号必须是 0–959 的整数',en:'Chess960 ID must be a whole number from 0 to 959'},
'time_control_off':{zh:'不计时（日常对局）',en:'Untimed (casual)'},
'time_control_sudden':{zh:'突然死亡制',en:'Sudden Death'},
'time_control_fischer':{zh:'菲舍尔加秒制',en:'Fischer Increment'},
'time_control_bronstein':{zh:'布朗斯坦延迟制',en:'Bronstein Delay'},
'time_control_usdelay':{zh:'美国延迟制',en:'US Delay'},
'time_control_base_min':{zh:'基础时间（分钟）',en:'Base Time (minutes)'},
'time_control_inc_sec':{zh:'每步加秒',en:'Increment (sec/move)'},
'time_control_delay_sec':{zh:'每步延迟秒数',en:'Delay (sec/move)'},
'time_control_note':{zh:'启用计时赛后，PGN 导出将包含 [TimeControl] 头与每步的 [%clk] 注释（剩余时间）；未启用计时赛时，PGN 注释使用 [%emt]（每步实际用时）。',en:'With time control enabled, PGN export includes [TimeControl] header and per-move [%clk] annotations (remaining clock). Without time control, PGN comments use [%emt] (elapsed move time).'},
'free_opening_btn':{zh:'自由开局',en:'Free Play'},
'from_start':{zh:'从初始局面开始',en:'From starting position'},
'eco_search_ph':{zh:'输入ECO编号或开局名搜索',en:'Search ECO code or name'},
'all_categories':{zh:'所有分类',en:'All Categories'},
'load_more':{zh:'加载更多',en:'Load More'},
'ai_book':{zh:'AI开局库',en:'AI Opening Book'},
'about_title':{zh:'ℹ️ 关于 Regalia',en:'ℹ️ About Regalia'},
'about_title_aria':{zh:'关于 Regalia',en:'About Regalia'},
// v1.2.3 P1 (Round 18 i18n-P1-1): short aria-label for the ℹ️ header button.
'about':{zh:'关于',en:'About'},
'about_app':{zh:'应用',en:'App'},
'about_engine':{zh:'引擎',en:'Engine'},
'about_platform':{zh:'平台',en:'Platform'},
'close':{zh:'关闭',en:'Close'},
'copyright_license':{zh:'版权与许可',en:'Copyright & License'},
'copy_fen':{zh:'复制当前局面的FEN',en:'Copy current FEN'},
'import_fen':{zh:'导入FEN字符串',en:'Import FEN'},
'import_label':{zh:'导入',en:'Import'},
'cancel':{zh:'取消',en:'Cancel'},
// v1.2.4 round-150 (R-19): the pending action after a PGN save is abandoned when the export
//   dialog is not confirmed in time — the user must see that, not just the console.
'pgn_save_followup_cancelled':{zh:'已取消后续操作',en:'Follow-up action cancelled'},
// v1.2.4 round-154 (N59): a second "save then continue" is refused while the first export
//   is still settling — the receipt carries no export id, so it could settle the wrong one.
'pgn_save_busy':{zh:'上一次保存还在进行中，请稍候',en:'The previous save is still in progress — please wait'},
'white_wins':{zh:'白方获胜',en:'White wins'},
'black_wins':{zh:'黑方获胜',en:'Black wins'},
'play_again':{zh:'再来一局',en:'Play Again'},
'review':{zh:'复盘',en:'Review'},
'variation_toggle':{zh:'💬 变例',en:'💬 Vars'},
'tb_library':{zh:'Syzygy残局库',en:'Syzygy Endgame'},
'tb_query':{zh:'🔭 点击查询残局库',en:'🔭 Query Endgame DB'},
'tb_unavailable':{zh:'🚫 残局库: 暂不可用',en:'🚫 Endgame DB: Unavailable'},
'recommend':{zh:'推荐',en:'Best'},
'depth':{zh:'深度',en:'Depth'},
'nodes':{zh:'节点',en:'Nodes'},
'eval_label':{zh:'评估',en:'Eval'},
// v1.2.4 round-86 (P0-39): draw-claim prompt (FIDE 9.2 / 9.3).
'draw_claim_title':{zh:'🫲🏻 可以申领和棋',en:'🫲🏻 Draw Claim Available'},
'draw_claim_msg_50move':{zh:'已达成 50 步规则。你可以申领和棋，或选择继续对局。',en:'The fifty-move rule has been reached. You may claim a draw, or continue playing.'},
'draw_claim_msg_50move_premove':{zh:'你即将走出的着法会使 50 步规则成立。你可以现在申领和棋，或继续走棋。',en:'The move you are about to play completes the fifty-move rule. You may claim the draw now, or keep playing.'},
'draw_claim_msg_repetition_premove':{zh:'你即将走出的着法完成后，同一局面将至少出现三次。你可以现在申领和棋，或继续走棋。',en:'After the move you are about to play, the same position will have occurred at least three times. You may claim the draw now, or keep playing.'},
'draw_claim_msg_repetition':{zh:'已出现三次重复局面。你可以申领和棋，或选择继续对局。',en:'Threefold repetition has occurred. You may claim a draw, or continue playing.'},
'draw_claim_accept':{zh:'🫱🏻 接受和棋',en:'🫱🏻 Claim Draw'},
'draw_claim_continue':{zh:'🤜🏻 继续对局',en:'🤜🏻 Continue Playing'},
'draw_agreement':{zh:'和棋（协议）',en:'Draw by Agreement'},
// v1.2.4 round-86 (P0-27): multi-game PGN import notice.
'pgn_multi_game_notice':{zh:'该 PGN 含多局，仅导入第 1 局',en:'This PGN contains multiple games — only the first was imported'},
'pgn_imported_multi_game':{zh:'导入成功（该 PGN 含多局，仅导入第 1 局）',en:'Imported — this PGN contains multiple games, only the first was imported'},
// v1.2.4 round-192 (V-01): variations omitted by the bounded RAV expansion.
'pgn_imported_variations_omitted':{zh:'导入成功（变例过多或嵌套过深，已省略变例，仅保留主线）',en:'Imported — variations omitted (too many or too deeply nested); main line kept'},
'pgn_file_read_stale':{zh:'已忽略较早选择的文件（对局已更新）',en:'Ignored an earlier file selection — the game has moved on.'},
// v1.2.4 round-123 (R123-21 / R123-20): only ONE pending PGN file picker at a
//   time, and the localized text for a failed PGN file read.
'pgn_import_picker_busy':{zh:'已有文件选择器未完成，请先完成当前选择',en:'A file picker is already open; finish the current selection first'},
'pgn_read_failed':{zh:'PGN 文件读取失败',en:'Failed to read PGN file'},
'recovery_restored_setup':{zh:'已恢复未完成的摆棋局面，请检查后点「完成」',en:'Restored an unfinished setup position — review it, then tap Done.'},
// v1.2.4 round-124 (B7/N03): explicit marker when the repetition history of a
//   restored game could not be rebuilt — claims are disabled, never invented.
'recovery_repetition_unknown':{zh:'无法重建重复局面历史：本次恢复的对局已禁用三次重复申领与五次重复自动判和。',en:'Repetition history could not be rebuilt: threefold claims and the automatic fivefold draw are disabled for this restored game.'},
// v1.2.4 round-124 (N02): one target square can mean an ordinary king move
//   AND the castling destination — the player chooses, nothing is picked silently.
'castle_ambiguity_title':{zh:'这一步有两种走法',en:'This move has two meanings'},
'castle_ambiguity_msg':{zh:'目标格既是合法的普通王步，也是易位的落点。请选择要走哪一种。',en:'The target square is both a legal ordinary king move and the castling destination. Choose which one to play.'},
'castle_ambiguity_plain':{zh:'普通王步',en:'Ordinary king move'},
'castle_ambiguity_castle':{zh:'易位',en:'Castle'},
'dialog_close_first':{zh:'请先关闭当前弹窗',en:'Please close the current dialog first'},
'castle_rook_hint':{zh:'可点击这辆车进行易位',en:'Tap this rook to castle'},
// v1.2.4 round-124 (P14): a setup commit fixes the position only — the game
//   starts after an explicit time-control choice (untimed by default).
'setup_start_title':{zh:'🏹 开始对局',en:'🏹 Start the game'},
'setup_start_msg':{zh:'摆棋已完成。请确认这一局的计时方式：默认不限时，不会沿用上一局的设置。',en:'The position is set. Choose this game time control: untimed by default — the previous setting is never inherited.'},
'setup_start_begin':{zh:'↗️ 开始对局',en:'↗️ Start'},
// v1.2.4 round-87 (T-11): SafPickerHelper.java asks for this key, but it was
//   in NO i18n table -- the toast fell back to a raw English literal even in
//   the Chinese UI.
'pgn_truncated_notice':{zh:'PGN 文件过大，已按行数上限截断',en:'PGN file too large — truncated at the line limit'},
// v1.0.4 Rev35: seldepth label for AI opponent bar (选深 / SelDepth).
// The eval bar keeps the abbreviated "SD" for compactness.
'seldepth_label':{zh:'选深',en:'SelDepth'},
'evaluating':{zh:'局势评估',en:'Position Eval'},
'level_1':{zh:'初学者',en:'Beginner'},
'level_2':{zh:'新手',en:'Novice'},
'level_3':{zh:'俱乐部棋手',en:'Club'},
'level_4':{zh:'高级棋手',en:'Advanced'},
'level_5':{zh:'候选大师',en:'Candidate'},
'level_6':{zh:'大师',en:'Master'},
'level_7':{zh:'SL档',en:'SL'},
'level_8':{zh:'⚙️ 手动设置',en:'⚙️ Custom'},
'engine_config':{zh:'引擎配置',en:'Engine Config'},
// v1.2.4 round-87 (T-28): the engine settings could be rejected by the
//   persistence layer and the user was told NOTHING -- the old value simply
//   reappeared on the next launch.
'engine_config_save_failed':{zh:'引擎设置保存失败',en:'Failed to save engine settings'},
'threads':{zh:'线程数',en:'Threads'},
'auto_config':{zh:'默认配置',en:'Default Config'},
'pgn_copied':{zh:'PGN已复制到剪贴板',en:'PGN copied to clipboard'},
'export_pgn':{zh:'导出PGN到文件',en:'Export PGN to file'},
'pgn_exported':{zh:'PGN已导出',en:'PGN exported'},
// v1.1.1 Phase 63: Export dialog asking whether to include new annotations
// v1.1.1 Phase 64: Updated text — 💾 emoji in title, "特殊注释" terminology
'pgn_export_include_annotations_title':{zh:'💾 导出PGN',en:'💾 Export PGN'},
'pgn_export_include_annotations_msg':{zh:'是否在导出的PGN中包含特殊注释（视觉注解 [%csl]/[%cal]、评估注释 [%eval]、每5回合评估描述等）？',en:'Include special annotations in the exported PGN (visual annotations [%csl]/[%cal], eval tags [%eval], every-5-moves eval descriptions, etc.)?'},
'pgn_export_include_annotations_yes':{zh:'是，包含特殊注释',en:'Yes, include special annotations'},
'pgn_export_include_annotations_no':{zh:'否，不包含特殊注释',en:'No, exclude special annotations'},
'settings_imported':{zh:'设置导入成功',en:'Settings imported'},
'settings_import_fail':{zh:'导入失败',en:'Import failed'},
'settings_import_done':{zh:'设置导入完成',en:'Settings import done'},
'engine_unavailable':{zh:'引擎不可用，无法计算提示',en:'Engine unavailable'},
'hint_request_failed':{zh:'引擎提示请求失败',en:'Hint request failed'},
'about_copyright':{zh:'© 2026 Regalia. All rights reserved.',en:'© 2026 Regalia. All rights reserved.'},
'about_agpl':{zh:'本应用整体采用',en:'This application is licensed under'},
// v1.0.4 Round-5 Rev27: Split source-code line into prefix + URL so the URL
// can be rendered as a real <a> hyperlink that opens in the system browser
// via AndroidBridge.openUrlInBrowser(). The full-string variant above is
// kept for backward compatibility (other call sites that don't need the link).
'about_source_code_prefix':{zh:'源代码：',en:'Source code: '},
'about_source_code_url':{zh:'https://github.com/YDW99/Regalia',en:'https://github.com/YDW99/Regalia'},
'about_agpl_desc':{zh:'发布。本项目为 AGPL v3 与 GPL v3 双重许可组合作品：整体同时受两份协议约束，但因 AGPL v3 的网络交互条款（第13条）更为严格，其要求实质上覆盖整个组合作品，确保用户通过网络访问时同样享有获取源代码的权利。',en:'. This project is a combined work under AGPL v3 and GPL v3: the combined work is subject to both licenses, but since AGPL v3 imposes stricter network interaction provisions (Section 13), its requirements effectively cover the entire combination, ensuring users who access the work over a network retain the right to obtain source code.'},
'about_droidfish':{zh:'部分代码源自开源项目 ',en:'Some code derived from the open-source project '},
'about_droidfish_desc':{zh:' (Copyright © Peter Österlund)，采用',en:' (Copyright © Peter Österlund), licensed under'},
'about_droidfish_tail':{zh:'协议。涉及引擎管理（Java/C++）、棋局逻辑、PGN解析、引擎通信及UI交互。修改声明已附于相关源文件头部。',en:' license. Covers engine management (Java/C++), game logic, PGN parsing, engine communication, and UI interaction. Modifications noted in source file headers.'},
'about_stockfish':{zh:'引擎由 ',en:'Engine by '},
'about_stockfish_desc':{zh:' 开源社区开发，采用',en:' community, licensed under'},
'about_gplv3':{zh:'协议。',en:'license.'},
// v1.2.4 round-124 (USR-01): engine provenance + rules reference on About.
'about_stockfish_build':{zh:'本应用内置的引擎是 Stockfish 19（tag sf_19）官方发布的 arm64-v8a 预编译二进制，本项目未修改其字节；Regalia 不是 Stockfish 官方应用。',en:'The bundled engine is the official Stockfish 19 (tag sf_19) prebuilt arm64-v8a binary, used unmodified; Regalia is not an official Stockfish app.'},
'about_rules_prefix':{zh:'规则依据：',en:'Rules reference: '},
'about_rules_link':{zh:'FIDE Handbook《Laws of Chess》（2023-01-01 生效）',en:'FIDE Handbook "Laws of Chess" (in effect from 2023-01-01)'},
'about_rules_url':{zh:'https://handbook.fide.com/chapter/E012023',en:'https://handbook.fide.com/chapter/E012023'},
'about_disclaimer':{zh:'本软件按"原样"提供，不提供任何明示或暗示的保证。详见 AGPL v3 第15-16条。',en:'This software is provided "as is", without warranty. See AGPL v3 Sections 15-16.'},
'about_ai':{zh:'本项目的部分代码由 AI 辅助生成，并已进行人工审查与 AGPL v3 / GPL v3 合规确认。',en:'Some code was AI-assisted and reviewed for AGPL v3 / GPL v3 compliance.'},
'loading_ui':{zh:'正在加载界面...',en:'Loading UI...'},
'engine_ready':{zh:'引擎就绪！',en:'Engine ready!'},
'engine_loading_timeout':{zh:'引擎加载超时，部分功能可能不可用',en:'Engine loading timeout, some features may be unavailable'},
'engine_init_failed':{zh:'引擎初始化失败，将以离线模式运行',en:'Engine init failed, running in offline mode'},
'engine_skip':{zh:'已跳过引擎加载',en:'Engine loading skipped'},
'no_move_records':{zh:'暂无走法记录',en:'No move records'},
'copy_failed':{zh:'复制失败，请手动复制',en:'Copy failed, please copy manually'},
'file_browse_failed':{zh:'文件浏览失败',en:'File browse failed'},
// round-56: readTextFile 1 MiB 上限哨兵（FileIoHelper.MAX_READ_TEXT_BYTES）的提示
'settings_file_too_large':{zh:'文件过大（超过 1 MB），请选择设置导出文件',en:'File too large (over 1 MB) — pick the settings export file'},
'restarting_engine':{zh:'正在重启引擎...',en:'Restarting engine...'},
'engine_unavailable_bridge':{zh:'引擎接口不可用',en:'Engine interface unavailable'},
'restart_failed':{zh:'重启失败',en:'Restart failed'},
'settings_exported':{zh:'设置已导出到',en:'Settings exported to'},
'settings_clipboard_fallback':{zh:'设置已复制到剪贴板（文件写入失败）',en:'Settings copied to clipboard (file write failed)'},
// v1.2.4 round-152 (F08): honest failure messages for PGN / stats export.
'pgn_export_failed':{zh:'PGN导出失败',en:'PGN export failed'},
'stats_export_failed':{zh:'统计页导出失败',en:'Stats export failed'},
'built_in_only':{zh:'v1.0.3: 仅支持内置引擎',en:'v1.0.3: Built-in engine only'},
'engine_error_restart':{zh:'引擎错误，正在重启',en:'Engine error, restarting'},
'engine_error':{zh:'引擎错误',en:'Engine error'},
'engine_start_failed':{zh:'引擎启动失败，请重新安装应用',en:'Engine start failed; please reinstall the app'},
'engine_restart_failed':{zh:'引擎重启失败，请稍后重试',en:'Engine restart failed; please try again later'},
'engine_busy':{zh:'引擎正忙，请稍后重试',en:'Engine is busy; please try again later'},
'shutdown_in_progress':{zh:'引擎正在关闭，请稍后重试',en:'Engine is shutting down; please try again later'},
'engine_file_missing':{zh:'未找到引擎文件，AI 功能不可用',en:'Engine file not found; AI features are unavailable'},
'engine_init_timeout':{zh:'引擎初始化超时，请重试',en:'Engine initialization timed out; please retry'},
'engine_init_interrupted':{zh:'引擎初始化被中断，请重试',en:'Engine initialization was interrupted; please retry'},
'engine_recovery_failed':{zh:'引擎自动恢复失败，请手动重启',en:'Automatic engine recovery failed; please restart it manually'},
'view_white':{zh:'视角: 白方(下方)',en:'View: White (bottom)'},
'view_black':{zh:'视角: 黑方(下方)',en:'View: Black (bottom)'},
'new_game_free':{zh:'新游戏: 自由开局',en:'New game: Free Play'},
'sound_on':{zh:'音效已开启',en:'Sound on'},
'sound_off':{zh:'音效已关闭',en:'Sound off'},
'contrast':{zh:'高对比度',en:'High contrast'},
'contrast_on':{zh:'高对比度已开启',en:'High contrast on'},
'contrast_off':{zh:'高对比度已关闭',en:'High contrast off'},
'contrast_state_on':{zh:'开',en:'On'},
'contrast_state_off':{zh:'关',en:'Off'},
'engine_not_ready':{zh:'引擎尚未就绪，请稍后再试',en:'Engine not ready, please try again later'},
'analysis_timeout':{zh:'分析超时，已停止',en:'Analysis timeout, stopped'},
'analyzing_all':{zh:'正在分析所有步骤...',en:'Analyzing all steps...'},
'analysis_done':{zh:'分析完成! 共',en:'Analysis complete! Total'},
'analyzing_progress':{zh:'正在分析...',en:'Analyzing...'},
// v1.2.3 round-51 (BACK-A): root-level exit-confirmation dialog strings.
//   handleBackPress shows the dialog when nothing is open (the final
//   level-by-level back level); 退出 calls AndroidBridge.exitApp().
'exit_confirm_title':{zh:'退出 Regalia？',en:'Exit Regalia?'},
// v1.2.4 round-161 (N13): the snapshot saves the live game and the cached analysis, NOT the
//   review mode or the review step. The old wording promised "review progress", which the
//   implementation cannot restore — say exactly what is saved.
'exit_confirm_msg':{zh:'当前对局与已缓存的分析会尽力自动保存（保存失败时最新对局可能无法恢复）。确定要退出应用吗？',en:'Your game and cached analysis are saved automatically on a best-effort basis (if the save fails, the latest game may not be recoverable). Exit the app?'},
'exit_confirm_yes':{zh:'退出',en:'Exit'},
'exit_save_failed_title':{zh:'⚠️ 存档写入失败',en:'⚠️ Save failed'},
'exit_save_failed_msg':{zh:'对局存档未能写入本地存储，现在退出可能无法恢复本局。仍要退出吗？',en:'The game snapshot could not be written to local storage. If you exit now, this game may not be recoverable. Exit anyway?'},
'btn_exit_anyway':{zh:'仍要退出',en:'Exit anyway'},
// v1.2.1 round-16: Clarify that 📊 in review mode opens the stats page
//   automatically once the background batch analysis completes. Without this
//   hint, users see only "正在分析..." and may not realize they need to wait
//   (and that the stats page will open on its own).
'stats_will_open_after_analysis':{zh:'分析完成后将进入统计页面',en:'Statistics will open after analysis completes'},
// v1.2.3 P2 (Issue #47 path 4): Toast shown right before the stats page opens
//   automatically after a deferred analyze-all batch completes. Previously
//   there was no feedback at this transition — the user waited in silence
//   until the stats Activity suddenly appeared.
'analysis_complete_opening_stats':{zh:'分析完成，正在打开统计页面...',en:'Analysis complete, opening statistics...'},
// v1.2.1 round-16: Proper i18n for the 10-min safety-timeout toast in
//   openStatsPage() — previously mixed zh + en ("正在分析... timed out").
'analysis_timed_out_retry':{zh:'分析超时，请重试',en:'Analysis timed out, please retry'},
// v1.1.2 Phase 68 (Issue 30 P2): Long-press-to-prioritize during analyze-all
'priority_eval_toast':{zh:'已优先分析此走法，批量分析将在该步完成后继续',en:'Prioritizing this move. Batch resumes after this step completes.'},
'priority_eval_already_cached':{zh:'此走法已分析完成',en:'This move is already analyzed.'},
'priority_eval_not_in_review':{zh:'长按优先分析仅在复盘模式可用',en:'Long-press priority is only available in review mode.'},
// v1.2.3 round-19: One-time startup hint toast — long-pressing the board
//   toggles the sensor-based board anti-shake (MainActivity
//   toggleStabilization; terminology aligned with its "棋盘防抖 /
//   Board stabilization" toasts).
'board_debounce_hint':{zh:'长按棋盘可开/关棋盘防抖',en:'Long-press the board to toggle board stabilization'},
// v1.2.3 round-19: Hint line shown under the review eval bar while an
//   analyze-all batch is running — tells the user about the existing
//   long-press-to-prioritize feature (_prioritizeReviewStep).
'review_batch_analyzing_hint':{zh:'批量分析进行中… 长按走法可设为优先',en:'Batch analysis in progress… Long-press a move to prioritize it'},
'js_error':{zh:'JS错误',en:'JS error'},
'promise_error':{zh:'Promise错误',en:'Promise error'},
'engine_unavailable_hint':{zh:'引擎不可用',en:'Engine unavailable'},
// v1.2.3 round-57c: visible feedback when the per-step safety timer skips a
//   silent step (was console-only — the user saw nothing for minutes).
'batch_step_timeout_skip':{zh:'引擎超时无响应，已跳过该步',en:'Engine timed out — step skipped'},
// v1.2.3 round-57c: batch termination toast — clearer than the bare
//   engine_unavailable_hint: tells the user cached progress survives and a
//   tap on Analyze resumes from the breakpoint.
'batch_terminated_hint':{zh:'引擎持续无响应，批量分析已停止；已完成进度已保留，重新点击即可继续',en:'Engine unresponsive — batch stopped. Progress kept; tap Analyze All to resume.'},
'ai_timeout':{zh:'AI思考超时，请重试',en:'AI thinking timeout, please retry'},
'tb_querying':{zh:'查询残局库...',en:'Querying endgame tablebase...'},
'fen_copy_prefix':{zh:'FEN已复制: ',en:'FEN copied: '},
'no_valid_review':{zh:'无有效复盘局面',en:'No valid review position'},
'board':{zh:'棋盘',en:'Board'},
// v1.2.4 round-180 (A02/A04/A09): accessibility strings shared by the board
//   grid aria-labels, the skip link and the ECO family selector. The spoken
//   piece names live in PN_A11Y / PN_A11Y_EN below so the visible PN / PN_EN
//   abbreviations (used in PGN / move lists) stay untouched.
'a11y_board':{zh:'棋盘，8乘8',en:'Chess board, 8 by 8'},
'a11y_empty':{zh:'空格',en:'empty'},
'a11y_selected':{zh:'已选中',en:'selected'},
'a11y_legal':{zh:'合法目标',en:'legal move'},
'a11y_white':{zh:'白',en:'white'},
'a11y_black':{zh:'黑',en:'black'},
'a11y_skip':{zh:'跳到棋盘',en:'Skip to board'},
'eco_family_label':{zh:'开局分类',en:'Opening family'},
'chart_global':{zh:'↹全局',en:'↹Global'},
'step_label':{zh:'第',en:'Step'},
// v1.2.3 round-12 (SonarCloud Bug #1 fix): Descriptive aria-label for the
// review-mode slider <input type="range">. The previous aria-label used
// step_label ("Step" / "第"), which is too terse for screen readers —
// TalkBack would announce just "Step" with no context. This key gives the
// control an unambiguous name (WCAG 2.1 Level A 4.1.2 Name, Role, Value).
'review_move_slider':{zh:'复盘步数',en:'Review move number'},
'built_in':{zh:'内置',en:'Built-in'},
'skill_level_desc':{zh:'降低引擎技术水平（0=最弱，20=最强）',en:'Reduce engine skill (0=weakest, 20=strongest)'},
'skill_elo_note':{zh:'限制Elo开启时，Skill Level由UCI_Elo自动决定',en:'Skill Level auto-set by UCI_Elo when Limit Elo is on'},
// v1.0.6 NEW: Gray-out explanations shown in the New Game dialog when a toggle
// is grayed out. Color matches var(--red) — the same color used by the Engine
// Configuration advanced settings dialog's "skill_elo_note" warning, so the
// visual language is consistent across both dialogs.
'gray_disabled_by_eco_book':{zh:'启用 AI 开局库时，Chess960 不可用（ECO 开局库要求标准初始局面）',en:'Chess960 is unavailable while AI Opening Book is enabled (ECO book requires the standard start position)'},
'gray_disabled_by_chess960':{zh:'启用 Chess960 时，AI 开局库不可用（Chess960 没有固定的开局理论）',en:'AI Opening Book is unavailable while Chess960 is enabled (Chess960 has no fixed opening theory)'},
'fen_invalid':{zh:'FEN格式无效',en:'Invalid FEN format'},
'paste_fen':{zh:'粘贴FEN字符串:',en:'Paste FEN string:'},
'render_error':{zh:'渲染出错，可以尝试刷新恢复对局',en:'Render error, try refreshing to recover'},
// v1.1.1 Phase 60 (audit i18n): Title for the render-error fallback page (was
//   hard-coded English "Render Error" in ui.js).
'render_error_title':{zh:'渲染错误',en:'Render Error'},
'refresh_page':{zh:'刷新页面',en:'Refresh Page'},
'new_game_settings':{zh:'新游戏设置',en:'New Game Settings'},
'play_color':{zh:'执棋颜色',en:'Play Color'},
'white_first':{zh:'白方（先手）',en:'White (first)'},
'black_second':{zh:'黑方（后手）',en:'Black (second)'},
'start_game_pawn':{zh:'开始游戏 ♟️',en:'Start Game ♟️'},
'piece':{zh:'棋子:',en:'Piece:'},
'color':{zh:'颜色:',en:'Color:'},
'turn_side':{zh:'走棋方:',en:'Turn:'},
'white_side':{zh:'⚪ 白方',en:'⚪ White'},
'black_side':{zh:'⚫ 黑方',en:'⚫ Black'},
'undo_setup':{zh:'撤销摆棋',en:'Undo Setup'},
'redo_setup':{zh:'恢复摆棋',en:'Redo Setup'},
'reset_board':{zh:'重置棋盘',en:'Reset Board'},
'clear_board':{zh:'清空棋盘',en:'Clear Board'},
'copy_fen_btn':{zh:'复制FEN',en:'Copy FEN'},
'import_fen_btn':{zh:'导入FEN',en:'Import FEN'},
'setup_error_title':{zh:'⚠️ 无法完成摆棋',en:'⚠️ Cannot complete setup'},
'understood':{zh:'知道了',en:'OK'},

'tb_mate_dist':{zh:'将杀距离',en:'Mate distance'},
'tb_dtz_dist':{zh:'零进距离',en:'DTZ distance'},
'tb_theory_draw':{zh:'理论和棋',en:'Theoretical draw'},
'tb_resist_dist':{zh:'抵抗距离',en:'Resistance distance'},
'tb_cat_win':{zh:'必胜',en:'Win'},
'tb_cat_syzygy_win':{zh:'必胜',en:'Win'},
'tb_cat_maybe_win':{zh:'可能胜',en:'Maybe win'},
'tb_cat_cursed_win':{zh:'理论胜(50步和)',en:'Cursed win (50-move)'},
'tb_cat_draw':{zh:'和棋',en:'Draw'},
'tb_cat_blessed_loss':{zh:'理论败(50步和)',en:'Blessed loss (50-move)'},
'tb_cat_maybe_loss':{zh:'可能败',en:'Maybe loss'},
'tb_cat_syzygy_loss':{zh:'必败',en:'Loss'},
'tb_cat_loss':{zh:'必败',en:'Loss'},
'tb_steps':{zh:'步',en:'steps'},
'review_analysis':{zh:'📑 复盘分析',en:'📑 Review Analysis'},
'copy_review_pgn':{zh:'复制走法记录PGN',en:'Copy PGN'},
'copy_review_fen':{zh:'复制当前复盘局面的FEN',en:'Copy FEN'},
'return_game':{zh:'返回对局',en:'Return to Game'},
'continue_from_here':{zh:'从此处继续',en:'Continue from here'},
'continue_from_here_hint':{zh:'以此局面继续对局（不可撤销）',en:'Continue the game from this position (irreversible)'},
  // v1.2.4 round-164: exact-clock / replayable-base gates for "Continue from here".
  'continue_clocks_unavailable':{zh:'此步缺少精确的棋钟快照，无法按计时方式从此处继续',en:'This step has no exact clock snapshot, so a timed continuation is not available'},
  'continue_base_unavailable':{zh:'该存档缺少可重放的起始局面，无法从此处继续',en:'This saved game has no replayable starting position, so it cannot be continued from here'},
'pgn_cache_manager':{zh:'📚 PGN 棋谱库',en:'📚 PGN Library'},
'pgn_cache_empty':{zh:'暂无已保存的棋谱。点击下方"保存当前PGN到棋谱库"按钮以创建。',en:'No saved games yet. Click "Save current PGN to library" below to create one.'},
'pgn_cache_read_failed':{zh:'棋谱列表读取失败，请关闭后重试。',en:'Could not read the game list. Close this dialog and try again.'},
'pgn_cache_name_prompt':{zh:'请输入棋谱名称（如：经典对局1）：',en:'Enter game name (e.g.: Classic Game 1):'},
'pgn_cache_save_default':{zh:'我的对局',en:'My Game'},
'pgn_cache_name_too_long':{zh:'名称过长（最多60字符）',en:'Name too long (max 60 chars)'},
'pgn_cache_name_invalid':{zh:'名称包含非法字符（/ \\ : * ? \" < > |）',en:'Name contains invalid chars (/ \\ : * ? \" < > |)'},
'pgn_cache_save_current':{zh:'保存当前PGN到棋谱库',en:'Save current PGN to library'},
'pgn_cache_delete_sel':{zh:'删除选中',en:'Delete Selected'},
'pgn_cache_close':{zh:'关闭',en:'Close'},
'pgn_cache_select_all':{zh:'全选',en:'Select All'},
'pgn_cache_select_none':{zh:'全不选',en:'Select None'},
'pgn_cache_count':{zh:'个棋谱',en:'game(s)'},
'pgn_cache_confirm_delete':{zh:'确定要删除选中的棋谱吗？此操作不可撤销。',en:'Delete selected games? This cannot be undone.'},
'pgn_cache_saved':{zh:'已保存',en:'Saved'},
'pgn_cache_deleted':{zh:'已删除',en:'deleted'},
'pgn_cache_imported':{zh:'已导入棋谱',en:'Game imported'},
'pgn_cache_save_failed':{zh:'保存失败',en:'Save failed'},
// v1.1.2 Phase 67 Task 67.2: New i18n keys for incomplete-eval-coverage prompt
'pgn_cache_partial_eval_title':{zh:'💾 部分步骤尚未评估',en:'💾 Some steps not yet analyzed'},
'pgn_cache_partial_eval_msg':{zh:'当前复盘有 N1 步，但仅有 N2 步已评估。完整保存评估注释 [%eval] 需先执行"分析全部"。',en:'This review has N1 steps but only N2 are analyzed. Run "Analyze All" first to capture every [%eval] annotation.'},
'pgn_cache_partial_eval_analyze_first':{zh:'先分析全部（推荐）',en:'Analyze All first (recommended)'},
'pgn_cache_partial_eval_save_as_is':{zh:'仍要保存（注释将缺失）',en:'Save anyway (evals will be missing)'},
'pgn_cache_analyze_then_save':{zh:'分析完成后将自动保存...',en:'Analysis will complete, then auto-save...'},
'pgn_cache_import_failed':{zh:'导入失败：棋谱不存在或为空',en:'Import failed: game not found or empty'},
// v1.0.4 Round-5 Rev20: Rename and Tag features
'pgn_cache_rename':{zh:'重命名',en:'Rename'},
'pgn_cache_rename_prompt':{zh:'请输入新的棋谱名称：',en:'Enter new game name:'},
'pgn_cache_renamed':{zh:'已重命名为',en:'Renamed to'},
'pgn_cache_rename_failed':{zh:'重命名失败：名称已存在或无效',en:'Rename failed: name already exists or invalid'},
'pgn_cache_tags':{zh:'标签',en:'Tags'},
'pgn_cache_tags_prompt':{zh:'请输入标签（用逗号分隔，最多10个，每个≤30字符）：',en:'Enter tags (comma-separated, max 10, each ≤30 chars):'},
'pgn_cache_tags_saved':{zh:'已保存标签',en:'Tags saved for'},
'pgn_cache_tags_save_failed':{zh:'标签保存失败',en:'Failed to save tags'},
// v1.0.4 Round-5 Rev21: Tag filter / search
'pgn_cache_search_placeholder':{zh:'搜索名称…',en:'Search by name…'},
'pgn_cache_retention_note':{zh:'已保存的棋谱会一直保留，除非你手动删除',en:'Saved games stay until you delete them'},
'pgn_cache_search_clear':{zh:'清除筛选',en:'Clear filter'},
'pgn_cache_filter_all':{zh:'全部',en:'All'},
// v1.0.8 PHASE 39: tag-presence filter buttons
'pgn_cache_filter_has_tags':{zh:'有标签',en:'Tagged'},
'pgn_cache_filter_no_tags':{zh:'无标签',en:'Untagged'},
'pgn_cache_filter_by_tag':{zh:'点击按此标签筛选',en:'Click to filter by this tag'},
'pgn_cache_filter_status':{zh:'筛选中：{count}/{total} 个匹配「{filter}」',en:'Filtering: {count}/{total} match "{filter}"'},
'pgn_cache_tag_prefix':{zh:'标签：',en:'Tags: '},
'strength_loading':{zh:'强度读取中',en:'Reading strength…'},
'engine_unavailable_banner':{zh:'⚠️ 引擎文件缺失，AI 功能不可用',en:'⚠️ Engine file is missing; AI features are unavailable'},
'pgn_cache_filter_no_match':{zh:'没有匹配的棋谱。请尝试其他关键词或清除筛选。',en:'No matching games. Try a different keyword or clear the filter.'},
// v1.0.4 Rev24 NEW: Human player rename feature i18n keys
'rename_player_hint':{zh:'点击重命名',en:'Click to rename'},
'rename_player_prompt':{zh:'输入你的名字（留空重置为"你"）：',en:'Enter your name (empty to reset to "You"):'},
'rename_player_saved':{zh:'已重命名为',en:'Renamed to'},
'rename_player_reset':{zh:'已重置为默认名称',en:'Reset to default name'},
'start_pos':{zh:'起始',en:'Start'},
'end_pos':{zh:'终局',en:'End'},
'step':{zh:'步',en:'step'},
'all_analyzed':{zh:'✅ 全部分析完成',en:'✅ All analyzed'},
'analyze_all_steps':{zh:'📑 分析全部',en:'📑 Analyze All'},
'select_promotion':{zh:'选择升变棋子',en:'Select Promotion'},
'engine_info':{zh:'引擎信息',en:'Engine Info'},
'engine_name':{zh:'名称',en:'Name'},
'engine_author':{zh:'作者',en:'Author'},
'engine_threads':{zh:'线程',en:'Threads'},
'engine_hash':{zh:'哈希',en:'Hash'},
'engine_restart':{zh:'🔄 重启引擎',en:'🔄 Restart Engine'},
'auto_config_hardware':{zh:'使用默认硬件参数',en:'Use default hardware'},
'auto_config_desc':{zh:'使用默认配置自动设定',en:'Auto-set using default configuration'},
'manual_settings':{zh:'手动设置',en:'Manual Settings'},
'thinking_threads':{zh:'思考线程 (Threads)',en:'Threads'},
'threads_rec':{zh:'推荐: 根据CPU核心数自动设置',en:'Recommended: Auto-set based on CPU cores'},
'hash_mb':{zh:'哈希大小 (Hash)',en:'Hash Size'},
'hash_rec':{zh:'推荐: 根据内存大小自动设置',en:'Recommended: Auto-set based on memory'},
'multipv_label':{zh:'多线分析 (MultiPV)',en:'MultiPV'},
'multipv_desc':{zh:'同时分析多条变例，开启后AI提示栏显示所有推荐走法及评分。对局模式建议1，分析模式建议2-5',en:'Analyze multiple lines. Shows all recommended moves in hint area. Suggest 1 for games, 2-5 for analysis'},
'move_overhead_label':{zh:'思考补偿 (Move Overhead)',en:'Move Overhead'},
'move_overhead_desc':{zh:'补偿网络和系统延迟',en:'Compensate for network and system latency'},
'show_wdl_label':{zh:'显示胜平负 (Show WDL)',en:'Show W/D/L'},
'show_wdl_desc':{zh:'在评估中显示胜/平/负概率',en:'Show win/draw/loss probabilities in eval'},
'skill_level_label':{zh:'技术等级 (Skill Level)',en:'Skill Level'},

'limit_elo_label':{zh:'限制Elo等级',en:'Limit ELO'},
'elo_target':{zh:'Elo目标',en:'ELO Target'},
// v1.2.4 round-128: the range follows Stockfish's own declaration
//   `option name UCI_Elo type spin default 1320 min 1320 max 3190`.
'elo_range_note':{zh:'取值范围 1320–3190（Stockfish 官方 UCI_Elo 范围，默认 1320；低于 1320 引擎无法更弱，高于 3190 会被引擎封顶）',en:'Range 1320–3190 (Stockfish official UCI_Elo range, default 1320; below 1320 the engine cannot play weaker, above 3190 it caps itself)'},
'setting_clamped':{zh:'{label} 范围为 {min}–{max}，已调整为 {value}',en:'{label} range is {min}–{max}; adjusted to {value}'},
'setting_save_failed':{zh:'保存失败，已恢复原值',en:'Save failed; restored the previous value'},
'elo_invalid':{zh:'Elo 必须是 1320–3190 之间的整数',en:'Elo must be a whole number from 1320 to 3190'},
'elo_clamped':{zh:'Elo 范围为 1320–3190，已调整为 {value}',en:'Elo range is 1320–3190; adjusted to {value}'},
'export_settings_btn':{zh:'📤 导出设置',en:'📤 Export'},
'import_settings_btn':{zh:'📥 导入设置',en:'📥 Import'},
'loading_title':{zh:'Regalia v1.2.5',en:'Regalia v1.2.5'},
'click_skip_loading':{zh:'点击跳过加载',en:'Click to skip loading'},
'brilliant':{zh:'妙着',en:'Brilliant'},
'blunder':{zh:'漏着',en:'Blunder'},
'great':{zh:'好着',en:'Great'},
'mistake':{zh:'错着',en:'Mistake'},
'good':{zh:'正着',en:'Good'},
'inaccuracy':{zh:'缓着',en:'Inaccuracy'},
'book':{zh:'平常',en:'Ordinary'},
'winning':{zh:'你赢了',en:'You Won'},
'losing':{zh:'你输了',en:'You Lost'},
'draw_game':{zh:'和棋',en:'Draw'},
'player_win':{zh:'你赢了',en:'You won'},
'player_loss':{zh:'你输了',en:'You lost'},
'player_eval':{zh:'玩家评估',en:'Player evaluation'},
'white_eval':{zh:'白方评估',en:'White score'},
'trend_pov_hint':{zh:'评估趋势（白方视角）：0轴以上正数为白方优势，0轴以下负数为黑方优势',en:'Eval trend (White perspective): positive above 0 = White advantage, negative below 0 = Black advantage'},
'wdl_win_short':{zh:'胜',en:'W'},
'wdl_draw_short':{zh:'和',en:'D'},
'wdl_loss_short':{zh:'负',en:'L'},
'wdl_player_hint':{zh:'玩家视角胜率/和率/负率',en:'Player win/draw/loss chances'},
'analyzing_ellipsis':{zh:'分析中',en:'Analyzing'},
// v1.2.4 round-103 (T-14): "分析中" must mean a search really is running.
//   Without this key a discarded eval callback left the bar frozen on 分析中.
'eval_not_available':{zh:'评估不可用',en:'Eval unavailable'},
'stalemate':{zh:'逼和！平局！',en:'Stalemate! Draw!'},
'fifty_move_draw':{zh:'50步规则和棋！',en:'50-move rule draw!'},
'seventy_five_move_draw':{zh:'75步规则和棋！',en:'75-move rule draw!'},
'threefold_draw':{zh:'三次重复和棋！',en:'Threefold repetition!'},
'fivefold_draw':{zh:'五次重复和棋！',en:'Fivefold repetition!'},
'insufficient_draw':{zh:'子力不足和棋！',en:'Insufficient material!'},
'huge_adv':{zh:'你大优',en:'Huge Advantage'},
'advantage':{zh:'你占优',en:'Advantage'},
'slight_adv':{zh:'你微优',en:'Slight Advantage'},
'equal_pos':{zh:'均势',en:'Equal'},
'slight_dis':{zh:'你微劣',en:'Slight Disadvantage'},
'disadvantage':{zh:'你劣势',en:'Disadvantage'},
'huge_dis':{zh:'你大劣',en:'Huge Disadvantage'},
'you_winning':{zh:'你必胜',en:'You are winning'},
'you_losing':{zh:'你必败',en:'You are losing'},
// v1.1.0 Phase 58: White-perspective eval labels for PGN {}/every-5-moves annotation.
//   These are White-POV (not player-POV) so the PGN comment is unambiguous regardless
//   of which side the human played. Thresholds mirror posDesc() in ui.js.
'pgn_white_winning':{zh:'白方必胜',en:'White winning'},
'pgn_white_huge_adv':{zh:'白方大优',en:'White huge advantage'},
'pgn_white_advantage':{zh:'白方占优',en:'White advantage'},
'pgn_white_slight_adv':{zh:'白方微优',en:'White slight advantage'},
'pgn_equal':{zh:'均势',en:'Equal'},
'pgn_black_slight_adv':{zh:'黑方微优',en:'Black slight advantage'},
'pgn_black_advantage':{zh:'黑方占优',en:'Black advantage'},
'pgn_black_huge_adv':{zh:'黑方大优',en:'Black huge advantage'},
'pgn_black_winning':{zh:'黑方必胜',en:'Black winning'},
'pgn_mate_white':{zh:'白方将杀',en:'White mates'},
'pgn_mate_black':{zh:'黑方将杀',en:'Black mates'},
// v1.1.1 Phase 59 Task 59.5: Resignation/timeout PGN comments follow the app's
//   global language (was hard-coded English). These keys are consumed by
//   _buildPGNString() in ai-bridge.js for the trailing {} comment on the last
//   move of a resigned or timed-out game.
'pgn_resign_white':{zh:'白方认输',en:'White resigns'},
'pgn_resign_black':{zh:'黑方认输',en:'Black resigns'},
'pgn_timeout_white_wins':{zh:'白方超时胜',en:'White wins by timeout'},
'pgn_timeout_black_wins':{zh:'黑方超时胜',en:'Black wins by timeout'},
// v1.2.3 round-25 (FIDE 6.9): timeout with insufficient material → draw comment
// v1.2.3 round-42 (42-1): wording finalized to strict FIDE 6.9 semantics —
//   the game is drawn when the side that did NOT flag cannot checkmate by any
//   possible series of legal moves (a broader criterion than mere "insufficient
//   material"; winnerLacksMatingMaterial below is the material-based proxy).
'pgn_timeout_draw_insufficient':{zh:'超时，但任何合法着法序列均无法将杀，和棋',en:'Timeout, but mate is impossible by any series of legal moves — draw'},
// v1.1.1 Phase 59 Task 59.4: Prefix label for the initial-position annotation
//   appended to the first move's {} comment (mirrors the every-5-moves
//   annotation but marks it as the initial position so dedup can detect it).
'pgn_initial_position':{zh:'初始局面',en:'Initial position'},
'loading_prefix':{zh:'加载中 ',en:'Loading '},
'empty_dir':{zh:'空目录',en:'Empty directory'},
'import_settings_title':{zh:'📥 导入设置',en:'📥 Import Settings'},
// round-54 (PR56 CR#12): the built-in browser is sandbox-scoped; public
//   storage settings files are picked via SAF.
'settings_saf_button':{zh:'📂 系统文件选择器',en:'📂 System file picker'},
'settings_saf_hint':{zh:'该目录不可直接浏览，请使用系统文件选择器',en:'This directory is not directly browsable — please use the system file picker'},
'cancel_btn':{zh:'取消',en:'Cancel'},
'import_settings_engine':{zh:'引擎',en:'Engine'},
'file_browse_label':{zh:'文件浏览',en:'File Browser'},
'checkmate_arrow':{zh:'→将杀',en:'→Mate'},
'escape_mate':{zh:'←脱杀',en:'←Unmate'},
'click_engine_config':{zh:'点击打开引擎配置',en:'Click to open engine config'},
'line_label':{zh:'线',en:'Line'},
'advanced_settings':{zh:'高级设置',en:'Advanced'},
'setup_no_white_king':{zh:'缺少白方王',en:'Missing white king'},
'setup_no_black_king':{zh:'缺少黑方王',en:'Missing black king'},
'setup_kings_adjacent':{zh:'双方王不能相邻',en:'Kings cannot be adjacent'},
'setup_pawn_on_rank':{zh:'兵不能在第',en:' pawn cannot be on rank '},
'setup_check_impossible':{zh:'方王处于被将军状态（非法局面）',en:' king is in check (illegal position)'},
'setup_king_count_over':{zh:'方王数量超过1个',en:' king count exceeds 1'},
'setup_piece_over_limit':{zh:'方棋子数超过上限16',en:' piece count exceeds limit of 16'},
'setup_pawn_over_8':{zh:'方兵超过8个',en:' pawns exceed 8'},
'setup_queen_over_9':{zh:'方后超过9个',en:' queens exceed 9'},
'setup_rook_over_10':{zh:'方车超过10个',en:' rooks exceed 10'},
'setup_bishop_over_10':{zh:'方象超过10个',en:' bishops exceed 10'},
'setup_knight_over_10':{zh:'方马超过10个',en:' knights exceed 10'},
// v1.0.8 PHASE 30: setup_rank en value changed from 'rank' to ' ' to fix broken English
//   concatenation (was producing "WhitePawn cannot be on rank1rank(a1)"). Chinese
//   '行' unchanged (Chinese needs no spaces). The rank number is appended directly
//   after setup_pawn_on_rank (which now ends with a space in English).
'setup_rank':{zh:'行',en:' '},
'setup_white':{zh:'白',en:'White'},
'setup_black':{zh:'黑',en:'Black'},
// PGN Import
'import_title':{zh:'🗃️ 导入',en:'🗃️ Import'},
'paste_fen_opt':{zh:'粘贴FEN（局面文本）',en:'Paste FEN (position text)'},
'paste_pgn_opt':{zh:'粘贴PGN（对局记录）',en:'Paste PGN (game record)'},
'select_pgn_file':{zh:'选择PGN文件',en:'Select PGN File'},
'pgn_imported':{zh:'PGN导入成功',en:'PGN imported'},
// v1.2.4 round-188 (F-13): a Chess960 position was inferred from its FEN
// because the PGN omitted [Variant "Chess960"].
'chess960_from_fen_notice':{zh:'检测到 Chess960 局面，已自动切换为 Chess960 模式',en:'Chess960 position detected — switched to Chess960 mode'},
'pgn_invalid':{zh:'PGN格式无效',en:'Invalid PGN format'},
// v1.0.8 PHASE 34: loading indicator for async PGN import
'importing_pgn':{zh:'⏳ 正在导入PGN…',en:'⏳ Importing PGN…'},
'pgn_fen_rejected':{zh:'此输入为FEN格式，请使用「粘贴FEN」按钮导入。PGN导入仅接受完整棋谱文本。',en:'This is FEN format. Please use the "Paste FEN" button instead. PGN import only accepts full game notation.'},
'pgn_paste_hint':{zh:'粘贴PGN棋谱字符串（仅限PGN格式，FEN请使用「粘贴FEN」按钮）',en:'Paste PGN game notation only (for FEN, use "Paste FEN" button)'},
// i18n for game-over checkmate message
'checkmate_excl':{zh:'将杀！',en:'Checkmate! '},
'wins_excl':{zh:'获胜！',en:' wins!'},
'white_short':{zh:'⚪ 白方',en:'⚪ White'},
// v1.0.4 Round-5 Rev27: Resign feature (DeepSeek review 2.1)
'resign_btn':{zh:'🏳️ 认输',en:'🏳️ Resign'},
'resign_confirm_title':{zh:'🏳️ 确认认输',en:'🏳️ Confirm Resignation'},
'resign_confirm_msg':{zh:'你确定要认输吗？这将结束当前对局，对方获胜。',en:'Are you sure you want to resign? This ends the current game; your opponent wins.'},
'resign_yes':{zh:'🗡️ 确认认输',en:'🗡️ Yes, Resign'},
'resign_no':{zh:'取消',en:'Cancel'},
// v1.2.3 round-48 (BUG-11): leading space added to the English values, same
//   convention as 'wins_excl' (' wins!') — the concatenation sites
//   (ui.js _gameOverStrFromStatus) join color + suffix with no separator,
//   producing "⚫ Blackresigns" / "⚪ Whitewins by timeout" before this fix.
'resigns_suffix':{zh:'认输',en:' resigns'},
// v1.0.4 Rev47: Timeout win suffix for _gameOverStrFromStatus('timeout')
'timeout_win_suffix':{zh:'超时胜',en:' wins by timeout'},
// v1.0.4 Round-5 Rev28: Stats page → main/review PGN import-back prompt
'stats_import_back_no_pgn':{zh:'统计页面未导入新 PGN，无需同步。',en:'No new PGN imported on the stats page; nothing to sync.'},
// v1.2.4 round-161 (N20): an old handoff dialog's retry cannot re-import over a newer request
'stats_import_back_superseded':{zh:'该 PGN 已被更新的导入请求取代，未重试。',en:'That PGN was superseded by a newer import request — not retried.'},
// v1.0.7 — Quick toolbar (below the board, above the player bar)
'quick_toolbar':{zh:'快捷工具栏',en:'Quick Toolbar'},
// v1.0.7 — Setup-mode castle-rights marker (🔁) and en-passant marker (⚡)
'setup_castle_marker':{zh:'易位权',en:'Castle'},
'setup_castle_marker_tip':{zh:'点击🔁后，再点击格子添加/取消易位标记（仅对在初始行上的同色车生效）',en:'Tap🔁, then tap a square to toggle the castle marker (only valid on same-color rooks on the initial rank)'},
'setup_ep_marker':{zh:'可被吃过路兵',en:'En Passant'},
'setup_ep_marker_tip':{zh:'点击⚡后，再点击格子添加/取消过路兵标记（棋盘上最多 1 个，必须与走棋方不同色的兵同格，该兵位于第 4/5 行，且其左或右侧有相邻的异色兵可吃过路兵）',en:'Tap⚡, then tap a square to toggle the en-passant marker (max 1 on board; must share the square with an opposite-color pawn on rank 4/5, with an adjacent enemy pawn that can capture it)'},
'setup_castle_err_not_rook':{zh:'易位标记必须与同色车在同一格',en:'Castle marker must share the square with a same-color rook'},
'setup_castle_err_wrong_rank':{zh:'易位标记所在的同色车必须在初始行（白方 a1–h1；黑方 a8–h8）',en:'Rook with castle marker must be on the initial rank (white: a1–h1; black: a8–h8)'},
'setup_castle_err_wrong_side':{zh:'易位标记所在的车与同色王的相对位置不合法',en:'Rook with castle marker is on the wrong side of the same-color king'},
'setup_castle_err_dup_side':{zh:'同一侧的同色车不能同时存在两个易位标记',en:'Two same-color rooks on the same side cannot both carry castle markers'},
'setup_castle_err_king_missing':{zh:'同色王不在棋盘上，无法判定易位标记的合法性',en:'Same-color king is missing — cannot validate castle marker'},
'setup_ep_err_no_pawn':{zh:'过路兵标记必须与兵在同一格',en:'En-passant marker must share the square with a pawn'},
'setup_ep_err_wrong_rank':{zh:'过路兵标记所在的兵必须在第 4 行（白兵）或第 5 行（黑兵）',en:'Pawn with en-passant marker must be on rank 4 (white) or rank 5 (black)'},
'setup_ep_err_blocked':{zh:'过路兵的跳过格或起始格被占用，该标记非法',en:'En-passant marker illegal: skipped or origin square is occupied'},
'setup_ep_err_wrong_color':{zh:'过路兵标记所在的兵的颜色必须与走棋方不同',en:'Pawn with en-passant marker must be the opposite color of the side to move'},
'setup_ep_err_no_capturer':{zh:'过路兵标记所在的兵的左或右侧必须有相邻的异色兵（可吃过路兵的兵）',en:'Pawn with en-passant marker must have an adjacent enemy pawn that can capture it'},
// v1.2.4 round-94: bilingual feedback for the new dialogs / toasts.
//   Every key carries zh + en; T() falls back to zh automatically.
'settings_import_failed':{zh:'导入失败',en:'Import failed'},
'settings_import_done_detail':{zh:'查看导入详情',en:'View import details'},
'settings_saved_pending_engine':{zh:'设置已保存，引擎启动后生效',en:'Settings saved; applied when the engine starts'},
'stats_html_exported':{zh:'已导出到：',en:'Exported to: '},
'stats_html_export_failed':{zh:'HTML 导出失败',en:'HTML export failed'},
'export_write_failed':{zh:'导出文件写入失败',en:'Export file could not be written'},
'pgn_import_failed_restored':{zh:'导入失败，已恢复原对局',en:'Import failed; previous game restored'},
// v1.2.4 round-100 (T-05): shown when the rollback itself FAILED — the
//   previous game could NOT be restored. Distinct from the message above so
//   the user is never told "restored" while looking at a hybrid board.
'pgn_import_failed_not_restored':{zh:'导入失败，且未能恢复原对局',en:'Import failed; the previous game could NOT be restored'},
// v1.2.4 round-100 (T-29): the engine "go" ack watchdog. The ack can be
//   skipped by the Java side (compensateRacedStop abandons a queued go),
//   so the request is treated as CANCELLED after the bounded timeout.
'engine_go_ack_retry':{zh:'引擎未响应，正在重试…',en:'Engine did not respond; retrying…'},
'engine_go_ack_cancelled':{zh:'引擎未响应，本次请求已取消',en:'Engine did not respond; the request was cancelled'},
// v1.2.4 round-124 (B10-11): the `go` write failed, so no search was started.
'engine_go_write_failed':{zh:'引擎写入失败，本次请求已取消',en:'Engine write failed; the request was cancelled'},
  // v1.2.4 round-131: the retry path tells the user the turn is being retried.
  'engine_go_write_retrying':{zh:'引擎写入失败，正在重试',en:'Engine write failed; retrying'},
// v1.2.4 round-124 (B4): the reported Threads/Hash is not (yet) confirmed by the engine.
'engine_opt_unconfirmed':{zh:'已下发未确认',en:'sent, not confirmed'},
'engine_opt_failed':{zh:'写入失败，显示上次确认值',en:'write failed — last confirmed value'},
'engine_opt_unknown':{zh:'未知',en:'unknown'},
'stats_pgn_handoff_title':{zh:'🗃️ 导入内容未送达',en:'🗃️ Import not delivered'},
'stats_pgn_handoff_msg':{zh:'统计页的 PGN 尚未送达主界面，是否重试？',en:'The PGN from the stats page did not reach the game. Retry?'},
'bridge_unavailable_title':{zh:'⚠️ 引擎接口不可用',en:'⚠️ Engine bridge unavailable'},
'bridge_unavailable_msg':{zh:'页面可浏览但功能不可用。是否重新连接引擎？',en:'The page is readable but not functional. Reconnect the engine?'},
'flip_mode_title':{zh:'🔃 翻转方式',en:'🔃 Flip mode'},
'flip_mode_msg':{zh:'仅翻转视角不会改变执子方；换边会让引擎替你走棋。',en:'View-only keeps your side; switching sides lets the engine move for you.'},
'flip_view_only':{zh:'👁️ 仅翻转视角',en:'👁️ Flip view only'},
'flip_switch_side':{zh:'↕️ 换边（引擎接手）',en:'↕️ Switch side (engine plays)'},
'autoconfig_overwrite_title':{zh:'⚙️ 开启自动配置？',en:'⚙️ Enable auto config?'},
'autoconfig_overwrite_msg':{zh:'开启后将用硬件检测值覆盖手动设置的线程数与哈希，是否继续？',en:'This replaces your manual Threads/Hash with detected values. Continue?'},
'autoconfig_recomputed':{zh:'已导入；自动配置已重新计算线程/哈希',en:'Imported; auto config recomputed Threads/Hash'},
'batch_terminated_no_progress':{zh:'分析已停止：长时间无进展',en:'Analysis stopped: no progress for a long time'},
'permission_request_failed':{zh:'权限请求失败，请到系统设置中开启',en:'Permission request failed; enable it in system settings'},
'engine_service_deferred':{zh:'回到前台后将恢复引擎保活',en:'Engine keep-alive will resume when back in foreground'},
'deferred':{zh:'延迟生效',en:'Deferred'},
'btn_retry':{zh:'重试',en:'Retry'},
'btn_later':{zh:'稍后',en:'Later'},
'btn_discard':{zh:'放弃',en:'Discard'},
'btn_continue':{zh:'继续',en:'Continue'},
'btn_cancel':{zh:'取消',en:'Cancel'},
'import_failed_title':{zh:'设置导入失败',en:'Settings import failed'},
// v1.2.4 round-100 (T-50 / T-52): bilingual notice for a REFUSED second
//   export. The SAF export slot is keyed by a FIXED request code, so a
//   second export of the same kind could overwrite the first one's pending
//   content and the first file received the second export's data. The
//   second launch is now rejected; this notice tells the user why.
'export_already_in_progress':{zh:'导出正在进行中，请先完成当前导出',en:'An export is already in progress; finish it first'},
'stats_export_in_progress':{zh:'导出正在进行中，请先完成当前导出',en:'An export is already in progress; finish it first'},
// v1.2.4 round-112 (L-01): the two SAF picker strings used to be hardcoded English.
'activity_unavailable':{zh:'当前界面不可用',en:'Activity unavailable'},
'file_picker_unavailable':{zh:'文件选择器不可用',en:'File picker unavailable'},
'file_picker_no_data':{zh:'文件选择器未返回有效数据，请重试',en:'The file picker returned no valid data; please retry'},
// v1.2.4 round-112 (O-07): the explicit crash-recovery prompt. ui.js registers
//   these idempotently at load time, so with the entries present that
//   registration becomes a no-op.
'recovery_prompt_title':{zh:'上次异常退出',en:'Previous session ended unexpectedly'},
'recovery_prompt_msg':{zh:'检测到上次异常退出时保存的对局存档，是否恢复？（不恢复或超时将丢弃该存档）',en:'A snapshot of the game from the previous unexpected exit was found. Restore it? (Not restoring — or letting the prompt time out — discards the snapshot.)'},
'recovery_prompt_title_exit':{zh:'上次退出时保存的对局',en:'Game saved at your last exit'},
'recovery_prompt_msg_exit':{zh:'检测到上次正常退出时保存的对局存档，是否恢复？（主动选择不恢复会丢弃该存档；提示超时会保留，下次启动仍会询问）',en:'A snapshot of the game from your previous normal exit was found. Restore it? (Choosing not to restore discards it; letting the prompt time out keeps it for the next start.)'},
'recovery_btn_restore':{zh:'恢复对局',en:'Restore game'},
'recovery_btn_discard':{zh:'放弃并清除存档',en:'Discard and delete snapshot'},
'recovery_restore_failed':{zh:'恢复失败，存档已丢弃',en:'Restore failed — the snapshot was discarded'},
};
// v1.2.4 round-182 (F3): visible high-contrast preference helpers.
//   The preference is dual-written to localStorage and the SharedPreferences
//   KV bridge so it survives a WebView storage wipe, and read bridge-first so
//   a change made on stats.html is visible when the main page resumes.
const A11Y_CONTRAST_STORAGE_KEY='Regalia_a11y_contrast';
function _normalizeA11yContrastValue(v){return (v==='on'||v==='off')?v:null;}
function _readA11yContrastPreference(){
  let v=null;
  try{
    if(typeof AndroidBridge!=='undefined'&&AndroidBridge&&typeof AndroidBridge.persistentGet==='function'){
      v=_normalizeA11yContrastValue(AndroidBridge.persistentGet(A11Y_CONTRAST_STORAGE_KEY));
    }
  }catch(e){console.warn('[GameLogic] contrast persistentGet failed:',e?.message?e.message:e);}
  if(v){
    try{localStorage.setItem(A11Y_CONTRAST_STORAGE_KEY,v);}catch(e){console.warn('[GameLogic]',e?.message?e.message:e);}
    return v==='on';
  }
  try{v=_normalizeA11yContrastValue(localStorage.getItem(A11Y_CONTRAST_STORAGE_KEY));}catch(e){console.warn('[GameLogic]',e?.message?e.message:e);}
  if(v)return v==='on';
  return true;
}
function _applyA11yContrast(on){
  a11yContrastOn=(on!==false);
  try{
    const de=document.documentElement;
    if(de&&de.dataset)de.dataset.a11yContrast=a11yContrastOn?'on':'off';
    else if(de&&typeof de.setAttribute==='function')de.setAttribute('data-a11y-contrast',a11yContrastOn?'on':'off');
  }catch(e){console.warn('[GameLogic] contrast apply failed:',e?.message?e.message:e);}
  return a11yContrastOn;
}
function _persistA11yContrastPreference(on){
  const v=on?'on':'off';
  try{localStorage.setItem(A11Y_CONTRAST_STORAGE_KEY,v);}catch(e){console.warn('[GameLogic]',e?.message?e.message:e);}
  try{
    if(typeof AndroidBridge!=='undefined'&&AndroidBridge){
      if(typeof AndroidBridge.persistentSetSync==='function'){
        const ok=AndroidBridge.persistentSetSync(A11Y_CONTRAST_STORAGE_KEY,v);
        if(ok===false&&typeof AndroidBridge.persistentSet==='function')AndroidBridge.persistentSet(A11Y_CONTRAST_STORAGE_KEY,v);
      }else if(typeof AndroidBridge.persistentSet==='function'){
        AndroidBridge.persistentSet(A11Y_CONTRAST_STORAGE_KEY,v);
      }
    }
  }catch(e){console.warn('[GameLogic] contrast persist failed:',e?.message?e.message:e);}
}
function _syncA11yContrastFromStore(){
  const on=_readA11yContrastPreference();
  if(on===a11yContrastOn)return a11yContrastOn;
  _applyA11yContrast(on);
  try{if(typeof _refreshA11yContrastButton==='function')_refreshA11yContrastButton();}catch(e){console.warn('[GameLogic] contrast button refresh failed:',e?.message?e.message:e);}
  return a11yContrastOn;
}
(function(){
  _applyA11yContrast(_readA11yContrastPreference());
  try{
    window.addEventListener('storage',function(e){if(!e||e.key===A11Y_CONTRAST_STORAGE_KEY)_syncA11yContrastFromStore();});
    document.addEventListener('visibilitychange',function(){if(!document.hidden)_syncA11yContrastFromStore();});
    window.addEventListener('focus',function(){_syncA11yContrastFromStore();});
  }catch(e){console.warn('[GameLogic] contrast sync listeners failed:',e?.message?e.message:e);}
})();
// Auto-detect language on startup
(function(){
  try{const saved=localStorage.getItem('Regalia_lang');if(saved==='zh'||saved==='en'){_lang=saved;return;}}catch(e){console.warn('[GameLogic]',e?.message?e.message:e);}
  // v1.0.4 Round-5 Rev16: Fall back to persistent Java store when HyperOS 3 wiped localStorage
  try{if(typeof AndroidBridge!=='undefined'&&AndroidBridge.persistentGet){const persisted=AndroidBridge.persistentGet('Regalia_lang');if(persisted==='zh'||persisted==='en'){_lang=persisted;try{localStorage.setItem('Regalia_lang',persisted);}catch(e){console.warn('[GameLogic]',e?.message?e.message:e);}return;}}}catch(e){console.warn('[GameLogic]',e?.message?e.message:e);}
  try{if(typeof AndroidBridge!=='undefined'&&typeof AndroidBridge.getSystemLanguage==='function'){const sysLang=AndroidBridge.getSystemLanguage();_lang=(sysLang&&sysLang.startsWith('zh'))?'zh':'en';return;}}catch(e){console.warn('[GameLogic]',e?.message?e.message:e);}
  try{const navLang=navigator.language||navigator.userLanguage||'';_lang=navLang.startsWith('zh')?'zh':'en';}catch(e){_lang='zh';}
})();
// v1.2.3 P1 (Round 18 i18n-P1-3): Sync <html lang> with the detected startup
//   language so TalkBack uses the correct TTS engine before the first toggle.
try{document.documentElement.lang=(_lang==='zh')?'zh-CN':'en';}catch(e){console.warn('[GameLogic]',e?.message?e.message:e);}

window.onerror=function(msg,url,line,col,error){
    const errInfo={
        message:String(msg),
        url:String(url||''),
        line:line||0,
        column:col||0,
        stack:error?.stack?String(error.stack):'no stack',
        timestamp:new Date().toISOString(),
        // v1.2.4 round-158 (N36/N37): _engineReady is a `let` declared in a later module, so
        //   before it is initialised even `typeof` throws (TDZ) and the real error is lost.
        engineReady:(function(){try{return typeof _engineReady!=='undefined'?_engineReady:undefined;}catch(e){return undefined;}})()
    };
    console.error('=== Regalia JS Error ===',errInfo);
    // NON-DESTRUCTIVE: Show toast instead of replacing entire DOM
    // Previous implementation destroyed app.innerHTML which made the app unusable
    // v1.2.4 round-150: showToast touches bindings declared in LATER modules, so during early
    //   evaluation this handler threw a TDZ ReferenceError itself and swallowed the real error.
    try{showToast(T('js_error')+': '+String(msg).substring(0,80)+(line?' (line:'+line+')':''), 6000);}catch(e){console.error('[GameLogic] toast failed',e);}
    // For severe errors, log but don't destroy the UI
    return true; // Suppress default error handling
};
window.addEventListener('unhandledrejection',function(e){
    try{
        console.error('=== Unhandled Promise Rejection ===',e.reason);
        showToast(T('promise_error')+': '+(e.reason&&e.reason.message!=null?String(e.reason.message).substring(0,80):String(e.reason).substring(0,80)), 6000);
    }catch(err){
        try{console.error('[GameLogic] unhandledrejection handler failed',err);}catch(_e){}
    }
});

const PV={pawn:100,knight:325,bishop:338,rook:500,queen:975,king:20000};// Piece values for ECO path selection only (not position evaluation)
const OPP_COLOR={white:'black',black:'white'};
// Board square constants (avoid repetition)
const SQ_LIGHT='linear-gradient(135deg,#e8d5b0,#f0dcc0,#e8d5b0)';const SQ_DARK='linear-gradient(135deg,#8b6914,#7a5c12,#8b6914)';

const SQ_SEL='#5a4030';const LBL_LIGHT='#4a3a0a';const LBL_DARK='#f0dcb0';
// Coordinate label stroke colors: dark squares use dark stroke, light squares use bright stroke
// This ensures readability regardless of board background — the main label color OR the stroke
// will always have sufficient contrast against the square color.
const LBL_STROKE_LIGHT='rgba(255,230,150,0.85)'; // Bright stroke for light-square labels
const LBL_STROKE_DARK='rgba(30,15,0,0.85)';      // Dark stroke for dark-square labels
const SYM={white:{king:'♔\uFE0E',queen:'♕\uFE0E',rook:'♖\uFE0E',bishop:'♗\uFE0E',knight:'♘\uFE0E',pawn:'♙\uFE0E'},black:{king:'♚\uFE0E',queen:'♛\uFE0E',rook:'♜\uFE0E',bishop:'♝\uFE0E',knight:'♞\uFE0E',pawn:'♟\uFE0E'}};
const PN={king:'王',queen:'后',rook:'车',bishop:'象',knight:'马',pawn:'兵'};
const PN_EN={king:'K',queen:'Q',rook:'R',bishop:'B',knight:'N',pawn:'P'};
// _KING_PIECE_STYLE: shared piece-styling constants for _hdrKingIconHTML
// (ui.js) and _loadingKingIconHTML (ai-bridge.js). Extracted to avoid
// duplicating the color/stroke/shadow values across two functions.
// round-60 (F-1): moved here from ui.js — game-logic.js is the FIRST module
// in the bundle, so the const is initialized before any consumer runs;
// ai-bridge.js's top-level _showLoadingOverlay() previously hit the TDZ
// (typeof does NOT guard a later const — it throws ReferenceError) and the
// dedup intent was silently void (always the inline fallback copy).
const _KING_PIECE_STYLE={
  white:{color:'#E8E8F0',stroke:'rgba(30,15,0,.85)',shadow:'rgba(30,15,0,.55)',sym:'\u2654'},
  black:{color:'#1A1A2E',stroke:'rgba(255,230,150,.85)',shadow:'rgba(255,230,150,.55)',sym:'\u265A'}
};
// v1.2.4 round-162 (A1): single source of truth for the king glyph rendering.
// Mirrors the board-piece CSS (.sq .pc.w / .sq .pc.bk) attribute-for-attribute:
// same font stack, weight 400, text emoji presentation, stroke and glow.
function _kingGlyphHTML(color,fontSizeRem,extraStyle){
  // v1.2.4 round-180 (A08/C06): decorative glyph (aria-hidden) whose colours
  //   follow the theme tokens --king-w-color / --king-b-* so the white king
  //   stays readable on light surfaces and the black king gets a gold plaque
  //   in dark mode (see index.html.tpl theme blocks).
  const isB=color==='black';
  const ps=_KING_PIECE_STYLE[isB?'black':'white'];
  const box=isB?'background:var(--king-b-bg,transparent);padding:var(--king-b-pad,0);border-radius:var(--king-b-radius,0);':'';
  return '<span aria-hidden="true" style="'+box+'font-size:'+fontSizeRem+'rem;font-weight:400;font-variant-emoji:text;-webkit-font-variant-emoji:text;color:'+(isB?'var(--king-b-color,#1A1A2E)':'var(--king-w-color,#E8E8F0)')+';-webkit-text-stroke:.3px '+ps.stroke+';text-shadow:0 0 .8px '+ps.shadow+';font-family:\'DejaVu Sans\',\'Noto Sans\',\'Segoe UI Symbol\',sans-serif;'+(extraStyle||'')+'">'+ps.sym+'\uFE0E</span>';
}
function pieceName(type){return _lang==='en'?(PN_EN[type]||type):(PN[type]||type);}
// v1.2.4 round-180 (A02): spoken piece names for the board grid's aria-label.
//   PN / PN_EN are abbreviations used by PGN notation and move lists; screen
//   readers get the full piece word instead (王/后/车/象/马/兵, King/Queen/...).
const PN_A11Y={king:'王',queen:'后',rook:'车',bishop:'象',knight:'马',pawn:'兵'};
const PN_A11Y_EN={king:'King',queen:'Queen',rook:'Rook',bishop:'Bishop',knight:'Knight',pawn:'Pawn'};
function a11yPieceName(type){return _lang==='en'?(PN_A11Y_EN[type]||type):(PN_A11Y[type]||type);}
// v1.2.4 round-180 (A02) / round-181 (A03/A06): aria-label for one logical
//   square (rr=0 is rank 8, cc=0 is file a). Format:
//   "<col><row> <piece>[, selected][, legal move][, castling-rook hint]"
//   or "<col><row> empty". Piece color words are localized too.
function a11ySqLabel(rr,cc,p,isSel,isLegal,isCastleRook){
  const sq=String.fromCharCode(97+cc)+(8-rr);
  let t;
  if(p){
    const colorWord=T(p.color==='white'?'a11y_white':'a11y_black');
    const pieceWord=a11yPieceName(p.type);
    t=sq+' '+(_lang==='en'?pieceWord+' '+colorWord:colorWord+pieceWord);
  }else{
    t=sq+' '+T('a11y_empty');
  }
  if(isSel)t+=', '+T('a11y_selected');
  if(isLegal)t+=', '+T('a11y_legal');
  if(isCastleRook)t+=', '+T('castle_rook_hint');
  return t;
}
// v1.2.4 round-180 (A02/B03): the single roving tab stop of the 8x8 board
//   grid, keyed by logical square rr*8+cc. 0 = a8 (top-left, the first cell
//   in DOM order) so the initial render has exactly one tabindex="0" cell.
let _a11yCurKey=0;
function a11yTabFor(rr,cc){return (rr*8+cc)===_a11yCurKey?0:-1;}
function _principlesHTML(){
const zh='<div class="tip-item"><b>中心控制</b>：尽早控制中心格(d4,d5,e4,e5)，这是棋盘各方向的交叉点。马在中心控制8格，在边角仅2-4格。控制中心能最大化子力效能，限制对手发展，迫其在局促边翼行棋</div><div class="tip-item"><b>快速出子</b>：尽快出动轻子（马、象）投入战斗，避免重复走同一子或过早出后。让全军协同作战，而非让个别棋子成为"孤狼"</div><div class="tip-item"><b>王的安全</b>：不要轻率推进王城兵（f,g,h兵），兵墙是王翼的坚固堡垒，推进会破坏兵链暴露致命斜线和开放线。尽早易位将王藏于兵盾之后</div><div class="tip-item"><b>兵链完整</b>：孤兵、叠兵和落后兵机动性受限且极易成为攻击靶子。维持相互保护的兵链是确保阵地稳固的关键，正如卡斯帕罗夫所言："兵的结构决定局面的长期优劣"</div><div class="tip-item"><b>空间优势</b>：用稳健的兵链向前推进挤压对手生存空间，使其子力互相干涉、协调困难，从而为你创造致命的战术漏洞</div><div class="tip-item"><b>通路兵</b>：制造并推进通路兵（尤其是连接通路兵），它是中残局的终极武器。通路兵能牵制对手大量子力防守，逼近底线升变将直接决定胜负</div><div class="tip-item"><b>子力协调</b>：单个棋子无论多强都无法独自赢棋。优秀的协调意味着子力间相互支援、合力攻击同一目标，并避免"孤狼综合征"</div><div class="tip-item"><b>开放线</b>：一旦出现开放线或半开放线，迅速用车（或双车重叠）占领，这是重子入侵敌方底线的最有效途径</div><div class="tip-item"><b>侧翼突破</b>：中心封闭时，沿兵链指向的侧翼发起兵突破打开战线。例如：白方兵链d4-e5指向王翼应在王翼突破；黑方d5-e6指向后翼应在后翼突破</div><div class="tip-item"><b>兑换原则</b>："优势时简化，劣势时复杂"。占优时主动兑换导入胜势残局；劣势时保留复杂以寻找战术反击（如长将、陷阱）的机会</div>';
const en='<div class="tip-item"><b>Center Control</b>: Seize center squares (d4, d5, e4, e5) early — the crossroads of the board. A Knight in the center controls 8 squares vs. only 2-4 on the edge. Controlling the center maximizes piece efficiency, restricts the opponent, and forces them to play on cramped wings</div><div class="tip-item"><b>Piece Development</b>: Develop minor pieces (Knights, Bishops) quickly into battle; avoid moving the same piece twice or bringing the Queen out too early. Let your army fight as a team, not as lone wolves</div><div class="tip-item"><b>King Safety</b>: Do not push kingside pawns (f, g, h) prematurely — the pawn wall is the King\'s fortress. Pushing them breaks the pawn chain and exposes fatal diagonals and open files. Castle early to tuck the King behind the pawn shield</div><div class="tip-item"><b>Pawn Structure</b>: Isolated, doubled, and backward pawns have limited mobility and become easy targets. Maintain a mutually protective pawn chain to secure your position. As Kasparov noted: "Pawn structure determines the long-term character of the position"</div><div class="tip-item"><b>Space Advantage</b>: Advance your pawn chain to squeeze the opponent\'s space, causing their pieces to interfere with each other and creating fatal tactical vulnerabilities</div><div class="tip-item"><b>Passed Pawns</b>: Create and advance passed pawns (especially connected passed pawns) — the ultimate weapon in the middlegame and endgame. They tie down enemy pieces for defense, and promotion near the back rank decides the game</div><div class="tip-item"><b>Piece Coordination</b>: No single piece, however powerful, can win a game alone. Good coordination means pieces support each other and attack the same target — avoid the "lone wolf syndrome"</div><div class="tip-item"><b>Open Files</b>: Once an open or semi-open file appears, quickly occupy it with Rooks (or doubled Rooks) — the most effective path for heavy pieces to invade the opponent\'s back rank</div><div class="tip-item"><b>Flank Breakthrough</b>: When the center is locked, launch a pawn break on the flank where your pawn chain points. E.g., White pawns d4-e5 point kingside → break kingside; Black pawns d5-e6 point queenside → break queenside</div><div class="tip-item"><b>Exchange Principle</b>: "Simplify when ahead, complicate when behind." Actively trade pieces to reach a winning endgame when you have the advantage; keep the position complex to find tactical counterplay (perpetual check, traps) when behind</div>';
return _lang==='en'?en:zh;
}
let CELL=50;
let REVIEW_CELL=40;
// v1.0.7 PHASE 5: Read safe-area insets from CSS custom properties (set by
// AndroidManifest shortEdges mode + viewport-fit=cover). These tell us how
// much space the system reserves for notches/cutouts/R-corners. We must
// subtract them from the available viewport when sizing the board, otherwise
// the board's rightmost column (h-file) gets clipped by the safe-area inset.
let _safeInsets={top:0,bottom:0,left:0,right:0};
function _readSafeInsets(){
  try{
    const cs=getComputedStyle(document.documentElement);
    const _parse=(v)=>{const m=Number.parseFloat(v);return Number.isNaN(m)?0:m;};
    _safeInsets.top=_parse(cs.getPropertyValue('--safe-top'))||0;
    _safeInsets.bottom=_parse(cs.getPropertyValue('--safe-bottom'))||0;
    _safeInsets.left=_parse(cs.getPropertyValue('--safe-left'))||0;
    _safeInsets.right=_parse(cs.getPropertyValue('--safe-right'))||0;
  }catch(e){/* defaults stay 0 */}
}
// v1.0.7 PHASE 5: First-principles board sizing.
// Available width = viewport width - safe-area insets - 3px finger-grip
// clearance (right) - board border (4px total, 2px each side) - anti-shake
// stabilization clearance (6px, only in portrait) - 28px row-label column
// (the .rlbl div to the LEFT of the board).
// Available height (portrait) = viewport height - safe-area insets - header
// (~50px) - AI/player bars (~80px each = 160px) - quick toolbar (~40px) -
// file labels (~16px) - some padding (~24px).
// We then take the floor of (min(availW, availH) / 8) and clamp to [30, 90].
// The previous implementation used hard-coded thresholds (vh>500?50:...) that
// didn't account for safe-area insets, the 3px right grip clearance, OR the
// 28px row-label column — causing the h-file to be clipped on notched phones
// and on phones where the row labels pushed the board past the right edge.
function _recalcCellSize(){
  _readSafeInsets();
  const vw=window.innerWidth;
  const vh=window.innerHeight;
  const isLandscape=vw>vh;
  // v1.0.7 PHASE 7: Use the ACTUAL available content width of #app, not
  // window.innerWidth. #app has padding-right:calc(env(safe-area-inset-right)+3px)
  // and padding-left:env(safe-area-inset-left). The previous code used
  // window.innerWidth and then ALSO subtracted safe-area + 3px grip, which
  // double-counted the #app padding. But the real problem was that .main
  // ALSO has its own padding (8px in portrait, 6px in landscape), which was
  // NOT being subtracted at all — causing the board to overflow by ~16px.
  // Fix: read #app's computed content width directly, then subtract .main's
  // padding. This is the ground-truth available width for the board + row labels.
  let _appContentW=vw;
  let _appContentH=vh;
  try{
    const appEl=document.getElementById('app');
    if(appEl?.clientWidth>0){
      const cs=getComputedStyle(appEl);
      // With box-sizing:border-box, clientWidth = content + padding.
      // Content width = clientWidth - paddingLeft - paddingRight.
      const pl=Number.parseFloat(cs.paddingLeft)||0;
      const pr=Number.parseFloat(cs.paddingRight)||0;
      const pt=Number.parseFloat(cs.paddingTop)||0;
      const pb=Number.parseFloat(cs.paddingBottom)||0;
      _appContentW=appEl.clientWidth-pl-pr;
      _appContentH=appEl.clientHeight-pt-pb;
      // v1.0.7 PHASE 7: if the computed content width is unreasonably small
      // (e.g. #app hasn't been laid out yet), fall back to vw-based calculation
      // with safe-area subtraction.
      if(_appContentW<100||_appContentH<100){
        _appContentW=vw-_safeInsets.left-_safeInsets.right-3;
        _appContentH=vh-_safeInsets.top-_safeInsets.bottom;
      }
    }else{
      // #app not yet in DOM — use vw with safe-area subtraction.
      _appContentW=vw-_safeInsets.left-_safeInsets.right-3;
      _appContentH=vh-_safeInsets.top-_safeInsets.bottom;
    }
  }catch(e){
    _appContentW=vw-_safeInsets.left-_safeInsets.right-3;
    _appContentH=vh-_safeInsets.top-_safeInsets.bottom;
  }
  // .main padding (from CSS): portrait=8px each side, landscape=6px each side.
  const _mainPad=isLandscape?6:8;
  // Board border: 4px total (2px each side in base CSS, but portrait overrides
  // to 3px). We use the larger value (4px) to be safe.
  const _boardBorder=4;
  // Anti-shake margin: reserves space on BOTH sides of the board for the
  // ±8px translate3d applied by StabilizationHelper. Previously only 8px was
  // reserved (in _horizOverhead), but the board is left-aligned in .bsec —
  // when anti-shake shifts it RIGHTward by 8px, the right edge needs 8px of
  // clearance to avoid being clipped by .main's overflow-x:hidden.
  // v1.0.8 PHASE 26 (fix): reserve 12px total (8px for max displacement +
  // 4px buffer) so the board's right edge is never clipped when anti-shake
  // is active. This slightly shrinks the landscape board as the user requested.
  const _antiShake=12;
  // Row-label column (.rlbl): 28px wide, sits LEFT of the board.
  const _rowLabelW=28;
  // v1.0.7 PHASE 7: Total horizontal overhead = .main padding (left+right) +
  // row labels + board border + anti-shake. We do NOT subtract safe-area or
  // 3px grip again because #app's content width already excludes them (they're
  // in #app's padding).
  const _horizOverhead=(_mainPad*2)+_rowLabelW+_boardBorder+_antiShake;
  if(isLandscape){
    // Landscape: board height is the primary constraint.
    // v1.0.7 PHASE 10: Reserve enough vertical space for header (~36px) +
    // file labels (~14px) + AI bar (~40px) + player bar (~40px) + quick
    // toolbar (~36px) + gaps/padding (~24px) = ~190px. Plus .main padding
    // (12px). Total vertical overhead = 202px.
    // Also add a proportional reserve: on very tall screens (tablets), the
    // board shouldn't dominate — cap at 60px so the panel gets enough room.
    const _vertOverhead=202;
    const availH=_appContentH-_vertOverhead-(_mainPad*2);
    const maxByHeight=Math.floor(availH/8);
    // v1.0.7 PHASE 10: Increase panel minimum width to 240 so the
    // "走法记录" (move history) panel has enough room. Also compute the
    // panel width as a PROPORTION of the available width (at least 30%),
    // so on wide tablets the panel grows with the screen.
    const _panelMin=240;
    const _panelProportional=Math.floor(_appContentW*0.30);
    const _panelW=Math.max(_panelMin,_panelProportional);
    const _gap=6;
    const availW=_appContentW-_panelW-_gap-_horizOverhead;
    const maxByWidth=Math.floor(availW/8);
    // v1.0.7 PHASE 10: Lower the landscape cap from 72 to 60 to prevent the
    // board from squeezing the move history panel on phones and tablets.
    // 60px * 8 = 480px board, still very readable.
    CELL=Math.max(30,Math.min(maxByHeight,maxByWidth,60));
  }else{
    // Portrait: width is the primary constraint, but height also matters.
    const availW=_appContentW-_horizOverhead;
    const maxByWidth=Math.floor(availW/8);
    // Available height: viewport - header (~50px) - AI bar (~50px) - player
    // bar (~50px) - quick toolbar (~40px) - file labels (~16px) - padding.
    const _vertOverhead=246;
    const availH=_appContentH-_vertOverhead;
    const maxByHeight=Math.floor(availH/8);
    CELL=Math.max(30,Math.min(maxByWidth,maxByHeight,90));
  }
  REVIEW_CELL=Math.max(28,Math.round(CELL*0.8));
}
_recalcCellSize();
// v1.0.4 Rev31 FIX: orientation change / resize scroll restoration bug.
// Previously: after orientation change, render() rebuilt the DOM. The save
// phase read _oldReviewBody.scrollTop from the OLD (portrait/landscape)
// layout, then the restore phase applied that scrollTop to the NEW layout
// — where the same pixel offset points to a DIFFERENT move (or no move at
// all, since scrollHeight differs between portrait and landscape). The
// review-moves-list scroll-into-view logic didn't fire either, because
// _lastReviewStepScrolled still matched reviewStep (no step change).
// Result: the review move list appeared at a wrong/random scroll position
// after orientation change, "jumping away" from the active move.
//
// Fix: on resize/orientationchange, force _lastReviewStepScrolled=-2 (the
// sentinel "never scrolled" value) so that the next render's scroll-into-
// view logic re-centers the active move in the NEW layout. Also reset
// _mlistScrollState.valid=false so the main move list doesn't restore a
// stale pixel offset (it'll re-snapshot from the new DOM). For review-body,
// we DON'T restore the old scrollTop on orientation change (the active-move
// scroll-into-view handles re-centering instead).
let _resizeTimer=0;let _isOrientationChange=false;
// v1.0.4 Rev31: flag set by orientationchange, consumed by the next render()
// cycle to skip the stale-scrollTop restore for .review-body (the active-move
// scroll-into-view logic handles re-centering instead).
let _skipReviewBodyScrollRestore=false;
window.addEventListener('resize',()=>{
  clearTimeout(_resizeTimer);
  _resizeTimer=setTimeout(()=>{
    // v1.2.4 round-146: a soft keyboard popup fires resize too, and a full render then
    //   destroys the input the user is typing in. A real rotation still re-renders.
    const _ae=(typeof document!=='undefined'&&document.activeElement)?document.activeElement:null;
    if(!_isOrientationChange&&_ae&&(_ae.tagName==='INPUT'||_ae.tagName==='TEXTAREA'))return;
    const _oldCell=CELL;
    _recalcCellSize();
    if(CELL!==_oldCell||_isOrientationChange){
      // Force re-scroll of the active review move after layout change
      if(typeof _lastReviewStepScrolled!=='undefined')_lastReviewStepScrolled=-2;
      // Invalidate main move-list scroll state so it re-snapshots
      if(typeof _mlistScrollState!=='undefined'){_mlistScrollState.valid=false;}
      // Skip the stale review-body scrollTop restore on this render
      _skipReviewBodyScrollRestore=true;
      _isOrientationChange=false;
      render();
    }
  },150);
});
// orientationchange fires before resize on most Android devices; use it as
// a signal that the layout change is a rotation (not a keyboard popup etc.)
window.addEventListener('orientationchange',()=>{_isOrientationChange=true;});
const KNIGHT_OFFSETS=[[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]];
const DIR_ROOK=[[0,1],[0,-1],[1,0],[-1,0]];
const DIR_BISHOP=[[1,1],[1,-1],[-1,1],[-1,-1]];
const DIR_QUEEN=[...DIR_ROOK,...DIR_BISHOP];
function posAlg(p){return String.fromCodePoint(97+p.col)+(8-p.row)}
function algPos(a){if(!a)return null;
  // Type coercion: if input is a number, try converting to string first
  if(typeof a==='number')a=String(a);
  // v1.0.8 PHASE 30: also reject strings longer than 2 chars (e.g. 'e4e5' move
  //   strings, 'e10' malformed input) which were silently truncated before.
  if(typeof a!=='string'||a.length!==2)return null;
  try{const col=a.charCodeAt(0)-97,row=8-Number.parseInt(a[1],10);if(col<0||col>7||Number.isNaN(row)||row<0||row>7){return null;}return{row,col}}catch(e){return null}}
function inB(r,c){return r>=0&&r<8&&c>=0&&c<8}

// AI-GEN: AI assisted
// This code was AI-assisted and has been reviewed for AGPL v3 compliance.
//
// v1.0.8 PHASE 22: Personified piece-move animation system.
// Redesigned per "棋魂 · 国际象棋拟人化走棋动画" reference. Each piece has a
// distinct personality expressed through per-piece keyframe animations:
//   pawn  (胆小 timid)      — hesitate-back then dart forward
//   knight(灵活 agile)      — L-shape parabolic jump with rotation
//   bishop(机敏 sharp)      — quick diagonal with golden glow trail
//   rook  (生猛 fierce)     — charge-dash-impact with light board shake
//   queen (沉重 heavy)     — graceful arc with heavy board shake
//   king  (庄严 solemn)     — heavy measured step with heavy board shake
//
// Implementation:
//   - Web Animations API (el.animate()) for GPU-composited 120fps motion
//   - All keyframes use translate3d + scale + optional rotate (transform-only)
//   - Board shake (WAAPI on .bwrap, round-57) for landing impact
//   - prefers-reduced-motion fully respected (skip animation, keep sound)
//   - Chess960 castling: king + rook animate concurrently (kingStayedPut
//     skips king overlay when king is already on its castling target)
//   - _animGen generation counter prevents stale closures from corrupting
//     newer animation state (race-condition guard from v1.0.7 Phase 18)
//   - _activeAnimEls tracks overlay nodes for re-attach after DOM rebuild
//
// Durations are ~60% of the reference spec (reference is for demo mode;
// gameplay needs to stay responsive). Personality ordering preserved:
//   pawn < bishop < rook < knight < queen < king (timid → solemn).
const ANIM_DURATIONS={pawn:260,knight:380,bishop:270,rook:290,queen:520,king:560};
const ANIM_EASINGS={
  pawn:'cubic-bezier(0.25,0.05,0.25,1.15)',
  knight:'cubic-bezier(0.34,1.42,0.64,1)',
  bishop:'cubic-bezier(0.05,0.92,0.18,1)',
  rook:'cubic-bezier(0.95,0.05,0.25,1)',
  queen:'cubic-bezier(0.5,0,0.1,1)',
  king:'cubic-bezier(0.5,0,0.05,1)'
};
// v1.2.3 round-58: per-piece shake durations live in SHAKE_DURATIONS below
//   (the old SHAKE_LIGHT/HEAVY/MASSIVE_DUR trio is retired with the CSS
//   strength model — see the per-piece design comment at _shakeKeyframesFor).

let _cachedBwrap=null;
let animationInProgress=false;
let _lastAnimMv=null; // set by callers of animateMove for Chess960 castling detection
// v1.0.8 PHASE 22: _animGen prevents stale _finishAnim closures from a prior
// animateMove call corrupting newer animation state. Bumped on every entry.
let _animGen=0;
// v1.0.8 PHASE 22: Track active overlay nodes so they can be re-attached
// after render() rebuilds the .bwrap DOM (e.g., on cell-size recalculation).
let _activeAnimEls=[];

// Board landing feedback. v1.2.3 round-58: PER-PIECE WAAPI signatures.
//   The CSS-era design had three fixed strengths (light/heavy/massive) with
//   axis-fixed oscillation. WAAPI builds keyframes at runtime, so each piece
//   now gets its own signature — and the impulse is DIRECTION-AWARE: the
//   board is knocked along the move's travel direction (dx,dy of the mover),
//   which the static CSS keyframes could never do.
//   Design language (per piece personality):
//     queen  · 掷地有声 — directional slam, then a vertical ground-pound with
//              three decaying aftershocks. The most elaborate of the set.
//     king   · 玉玺重印 (round-58b redesign, round-58c intensified) — an
//              imperial seal stamping a decree: a short anticipation LIFT,
//              then ONE hard accelerating downward STAMP (11px — the sharpest
//              single impact in the set, the "铿锵"), a second smaller contact
//              THUD as the weight re-settles, then a slow, deep, low-frequency
//              decay. The heaviest and longest signature (680ms). Gravitas
//              with a metallic strike, not a soft thud.
//     rook   · 生猛 — a fast directional charge-jolt with a hard stop and a
//              single snap-back. Short and brutal.
//     knight · 灵活 — the L-jump lands on a spring: a quick vertical bounce
//              with a second smaller hop.
//     bishop · 机敏 — one thin, sharp zing along the diagonal axis. Barely
//              there, like a blade.
//     pawn   · 瑟瑟发抖 — a tiny high-frequency tremble after touchdown.
//   All keyframes are pure translate3d (compositor-side, zero reflow), with
//   per-interval easing (CSS keyframe semantics — round-57c).
//   v1.2.3 round-58b: amplitudes moderately boosted across the board
//   (~+20-30%) after user feedback that the set felt weak; the king's
//   signature was rebuilt from scratch (see above).
//   v1.2.3 round-59: 谐振仿真 (resonance simulation). A real board struck by
//   a landing piece does not stop after hand-placed thumps — it RINGS. The
//   board is a damped harmonic oscillator:
//       y(τ) = A · e^(−d·τ) · cos(2πf·τ)     (τ = seconds since ring onset)
//   Each piece keeps its signature STRIKE phase (personality: the queen's
//   directional slam, the king's anticipation-lift + stamp), then the
//   aftershock tail is GENERATED from this model by _ringKfs below —
//   quarter-period sampling (4 keyframes per cycle) keeps the sine faithful
//   under per-interval easing. Per-piece physics:
//     - natural frequency f: heavier pieces excite the board lower & slower
//       (king 6.5Hz → pawn 22Hz — heavy things ring deep, light things buzz);
//     - damping d: brutal stops die fast (rook 20/s), springs ring on
//       (knight 11/s, underdamped by nature).
//   Validation: the hand-tuned round-58 tails already sat almost exactly ON
//   this curve (king: 3.2/1.9/1.1/0.6 hand-tuned vs 3.5/2.2/1.4/0.9 model) —
//   the model makes the decay exact and the period regular, which is what
//   reads as "natural" to the eye. Durations (SHAKE_DURATIONS) unchanged.
const _SHAKE_EASING='cubic-bezier(.36,.07,.19,.97)';
// Impact easing for the king's stamp segment: accelerate INTO the hit
//   (ease-in character) so the landing reads as a strike, not a drift.
const _SHAKE_STAMP_EASING='cubic-bezier(.55,.06,.35,1)';
// Per-piece durations (ms). Piece overlay ANIM_DURATIONS govern flight;
//   these govern ONLY the landing shake.
const SHAKE_DURATIONS={pawn:220,knight:240,bishop:160,rook:280,queen:620,king:680};
// v1.2.3 round-59: legacy strength-name alias retained for any stale caller
//   ('light'→pawn-class tremor, 'heavy'→king, 'massive'→queen).
const _SHAKE_ALIASES={light:'pawn',heavy:'king',massive:'queen'};

// v1.2.3 round-59: damped-harmonic ring tail generator (谐振仿真).
//   Emits quarter-period samples of y(τ)=A0·e^(−d·τ)·cos(2πf·τ) from onset
//   offset t0 until the amplitude dies below perception (0.08px, checked at
//   PEAKS only — zero crossings are legitimately ~0) or the animation window
//   ends, then closes at rest (1, 0). A0 carries the SIGN of the first peak
//   (e.g. the king's recoil starts the ring negative). (ax,ay) is the
//   oscillation axis: vertical ring (0,1), or directional (ux,uy).
//   τ advances by a quarter period per sample, so cos(2πfτ)=cos(i·π/2).
function _ringKfs(K,t0,dur,A0,f,d,ax,ay,E){
  const kfs=[];
  const q=1000/(4*f)/dur;            // quarter-period, normalized offsets
  const T=1/(4*f);                   // quarter-period, seconds
  for(let i=0;i<48;i++){             // hard cap — far past any real ring
    const t=t0+i*q;
    if(t>0.995)break;
    const amp=A0*Math.exp(-d*T*i)*Math.cos(Math.PI/2*i);
    if(i>0&&i%2===0&&Math.abs(amp)<0.08)break; // peak died below perception
    kfs.push(K(t,ax*amp,ay*amp,E));
  }
  kfs.push(K(1,0,0));
  return kfs;
}

// Build the keyframe array for a piece's landing shake.
//   ux/uy: unit vector of the mover's travel direction (0 when unknown).
//   Returns WAAPI keyframes: {transform, offset, easing?}.
//   Structure: signature STRIKE keyframes (personality) + _ringKfs tail
//   (physics, round-59).
function _shakeKeyframesFor(piece,ux,uy){
  const E=_SHAKE_EASING;
  const K=(t,x,y,e)=>{const kf={transform:'translate3d('+x.toFixed(2)+'px,'+y.toFixed(2)+'px,0)',offset:t};if(e)kf.easing=e;return kf;};
  const dur=SHAKE_DURATIONS[piece]||220;
  switch(piece){
    case 'queen':{
      // 掷地有声 — strike: directional slam (1.4× along travel) →
      //   counter-swing, then the vertical ground-pound IS the ring's first
      //   peak: 8Hz, slow decay (heavy), vertical with a directional lean.
      const sx=ux*7.5, sy=uy*7.5;
      return [
        K(0,0,0,E), K(0.07,sx,sy,E), K(0.16,-sx*0.5,-sy*0.5,E),
        ..._ringKfs(K,0.26,dur,6,8,8,ux*0.22,1,E)
      ];
    }
    case 'king':{
      // 玉玺重印 — strike: short anticipation LIFT (the seal rises), then ONE
      //   hard stamp straight down, accelerating INTO the hit (11px — the
      //   sharpest single displacement of the set, the 铿锵). The recoil is
      //   the ring's first peak: 6.5Hz with the slowest decay of the set —
      //   heavy things ring deep and long. Pure vertical; no lateral skitter.
      //   (round-60: ring first peak −5.5→−7px — user feedback: the king's
      //   shake amplitude still reads too light against the queen's 6px
      //   ground-pound; the stamp keeps 11px, the RING now carries the
      //   gravitas. Model output: −7/+4.42/−2.79/+1.76/−1.11/+0.70/…)
      const sx=ux*3;
      return [
        K(0,0,0,E),
        K(0.05,-sx*0.35,-2.2,E),              // anticipation — the seal rises
        K(0.15,sx,11,_SHAKE_STAMP_EASING),    // THE STAMP — 铿锵
        ..._ringKfs(K,0.24,dur,-7,6.5,6,0,1,E)
      ];
    }
    case 'rook':{
      // 生猛 — strike: ONE hard directional charge-jolt. The ring is fast
      //   (12Hz) and heavily damped (20/s) — a brutal stop that snaps back
      //   along the travel axis and dies quickly.
      return [K(0,0,0,E),
        ..._ringKfs(K,0.09,dur,6.2,12,20,ux,uy,E)];
    }
    case 'knight':{
      // 灵活 — the L-jump lands on a spring: vertical-dominant bounce with a
      //   whisper of travel direction (0.625·ux ≈ the old 2px at 3.2px peak).
      //   11Hz with light damping — springs are underdamped, the ring carries.
      return [K(0,0,0,E),
        ..._ringKfs(K,0.12,dur,3.2,11,11,ux*0.625,1,E)];
    }
    case 'bishop':{
      // 机敏 — one thin sharp zing along the travel (diagonal) axis, then a
      //   fast high ring (16Hz) that dies almost immediately (24/s): a
      //   blade's "ting".
      return [K(0,0,0,E),
        ..._ringKfs(K,0.18,dur,2.7,16,24,ux,uy,E)];
    }
    case 'pawn':
    default:{
      // 瑟瑟发抖 — a tiny high-frequency tremble (22Hz), decaying fast.
      //   Still the weakest of the set; now a true harmonic tremor along the
      //   original diagonal axis (1.1,−0.7 normalized → 0.843,−0.537; |A|=1.304)
      //   instead of hand-placed jitter (round-59).
      return [K(0,0,0,E),
        ..._ringKfs(K,0.12,dur,1.304,22,18,0.843,-0.537,E)];
    }
  }
}

// In-flight shake Animation — cancelled (not reflow-restarted) on re-trigger.
let _shakeAnim=null;
// _triggerBoardShake(pieceOrStrength, dx, dy): fire the landing shake for a
//   piece. dx/dy are the mover's total pixel travel (board coords, pre-flip
//   NOT required — callers pass display-space deltas); the shake impulse is
//   normalized from their direction. Legacy strength strings map via
//   _SHAKE_ALIASES.
function _triggerBoardShake(piece,dx,dy){
  try{
    const bwrap=_cachedBwrap||(_cachedBwrap=document.querySelector('.bwrap'));
    if(!bwrap||!bwrap.parentNode){_cachedBwrap=null;return;}
    // Suspend stabilization so the shake transform isn't fought (the
    //   StabilizationHelper re-applies .stabilized on the next sensor event,
    //   ~20ms — imperceptible).
    if(bwrap.classList.contains('stabilized'))bwrap.classList.remove('stabilized');
    if(_shakeAnim){try{_shakeAnim.cancel();}catch(e){console.warn('[GameLogic]',e?.message?e.message:e);}_shakeAnim=null;}
    const kind=_resolveShakeKind(piece);
    // Unit travel direction (display space). Zero-length → no directional
    //   component (pure vertical signatures still work).
    let ux=0,uy=0;
    if(typeof dx==='number'&&typeof dy==='number'){
      const len=Math.hypot(dx,dy);
      if(len>0.001){ux=dx/len;uy=dy/len;}
    }
    const kfs=_shakeKeyframesFor(kind,ux,uy);
    const dur=SHAKE_DURATIONS[kind]||220;
    const a=bwrap.animate(kfs,{duration:dur});
    _shakeAnim=a;
    // Identity-guarded cleanup: a cancel() from a NEWER shake fires the old
    //   animation's oncancel (not onfinish), so onfinish only runs for a
    //   naturally-completed shake — safe to release the reference then.
    a.onfinish=function(){if(_shakeAnim===a)_shakeAnim=null;};
  }catch(e){console.warn('[GameLogic]',e?.message?e.message:e);}
}
function _resolveShakeKind(piece){
  if(typeof piece==='string'&&SHAKE_DURATIONS[piece]!=null)return piece;
  if(typeof piece==='string'&&_SHAKE_ALIASES[piece])return _SHAKE_ALIASES[piece];
  return 'pawn';
}

// Personified piece animations. Each returns a Promise resolving on finish.
// dx/dy are total pixel offsets from source to destination.
// All keyframes use translate3d for GPU compositing; scale/rotate/filter
// add personality without breaking the composited layer.

// 兵 · 瑟瑟发抖：颤颤巍巍、轻飘飘，仿佛随时会被风吹走
// v1.0.8 PHASE 26 (optimization): The pawn now "瑟瑟发抖" (shivers/quivers).
//   Design intent: a timid pawn that hesitates, trembles with high-frequency
//   low-amplitude jitter, drifts forward "轻飘飘" (feather-light) with reduced
//   scale, and lands softly. The trembling is achieved via many small keyframes
//   with alternating ±offset. All keyframes mutate ONLY transform (GPU-composited)
//   to sustain high fps — no per-frame filter/shadow changes.
function _animPawn(el,dx,dy,dur,easing){
  return new Promise(resolve=>{
    const kfs=[];
    const steps=22;
    // Tremor parameters: high-frequency, low-amplitude jitter.
    // The jitter amplitude is proportional to cell size so it scales with board.
    const tremorAmp=CELL*0.018; // ~1.8% of cell — visible but not jarring
    const tremorFreq=14; // alternations across the journey (high freq = "发抖")
    // The pawn drifts forward on a slightly non-linear path (hesitate → drift → settle).
    // Scale stays below 1.0 for most of the journey to feel "轻飘飘" (light/airy),
    // then briefly expands to 1.0 on landing (gentle touchdown, no impact).
    for(let i=0;i<=steps;i++){
      const t=i/steps;
      // Non-linear progress: hesitate (0-0.2), drift (0.2-0.8), settle (0.8-1.0)
      let progress;
      if(t<0.2)progress=t*0.5;           // hesitant start (slow)
      else if(t<0.8)progress=0.1+(t-0.2)*1.1; // drift (faster)
      else progress=0.76+(t-0.8)*1.2;    // settle
      // Base position
      let x=dx*progress, y=dy*progress;
      // Tremor: alternating ±offset on both axes, decaying toward landing
      const tremorDecay=t<0.85?1:(1-(t-0.85)/0.15); // fade tremor in last 15%
      const phase=t*tremorFreq*Math.PI*2;
      x+=Math.sin(phase*1.7)*tremorAmp*tremorDecay;
      y+=Math.cos(phase*2.3)*tremorAmp*0.7*tremorDecay;
      // Scale: < 1.0 for most of journey (轻飘飘), gentle 1.0 at landing
      let scale;
      if(t<0.9)scale=0.82+Math.sin(t*Math.PI)*0.06; // 0.82-0.88, feather-light
      else scale=0.88+(t-0.9)/0.1*0.12; // expand to 1.0 for soft landing
      kfs.push({transform:'translate3d('+x.toFixed(2)+'px,'+y.toFixed(2)+'px,0) scale('+scale.toFixed(3)+')'});
    }
    const a=el.animate(kfs,{duration:dur,easing:easing,fill:'forwards'});
    // v1.2.3 round-58: the pawn lands with a tiny high-frequency tremble
    //   (瑟瑟发抖) — its own shake signature, direction-aware via dx/dy.
    a.onfinish=function(){_triggerBoardShake('pawn',dx,dy);resolve();};
  });
}

// 马 · 灵活：L形抛物线跳跃，带轻微弹跳和旋转 (agile: L-shape parabolic jump)
// v1.0.8 PHASE 22 (优化): keyframe 数量从 24 减至 18 以降低 GC 压力，
//   提升流畅度。运动公式不变（抛物线弧 + L 形偏向 + 旋转）。
// v1.0.8 PHASE 23 (smoothness): removed per-frame `filter: drop-shadow`
//   from keyframes — the overlay's shadow is a static text-shadow layer on
//   .move-anim (CSS, round-57; was a drop-shadow filter before that), so
//   each frame is a pure transform update.
function _animKnight(el,dx,dy,dur,easing){
  return new Promise(resolve=>{
    const steps=18;
    const kfs=[];
    const arcHeight=CELL*0.28; // 28% of cell size
    for(let i=0;i<=steps;i++){
      const t=i/steps;
      const arc=4*t*(1-t);            // parabola: 0→1→0
      const phaseBias=Math.sin(t*Math.PI)*0.15;
      // L-shape feel: bias toward the longer axis mid-flight
      const x=dx*t+(Math.abs(dy)>Math.abs(dx)?phaseBias*Math.sign(dy)*arcHeight*0.15:0);
      const y=dy*t+(Math.abs(dx)>Math.abs(dy)?phaseBias*Math.sign(dx)*arcHeight*0.15:0)-arc*arcHeight;
      const scale=1+arc*0.18;
      const rot=Math.sin(t*Math.PI*2)*4;
      kfs.push({transform:'translate3d('+x+'px,'+y+'px,0) scale('+scale+') rotate('+rot+'deg)'});
    }
    const a=el.animate(kfs,{duration:dur,easing:easing,fill:'forwards'});
    // v1.2.3 round-58: the knight's L-jump lands on a spring — quick
    //   vertical bounce with a second hop.
    a.onfinish=function(){_triggerBoardShake('knight',dx,dy);resolve();};
  });
}

// 象 · 机敏：极快斜线 (sharp: quick diagonal)
// v1.0.8 PHASE 23 (smoothness): removed per-frame `filter: drop-shadow`
//   (golden glow) from keyframes — the overlay's shadow is a static
//   text-shadow layer on `.move-anim` (round-57; was a drop-shadow filter).
//   The bishop's signature "golden trail" is
//   now conveyed by the scale curve alone, which is sufficient for the
//   short 270ms duration.
function _animBishop(el,dx,dy,dur,easing){
  return new Promise(resolve=>{
    const kfs=[
      {transform:'translate3d(0px,0px,0) scale(1)',offset:0},
      {transform:'translate3d('+(dx*0.15)+'px,'+(dy*0.15)+'px,0) scale(1.05)',offset:0.15},
      {transform:'translate3d('+(dx*0.5)+'px,'+(dy*0.5)+'px,0) scale(1.08)',offset:0.5},
      {transform:'translate3d('+(dx*0.85)+'px,'+(dy*0.85)+'px,0) scale(1.03)',offset:0.85},
      {transform:'translate3d('+dx+'px,'+dy+'px,0) scale(1)',offset:1}
    ];
    const a=el.animate(kfs,{duration:dur,easing:easing,fill:'forwards'});
    // v1.2.3 round-58: one thin sharp zing along the diagonal axis.
    a.onfinish=function(){_triggerBoardShake('bishop',dx,dy);resolve();};
  });
}

// 车 · 生猛：蓄力顿挫，猛冲到目标，伴随轻震 (fierce: charge-dash-impact)
function _animRook(el,dx,dy,dur,easing){
  return new Promise(resolve=>{
    const kfs=[
      {transform:'translate3d(0px,0px,0) scale(1)',offset:0},
      {transform:'translate3d(0px,0px,0) scale(1.08)',offset:0.08},
      {transform:'translate3d(0px,0px,0) scale(0.96)',offset:0.14},
      {transform:'translate3d('+(dx*0.04)+'px,'+(dy*0.04)+'px,0) scale(1.02)',offset:0.18},
      {transform:'translate3d('+(dx*0.92)+'px,'+(dy*0.92)+'px,0) scale(1.05)',offset:0.86},
      {transform:'translate3d('+dx+'px,'+dy+'px,0) scale(1.12)',offset:0.94},
      {transform:'translate3d('+dx+'px,'+dy+'px,0) scale(0.98)',offset:0.98},
      {transform:'translate3d('+dx+'px,'+dy+'px,0) scale(1)',offset:1}
    ];
    const a=el.animate(kfs,{duration:dur,easing:easing,fill:'forwards'});
    a.onfinish=function(){_triggerBoardShake('rook',dx,dy);resolve();};
  });
}

// 后 · 铿锵有力、掷地有声：最沉重的移动 + 落地巨型震屏（比车更震撼）
// v1.0.8 PHASE 26 (optimization): The queen now "铿锵有声、掷地有声" — heavier
//   than the rook. Design: long duration (520ms), large scale swell mid-flight
//   (queen is the most powerful piece — she carries weight), a dramatic
//   pre-landing compression (t>0.85: scale dips to 0.92 then snaps to 1.18 on
//   impact), and the MASSIVE-class board shake on landing (the most elaborate
//   signature — directional slam + ground-pound + aftershocks).
//   The pre-landing dip + impact snap creates the "铿锵" (clanking/resounding)
//   feel. All keyframes mutate ONLY transform to sustain high fps.
function _animQueen(el,dx,dy,dur,easing){
  return new Promise(resolve=>{
    const steps=18;
    const kfs=[];
    const arcSign=(Math.abs(dx)>Math.abs(dy))?-1:1;
    const arcAmt=Math.min(Math.abs(dx),Math.abs(dy))*0.18+CELL*0.10;
    for(let i=0;i<=steps;i++){
      const t=i/steps;
      const sin=Math.sin(t*Math.PI);
      const x=dx*t+(dy!==0?sin*arcAmt*arcSign*0.4:0);
      const y=dy*t-(dx!==0?sin*arcAmt*arcSign*0.4:0)-sin*5;
      let scale;
      if(t<0.85){
        // Mid-flight: large swell (queen carries weight — she is the strongest)
        scale=1+sin*0.12;
      }else{
        // Pre-landing compression (dip to 0.92) then impact snap (1.18 → 1.0)
        // This creates the "铿锵" clanking feel — wind up, then slam.
        const lt=(t-0.85)/0.15; // 0→1 over last 15%
        if(lt<0.35)scale=1.12-lt*0.57;        // wind down: 1.12 → 0.92
        else if(lt<0.55)scale=0.92+(lt-0.35)*1.3; // snap up: 0.92 → 1.18
        else scale=1.18-(lt-0.55)/0.45*0.18;  // settle: 1.18 → 1.0
      }
      kfs.push({transform:'translate3d('+x.toFixed(2)+'px,'+y.toFixed(2)+'px,0) scale('+scale.toFixed(3)+')'});
    }
    const a=el.animate(kfs,{duration:dur,easing:easing,fill:'forwards'});
    // v1.0.8 PHASE 26: queen landing triggers the MASSIVE-class shake
    //   (most elaborate signature; the king's stamp is the sharpest single hit)
    a.onfinish=function(){_triggerBoardShake('queen',dx,dy);resolve();};
  });
}

// 王 · 威严庄重：比车更沉稳，每步微沉，落地重击 (solemn: heavier than rook)
// v1.0.8 PHASE 26 (optimization): The king now "威严庄重" — more solemn/steady
//   than the rook. Design: longest flight duration (560ms), four measured
//   "steps" (the king does not glide — he plants each foot deliberately), a
//   very subtle scale breath (1.0 → 1.02 → 1.0) to convey regal gravitas, and
//   the 玉玺重印 shake on landing (round-58c: the sharpest single stamp and
//   longest ring-out of the set — see _shakeKeyframesFor).
//   The step-wise y-wobble is retained but smoothed. All keyframes mutate ONLY
//   transform to sustain high fps.
function _animKing(el,dx,dy,dur,easing){
  return new Promise(resolve=>{
    const steps=28;
    const kfs=[];
    for(let i=0;i<=steps;i++){
      const t=i/steps;
      let x=dx*t, y=dy*t;
      // Four deliberate steps: y dips slightly at each step landing, then
      // recovers. Unlike the old version, the dip is smooth (no hard cutoff)
      // and deeper (0.6px → CELL*0.025) to feel "沉稳" (steady/heavy).
      const stepPhase=t*4;
      const stepFrac=stepPhase-Math.floor(stepPhase);
      // Smooth bell curve per step (sin), peaking at stepFrac=0.5
      const stepDip=Math.sin(stepFrac*Math.PI)*CELL*0.025;
      y+=stepDip;
      // Subtle scale breath: 1.0 → 1.02 → 1.0 over the whole journey
      // (conveys "威严" — regal presence, not a fragile tremor like the pawn)
      const scale=1+Math.sin(t*Math.PI)*0.02;
      kfs.push({transform:'translate3d('+x.toFixed(2)+'px,'+y.toFixed(2)+'px,0) scale('+scale.toFixed(3)+')'});
    }
    const a=el.animate(kfs,{duration:dur,easing:easing,fill:'forwards'});
    a.onfinish=function(){_triggerBoardShake('king',dx,dy);resolve();};
  });
}

// Dispatch piece animation by type. Returns Promise<void>.
function _runPieceAnim(el,pieceType,dx,dy){
  const dur=ANIM_DURATIONS[pieceType]||300;
  const easing=ANIM_EASINGS[pieceType]||'linear';
  switch(pieceType){
    case 'pawn':   return _animPawn(el,dx,dy,dur,easing);
    case 'knight': return _animKnight(el,dx,dy,dur,easing);
    case 'bishop': return _animBishop(el,dx,dy,dur,easing);
    case 'rook':   return _animRook(el,dx,dy,dur,easing);
    case 'queen':  return _animQueen(el,dx,dy,dur,easing);
    case 'king':   return _animKing(el,dx,dy,dur,easing);
    default:
      return new Promise(resolve=>{
        el.style.transition='transform '+dur+'ms '+easing;
        el.style.transform='translate3d('+dx+'px,'+dy+'px,0)';
        setTimeout(resolve,dur);
      });
  }
}

// v1.0.8 PHASE 22: Trigger per-piece sound via audioEngine (defined in ui.js).
// Defensive: typeof check guards against load-order issues during development.
// For captures: playCapture (impact burst) + per-piece sound (movement) play
// concurrently — the capture sound represents the captured piece's "hit" and
// the per-piece sound represents the mover's approach. The compressor in the
// audio routing chain prevents clipping when both sounds overlap.
// v1.0.8 PHASE 22 (bug fix): Check soundOn before playing — this function is
// called directly from animateMove (bypassing playSound's soundOn guard), so
// without this check, move sounds would play even when the user muted sound.
function _playPieceSound(pieceType,isCapture){
  try{
    if(soundOn !== undefined&&!soundOn)return;
    if(typeof audioEngine!=='undefined'&&audioEngine){
      if(isCapture&&typeof audioEngine.playCapture==='function'){
        audioEngine.playCapture();
      }
      const fnName='play'+pieceType.charAt(0).toUpperCase()+pieceType.slice(1);
      const fn=audioEngine[fnName];
      if(typeof fn==='function')fn.call(audioEngine);
    }
  }catch(e){console.warn('[GameLogic]',e?.message?e.message:e);}
}

// v1.0.8 PHASE 22: Trigger castle sound via audioEngine (rook move + king + rook land).
// v1.0.8 PHASE 22 (bug fix): Check soundOn before playing (same reason as above).
function _playCastleSound(){
  try{
    if(soundOn !== undefined&&!soundOn)return;
    if(typeof audioEngine!=='undefined'&&audioEngine){
      if(typeof audioEngine.playCastleRookMove==='function')audioEngine.playCastleRookMove();
    }
  }catch(e){console.warn('[GameLogic]',e?.message?e.message:e);}
}

// Main animation entry point. Signature preserved from v1.0.7:
//   animateMove(from,to,pieceSym,pieceType,isCapture,isCheck,pieceColor)
// All callers in ui.js use this exact signature — DO NOT change.
function animateMove(from,to,pieceSym,pieceType,isCapture,isCheck,pieceColor){
  // v1.0.8 PHASE 22: prefers-reduced-motion — skip animation entirely.
  // Still trigger sound so the user hears the move (sound is independent of
  // animation per the v1.0.8 design — see ChessAudioEngine in ui.js).
  let _reducedMotion=false;
  try{
    if(window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches){
      _reducedMotion=true;
    }
  }catch(e){console.warn('[GameLogic]',e?.message?e.message:e);}
  if(_reducedMotion){
    animationInProgress=false;
    _activeAnimEls=[];
    _playPieceSound(pieceType,!!isCapture);
    return;
  }

  // Castling detection (Chess960-aware via _castleSide helper).
  let _castleside=null;
  try{
    if(typeof _lastAnimMv!=='undefined'&&_lastAnimMv&&typeof _castleSide==='function'){
      _castleside=_castleSide(_lastAnimMv);
    }
  }catch(e){console.warn('[GameLogic]',e?.message?e.message:e);}
  if(!_castleside&&pieceType==='king'&&Math.abs(to.col-from.col)===2){
    _castleside=to.col===6?'kingside':'queenside';
  }
  // Chess960: when king starts on its castling target square (e.g. SP-ID
  // where white king starts on g1 castling kingside), the king does NOT
  // move — only the rook moves. Skip king overlay; leave king visible.
  const _kingStayedPut=!!_castleside&&from.row===to.row&&from.col===to.col;

  animationInProgress=true;
  _activeAnimEls=[];

  // Hide source piece during animation (overlay replaces it).
  // Hide captured piece too (so the overlay can take its place visually).
  const _srcPc=document.querySelector('.sq[data-r="'+from.row+'"][data-c="'+from.col+'"] .pc');
  if(!_kingStayedPut&&_srcPc)_srcPc.style.opacity='0';
  if(isCapture){
    const _tgtPc=document.querySelector('.sq[data-r="'+to.row+'"][data-c="'+to.col+'"] .pc');
    if(_tgtPc)_tgtPc.style.opacity='0';
    // v1.2.4 round-150: en passant captures a pawn that is NOT on the target square — it sat
    //   on from.row/to.col and stayed visible until the next full render.
    else if(from.col!==to.col){
      const _epPc=document.querySelector('.sq[data-r="'+from.row+'"][data-c="'+to.col+'"] .pc');
      if(_epPc)_epPc.style.opacity='0';
    }
  }

  // Resolve .bwrap (cached). Fall back to querySelector if cache is stale.
  const bwrap=_cachedBwrap||(_cachedBwrap=document.querySelector('.bwrap'));
  if(!bwrap||!bwrap.parentNode){
    _cachedBwrap=null;
    animationInProgress=false;
    if(_srcPc)_srcPc.style.opacity='';
    _playPieceSound(pieceType,!!isCapture);
    return;
  }

  // Remove stale overlay nodes from any prior animation.
  const oldAnims=bwrap.querySelectorAll('.move-anim');
  for(let i=0;i<oldAnims.length;i++)oldAnims[i].remove();

  const cs=CELL;
  // v1.2.4 round-100 (T-42): the 'typeof boardFlipped' guard was a
  //   copy-paste residue — boardFlipped is declared in THIS file
  //   (game-logic.js:48), so the guard could never be false. Direct
  //   comparison (behaviour-equivalent).
  const _flip=(playerColor==='black')!==boardFlipped;
  const _fc=_flip?7-from.col:from.col, _fr=_flip?7-from.row:from.row;
  const _tc=_flip?7-to.col:to.col,    _tr=_flip?7-to.row:to.row;
  const dx=(_tc-_fc)*cs, dy=(_tr-_fr)*cs;

  // Bump generation counter so any prior _finishAnim closure self-invalidates.
  ++_animGen;
  const _myGen=_animGen;
  let _animDone=false;

  // Create king overlay (skip if king stayed put for Chess960 castling).
  let el=null;
  if(!_kingStayedPut){
    el=document.createElement('div');
    el.className='move-anim anim-'+pieceType+(pieceColor==='white'?' w-piece':' bk-piece');
    el.textContent=pieceSym;
    el.style.cssText='left:'+(_fc*cs)+'px;top:'+(_fr*cs)+'px;width:'+cs+'px;height:'+cs+'px;transform:translate3d(0,0,0);opacity:1;will-change:transform';
    bwrap.appendChild(el);
    // v1.0.8 PHASE 30: include lastCell=CELL so _reattachActiveAnimations can
    //   detect a CELL change on the FIRST re-attach (previously lastCell was
    //   undefined, skipping the snap-to-dest correction if orientation changed
    //   in the first few ms of an animation).
    _activeAnimEls.push({el:el,from:{row:from.row,col:from.col},dx:dx,dy:dy,lastCell:cs});
  }

  // Castling: also create rook overlay (Chess960-aware via chess960CastlingRookMove)
  let rookEl=null;
  let rdx=0, rdy=0;
  const isCastling=!!_castleside;
  if(isCastling&&pieceColor){
    let rFromCol=-1, rToCol=-1;
    try{
      if(typeof chess960CastlingRookMove==='function'){
        const rm=chess960CastlingRookMove(gameState,pieceColor,_castleside);
        if(rm){rFromCol=rm.rookFrom;rToCol=rm.rookTo;}
      }
    }catch(e){console.warn('[GameLogic]',e?.message?e.message:e);}
    // Fallback to standard chess rook positions if helper fails
    if(rFromCol<0){
      if(_castleside==='kingside'){rFromCol=7;rToCol=5;}
      else{rFromCol=0;rToCol=3;}
    }
    if(rFromCol>=0&&rFromCol!==rToCol){
      // Hide source rook during animation
      const _srcRookPc=document.querySelector('.sq[data-r="'+from.row+'"][data-c="'+rFromCol+'"] .pc');
      if(_srcRookPc)_srcRookPc.style.opacity='0';
      const rFrom={row:from.row,col:rFromCol}, rTo={row:from.row,col:rToCol};
      const _rfc=_flip?7-rFrom.col:rFrom.col, _rfr=_flip?7-rFrom.row:rFrom.row;
      const _rtc=_flip?7-rTo.col:rTo.col,     _rtr=_flip?7-rTo.row:rTo.row;
      rdx=(_rtc-_rfc)*cs; rdy=(_rtr-_rfr)*cs;
      rookEl=document.createElement('div');
      rookEl.className='move-anim anim-rook'+(pieceColor==='white'?' w-piece':' bk-piece');
      rookEl.textContent=SYM[pieceColor].rook;
      rookEl.style.cssText='left:'+(_rfc*cs)+'px;top:'+(_rfr*cs)+'px;width:'+cs+'px;height:'+cs+'px;transform:translate3d(0,0,0);opacity:1;will-change:transform';
      bwrap.appendChild(rookEl);
      // v1.0.8 PHASE 30: include lastCell=cs (same fix as king overlay above)
      _activeAnimEls.push({el:rookEl,from:rFrom,dx:rdx,dy:rdy,lastCell:cs});
    }
  }

  // Trigger sound at animation start (synced with keyframe t=0).
  if(isCastling){
    _playCastleSound();
  }else{
    _playPieceSound(pieceType,!!isCapture);
  }

  // Run piece animations concurrently (king + rook for castling).
  const promises=[];
  if(el){
    promises.push(_runPieceAnim(el,pieceType,dx,dy));
  }
  if(rookEl){
    promises.push(_runPieceAnim(rookEl,'rook',rdx,rdy));
  }

  // _finishAnim: cleanup closure. Self-invalidates if a newer animation started.
  function _finishAnim(){
    if(_animDone)return;
    _animDone=true;
    // v1.0.8 PHASE 23 (flicker fix, first-principles):
    // Previously this function called el.remove() / rookEl.remove() to detach
    // the overlay nodes the instant the Web Animations API fired onfinish.
    // However, the post-move render() (which rebuilds the DOM with the new
    // piece position) is scheduled separately via setTimeout(ANIMATION_DEFER_MS)
    // → requestAnimationFrame(updateAfterMove) → render(). That creates a
    // ~40–56ms window between overlay removal and the next paint in which both
    // the source square (opacity:0) and destination square (no overlay, no new
    // DOM yet) appear empty — perceived by the user as a piece flicker.
    //
    // First-principles fix: do NOT remove the overlay here. The overlay stays
    // visible at the destination square until render() runs. render() does
    // `app.innerHTML = h`, which destroys the entire .bwrap subtree (including
    // the overlay) and rebuilds it with the new game state in a single
    // synchronous DOM mutation. The browser then paints the new state in the
    // same frame — no flicker window exists.
    //
    // _activeAnimEls is still cleared so that _reattachActiveAnimations()
    // (called by render after innerHTML replacement) does NOT re-append the
    // now-stale overlay nodes to the new DOM.
    if(_myGen!==_animGen){
      // Stale closure (a newer animation started). The overlay elements may
      // still be in the DOM if the newer animation hasn't started yet, or may
      // have been removed by the newer animation's cleanup. Safe to remove.
      if(el)el.remove();
      if(rookEl)rookEl.remove();
      return;
    }
    animationInProgress=false;
    _activeAnimEls=[];
    _lastAnimMv=null;
    // NOTE: el.remove() / rookEl.remove() intentionally omitted — see comment
    // above. The overlay is destroyed by the next render()'s innerHTML reset.
  }

  // Wait for all piece animations, then finish.
  if(promises.length>0){
    // v1.2.3 round-53 (S9383): explicit rejection handler. The _anim* promises
    //   never reject by construction (no reject path — a canceled animation
    //   just never fires onfinish, and the safety timeout below covers that),
    //   but if a future animator rejects (e.g. el.animate() throwing inside a
    //   WAAPI quirk), finishing via the same guarded cleanup is strictly safer
    //   than an unhandled rejection + waiting for the timeout.
    Promise.all(promises).then(function(){_finishAnim();},function(){_finishAnim();});
  }else{
    // No overlay created (e.g., kingStayedPut with no rookEl) — finish now.
    _finishAnim();
  }

  // Safety timeout: if Web Animations API fails (e.g., browser quirk), still
  // clean up. Duration is max piece duration + 100ms buffer.
  const _maxDur=Math.max(
    ANIM_DURATIONS[pieceType]||300,
    rookEl?(ANIM_DURATIONS.rook||300):0
  )+100;
  setTimeout(function(){
    if(_myGen===_animGen&&!_animDone){_finishAnim();}
  },_maxDur);
}

// v1.0.8 PHASE 22: Re-attach active animation overlay nodes after DOM rebuild.
// Called by ui.js render() when the .bwrap innerHTML is regenerated during an
// active animation. Without this, the overlay would be lost mid-animation.
// v1.0.8 PHASE 24 (bug fix): If CELL changed (orientation change mid-animation),
//   the WAAPI animation's dx/dy are stale. We cancel the animation and snap
//   the overlay to the (new) destination position so it doesn't land on the
//   wrong square. The overlay will be destroyed by the next render's innerHTML
//   reset as usual.
function _reattachActiveAnimations(){
  if(!_activeAnimEls.length)return;
  const bwrap=_cachedBwrap||(_cachedBwrap=document.querySelector('.bwrap'));
  if(!bwrap||!bwrap.parentNode){_cachedBwrap=null;return;}
  const cs=CELL;
  // v1.2.4 round-100 (T-42): same-file residue — boardFlipped is
  //   declared in THIS file (game-logic.js:48); direct comparison.
  const _flip=(playerColor==='black')!==boardFlipped;
  for(const a of _activeAnimEls){
    // v1.0.8 PHASE 28 (bug fix): _fc/_fr must be computed OUTSIDE the if-block
    //   (they were const-scoped inside, causing ReferenceError in the snap-to-dest
    //   path below). Also fixed the snap formula: the overlay's left/top already
    //   positions it at the source square, so the transform should be just the
    //   scaled dx/dy (not source + dx/dy — that would double-count the source).
    const _fc=_flip?7-a.from.col:a.from.col, _fr=_flip?7-a.from.row:a.from.row;
    // v1.2.3 round-41: the condition was inverted — `!a.el||!a.el.parentNode`
    //   dereferenced a.el.style when a.el was null (TypeError mid-render).
    //   Skip null entries; re-attach only DETACHED elements.
    if(!a.el)continue;
    if(!a.el.parentNode){
      a.el.style.left=(_fc*cs)+'px';
      a.el.style.top=(_fr*cs)+'px';
      a.el.style.width=cs+'px';
      a.el.style.height=cs+'px';
      bwrap.appendChild(a.el);
    }
    // v1.0.8 PHASE 24: If cell size changed since the animation started, the
    // cached dx/dy are wrong. Cancel the WAAPI animation and snap to dest.
    // v1.0.8 PHASE 28 (bug fix): transform = scaled dx/dy only (source position
    //   is already handled by left/top). Old formula added _fc*cs again.
    if(a.lastCell&&a.lastCell!==cs){
      try{
        a.el.getAnimations().forEach(an=>an.cancel());
        const _sx=a.dx*(cs/a.lastCell), _sy=a.dy*(cs/a.lastCell);
        a.el.style.transform='translate3d('+_sx.toFixed(2)+'px,'+_sy.toFixed(2)+'px,0)';
      }catch(e){console.warn('[GameLogic]',e?.message?e.message:e);}
    }
    a.lastCell=cs;
  }
}


function initBoard(){const b=Array.from({length:8},()=>Array(8).fill(null));const backRank=['rook','knight','bishop','queen','king','bishop','knight','rook'];for(let c=0;c<8;c++){b[0][c]={type:backRank[c],color:'black'};b[1][c]={type:'pawn',color:'black'};b[6][c]={type:'pawn',color:'white'};b[7][c]={type:backRank[c],color:'white'}}return b}
// Returns all squares this piece attacks
function attacked(board,pos){const b=board,p=b[pos.row][pos.col];if(!p){return[];}const r=pos.row,c=pos.col,co=p.color,mv=[];if(p.type==='pawn'){const d=co==='white'?-1:1;for(const dc of[-1,1])if(inB(r+d,c+dc))mv.push({row:r+d,col:c+dc})}else {if(p.type==='knight'){for(const[dr,dc]of KNIGHT_OFFSETS)if(inB(r+dr,c+dc))mv.push({row:r+dr,col:c+dc})}else if(p.type==='king'){for(let dr=-1;dr<=1;dr++)for(let dc=-1;dc<=1;dc++)if((dr||dc)&&inB(r+dr,c+dc))mv.push({row:r+dr,col:c+dc})}else{const dirs=p.type==='rook'?DIR_ROOK:p.type==='bishop'?DIR_BISHOP:DIR_QUEEN;for(const[dr,dc]of dirs){let nr=r+dr,nc=c+dc;while(inB(nr,nc)){mv.push({row:nr,col:nc});if(b[nr][nc]){break;}nr+=dr;nc+=dc}}}}return mv}
function initState(){const s={board:initBoard(),currentTurn:'white',castlingRights:{whiteKingside:true,whiteQueenside:true,blackKingside:true,blackQueenside:true,
// v1.2.3 round-20 (A-1): standard chess designates the corner rooks (h/a files)
whiteKingsideRookFile:7,whiteQueensideRookFile:0,blackKingsideRookFile:7,blackQueensideRookFile:0},enPassantTarget:null,halfMoveClock:0,fullMoveNumber:1,moveHistory:[],posCount:new Map(),wk:{row:7,col:4},bk:{row:0,col:4},hash:0};syncHash(s);s.posCount.set(s.posKey,1);return s}
// v1.0.7: validateSetupPosition now also validates the manual 🔁 castle markers
// and the ⚡ en-passant marker carried on s.setupCastleMarks (a Set of "r*8+c"
// keys) and s.setupEpMark ({row,col}|null). Both validations follow the
// Fischer-Random / Chess960 castling convention (king + rook on the initial
// rank, king strictly between the two castle-marked rooks of that color, max
// one marker per side per color). En-passant marker must share a square with
// an opposite-color pawn on rank 4 (white) or rank 5 (black); only one marker
// is allowed on the entire board.
function validateSetupPosition(s){
  // First pass: locate kings (existing behavior)
  for(let r=0;r<8;r++)for(let c=0;c<8;c++){const p=s.board[r][c];if(p?.type==='king'){if(p.color==='white')s.wk={row:r,col:c};else s.bk={row:r,col:c}}}
  const errs=[];
  const wPieces=[],bPieces=[];
  // v1.0.8 PHASE 24 (PERF + bug fix): single-pass piece collection with
  //   per-type counters, replacing 12+ separate .filter() passes. Also
  //   validates pawns on both rank 1 AND rank 8 (previously only checked
  //   one rank per color with swapped rank-number literals in errors).
  const _wCnt={pawn:0,knight:0,bishop:0,rook:0,queen:0,king:0};
  const _bCnt={pawn:0,knight:0,bishop:0,rook:0,queen:0,king:0};
  for(let r=0;r<8;r++)for(let c=0;c<8;c++){
    const p=s.board[r][c];
    if(!p)continue;
    if(p.color==='white'){wPieces.push(p);_wCnt[p.type]++;}
    else{bPieces.push(p);_bCnt[p.type]++;}
    if(p.type==='pawn'&&(r===0||r===7)){
      // v1.0.8 PHASE 28 FIX: rank formula — row 0 = rank 8 (black), row 7 = rank 1 (white).
      const rank=(r===0)?8:1;
      errs.push((p.color==='white'?T('setup_white'):T('setup_black'))+T('setup_pawn_on_rank')+rank+T('setup_rank')+'('+posAlg({row:r,col:c})+')');
    }
  }
  const wk=s.wk,bk=s.bk;
  if(_wCnt.king===0)errs.push(T('setup_no_white_king'));
  if(_bCnt.king===0)errs.push(T('setup_no_black_king'));
  if(_wCnt.king>1)errs.push(T('setup_white')+T('setup_king_count_over'));
  if(_bCnt.king>1)errs.push(T('setup_black')+T('setup_king_count_over'));
  if(wk&&bk&&Math.abs(wk.row-bk.row)<=1&&Math.abs(wk.col-bk.col)<=1)errs.push(T('setup_kings_adjacent'));
  const nonMoveColor=OPP_COLOR[s.currentTurn];
  const nonMoveKing=nonMoveColor==='white'?s.wk:s.bk;
  if(nonMoveKing&&inCheck(s.board,nonMoveColor,nonMoveKing))errs.push((nonMoveColor==='white'?T('setup_white'):T('setup_black'))+T('setup_check_impossible'));
  if(wPieces.length>16)errs.push(T('setup_white')+T('setup_piece_over_limit'));
  if(bPieces.length>16)errs.push(T('setup_black')+T('setup_piece_over_limit'));
  if(_wCnt.pawn>8)errs.push(T('setup_white')+T('setup_pawn_over_8'));
  if(_bCnt.pawn>8)errs.push(T('setup_black')+T('setup_pawn_over_8'));
  if(_wCnt.queen>9)errs.push(T('setup_white')+T('setup_queen_over_9'));
  if(_bCnt.queen>9)errs.push(T('setup_black')+T('setup_queen_over_9'));
  if(_wCnt.rook>10)errs.push(T('setup_white')+T('setup_rook_over_10'));
  if(_bCnt.rook>10)errs.push(T('setup_black')+T('setup_rook_over_10'));
  if(_wCnt.bishop>10)errs.push(T('setup_white')+T('setup_bishop_over_10'));
  if(_bCnt.bishop>10)errs.push(T('setup_black')+T('setup_bishop_over_10'));
  if(_wCnt.knight>10)errs.push(T('setup_white')+T('setup_knight_over_10'));
  if(_bCnt.knight>10)errs.push(T('setup_black')+T('setup_knight_over_10'));
  // v1.0.7 — Validate 🔁 castle markers and ⚡ en-passant marker
  _validateSetupCastleMarks(s,errs);
  _validateSetupEpMark(s,errs);
  // v1.0.8 PHASE 22 (bug fix): Re-sync Zobrist hash after validation modifies
  // castlingRights and enPassantTarget. Without this, gameState.hash is stale,
  // causing posCount inconsistency and potential castling-rights detection
  // issues (the engine receives a FEN derived from the correct castlingRights,
  // but the internal hash-based position tracking is wrong, which can cause
  // subtle issues with threefold repetition and state restoration).
  syncHash(s);
  return errs
}

// v1.0.7: Validate Fischer-Random-style castle markers.
// Marker source of truth: s.setupCastleMarks (a Set of "r*8+c" string keys).
// For each marker:
//   1. The square must hold a rook of SOME color.
//   2. That rook must be on its initial rank (white: row 7 = rank 1; black: row 0 = rank 8).
//   3. The same-color king must also be on its initial rank.
//   4. The rook must be on the correct side of the same-color king:
//      - kingside (h-side): rook's col > king's col
//      - queenside (a-side): rook's col < king's col
//   5. Two same-color rooks on the SAME side of the king cannot both carry markers
//      (a side has only one castle right).
// If valid, the corresponding castlingRights[color][side] flag is set true; all
// other flags are set false. This explicit assignment overrides any prior
// auto-computed rights — fully manual control per the v1.0.7 spec.
function _validateSetupCastleMarks(s,errs){
  if(!errs)return;
  if(!s.setupCastleMarks||s.setupCastleMarks.size===0){
    // No markers → no castling rights for either color.
    // v1.2.3 round-20 (A-1): also reset the designated rook files.
    s.castlingRights={whiteKingside:false,whiteQueenside:false,blackKingside:false,blackQueenside:false,whiteKingsideRookFile:null,whiteQueensideRookFile:null,blackKingsideRookFile:null,blackQueensideRookFile:null};
    return;
  }
  // Reset all rights — only marker-validated rights will be set true.
  s.castlingRights={whiteKingside:false,whiteQueenside:false,blackKingside:false,blackQueenside:false,whiteKingsideRookFile:null,whiteQueensideRookFile:null,blackKingsideRookFile:null,blackQueensideRookFile:null};
  // Group markers by color of the rook on that square.
  const byColor={white:[],black:[]};
  for(const key of s.setupCastleMarks){
    const idx=Number.parseInt(key,10);
    // v1.2.1 round-9: Guard against malformed keys. parseInt returns NaN for
    // non-numeric strings; `NaN>>3` is 0 and `NaN&7` is 0, so a malformed key
    // would silently map to (row=0, col=0) = a8 and either be incorrectly
    // accepted (if a8 has a rook) or produce a spurious "not a rook" error
    // for a8. Reject non-integer or out-of-range keys explicitly.
    if(!Number.isInteger(idx)||idx<0||idx>=64){
      errs.push(T('setup_castle_err_not_rook')+' ('+String(key)+')');
      continue;
    }
    const r=idx>>3,c=idx&7;
    const p=s.board[r]&&s.board[r][c];
    if(!p){errs.push(T('setup_castle_err_not_rook')+' ('+posAlg({row:r,col:c})+')');continue;}
    if(p.type!=='rook'){errs.push(T('setup_castle_err_not_rook')+' ('+posAlg({row:r,col:c})+')');continue;}
    byColor[p.color].push({r,c});
  }
  // Validate per color
  for(const color of ['white','black']){
    const rooks=byColor[color];
    if(!rooks.length)continue;
    const king=color==='white'?s.wk:s.bk;
    if(!king){errs.push(T('setup_castle_err_king_missing'));continue;}
    const initRow=color==='white'?7:0;
    if(king.row!==initRow){errs.push(T('setup_castle_err_wrong_rank'));continue;}
    // Partition rooks into kingside (col>king.col) and queenside (col<king.col).
    // Rooks on the same column as the king are illegal (no side).
    const ksr=[],qsr=[];
    for(const rook of rooks){
      if(rook.r!==initRow){errs.push(T('setup_castle_err_wrong_rank')+' ('+posAlg({row:rook.r,col:rook.c})+')');continue;}
      if(rook.c>king.col)ksr.push(rook);
      else if(rook.c<king.col)qsr.push(rook);
      else errs.push(T('setup_castle_err_wrong_side')+' ('+posAlg({row:rook.r,col:rook.c})+')');
    }
    if(ksr.length>1)errs.push(T('setup_castle_err_dup_side')+' ('+(color==='white'?'O-O':'o-o')+')');
    if(qsr.length>1)errs.push(T('setup_castle_err_dup_side')+' ('+(color==='white'?'O-O-O':'o-o-o')+')');
    // Mark valid rights (no error if exactly one rook on the side)
    // v1.2.3 round-20 (A-1): the explicitly 🔁-marked rook IS the designated
    //   castling rook — record its file so later ambiguity resolution
    //   (findDesignatedCastlingRook) needs no heuristic.
    if(ksr.length===1){s.castlingRights[color+'Kingside']=true;s.castlingRights[color+'KingsideRookFile']=ksr[0].c;}
    if(qsr.length===1){s.castlingRights[color+'Queenside']=true;s.castlingRights[color+'QueensideRookFile']=qsr[0].c;}
  }
}

// v1.0.7: Validate the ⚡ en-passant marker.
// Marker source of truth: s.setupEpMark ({row,col}|null) — the square where the
// ⚡ marker is shown, which is the square of the pawn that just double-stepped
// (the opponent's pawn that can be captured en passant).
// Rules:
//   1. At most one marker on the entire board.
//   2. The marker must share its square with a pawn.
//   3. That pawn must be on rank 4 (white pawn → row 4) or rank 5 (black pawn → row 3).
//   4. The pawn's color must be the OPPOSITE of s.currentTurn.
//   5. v1.0.7 PHASE 7 NEW: There must be an adjacent enemy pawn that can
//      actually capture en passant. The enemy pawn must be on the SAME rank
//      as the marked pawn, on an adjacent file (col±1), and of the color
//      that is the side to move (s.currentTurn). Without this check, the user
//      could place a ⚡ marker on a pawn that has no enemy pawn nearby — the
//      en-passant target would be set but never usable, which is misleading.
// If valid, s.enPassantTarget is set to the SKIPPED square (the square an
// enemy pawn would land on after capturing en passant).
function _validateSetupEpMark(s,errs){
  if(!errs)return;
  if(!s.setupEpMark){s.enPassantTarget=null;return;}
  const {row,col}=s.setupEpMark;
  const p=s.board[row]&&s.board[row][col];
  if(!p||p.type!=='pawn'){errs.push(T('setup_ep_err_no_pawn')+' ('+posAlg({row,col})+')');s.enPassantTarget=null;return;}
  if(p.color==='white'&&row!==4){errs.push(T('setup_ep_err_wrong_rank')+' ('+posAlg({row,col})+')');s.enPassantTarget=null;return;}
  if(p.color==='black'&&row!==3){errs.push(T('setup_ep_err_wrong_rank')+' ('+posAlg({row,col})+')');s.enPassantTarget=null;return;}
  if(p.color===s.currentTurn){errs.push(T('setup_ep_err_wrong_color')+' ('+posAlg({row,col})+')');s.enPassantTarget=null;return;}
  // v1.0.7 PHASE 7: Check for an adjacent enemy pawn that can capture en passant.
  // The capturing pawn must be on the SAME rank as the marked pawn, on an
  // adjacent file (col-1 or col+1), and of the side-to-move color (s.currentTurn).
  const capturerColor=s.currentTurn; // the side that would capture
  let _hasCapturer=false;
  for(const dc of [-1,1]){
    const nc=col+dc;
    if(nc<0||nc>7)continue;
    const cp=s.board[row]&&s.board[row][nc];
    if(cp?.type==='pawn'&&cp.color===capturerColor){_hasCapturer=true;break;}
  }
  if(!_hasCapturer){
    errs.push(T('setup_ep_err_no_capturer')+' ('+posAlg({row,col})+')');
    s.enPassantTarget=null;return;
  }
  // v1.0.7 PHASE 6: en-passant target = the SKIPPED square.
  const epTargetRow=p.color==='white'?row+1:row-1;
  // v1.2.3 round-18 (bug fix): the skipped square AND the pawn's origin
  //   square must both be EMPTY — a double push passes over the skipped
  //   square from the origin, so an occupied square on either makes the
  //   en-passant marker illegal (fenToState has the same gap, noted in the
  //   round-18 review). Origin: white pawn on row 4 came from row 6; black
  //   pawn on row 3 came from row 1.
  const _epOriginRow=p.color==='white'?row+2:row-2;
  if((s.board[epTargetRow]&&s.board[epTargetRow][col])||(s.board[_epOriginRow]&&s.board[_epOriginRow][col])){
    errs.push(T('setup_ep_err_blocked')+' ('+posAlg({row,col})+')');
    s.enPassantTarget=null;return;
  }
  s.enPassantTarget={row:epTargetRow,col};
}

// v1.0.7 PHASE 3: Compute the visible 🔁 castle-rights marker set from the
// current game state's castlingRights + king/rook positions. Used by the
// renderer to display 🔁 markers in ALL modes (setup, play, review).
//
// In setup mode, the user's setupCastleMarks (Set of "r*8+c" string keys) is
// the source of truth and is returned directly — that's the input.
// In play/review mode, we derive markers FROM castlingRights:
//   - For each side with castling rights, find the closest same-color rook on
//     the relevant side of the king on the initial rank. If found, mark it.
// This means markers automatically appear/disappear as castling rights are
// gained/lost during play, satisfying the user's requirement that markers
// "auto-remove when no longer eligible per the rules".
function computeVisibleCastleMarks(s){
  // v1.0.8 PHASE 40: only use setupCastleMarks when actually in setup mode.
  //   Previously, if setupCastleMarks persisted after exiting setup mode
  //   (via FEN import, PGN import, new game, etc.), this function would
  //   return the stale markers instead of deriving from castlingRights.
  //   Now we check setupMode explicitly, so stale markers are ignored.
  if(typeof setupMode!=='undefined'&&setupMode){
    const _marks=s.setupCastleMarks;
    const _isSet=!!_marks&&((typeof Set==='function'&&_marks instanceof Set)||Object.prototype.toString.call(_marks)==='[object Set]');
    return _isSet?_marks:new Set();
  }
  const marks=new Set();
  if(!s.castlingRights)return marks;
  const cr=s.castlingRights;
  // v1.2.3 round-42 (42-3, P3-28): when two same-side rooks share the home
  //   rank, the closest-rook scan could put the 🔁 marker on the WRONG rook.
  //   Prefer the designated castling rook file (*RookFile, maintained by
  //   findCastlingRooks/makeMv/makeMvInPlace; 8-field invariant restored in
  //   round-41 41-5) when it is set and a same-color rook still occupies it;
  //   fall back to the closest-rook scan otherwise (legacy states where the
  //   RookFile fields are null). Display-only change.
  const _markRook=(row,kingCol,kingside,rookFile,color)=>{
    if(rookFile!=null){
      const dp=s.board[row][rookFile];
      if(dp?.type==='rook'&&dp.color===color){marks.add(String(row*8+rookFile));return;}
    }
    if(kingside){
      for(let c=kingCol+1;c<8;c++){
        const p=s.board[row][c];
        if(p?.type==='rook'&&p.color===color){marks.add(String(row*8+c));break;}
      }
    }else{
      for(let c=kingCol-1;c>=0;c--){
        const p=s.board[row][c];
        if(p?.type==='rook'&&p.color===color){marks.add(String(row*8+c));break;}
      }
    }
  };
  // White
  if(s.wk&&s.wk.row===7){
    if(cr.whiteKingside)_markRook(7,s.wk.col,true,cr.whiteKingsideRookFile,'white');
    if(cr.whiteQueenside)_markRook(7,s.wk.col,false,cr.whiteQueensideRookFile,'white');
  }
  // Black
  if(s.bk&&s.bk.row===0){
    if(cr.blackKingside)_markRook(0,s.bk.col,true,cr.blackKingsideRookFile,'black');
    if(cr.blackQueenside)_markRook(0,s.bk.col,false,cr.blackQueensideRookFile,'black');
  }
  return marks;
}

// v1.0.7 PHASE 3: Compute the visible ⚡ en-passant marker from the current
// game state's enPassantTarget. Used by the renderer to display ⚡ in ALL
// modes (setup, play, review).
//
// In setup mode, the user's setupEpMark ({row,col}|null) is the source of
// truth (the pawn's square). An explicit null means "no en-passant marker"
// and must NOT fall back to the rules-derived enPassantTarget: the caller
// checks setupMode explicitly instead of inferring it from truthiness.
// In play/review mode, we derive the marker FROM enPassantTarget (the square
// BEHIND the pawn): convert it back to the pawn's current square. A white
// pawn on row 4 has enPassantTarget on row 5; a black pawn on row 3 has
// enPassantTarget on row 2.
//
// Returns {row,col}|null — the square where the ⚡ badge should be rendered
// (the pawn's current square, not the FEN target square).
function computeVisibleEpMark(s){
  // v1.0.8 PHASE 40: only use setupEpMark when actually in setup mode.
  //   Same fix as computeVisibleCastleMarks — prevents stale setupEpMark
  //   from overriding enPassantTarget after exiting setup mode.
  if(typeof setupMode!=='undefined'&&setupMode)return s.setupEpMark||null;
  if(!s.enPassantTarget)return null;
  const {row,col}=s.enPassantTarget;
  // Derive the pawn's square from enPassantTarget (the skipped square) and
  // verify the pawn is actually there with the correct color. The
  // double-stepped pawn is the OPPOSITE color of the side to move.
  if(row===5){
    // White pawn just double-stepped; pawn sits on row 4
    const p=s.board[4]&&s.board[4][col];
    if(p?.type==='pawn'&&p.color==='white'){
      if(s.currentTurn==='black')return {row:4,col};
    }
  }else if(row===2){
    // Black pawn just double-stepped; pawn sits on row 3
    const p=s.board[3]&&s.board[3][col];
    if(p?.type==='pawn'&&p.color==='black'){
      if(s.currentTurn==='white')return {row:3,col};
    }
  }
  return null;
}
// Piece objects are immutable (makeMv creates new objects for promotions)
// Only clone array structure — reduces 64 object copies to 8 array slices per clone
function cloneB(b){return b.map(r=>r.slice())}
// posCount deep-copied for search correctness
// v1.2.3 P1 (Round 17 P1-1): cloneS() now copies Chess960-specific fields
//   chess960 and spid. Previously these were dropped on clone, so any state
//   produced by makeMv(s,mv) (which calls cloneS) lost its Chess960 identity.
//   Effect: Shredder-FEN generation, Chess960 castling rights, and SP-ID
//   round-trip verification all silently degraded after the first move.
function cloneS(s){return{board:cloneB(s.board),currentTurn:s.currentTurn,castlingRights:{...s.castlingRights},enPassantTarget:s.enPassantTarget?{...s.enPassantTarget}:null,halfMoveClock:s.halfMoveClock,fullMoveNumber:s.fullMoveNumber,// moveHistory: array shallow-copied (move objects are never mutated in place,
// only pushed/popped), so sharing by reference would corrupt the parent's array
moveHistory:s.moveHistory?s.moveHistory.slice():[],posCount:new Map(s.posCount),posKey:s.posKey,wk:s.wk?{...s.wk}:null,bk:s.bk?{...s.bk}:null,hash:s.hash||0,
// Chess960 identity fields — only present on Chess960 states (chess960.js).
// Using conditional spread avoids adding undefined keys to standard-chess states.
...(s.chess960?{chess960:true}:{}),
...(s.spid!=null?{spid:s.spid}:{}),
// v1.2.4 round-124 (B5-09): an unreplayable restored history must STAY
//   unreplayable — dropping the flag on the first clone re-enabled exactly the
//   repetition claims the recovery prompt had just disabled.
...(s.repetitionUnknown?{repetitionUnknown:true}:{}),
// v1.2.4 round-149: the review rebuild tags each state with the step it stands for, so an
//   accepted draw claim can be confined to the occurrence that ended the game. Only review
//   states carry it; a live state never does.
...(s.reviewStep!=null?{reviewStep:s.reviewStep}:{})}}

function sqAttackedFast(b,pos,byCo){if(!b||!pos||!inB(pos.row,pos.col)){return false;}const r=pos.row,c=pos.col;const pd=byCo==='white'?1:-1;if(inB(r+pd,c-1)&&b[r+pd][c-1]&&b[r+pd][c-1].color===byCo&&b[r+pd][c-1].type==='pawn'){return true;}if(inB(r+pd,c+1)&&b[r+pd][c+1]&&b[r+pd][c+1].color===byCo&&b[r+pd][c+1].type==='pawn'){return true;}for(const[dr,dc]of KNIGHT_OFFSETS){if(inB(r+dr,c+dc)&&b[r+dr][c+dc]&&b[r+dr][c+dc].color===byCo&&b[r+dr][c+dc].type==='knight')return true}for(let dr=-1;dr<=1;dr++){for(let dc=-1;dc<=1;dc++){if(!dr&&!dc){continue;}if(inB(r+dr,c+dc)&&b[r+dr][c+dc]&&b[r+dr][c+dc].color===byCo&&b[r+dr][c+dc].type==='king')return true}}for(const[dr,dc]of DIR_ROOK){let nr=r+dr,nc=c+dc;while(inB(nr,nc)){const p=b[nr][nc];if(p){if(p.color===byCo&&(p.type==='rook'||p.type==='queen')){return true;}break}nr+=dr;nc+=dc}}for(const[dr,dc]of DIR_BISHOP){let nr=r+dr,nc=c+dc;while(inB(nr,nc)){const p=b[nr][nc];if(p){if(p.color===byCo&&(p.type==='bishop'||p.type==='queen')){return true;}break}nr+=dr;nc+=dc}}return false}
/**
 * Check if the given color's king is in check.
 * @param {Array} b - 8x8 board array
 * @param {string} co - Color to check ('white' or 'black')
 * @param {Object|null} kPos - King position {row, col}, or null to return false (does NOT search for the king)
 * @returns {boolean} True if the king is in check
 */
function inCheck(b,co,kPos=null){const k=kPos;return k?sqAttackedFast(b,k,OPP_COLOR[co]):false}
function pseudoMoves(s,pos){const b=s.board,p=b[pos.row][pos.col];if(!p){return[];}const r=pos.row,c=pos.col,co=p.color,mv=[],opp=OPP_COLOR[co],pr=co==='white'?0:7,d=co==='white'?-1:1;
if(p.type==='pawn'){
if(inB(r+d,c)&&!b[r+d][c]){if(r+d===pr)for(const pt of['queen','rook','bishop','knight'])mv.push({row:r+d,col:c,promotion:pt});else{mv.push({row:r+d,col:c});if(r===(co==='white'?6:1)&&!b[r+2*d][c])mv.push({row:r+2*d,col:c})}}
for(const dc of[-1,1])if(inB(r+d,c+dc)){if(b[r+d][c+dc]&&b[r+d][c+dc].color!==co){if(r+d===pr)for(const pt of['queen','rook','bishop','knight'])mv.push({row:r+d,col:c+dc,promotion:pt});else mv.push({row:r+d,col:c+dc})}if(s.enPassantTarget&&s.enPassantTarget.row===r+d&&s.enPassantTarget.col===c+dc)mv.push({row:r+d,col:c+dc})}}
else if(p.type==='knight'){for(const[dr,dc]of KNIGHT_OFFSETS)if(inB(r+dr,c+dc)&&(!b[r+dr][c+dc]||b[r+dr][c+dc].color!==co))mv.push({row:r+dr,col:c+dc})}
else if(p.type==='king'){for(let dr=-1;dr<=1;dr++)for(let dc=-1;dc<=1;dc++)if((dr||dc)&&inB(r+dr,c+dc)&&(!b[r+dr][c+dc]||b[r+dr][c+dc].color!==co))mv.push({row:r+dr,col:c+dc});
// v1.0.4 ROUND-5 REV16: Chess960 castling
// v1.0.6: Tag castling moves with an explicit `castle` flag so downstream
// code (makeMv / makeMvInPlace / moveAlg / animateMove / _uciToSimple) can
// unambiguously detect castling in Chess960 where the king may move only
// 1 column (e.g. king at f1 castling kingside to g1). The legacy
// `Math.abs(to.col-from.col)===2` check is still used as a fallback for
// moves reconstructed from PGN that don't carry the flag.
const hr=co==='white'?7:0;
// v1.0.7 PHASE 3: ALWAYS use the Chess960 castling rule (Fischer Random castling).
// First-principles analysis: the user reported "有合法的🔁、⚡标记的棋子在对局中
// 没有获得相应的可行走法" — when the user sets up a position via Setup mode and
// marks a rook with 🔁 that is NOT on the standard h1/a1 square, the old
// standard-chess-only castling generator (which hard-coded king on e1, rook on
// h1/a1) would NOT generate castling moves, even though castlingRights were
// correctly set by _validateSetupCastleMarks.
//
// The Chess960 castling rule (Fischer Random) is a SUPERSET of the standard
// chess castling rule: when the king is on e1 and the rook is on h1, Chess960
// castling produces the exact same result (king to g1, rook to f1) as standard
// castling. So switching to Chess960 castling unconditionally is SAFE and does
// not change the behavior of standard-chess games.
//
// This also fixes a latent bug: in standard chess, if the user uses Setup mode
// to place the king on e1 and a rook on h1 (with 🔁 marker), the old code path
// would only generate castling if `gameVariant === 'chess960'`, which is not
// set when the user enters Setup mode from a standard-chess game. Now the
// Chess960 rule is used universally, so castling works regardless of variant.
// v1.2.4 round-185: chess960.js is always concatenated into the same inline
// script and loaded before any move is generated, so the former
// `typeof isChess960CastlingLegal === 'function'` guard and its duplicated
// standard-chess fallback were unreachable. Keep the single Chess960-aware rule.
if(r===hr){
  if(s.castlingRights[co+'Kingside']&&isChess960CastlingLegal(s,co,'kingside'))mv.push({row:hr,col:6,castle:'kingside'});
  if(s.castlingRights[co+'Queenside']&&isChess960CastlingLegal(s,co,'queenside'))mv.push({row:hr,col:2,castle:'queenside'});
}
}
else{const dirs=p.type==='rook'?DIR_ROOK:p.type==='bishop'?DIR_BISHOP:DIR_QUEEN;for(const[dr,dc]of dirs){let nr=r+dr,nc=c+dc;while(inB(nr,nc)){if(!b[nr][nc])mv.push({row:nr,col:nc});else{if(b[nr][nc].color!==co){mv.push({row:nr,col:nc});}break}nr+=dr;nc+=dc}}}
return mv}
// Optimized: uses makeMvInPlace/unmakeMv instead of cloneB per candidate move
// Same pattern as hasLegalMoves() — eliminates ~5-10x board allocations
/**
 * Get all legal moves for a piece at the given position.
 * @param {Object} s - Game state
 * @param {Object} pos - Position {row, col}
 * @returns {Array} Array of legal move target positions [{row, col, promotion?}]
 */
function legalMoves(s,pos){
  // v1.2.4 round-108 (7.2): this function used to return TWO different shapes
  //   depending on whether pos was null — full move objects ({from,to,piece,
  //   promotion}) for null, target squares ({row,col,promotion}) otherwise. All
  //   14 call sites were correct, but nothing stopped the next one from calling
  //   legalMoves(state,null) and reading .row/.col: mv.row is undefined,
  //   m.row*8+m.col is NaN, and NaN goes into legalSet without any error. That is
  //   a silent wrong answer, which is why the shapes are split now.
  //   pos is REQUIRED; pass a null by mistake and you get a loud error instead of
  //   a silently different return type. Use allLegalMoves(s) for the full list.
  if(pos===null||pos===undefined){
    throw new Error('legalMoves(s,pos): pos is required — call allLegalMoves(s) for every legal move in the position');
  }
  const pm=pseudoMoves(s,pos),p=s.board[pos.row][pos.col];if(!p){return[];}const legal=[];for(const m of pm){const mv={from:{row:pos.row,col:pos.col},to:m,piece:p,promotion:m.promotion};const undo=makeMvInPlace(s,mv,true);if(!undo){continue;}const kPos=_kingPosAfterMove(s,p,m);const isLegal=kPos?!inCheck(s.board,p.color,kPos):false;unmakeMv(s,undo,true);if(isLegal)legal.push(m)}return legal}

/**
 * v1.2.4 round-108 (7.2): every legal move in the position, as full move objects.
 * Split out of legalMoves() so that function has exactly one return shape.
 * @param {Object} s - Game state
 * @returns {Array} Array of {from:{row,col}, to:{row,col}, piece, promotion}
 */
function allLegalMoves(s){
  const all=[];
  for(let r=0;r<8;r++)for(let c=0;c<8;c++){
    const p=s.board[r][c];
    if(p?.color===s.currentTurn){
      const pm=pseudoMoves(s,{row:r,col:c});
      for(const m of pm){
        const mv={from:{row:r,col:c},to:m,piece:p,promotion:m.promotion};
        const undo=makeMvInPlace(s,mv,true);
        if(!undo)continue;
        // v1.2.3 round-36 (dedup): use _kingPosAfterMove (shared with hasLegalMoves/moveAlg).
        const kPos=_kingPosAfterMove(s, p, m);
        const isLegal=kPos?!inCheck(s.board,p.color,kPos):false;
        unmakeMv(s,undo,true);
        if(isLegal)all.push(mv);
      }
    }
  }
  return all;
}
// Fast game-over check: returns true as soon as ONE legal move is found
// v1.2.3 round-36 (dedup): uses _kingPosAfterMove (shared with legalMoves/moveAlg).
function hasLegalMoves(s){for(let r=0;r<8;r++){for(let c=0;c<8;c++){const p=s.board[r][c];if(p?.color===s.currentTurn){const pm=pseudoMoves(s,{row:r,col:c});for(const m of pm){const mv={from:{row:r,col:c},to:m,piece:p,promotion:m.promotion};const undo=makeMvInPlace(s,mv,true);if(!undo){continue;}const kPos=_kingPosAfterMove(s,p,m);const legal=kPos?!inCheck(s.board,p.color,kPos):false;unmakeMv(s,undo,true);if(legal)return true}}}}return false}
// Move execution
/**
 * v1.0.6: Detect whether a move is a castling move.
 * Returns 'kingside' | 'queenside' | null.
 * Primary signal: the explicit `mv.castle` flag set by pseudoMoves().
 * Fallback: `piece.type==='king' && Math.abs(to.col-from.col)===2`
 * (works for standard chess where king always moves 2 cols to castle;
 * also works for Chess960 PGN replay where mv.castle may not be set on
 * moves reconstructed from SAN, but the king destination col is 6 or 2
 * AND the king moved 2+ cols — which is the common Chess960 case).
 * For Chess960 positions where the king moved only 1 col (e.g. king at
 * f1 castling kingside to g1), the SAN-based import path in tablebase.js
 * now sets mv.castle explicitly based on the O-O / O-O-O token.
 */
function _castleSide(mv,s){
  if(!mv||!mv.to||!mv.from||!mv.piece)return null;
  // Primary signal: explicit castle flag set by pseudoMoves() or by the
  // king-then-rook gesture handler in sqClick().
  // v1.0.8 PHASE 51: pseudoMoves() attaches the castle flag to the `to` object
  //   ({row,col,castle}), and legalMoves() builds the full move as
  //   {from,to:{row,col,castle},piece}. So mv.castle (top-level) is undefined
  //   for moves coming from legalMoves() — the flag is at mv.to.castle.
  //   executeMove() (ui.js) copies it to mv.castle before calling makeMv, but
  //   _applySANMove (PGN replay path) calls makeMvInPlace directly with the
  //   legalMoves() object, so mv.castle is undefined there. This caused PGN
  //   round-trip failure: castling moves (O-O / O-O-O) only moved the KING,
  //   not the rook, so subsequent rook moves (e.g. Re1) failed to parse and
  //   were silently dropped from the move list. Fix: check both mv.castle
  //   (top-level, set by executeMove) and mv.to.castle (set by pseudoMoves).
  if(mv.castle)return mv.castle;
  // v1.2.4 round-124 (N02): an EXPLICIT null means "the player chose the ordinary
  //   king move" — the geometric fallback below must never turn it back into
  //   castling (Chess960: f1→g1 is both a king move and the castling target).
  if(mv.castle===null||(mv.to&&mv.to.castle===null))return null;
  if(mv.to&&mv.to.castle)return mv.to.castle;
  // Fallback: detect by piece type + destination column.
  // In BOTH standard chess and Chess960, the king always ends on col 6
  // (kingside) or col 2 (queenside) after castling. The distance the king
  // travels varies (1-5 cols in Chess960, always 2 in standard), so we
  // check the DESTINATION COLUMN rather than the distance.
  // This is only applied when the piece is a king on its home rank (row 7
  // for white, row 0 for black) moving to col 6 or col 2 — the castling
  // destinations.
  //
  // v1.0.7 PHASE 4: In standard chess (gameVariant !== 'chess960'), keep
  // the `Math.abs(to.col-from.col)>=2` requirement — a 1-col king move to
  // g1/c1 in standard chess is a normal king move (the king cannot legally
  // be on f1/d1 with castling rights still active in standard chess, since
  // moving the king clears all castling rights). The `>=2` check prevents
  // false-positive castling detection for normal king moves.
  // In Chess960 mode, the king may start on col 5 (f1) and castle kingside
  // to col 6 (g1) — a 1-col move — so we relax the requirement. The
  // explicit mv.castle flag (set by pseudoMoves) is the primary signal;
  // this fallback covers moves reconstructed from UCI/PGN that don't carry
  // the flag.
  if(mv.piece.type==='king'){
    const _homeRow=mv.piece.color==='white'?7:0;
    if(mv.from.row===_homeRow&&mv.to.row===_homeRow){
      // v1.2.3 round-36 (dedup): use the canonical isChess960Active()
      //   helper from chess960.js instead of the inline 2-clause OR.
      const _is960=isChess960Active();
      const _minDist=_is960?1:2;
      // v1.0.8 PHASE 30: In Chess960, _minDist=1 means ANY king move to col 6/2 on
      //   the home row would be classified as castling — including normal king
      //   captures (e.g. Kxg1 when the king starts on f1). Guard by checking that
      //   the corresponding castling right is actually present. This prevents
      //   silent piece destruction + incorrect rook displacement + wrong 50-move
      //   clock when the engine plays a normal king capture to g1/c1 in 960.
      // v1.0.8 PHASE 49: The Phase 30 guard is insufficient — a king capture to
      //   col 6/2 still satisfies "castling right present" but is a real capture,
      //   not castling. Add the destination guard below.
      // v1.1.0 Phase 55 CORRECTION: The Phase 49 comment claimed "Castling
      //   destination squares are ALWAYS empty (the rook ends up BESIDE the
      //   king, not under it)". This is INCORRECT for Chess960 — the king's
      //   destination CAN be the participating rook's source square (e.g.
      //   king on d1, rook on c1: O-O-O puts the king on c1 = rook's source).
      //   The rook still ends up beside the king (at d1), but the king's
      //   destination was NOT empty before the move. The corrected guard:
      //   destination must be empty OR contain a same-color rook (which is
      //   the participating castling rook that will move away). A same-color
      //   non-rook piece or an enemy piece on the destination still blocks
      //   castling (it's a real move/capture, not castling).
      // v1.0.9 PHASE 52 CRITICAL FIX: the previous code checked `gameState.board`
      //   and `gameState.castlingRights` — the GLOBAL final state — for the
      //   destination-empty and castling-rights-present guards. During PGN
      //   replay (enterReview / importPGN), the LOCAL state `s` being moved
      //   differs from `gameState` (which is the final state after ALL moves
      //   have been applied). This caused the fallback to use the WRONG board:
      //   e.g. if the white king ended on g1 in the final state, the
      //   destination-empty check for an EARLIER castling move (O-O to g1)
      //   returned false, suppressing castling detection. The king moved to g1
      //   but the rook stayed on h1, corrupting all subsequent move replays
      //   (moves involving the misplaced rook were silently skipped, and the
      //   board state diverged from the intended game — manifesting to the
      //   user as "extra pieces / extra kings on the review board").
      //   Fix: accept an optional `s` (the state being moved) parameter and
      //   use ITS board and castlingRights for the fallback. If `s` is not
      //   provided (e.g. animation-only callers in ui.js that don't have a
      //   local state), fall back to `gameState` (the live game state during
      //   interactive play, which is correct for that use case).
      const _st=s||(typeof gameState!=='undefined'?gameState:null);
      // v1.2.4 round-93 (Sonar #39, unused variable): `_cr` was only
      //   consumed by the Chess960 destination-column fallback removed
      //   in round-91 (P0-1/P0-2). `_st` below still carries the local
      //   board/castlingRights state used by the guards.
      // v1.1.0 Phase 55 FIX: In Chess960, the king's destination square may
      //   be occupied by the participating rook (e.g. SP-ID with king on d1
      //   and queenside rook on c1: O-O-O puts the king on c1, which IS the
      //   rook's source square). The previous `_destEmpty` check rejected
      //   this case, causing the king to "capture" its own rook and silently
      //   lose it. Now we allow the destination to contain a same-color rook
      //   on the castling side (the participating rook, which moves away).
      //   Standard chess is unaffected (rook is always on a1/h1, king dest
      //   c1/g1 is always empty).
      // v1.2.3 round-29 (PR52 S6582): collapse `_st?.board && _st.board[mv.to.row] ? _st.board[mv.to.row][mv.to.col] : null`
      //   into the equivalent `_st?.board?.[mv.to.row]?.[mv.to.col] ?? null`.
      //   Note: the new form returns `null` (not `undefined`) when the square
      //   is empty — the only consumer (`!_destPiece || ...`) treats both the
      //   same, so behavior is preserved.
      const _destPiece=_st?.board?.[mv.to.row]?.[mv.to.col]??null;
      const _destValid=!_destPiece||(_destPiece.type==='rook'&&_destPiece.color===mv.piece.color);
      // v1.1.2 PHASE 71 (defense-in-depth): Chess960 0-distance castling.
      // When the engine emits a UCI castling move for an SP-ID where the king
      // already sits on its castling target (e.g. king on g1, kingside rook on
      // h1 → UCI "g1h1" → uciToCoords rewrites to "g1g1"), the king's source
      // and destination are the SAME square. The distance check below
      // (`Math.abs(to.col-from.col)>=_minDist`) rejects this (0 < 1). The
      // primary castle-flag path (`mv.to.castle`, set by uciToCoords in
      // Phase 71) catches it before this fallback, but we add an explicit
      // 0-distance branch here as defense-in-depth so that any future code
      // path that produces a 0-distance king move with castling rights
      // present is still correctly recognized as castling. The king itself
      // occupies the destination square (so `_destValid` is false), which is
      // why we bypass `_destValid` for this case — the king stays put and
      // only the rook moves (handled by makeMv's `from===to` branch added in
      // v1.0.7 PHASE 17).
      // v1.2.4 round-93 (Sonar #17, unused variable): `_isZeroDist`
      //   belonged to the removed 960 zero-distance branch; the
      //   explicit mv.to.castle flag (Phase 71) now handles that case.
      // v1.2.3 round-49 (BUG-10 hardening): in Chess960, before this fallback
      //   classifies a flag-less king move as castling on a given side, require
      //   chess960CastlingRookMove() to confirm that a rook actually exists on
      //   that side AND needs to move (rookFrom!==rookTo). Previously a normal
      //   king move like f1→g1 (distance 1 ≥ _minDist) with a stale/present
      //   kingside right but no kingside rook to move (e.g. rook captured via
      //   setup-mode edits or a hand-built FEN leaving the right stale) was
      //   misclassified as 'kingside', making makeMv teleport a non-existent
      //   rook. All current flag-less callers (pseudoMoves / executeMove /
      //   PGN / review rebuilds) carry an explicit castle flag, so this branch
      //   is defense-in-depth for future reconstruction paths; the added check
      //   mirrors the guard makeMv itself applies (round-46, `rm&&rm.rookFrom
      //   !==rm.rookTo`) before moving the rook. When chess960.js is not
      //   loaded we cannot confirm — keep the legacy behavior (isChess960Active
      //   would already have thrown above in that case, so this is moot).
      // v1.2.4 round-93 (Sonar #11, unused variable): `_rookPending`
      //   was the guard for a 960 fallback that round-91 deleted.
      //   chess960CastlingRookMove() is still used by makeMv itself.
      // v1.2.4 round-91 (P0-1 / P0-2, Critical): in Chess960 ONLY the
      //   explicit castle flag is authoritative. The destination-column
      //   fallback used _minDist=1 in 960, so ANY one-column king step to
      //   col 6 / col 2 (an ordinary, legal king move) was re-classified as
      //   castling during legalMoves()'s makeMvInPlace trial -- teleporting a
      //   rook and silently destroying the piece on the destination square
      //   before the user had made any move. All live callers (pseudoMoves,
      //   executeMove, SAN/PGN replay, UCI rewrite, review rebuild) already
      //   attach mv.castle / mv.to.castle (Phase 71 / round-49 comments
      //   above), so the 960 fallback had no legitimate caller. Standard
      //   chess keeps its >=2-column fallback for legacy reconstruction.
      if(!_is960){
        if(mv.to.col===6&&Math.abs(mv.to.col-mv.from.col)>=_minDist&&_destValid)return 'kingside';
        if(mv.to.col===2&&Math.abs(mv.to.col-mv.from.col)>=_minDist&&_destValid)return 'queenside';
      }
    }
  }
  return null;
}

// v1.2.3 round-36 (dedup + robustness): shared helpers for makeMv /
//   makeMvInPlace. These two functions previously hand-duplicated ~80% of
//   their logic; the duplicates were a maintenance burden and a source of
//   latent bugs (a fix applied at one site could be missed at the other).
//   The helpers below are pure (no side effects beyond the passed-in state
//   mutation, which is the caller's intent) and byte-for-byte equivalent to
//   the previous inline code. See game-logic duplicate-logic analysis L3/L7/L8.

/**
 * Compute the en-passant target square after a pawn double-push, or null if
 * no enemy pawn can actually capture (per FIDE rule: the EP target is only
 * set when an enemy pawn is positioned to capture). Pure function over the
 * board array.
 * @param {Array} board - 8x8 board
 * @param {Object} from - {row, col} source square
 * @param {Object} to - {row, col} destination square
 * @param {string} pieceColor - 'white' | 'black' (the moving pawn's color)
 * @returns {{row,col}|null} EP target square, or null
 */
function _computeEpTarget(board, from, to, pieceColor){
  if(Math.abs(to.row-from.row)!==2)return null;
  const epRow=(from.row+to.row)/2;
  const opp=OPP_COLOR[pieceColor];
  const pd=opp==='white'?1:-1;
  for(const dc of[-1,1]){
    const cr=epRow+pd,cc=from.col+dc;
    if(inB(cr,cc)&&board[cr][cc]&&board[cr][cc].type==='pawn'&&board[cr][cc].color===opp){
      return {row:epRow,col:from.col};
    }
  }
  return null;
}

/**
 * F-01 (v1.2.4 round-112): the en-passant component of the REPETITION hash.
 *
 * FIDE 9.2.2 / Appendix C ("same position"): two positions are the same if
 * the side to move, the pieces and the castling rights are the same AND the
 * set of possible moves is the same. An en-passant target therefore only
 * makes a position DIFFERENT when the en-passant capture is actually LEGAL.
 * When the only candidate capture is illegal (the capturing pawn is pinned),
 * the position is the SAME as the identical position without the en-passant
 * target -- the en-passant right exists on paper only.
 *
 * The old code XORed zobrist.enPassant[..] into the hash for EVERY position
 * that carried an enPassantTarget. A pinned en-passant target therefore
 * split ONE FIDE position into TWO different hashes, and the repetition
 * counter (state.posCount) under-counted: the position right after the
 * double push was counted separately from the identical position reached
 * later in the game. The threefold/fivefold thresholds were then reached
 * too late (or not at all).
 *
 * This function is PURE: it never mutates the state it is given and never
 * touches state.posCount. It returns the zobrist.enPassant index the
 * repetition hash must contain, or null when the en-passant target must NOT
 * be part of the hash.
 *
 * The legality trial clones the board, moves the capturing pawn, removes the
 * captured pawn and then asks inCheck(). makeMv()/makeMvInPlace() must NOT
 * be used for the trial -- they write state.posCount.
 *
 * @param {Object} s - Game state (read-only)
 * @returns {number|null} index into zobrist.enPassant, or null for "no EP component"
 */
function _repetitionEpKey(s){
  const ep=s&&s.enPassantTarget;
  if(!ep)return null;
  const r=ep.row,c=ep.col;
  // The en-passant target is the square SKIPPED by the double push:
  //   row 2 (rank 6) -> White may capture;  row 5 (rank 3) -> Black may.
  // The capturing pawn and the captured pawn share a rank: for White that is
  // row r+1 (the capturing pawn stands on r+1 and captures on r), for Black
  // row r-1.
  let capColor,pawnRow;
  if(r===2){capColor='white';pawnRow=r+1;}
  else if(r===5){capColor='black';pawnRow=r-1;}
  else return null;
  const keyIdx=(r===2)?c:8+c;
  for(const dc of[-1,1]){
    const fromCol=c+dc;
    if(!inB(pawnRow,fromCol))continue;
    const p=s.board[pawnRow][fromCol];
    if(!p||p.type!=='pawn'||p.color!==capColor)continue;
    const captured=s.board[pawnRow][c];
    if(!captured||captured.type!=='pawn'||captured.color===capColor)continue;
    if(_epCaptureIsLegal(s,pawnRow,fromCol,r,c,capColor))return keyIdx;
  }
  return null;
}

/**
 * Trial an en-passant capture on a CLONE of the board and report whether it
 * is legal (the capturing side's king must not be left in check).
 * Pure: the input state is never modified.
 *
 * @param {Object} s - Game state (read-only)
 * @param {number} pawnRow - row of the capturing pawn
 * @param {number} pawnCol - column of the capturing pawn
 * @param {number} toRow - row of the en-passant target square
 * @param {number} toCol - column of the en-passant target square
 * @param {string} capColor - color of the capturing side
 * @returns {boolean} true when the en-passant capture is legal
 */
function _epCaptureIsLegal(s,pawnRow,pawnCol,toRow,toCol,capColor){
  const b=[];
  for(let r=0;r<8;r++)b.push(s.board[r].slice());
  b[toRow][toCol]=b[pawnRow][pawnCol];
  b[pawnRow][pawnCol]=null;
  b[pawnRow][toCol]=null;
  let k=null;
  for(let r=0;r<8;r++)for(let cc=0;cc<8;cc++){
    const q=b[r][cc];
    if(q&&q.type==='king'&&q.color===capColor)k={row:r,col:cc};
  }
  // No king on the board (setup-mode edge case): nothing can be in check, so
  // the capture counts as available -- the pre-F-01 behaviour.
  if(!k)return true;
  return !inCheck(b,capColor,k);
}

/**
 * Apply king-move side effects: update the king-position cache (s.wk/s.bk)
 * and clear ALL castling rights for the moving color (king move forfeits
 * both kingside and queenside rights). Pure mutation of the passed-in state.
 * @param {Object} s - Game state to mutate
 * @param {string} color - 'white' | 'black' (the moving king's color)
 * @param {Object} to - {row, col} king's destination square
 */
function _applyKingMove(s, color, to){
  if(color==='white'){
    s.wk={row:to.row,col:to.col};
    s.castlingRights.whiteKingside=false;
    s.castlingRights.whiteQueenside=false;
    s.castlingRights.whiteKingsideRookFile=null;
    s.castlingRights.whiteQueensideRookFile=null;
  }else{
    s.bk={row:to.row,col:to.col};
    s.castlingRights.blackKingside=false;
    s.castlingRights.blackQueenside=false;
    s.castlingRights.blackKingsideRookFile=null;
    s.castlingRights.blackQueensideRookFile=null;
  }
}

/**
 * Return the king position AFTER a trial move. If the moving piece is the
 * king, the destination is the new king position; otherwise the cached
 * king position (s.wk/s.bk) is used. Used by legality checks (legalMoves,
 * hasLegalMoves) and SAN disambiguation (moveAlg).
 * @param {Object} s - Game state (king cache must be up-to-date)
 * @param {Object} piece - the moving piece ({type, color, ...})
 * @param {Object} to - {row, col} destination square
 * @returns {{row,col}|null} king position, or null if cache is empty
 */
function _kingPosAfterMove(s, piece, to){
  if(piece.type==='king')return {row:to.row,col:to.col};
  return piece.color==='white'?s.wk:s.bk;
}

/**
 * Apply a move to a game state, returning a new state (immutable).
 * @param {Object} s - Current game state
 * @param {Object} mv - Move object with from, to, piece, promotion, etc.
 * @returns {Object} New game state with the move applied
 */
function makeMv(s,mv){const ns=cloneS(s);const{from,to,piece,promotion}=mv;
// v1.1.2 Phase 67: Code review P1 fix - validate both from/to coords via inB() before any board access.
// Previously only from.row was bounds-checked; an out-of-range to coord (e.g., from setup mode
// or a malformed FEN-derived move) would silently throw on ns.board[to.row][to.col] and corrupt state.
if(!piece||!inB(from.row,from.col)||!inB(to.row,to.col))return ns;
if(!ns.board[from.row][from.col])return ns;
// v1.0.6 FIX: Detect castling BEFORE moving the king. In Chess960, the
// rook's source square may be the same as the king's destination square
// (e.g. rook on g1, king castles kingside to g1). If we move the king
// first (overwriting the rook), the rook is lost and the king ends up on
// the wrong square. Fix: detect castling first, and if it IS castling,
// (1) suppress the capture (castling never captures), (2) save the rook
// before moving the king, (3) move the king, (4) place the rook at its
// destination.
// v1.0.9 PHASE 52: pass `s` (the original pre-move state) to _castleSide
// so the fallback castling detection checks the LOCAL board state and
// LOCAL castling rights, not the global final gameState.
const _cs=_castleSide(mv,s);
let _rookFrom=-1,_rookTo=-1,_savedRook=null;
if(_cs){
  // Compute rook from/to BEFORE moving the king, and save the rook piece.
  // v1.0.7 PHASE 3: Always use Chess960 castling rook move logic (same
  // first-principles rationale as pseudoMoves — Chess960 is a superset of
  // standard chess castling). This ensures that when the user has used Setup
  // mode to place a king + rook with 🔁 marker on non-standard squares,
  // castling actually works in the resulting game.
  if(typeof chess960CastlingRookMove==='function'){
    const rm=chess960CastlingRookMove(s,piece.color,_cs);
    if(rm){ // v1.2.3 round-46 (PR53 CR#5): guard rm itself.
      // v1.2.4 round-152 (R17): always record rook coords for undo, even when
      //   rookFrom===rookTo (zero-distance castling where the rook doesn't move).
      _rookFrom=rm.rookFrom;_rookTo=rm.rookTo;
      _savedRook=ns.board[rm.row][rm.rookFrom]; // save rook before king overwrites it
    }
  }else{
    // Fallback (only if chess960.js failed to load): standard chess rook positions
    if(_cs==='kingside'){_rookFrom=7;_rookTo=5;}
    else{_rookFrom=0;_rookTo=3;}
    _savedRook=ns.board[from.row][_rookFrom]; // save rook
  }
}
// For castling, there is no capture (the "capPiece" at king's destination
// is the castling rook in Chess960, which is NOT captured — it moves).
// For non-castling moves, capPiece is the actual captured piece (if any).
const capPiece=_cs?null:ns.board[to.row][to.col];
// v1.0.7 PHASE 17 FIX (Chess960 "king self-capture" bug): When the king is
// ALREADY on its castling destination square (e.g. SP-ID where white king
// starts on g1), `from === to` (from.row===to.row && from.col===to.col).
// Per the Fischer Random Chess rules (see uploaded reference PDF
// "菲舍尔任意制国际象棋的王车易位规则"): "只动王，车不动 / 只动车，王不动 /
// 原地易位 — 如果王或车的初始位置刚好就是它们易位后的目标格，只要满足所有易位
// 条件，依然可以宣布易位，此时该棋子'原地不动'，另一枚棋子移动到指定位置".
//
// The previous code unconditionally ran:
//     ns.board[to.row][to.col] = ns.board[from.row][from.col];  // self-copy
//     ns.board[from.row][from.col] = null;                       // ← BUG: nulled the king
// When from === to, the second line NULLS the king's own square AFTER the
// self-copy. The king vanishes, and downstream code sees an empty board.
//
// Fix: when castling AND from === to (king already on target), SKIP the
// king move entirely (the rook move below handles the actual board change).
// The king's piece object remains untouched at its square, the rook moves
// from its source to its destination, and king pos / castling-rights are
// still updated correctly at the king-handling block further below.
if(_cs&&from.row===to.row&&from.col===to.col){
  // King stays put — only the rook moves. Fall through to the rook-placement
  // block (which uses _savedRook saved BEFORE this branch).
}else{
  ns.board[to.row][to.col]=ns.board[from.row][from.col];
  ns.board[from.row][from.col]=null;
}
if(piece.type==='pawn'&&s.enPassantTarget&&to.row===s.enPassantTarget.row&&to.col===s.enPassantTarget.col){const cr=piece.color==='white'?to.row+1:to.row-1;
// v1.1.2 PHASE 71 (robustness): bounds-check `cr` before indexing ns.board.
//   In normal play `to.row` is always 2 (white capturing) or 5 (black capturing),
//   so `cr` is 3 or 4 — always in-bounds. But if a corrupted FEN import or
//   setup-mode misuse produces an out-of-range enPassantTarget, `cr` could be
//   -1 or 8, and `ns.board[cr]` would be undefined → TypeError. Defense-in-depth.
if(inB(cr,to.col)){const epP=ns.board[cr][to.col];if(epP?.type==='pawn'&&epP.color!==piece.color){ns.board[cr][to.col]=null}else if(epP){console.error('[En Passant Bug] Target set but captured piece is not an opposing pawn:',epP)}}}
// v1.0.6 FIX: Move the rook for castling. _savedRook was saved BEFORE the
// king moved, so it's the actual rook piece (not the king that overwrote
// it). Place it at the rook destination, clear the rook source.
// v1.0.7 PHASE 17 FIX: When `from === to` (king already on target square),
// the king's square was NOT cleared above. The rook's source square may
// STILL be different from the king's square (rook is on a different col),
// so we still need to clear it. The existing `_rookFrom !== to.col` guard
// already handles the case where rook source === king destination (which
// happens when the rook source === the king's castling target — in that
// case the king moved to that square, so we must NOT null it).
if(_cs&&_savedRook&&_rookFrom>=0&&_rookTo>=0){
  ns.board[from.row][_rookTo]=_savedRook;
  // Only clear rook source if it's different from king destination (the
  // king destination was already cleared by the king move above when
  // rookFrom !== to.col; when rookFrom === to.col, the king already
  // occupies that square so we must NOT null it).
  // v1.2.4 round-152 (R17): also skip when rookFrom===rookTo (zero-distance
  //   castling where the rook doesn't move) — nulling would delete the rook.
  if(_rookFrom!==to.col&&_rookFrom!==_rookTo){
    ns.board[from.row][_rookFrom]=null;
  }
}
if(promotion)ns.board[to.row][to.col]={type:promotion,color:piece.color};
// v1.2.3 round-36 (dedup): use _applyKingMove (shared with makeMvInPlace).
//   The previous inline block hand-duplicated the 8-field castling-rights
//   clear (4 flags + 4 rook-file fields). Centralizing eliminates the risk
//   of a future castling-rights schema change (e.g., adding a 5th field)
//   being applied at one site but not the other.
if(piece.type==='king')_applyKingMove(ns, piece.color, to);
if(piece.type==='rook'){
// v1.0.7 PHASE 3: Always use Chess960 rook-position detection (findCastlingRooks)
// so that castling rights are correctly cleared when a rook that holds castle
// rights moves — even in non-Chess960 games where the user has used Setup mode
// to place a rook with 🔁 marker on a non-standard square.
if(typeof findCastlingRooks==='function'){
  const rooks=findCastlingRooks(s.board,piece.color);
  if(rooks){
    // v1.2.3 round-20 (A-1): the rook whose move clears a right is the
    //   FEN/game-DESIGNATED one when recorded (same-side-two-rooks
    //   disambiguation); the closest-rook heuristic is only the fallback.
    const _mvKs=(typeof findDesignatedCastlingRook==='function')?findDesignatedCastlingRook(s,piece.color,'kingside'):rooks.kingside;
    const _mvQs=(typeof findDesignatedCastlingRook==='function')?findDesignatedCastlingRook(s,piece.color,'queenside'):rooks.queenside;
    // v1.2.3 round-40 (FIDE): also require the rook to be on its OWN back
    //   rank (white row 7 / black row 0 — same coordinate convention as the
    //   corner-fallback path below). A promoted or setup-placed rook on
    //   another row must not clear castling rights on a column match.
    if(piece.color==='white'){if(from.row===7&&from.col===_mvKs){ns.castlingRights.whiteKingside=false;ns.castlingRights.whiteKingsideRookFile=null;}if(from.row===7&&from.col===_mvQs){ns.castlingRights.whiteQueenside=false;ns.castlingRights.whiteQueensideRookFile=null;}}
    else{if(from.row===0&&from.col===_mvKs){ns.castlingRights.blackKingside=false;ns.castlingRights.blackKingsideRookFile=null;}if(from.row===0&&from.col===_mvQs){ns.castlingRights.blackQueenside=false;ns.castlingRights.blackQueensideRookFile=null;}}
  }
}else{
  if(from.row===7&&from.col===0){ns.castlingRights.whiteQueenside=false;ns.castlingRights.whiteQueensideRookFile=null;}if(from.row===7&&from.col===7){ns.castlingRights.whiteKingside=false;ns.castlingRights.whiteKingsideRookFile=null;}if(from.row===0&&from.col===0){ns.castlingRights.blackQueenside=false;ns.castlingRights.blackQueensideRookFile=null;}if(from.row===0&&from.col===7){ns.castlingRights.blackKingside=false;ns.castlingRights.blackKingsideRookFile=null;}
}
}
if(capPiece?.type==='rook'){
if(typeof findCastlingRooks==='function'){
  const rooks=findCastlingRooks(s.board,capPiece.color);
  if(rooks){
    // v1.2.3 round-20 (A-1): designated-file precedence (see rook-move above).
    const _cpKs=(typeof findDesignatedCastlingRook==='function')?findDesignatedCastlingRook(s,capPiece.color,'kingside'):rooks.kingside;
    const _cpQs=(typeof findDesignatedCastlingRook==='function')?findDesignatedCastlingRook(s,capPiece.color,'queenside'):rooks.queenside;
    // v1.2.3 round-40 (FIDE): back-rank row check for the CAPTURED rook too
    //   (white row 7 / black row 0) — capturing a non-back-rank rook on a
    //   matching column must not clear castling rights.
    if(capPiece.color==='white'){if(to.row===7&&to.col===_cpKs){ns.castlingRights.whiteKingside=false;ns.castlingRights.whiteKingsideRookFile=null;}if(to.row===7&&to.col===_cpQs){ns.castlingRights.whiteQueenside=false;ns.castlingRights.whiteQueensideRookFile=null;}}
    else{if(to.row===0&&to.col===_cpKs){ns.castlingRights.blackKingside=false;ns.castlingRights.blackKingsideRookFile=null;}if(to.row===0&&to.col===_cpQs){ns.castlingRights.blackQueenside=false;ns.castlingRights.blackQueensideRookFile=null;}}
  }
}else{
  if(capPiece.color==='white'){if(to.row===7&&to.col===0){ns.castlingRights.whiteQueenside=false;ns.castlingRights.whiteQueensideRookFile=null;}if(to.row===7&&to.col===7){ns.castlingRights.whiteKingside=false;ns.castlingRights.whiteKingsideRookFile=null;}}else{if(to.row===0&&to.col===0){ns.castlingRights.blackQueenside=false;ns.castlingRights.blackQueensideRookFile=null;}if(to.row===0&&to.col===7){ns.castlingRights.blackKingside=false;ns.castlingRights.blackKingsideRookFile=null;}}
}
}
// v1.2.3 round-36 (dedup): _computeEpTarget centralizes the EP-target
//   computation between makeMv and makeMvInPlace. The previous inline
//   copies were byte-identical except for ns/s — centralizing eliminates
//   the risk of a future Chess960 corner-case fix being applied to one
//   site but not the other.
ns.enPassantTarget=(piece.type==='pawn')?_computeEpTarget(ns.board, from, to, piece.color):null;
const cap=!!capPiece||(piece.type==='pawn'&&s.enPassantTarget&&to.row===s.enPassantTarget.row&&to.col===s.enPassantTarget.col);ns.halfMoveClock=(piece.type==='pawn'||cap)?0:ns.halfMoveClock+1;if(piece.color==='black')ns.fullMoveNumber++;
ns.currentTurn=OPP_COLOR[ns.currentTurn];ns.moveHistory=[...s.moveHistory,{from,to,piece,promotion}];
// Incremental Zobrist hash update
let h=typeof s.hash==='number'?s.hash:computeHash(s);
// 1. Remove piece from from-square
h^=zobrist.pieceTable[from.row*8+from.col][pieceZobristIdx(piece)];
// 2. Remove captured piece at to-square if any
// v1.0.2 CLEANUP: Use capPiece (already extracted at line 631 from
// ns.board[to.row][to.col] before mutation) instead of re-reading from
// s.board[to.row][to.col]. Since ns is a deep clone of s, the two values
// are identical — the second read was redundant.
if(capPiece)h^=zobrist.pieceTable[to.row*8+to.col][pieceZobristIdx(capPiece)];
// 3. Place piece (or promoted piece) at to-square
const placedPiece=promotion?{type:promotion,color:piece.color}:piece;
h^=zobrist.pieceTable[to.row*8+to.col][pieceZobristIdx(placedPiece)];
// 4. En passant capture: remove captured pawn (with defensive check)
if(piece.type==='pawn'&&s.enPassantTarget&&to.row===s.enPassantTarget.row&&to.col===s.enPassantTarget.col){const cr=piece.color==='white'?to.row+1:to.row-1;const epPiece={type:'pawn',color:OPP_COLOR[piece.color]};
// v1.1.2 PHASE 71 (robustness): bounds-check `cr` before indexing s.board
//   (mirrors the makeMv/makeMvInPlace en-passant bounds checks above).
if(inB(cr,to.col)){const epP=s.board[cr][to.col];if(epP?.type==='pawn'&&epP.color!==piece.color){h^=zobrist.pieceTable[cr*8+to.col][pieceZobristIdx(epPiece)]};}}
// 5. Castling: move rook (v1.0.6: use actual rook from/to cols for Chess960)
if(_cs&&_rookFrom>=0&&_rookTo>=0){
  const rookIdx=pieceZobristIdx({type:'rook',color:piece.color});
  h^=zobrist.pieceTable[from.row*8+_rookFrom][rookIdx];
  h^=zobrist.pieceTable[from.row*8+_rookTo][rookIdx];
}
// 6. Toggle side to move
h^=zobrist.side;
// 7. Update en passant file
// F-01 (v1.2.4 round-112): the en-passant component belongs to the hash only
// when the en-passant capture is actually LEGAL. The old code XORed the
// en-passant key in for every position that carried an enPassantTarget, so a
// PINNED en-passant target split one FIDE position into two hashes and the
// repetition counter under-counted. _repetitionEpKey() is the single source
// of truth for both this incremental update and computeHash().
const _oldEpKey=_repetitionEpKey(s);
const _newEpKey=_repetitionEpKey(ns);
if(_oldEpKey!==null)h^=zobrist.enPassant[_oldEpKey];
if(_newEpKey!==null)h^=zobrist.enPassant[_newEpKey];
// 8. Update castling rights (only false transitions)
if(s.castlingRights.whiteKingside&&!ns.castlingRights.whiteKingside)h^=zobrist.castling[0];
if(s.castlingRights.whiteQueenside&&!ns.castlingRights.whiteQueenside)h^=zobrist.castling[1];
if(s.castlingRights.blackKingside&&!ns.castlingRights.blackKingside)h^=zobrist.castling[2];
if(s.castlingRights.blackQueenside&&!ns.castlingRights.blackQueenside)h^=zobrist.castling[3];
ns.hash=(h>>>0);
ns.posKey=_positionKey(ns);
ns.posCount.set(ns.posKey,(ns.posCount.get(ns.posKey)||0)+1);
return ns}
// ===================== MAKE/UNMAKE (INCREMENTAL) =====================
// Make/Unmake replaces cloneS for search nodes (eliminates posCount Map clone)
// makeMvInPlace: modifies state IN PLACE, returns undo object. ~10x faster than cloneS.
// unmakeMv: restores state from undo object.

/**
 * Apply a move to a game state in-place (mutable). Returns undo info for unmakeMv().
 * @param {Object} s - Game state to modify
 * @param {Object} mv - Move object with from, to, piece, promotion, etc.
 * @returns {Object|null} Undo information object, or null if move is invalid
 */
function makeMvInPlace(s,mv,trial){
const{from,to,piece,promotion}=mv;
// v1.1.2 Phase 70: Apply the same P1 bounds check as makeMv (Phase 67) —
//   validate both from/to coords via inB() before any board access.
//   Previously only from.row was bounds-checked, allowing an out-of-range
//   to coord to silently throw on s.board[to.row][to.col].
if(!piece||!inB(from.row,from.col)||!inB(to.row,to.col))return null;
if(!s.board[from.row]||!s.board[from.row][from.col])return null;
// v1.0.6 FIX: Detect castling BEFORE moving the king (same fix as makeMv).
// In Chess960, the rook's source may be the king's destination. Save the
// rook before the king overwrites it.
// v1.0.9 PHASE 52: pass `s` to _castleSide for correct local-state checks.
const _cs=_castleSide(mv,s);
let _rookFrom=-1,_rookTo=-1,_savedRook=null;
if(_cs){
  // v1.0.7 PHASE 3: Always use Chess960 castling rook move logic (Chess960
  // castling is a superset of standard chess castling). See makeMv for the
  // detailed first-principles rationale.
  if(typeof chess960CastlingRookMove==='function'){
    const rm=chess960CastlingRookMove(s,piece.color,_cs);
    if(rm){ // v1.2.3 round-46 (PR53 CR#5): guard rm itself — chess960CastlingRookMove returns null when no rook exists on that side (setup-mode edits / imported FEN with stale castling rights).
      // v1.2.4 round-152 (R17): always record rook coords for undo.castlingRook, even when
      //   rookFrom===rookTo (zero-distance castling where the rook doesn't move). Without
      //   this, unmakeMv sees no castlingRook and enters the general restore path, which
      //   overwrites the king's square with itself then nulls it — deleting the king.
      _rookFrom=rm.rookFrom;_rookTo=rm.rookTo;
      _savedRook=s.board[rm.row][rm.rookFrom];
    }
  }else{
    // Fallback (only if chess960.js failed to load): standard chess rook positions
    if(_cs==='kingside'){_rookFrom=7;_rookTo=5;}
    else{_rookFrom=0;_rookTo=3;}
    _savedRook=s.board[from.row][_rookFrom];
  }
}
// For castling, there is no capture (capPiece would be the rook in Chess960).
const capPiece=_cs?null:s.board[to.row][to.col];
// v1.0.7 PHASE 18 Task 3 (bug fix): Snapshot castling-rights delta BEFORE
// mutating the board. Previously, steps 6 & 7 called findCastlingRooks(s.board)
// AFTER the rook had already moved (step 3) or been captured (step 1), so the
// rook was no longer at its source square and findCastlingRooks would not
// identify it — causing the castling right to NOT be cleared. This was a
// latent bug masked by single-ply search, but would produce phantom castling
// moves in any future deeper JS-side search. By snapshotting here (pre-mutation),
// we correctly identify which side the moving/captured rook belongs to.
let _movingRookSide=null;   // 'kingside' | 'queenside' | null
let _capturedRookSide=null;
if(!_cs && piece.type==='rook' && typeof findCastlingRooks==='function'){
  const _r=findCastlingRooks(s.board,piece.color);
  if(_r){
    // v1.2.3 round-20 (A-1): designated-file precedence over closest-rook.
    const _mvKs2=(typeof findDesignatedCastlingRook==='function')?findDesignatedCastlingRook(s,piece.color,'kingside'):_r.kingside;
    const _mvQs2=(typeof findDesignatedCastlingRook==='function')?findDesignatedCastlingRook(s,piece.color,'queenside'):_r.queenside;
    // v1.2.3 round-40 (FIDE): row check — only a rook on its own back rank
    //   (white row 7 / black row 0) can hold castling rights.
    const _mvBackRank=(piece.color==='white')?7:0;
    if(_mvKs2!==null&&_mvKs2===from.col&&from.row===_mvBackRank)_movingRookSide='kingside';
    else if(_mvQs2!==null&&_mvQs2===from.col&&from.row===_mvBackRank)_movingRookSide='queenside';
  }
}
if(!_cs && capPiece && capPiece.type==='rook' && typeof findCastlingRooks==='function'){
  const _r=findCastlingRooks(s.board,capPiece.color);
  if(_r){
    // v1.2.3 round-20 (A-1): designated-file precedence over closest-rook.
    const _cpKs2=(typeof findDesignatedCastlingRook==='function')?findDesignatedCastlingRook(s,capPiece.color,'kingside'):_r.kingside;
    const _cpQs2=(typeof findDesignatedCastlingRook==='function')?findDesignatedCastlingRook(s,capPiece.color,'queenside'):_r.queenside;
    // v1.2.3 round-40 (FIDE): row check for the captured rook (white row 7 /
    //   black row 0), mirroring _movingRookSide above.
    const _cpBackRank=(capPiece.color==='white')?7:0;
    if(_cpKs2!==null&&_cpKs2===to.col&&to.row===_cpBackRank)_capturedRookSide='kingside';
    else if(_cpQs2!==null&&_cpQs2===to.col&&to.row===_cpBackRank)_capturedRookSide='queenside';
  }
}
// Capture undo info
// F-01 (v1.2.4 round-112): oldEpKey is the en-passant component of the
// PRE-move repetition hash. It MUST be evaluated here, before the board is
// mutated below -- once the capturing pawn has left its square (or the
// captured pawn has been removed) the trial would see the wrong board and
// return the wrong key.
// v1.2.4 round-152 (P05): skip expensive _repetitionEpKey for trial moves;
//   trial hashes are unconditionally discarded by unmakeMv (line 3088).
const oldEpKey=trial?null:_repetitionEpKey(s);
const undo={
from:{r:from.row,c:from.col},to:{r:to.row,c:to.col},
piece:{type:piece.type,color:piece.color},
capPiece:capPiece?{type:capPiece.type,color:capPiece.color}:null,
epCaptured:null,castlingRook:null,
oldEpKey:oldEpKey,
oldWk:s.wk?{r:s.wk.row,c:s.wk.col}:null,
oldBk:s.bk?{r:s.bk.row,c:s.bk.col}:null,
oldCastling:{...s.castlingRights},
oldEnPassant:s.enPassantTarget?{r:s.enPassantTarget.row,c:s.enPassantTarget.col}:null,
oldHalfMove:s.halfMoveClock,
oldFullMove:s.fullMoveNumber,
oldHash:s.hash,
promotion:promotion||null,
oldMoveHistoryLength:s.moveHistory?s.moveHistory.length:0,
isBlackMove:piece.color==='black'
};
// 1. Move piece (king for castling)
// v1.0.7 PHASE 17 FIX (Chess960 "king self-capture" bug — see makeMv for full
// analysis): when castling AND from === to (king already on its castling
// destination square, e.g. SP-ID where white king starts on g1), do NOT
// null the king's own square. Skip the king move entirely; the rook move
// below handles the only board change for this castling.
if(_cs&&from.row===to.row&&from.col===to.col){
  // King stays put — only the rook moves (handled in step 3 below).
}else{
  s.board[to.row][to.col]=s.board[from.row][from.col];
  s.board[from.row][from.col]=null;
}
// 2. En passant capture
if(piece.type==='pawn'&&s.enPassantTarget&&to.row===s.enPassantTarget.row&&to.col===s.enPassantTarget.col){
const cr=piece.color==='white'?to.row+1:to.row-1;
// v1.1.2 PHASE 71 (robustness): bounds-check `cr` before indexing s.board
//   (defense-in-depth — mirrors the makeMv fix above).
if(inB(cr,to.col)){
const epP=s.board[cr][to.col];
if(epP?.type==='pawn'&&epP.color!==piece.color){
undo.epCaptured={r:cr,c:to.col,piece:{type:epP.type,color:epP.color}};
s.board[cr][to.col]=null;
}
}
}
// 3. Castling: move rook (v1.0.6 FIX: use _savedRook saved before king move)
if(_cs&&_savedRook&&_rookFrom>=0&&_rookTo>=0){
  s.board[from.row][_rookTo]=_savedRook;
  // v1.2.4 round-152 (R17): only clear the source square when the rook actually moved.
  //   When rookFrom===rookTo (zero-distance castling), nulling would delete the rook.
  if(_rookFrom!==to.col&&_rookFrom!==_rookTo){
    s.board[from.row][_rookFrom]=null;
  }
  // v1.0.7 PHASE 18 Task 3 (critical bug fix): Save the rook PIECE in the undo
  // record, not just its from/to coordinates. Previously, unmakeMv read the rook
  // back from s.board[cr.to] — but step 2 of unmakeMv may have already
  // overwritten cr.to with the king (when the rook's destination coincides
  // with the king's source square, which happens in ~half of all Chess960
  // SP-ID positions, e.g. white king on f1 castling kingside: rook goes to f1
  // = king's source). Saving the piece here lets unmakeMv restore correctly
  // without relying on the board state at unmake time.
  undo.castlingRook={from:{r:from.row,c:_rookFrom},to:{r:from.row,c:_rookTo},piece:{type:_savedRook.type,color:_savedRook.color}};
}
// 4. Promotion
if(promotion)s.board[to.row][to.col]={type:promotion,color:piece.color};
// 5. Update king position + castling rights
// v1.2.3 round-36 (dedup): use _applyKingMove (shared with makeMv).
if(piece.type==='king')_applyKingMove(s, piece.color, to);
// 6. Update castling rights for rook moves
// v1.0.7 PHASE 18 Task 3 (bug fix): Use the pre-mutation snapshot
// (_movingRookSide) instead of calling findCastlingRooks again. The old code
// called findCastlingRooks(s.board) AFTER the rook had already moved, so it
// could not find the rook at from.col and the castling right was NOT cleared.
// This also removes two redundant findCastlingRooks scans per rook move/capture
// (a small perf win).
if(piece.type==='rook'&&_movingRookSide){
  if(piece.color==='white'){
    if(_movingRookSide==='kingside'){s.castlingRights.whiteKingside=false;s.castlingRights.whiteKingsideRookFile=null;}
    else{s.castlingRights.whiteQueenside=false;s.castlingRights.whiteQueensideRookFile=null;}
  }else{
    if(_movingRookSide==='kingside'){s.castlingRights.blackKingside=false;s.castlingRights.blackKingsideRookFile=null;}
    else{s.castlingRights.blackQueenside=false;s.castlingRights.blackQueensideRookFile=null;}
  }
}else if(piece.type==='rook'&&!_movingRookSide&&typeof findCastlingRooks!=='function'){
  // v1.2.4 round-91 (P0-8): ONLY fall back to a1/h1/a8/h8 when
  //   findCastlingRooks is unavailable. When chess960.js IS loaded a null
  //   _movingRookSide means "this rook is not the designated castling rook"
  //   -- clearing the corner right there made makeMvInPlace disagree with
  //   makeMv and produced two different Zobrist hashes for one position.
  // Fallback: chess960.js not loaded.
  // Use standard-chess rook positions as a safe default.
  if(from.row===7&&from.col===0){s.castlingRights.whiteQueenside=false;s.castlingRights.whiteQueensideRookFile=null;}
  if(from.row===7&&from.col===7){s.castlingRights.whiteKingside=false;s.castlingRights.whiteKingsideRookFile=null;}
  if(from.row===0&&from.col===0){s.castlingRights.blackQueenside=false;s.castlingRights.blackQueensideRookFile=null;}
  if(from.row===0&&from.col===7){s.castlingRights.blackKingside=false;s.castlingRights.blackKingsideRookFile=null;}
}
// 7. Update castling rights for rook captures
if(capPiece?.type==='rook'&&_capturedRookSide){
  if(capPiece.color==='white'){
    if(_capturedRookSide==='kingside'){s.castlingRights.whiteKingside=false;s.castlingRights.whiteKingsideRookFile=null;}
    else{s.castlingRights.whiteQueenside=false;s.castlingRights.whiteQueensideRookFile=null;}
  }else{
    if(_capturedRookSide==='kingside'){s.castlingRights.blackKingside=false;s.castlingRights.blackKingsideRookFile=null;}
    else{s.castlingRights.blackQueenside=false;s.castlingRights.blackQueensideRookFile=null;}
  }
}else if(capPiece?.type==='rook'&&!_capturedRookSide&&typeof findCastlingRooks!=='function'){
  // v1.2.4 round-91 (P0-8): see the rook-move branch above; keep both
  //   functions on the same "designated rook only" rule.
  // Fallback: standard-chess rook positions.
  if(capPiece.color==='white'){if(to.row===7&&to.col===0){s.castlingRights.whiteQueenside=false;s.castlingRights.whiteQueensideRookFile=null;}if(to.row===7&&to.col===7){s.castlingRights.whiteKingside=false;s.castlingRights.whiteKingsideRookFile=null;}}
  else{if(to.row===0&&to.col===0){s.castlingRights.blackQueenside=false;s.castlingRights.blackQueensideRookFile=null;}if(to.row===0&&to.col===7){s.castlingRights.blackKingside=false;s.castlingRights.blackKingsideRookFile=null;}}
}
// 8. Set en passant target (only if an enemy pawn can actually capture)
// v1.2.3 round-36 (dedup): use _computeEpTarget (shared with makeMv).
const oldEP=s.enPassantTarget;
s.enPassantTarget=(piece.type==='pawn')?_computeEpTarget(s.board, from, to, piece.color):null;
// 9. Update half-move clock + full-move number
const cap=!!capPiece||(piece.type==='pawn'&&oldEP&&to.row===oldEP.row&&to.col===oldEP.col);
s.halfMoveClock=(piece.type==='pawn'||cap)?0:undo.oldHalfMove+1;
if(piece.color==='black')s.fullMoveNumber++;
// 10. Switch turn
s.currentTurn=OPP_COLOR[s.currentTurn];
if(!trial&&s.moveHistory)s.moveHistory.push({from:{row:from.row,col:from.col},to:{row:to.row,col:to.col},piece:{type:piece.type,color:piece.color},promotion:promotion||null});
// 11. Incremental hash update
// v1.2.4 round-152 (P05): trial moves never become real positions — skip the
//   entire hash computation (including the second _repetitionEpKey call).
//   unmakeMv unconditionally restores s.hash from undo.oldHash.
if(!trial){
let h=undo.oldHash;
h^=zobrist.pieceTable[from.row*8+from.col][pieceZobristIdx(piece)];
if(capPiece)h^=zobrist.pieceTable[to.row*8+to.col][pieceZobristIdx(capPiece)];
const placedPiece=promotion?{type:promotion,color:piece.color}:piece;
h^=zobrist.pieceTable[to.row*8+to.col][pieceZobristIdx(placedPiece)];
// En passant hash (use undo.epCaptured which has correct info)
if(undo.epCaptured){
h^=zobrist.pieceTable[undo.epCaptured.r*8+undo.epCaptured.c][pieceZobristIdx(undo.epCaptured.piece)];
}
// Castling hash (v1.0.6: use actual rook from/to cols for Chess960)
if(_cs&&_rookFrom>=0&&_rookTo>=0){
const rookIdx=pieceZobristIdx({type:'rook',color:piece.color});
h^=zobrist.pieceTable[from.row*8+_rookFrom][rookIdx];
h^=zobrist.pieceTable[from.row*8+_rookTo][rookIdx];
}
// Side to move hash
h^=zobrist.side;
// En passant file hash
// F-01 (v1.2.4 round-112): same contract as in makeMv() -- the en-passant
// component is part of the repetition hash only when the en-passant capture
// is legal. undo.oldEpKey was evaluated on the PRE-move board (see below);
// the new key is evaluated on the post-move board.
if(undo.oldEpKey!==null&&undo.oldEpKey!==undefined)h^=zobrist.enPassant[undo.oldEpKey];
const _newEpKey=_repetitionEpKey(s);
if(_newEpKey!==null)h^=zobrist.enPassant[_newEpKey];
// Castling rights hash
if(undo.oldCastling.whiteKingside&&!s.castlingRights.whiteKingside)h^=zobrist.castling[0];
if(undo.oldCastling.whiteQueenside&&!s.castlingRights.whiteQueenside)h^=zobrist.castling[1];
if(undo.oldCastling.blackKingside&&!s.castlingRights.blackKingside)h^=zobrist.castling[2];
if(undo.oldCastling.blackQueenside&&!s.castlingRights.blackQueenside)h^=zobrist.castling[3];
s.hash=(h>>>0);
}
// 12. Incremental posCount
// v1.2.4 round-125: a TRIAL move (a king-safety probe inside the move generator) never
//   becomes a real position — skipping the key scan and the count update here, and the
//   matching undo work in unmakeMv(), removes two full board scans per candidate.
if(!trial){
s.posKey=_positionKey(s);
s.posCount.set(s.posKey,(s.posCount.get(s.posKey)||0)+1);
}
return undo;
}

function unmakeMv(s,undo,trial){
if(!undo)return;
// 1. Decrement posCount for current hash
// v1.2.4 round-125: paired with makeMvInPlace's trial mode — nothing was counted, so
//   nothing is decremented and posKey stays the pre-move key.
if(!trial){
const _curKey=s.posKey||_positionKey(s);
const curCount=s.posCount.get(_curKey)||1;
if(curCount<=1)s.posCount.delete(_curKey);else s.posCount.set(_curKey,curCount-1);
}
// 2. Restore board
const f=undo.from,t=undo.to;
// v1.0.7 PHASE 17 FIX: Detect the "king already on target" castling case
// (from === to). Per the makeMv fix, in that scenario the king's square was
// never cleared or overwritten by the king move — only the rook moved. So
// unmake must NOT overwrite the king's square (which is also the to square)
// with undo.piece OR null it via the capPiece branch. Detect this case via
// undo.castlingRook presence + from===to.
const _kingStayedPut=!!undo.castlingRook&&f.r===t.r&&f.c===t.c;
// Restore moved piece (original piece, not promoted) at the from square.
// Skip when the king stayed put — its piece is already at f===t.
if(!_kingStayedPut){
  s.board[f.r][f.c]={...undo.piece};
  // Restore captured piece at destination (or null if no capture)
  if(undo.capPiece)s.board[t.r][t.c]={...undo.capPiece};else s.board[t.r][t.c]=null;
}
// Restore en passant captured piece
if(undo.epCaptured){const ep=undo.epCaptured;s.board[ep.r][ep.c]={...ep.piece};}
// Restore castling rook
// v1.0.7 PHASE 18 Task 3 (critical bug fix): Restore the rook from the saved
// piece in undo.castlingRook.piece, NOT by reading s.board[cr.to]. The old
// code did: s.board[cr.from] = s.board[cr.to]; s.board[cr.to] = null;
// This read the rook from its destination — but step 2 above may have already
// overwritten cr.to with the king (when cr.to === f, i.e. the rook's
// destination is the king's source square, which happens in ~half of all
// Chess960 SP-ID positions). The old code would then copy the KING to the
// rook's source and null the king's square — silently corrupting the board,
// king position, and search state.
//
// The fix: use the saved piece. Also, only null cr.to if it does NOT coincide
// with the king's source square f — because step 2 already restored the king
// there (or, in the king-stayed-put case, the king was never moved). Nulling
// f would remove the king.
if(undo.castlingRook){
  const cr=undo.castlingRook;
  // Restore the rook at its source square from the saved piece.
  if(cr.piece)s.board[cr.from.r][cr.from.c]={type:cr.piece.type,color:cr.piece.color};
  else s.board[cr.from.r][cr.from.c]=null;
  // Clear the rook's destination — UNLESS it coincides with the king's source
  // (f), because step 2 already placed the king there (or the king never
  // moved in the stayed-put case). Nulling it would remove the king.
  // Also skip when the rook's destination === rook's source (rook didn't
  // move, e.g. SP-ID where rook starts on its castling target).
  if(!(cr.to.r===f.r&&cr.to.c===f.c)&&!(cr.to.r===cr.from.r&&cr.to.c===cr.from.c)){
    s.board[cr.to.r][cr.to.c]=null;
  }
}
// 3. Restore king positions
s.wk=undo.oldWk?{row:undo.oldWk.r,col:undo.oldWk.c}:null;
s.bk=undo.oldBk?{row:undo.oldBk.r,col:undo.oldBk.c}:null;
// 4. Restore all other fields
s.castlingRights={...undo.oldCastling};
s.enPassantTarget=undo.oldEnPassant?{row:undo.oldEnPassant.r,col:undo.oldEnPassant.c}:null;
s.halfMoveClock=undo.oldHalfMove;
s.fullMoveNumber=undo.oldFullMove;
s.hash=undo.oldHash;
if(s.moveHistory&&undo.oldMoveHistoryLength!==undefined)s.moveHistory.length=undo.oldMoveHistoryLength;
s.currentTurn=undo.isBlackMove?'black':'white';
// v1.2.4 round-124 (B7/N03): recompute LAST — every restored field (turn above
//   all) must be back before the position identity is derived, otherwise a
//   state that just went through a make/unmake pair keeps a stale key.
// v1.2.4 round-125: a trial pair never touched posKey, so it is already correct.
if(!trial)s.posKey=_positionKey(s);
}

// gameStatus: checks all game-ending conditions per FIDE Laws of Chess (2023)
// CRITICAL: Checkmate/stalemate MUST be checked BEFORE draw conditions.
// FIDE 5.1.1: The game is won by the player who has checkmated their opponent's king.
// This immediately ends the game — checkmate takes precedence over ALL draw conditions
// (50-move rule, 75-move rule, repetition, dead position). Previously, draw conditions
// were checked first, causing checkmate positions with high halfMoveClock (common in
// endgames like K+R vs K) to be incorrectly classified as draws, producing eval=0
// instead of eval=±99999 in the review interface.
function gameStatus(s){
// Step 1: Check for checkmate/stalemate FIRST (FIDE 5.1.1: takes absolute precedence)
if(!hasLegalMoves(s)){
  const k=s.currentTurn==='white'?s.wk:s.bk;
  return inCheck(s.board,s.currentTurn,k)?'checkmate':'draw_stalemate';
}
// Step 2: Draw conditions (only relevant when there ARE legal moves)
// v1.2.4 round-86 (P0-40): FIDE 5.2.2 — a dead position ends the game
//   IMMEDIATELY, so it must be tested BEFORE the move-counter rules.
//   Previously isDeadPosition() was tested last, so a K-vs-K position reached
//   at halfMoveClock>=100 was reported as draw_50move and the exported PGN
//   carried "[Termination \"50-move rule\"]" instead of "Dead position".
if(isDeadPosition(s))return'draw_insufficient';
// FIDE 9.6.2: 75-move rule — mandatory auto-draw
if(s.halfMoveClock>=150)return'draw_75move';
// FIDE 9.6.1: Fivefold repetition — mandatory auto-draw
// v1.2.4 round-124 (B7/N03): a restored snapshot whose history could not be
//   replayed carries repetitionUnknown — no repetition claim and no automatic
//   fivefold draw may be invented from an unverified count.
const _pk=s.posKey||_positionKey(s);
const repCount=s.repetitionUnknown?0:(s.posCount.get(_pk)||0);
if(repCount>=5)return'draw_5fold';
// v1.2.4 round-86 (P0-39): FIDE 9.2 / 9.3 are CLAIMABLE, not automatic.
//   The game must not end on its own; the player is asked and may accept the
//   draw or continue. _applyGameOver() (ui.js) intercepts these two keys and
//   raises the claim prompt instead of terminating the game.
//   _drawClaimDeclinedHash records the position the player already declined, so
//   the prompt is not raised again for the same position.
// v1.2.4 round-136: an accepted claim ended the game on this position — report the terminal
//   status, not the claimable one (the review's last step was analysed as an ordinary position).
if(_acceptedDrawClaim&&_acceptedDrawClaim.key===String(_pk)){
  // v1.2.4 round-137b: an EARLIER occurrence of the same position (different count) must stay
  //   analysable — only the occurrence that ended the game reports the accepted result. An
  //   unknown count on either side falls back to the position key alone.
  const _acCount=_acceptedDrawClaim.count;
  const _sCount=(s.posCount&&typeof s.posCount.get==='function')?(s.posCount.get(_pk)||0):null;
  // v1.2.4 round-149: an earlier step with the same key+count must stay analysable. A
  //   state without reviewStep (live play) or a claim without a recorded step (a legacy
  //   snapshot) keeps the previous key+count behaviour.
  const _acStep=_acceptedDrawClaim.step;
  const _stepOk=(_acStep==null||s.reviewStep==null||s.reviewStep===_acStep);
  if((_acCount===null||_sCount===null||_acCount===_sCount)&&_stepOk)return _acceptedDrawClaim.status;
}
if(s.halfMoveClock>=100&&!_isDrawClaimDeclined(_pk,'claim_50move'))return'claim_50move';
if(repCount>=3&&!_isDrawClaimDeclined(_pk,'claim_repetition'))return'claim_repetition';
// Position has legal moves and no draw condition: check or ongoing
const k=s.currentTurn==='white'?s.wk:s.bk;return inCheck(s.board,s.currentTurn,k)?'check':'ongoing'}

// isDeadPosition: FIDE 5.2.2 — no possible checkmate by any series of legal moves
// Covers: K vs K, K+minor vs K, K+B vs K+B (same color), K+B+B(same color) vs K
// Note: K+N+N vs K is NOT a dead position (checkmate possible with opponent's help)
// v1.2.3 round-29 (PR52): winnerLacksMatingMaterial added for FIDE 6.9 — checks
//   whether a SPECIFIC side has enough material to checkmate the opponent.
//   isDeadPosition checks the WHOLE position (both sides); for FIDE 6.9 timeout
//   draws we need to check the WINNER side only. Example: White flags, Black has
//   K+N only and White has a bare king → Black wins on time but cannot mate →
//   FIDE 6.9 draw. isDeadPosition returns false here, so the old code wrongly
//   judged "Black wins". winnerLacksMatingMaterial(state,'black') returns true
//   → draw.
// v1.2.3 round-31 (PR52 SonarCloud S3776): refactored to reduce cognitive
//   complexity from 29 → ~6 by extracting _scanWinnerMaterial() and
//   _bishopParityIsUniform().
// v1.2.3 round-49 (FIDE 6.9 both-side matrix, BUG-9 verdict follow-up): the
//   FIDE 6.9 test is "can the WINNER checkmate the LOSER's king by any possible
//   series of legal moves?" — the LOSER's material matters, because loser
//   pieces can occupy their own king's escape squares (self-block helpmate).
//   The old code looked only at the WINNER's material (former _scanWinnerMaterial
//   doc even claimed "Loser-side material is irrelevant"), so e.g. K+N vs K+B
//   was misjudged a timeout draw — a legal mating sequence exists (White Kc8+Nc7
//   vs Black Ka8+Ba7: Nc7+ checks a8, Kc8 covers b8/b7, and the bishop blocks
//   its own king's a7 escape square and cannot capture Nc7), so it is a WIN
//   on time.
//   Matrix (W = winner's pieces, L = loser's pieces, kings not counted):
//   (1) W has any pawn/rook/queen → mate possible (promotion / major pieces).
//   (2) W bare king → impossible.
//   (3) W has bishop AND knight → possible (KBN vs K is a forced mate).
//   (4) W has ≥2 knights, no bishop → possible even vs bare king (helpmate:
//       Black Ka8, White Kb6+Nc6+Nc7# — the knight pair covers the corner).
//   (5) W exactly 1 knight, no bishop → possible iff L has ANY piece (a loser
//       piece can always self-block the one escape square the knight+king net
//       cannot cover — see the Kc8+Nc7 vs Ka8+Ba7 construction above; vs a
//       bare king the single knight can never mate).
//   (6) W bishops only: bishops on BOTH square colors → possible (classic
//       opposite-colored bishop pair covers every square); ALL bishops on one
//       color c → possible UNLESS every L piece is itself a color-c bishop
//       (the classic K+B vs K+B same-color dead endgame, generalized: a
//       color-c bishop can never occupy the opposite-color escape square the
//       mate net needs blocked — L bare king is subsumed here since K+B /
//       K+BB(same color) vs K cannot mate). Any L knight / opposite-color
//       bishop / other piece → self-block helpmate exists → possible.
//   Basis: FIDE Laws of Chess art. 6.9 (flag fall is a draw only if the
//   opponent cannot checkmate by any possible series of legal moves); the
//   matrix enumerates the standard insufficient-material/helpmate theory
//   (same source as the isDeadPosition cases below and the round-40 KNN note).
function winnerLacksMatingMaterial(s,winnerColor){
  // v1.2.3 round-35 (PR52 SonarCloud S6582): use optional chaining —
  //   `!s?.board` returns true when s is null/undefined OR s.board is falsy,
  //   equivalent to the previous `!s||!s.board` short-circuit.
  if(!s?.board)return false;
  const counts=_scanWinnerMaterial(s.board,winnerColor);
  // Sanity: winner must have exactly one king (otherwise state is corrupt).
  if(counts.king!==1)return false;
  // (1) Any pawn / rook / queen → mating is possible.
  if(counts.pawn>0||counts.rook>0||counts.queen>0)return false;
  // (2) K vs K (winner has only king) → cannot mate.
  if(counts.knight===0&&counts.bishop===0)return true;
  // (3) K + bishop + knight → CAN mate (KBN vs K is a forced mate). Must be
  //   checked before the knight-only / bishop-only branches below.
  if(counts.bishop>0&&counts.knight>0)return false;
  // (4) K + ≥2 knights (no bishop) → CAN mate.
  // v1.2.3 round-40 (strict FIDE 6.9): REMOVED the K+N+N exemption. FIDE 6.9
  //   draws a timeout only when the loser cannot be checkmated "by any
  //   possible series of legal moves" — and K+N+N CAN deliver mate with the
  //   loser's cooperation (help-mate), so a K+N+N winner still WINS on time.
  if(counts.knight>=2)return false;
  // round-49: scan the LOSER side too — cases (5) and (6) depend on whether
  //   the loser owns any piece that can self-block an escape square.
  const loser=_scanWinnerMaterial(s.board,OPP_COLOR[winnerColor]);
  // (5) K + exactly 1 knight (no bishop) → can mate iff the loser has ANY
  //   piece to self-block with; vs a bare king it is impossible.
  if(counts.knight===1){
    return (loser.pawn+loser.rook+loser.queen+loser.knight+loser.bishop)===0;
  }
  // (6) W has only bishops (knight===0 here).
  // Bishops on both square colors → CAN mate.
  if(!_bishopParityIsUniform(counts.bishopParity))return false;
  // All W bishops on one color c. If L owns any non-bishop piece, it can
  //   self-block (knight/pawn/rook/queen sit on either color) → CAN mate.
  if(loser.pawn>0||loser.rook>0||loser.queen>0||loser.knight>0)return false;
  // L has only bishops (or a bare king): mate is impossible iff every L
  //   bishop is on the SAME color c (bishopParity -1 = no L bishop at all;
  //   -2 = mixed L colors → an opposite-color bishop exists → CAN mate).
  return loser.bishopParity===-1||loser.bishopParity===counts.bishopParity;
}

/**
 * Scan the board and return one side's non-king piece counts plus the bishop
 * square-color parity. Despite the historical name, this is a generic
 * per-color scanner — v1.2.3 round-49 calls it for BOTH the winner and the
 * loser, because FIDE 6.9 mating ability also depends on loser pieces that
 * can self-block their own king's escape squares.
 *
 * @param {Array} board - 8×8 array of pieces (or null)
 * @param {string} winnerColor - 'white' | 'black' (the side to scan)
 * @returns {Object} {pawn,knight,bishop,rook,queen,king,bishopParity}
 *   bishopParity: -1 = no bishop seen; 0/1 = light/dark uniform; -2 = mixed
 */
function _scanWinnerMaterial(board,winnerColor){
  let pawn=0,knight=0,bishop=0,rook=0,queen=0,king=0;
  let bishopParity=-1;
  for(let r=0;r<8;r++){
    const row=board[r];
    if(!row)continue;
    for(let c=0;c<8;c++){
      const p=row[c];
      // v1.2.3 round-35 (PR52 SonarCloud S6582): optional chaining — when p
      //   is null/undefined, `p?.color` evaluates to undefined, and
      //   `undefined !== winnerColor` is true → continue (same as `!p||...`).
      if(p?.color!==winnerColor)continue;
      switch(p.type){
        case'pawn':pawn++;break;
        case'knight':knight++;break;
        case'rook':rook++;break;
        case'queen':queen++;break;
        case'king':king++;break;
        case'bishop':{
          bishop++;
          const parity=(r+c)%2;
          if(bishopParity===-1)bishopParity=parity;
          else if(bishopParity!==parity)bishopParity=-2; // mixed-parity flag
          break;
        }
      }
    }
  }
  return {pawn:pawn,knight:knight,bishop:bishop,rook:rook,queen:queen,king:king,bishopParity:bishopParity};
}

/**
 * Returns true iff all bishops a side owns sit on the SAME square color.
 * Used by the FIDE 6.9 matrix case (6) in winnerLacksMatingMaterial:
 * a winner whose bishops are all on one color c can only be denied mate
 * when every loser piece is itself a color-c bishop.
 * bishopParity === -2 means mixed colors; any other non-negative value means
 * uniform (or no bishops, in which case the caller's bishop-presence guard
 * fails first).
 */
function _bishopParityIsUniform(bishopParity){
  return bishopParity>=0;
}

// v1.2.3 round-36 (dedup + robustness): canonical eval-bucket classifier.
//   Returns an integer -4..+4 representing the eval strength bucket
//   (-4 = losing, 0 = equal, +4 = winning). The thresholds ±50/±150/±350/±600
//   were previously duplicated between ui.js:posDesc() (player-POV labels)
//   and pgn-standard.js:_pgnWhitePerspectiveLabel() (White-POV labels).
//   Duplicating the thresholds risked silent drift — a future tuning round
//   could change one copy without the other, causing the in-UI eval-bar
//   label to disagree with the exported PGN annotation label for the same
//   position. Centralizing the thresholds here eliminates that risk.
//   Both call sites use _POV_LABEL_KEYS.player[evalBucket(ev)] or
//   _POV_LABEL_KEYS.white[evalBucket(ev)] to look up their respective i18n keys.
function evalBucket(ev){
  // v1.2.4 round-188: thresholds live in the shared evaluation-report module
  // so the main page and Statistics page cannot drift apart.
  return evalBucketForCp(ev);
}
// Player-POV i18n keys (used by ui.js posDesc).
const _POV_LABEL_KEYS_PLAYER={
  4:'you_winning',3:'huge_adv',2:'advantage',1:'slight_adv',0:'equal_pos',
  '-1':'slight_dis','-2':'disadvantage','-3':'huge_dis','-4':'you_losing'
};
// White-POV i18n keys (used by pgn-standard.js _pgnWhitePerspectiveLabel).
// White-POV labels are absolute (always from White's perspective, regardless
// of which side the human played) so PGN annotations are unambiguous.
const _POV_LABEL_KEYS_WHITE={
  4:'pgn_white_winning',3:'pgn_white_huge_adv',2:'pgn_white_advantage',1:'pgn_white_slight_adv',0:'pgn_equal',
  '-1':'pgn_black_slight_adv','-2':'pgn_black_advantage','-3':'pgn_black_huge_adv','-4':'pgn_black_winning'
};
function isDeadPosition(s){
// v1.0.2 PERF (first-principles): single-pass piece scan with early returns.
// The previous code allocated a pcs[] array, then ran multiple .filter() /
// .map() passes on it. The early-return logic below covers the same cases
// (K vs K, K+minor vs K, K+B vs K+B same-color, K+B+B same-color vs K)
// in a single 64-square scan with O(1) per-square work, and exits the
// moment the position is provably NOT dead (e.g. a queen or rook present,
// or a pawn present which can always promote).
// Piece counters by color + type. We only need to know:
//   - total piece count (must be ≤ 4 for any dead position)
//   - per-side non-king piece counts + types (knight only; pawn/rook/queen are
//     early-exit, bishop is tracked via separate wBishopCount/bBishopCount)
//   - bishop square-color parity (for same-color bishop checks)
let total=0;
// v1.2.4 round-152 (D16): removed dead bishop/queen/rook/pawn fields — they
//   were never incremented or read, and contradicted the comment above.
const wCount={knight:0,king:0};
const bCount={knight:0,king:0};
let wBishopParity=-1,bBishopParity=-1; // -1 = no bishop seen yet
let wBishopCount=0,bBishopCount=0;
const b=s.board;
for(let r=0;r<8;r++){
  const row=b[r];if(!row)continue;
  for(let c=0;c<8;c++){
    const p=row[c];
    if(!p)continue;
    total++;
    // Early exit: pawns / rooks / queens can always force or avoid checkmate
    // → not a dead position. (K vs K is the only all-king case.)
    if(p.type==='pawn'||p.type==='rook'||p.type==='queen')return false;
    const cnt=p.color==='white'?wCount:bCount;
    if(p.type==='king'){cnt.king++;continue;}
    if(p.type==='knight'){cnt.knight++;continue;}
    // Bishop — track count + square-color parity
    if(p.color==='white'){
      wBishopCount++;
      const parity=(r+c)%2;
      if(wBishopParity===-1)wBishopParity=parity;
      else if(wBishopParity!==parity)wBishopParity=-2; // mixed-parity flag
    }else{
      bBishopCount++;
      const parity=(r+c)%2;
      if(bBishopParity===-1)bBishopParity=parity;
      else if(bBishopParity!==parity)bBishopParity=-2;
    }
  }
}
// Sanity: dead positions require both kings present
if(wCount.king!==1||bCount.king!==1)return false;
const wMinor=wCount.knight+wBishopCount;
const bMinor=bCount.knight+bBishopCount;
// K vs K
if(total===2)return true;
// K+minor vs K (either side has only K, other has K + at most one minor)
if(wMinor===0&&bMinor<=1)return true;
if(bMinor===0&&wMinor<=1)return true;
// Kings and bishops only, EVERY bishop on the same square color — no side can mate,
//   whatever the counts. This replaces the former 1v1 / 2v0 / 2v1 (F05) cases, which
//   left e.g. K+BBB vs K+B claimable (round-153 O13). A knight (it attacks both
//   colors) or mixed-color bishops keep mate possible, so they fall through.
//   Pawns/rooks/queens already returned false in the scan above.
if(wCount.knight===0&&bCount.knight===0
   &&(wBishopCount===0||wBishopParity>=0)&&(bBishopCount===0||bBishopParity>=0)
   &&(wBishopCount===0||bBishopCount===0||wBishopParity===bBishopParity))return true;
return false;
}
// PGN-standard SAN notation with proper disambiguation (DroidFish TextIO.moveToString algorithm)
// Disambiguation rules per PGN spec:
//   1. If only one piece of that type can reach the target → no qualifier
//   2. If file suffices to disambiguate → file only (e.g., Rae1)
//   3. If rank suffices → rank only (e.g., R1e1)
//   4. If neither suffices alone → both file AND rank (e.g., Qa1b2)
// For pawns, file is only included on captures (e.g., exd5)
function moveAlg(s,mv,postState){const{from,to,piece,promotion}=mv;const isCap=!!s.board[to.row][to.col]||(piece.type==='pawn'&&s.enPassantTarget&&to.row===s.enPassantTarget.row&&to.col===s.enPassantTarget.col);let n='';
// v1.0.6: Use _castleSide() for unambiguous castling detection.
// In Chess960, the king may move only 1 column when castling (e.g. f1→g1),
// so `Math.abs(to.col-from.col)===2` alone is insufficient.
// v1.0.9 PHASE 52: pass `s` to _castleSide for correct local-state checks.
const _cs=_castleSide(mv,s);
if(_cs){n=_cs==='kingside'?'O-O':'O-O-O'}else{
if(piece.type!=='pawn'){
n+=piece.type==='knight'?'N':piece.type[0].toUpperCase();
// Disambiguation: find all same-type, same-color pieces with legal moves to same target
// v1.0.2 PERF (first-principles): use makeMvInPlace/unmakeMv instead of cloneB
// per candidate. The previous code cloned the entire 8×8 board for every
// same-type piece that could reach the target (up to 8 clones per moveAlg
// call, e.g. with 8 pawns on the 2nd rank all able to capture on the same
// file). makeMvInPlace modifies the board in place + returns an undo object
// that unmakeMv uses to restore — no board allocation at all.
// This mirrors the optimization already applied to legalMoves() and
// hasLegalMoves() (see comments above legalMoves).
let numSameTarget=0,numSameFile=0,numSameRow=0;
// v1.2.3 round-36 (dedup): use _kingPosAfterMove (shared with legalMoves/hasLegalMoves).
//   The previous inline used the (p.color==='white'?s.wk:s.bk) syntax while
//   legalMoves/hasLegalMoves used s[p.color==='white'?'wk':'bk'] — two
//   syntaxes for the same logic. Centralizing eliminates the divergence
//   risk (if s.wk/s.bk ever diverge from s['wk']/s['bk'] due to a future
//   refactor, the two syntaxes could disagree).
for(let r=0;r<8;r++)for(let c=0;c<8;c++){if(r===from.row&&c===from.col){continue;}const p=s.board[r][c];if(p?.type===piece.type&&p.color===piece.color){const pm=pseudoMoves(s,{row:r,col:c});if(pm.some(m=>m.row===to.row&&m.col===to.col)){const mv2={from:{row:r,col:c},to:{row:to.row,col:to.col},piece:p,promotion:undefined};const undo=makeMvInPlace(s,mv2,true);if(undo){const kPos=_kingPosAfterMove(s,p,to);if(kPos&&!inCheck(s.board,p.color,kPos)){numSameTarget++;if(c===from.col){numSameFile++;}if(r===from.row)numSameRow++;}unmakeMv(s,undo,true);}}}}
// PGN standard disambiguation: file first, then rank, then both
if(numSameTarget>0){if(numSameFile===0)n+=String.fromCodePoint(97+from.col);else if(numSameRow===0)n+=(8-from.row);else n+=String.fromCodePoint(97+from.col)+(8-from.row)}
}
if(piece.type==='pawn'&&isCap){n+=String.fromCodePoint(97+from.col);}if(isCap){n+='x';}n+=posAlg(to);if(promotion)n+='='+(promotion==='knight'?'N':promotion[0].toUpperCase())}
// v1.1.2 PHASE 71 (robustness): guard against `setupMode` being undefined
// (e.g. if moveAlg is called before ui.js has declared the global). Other
// call sites in this file use `typeof setupMode!=='undefined'&&setupMode`;
// this site was missed and would throw a ReferenceError. Falling through to
// the check/checkmate suffix computation is harmless for setup-mode moves
// (the post-state would just be undefined → no suffix added).
if(typeof setupMode!=='undefined'&&setupMode)return n;
// Check/checkmate suffix: use actual post-move state when available (avoids manual board
// construction bugs — missing posCount, stale castlingRights, etc.)
const ps=postState;
if(ps){const opp=OPP_COLOR[piece.color];const kPos=opp==='white'?ps.wk:ps.bk;if(kPos&&inCheck(ps.board,opp,kPos)){n+=hasLegalMoves(ps)?'+':'#'}}
return n}
// v1.0.8 PHASE 31 PERF: getCtrlMap allocation reduction via hidden-class stability.
//   Previous implementation allocated 64 {white:[],black:[]} object literals on
//   EVERY call (192 allocations including the 128 empty arrays). getCtrlMap is
//   called on every render tick when the control heatmap is on, so this was
//   significant GC pressure.
//
//   Optimization: use a factory function (_newCtrlCell) that builds each cell
//   from the SAME code path. V8 can then assign the SAME hidden class to all 64
//   cell objects (object literals at different source locations can sometimes
//   get different hidden classes). This improves inline-cache hit rates for
//   downstream property access (cm[r][c].white, .black) in the hot rendering
//   loop. The factory also reads cleaner than an inline literal.
//
//   We CANNOT reuse a single buffer object across calls because callers cache
//   the result (cachedCtrlMap keyed by gameState.hash) and a concurrent
//   _computeAndCacheVisualAnnotations call (which uses postState.board, a
//   DIFFERENT board) would corrupt the cached data if we cleared in place. So
//   each call still produces a fresh 64-cell grid.
//
//   The attacker {piece, position} objects are still allocated per push, but the
//   position object is hoisted per-piece (Rev55 optimization), so we allocate at
//   most 32 position objects per call.
function _newCtrlCell(){return{white:[],black:[]}}
function getCtrlMap(b){const cm=[];for(let r=0;r<8;r++){cm[r]=[];for(let c=0;c<8;c++)cm[r][c]=_newCtrlCell()}
// v1.0.5 Rev55 PERF: hoist the attacker-position object out of the inner loop.
// Each piece at (r,c) attacks multiple squares, but its `position` field is the
// SAME for all those pushes. Previously we allocated a fresh {row:r,col:c} object
// on every push (≈256 allocations per ctrl-map = per render tick when heatmap
// is on). Now we allocate ONE position object per piece (max 32) and reuse it.
for(let r=0;r<8;r++){for(let c=0;c<8;c++){const p=b[r][c];if(p){const atks=attacked(b,{row:r,col:c});const _pos={row:r,col:c};for(const a of atks){cm[a.row][a.col][p.color].push({piece:p,position:_pos})}
}}}return cm}


// ===================== CHESS AI =====================

// Synced with Java ELO_MAP in EngineConfigHelper.java.
// v1.2.4 round-129: levels 1-6 span Stockfish's declared UCI_Elo range (1320..3190)
//   evenly — level 1 = the minimum, level 6 = the maximum, step = (3190-1320)/5 = 374.
const ELO_MATCH=[0,1320,1694,2068,2442,2816,3190];
function getAI_LEVELS(){return[
{id:1,name:T('level_1'),desc:T('level_1')},
{id:2,name:T('level_2'),desc:T('level_2')},
{id:3,name:T('level_3'),desc:T('level_3')},
{id:4,name:T('level_4'),desc:T('level_4')},
{id:5,name:T('level_5'),desc:T('level_5')},
{id:6,name:T('level_6'),desc:T('level_6')},
{id:7,name:T('level_7'),desc:T('level_7')},
{id:8,name:T('level_8'),desc:T('level_8')}
];}
// Use getAI_LEVELS() for current translations — AI_LEVELS was frozen at init and became stale after language toggle

/**
 * Compute the effective AI level displayed in the toolbar.
 * Returns 1-7 when UCI_Elo matches a preset, 8 (⚙️) when it does not.
 * This ensures the AI level buttons always reflect the actual backend config.
 * When displaying ⚙️, aiLevel still holds the last explicitly selected level (1-7)
 * for engineGo() — ⚙️ is purely a display indicator, not an operational level.
 */
// v1.2.4 round-148: setDifficultyLevel() writes aiLevel at once, but getEffectiveAILevel()
//   reads engineSettingsData, which only follows in the onGameDifficultyChanged() callback.
//   A dispatch that wins that race would send the PREVIOUS level (Java then re-applies that
//   Elo, and the endgame entry reads it too). This holds the unconfirmed selection until the
//   callback arrives; null means "nothing pending", so custom Elo keeps its current meaning.
let _pendingDifficultyLevel=null;
function setPendingDifficultyLevel(v){_pendingDifficultyLevel=(Number.isInteger(v))?v:null;}
function getDispatchAILevel(){
  if(_pendingDifficultyLevel!==null)return _pendingDifficultyLevel;
  return (typeof getEffectiveAILevel==='function')?getEffectiveAILevel():aiLevel;
}
function getEffectiveAILevel(){
  // v1.2.4 round-164: prefer a cached, last-verified strength pair when a settings-panel
  //   reopen failed to read native settings (engineSettingsData is null for the panel's
  //   loading state, but the known native strength must still drive dispatch).
  const _st=(typeof _getStrengthSettings==='function')?_getStrengthSettings():engineSettingsData;
  if(!_st)return aiLevel;
  // Level 7: UCI_LimitStrength explicitly disabled
  if(_st.limitStrength===false)return 7;
  // Levels 1-6: find matching preset Elo (undefined limitStrength treated as ON)
  const e=_st.elo||0;
  for(var i=1;i<=6;i++){
    if(e===ELO_MATCH[i])return i;
  }
  // No match → manual profile (⚙️)
  return 8;
}

// Audio system
// ===================== ZOBRIST HASH TABLES =====================
function initZobristTables(){
  // Deterministic seeded PRNG (xorshift32) — ensures reproducible hash tables
  // across sessions, eliminating theoretical collision risk from Math.random()
  let _seed=0x12345678;
  function _xorshift32(){_seed^=_seed<<13;_seed^=_seed>>17;_seed^=_seed<<5;return(_seed>>>0)/0x100000000;}
  function _randInt(){return Math.floor(_xorshift32()*0x7FFFFFFF);}
  const pieceTable=new Array(64);
  for(let sq=0;sq<64;sq++){
    pieceTable[sq]=new Array(12);
    for(let i=0;i<12;i++)pieceTable[sq][i]=_randInt();
  }
  const side=_randInt();
  const castling=[0,0,0,0].map(()=>_randInt());
  const enPassant=new Array(16);
  for(let i=0;i<16;i++)enPassant[i]=_randInt();
  return{pieceTable,side,castling,enPassant};
}
const zobrist=initZobristTables();
// v1.0.2 PERF (first-principles): pre-compute piece→index map once at module
// load instead of building a fresh {pawn:0,knight:1,...} object on every
// pieceZobristIdx() call. pieceZobristIdx is called 32+ times per computeHash
// (once per occupied square), and computeHash is called on every state clone
// (syncHash) + every makeMv incremental update fallback. The object-literal
// construction was a hidden per-call allocation that added up under heavy
// engine search.
const _PIECE_TYPE_IDX={pawn:0,knight:1,bishop:2,rook:3,queen:4,king:5};
function pieceZobristIdx(p){
  const typeIdx=_PIECE_TYPE_IDX[p.type];
  if(typeIdx===undefined) return 0;
  return typeIdx*2+(p.color==='white'?0:1);
}
// v1.2.4 round-124 (B7/N03): FIDE 9.2.2 / Appendix C "same position" identity.
//   The 32-bit Zobrist hash stays for incremental updates and UI caches, but the
//   repetition counter must not rest on an unchecked hash: a collision would
//   merge two different positions and invent a draw. This key is the canonical
//   position — pieces, side to move, castling rights BOUND TO THE SPECIFIC ROOK
//   (Chess960) and the en-passant square ONLY when the capture is legal
//   (_repetitionEpKey stays the single source of truth). Fixed width and no
//   separator: the declined-claim memory splits its records on '|'.
const _KEY_PIECE={pawn:'p',knight:'n',bishop:'b',rook:'r',queen:'q',king:'k'};
function _positionKey(s){
  let k=s.currentTurn==='black'?'b':'w';
  for(let r=0;r<8;r++){
    const row=(s.board&&s.board[r])||null;
    for(let c=0;c<8;c++){
      const p=row&&row[c];
      k+=p?((_KEY_PIECE[p.type]||'?')+(p.color==='white'?'W':'B')):'..';
    }
  }
  const cr=s.castlingRights||{};
  const slot=function(on,letter,file){return on?letter+(typeof file==='number'?String(file):'-'):'--';};
  k+=slot(cr.whiteKingside,'K',cr.whiteKingsideRookFile);
  k+=slot(cr.whiteQueenside,'Q',cr.whiteQueensideRookFile);
  k+=slot(cr.blackKingside,'k',cr.blackKingsideRookFile);
  k+=slot(cr.blackQueenside,'q',cr.blackQueensideRookFile);
  k+=_repetitionEpKey(s)===null?'--':(String(s.enPassantTarget.row)+String(s.enPassantTarget.col));
  return k;
}
function computeHash(s){
  let h=0;
  for(let r=0;r<8;r++)for(let c=0;c<8;c++){const p=s.board[r][c];if(p)h^=zobrist.pieceTable[r*8+c][pieceZobristIdx(p)];}
  if(s.currentTurn==='black')h^=zobrist.side;
  if(s.castlingRights.whiteKingside)h^=zobrist.castling[0];
  if(s.castlingRights.whiteQueenside)h^=zobrist.castling[1];
  if(s.castlingRights.blackKingside)h^=zobrist.castling[2];
  if(s.castlingRights.blackQueenside)h^=zobrist.castling[3];
  // F-01 (v1.2.4 round-112): the en-passant component is included only when
  // the en-passant capture is legal -- see _repetitionEpKey().
  const _epKey=_repetitionEpKey(s);
  if(_epKey!==null)h^=zobrist.enPassant[_epKey];
  return (h>>>0);
}
// Hash synchronization: recomputes Zobrist hash from scratch
// Used as fallback when incremental updates may be unreliable
function syncHash(s){s.hash=computeHash(s);s.posKey=_positionKey(s)}

// v1.0.7: recomputeCastlingRights REMOVED — castling rights now owned by 🔁
// marker validation (_validateSetupCastleMarks). initState/initChess960State
// still construct castlingRights={all:true} directly.

// Refresh game state after setup mode piece placement.
// v1.0.7: No longer touches castlingRights — they are now owned entirely by
// the 🔁 marker validation pass. We DO still reset enPassantTarget here
// because en-passant is a transient state that doesn't survive board edits.
// (The ⚡ marker is re-applied on "Done" via _validateSetupEpMark.)
function _refreshStateAfterSetup(s){
s.wk=null;s.bk=null;s.enPassantTarget=null;
for(let r=0;r<8;r++)for(let c=0;c<8;c++){const p=s.board[r][c];if(p){if(p.type==='king'&&p.color==='white'){s.wk={row:r,col:c};}if(p.type==='king'&&p.color==='black')s.bk={row:r,col:c};}}
// v1.0.7: When the board is mutated (place/remove piece, clear, reset), any
// previously-applied 🔁 marker may now point at a square that no longer holds
// a rook. We DON'T auto-delete the marker — the validation pass on "Done"
// will surface the error and let the user fix it. But we DO need to ensure
// castlingRights are not left in a stale "true" state from a prior
// validation pass. Reset them here; they'll be re-derived on "Done".
// v1.2.3 round-41: restore the 8-field castling-rights invariant (4 flags +
//   4 *RookFile slots), same shape as _validateSetupCastleMarks (~:1513/:1517).
//   The 4-field reset left the RookFile fields stale from a prior validation
//   pass, breaking the schema consumers rely on.
s.castlingRights={whiteKingside:false,whiteQueenside:false,blackKingside:false,blackQueenside:false,whiteKingsideRookFile:null,whiteQueensideRookFile:null,blackKingsideRookFile:null,blackQueensideRookFile:null};
syncHash(s);
}

// NOTE: All position evaluation comes exclusively from Stockfish18. No JS-side eval code.


// v1.2.4 round-105 (T-01): a tablebase probe is ASYNC and NOTHING cancels it.
//   _invalidateAiRequest() only bumps _aiMoveRequestId and clears the ack
//   watchdog (game-logic.js:3517-3532); it does NOT abort an in-flight
//   probeTablebase(). CodeRabbit PR#68 Major: after a FAILED PGN import the
//   rollback re-dispatches doAIMove() (tablebase.js:2275-2287) while the
//   pre-import probe is still waiting. When that probe landed it fell through
//   to _requestStockfishMove(), which does NOT check the side to move -- with
//   the ECO book enabled it could play an opening move FOR THE PLAYER.
//   Guard shape mirrors doAIMove() own early returns (:3620-3624).
//   A stale callback returns WITHOUT touching isAIThinking / _aiBarInfo:
//   those already belong to the dispatch that superseded this probe, and
//   clobbering them would strand the live request (round-104 state-machine
//   liveness rule).
function _tbProbeStillCurrent(requestId){
  if(requestId!==_aiMoveRequestId)return false;
  if(gameOver||reviewMode||setupMode||!isAIThinking)return false;
  if(gameState.currentTurn===playerColor)return false;
  if(typeof showDrawClaimPrompt!=='undefined'&&showDrawClaimPrompt)return false;
  return true;
}

function _requestStockfishMove(){
// Try ECO book move first for instant opening play (only if player enabled it)
// v1.2.4 round-100 (T-26): the gate is the SINGLE source of truth
//   (ui.js isEcoBookAllowed()) — the player's opt-in AND the per-game ECO
//   gate. Reading only `useBookMoves` here is exactly what let the AI
//   play a standard opening continuation after a FEN import or a
//   setup-mode commit (_ecoEnabled=false in those paths).
if((typeof isEcoBookAllowed==='function')?isEcoBookAllowed():useBookMoves){
try{
const bookMove=queryECOBookMove(gameState);
// round-97 (BUG-01): an invalid book move must NOT short-circuit the engine.
if(bookMove&&_bookMoveIsLegal(gameState,bookMove)){
  // v1.0.4 Rev32 FIX (CRITICAL): "Engine sometimes unresponsive" bug.
  // When the ECO book provides a move, the engine is NOT called, so onBestMove
  // never fires. The doAIMove() caller increments _aiRetryCount on EVERY call
  // (expecting it to be reset by onBestMove). After 3 consecutive book moves,
  // _aiRetryCount reaches 3 → doAIMove() falsely concludes "AI move failed
  // after 3 consecutive timeouts" → shows ai_timeout toast and RETURNS WITHOUT
  // CALLING THE ENGINE. The engine appears "unresponsive" — but it's actually
  // the retry counter that's stuck.
  // Fix: reset _aiRetryCount=0 on a successful book move (the "request" was
  // satisfied, just by the book instead of the engine). Also clear the safety
  // timer (already done) so it doesn't fire a spurious retry.
  // v1.2.4 round-181 (A2): only settle when executeMove actually accepted the
  //   book move; a rejected move falls through to the engine search.
  if(executeMove(bookMove.from,bookMove.to,bookMove.promotion)!==false){
    isAIThinking=false;_aiBarInfo='';_aiRetryCount=0;
    if(_aiSafetyTimerId){clearTimeout(_aiSafetyTimerId);_aiSafetyTimerId=null;}
    return;
  }
  console.warn('ECO book move rejected by executeMove; falling back to engine');
}
}catch(e){console.error('ECO book move lookup error:',e);}
}
if(typeof AndroidBridge!=='undefined'&&typeof AndroidBridge.isEngineReady==='function'&&AndroidBridge.isEngineReady()){
// v1.0.6: Sanitize the FEN before sending to the engine to strip
// inconsistent castling rights that can cause the engine to hang.
const fen=(typeof _sanitizeFenForEngine==='function')?_sanitizeFenForEngine(generateFEN(gameState)):generateFEN(gameState);
// v1.2.4 round-85 review-2 (PR #64 Major): capture the CURRENT request id at
//   dispatch — Java's onEngineGoStarted ack carries it so JS can reject
//   acks (and their bestmoves) from tasks superseded between enqueue and
//   execution. Captured once, before any dispatch below, so every bridge
//   call from THIS dispatch names the same request doAIMove armed.
const _goRequestId=_aiMoveRequestId;
// v1.2.4 round-127: dispatch by the EFFECTIVE level — it is derived from the strength pair
//   the engine actually holds. `aiLevel` is only the last explicitly selected preset, so
//   a manually set Elo (3500 → ⚙️) was overwritten by the next dispatch with
//   ELO_MAP[aiLevel] (level 4 → 2442). Level 8 keeps the stored pair (Java side).
// v1.2.4 round-162 (D): before the first dispatch, try to hydrate the persisted
// strength once more (30 s backoff on failure). While unknown, dispatch level 8 =
// "re-send the stored (limitStrength, elo) unchanged" — never level 4.
try{if(typeof _isStrengthKnown==='function'&&!_isStrengthKnown()&&typeof _hydrateStrengthFromNative==='function')_hydrateStrengthFromNative();}catch(e){}
const _dispatchLevel=(typeof _isStrengthKnown==='function'&&!_isStrengthKnown())?8:getDispatchAILevel();
// v1.2.4 round-100 (T-29): arm the bounded ack watchdog for this dispatch.
//   Java may skip the onEngineGoStarted ack (compensateRacedStop abandons
//   a queued go) — the watchdog then treats the request as cancelled
//   instead of letting the AI hang for the full 360s safety timer.
_armGoAckWatchdog(_goRequestId);
// v1.0.4 LATEST: if the game is timed, use engineGoTimed() so Stockfish 19
// manages its own time allocation via UCI wtime/btime/winc/binc parameters.
// This is the correct way to play timed games — the engine will think longer
// in critical positions and shorter in simple ones, just like a human.
if(gameClocks !== undefined&&gameClocks&&typeof AndroidBridge.engineGoTimed==='function'){
  // v1.2.4 round-86 (P0-12): send the LIVE clock, not the committed one.
  //   remainingSec is committed only on a move (ui-gameflow.js recordMoveEnd),
  //   so it froze at the previous position's value — the engine was told the
  //   player had more time than they actually had, and lost on time in
  //   exactly the positions where it had thought longest.
  //   Precedence matches ai-bridge.js:2983-2984 and ui-gameflow.js:528-529:
  //   live (displayRemainingSec) first, committed (remainingSec) as fallback.
  // v1.2.4 round-124 (B9-10): displayRemainingSec is the LAST 200 ms tick's reading, so
  //   a dispatch 150 ms after a tick handed the engine time it does not have. Read the
  //   clock ONCE here with the same formula _snapshotClocks() uses (elapsed minus the
  //   delay allowance still left this turn); the side NOT to move keeps its committed
  //   balance.
  const _dispatchNow=(typeof _monoNow==='function')?_monoNow():null;
  const _clockFrozen=(typeof window!=='undefined'&&window._clockPauseStart!=null)||!!gameOver;
  const _liveRem=function(c){
    if(!c||_dispatchNow==null||_clockFrozen||typeof c.lastMoveTimestamp!=='number'||typeof c.remainingSec!=='number'){
      return (c&&c.displayRemainingSec!=null)?c.displayRemainingSec:(c?c.remainingSec:0);
    }
    const _el=Math.max(0,(_dispatchNow-c.lastMoveTimestamp)/1000);
    const _allow=(typeof _clockDelayAllowance==='function')?_clockDelayAllowance():0;
    return Math.max(0,c.remainingSec-Math.max(0,_el-_allow));
  };
  const _wRem=(gameState.currentTurn==='white')?_liveRem(gameClocks.white):gameClocks.white.remainingSec;
  const _bRem=(gameState.currentTurn==='black')?_liveRem(gameClocks.black):gameClocks.black.remainingSec;
  const wMs=Math.round(_wRem*1000);
  const bMs=Math.round(_bRem*1000);
  const wincMs=(gameClocks.type==='fischer')?Math.round((gameClocks.incrementSec||0)*1000):0;
  const bincMs=(gameClocks.type==='fischer')?Math.round((gameClocks.incrementSec||0)*1000):0;
  const _needNewBeforeTimed=_needNewGameForEngine;
  try{
    if(_needNewBeforeTimed){
      _needNewGameForEngine=false;
      AndroidBridge.engineGoTimed(fen,_dispatchLevel,true,wMs,bMs,wincMs,bincMs,_goRequestId);
    }else{
      AndroidBridge.engineGoTimed(fen,_dispatchLevel,false,wMs,bMs,wincMs,bincMs,_goRequestId);
    }
  }catch(e){
    console.error('engineGoTimed error:',e);
    // Fallback to untimed engineGo
    // v1.2.3 round-37 (SonarCloud S7718): nested catch uses `error` (not
    //   `e2`) per the project's modern catch-param naming convention.
    // v1.2.3 round-44 (G3): the empty catch previously left the AI permanently
    //   hung (isAIThinking stayed true with no retry) when even the fallback
    //   dispatch threw. Now: report, reset thinking state, retry via doAIMove
    //   (max 3), then surface ai_timeout.
    if(_needNewBeforeTimed){_needNewGameForEngine=false;try{AndroidBridge.engineGoNewGame(fen,_dispatchLevel,_goRequestId);}catch(error){
      console.error('engineGoNewGame fallback failed:',error);
      showToast(T('engine_unavailable_hint'));
      isAIThinking=false;_aiBarInfo='';
      // v1.2.4 round-104 (T-03): EVERY dispatch branch threw, so the engine never
      //   received the search command — the ack can never arrive. The watchdog
      //   armed for this request must be cleared, otherwise it still matches the
      //   current generation (doAIMove() returns at its cap BEFORE bumping
      //   _aiMoveRequestId) and fires 30 s later: it would zero _aiRetryCount and
      //   dispatch again although the UI already showed the timeout toast.
      //   A SUCCESSFUL fallback dispatch keeps the watchdog on purpose (round-48
      //   BUG-8) — only the all-failed path disarms it.
      _clearGoAckWatchdog();
      // v1.2.3 round-55 (PR56 CR follow-up): NO catch-side _aiRetryCount++ —
      //   doAIMove() is the single counter owner (see the engineGo fallback
      //   branch below). Just reschedule; doAIMove's own cap decides give-up.
      setTimeout(()=>{if(!gameOver&&gameState.currentTurn!==playerColor)doAIMove();},500);
    }}
    else{try{AndroidBridge.engineGo(fen,_dispatchLevel,_goRequestId);}catch(error){
      // v1.2.3 round-46 (PR53 CR#6): mirror the engineGoNewGame branch —
      //   both fallbacks failing means the engine never received the search
      //   command; silence left the user staring at a hung AI with no toast.
      console.error('engineGo fallback failed:',error);
      showToast(T('engine_unavailable_hint'));
      isAIThinking=false;_aiBarInfo='';
      // v1.2.4 round-104 (T-03): EVERY dispatch branch threw, so the engine never
      //   received the search command — the ack can never arrive. The watchdog
      //   armed for this request must be cleared, otherwise it still matches the
      //   current generation (doAIMove() returns at its cap BEFORE bumping
      //   _aiMoveRequestId) and fires 30 s later: it would zero _aiRetryCount and
      //   dispatch again although the UI already showed the timeout toast.
      //   A SUCCESSFUL fallback dispatch keeps the watchdog on purpose (round-48
      //   BUG-8) — only the all-failed path disarms it.
      _clearGoAckWatchdog();
      // v1.2.3 round-55 (PR56 CR follow-up): single-counter contract.
      //   doAIMove() increments _aiRetryCount on entry and gives up
      //   (ai_timeout + reset) at >=3; a successful dispatch is zeroed via
      //   onBestMove/book/tablebase. The round-54 catch-side ++ counted the
      //   FAILED dispatch a second time, so the 500ms retry call pushed the
      //   count to 3 and doAIMove returned at its cap WITHOUT re-dispatching
      //   — one transient throw led straight to ai_timeout with no real
      //   retry. Catch branches now only reset thinking state and
      //   reschedule; give-up happens solely in doAIMove.
      setTimeout(()=>{if(!gameOver&&gameState.currentTurn!==playerColor)doAIMove();},500);
    }}
    // v1.2.3 round-48 (BUG-8): on SUCCESSFUL fallback dispatch, KEEP
    //   isAIThinking=true — onBestMove clears it when the engine answers, and
    //   the 360s safety timer stays armed as the fallback. The old
    //   unconditional clear here (a) disarmed the safety timer's
    //   `if(isAIThinking)` guard (a lost engine → permanently silent AI), and
    //   (b) defeated doAIMove()'s isAIThinking early-return while currentTurn
    //   was still the AI side, so any reentrant doAIMove (e.g. via exitReview)
    //   would dispatch a SECOND go command against the in-flight search.
  }
  return;
}
// Untimed game — use the original movetime-based engineGo
// v1.2.3 round-54 (PR56 CR#2, extended): the untimed path has the same
//   stall-on-throw defect the timed fallback had — isAIThinking=false with no
//   retry disarms the safety timer's guard and strands the game on the AI's
//   turn. Same retry contract as the timed branches (round-55: no catch-side
//   increment — doAIMove() owns the counter and the ai_timeout give-up).
if(_needNewGameForEngine){_needNewGameForEngine=false;try{AndroidBridge.engineGoNewGame(fen,_dispatchLevel,_goRequestId);}catch(e){console.error('engineGoNewGame error:',e);showToast(T('engine_unavailable_hint'));isAIThinking=false;_aiBarInfo='';_clearGoAckWatchdog();setTimeout(()=>{if(!gameOver&&gameState.currentTurn!==playerColor)doAIMove();},500);}return;}
else{try{AndroidBridge.engineGo(fen,_dispatchLevel,_goRequestId);}catch(e){console.error('engineGo error:',e);showToast(T('engine_unavailable_hint'));isAIThinking=false;_aiBarInfo='';_clearGoAckWatchdog();setTimeout(()=>{if(!gameOver&&gameState.currentTurn!==playerColor)doAIMove();},500);}return;}
}
console.warn('_requestStockfishMove: engine not available, _engineReady=',_engineReady);
showToast(T('engine_unavailable_hint'));
isAIThinking=false;_aiBarInfo='';
render();
}

// Safety timeout timer ID for AI move — cancelled when bestmove arrives
let _aiSafetyTimerId=null;
// v1.2.4 round-85 review-2 (SonarCloud S3504, PR #64): the round-85 `var`
//   re-declaration of tablebase.js's _tbLoading flag is REMOVED — the
//   single `let` binding in tablebase.js is shared across the concatenated
//   single-script bundle at runtime; the level-7 auto-probe's writes below
//   keep resolving to it, and per-file analysis flags only bare
//   ASSIGNMENTS in this file as implicit globals (S2703) — those are old,
//   untouched lines and stay unflagged; reads are never flagged.
let _aiRetryCount=0;

// v1.2.4 round-103 (T-13): cross-module write accessors for the PGN-import
//   rollback manifest. round-100 (T-32) drove snapshot+restore from ONE
//   manifest, but its setters used bare cross-module assignment - SonarJS
//   S2703 reads that per-file as an implicit global. round-85/93 established
//   "single let + accessor" for cross-module writes; the manifest now follows
//   it. NO duplicate let is introduced: the declaration stays in this module
//   and only the write is re-routed.
function setAiRetryCount(v){_aiRetryCount=v;}
function setAiSafetyTimerId(v){_aiSafetyTimerId=v;}
let _aiMoveRequestId=0;
let _currentAiRequestId=0;
// v1.2.4 round-84 (R77 BUG-01/P0) + round-85 (PR #64 Major): request-identity
//   invalidation with DEFERRED current-sync. Previously the ONLY event that
//   changed request identity was doAIMove() itself (`_currentAiRequestId =
//   ++_aiMoveRequestId`), so a bestmove computed for a previous game could
//   still pass onBestMove's identity guard (`_aiMoveRequestId !==
//   _currentAiRequestId`) after a new game, a PGN/FEN import, an engine
//   crash-restart, entering review, or undo/redo — and be executed against
//   the NEW position (BUG-01's stale-bestmove-across-games).
//   Round-84 fixed the invalidation half: bumping ONLY the epoch counter
//   (never touching _currentAiRequestId) makes every in-flight bestmove
//   callback stale. Call sites: _resetGameUIState (new game / import /
//   setup-commit), enterReview, undoMove, redoMove, onEngineRestarting,
//   onEngineReady.
//   Round-85 fixed the remaining hole: doAIMove() used to re-sync
//   `_currentAiRequestId = ++_aiMoveRequestId` IMMEDIATELY — before the new
//   search actually started. A bestmove from the PREVIOUS search that was
//   delivered in the window between doAIMove's dispatch and the Java-side
//   stopAndWaitForBestmove()/latch installation (or a natural completion of
//   the old search racing the queued task) then passed the identity guard
//   and executed on the NEW position — the round-84 epoch design alone
//   could not distinguish it. Now doAIMove only bumps the epoch;
//   `_currentAiRequestId` is re-synced ONLY by onEngineGoStarted() — the
//   ack Java posts in engineGoInternal/engineGoTimed AFTER the stale search
//   is stopped+drained (latch) and immediately BEFORE the new "position+go"
//   is sent. Invariant: _currentAiRequestId == _aiMoveRequestId ONLY while
//   the CURRENT search is actually running; any bestmove delivered outside
//   that window fails the guard and is discarded. Mirrors the _ponderGen
//   pattern used for ponder-progress callbacks.
//   Round-85 review-2 (PR #64 Major) closed the LAST hole: the round-85 ack
//   carried no identity, so a QUEUED task from game A that executed after
//   the user switched to game B blindly re-synced to B's request id — then
//   A's position+go was sent, and A's bestmove passed the guard and
//   executed on B's position. The ack now carries the dispatch-time request
//   id (JS passes it into engineGo/engineGoNewGame/engineGoTimed; Java
//   posts onEngineGoStarted(<id>) after the drain) and JS re-syncs ONLY
//   when the ack's id is STILL the current request — a superseded task's
//   ack is ignored and its late bestmove fails the guard.
function _invalidateAiRequest(reason,keepBudget){
_aiMoveRequestId++;
// v1.2.4 round-100 (T-29): the request is void — the ack watchdog for it
//   must not fire any more.
_clearGoAckWatchdog();
// v1.2.4 round-103 (T-12): the retry budget belongs to ONE request chain.
//   Without this reset a chain that already burned a retry (undo / redo /
//   enter-review / game-reset / engine restart all land here) handed its
//   leftover count to the NEXT chain, which then gave up after fewer retries
//   than _GO_ACK_MAX_RETRIES — or on its very first timeout.
//   The watchdog's OWN retry path is unaffected: it re-dispatches through
//   doAIMove(), which bumps _aiMoveRequestId directly and never calls this
//   function, so a single chain still stops after _GO_ACK_MAX_RETRIES.
// v1.2.4 round-134: a go-WRITE failure re-dispatches the SAME turn, so it must keep the
//   budget — zeroing it here made the two-retry cap read 0 on every failure (unbounded
//   re-dispatch). Every other caller starts a new chain and still resets.
if(!keepBudget)_goAckRetryCount=0;
console.warn('[AI] request epoch invalidated ('+(reason||'unspecified')+') — in-flight bestmove for the previous position will be discarded');
}
// ============================================================================
// ENGINE "GO" ACK WATCHDOG (v1.2.4 round-100, T-29)
// ============================================================================
// Java's engineGoInternal / engineGoTimed post onEngineGoStarted(<id>) after
// the previous search has been stopped and drained and immediately BEFORE
// the new "position+go" is sent. JS re-syncs _currentAiRequestId ONLY from
// that ack — it is the moment the request identity becomes "the search is
// really running".
// If the ack never arrives, the identity is never re-synced and the engine's
// bestmove is discarded by onBestMove's identity guard: the AI then waits for
// the FULL 360s safety timer, and isAIThinking stays true — which blocks
// the engine heartbeat's restart path (ui.js), so the app looks dead.
// The ack can be skipped: StockfishNative.compensateRacedStop() abandons a
// queued go when a stop raced ahead of it and returns WITHOUT posting the
// ack.
//
// The watchdog is BOUNDED:
//   - exactly one timer per dispatch (_GO_ACK_TIMEOUT_MS);
//   - at most _GO_ACK_MAX_RETRIES auto-retries;
//   - the retry counter is reset ONLY by onEngineGoStarted() (the ack — the
//     only event that proves the request really started) and by a fresh
//     dispatch round. The watchdog itself never resets it.
const _GO_ACK_TIMEOUT_MS=30000;
const _GO_ACK_MAX_RETRIES=2;
let _goAckTimerId=null;
let _goAckRetryCount=0;
let _goAckRequestId=0;
function _clearGoAckWatchdog(){
  if(_goAckTimerId){clearTimeout(_goAckTimerId);_goAckTimerId=null;}
  _goAckRequestId=0;
}
function _armGoAckWatchdog(requestId){
  _clearGoAckWatchdog();
  _goAckRequestId=requestId;
  _goAckTimerId=setTimeout(function(){
    _goAckTimerId=null;
    const _rid=_goAckRequestId;
    _goAckRequestId=0;
    // A newer request superseded this one — its own watchdog is armed.
    if(_rid!==_aiMoveRequestId)return;
if(_goAckRetryCount>=_GO_ACK_MAX_RETRIES){
// Bounded: give up. The request is treated as CANCELLED — the
// thinking state is cleared (so the heartbeat is no longer blinded)
// and the user is told, so a retry stays possible.
console.error('[AI] engine go ack never arrived (request '+_rid+') — giving up after '+_goAckRetryCount+' retries');
// v1.2.4 round-103 (T-11): invalidate the epoch, so a LATE onEngineGoStarted
//   for this cancelled request can no longer re-sync _currentAiRequestId and
//   let its bestmove through the identity guard — the UI had already told the
//   user "已取消" while the AI still moved. It also resets the retry budget
//   (T-12), so the explicit reset that used to sit here is gone.
_invalidateAiRequest('go-ack-gave-up');
isAIThinking=false;_aiBarInfo='';
showToast(T('engine_go_ack_cancelled'));
render();
return;
}
    _goAckRetryCount++;
    console.warn('[AI] engine go ack timeout (request '+_rid+') — the request is treated as cancelled; retrying ('+_goAckRetryCount+'/'+_GO_ACK_MAX_RETRIES+')');
    // The request is treated as CANCELLED: clear the thinking state (a
    // request that will never produce a bestmove must not keep the
    // heartbeat blinded) and re-dispatch the move.
    isAIThinking=false;_aiBarInfo='';
    _aiRetryCount=0;   // the ack watchdog owns the retry budget from here
    showToast(T('engine_go_ack_retry'));
    // v1.2.4 round-133: a same-turn re-dispatch must NOT reset the shared retry budget.
    _goAckRetrying=true;
    try{doAIMove();}catch(e){console.warn('[AI]',e?.message?e.message:e);}
    finally{_goAckRetrying=false;}
  },_GO_ACK_TIMEOUT_MS);
}
// v1.2.4 round-85 (PR #64 Major) + round-85 review-2 (PR #64 Major): ack
//   from Java (StockfishNative engineGoInternal/engineGoTimed) posted after
//   the previous search has been stopped and drained and immediately before
//   the NEW go command is sent, carrying the DISPATCH-TIME request id passed
//   to the engineGo* bridge. This is the ONLY place _currentAiRequestId
//   re-syncs with _aiMoveRequestId — and only when the ack still belongs to
//   the CURRENT request. See the block comment above for the full
//   invariant and why the sync must be deferred to this point instead of
//   happening inside doAIMove().
function onEngineGoStarted(requestId){
  if(requestId===_aiMoveRequestId){
    _currentAiRequestId=requestId;
    // v1.2.4 round-100 (T-29): the ack arrived — the request really
    //   started, so the watchdog is no longer needed and the retry budget
    //   is restored. The ack is the ONLY event that resets the counter.
    _clearGoAckWatchdog();
    _goAckRetryCount=0;
  }
}
// v1.2.4 round-124 (B10-11): the `go` write failed — recover ONLY the request that
//   is still current (a superseded request is already owned by its successor) instead
//   of leaving the page waiting for the 360 s safety timer.
// v1.2.4 round-125: bounded recovery for the CURRENT AI turn. The write failed, not
//   the search, so the turn is re-dispatched while the engine is up; a dead engine is
//   picked up by onEngineReady()'s own dispatch. A turn that a new game, an undo or a
//   finished game already replaced is NOT retried (the guards below).
// v1.2.4 round-132: the ack-timeout and the go-write-failure paths now share ONE per-turn
//   budget (_goAckRetryCount / _GO_ACK_MAX_RETRIES) — two independent budgets let a broken
//   engine consume 2 + 2 dispatches in a single turn.
let _goWriteRetrying=false;
// v1.2.4 round-133: the ack-timeout re-dispatch is a same-turn retry too.
let _goAckRetrying=false;
function onEngineGoFailed(requestId){
  if(requestId!==_aiMoveRequestId)return;
  _clearGoAckWatchdog();
  // v1.2.4 round-134: this is a SAME-TURN retry — the shared budget must survive the
  //   invalidation (round-132/133 merged the ack-timeout and write-failure budgets).
  if(typeof _invalidateAiRequest==='function')_invalidateAiRequest('go-write-failed',true);
  if(_aiSafetyTimerId){clearTimeout(_aiSafetyTimerId);_aiSafetyTimerId=null;}
  isAIThinking=false;_aiBarInfo='';_aiRetryCount=0;
  render();
  // v1.2.4 round-131: the toast must say what actually happens next — "retrying" only when
  //   this turn WILL be re-dispatched, "cancelled" when it is given up for good.
  const _turnReplaced=gameOver||reviewMode||setupMode
    ||(typeof isSetupStartPending==='function'&&isSetupStartPending())
    ||gameState.currentTurn===playerColor;
  if(_turnReplaced||_goAckRetryCount>=_GO_ACK_MAX_RETRIES){
    showToast(T('engine_go_write_failed'));
    if(!_turnReplaced)console.error('[AI] engine go write kept failing — giving up after '+_goAckRetryCount+' retries');
    return;
  }
  // v1.2.4 round-134: announce a retry and spend one ONLY when this turn really re-dispatches.
  //   A turn that can only wait for onEngineReady() must not claim it is retrying, and must not
  //   burn the budget.
  const _willDispatch=(typeof _engineReady==='undefined'||_engineReady)
    &&(typeof AndroidBridge==='undefined'||typeof AndroidBridge.isEngineReady!=='function'||AndroidBridge.isEngineReady());
  if(!_willDispatch){showToast(T('engine_not_ready'));return;}
  showToast(T('engine_go_write_retrying'));
  _goAckRetryCount++;
  _goWriteRetrying=true;
  try{doAIMove();}catch(e){console.warn('[AI]',e?.message?e.message:e);}
  finally{_goWriteRetrying=false;}
}
function doAIMove(){
if(gameOver||reviewMode||setupMode||isAIThinking)return;
// v1.2.4 round-163 (C1-7): a PGN import that exited review with resume deferred keeps
//   the OLD game paused until it settles. Do not dispatch (or bump retries) meanwhile;
//   failure rollback clears _reviewExitResumeState before resuming AI.
if(typeof window!=='undefined'&&window._reviewExitResumeState&&window._reviewExitResumeState===gameState)return;
// v1.2.4 round-124 (B5-03): a pending setup start must not dispatch an engine
//   move from ANY entry — onEngineReady()'s delayed callback reaches here too,
//   and the game only begins after the explicit time-control choice.
if(typeof isSetupStartPending==='function'&&isSetupStartPending())return;
// v1.2.4 round-86 (P0-39): while the draw-claim prompt is up the game is
//   suspended -- the AI must not move until the player accepts or declines.
if(typeof showDrawClaimPrompt!=='undefined'&&showDrawClaimPrompt)return;
if(gameState.currentTurn===playerColor)return;
// v1.2.4 round-126: a fresh AI turn gets a fresh budget (shared with the ack watchdog).
// v1.2.4 round-133: neither a go-write re-dispatch nor an ack-timeout re-dispatch may reset it.
if(!_goWriteRetrying&&!_goAckRetrying)_goAckRetryCount=0;
// Clear any stale safety timer from a previous failed attempt
if(_aiSafetyTimerId){clearTimeout(_aiSafetyTimerId);_aiSafetyTimerId=null;}
isAIThinking=true;
// v1.0.8 PHASE 22 supplement: AI-think-start sound (轻微滴声)
try{if(typeof playSound==='function')playSound('aiThinkStart');}catch(e){console.warn('[GameLogic]',e?.message?e.message:e);}
hintText='';isHintLoading=false;_hintBarInfo='';_ponderGen++;_ponderBarInfo='';_ponderMoveSAN='';_pendingPonderMoveUCI=null;
aiThinkInfo='';_aiBarInfo='';_updateAIThinkDisplay();
// v1.0.8 PHASE 22: Lightweight UI update — avoid full render() which would
// destroy the piece-move animation overlay. _updateAIThinkDisplay() handles
// the "思考中..." indicator. Full render is deferred until the animation
// completes (_finishAnim clears animationInProgress) or AI responds.
// Note: _landingAnimActive removed in v1.0.8 — WAAPI overlay is independent; skip render only during piece-move animation.
if(!animationInProgress)render();
// Safety timeout: if engine doesn't respond within 360s, reset AI state and retry
// v1.0.4 Rev45: Extended from 15s to 30s to better accommodate timed-game mode.
// v1.0.4 Rev46: Extended from 30s to 360s (6 minutes) to fully accommodate
// long timed games where the engine may use several minutes for a critical
// move at high difficulty levels. In a 5+3 Fischer game, the engine can
// legitimately use 2-4 minutes on a complex middlegame position. 30s was
// still too short for long time controls.
_aiRetryCount++;
if(_aiRetryCount>=3){
  console.error('AI move failed after 3 consecutive timeouts');
  isAIThinking=false;_aiBarInfo='';_aiRetryCount=0;
  showToast(T('ai_timeout'));
  render();
  return;
}
const _aiSafetyTimer=setTimeout(()=>{
  if(isAIThinking){
    console.warn('AI move timeout — retrying ('+_aiRetryCount+'/3)');
    isAIThinking=false;_aiBarInfo='';
    doAIMove();
  }
},360000);
_aiSafetyTimerId=_aiSafetyTimer;
// v1.2.4 round-85 (PR #64 Major): bump ONLY the epoch here — do NOT sync
//   _currentAiRequestId yet. The sync happens in onEngineGoStarted(), the
//   ack Java posts once the new search is actually starting (old search
//   stopped+drained, go about to be sent). Syncing here would re-open the
//   BUG-01 window: a stale bestmove delivered between this line and the
//   Java-side drain would pass the identity guard and execute on the NEW
//   position.
_aiMoveRequestId++;
// v1.2.4 round-124 (B10-01): this queued callback belongs to THIS request only — a
//   newer doAIMove() (new game, engine restart) bumps the id, and the stale callback
//   must not dispatch a search into the new game.
const _queuedRequestId=_aiMoveRequestId;
setTimeout(()=>{
// P0 FIX: Validate state freshness — game may have changed during 0ms delay
if(_queuedRequestId!==_aiMoveRequestId)return;
if(gameOver||reviewMode||setupMode||gameState.currentTurn===playerColor||!isAIThinking)return;
// v1.2.4 round-163 (C1-7): same pause guard before the delayed dispatch too.
if(typeof window!=='undefined'&&window._reviewExitResumeState&&window._reviewExitResumeState===gameState)return;
// Level 7: probe tablebase for endgame positions (7 pieces or fewer) before Stockfish
// v1.2.1 round-11 (review fix): restore the typeof guard around pieceCountLE7.
//   tablebase.js is loaded AFTER game-logic.js in build-chess.py's module
//   order, and its lichess probe is a network-dependent path. (round-66 R-2:
//   the old parenthetical cited the worker-pool path — a dead reference,
//   worker-pool.js has not been bundled since round-56.) If pieceCountLE7
//   is somehow undefined (script load failure, worker error), an unguarded
//   call would throw ReferenceError and completely halt AI move generation
//   — the user would see "AI thinking" forever with no recovery path. The
//   typeof guard degrades gracefully: if tablebase isn't available, we skip
//   the tablebase probe and fall through to Stockfish (which is always
//   available once the engine is ready).
// v1.2.4 round-136: the probe must follow the EFFECTIVE level, exactly like the dispatch in
//   _requestStockfishMove() — a custom Elo (⚙️ / level 8) is not level 7.
// v1.2.4 round-167 (K26): an unconfirmed strength dispatches level 8 (see _requestStockfishMove),
//   so it must not fall into the level-7 tablebase probe either; _requestStockfishMove retries the
//   native read and, if still unknown, keeps the stored strength.
const _tbStrengthKnown=(typeof _isStrengthKnown==='function')?_isStrengthKnown():true;
if(_tbStrengthKnown&&getDispatchAILevel()===7&&typeof pieceCountLE7==='function'&&pieceCountLE7(gameState.board)){
// v1.2.4 round-85 review-3 (SonarCloud S2703, PR #64): bare cross-module
//   assignment routed through tablebase.js's accessor.
setTbLoading(true);
// v1.2.3 round-68 (T5) → round-69 (CodeRabbit PR#57 Minor): claim the
//   shared _tbLoading ownership token (see tablebase.js). round-68 pointed
//   the token at gameState.board — NOT unique: a manual query still in
//   flight on the SAME board reference could pass the identity check and
//   lower THIS probe's flag (or vice versa). A fresh object per arm is
//   unique by construction; each path lowers the flag only while it still
//   owns the CURRENT token.
const _tbOwnerToken={};setTbLoadingOwner(_tbOwnerToken);
_aiBarInfo='⏳ '+T('tb_querying');_updateAIThinkDisplay();render();
// Save board reference BEFORE async call to prevent race condition
// (gameState may change while tablebase query is in-flight)
// v1.2.4 round-105 (T-01): capture THIS dispatch request epoch for the probe.
const _tbRequestId=_aiMoveRequestId;
const _tbSavedBoard=gameState.board;
probeTablebase(gameState).then(function(tbData){
// v1.2.3 round-68 (T5) → round-69: lower the shared loading flag only when
//   this probe still owns it — the token still being OURS proves no NEWER
//   query re-armed the flag while this one was in flight (see tablebase.js
//   for the ownership protocol).
if(_tbLoadingOwner===_tbOwnerToken){setTbLoading(false);setTbLoadingOwner(null);}
// v1.2.4 round-105 (T-01): a superseded probe must not act on the CURRENT
//   game -- neither by executing a stale TB move nor by falling back to
//   _requestStockfishMove(). See _tbProbeStillCurrent above.
//   PLACED AFTER the loading-flag release on purpose: a stale probe must
//   still lower the shared flag it owns, or setTbLoading stays true and the
//   UI is stuck on the tablebase spinner with no probe left to clear it.
if(!_tbProbeStillCurrent(_tbRequestId))return;
setTbRetryCount(0);
if(tbData){
const tbMove=bestMoveFromTablebase(tbData);
if(tbMove){
const coords=uciToCoords(tbMove.uci);
// Use saved board reference to validate move still applies
// v1.2.3 round-18 (bug fix): also require the live board to BE the saved
//   board (reference equality). The TB fetch is async — if the position
//   changed while in-flight (undo/new game), the saved-board check alone
//   would pass and executeMove would inject the TB move into a DIFFERENT
//   game. On mismatch fall through to the Stockfish path, which recomputes
//   from the fresh state.
if(coords&&gameState.board===_tbSavedBoard&&_tbSavedBoard[coords.from.row]&&_tbSavedBoard[coords.from.row][coords.from.col]){
// v1.2.4 round-181 (A2): only settle when executeMove accepts the move.
//   A rejection must clear loading/busy state and fall back to Stockfish.
let _tbApplied=false;
try{_tbApplied=executeMove(coords.from,coords.to,coords.promotion);}catch(tbExecErr){console.warn('Tablebase executeMove failed:',tbExecErr);_tbApplied=false;}
if(_tbApplied!==false){
// v1.0.4 Rev32 FIX: same as ECO book move — reset _aiRetryCount so the
// safety-counter doesn't accumulate across tablebase-served moves.
isAIThinking=false;_aiBarInfo='';_aiRetryCount=0;if(_aiSafetyTimerId){clearTimeout(_aiSafetyTimerId);_aiSafetyTimerId=null;}
return;
}
console.warn('Tablebase move rejected by executeMove; falling back to engine');
if(_tbLoadingOwner===_tbOwnerToken){setTbLoading(false);setTbLoadingOwner(null);}else{setTbLoading(false);}
_aiBarInfo='';
_requestStockfishMove();
return;
}
}
}
// TB data arrived but no valid move — fall back to Stockfish
_requestStockfishMove();
}).catch(function(){
if(_tbLoadingOwner===_tbOwnerToken){setTbLoading(false);setTbLoadingOwner(null);}
// v1.2.4 round-105 (T-01): same guard on the rejection path -- the retry
//   (doAIMove(), which self-guards) and the exhausted-retry fallback both
//   belong to a probe that may already be void.
//   Also AFTER the loading-flag release, for the same reason as the .then arm.
if(!_tbProbeStillCurrent(_tbRequestId))return;
setTbRetryCount(_tbRetryCount+1);   // round-108 (R-05): read stays bare, write goes through the accessor
if(_tbRetryCount<=2){
// v1.2.4 round-150: doAIMove() counts its own retries and gives up at 3, which cut the
//   tablebase retry short and made the Stockfish fallback unreachable.
// v1.2.4 round-159 (N40): undo only THIS retry's increment — zeroing the counter here also
//   erased earlier engine timeouts, so a persistently failing probe reset the 3-strike budget forever.
if(_aiRetryCount>0)_aiRetryCount--;
isAIThinking=false;_aiBarInfo='';doAIMove();
}else{
setTbRetryCount(0);
_requestStockfishMove();
}
});
return;
}
_requestStockfishMove();
},0);
}


function queryECO(s, openingId) {
  _ensureEcoParsed();
  if (openingId) {
    // Book lookup mode: try ALL variants (not just first) to find matching line
    const opList = ECO_BY_ID[openingId];
    if (!opList || !opList.length) return null;
    let bestOp = null, bestLen = 0;
    for (const op of opList) {
      if (!op.moves || !op.moves.length) continue;
      let match = true;
      for (let i = 0; i < s.moveHistory.length; i++) {
        const offset = i * 4;
        if (offset + 3 >= op.moves.length) { match = false; break; }
        const mh = s.moveHistory[i];
        if (!mh || mh.from.row !== op.moves[offset] || mh.from.col !== op.moves[offset + 1] || mh.to.row !== op.moves[offset + 2] || mh.to.col !== op.moves[offset + 3]) { match = false; break; }
      }
      if (match && op.moves.length > bestLen) { bestOp = op; bestLen = op.moves.length; }
    }
    if (!bestOp) return null;
    const stepOffset = s.moveHistory.length * 4;
    // v1.0.8 PHASE 49: need >= +4 (not just >= stepOffset) — we read
    //   m[stepOffset..stepOffset+3]. The old `>= length` guard allowed
    //   partial reads producing undefined from/to (defended by if(piece)
    //   downstream, but logically wrong).
    if (stepOffset + 4 > bestOp.moves.length) return null;
    const m = bestOp.moves;
    const from = { row: m[stepOffset], col: m[stepOffset + 1] };
    const to = { row: m[stepOffset + 2], col: m[stepOffset + 3] };
    const piece = s.board[from.row][from.col];
    return piece ? { from, to, piece, opening: bestOp } : null;
  }
  // Auto-detect mode: find best matching ECO from move history
  const hist = s.moveHistory || [];
  if (!hist.length) return null;
  const ck = hist.length + ':' + hist.map(h => '' + h.from.row + h.from.col + h.to.row + h.to.col).join(',');
  if (ck === _ecoCacheKey) return _ecoCacheResult;
  setEcoCacheKey(ck);
  // Use hash index to narrow search by first move
  let searchSet = ECO_OPENINGS;
  if (hist.length >= 1 && ecoHashMap) {
    const h0 = hist[0];
    const key = h0.from.row + ',' + h0.from.col + ',' + h0.to.row + ',' + h0.to.col;
    const indexed = ecoHashMap.get(key);
    if (indexed) searchSet = indexed;
  }
  let bestMatch = null, maxLen = 0;
  for (const o of searchSet) {
    const mv = o.moves;
    if (mv.length <= maxLen * 4) continue;
    let match = true;
    for (let i = 0; i < Math.min(hist.length, mv.length / 4); i++) {
      const h = hist[i], j = i * 4;
      if (h.from.row !== mv[j] || h.from.col !== mv[j + 1] || h.to.row !== mv[j + 2] || h.to.col !== mv[j + 3]) { match = false; break; }
    }
    if (match && mv.length / 4 > maxLen) { maxLen = mv.length / 4; bestMatch = o; }
  }
  setEcoCacheResult(bestMatch);
  return bestMatch;
}
// round-109 (CodeRabbit PR#68 #3): export-grade ECO lookup. queryECO()'s
//   auto-detect branch keeps the longest PREFIX-compatible line, so a game that
//   only played 1.e4 resolves to C97 (83 plies) -- and round-108 (F-01) wired
//   that into the exported [ECO] / [Opening] tags. An exported PGN must not
//   claim an opening the game never reached. This variant requires the candidate
//   line to be FULLY played and returns the longest such line. The side panel
//   deliberately keeps queryECO() (its "best guess" behaviour is unchanged).
function queryECOCompleted(s){
  _ensureEcoParsed();
  const hist=(s&&s.moveHistory)||[];
  if(!hist.length)return null;
  let best=null,maxLen=0;
  for(const o of ECO_OPENINGS){
    const mv=o.moves;
    const plies=mv.length/4;
    if(plies>hist.length)continue;      // line not fully played -> not a fact
    if(plies<=maxLen)continue;
    let match=true;
    for(let i=0;i<plies;i++){
      const h=hist[i],j=i*4;
      if(h.from.row!==mv[j]||h.from.col!==mv[j+1]||h.to.row!==mv[j+2]||h.to.col!==mv[j+3]){match=false;break;}
    }
    if(match){maxLen=plies;best=o;}
  }
  return best;
}

function buildEcoHashMap() {
    _ensureEcoParsed();
    setEcoHashMaps(new Map(),new Map(),new Map());
    for (const o of ECO_OPENINGS) {
        const mv = o.moves;
        // Level 1: index by first move (4 values)
        if (mv.length >= 4) {
            const key1 = mv[0] + ',' + mv[1] + ',' + mv[2] + ',' + mv[3];
            if (!ecoHashMap.has(key1)) ecoHashMap.set(key1, []);
            ecoHashMap.get(key1).push(o);
        }
        // Level 2: index by first 2 moves (8 values)
        if (mv.length >= 8) {
            const key2 = mv[0] + ',' + mv[1] + ',' + mv[2] + ',' + mv[3] + ',' + mv[4] + ',' + mv[5] + ',' + mv[6] + ',' + mv[7];
            if (!ecoHashMap2.has(key2)) ecoHashMap2.set(key2, []);
            ecoHashMap2.get(key2).push(o);
        }
        // Level 3: index by first 3 moves (12 values)
        if (mv.length >= 12) {
            const key3 = mv.slice(0, 12).join(',');
            if (!ecoHashMap3.has(key3)) ecoHashMap3.set(key3, []);
            ecoHashMap3.get(key3).push(o);
        }
    }
}

// round-97 (BUG-01): an imported FEN / PGN / Chess960 board can have an
//   EMPTY moveHistory while being nowhere near the standard array. The ECO
//   index is keyed only by move-history coordinates, so such a board matched
//   the first book line (e2e4). executeMove() (round-84 guard) then rejected
//   it, but _requestStockfishMove() had already `return`ed — leaving the AI
//   stuck with no engine dispatch. Guard the empty-history case by the
//   canonical starting layout; no piece-type string dependency.
function _isStandardStartBoard(s){
  const b=s?.board;
  if(b?.length!==8)return false;
  // round-98 C-01 (CodeRabbit): checking only piece COLOR accepted custom
  //   setups (e.g. king/queen swapped on d1/e1) as the canonical start and
  //   then played an ECO book move that does not fit the position. Verify the
  //   exact back-rank piece TYPES too. Optional chaining keeps the null guard
  //   identical (undefined !== expected value -> false).
  const BACK=['rook','knight','bishop','queen','king','bishop','knight','rook'];
  for(const row of b)if(row?.length!==8)return false;
  for(let c=0;c<8;c++){
    if(b[0][c]?.color!=='black'||b[0][c]?.type!==BACK[c])return false;
    if(b[1][c]?.color!=='black'||b[1][c]?.type!=='pawn')return false;
    if(b[6][c]?.color!=='white'||b[6][c]?.type!=='pawn')return false;
    if(b[7][c]?.color!=='white'||b[7][c]?.type!==BACK[c])return false;
  }
  for(let r=2;r<=5;r++)for(let c=0;c<8;c++)if(b[r][c])return false;
  return s.currentTurn==='white';
}
// v1.2.4 round-100 (T-26): verify that the live position really is
//   REACHABLE from the canonical standard initial position by following
//   moveHistory.
//   The ECO index is keyed ONLY by move coordinates, so a history that did
//   NOT start from the standard array (a FEN import, a setup-mode commit, a
//   Chess960 game) could be matched against a STANDARD opening line — the
//   AI then played a continuation that does not fit the position. The old
//   guard (_isStandardStartBoard) was consulted ONLY for the EMPTY history;
//   from the second ply on, the lookup trusted the coordinates alone.
//   This check replays moveHistory from initState() (the canonical
//   standard array) and compares the resulting board + side to move with
//   the live position. Anything that does not match (FEN import, setup
//   commit, Chess960 game, an out-of-range step) is rejected, so the ECO
//   book is only ever applied to a line the standard array really
//   produced. The per-square comparison is COLOR+TYPE (the round-98 C-01
//   discipline), so a wrong piece type is caught as well.
//   round-97 (BUG-01) and round-98 C-01 are preserved: this function only
//   ADDS a precondition — the illegal-book-move fall-through to the
//   engine (_bookMoveIsLegal at the call site) and the per-cell type+color
//   check (_isStandardStartBoard, used for the empty-history case) are
//   unchanged.
function _isReachableFromStandardStart(s){
  const hist=s?.moveHistory??[];
  if(hist.length===0)return _isStandardStartBoard(s);
  let st=null;
  try{st=initState();}catch(e){return false;}
  for(const h of hist){
    if(!h?.from||!h?.to)return false;
    if(!inB(h.from.row,h.from.col)||!inB(h.to.row,h.to.col))return false;
    const p=st.board[h.from.row]?st.board[h.from.row][h.from.col]:null;
    if(!p)return false;
    let ns=null;
    try{ns=makeMv(st,{from:h.from,to:h.to,piece:p,promotion:h.promotion||null});}catch(e){return false;}
    if(!ns?.board)return false;
    st=ns;
  }
  const a=st.board,b=s.board;
  if(!a||!b||a.length!==8||b.length!==8)return false;
  for(let r=0;r<8;r++){
    if(!a[r]||!b[r]||a[r].length!==8||b[r].length!==8)return false;
    for(let c=0;c<8;c++){
      const x=a[r][c],y=b[r][c];
      const xs=x?(x.color+'/'+x.type):'';
      const ys=y?(y.color+'/'+y.type):'';
      if(xs!==ys)return false;
    }
  }
  return st.currentTurn===s.currentTurn;
}
// round-97 (BUG-01): final safety net at the CALL site. If a book move is
//   somehow invalid for the live board, FALL THROUGH to the engine instead of
//   returning after a rejected executeMove() (the AI-stuck symptom).
function _bookMoveIsLegal(s,mv){
  try{
    if(!s||!mv?.from||!mv?.to)return false;
    const p=s.board[mv.from.row][mv.from.col];
    if(!p||p.color!==s.currentTurn)return false;
    const lm=legalMoves(s,{row:mv.from.row,col:mv.from.col});
    return lm.some(m=>m.row===mv.to.row&&m.col===mv.to.col&&(m.promotion||null)===(mv.promotion||null));
  }catch(e){
    // round-98 (Sonar #29): a malformed book move or a torn board must be
    //   treated as "not legal" so the caller falls through to the engine
    //   instead of propagating into the move dispatcher. Intentionally
    //   returning false; the warning keeps the swallow observable.
    console.warn('[ECO] book legality probe failed',e?.message?e.message:e);
    return false;
  }
}
function queryECOBookMove(s) {
  if(!s?.board)return null;
  // v1.2.4 round-100 (T-26): the standard-start guard now runs at EVERY
  //   ply, not only for the empty-history case. The old code checked
  //   _isStandardStartBoard only when moveHistory was EMPTY; from the
  //   second ply on the ECO lookup trusted the move coordinates alone, so
  //   a position the standard array never produced (FEN import, setup
  //   commit, Chess960) could be matched against a standard opening
  //   line. _isReachableFromStandardStart() replays the history from the
  //   canonical initial position and compares the result with the live
  //   position, so the book is only applied to a genuinely standard line.
  // v1.2.4 round-103 (T-15): the 10-half-move cap is checked FIRST. It used to
  //   run after _isReachableFromStandardStart(), which replays the WHOLE history
  //   (each makeMv() copies the accumulated history) only to return null anyway
  //   for every position past the cap — pure waste on the UI thread in long games.
  const hist = s.moveHistory || [];
  if (hist.length >= 10) return null;
  if(!_isReachableFromStandardStart(s))return null;
  _ensureEcoParsed();
  // Use multi-depth hash index for faster lookup
  if (!ecoHashMap) buildEcoHashMap();
  const candidates = [];
  let searchSet = ECO_OPENINGS;
  // Try deepest available index level for fastest narrowing
  if (hist.length >= 3 && ecoHashMap3) {
    const k3 = hist.slice(0, 3).map(h => h.from.row + ',' + h.from.col + ',' + h.to.row + ',' + h.to.col).join(',');
    const indexed = ecoHashMap3.get(k3);
    if (indexed) searchSet = indexed;
    else if (ecoHashMap2) {
      const k2 = hist.slice(0, 2).map(h => h.from.row + ',' + h.from.col + ',' + h.to.row + ',' + h.to.col).join(',');
      const idx2 = ecoHashMap2.get(k2);
      if (idx2) searchSet = idx2;
      // v1.0.3-p5 audit FIX: fall through to level-1 index when level-3 and
      // level-2 both miss. Previously this branch ended without checking
      // ecoHashMap, degrading to a full ECO_OPENINGS scan.
      else if (ecoHashMap) {
        const h0 = hist[0];
        const key1 = h0.from.row + ',' + h0.from.col + ',' + h0.to.row + ',' + h0.to.col;
        const idx1 = ecoHashMap.get(key1);
        if (idx1) searchSet = idx1;
      }
    }
  } else if (hist.length >= 2 && ecoHashMap2) {
    const k2 = hist.slice(0, 2).map(h => h.from.row + ',' + h.from.col + ',' + h.to.row + ',' + h.to.col).join(',');
    const indexed = ecoHashMap2.get(k2);
    if (indexed) searchSet = indexed;
  } else if (hist.length >= 1 && ecoHashMap) {
    const h0 = hist[0];
    const key = h0.from.row + ',' + h0.from.col + ',' + h0.to.row + ',' + h0.to.col;
    const indexed = ecoHashMap.get(key);
    if (indexed) searchSet = indexed;
  }
  for (const o of searchSet) {
    const mv = o.moves;
    if (mv.length < hist.length * 4 + 4) continue;
    let match = true;
    for (let i = 0; i < hist.length; i++) {
      const h = hist[i], j = i * 4;
      if (h.from.row !== mv[j] || h.from.col !== mv[j+1] || h.to.row !== mv[j+2] || h.to.col !== mv[j+3]) { match = false; break; }
    }
    if (match) {
      const stepOffset = hist.length * 4;
      const from = { row: mv[stepOffset], col: mv[stepOffset+1] };
      const to = { row: mv[stepOffset+2], col: mv[stepOffset+3] };
      const piece = s.board[from.row][from.col];
      // round-97 (BUG-01): never return a move the CURRENT side cannot play.
      if(!piece||piece.color!==s.currentTurn)continue;
      if(!_bookMoveIsLegal(s,{from,to}))continue;
      candidates.push({ from, to, piece, depth: mv.length / 4 });
    }
  }
  if (!candidates.length) return null;
  // Prefer longer/deeper book lines, with some randomness for variety
  candidates.sort((a, b) => b.depth - a.depth);
  const topN = candidates.slice(0, Math.min(5, candidates.length));
  return topN[secureRandomInt(topN.length)];
}

// ECO Opening Recommendation for player's turn (LRU cache using Map)
let _ecoRecCache=new Map();const _ECO_REC_CACHE_MAX=200;

// v1.2.4 round-103 (T-13): cross-module write accessors for the PGN-import
//   rollback manifest. round-100 (T-32) drove snapshot+restore from ONE
//   manifest, but its setters used bare cross-module assignment - SonarJS
//   S2703 reads that per-file as an implicit global. round-85/93 established
//   "single let + accessor" for cross-module writes; the manifest now follows
//   it. NO duplicate let is introduced: the declaration stays in this module
//   and only the write is re-routed.
function setEcoRecCache(v){_ecoRecCache=v;}
function getECORecommendation(s){
_ensureEcoParsed();
const hist=s.moveHistory||[];
if(!hist.length)return null;
const ck=hist.map(h=>''+h.from.row+h.from.col+h.to.row+h.to.col).join(',');
// v1.0.5 Round-6 Rev62 (2026.6.27) PERF: refresh LRU order on cache hit.
// Previously, a cache hit returned immediately without delete+re-insert,
// so frequently-accessed entries could be evicted before rarely-accessed
// ones. The tablebase cache (_tbCache) already has this fix applied.
if(_ecoRecCache.has(ck)){const v=_ecoRecCache.get(ck);_ecoRecCache.delete(ck);_ecoRecCache.set(ck,v);return v;}
if(_ecoRecCache.size>=_ECO_REC_CACHE_MAX){const firstKey=_ecoRecCache.keys().next().value;_ecoRecCache.delete(firstKey);}
if(!ecoHashMap)buildEcoHashMap();
// Find matching opening lines that have a next move for the player
const candidates=[];
let searchSet=ECO_OPENINGS;
if(hist.length>=1&&ecoHashMap){
const h0=hist[0];const key=h0.from.row+','+h0.from.col+','+h0.to.row+','+h0.to.col;
const indexed=ecoHashMap.get(key);if(indexed)searchSet=indexed;
}
for(const o of searchSet){
const mv=o.moves;if(mv.length<hist.length*4+4)continue;
let match=true;
for(let i=0;i<hist.length;i++){
const h=hist[i],j=i*4;
if(h.from.row!==mv[j]||h.from.col!==mv[j+1]||h.to.row!==mv[j+2]||h.to.col!==mv[j+3]){match=false;break;}
}
if(match){
const stepOffset=hist.length*4;
const from={row:mv[stepOffset],col:mv[stepOffset+1]};
const to={row:mv[stepOffset+2],col:mv[stepOffset+3]};
const piece=s.board[from.row][from.col];
if(piece?.color===playerColor){
// Lightweight material eval to pick best among multiple paths
let score=0;
const cap=s.board[to.row][to.col];
if(cap)score+=PV[cap.type]||0;
// Center control bonus
if((to.row===3||to.row===4)&&(to.col===3||to.col===4))score+=30;
// Development bonus for minor pieces
if(piece.type==='knight'||piece.type==='bishop')score+=15;
candidates.push({from,to,piece,name:o.id+' '+o.name,score,depth:mv.length/4});
}
}
}
if(!candidates.length){_ecoRecCache.set(ck,null);return null;}
candidates.sort((a,b)=>b.score-a.score);
const best=candidates[0];
// FIX: Detect pawn promotion for correct SAN notation (missing =Q suffix bug)
const isPromo=best.piece.type==='pawn'&&(best.to.row===0||best.to.row===7);
const promoMove=isPromo?{from:best.from,to:best.to,piece:best.piece,promotion:'queen'}:{from:best.from,to:best.to,piece:best.piece};
const notation=moveAlg(s,promoMove,makeMv(s,promoMove));
const result={notation,name:best.name};
_ecoRecCache.set(ck,result);
return result;
}

let _ecoComposing=false;let _ecoSearchFocused=false;let _ecoBlurTimer=0;let ecoSearchTimer=0;let ecoDisplayList=[];let ecoShowCount=30;function setEcoQuery(v){window.ecoSearchQuery=v;ecoShowCount=30;if(ecoSearchTimer){clearTimeout(ecoSearchTimer);}if(_ecoComposing){ecoSearchTimer=setTimeout(_ecoUpdateResults,300)}else{ecoSearchTimer=setTimeout(_ecoUpdateResults,80)}}function _ecoUpdateResults(){_ensureEcoParsed();if(!showNewGameDialog){return;}const listEl=document.querySelector('.op-list');if(!listEl){return;}const el=document.getElementById('ecoSearch');if(el){window.ecoSearchQuery=el.value;}const q=(window.ecoSearchQuery||'').trim().toUpperCase();let results=q?searchEco(q,window.ecoFamilyFilter):ECO_OPENINGS;const ff=window.ecoFamilyFilter;if(ff){results=results.filter(o=>o.family===ff);}ecoDisplayList=results.slice(0,ecoShowCount);let oh='<button class="op-btn'+(!dlgOpeningId?' act':'')+'" onclick="dlgOpeningId=null;window.ecoSearchQuery=\'\';window.ecoFamilyFilter=\'\';ecoShowCount=30;_ecoUpdateResults()"><div class="on">'+T('free_opening')+'</div><div class="os">'+T('from_start')+'</div></button>';for(const o of ecoDisplayList){const isOpen=o.moves&&o.moves.length>=4;oh+=`<button class="op-btn${dlgOpeningId===o.id+'|'+o.name?' act':''}" onclick="dlgOpeningId='${_escJs(o.id)}|${_escJs(o.name)}';ecoShowCount=30;_ecoUpdateResults()"><div class="on">${_esc(o.id)} ${_esc(o.name)}</div>${isOpen?'<div class="os">'+_esc(o.family)+'</div>':''}</button>`}listEl.innerHTML=oh;_ecoRestoreFocus()}function _ecoRestoreFocus(){if(!_ecoSearchFocused||_ecoBlurTimer){return;}const ae=document.activeElement;if(ae&&(ae.tagName==='BUTTON'||ae.tagName==='SELECT'||ae.tagName==='OPTION')){return;}const el=document.getElementById('ecoSearch');if(el&&document.activeElement!==el){el.focus();try{const len=el.value.length;el.setSelectionRange(len,len)}catch(e){/* v1.2.1 round-16: setSelectionRange may fail on hidden/disabled inputs — non-critical, user can still type. */console.warn('[ECO] setSelectionRange failed:',e?.message?e.message:e);}}}function _ecoDoSearch(){if(ecoSearchTimer){clearTimeout(ecoSearchTimer);}const el=document.getElementById('ecoSearch');if(el){window.ecoSearchQuery=el.value;_ecoComposing=false;if(_ecoBlurTimer){clearTimeout(_ecoBlurTimer);_ecoBlurTimer=0}}_ecoSearchFocused=true;_ecoUpdateResults()}


function posEmoji(ev){return evalPlayerEmoji(evalBucketForCp(ev));}

// v1.0.2 FIX: Black-to-move opening move record fix.
//
// When a new game starts with black to move (FEN with 'b' turn, setup mode with
// turn=black, ECO opening with odd move count, or PGN with [FEN "... b ..."]),
// moveRecords=[] is empty. When black's first move is later pushed by executeMove(),
// it lands in moveRecords[0] — which is the WHITE slot — causing black's first move
// to incorrectly appear in white's position in the move history and PGN export.
//
// Fix: At each of the 4 new-game entry points (startGame, _applyImportedFEN,
// exitSetup, importPGN), call this helper AFTER gameState is fully set up and
// BEFORE any move is executed. It prepends a `null` placeholder so that black's
// first move correctly lands in moveRecords[1] (the black slot).
//
// The `null` placeholder renders as "..." (PGN skip marker) in both the UI move
// history and the exported PGN string, correctly indicating that white conceded
// the move (a "give odds" or "black to move" scenario).
//
// The helper is idempotent and only acts on an empty moveRecords — once real
// moves have been pushed, calling it again is a no-op.
function _prependBlackToMovePlaceholder(){
  // Only act when (a) we have a gameState, (b) black is to move, and
  // (c) moveRecords is still empty (no moves executed yet).
  if(gameState?.currentTurn==='black' && moveRecords.length===0){
    moveRecords.push(null);
    // Also sync stateHistory[0].moveRecords so undoing past the first move
    // doesn't lose the placeholder. Without this, undoing all the way back
    // would restore moveRecords=[] — then the next move (black's) would
    // land in the white slot, reintroducing the original bug.
    if(stateHistory.length>0 && stateHistory[0].moveRecords
       && stateHistory[0].moveRecords.length===0){
      stateHistory[0].moveRecords=[null];
    }
  }
}

// ---- Exports ----
// v1.2.1 round-9: Two corrections:
//   1. Added `makeMv` — defined at line 1885, used by ai-bridge.js
//      (lines 1805/2399/2498/2521) and tablebase.js (lines 906/921), but
//      was missing from the export list. In source-module mode this would
//      cause a ReferenceError; in bundled mode build-chess.py strips the
//      `export {}` line so there was no production impact, but the list
//      was incomplete/misleading.
//   2. Removed `fenToState` — it is defined in tablebase.js (line 1729),
//      NOT in this file. It belongs in tablebase.js's export list (added
//      there in this round). The previous entry here was wrong.
// v1.2.3 round-18: Removed `generateFEN`/`uciToCoords`/`_esc` (defined in
//   ai-bridge.js and exported there) and `posDesc` (defined in ui.js and
//   exported there). Exporting symbols not declared in this module is a
//   link-time SyntaxError in source-module mode; bundled mode strips this
//   line so production was unaffected, but the list was misleading.
export {PV,OPP_COLOR,SQ_LIGHT,SQ_DARK,SQ_SEL,LBL_LIGHT,LBL_DARK,LBL_STROKE_LIGHT,LBL_STROKE_DARK,SYM,PN,PN_EN,PN_A11Y,PN_A11Y_EN,_KING_PIECE_STYLE,pieceName,a11yPieceName,a11ySqLabel,a11yTabFor,_a11yCurKey,_principlesHTML,KNIGHT_OFFSETS,DIR_ROOK,DIR_BISHOP,DIR_QUEEN,ELO_MATCH,getAI_LEVELS,CELL,REVIEW_CELL,zobrist,initBoard,attacked,initState,validateSetupPosition,cloneB,cloneS,sqAttackedFast,inCheck,pseudoMoves,legalMoves,allLegalMoves,hasLegalMoves,moveAlg,getCtrlMap,makeMv,makeMvInPlace,unmakeMv,gameStatus,isDeadPosition,winnerLacksMatingMaterial,posAlg,algPos,inB,pieceZobristIdx,computeHash,syncHash,_refreshStateAfterSetup,_recalcCellSize,getEffectiveAILevel,posEmoji,T,toggleLang,_lang,_i18n,_prependBlackToMovePlaceholder,_reattachActiveAnimations,_activeAnimEls,computeVisibleCastleMarks,computeVisibleEpMark};
