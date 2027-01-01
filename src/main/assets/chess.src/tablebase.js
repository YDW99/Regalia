// ===================== MODULE: tablebase =====================
// Syzygy endgame tablebase integration + PGN parser
// Depends on: game-logic (for generateFEN, uciToCoords, inB, legalMoves, moveAlg, etc.)
//
// Copyright (C) 2026 Regalia
//
// PGN parsing logic derived from DroidFish GameTree/PgnToken/PgnScanner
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

// ===================== TABLEBASE INTEGRATION =====================

// Copy FEN to clipboard
function copyFEN(){
const f=generateFEN(gameState);
safeCopyToClipboard(f,T('fen_copy_prefix')+f);
}
// Copy FEN of current review position to clipboard
function copyReviewFEN(){
  if(!reviewMode||!reviewStates||reviewStep<0||reviewStep>=reviewStates.length){showToast(T('no_valid_review'));return;}
  const f=generateFEN(reviewStates[reviewStep].state);
  safeCopyToClipboard(f,T('fen_copy_prefix')+f);
}
function importFEN(){
const f=prompt(T('paste_fen'));if(!f)return;
_applyImportedFEN(f);
}

// Apply imported FEN string — shared by all import paths
function _applyImportedFEN(fenStr){
const ns=fenToState(fenStr);
if(ns){
// v1.1.1 Phase 61: _resetGameUIState() now clears ALL per-game caches
//   centrally (including _reviewEvalCache, _ecoRecCache, _pvCache,
//   _pendingEngineSANs/_pendingEnginePVs, _multiPV*, reviewCritical,
//   _sfEval/_sfDepth/etc, _cachedOriginalPGN, playerWhite/playerBlack,
//   _setupFEN, _importedStartMoveNum, _needNewGameForEngine, _tbLoading,
//   _tbRetryCount, gameClocks, _redoStack, etc).
//   We call it FIRST, then set the FEN-import-specific values AFTER so
//   they survive the reset.
gameState=ns;_resetGameUIState();gameOverSoundPlayed=false;
// v1.2.3 round-20 (known-issue B): Chess960 auto-detection on direct FEN
//   import. Previously only importPGN did any variant detection (via the PGN
//   [Variant] tag), so a Chess960 FEN pasted/loaded directly was treated as
//   standard chess — standard castling movegen assumes king on e-file +
//   corner rooks, so castling broke, the engine never got UCI_Chess960, and
//   PGN round-trip lost the variant. Detection reuses _needsShredderFEN:
//   any surviving castling right whose designated rook/king sits on a
//   non-standard file implies a non-standard (Chess960) arrangement. The
//   else-branch also resets a stale Chess960 mode from a previous game
//   (previously the mode persisted across a standard FEN import).
const _fenIs960=(typeof _needsShredderFEN==='function')&&_needsShredderFEN(ns);
if(_fenIs960){
  if(typeof setChess960Mode==='function')setChess960Mode(true);
  if(typeof gameVariant!=='undefined')gameVariant='chess960';
  ns.chess960=true;
  // Try to derive the SP-ID from the WHITE back rank (meaningful only for a
  //   full starting arrangement; mid-game FENs simply yield no SP-ID).
  if(typeof gameSPID!=='undefined'){
    gameSPID=null;
    try{
      if(typeof backRankToSPID==='function'){
        const fenRows=fenStr.trim().split(/\s+/)[0].split('/');
        if(fenRows.length===8){
          const backRank=[];let _idx=0;
          for(const ch of fenRows[7]){
            if(ch>='1'&&ch<='8'){for(let k=0;k<Number.parseInt(ch,10);k++)backRank[_idx++]=null;}
            else{const t=ch.toLowerCase()==='r'?'rook':ch.toLowerCase()==='n'?'knight':ch.toLowerCase()==='b'?'bishop':ch.toLowerCase()==='q'?'queen':ch.toLowerCase()==='k'?'king':null;if(t)backRank[_idx++]=t;}
          }
          if(_idx===8){const _spid=backRankToSPID(backRank);if(_spid>=0){gameSPID=_spid;ns.spid=_spid;}}
        }
      }
    }catch(e){console.warn('[Import] SP-ID derivation failed:',e?.message?e.message:e);}
  }
}else{
  if(typeof setChess960Mode==='function')setChess960Mode(false);
  if(typeof gameVariant!=='undefined')gameVariant=null;
  if(typeof gameSPID!=='undefined')gameSPID=null;
}
// v1.1.1 Phase 61: Now set the FEN-import-specific values (after reset).
// _importedStartMoveNum: Track FEN's starting move number for correct display numbering.
if(typeof _importedStartMoveNum!=='undefined'){
  _importedStartMoveNum=(ns.fullMoveNumber&&ns.fullMoveNumber>0)?ns.fullMoveNumber:1;
}
// _setupFEN: set to the imported FEN so PGN export includes the [FEN] header
// v1.2.4 round-91 (P1-7): fenToState() trims internally, but _setupFEN
  //   is written verbatim into [FEN "..."] by _buildPGNString; a pasted FEN
  //   with trailing whitespace produced a non-conformant tag value.
  if(typeof _setSetupFEN==='function')_setSetupFEN(fenStr.trim());
// FEN import has no player names — leave playerWhite/playerBlack undefined
// (already nulled by _resetGameUIState).
_cachedStatus=null;_cachedStatusKey='';
_updateEvalDisplay();
reviewMode=false;setupMode=false;showNewGameDialog=false;
gameOver=null;_gameOverStatusKey=null;selectedSquare=null;legalMvs=[];legalSet=new Set();
lastMove=null;pendingPromotion=null;
_aiBarInfo='';_hintBarInfo='';
stateHistory=[];moveRecords=[];
hintText='';isHintLoading=false;
setupHistory=[];setupErrors=[];
_ecoEnabled=false; // FEN import — disable ECO recognition
  // v1.2.4 round-100 (T-26): the ECO gate is also published through the
  //   owner's setter, so the AI dispatcher (game-logic.js, via
  //   isEcoBookAllowed()) sees it too: after a FEN import the AI must not
  //   apply a standard ECO continuation to an arbitrary position.
  if(typeof setEcoEnabled==='function')setEcoEnabled(false);
reviewBaseState=cloneS(gameState);
// v1.0.2 FIX: Black-to-move opening move record fix.
// If the imported FEN has black to move, prepend null placeholder so the first
// real move (black's) lands in the black slot (moveRecords[1]), not the white slot.
_prependBlackToMovePlaceholder();
render();requestEngineEval();
if(gameState.currentTurn!==playerColor)doAIMove();
}else{showToast(T('fen_invalid'),3000)}
}

// PGN parser — robust implementation with DroidFish-compatible variation handling
// Parses a PGN string and replays the moves to build game state + moveRecords
// Architecture derived from DroidFish GameTree.parsePgn() / PgnScanner (GPL v3)
// Uses recursive-descent for variations, constraint-based SAN matching,
// and lazy validation — gracefully skipping invalid moves.
//
// Key enhancements vs earlier version:
//   - Escape line stripping (% at column 0)
//   - Non-breaking space handling (\u00a0)
//   - Proper recursive variation parsing (DroidFish-style)
//   - Robust header extraction (handles broken quotes)
//   - NAG + annotation suffix handling
//   - Better text normalization for maximum format compatibility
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
//   classes; round67-audit.md §T8). Isomorphic twin of stats.html's
//   _pgnFirstGameSplit — the two files share no bundle, so the algorithm is
//   necessarily duplicated and kept in shape-sync by V3-45 and the round-165
//   source-gate twin check (stats.html comment mirrors this link).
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
// v1.2.4 round-154 (B22/N37-N39/N49): the ONE line-ending normalizer. The text stage
//   and the file pre-check MUST split the same bytes — splitting the RAW text left
//   game 2 inside game 1's metadata (CR-only files), and a ';' comment never ended at
//   '\r', so the pre-check skipped the legal moves that followed it.
function _pgnNormalizeText(t){
  if(t.charCodeAt(0)===0xFEFF)t=t.substring(1);
  return t.replace(/\r\n/g,'\n').replace(/\r/g,'\n').replace(/\u00a0/g,' ');
}
// v1.2.4 round-158 (N13/N14/N45): one tag/comment-aware cleanup shared by the text stage and
//   the file pre-check: only real tag pairs are removed (';' / '{ }' comments stay verbatim)
//   and a trailing-backslash line continuation joins the next line.
function _pgnCleanMoveText(text){
  let _out='',_i=0;
  // v1.2.4 round-159 (N16/N17/N43): same tag syntax as _pgnHeaderTags / the splitter; 's' lets a
  //   backslash-newline continuation inside a quoted tag value still match as one tag.
  const _tagRe=/\[\s*[A-Za-z0-9_]+(?:\s*"(?:[^"\\]|\\.)*"\s*|\s+\S[^\[\]\n]*?)\]/sy;
  while(_i<text.length){
    const _c=text.charAt(_i);
    if(_c===';'){
      const _nl=text.indexOf('\n',_i);
      const _e=_nl<0?text.length:_nl;
      _out+=text.slice(_i,_e);_i=_e;continue;
    }
    if(_c==='{'){
      const _e=text.indexOf('}',_i+1);
      const _end=_e<0?text.length:_e+1;
      _out+=text.slice(_i,_end);_i=_end;continue;
    }
    if(_c==='['){
      _tagRe.lastIndex=_i;
      if(_tagRe.exec(text)){_i=_tagRe.lastIndex;continue;}
    }
    // v1.2.4 round-159 (N17/N43): join a continuation only OUTSIDE comments — doing it after the
    //   scan turned a ';' comment ending in '\' into one line that swallowed the next line's moves.
    if(_c==='\\'){
      let _j=_i+1;
      while(_j<text.length&&(text.charAt(_j)===' '||text.charAt(_j)==='\t'))_j++;
      if(text.charAt(_j)==='\n'){_out+=' ';_i=_j+1;continue;}
    }
    _out+=_c;_i++;
  }
  return _out;
}
// v1.2.4 round-154 (B22/N37-N39/N49): the first game's text, normalized and with the
//   PGN escape lines stripped — byte-identical to what _parsePGNText parses. The import
//   commit stage and the SAF pre-check read their metadata from HERE, so moves and
//   metadata always come from one split of one text.
function _pgnFirstGameText(text){
  return _pgnFirstGameSplit(_pgnNormalizeText(text))[0].replace(/^%.*$/gm,'');
}
// v1.2.4 round-156 (N01/N02/N18/N19): the ONLY metadata source. Reads real tag pairs
//   from the opening tag section and stops at the first body/comment-free movetext, so a
//   [White ...] / [FEN ...] / [Variant ...] inside a comment or movetext is never metadata.

// v1.2.4 round-166 (R-03): linear replacement for /(\d+\.+(?=[a-zA-Z]))/g —
//   inserts one space only when a digit run + dot run is followed by an ASCII
//   letter, with no regex backtracking on long adversarial input.
function _spaceAfterMoveNumDots(s){
  let out='',i=0,n=s.length;
  while(i<n){
    const c=s.charCodeAt(i);
    if(c>=48&&c<=57){
      let j=i+1;while(j<n&&s.charCodeAt(j)>=48&&s.charCodeAt(j)<=57)j++;
      let k=j;while(k<n&&s.charCodeAt(k)===46)k++;
      if(k>j&&k<n&&((s.charCodeAt(k)>=65&&s.charCodeAt(k)<=90)||(s.charCodeAt(k)>=97&&s.charCodeAt(k)<=122))){
        out+=s.slice(i,k)+' ';i=k;continue;
      }
      out+=s.slice(i,k);i=k;continue;
    }
    out+=s.charAt(i);i++;
  }
  return out;
}
// v1.2.4 round-167 (K33): linear replacement for the comment-pass /(\d+\.+)(?=[a-hKQRBNO])/gi
//   scan (quadratic on a long digit run). Same insertion rule — digit run + dot run followed by
//   a SAN-initial letter (a-h files plus the KQRBNO piece letters, either case) gets one space.
function _spaceAfterMoveNumDotsPgn(s){
  let out='',i=0,n=s.length;
  while(i<n){
    const c=s.charCodeAt(i);
    if(c>=48&&c<=57){
      let j=i+1;while(j<n&&s.charCodeAt(j)>=48&&s.charCodeAt(j)<=57)j++;
      let k=j;while(k<n&&s.charCodeAt(k)===46)k++;
      if(k>j&&k<n&&'abcdefghknqor'.indexOf(s.charAt(k).toLowerCase())>=0){
        out+=s.slice(i,k)+' ';i=k;continue;
      }
      out+=s.slice(i,k);i=k;continue;
    }
    out+=s.charAt(i);i++;
  }
  return out;
}
// v1.2.4 round-166 (R-04): unified linear tail-suffix splitter. Replaces the
//   chained /[!?]+$/ and /[+#]+$/ regex strips at every call site.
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
// v1.2.4 round-168 (B01): decode ONE PGN tag-value escape layer at the IMPORT
//   boundary (the mirror of normalizeTagValue's single escape layer on export).
//   normalizeTagValue no longer decodes, so a player-typed name such as A\\B is
//   stored and exported verbatim (escaped once) and re-imports as the same text.
function _pgnDecodeTagValue(v){
  return typeof v==='string'?v.replace(/\\(["\\])/g,'$1'):v;
}
function _pgnHeaderTags(text){
  // v1.2.4 round-166 (R-02): deterministic single-pass scanner equivalent to
  //   the old anchored regex
  //   /^\[\s*([A-Za-z0-9_]+)(?:\s*"((?:[^"\\]|\\.)*)"\s*|\s+(\S[^\[\]\n]*?))\s*\]/s
  //   v1.2.4 round-167 (N23): a quoted value may follow the name with no whitespace.
  //   (quoted escapes include a backslash+newline continuation, unquoted values
  //   keep the leading-quote/trailing-junk fallback, and the value stops before
  //   '[' / '\n' / ']').  Every branch advances monotonically, so malformed
  //   input cannot backtrack.
  const _tags={};
  let _i=0;
  const _n=text.length;
  while(_i<_n){
    const _c=text.charAt(_i);
    if(/\s/.test(_c)){_i++;continue;}
    if(_c==='{'){const _e=text.indexOf('}',_i+1);if(_e<0)break;_i=_e+1;continue;}
    if(_c===';'){const _e=text.indexOf('\n',_i+1);if(_e<0)break;_i=_e+1;continue;}
    if(_c!=='[')break;
    let _j=_i+1;
    while(_j<_n&&/\s/.test(text.charAt(_j)))_j++;
    const _ks=_j;
    while(_j<_n&&/[A-Za-z0-9_]/.test(text.charAt(_j)))_j++;
    if(_j===_ks||_j>=_n||(!/\s/.test(text.charAt(_j))&&text.charAt(_j)!=='"'))break;
    const _key=text.slice(_ks,_j).toLowerCase();
    while(_j<_n&&/\s/.test(text.charAt(_j)))_j++;
    if(_j>=_n)break;
    let _val=null,_next=-1,_matched=false;
    // Quoted branch: "((?:[^"\\]|\\.)*)"\s*\]  (s flag: \\. accepts any char incl. newline)
    if(text.charAt(_j)==='"'){
      let _k=_j+1,_v='',_closed=false;
      while(_k<_n){
        const _ch=text.charAt(_k);
        if(_ch==='\\'){
          if(_k+1<_n){_v+=_ch+text.charAt(_k+1);_k+=2;continue;}
          break;
        }
        if(_ch==='"'){_closed=true;_k++;break;}
        _v+=_ch;_k++;
      }
      if(_closed){
        let _k2=_k;
        while(_k2<_n&&/\s/.test(text.charAt(_k2)))_k2++;
        if(_k2<_n&&text.charAt(_k2)===']'){_val=_v;_next=_k2+1;_matched=true;}
      }
    }
    // Unquoted branch (also the alternation retry when the quoted tail fails):
    // (\S[^\[\]\n]*?)\s*\] — lazy value, then whitespace run (may span newlines),
    // then ']'. The first ']' from _j+1 is the only possible terminator; the
    // value is everything before the trailing whitespace run, rejected if it
    // contains '[' or '\n'.
    if(!_matched){
      const _end=text.indexOf(']',_j+1);
      if(_end>=0){
        let _trim=_end;
        while(_trim>_j&&/\s/.test(text.charAt(_trim-1)))_trim--;
        if(_trim>_j){
          const _v=text.slice(_j,_trim);
          // v1.2.4 round-166 (R-02 recheck): the old regex's leading \S may be
          //   '[', only subsequent characters exclude '[' — check _v.slice(1).
          if(_v.slice(1).indexOf('[')<0&&_v.indexOf('\n')<0){
            _val=_v.trim();_next=_end+1;_matched=true;
          }
        }
      }
    }
    if(!_matched)break;
    if(!Object.prototype.hasOwnProperty.call(_tags,_key))_tags[_key]=_val;
    _i=_next;
  }
  return _tags;
}
// v1.2.4 round-154 (N09-N12/N40-N42): the game's result is the REAL [Result "..."] tag
//   or the main-line result token — never text inside a { } comment, a ';' comment or a
//   variation. Matched on a comment/variation-free copy: the raw-text regex read
//   "1. e4 {analysis [Result "1-0"]} *" as a White win.
//   '*' / [Result "*"] yield null — an unfinished game has no terminal record.
function _pgnGameResult(text){
  // v1.2.4 round-158 (N42/N43): only a real header tag supplies Result; the body scan
  //   recognises just the main-line result token.
  const _hdrRes=_pgnHeaderTags(text).result;
  const _hdrM=typeof _hdrRes==='string'?/^(1-0|0-1|1\/2-1\/2)$/.exec(_hdrRes):null;
  let _out='',_i=0,_d=0,_tagResult=_hdrM?_hdrM[1]:null;
  // v1.2.4 round-186 (M-1): monotonic scan caches. Once a ']' or '\n' search from
  //   some index reaches EOF it can never succeed from a later index, and a quote
  //   scan that reaches EOF without a closed quote cannot close from a later tag
  //   either. Without these sentinels malformed input like 'e4 ' + '[A '.repeat(k)
  //   re-scanned the rest of the text at every '[' (quadratic; 4 MB ~31 s).
  //   Fixtures for this path MUST keep the space after '[A' — '[A' without it never
  //   enters this branch and is only the control case. Outputs stay byte-identical
  //   to the old scanner (round-186 differential corpus tests this).
  let _closePos=-1,_nlPos=-1,_quoteExhausted=false; // -1 unknown, -2 exhausted
  const _findClose=(from)=>{
    if(_closePos===-2)return -1;
    if(_closePos>=from)return _closePos;
    const p=text.indexOf(']',from);
    if(p<0){_closePos=-2;return -1;}
    _closePos=p;return p;
  };
  const _findNl=(from)=>{
    if(_nlPos===-2)return -1;
    if(_nlPos>=from)return _nlPos;
    const p=text.indexOf('\n',from);
    if(p<0){_nlPos=-2;return -1;}
    _nlPos=p;return p;
  };
  while(_i<text.length){
    const _c=text.charAt(_i);
    if(_c==='{'){const _e=text.indexOf('}',_i+1);_i=_e<0?text.length:_e+1;_out+=' ';}
    else if(_c===';'){const _n=text.indexOf('\n',_i);_i=_n<0?text.length:_n;_out+='\n';}
    else if(_c==='('){_d++;_i++;_out+=' ';}
    else if(_c===')'){_d=Math.max(0,_d-1);_i++;_out+=' ';}
    else if(_d===0&&_c==='['){
      // v1.2.4 round-155 (N28/N29): tags obey tag syntax — a '(' or '{' in a tag
      //   value is literal, not a variation/comment. Read tags before the body scan.
      let _j=_i+1;
      while(_j<text.length&&/\s/.test(text.charAt(_j)))_j++;
      const _ns=_j;
      while(_j<text.length&&/[A-Za-z0-9_]/.test(text.charAt(_j)))_j++;
      let _tagOk=false;
      if(_j>_ns&&_j<text.length&&(/\s/.test(text.charAt(_j))||text.charAt(_j)==='"')){
        while(_j<text.length&&/\s/.test(text.charAt(_j)))_j++;
        if(text.charAt(_j)==='"'){
          if(!_quoteExhausted){
            let _k=_j+1,_closed=false;
            while(_k<text.length){
              const _q=text.charAt(_k);
              if(_q==='\\'&&_k+1<text.length){_k+=2;continue;}
              if(_q==='"'){_closed=true;_k++;break;}
              _k++;
            }
            if(_closed){
              while(_k<text.length&&/\s/.test(text.charAt(_k)))_k++;
              if(text.charAt(_k)===']'){_j=_k+1;_tagOk=true;}
            }else{
              _quoteExhausted=true;
            }
          }
        }else{
          const _e=_findClose(_j);
          const _n=_findNl(_j);
          if(_e>=0&&(_n<0||_e<_n)){_j=_e+1;_tagOk=true;}
        }
        if(_tagOk){_i=_j;_out+=' ';continue;}
      }
      _out+=_c;_i++;
    }
    else{if(_d===0)_out+=_c;_i++;}
  }
  // v1.2.4 round-161 (N17): the movetext cleaner already accepts spaced terminators
  //   ("1 - 0", "0 - 1", "1/2 - 1/2"), so the result scanner must accept them too —
  //   a game without a [Result] tag replayed fine but its result was never recorded.
  //   The captured value is normalised to the canonical hyphen form.
  const _m=/(?:^|\s)(1-0|0-1|1\/2-1\/2|1\s+-\s+0|0\s+-\s+1|1\/2\s+-\s+1\/2)\s*$/.exec(_out);
  return _tagResult||(_m?_m[1].replace(/\s+/g,''):null);
}
// v1.2.4 round-112 (O-04): the PGN parse is split into two stages.
//   _parsePGNText  — the pure TEXT stage: game splitting, header stripping,
//     comment / [%eval] / [%csl] / [%cal] extraction, tokenizing and the RAV
//     tree. It touches no game state and needs no move generator, so it can
//     run inside a Web Worker (see _pgnWorkerSource).
//   _replayPGNText — the REPLAY stage: the SAN moves are applied with
//     _applySANMove to build the post-move states. Those states are live
//     game states, so the replay stays on the MAIN thread.
//   _parsePGN      — the composition of the two. It stays the single
//     synchronous entry point, so every existing caller keeps working.
//   The object _parsePGN returns has exactly the same shape as before the
//   split (moves/startFEN/variations/variant/extractedEvals/
//   extractedAnnotations/extractedComments); verifier/v13/o04-pgn-worker-
//   test.js pins that against the pre-O-04 baseline.
function _parsePGNText(pgnText){
  if(!pgnText||typeof pgnText!=='string')return null;
  // v1.2.4 round-112 (O-04): _warnings collects the diagnostics this stage
  //   would print. The stage runs inside a Web Worker, whose console is not
  //   the page console — the caller replays the collected messages on the
  //   main thread, so the user still sees the same text.
  const _warnings=[];
  // v1.2.4 round-112 (O-04): the multi-game notice is raised by the CALLER
  //   (showToast/T do not exist inside a worker). The flag carries the fact
  //   across the worker boundary.
  let _multiGame=false;
  // Remove BOM, normalize line endings (\r\n / \r → \n) and non-breaking spaces
  // (DroidFish treats \u00a0 as whitespace) — one shared normalizer, see
  // _pgnNormalizeText: the pre-check must split exactly these bytes.
  try{pgnText=_pgnNormalizeText(pgnText);}catch(e){return null;}

  // Handle multiple games: only parse the first game.
  // PGN files with multiple games have header blocks starting with [Event ...].
  // Split on a blank-line run followed by a header tag to isolate the first game.
  // v1.2.3 round-66 (F-23): hardened lookbehind form (the pre-round-49
  //   quadratic split form backtracked O(k²) — the round-49 stats.html fix
  //   had missed this fourth copy; a 300k-case fuzz proved the swap
  //   byte-identical, round66-audit.md).
  // v1.2.3 round-67 (T6, CodeRabbit r66-#2/#3): the lookbehind form was still
  //   NOT linear on spaces-only blank-line runs (see _pgnFirstGameSplit's
  //   header comment) — replaced by the single-pass line scanner above.
  //   Byte-identical results (differential fuzz, round67-audit.md §T8); the
  //   WebView lookbehind floor concern is gone with the regex.
  const gameBlocks=_pgnFirstGameSplit(pgnText);
  // v1.2.4 round-100 (T-28): strip the PGN escape lines AFTER the split.
  //   The split used to run on the already-stripped text, where every '%'
  //   line had been replaced by an EMPTY line — the leftover blank line
  //   then looked like a game separator and cut the tag section in half
  //   (a PGN whose escape line sat between two tags kept only the first
  //   tag and the import failed). Splitting first lets the scanner see the
  //   escape line itself and treat it as part of the header block.
  if(gameBlocks.length>1){
    // v1.2.4 round-86 (P0-27): tell the user that only the first game of a
    //   multi-game PGN is loaded. Previously the truncation was SILENT -- the
    //   user saw a "successful" import of a file whose remaining games had
    //   silently vanished.
    pgnText=gameBlocks[0];
    // v1.2.4 round-112 (O-04): the toast itself moved to the caller (the
    //   text stage may run in a worker, where showToast/T do not exist).
    _multiGame=true;
  }
  // v1.2.4 round-103 (T-08): strip the escape lines AFTER the first game has been
  //   selected. The strip used to run first and was then thrown away by
  //   pgnText=gameBlocks[0], which is the UNSTRIPPED first block — so in a
  //   multi-game PGN the FEN extraction below still read the "%" lines and
  //   startFEN could end up as an escape line's text. Single- and multi-game
  //   PGNs now get the same cleanup.
  //   Strip PGN escape lines: lines starting with '%' in column 0 (DroidFish PgnScanner)
  pgnText=pgnText.replace(/^%.*$/gm,'');

  // v1.2.4 round-156 (N01/N02/N18/N19): FEN and Variant come from the real tag pairs
  //   of the first game, never from a comment or movetext that happens to look like one.
  const _hdrTags=_pgnHeaderTags(pgnText);
  // v1.2.4 round-160 (N22): one normalized FEN value for the SAF pre-check and the replay —
  //   an untrimmed tag could pass the pre-check and then fail fenToState()'s length cap.
  let startFEN=_hdrTags.fen?(_hdrTags.fen.trim()||null):null;

  // v1.0.4 NEW: Extract Variant tag for Chess960 detection.
  //   [Variant "Chess960"]  → Fischer Random Chess
  //   [Variant "Fischerandom"] or [Variant "Fisher Random"] → also Chess960
  // When a Chess960 variant is detected, we set the global gameVariant flag
  // and call setChess960Mode(true) on the engine before the first AI move.
  let pgnVariant=null;
  const _varTag=_hdrTags.variant;
  if(_varTag){
    const v=_varTag.toLowerCase();
    if(v==='chess960'||v==='fischerandom'||v==='fischer random'||v==='frc'){
      pgnVariant='chess960';
    }
  }

  // v1.0.4 NEW: Extract SetUp tag (must be "1" if FEN is present, per spec)
  // We use this to validate the FEN/SetUp pairing, but don't reject malformed
  // PGNs that omit SetUp — auto-correct by treating the FEN as authoritative.
  // (Spec §10: "If the SetUp tag is set to "1", the FEN tag MUST be present.")
  // The inverse (FEN present but SetUp missing) is also auto-corrected silently.

  // Remove header tags — handle multi-line headers and various formats.
  // v1.0.9 PHASE 52 CRITICAL FIX: the previous regex /^\[[^\]]*\]/gm used
  //   line-start anchor `^` with the multiline flag. For SINGLE-LINE PGN
  //   files (where all tags + movetext are on one line with no \n between
  //   them), `^` only matches the START OF THE ENTIRE STRING once — so only
  //   the FIRST tag (e.g. [Event "..."]) was stripped, and the remaining
  //   tags ([Site "?"] [Date "..."] ...) leaked into movetext as invalid
  //   tokens. The tokenizer then skipped them all, hitting the 5-consecutive-
  //   skip safety limit and aborting the parse — manifesting as "PGN import
  //   fails, 0 moves parsed".
  //   Fix: use a regex that matches PGN header tag format specifically —
  //   `[TagName "value"]` or `[TagName value]` — where TagName starts with
  //   a letter. This avoids the `^` line-anchor issue (works for both
  //   single-line and multi-line PGN), and ALSO avoids stripping `[%csl ...]`
  //   / `[%cal ...]` / `[%eval ...]` / `[%emt ...]` inside brace comments
  //   (because `%` is not in `[A-Za-z]`).
  // v1.2.3 round-40: extended to also strip UNQUOTED tag values
  //   (`[WhiteElo 2400]`) — the quoted-value-only regex left such tags in the
  //   movetext, where the tokenizer choked on them. The alternation is still
  //   backtracking-safe: the quoted branch is unchanged (round-29 S8786) and
  //   the unquoted branch `\S[^\]\n]*?` cannot overlap with `\s+` ambiguously
  //   because the first char is non-space.
  // v1.2.4 round-158 (N13/N14/N45): shared tag/comment-aware cleanup + line continuations.
  let moveText=_pgnCleanMoveText(pgnText).trim();

  // v1.0.4 Rev24 NEW: Normalize "1.e4" → "1. e4" and "2...Nf6" → "2... Nf6"
  // BEFORE the eval-extraction loop, so each move is a separate token. Without
  // this, "1.e4" starts with '1' and the loop's /[a-hKQRBNBO]/ check skips it,
  // missing the eval attachment for that move.
  // v1.2.3 round-38 (SonarCloud S5869): removed duplicate 'B' in character
  //   class [a-hKQRBNBO] → [a-hKQRBNO]. The second 'B' was redundant (the
  //   first 'B' already matches white Bishop; with /i flag it also matches
  //   black bishop 'b'). 'O' is for castling notation (O-O / O-O-O).
  // v1.2.4 round-167 (K33): that letter set now lives in the linear scanner.
  moveText=_spaceAfterMoveNumDotsPgn(moveText);

  // v1.0.4 Rev24 NEW: Extract [%eval ...] tags from comments BEFORE stripping
  // them, so we can populate the review eval cache and skip engine analysis
  // for those positions. This implements the "instant recovery from PGN
  // comments" requirement.
  //
  // Format (Lichess convention):
  //   [%eval 0.35]    — 0.35 pawns (35 centipawns), White's perspective
  //   [%eval -1.5]    — -1.5 pawns (-150 cp)
  //   [%eval #5]      — mate in 5 for White
  //   [%eval #-3]     — mate in 3 for Black
  //   [%eval +M5]     — alternate mate notation (rare)
  //
  // Comments are attached to the move that FOLLOWS them in PGN. So a comment
  // like "1. e4 {[%eval 0.2]} e5 {[%eval 0.0]}" attaches the 0.2 eval to the
  // position AFTER e4 (reviewStep 1) and the 0.0 eval to the position AFTER
  // e5 (reviewStep 2). A comment BEFORE the first move attaches to the
  // starting position (reviewStep 0).
  //
  // We walk the movetext tracking "pending eval" — when we see a {[%eval X]},
  // we remember it; when we see the next move SAN, we attach the eval to the
  // post-move position (reviewStep = moveIdx + 1).
  const _extractedEvals=[]; // array of {reviewStep, eval, mate, ...}
  let _pendingEval=null;
  // v1.0.4 Round-5 Rev48 NEW: Extract [%csl ...] and [%cal ...] visual
  // annotation tags AND free-text comments from brace comments BEFORE
  // stripping them. This implements the user requirement: "all valid ()
  // variations and {} comments must be fully received".
  //
  // v1.0.5 Rev50 CRITICAL FIX — comment-to-move attachment:
  // The previous (Rev48) version attached each comment to the NEXT move
  // (treating comments as "pre-move" annotations). This was WRONG per the
  // PGN spec and caused the user-reported bug: "arrows belonging to White's
  // move were displayed on Black's position". In PGN, a comment `{...}`
  // appears AFTER the move it describes (post-move annotation). So:
  //   `1. e4 {[%cal Re4e8]} e5 {[%cal Ge5e1]}`
  //   - `{[%cal Re4e8]}` describes move e4 (moveIdx 0), NOT e5 (moveIdx 1)
  //   - `{[%cal Ge5e1]}` describes move e5 (moveIdx 1), NOT the next move
  // The fix: each comment is attached to the PRECEDING main-line move
  // (the last move seen before the comment). A comment BEFORE the first
  // move attaches to the starting position (moveIdx -1, which we store
  // separately and the display layer handles as "no move" / initial position).
  //
  // v1.0.5 Rev50 CRITICAL FIX — comment merging:
  // The previous version merged ALL pending comments (across different moves)
  // into a single payload. This caused comments from different moves to be
  // concatenated with " | ". The fix: comments are attached IMMEDIATELY when
  // seen (to the preceding move), and only comments that genuinely belong to
  // the SAME move (multiple consecutive `{...}` blocks with no move between
  // them) are merged with " | ". This preserves each comment's relative
  // position with respect to moves, so arrows correctly match their move.
  //
  // We extract three kinds of payload from each `{...}` block:
  //   1. [%csl ...] tags  → array of {color, square}
  //   2. [%cal ...] tags  → array of {color, from, to}
  //   3. Free-text comment (the body minus all [%xxx] tags, trimmed)
  //
  // Variation-internal comments (inside parentheses) are also captured:
  // they attach to the variation's owning main-line move (the last main-line
  // move seen before the variation started), with the comment body prefixed
  // by "[var]" so the display layer can show them inline. The visual
  // annotations from variation comments are MERGED with the main-line move's
  // own annotations (deduplicated by color+square / color+from+to).
  const _extractedAnnotations=[]; // array of {moveIdx, csl:[], cal:[]}
  const _extractedComments=[];    // array of {moveIdx, comment}
  // v1.0.5 Rev50: _lastMoveIdx tracks the index of the last main-line move
  // seen. -1 means "no move seen yet" (comment is pre-first-move → attaches
  // to starting position, stored as moveIdx -1).
  let _lastMoveIdx=-1;
  // v1.0.5 Rev50: per-move pending payload. When a comment is seen, it is
  // immediately attached to _lastMoveIdx. But if MULTIPLE consecutive
  // comments appear for the same move (no move between them), they merge.
  // We track _currentMoveCsl/_currentMoveCal/_currentMoveComment which
  // accumulate for the move at _lastMoveIdx. When a NEW move is seen,
  // we flush (finalize) the current per-move payload and start fresh.
  let _currentMoveCsl=[];         // [%csl] for the move at _lastMoveIdx
  let _currentMoveCal=[];         // [%cal] for the move at _lastMoveIdx
  let _currentMoveComment=null;   // free-text comment for the move at _lastMoveIdx
  let _currentMoveFlushed=true;   // true = no pending per-move payload
  // Walk character-by-character, identifying brace comments and SAN moves.
  // We use a simplified scan: find each `{` ... `}` block, extract any
  // [%eval ...] inside, then advance to the next SAN-like token.
  {
    let _moveCount=0; // main-line move count (will be set properly later)
    let _depth=0; // paren depth
    let _i=0;
    const _mt=moveText;
    // v1.0.5 Rev50: Helper to flush (finalize) the current per-move payload.
    // Called when a NEW move is seen (so the previous move's accumulated
    // comments are committed) or at end-of-loop (trailing comments).
    // If _currentMoveFlushed is true, there's nothing to flush (no comment
    // was seen since the last flush).
    function _flushCurrentMovePayload(){
      if(_currentMoveFlushed)return; // nothing pending
      if(_lastMoveIdx>=0){
        // Attach to the move at _lastMoveIdx
        if(_currentMoveCsl.length>0||_currentMoveCal.length>0){
          _extractedAnnotations.push({moveIdx:_lastMoveIdx,csl:_currentMoveCsl.slice(),cal:_currentMoveCal.slice()});
        }
        if(_currentMoveComment){
          _extractedComments.push({moveIdx:_lastMoveIdx,comment:_currentMoveComment});
        }
      }
      // else: comment before the first move — drop (no move to attach to;
      // the display layer has no "initial position annotation" concept).
      // Reset per-move accumulator
      _currentMoveCsl=[];
      _currentMoveCal=[];
      _currentMoveComment=null;
      _currentMoveFlushed=true;
    }
    let _nagBoundaryEnd=-1;
    while(_i<_mt.length){
      const _ch=_mt[_i];
      if(_ch==='{'){
        // Read to the FIRST '}' — the same boundary the comment-removing scan
        // below uses (round-145). Counting nested '{' here made this scan
        // swallow the move tokens up to a later '}' that the remover had
        // already taken as comment text, so [%eval]/[%csl]/[%cal] attached one
        // or more moves too far.
        // v1.0.4 Rev29: If we reach end-of-string without finding '}', this is
        // an UNCLOSED comment. We treat the rest as the comment body (so any
        // [%eval ...] inside is still extracted), then advance _i past the end
        // of the string to terminate the outer loop.
        let _j=_i+1,_body='';
        while(_j<_mt.length&&_mt[_j]!=='}'){_body+=_mt[_j];_j++;}
        // v1.0.9 PHASE 52 CRITICAL FIX: only extract position-specific
        //   annotations ([%eval]/[%csl]/[%cal]) from comments at _depth===0
        //   (main line). Comments inside variations (...) describe the
        //   variation's positions, NOT the main-line position. Previously,
        //   a comment inside a variation was parsed and its [%eval]/[%csl]/
        //   [%cal] tags accumulated into the pending per-move payload, which
        //   the NEXT main-line move would flush and attach to ITSELF —
        //   corrupting that main-line move's annotations with variation-
        //   internal data. This manifested as the review board showing wrong
        //   squares/arrows/evals for main-line moves that happened to follow
        //   a variation with annotations.
        //   Fix: skip [%eval]/[%csl]/[%cal] extraction when _depth>0; still
        //   extract free-text comments (with [var] prefix) so variation
        //   commentary remains visible in the move-list comment display.
        //   Still advance _i past the comment body either way.
        if(_depth===0){
        // Extract [%eval ...] from body
        const _em=_body.match(/\[%eval\s+([^\]]+)\]/i);
        if(_em){
          const _val=_em[1].trim();
          let _ev=null,_mate=null;
          if(_val.startsWith('#')){
            // Mate notation: #5, #-3
            const _mn=Number.parseInt(_val.substring(1),10);
            // v1.2.4 round-176 (B-20): #0 is not a mate — reject it instead of storing
            //   mate=0 with the -99999 sentinel (which later reads back as a Black win).
            if(!Number.isNaN(_mn)&&_mn!==0){
              _mate=_mn;
              _ev=_mn>0?99999:-99999;
            }
          }else if(/^[-+]?M\d+$/i.test(_val)){
            // Alternate mate notation: M5, -M3, +M5 (rare, some engines)
            const _sign=_val.startsWith('-')?-1:1;
            const _mn=Number.parseInt(_val.replace(/^[-+]*M/i,''),10);
            if(!Number.isNaN(_mn)&&_mn!==0){
              _mate=_sign*_mn;
              _ev=_sign>0?99999:-99999;
            }
          }else{
            // Centipawn / pawn value: 0.35, -1.5, +2.00
            const _pawns=Number.parseFloat(_val);
            if(!Number.isNaN(_pawns)){
              _ev=Math.round(_pawns*100);
              _mate=0;
            }
          }
          if(_ev!=null){
            _pendingEval={eval:_ev,mate:_mate||0,depth:0,wdlW:-1,wdlD:-1,wdlL:-1};
          }
        }
        // v1.0.5 Rev50: Extract [%csl ...] and [%cal ...] visual annotations
        // from the comment body. Multiple tags in the same comment are
        // concatenated. Tag format (Lichess/Chessbase standard):
        //   [%csl Gb4,Rc5]    — highlights b4 (Green), c5 (Red)
        //   [%cal Ge2e4,Rg1f3] — arrows e2→e4 (Green), g1→f3 (Red)
        // Color codes: G=Green, R=Red, B=Blue, Y=Yellow (case-sensitive).
        //
        // v1.0.5 Rev50: The extracted annotations accumulate into
        // _currentMoveCsl/_currentMoveCal (per-move, NOT global pending).
        // Multiple consecutive comments for the SAME move merge (because
        // _currentMoveFlushed is false after the first comment, and we keep
        // accumulating into the same arrays). A NEW move triggers a flush.
        {
          const _cslRe=/\[%csl\s+([^\]]+)\]/gi;
          let _cm;
          while((_cm=_cslRe.exec(_body))!==null){
            const _parts=_cm[1].split(',');
            for(const _p of _parts){
              const _pm=_p.trim().match(/^([GRBY])([a-h][1-8])$/);
              if(_pm){
                _currentMoveCsl.push({color:_pm[1],square:_pm[2]});
                _currentMoveFlushed=false;
              }
            }
          }
          const _calRe=/\[%cal\s+([^\]]+)\]/gi;
          while((_cm=_calRe.exec(_body))!==null){
            const _parts=_cm[1].split(',');
            for(const _p of _parts){
              const _pm=_p.trim().match(/^([GRBY])([a-h][1-8])([a-h][1-8])$/);
              if(_pm){
                _currentMoveCal.push({color:_pm[1],from:_pm[2],to:_pm[3]});
                _currentMoveFlushed=false;
              }
            }
          }
        }
        } // end if(_depth===0)
        // v1.0.5 Rev50: Extract free-text comment (body minus all [%xxx] tags).
        // Multiple consecutive comments for the SAME move merge with " | "
        // separator (only when _currentMoveFlushed is false, meaning a comment
        // was already seen for this move). Comments inside variations
        // (depth>0) get a "[var] " prefix so the user can distinguish them.
        // v1.0.9 PHASE 52: free-text comments are extracted at ALL depths
        // (including inside variations) so variation commentary remains
        // visible in the move-list comment display. Only the position-
        // specific [%eval]/[%csl]/[%cal] tags are depth-gated above.
        {
          let _ft=_body.replace(/\[%[a-zA-Z]+\s+[^\]]*\]/g,'').trim();
          // Also strip any leftover [CLK:...], [EMT:...] non-bracketed formats
          _ft=_ft.replace(/\[(?:CLK|EMT|CLOCK|TIME):[^\]]*\]/gi,'').trim();
          if(_ft){
            const _prefix=(_depth>0)?'[var] ':'';
            if(_currentMoveComment){
              _currentMoveComment+=' | '+_prefix+_ft;
            }else{
              _currentMoveComment=_prefix+_ft;
            }
            _currentMoveFlushed=false;
          }
        }
        _i=_j+1;
        continue;
      }
      if(_ch==='('){_depth++;_i++;continue;}
      if(_ch===')'){_depth=Math.max(0,_depth-1);_i++;continue;}
      // v1.2.4 round-152 (B06): semicolon comments run to end of line; skip them
      //   here so characters inside are not counted as pseudo move tokens.
      if(_ch===';'){const _nl=_mt.indexOf('\n',_i);_i=_nl<0?_mt.length:_nl;continue;}
      // Outside parens (depth 0): a non-whitespace token starting a move
      // v1.2.3 round-18 (bug fix): include '0' so digit-style castling
      //   (0-0 / 0-0-0) is counted as a move. Previously these tokens were
      //   skipped, so _moveCount lagged by one and ALL subsequent annotations
      //   ([%eval]/[%csl]/[%cal]/comments) attached to the wrong move.
      // v1.2.3 round-38 (SonarCloud S5869): removed duplicate 'B' (see line ~213).
      // round-197 (R197-02): a candidate token must START at a token boundary
      // (whitespace / bracket / ';' / '.' after a move number) so the inner '0' of
      // '10...+' is never mistaken for a '0-0' move — O(1) per char, no back-scan.
      // round-197b (PR#119 CR): a standalone NAG ($N) is a token boundary, and a move
      // may be glued directly after its digits ("$1e5"). Skip $ + digits and remember
      // the end offset so the following token counts as a move (matching main-line
      // parsePGN, which strips $N before tokenising).
      if(_depth===0&&_ch==='$'){
        let _nk=_i+1;
        while(_nk<_mt.length){const _nc=_mt.charCodeAt(_nk);if(_nc<48||_nc>57)break;_nk++;}
        if(_nk>_i+1){_nagBoundaryEnd=_nk;_i=_nk;continue;}
      }
      if(_depth===0&&/[a-hKQRBNOo0]/.test(_ch)&&(_i===0||_i===_nagBoundaryEnd||/[\s{}();.]/.test(_mt[_i-1]))){
        // Check if this looks like a SAN move (not a move number, result, etc.)
        let _j=_i;
        let _tok='';
        // v1.2.4 round-153 (O14): ';' starts a comment in PGN (no leading space needed),
        //   so it ENDS the token here — otherwise "e4; Nf3" becomes one "e4;" move plus a
        //   phantom Nf3, and every later [%eval] attaches one step too high.
        // round-197b: '$' also ends a SAN token ("e5$1" must not swallow the NAG).
        while(_j<_mt.length&&!/[\s{}();$]/.test(_mt[_j])){_tok+=_mt[_j];_j++;}
        // Skip move numbers (e.g., "1.", "2..."), results, NAGs and standalone suffix
        // tokens (same filter as main-line Phase 1: strip leading move number, then
        // /^[+!#?]+$/). '0-0' / '1...0-0' keep their '0-0' core and still count as moves.
        const _coreTok=_tok.replace(/^\d+\.+\s*/,'');
        const _isMoveNum=/^\d+\.+$/.test(_tok);
        const _isResult=/^(1-0|0-1|1\/2-1\/2|\*)$/.test(_tok);
        const _isNag=/^\$\d+$/.test(_tok);
        const _isEllipsis=/^\.+$/.test(_tok);
        const _isSuffixOnly=/^[+!#?]+$/.test(_coreTok);
        if(!_isMoveNum&&!_isResult&&!_isNag&&!_isEllipsis&&!_isSuffixOnly&&_coreTok.length>0){
          // v1.0.5 Rev50: This is a NEW main-line move. First, flush the
          // per-move payload accumulated for the PREVIOUS move (comments
          // that appeared after the previous move but before this one).
          _flushCurrentMovePayload();
          // Now advance _lastMoveIdx to this new move.
          _moveCount++;
          _lastMoveIdx=_moveCount-1;
          // Reset per-move accumulator for the new move (already done by
          // _flushCurrentMovePayload, but be explicit for clarity).
          _currentMoveCsl=[];
          _currentMoveCal=[];
          _currentMoveComment=null;
          _currentMoveFlushed=true;
          // Attach pending eval to the post-move position.
          // v1.0.7 PHASE 16 BUG FIX: [%eval] in a comment AFTER move N
          // describes the position AFTER move N (Lichess/PGN convention).
          // At this point _moveCount has JUST been incremented for the NEW
          // move we're about to process, so the PREVIOUS move's post-position
          // is reviewStep = _moveCount - 1. The old code used _moveCount
          // (off-by-one — attached to the wrong position, and in the trailing
          // case wrote to a key beyond reviewStates.length).
          // Trace for `1. e4 {[%eval 0.2]} e5`: e4 → _moveCount=1; {[%eval]}
          // sets _pendingEval; e5 → _moveCount=2, then attach. The eval
          // describes the post-e4 position = reviewStep 1 = _moveCount-1. ✓
          // Trace for a leading `{[%eval 0.5]} 1. e4`: _pendingEval set before
          // any move; e4 → _moveCount=1, attach at _moveCount-1=0 = initial
          // position. ✓ (This is the Phase 15 "step 0 cacheable" goal.)
          if(_pendingEval){
            _extractedEvals.push({reviewStep:_moveCount-1,eval:_pendingEval.eval,mate:_pendingEval.mate,depth:_pendingEval.depth,wdlW:_pendingEval.wdlW,wdlD:_pendingEval.wdlD,wdlL:_pendingEval.wdlL});
            _pendingEval=null;
          }
        }
        _i=_j;
        continue;
      }
      _i++;
    }
    // v1.0.5 Rev50: End-of-loop — flush any trailing per-move payload
    // (comments that appeared after the LAST move). This attaches them to
    // the last move (_lastMoveIdx), which is correct per PGN spec.
    _flushCurrentMovePayload();
    // Trailing pending eval (comment after the last move) attaches to the
    // position after the last move. _moveCount = number of moves seen, so
    // the post-last-move position is reviewStep = _moveCount.
    // v1.0.7 PHASE 16 BUG FIX: was _moveCount+1 (off-by-one — wrote to a key
    // beyond reviewStates.length, which is moveRecords.length = _moveCount;
    // valid reviewSteps are 0.._moveCount).
    if(_pendingEval&&_moveCount>=0){
      _extractedEvals.push({reviewStep:_moveCount,eval:_pendingEval.eval,mate:_pendingEval.mate,depth:_pendingEval.depth,wdlW:_pendingEval.wdlW,wdlD:_pendingEval.wdlD,wdlL:_pendingEval.wdlL});
    }
    // Also handle pending eval at the START (before any move) — attaches to
    // reviewStep 0 (the starting position).
    // The above loop already handles this: if _pendingEval is set before
    // the first move, it gets attached when the first move is seen.
    // If no move was seen at all, _pendingEval is lost (acceptable — a PGN
    // with only comments and no moves is malformed anyway).
  }

  // Remove comments (brace-style { ... }) — match innermost first for nesting.
  // v1.0.3-p9 audit: iteration cap prevents infinite loop on unmatched `{`.
  // v1.0.4 Rev29: After 10 iterations of innermost-first removal, if any `{`
  // remains, it's an UNCLOSED comment. We must remove it AND everything after
  // it (to end of string) — otherwise the unclosed brace's content gets
  // tokenized as bogus move tokens (e.g. "1. e4 {unclosed comment e5 2. Nf3"
  // was producing tokens "{unclosed", "comment", "e5", "2.", "Nf3" — all
  // rejected as invalid SAN, generating useless NULL placeholders).
  // v1.0.9 PHASE 52 CRITICAL FIX: replace brace comments with a SPACE, not
  //   empty string. The previous empty-string replacement caused moves
  //   adjacent to a `}` (with no whitespace separator) to be CONCATENATED
  //   into a single bogus token. Example from PGN 2Kbug.pgn:
  //     `1. e4{[%emt ...] ...}e5 {[%emt ...] ...} 2. Bd3`
  //   After brace stripping (old): `1. e4e5  2. Bd3`  ← "e4e5" is one token!
  //   The tokenizer rejected "e4e5" as invalid SAN, triggering the 5-skip
  //   cascade-failure path and aborting the parse.
  //   After brace stripping (fixed): `1. e4 e5  2. Bd3`  ← two valid tokens.
  //   The whitespace normalization at line ~490 collapses the double space.
  // v1.2.3 round-30 (perf): pre-check `includes('{')` to skip the loop
  //   entirely when there are no comments — most PGNs have no comments,
  //   and the previous code ran up to 10 regex passes (each O(n)) plus
  //   an `includes('{')` check per iteration even on comment-free input.
  // v1.2.4 round-145: ONE left-to-right scan decides the boundary by the FIRST delimiter
  //   met -- ';' runs to the end of the line, '{' runs to its matching '}'. The old
  //   brace-first passes matched a '{' inside a ';' comment with a '}' inside a LATER ';'
  //   comment and deleted the moves in between. An unclosed '{' in the body still
  //   truncates from it (Rev29), and a closed brace comment still becomes a SPACE.
  let _scan='';
  for(let _i=0;_i<moveText.length;){
    const _ch=moveText.charAt(_i);
    if(_ch===';'){
      const _nl=moveText.indexOf('\n',_i);
      _i=_nl<0?moveText.length:_nl;
    }else if(_ch==='{'){
      const _close=moveText.indexOf('}',_i+1);
      if(_close<0){
        // v1.2.4 round-112 (O-04): collected, not printed — see _warnings above. The caller
        //   replays it on the main thread, so the user-visible output is unchanged.
        _warnings.push('_parsePGN: unclosed brace comment detected — truncating movetext from first unclosed {');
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

  // Strip NAGs ($1, $2, etc.)
  let text=moveText.replace(/\$\d+/g,'');
  // Remove game terminators (comprehensive — handle edge cases like trailing spaces)
  text=text.replace(/\b1-0\b/g,'');
  text=text.replace(/\b0-1\b/g,'');
  text=text.replace(/\b1\/2-1\/2\b/g,'');
  text=text.replace(/\*/g,'');
  // Also strip result markers that may have spaces: "1 - 0", "0 - 1", "1/2 - 1/2"
  text=text.replace(/\b1\s+-\s+0\b/g,'');
  text=text.replace(/\b0\s+-\s+1\b/g,'');
  text=text.replace(/\b1\/2\s+-\s+1\/2\b/g,'');

  // Normalize whitespace: collapse multiple spaces/newlines into single space
  text=text.replace(/\s+/g,' ').trim();

  // Normalize: ensure space after move number dots (e.g. "1.e4" → "1. e4", "2...Nf6" → "2... Nf6")
  text=_spaceAfterMoveNumDots(text);
  // v1.0.3-p5 audit: removed a buggy regex here that added an extra dot to
  // move numbers (turned "1. e4" into "1.. e4"). The first regex above already
  // handles "1.e4" → "1. e4", and the next regex handles "1 e4" → "1. e4".
  // Handle move numbers without dots (e.g. "1 e4 e5 2 Nf3") — add a dot so the
  // move-number regex can detect them. Pattern: standalone number followed by a piece/pawn letter.
  // v1.0.5 Round-6 Rev62 (2026.6.27) FIX: add 'O' to character class. PGN move
  // numbers followed by castling "O-O" without a dot were not being normalized
  // to "1. O-O".
  text=text.replace(/(^|\s)(\d+)\s+(?=[a-hKQRBNOo])/g,'$1$2. ');
  // Strip any remaining standalone annotation symbols that survived earlier cleaning
  // Handle 1-5 character annotations (!, !!, !?, ?!, ??, !!!, etc.)
  text=text.replace(/\s[!?]{1,5}\s/g,' ');
  // Also strip annotations at start/end of text
  text=text.replace(/^[!?]{1,5}\s/g,'');
  text=text.replace(/\s[!?]{1,5}$/g,'');

  if(!text)return null;

  // Tokenize: split into tokens while preserving parentheses as separate tokens.
  // CRITICAL FIX: Pad parentheses with spaces BEFORE tokenizing, so "exd5)" becomes
  // "exd5 )" and the regex can properly split them. Without this, \S+ greedily
  // matches "exd5)" as a single token, causing the variation parser to miss the
  // closing ')' and silently drop all variations (root cause of PGN 🌿Line bug).
  text=text.replace(/\(/g,' ( ').replace(/\)/g,' ) ');
  const rawTokens=text.match(/\(|\)|\S+/g)||[];
  if(rawTokens.length===0)return null;

  // ---- Phase 1: Recursive variation tree parser (PGN RAV spec-compliant) ----
  // PGN spec §8.2.5: "An RAV is a sequence of movetext containing one or more
  // moves enclosed in parentheses... the alternate move sequence given by an
  // RAV is one that may be legally played by first unplaying the move that
  // appears immediately prior to the RAV. Because the RAV is a recursive
  // construct, it may be nested."
  //
  // First-principles design:
  //   - Each '(' opens a new variation frame, attached to the LAST move played
  //     in the PARENT context (either the main line or an enclosing variation).
  //   - Each frame tracks its OWN local move index, so a nested '(' attaches
  //     to the correct move within the parent variation (not the main line).
  //   - The result is a tree: root (main line) → variations → sub-variations.
  //   - Phase 2 flattens the tree into the Map<mainMoveIdx, VariationEntry[]>
  //     that importPGN consumes.
  //
  // Bug being fixed (v1.0.1): the previous flat varStack design used a single
  // moveIndexCounter (main-line only). When '(' appeared inside a variation,
  // the inner variation was attached to moveIndexCounter-1 (the main-line
  // move before the OUTER '('), NOT to the correct move within the parent
  // variation. This caused nested RAVs to be misplaced at the wrong main-line
  // move, and they appeared in reverse order before the outer variation.
  // Symptom: "🌿 variations incomplete" after PGN import.

  // Regex to identify move number tokens (e.g. "1.", "2...", "12.")
  const moveNumRe=/^\d+\.+$/;
  // Regex to strip leading move number from combined tokens (e.g. "1.e4" → "e4", "2...Nf3" → "Nf3")
  const moveNumPrefixRe=/^\d+\.+\s*/;
  // Regex to identify ellipsis-only tokens
  const ellipsisRe=/^\.\.\.+$/;
  // Tokens to skip (not chess moves)
  const skipTokens=new Set(['1-0','0-1','1/2-1/2','*']);
  // Regex to identify annotation suffixes (!, ?, !!, ??, !?, ?!, also triple like !!!)
  const annotRe=/[!?]+$/;

  // Tree node structure:
  //   { tokens: string[],          // cleaned SAN tokens of this variation (excluding sub-vars)
  //     subVars: SubVarRef[],      // sub-variations branching from moves in this variation
  //     localMoveIdx: number,      // current move count within this frame (for attach target)
  //     attachToMoveIdx: number,   // index in parent's tokens where this var branches (0..n)
  //     mainMoveIdx: number }      // main-line move index this var ultimately attaches to
  // SubVarRef: { tree: TreeNode, attachToMoveIdx: number, parentPrefix: string[] }
  //
  // For the root (main line), tokens = main-line moves, mainMoveIdx is N/A.
  // v1.2.4 round-192 (V-01): bounded RAV expansion. The budgets live INSIDE
  //   this function because _pgnWorkerSource() serializes it with
  //   Function#toString(). The stats page (text rendering only) can afford
  //   500000/2000000, but importPGN replays every variation token through the
  //   legal-move generator on the main thread, so the main parser uses the
  //   confirmed lower ceilings 20000 tokens / 200000 chars / depth 1000.
  const _RAV_DEPTH_BUDGET=1000;
  const _RAV_COPY_BUDGET=20000;
  const _RAV_CHAR_BUDGET=200000;
  let _ravOverBudget=false;
  const rootFrame={tokens:[],subVars:[],localMoveIdx:0,attachToMoveIdx:-1,mainMoveIdx:-1};
  const stack=[rootFrame];

  for(const token of rawTokens){
    if(token==='('){
      // Depth is counted in open frames; root is already on the stack.
      if(stack.length>_RAV_DEPTH_BUDGET){_ravOverBudget=true;break;}
      // Open a new variation frame, attached to the LAST move in the current frame.
      const parent=stack[stack.length-1];
      // PGN spec: RAV attaches to "the move that appears immediately prior to the RAV".
      // If parent has 0 moves yet (very rare: '(' at start), attach to index 0 by convention.
      const attachIdx=parent.localMoveIdx>0?parent.localMoveIdx-1:0;
      // The main-line move index this variation ultimately attaches to:
      // - For top-level vars: parent.attachToMoveIdx === -1 means parent IS main line,
      //   so mainMoveIdx = attachIdx (the main-line move before this '(').
      // - For nested vars: inherit parent's mainMoveIdx (sub-vars attach to the SAME
      //   main-line move as their parent variation, but branch off mid-variation).
      const mainIdx=(parent===rootFrame)?attachIdx:parent.mainMoveIdx;
      const newFrame={tokens:[],subVars:[],localMoveIdx:0,
                      attachToMoveIdx:attachIdx,mainMoveIdx:mainIdx};
      parent.subVars.push({tree:newFrame,attachToMoveIdx:attachIdx});
      stack.push(newFrame);
      continue;
    }
    if(token===')'){
      if(stack.length>1)stack.pop();
      continue;
    }
    // Skip non-move tokens at any depth
    if(moveNumRe.test(token)||ellipsisRe.test(token)||skipTokens.has(token))continue;
    // v1.2.5 round-194: a standalone suffix-only token ("+", "#", "+!?",
    // "!!!") is a SAN annotation, not a move. The pre-check (_pgnLooksParseable)
    // and the stats twin both drop it without consuming a ply; letting it
    // through here allocated a skipped placeholder and flipped the side to
    // move, corrupting every following move.
    if(/^[+!#?]+$/.test(token.replace(moveNumPrefixRe,'')))continue;
    // Strip move number prefix from combined tokens and annotation suffixes
    const clean=token.replace(moveNumPrefixRe,'').replace(annotRe,'');
    if(!clean)continue;
    // Add to current frame's tokens and increment local move index
    const frame=stack[stack.length-1];
    frame.tokens.push(clean);
    frame.localMoveIdx++;
  }

  // ---- Phase 2: Flatten the variation tree into Map<mainMoveIdx, VariationEntry[]> ----
  // Each VariationEntry = { sanTokens: string[] } where sanTokens includes the
  // parent variation's prefix moves up to (but not including) the branching move,
  // so the resulting token array can be replayed from the start position.
  //
  // Rationale: importPGN replays each variation's tokens from a known state
  // (either preMoveState or postMoveState of the main-line move). For nested
  // variations, the "branching state" is reached by replaying the parent
  // variation's moves up to the branching point. We embed that prefix directly
  // in the sanTokens so the existing Type A/B matching logic in importPGN
  // handles them uniformly.
  const variations=new Map();
  if(!_ravOverBudget&&rootFrame.subVars.length>0){
    let _copyBudget=_RAV_COPY_BUDGET;
    let _charBudget=_RAV_CHAR_BUDGET;
    const _work=[];
    // Push top-level variations in reverse so popping preserves original order.
    for(let _ri=rootFrame.subVars.length-1;_ri>=0;_ri--){
      _work.push({frame:rootFrame.subVars[_ri].tree,prefix:[],prefixChars:0});
    }
    while(_work.length>0&&!_ravOverBudget){
      const _it=_work.pop();
      const frame=_it.frame;
      const _toks=frame.tokens;
      const _n=_toks.length;
      // Per-frame token-length prefix sums make every cut O(1) instead of
      // repeatedly summing/slicing the same prefix (no nested quadratic cost).
      const _cp=new Array(_n+1);
      _cp[0]=0;
      for(let _ci=0;_ci<_n;_ci++)_cp[_ci+1]=_cp[_ci]+_toks[_ci].length;
      if(_n>0){
        _copyBudget-=(_it.prefix.length+_n);
        _charBudget-=(_it.prefixChars+_cp[_n]);
        if(_copyBudget<0||_charBudget<0){_ravOverBudget=true;break;}
        const combinedSanTokens=_it.prefix.concat(_toks);
        const mi=frame.mainMoveIdx;
        if(!variations.has(mi))variations.set(mi,[]);
        variations.get(mi).push({sanTokens:combinedSanTokens});
      }
      for(let _si=frame.subVars.length-1;_si>=0;_si--){
        const sv=frame.subVars[_si];
        let _cut=sv.attachToMoveIdx;
        if(!(_cut>0))_cut=0;
        if(_cut>_n)_cut=_n;
        _copyBudget-=(_it.prefix.length+_cut);
        _charBudget-=(_it.prefixChars+_cp[_cut]);
        if(_copyBudget<0||_charBudget<0){_ravOverBudget=true;break;}
        _work.push({frame:sv.tree,prefix:_it.prefix.concat(_toks.slice(0,_cut)),
                    prefixChars:_it.prefixChars+_cp[_cut]});
      }
    }
    // All-or-nothing: never replay a partial variation set.
    if(_ravOverBudget)variations.clear();
  }

  // ---- Phase 3: Rebuild clean main-line tokens ----
  // Walk rawTokens at depth 0 (outside all variations) and collect main-line SAN moves.
  let mainTokens=[];
  let inVar=0;
  for(const token of rawTokens){
    if(token==='('){inVar++;continue;}
    if(token===')'){inVar=Math.max(0,inVar-1);continue;}
    if(inVar>0)continue;
    if(moveNumRe.test(token)||ellipsisRe.test(token)||skipTokens.has(token))continue;
    // v1.2.5 round-194: standalone suffix-only tokens are annotations, not moves
    // (see the Phase 1 note above).
    if(/^[+!#?]+$/.test(token.replace(moveNumPrefixRe,'')))continue;
    // Strip leading move number prefix from combined tokens (e.g. "1.e4" → "e4")
    // and strip annotation suffixes from main-line tokens
    const clean=token.replace(moveNumPrefixRe,'').replace(annotRe,'');
    if(clean)mainTokens.push(clean);
  }

  if(mainTokens.length===0)return null;

  if(_ravOverBudget){
    _warnings.push('_parsePGN: RAV budget exceeded — variations omitted, main line kept');
  }
  // v1.2.4 round-192 (V-01): overBudget is a TEXT-stage fact consumed by the
  //   main thread's notification glue; _replayPGNText intentionally does not
  //   forward it, so _parsePGN's public result shape stays unchanged.
  // v1.2.4 round-112 (O-04): the TEXT stage ends here. Everything above is
  //   pure string processing — it touches no game state and needs no move
  //   generator — so it can run inside a Web Worker. The SAN replay below
  //   produces the post-move states that importPGN stores, so it stays on
  //   the main thread.
  return{startFEN,variant:pgnVariant,mainTokens,variations,
         overBudget:_ravOverBudget,
         extractedEvals:_extractedEvals,
         extractedAnnotations:_extractedAnnotations,
         extractedComments:_extractedComments,
         multiGame:_multiGame,warnings:_warnings,
         headerTags:_hdrTags,gameResult:_pgnGameResult(pgnText)};
}

// v1.2.4 round-112 (O-04): Phase 4 — replay the main-line SAN moves and
//   build the post-move states. Split out of _parsePGN so the text stage
//   above can run in a worker while the replay stays on the main thread
//   (the states it produces are live game states).
//   The returned object has exactly the same shape as the pre-O-04
//   _parsePGN result.
function _replayPGNText(_text){
  const startFEN=_text.startFEN;
  const mainTokens=_text.mainTokens;
  const variations=_text.variations;
  // ---- Phase 4: Replay main-line moves using _applySANMove ----
  let state=startFEN?fenToState(startFEN):initState();
  if(!state)return null;

  const moves=[]; // array of { notation, move, state (post-move), mainTokenIdx, skipped?:true }

  // v1.0.1 FIX: Track the original mainToken index for each valid move.
  // If a main-line token fails to parse (rare but possible with malformed PGN),
  // it's skipped in `moves` but its index is still used as a key in the
  // `variations` Map. Without this tracking, variations attached to moves
  // AFTER the invalid token would be looked up at the wrong index and silently
  // dropped — manifesting as "incomplete variations" after PGN import.
  //
  // v1.0.3 patch FIX (cascade-failure): when a token fails to parse, we now
  // (1) push a "skipped" placeholder entry so moveRecords indices stay aligned
  // with PGN move numbers (the display layer renders these as a dimmed "—"
  // marker, similar to the null black-to-move placeholder);
  // (2) ADVANCE the side-to-move (and fullMoveNumber if black was to move) so
  // subsequent tokens have a chance to parse.
  // Previously, a single invalid token would leave the side-to-move unchanged,
  // causing EVERY subsequent token to also fail (because it'd be the wrong
  // side's move) — manifesting as "only the first N moves import, the rest
  // are silently dropped". With this fix, a malformed PGN (e.g., one illegal
  // move) imports all the OTHER moves correctly, with a single "—" marker
  // where the illegal move was.
  let _consecutiveSkips=0;
  for(let ti=0;ti<mainTokens.length;ti++){
    const token=mainTokens[ti];
    const result=_applySANMove(state,token);
    if(!result){
      // Could not parse — skip this token (DroidFish-style lazy validation).
      // v1.0.3 patch: advance the side-to-move so subsequent tokens (which
      // belong to the OTHER side per PGN alternation) have a chance to
      // parse. Without this advance, a single bad token derails the entire
      // rest of the game. Also bump fullMoveNumber when black was to move,
      // so move-number display stays in sync with PGN move numbers.
      console.warn('_parsePGN: skipping invalid main-line token at index',ti,':',token);
      // Push a "skipped" placeholder so moveRecords indices stay aligned
      // with PGN move numbers. The display layer renders this as a dimmed
      // "—" marker, making it clear to the user that this specific move
      // failed to parse (rather than silently dropping it and shifting
      // all subsequent move numbers).
      moves.push({notation:null,move:null,state:state,mainTokenIdx:ti,skipped:true,skippedSAN:token});
      if(state.currentTurn==='black'){
        state.fullMoveNumber=(state.fullMoveNumber||1)+1;
      }
      state.currentTurn=state.currentTurn==='white'?'black':'white';
      _consecutiveSkips++;
      // v1.1.0 Phase 54: Increased cascade limit from 5 to 15 (proportional to
      //   token count). 5 was too aggressive for localized PGN corruption
      //   (e.g., OCR errors in moves 40-44 of an 80-move game) — moves 45+
      //   were silently dropped. With 15, localized glitches are skipped but
      //   truly hopeless PGNs still abort. The threshold scales with game
      //   length: Math.max(15, mainTokens.length * 0.1).
      const _skipLimit=_pgnSkipLimit(mainTokens.length);
      if(_consecutiveSkips>=_skipLimit){
        console.warn('_parsePGN: '+_skipLimit+' consecutive invalid tokens — stopping parse');
        break;
      }
      continue;
    }
    _consecutiveSkips=0;
    result.mainTokenIdx=ti;
    moves.push(result);
    state=result.state;
  }

  // v1.2.4 round-161 (N18): a game consisting ONLY of skipped placeholders carries no
  //   playable move — "1. e5 *" used to pass this length check and replace the current
  //   game with a board that had no real move, then report success. Require at least one
  //   replayed (non-skipped) move; otherwise the import is refused as invalid PGN and the
  //   current game is kept.
  if(moves.length===0||!moves.some(function(m){return m&&!m.skipped&&m.move;}))return null;
  // v1.0.4 Round-5 Rev48: also return the extracted visual annotations and
  // free-text comments so importPGN can populate the visual annotations cache
  // and mr.comment field — preserving all {} comment information.
  return{moves,startFEN,variations,variant:_text.variant,
         extractedEvals:_text.extractedEvals,
         extractedAnnotations:_text.extractedAnnotations,
         extractedComments:_text.extractedComments};
}

// v1.2.4 round-112 (O-04): the synchronous entry point — text stage + replay.
//   The multi-game notice and the collected diagnostics are raised HERE, on
//   the main thread, in the same order as before the split: the notice
//   first, then the warnings.
function _parsePGN(pgnText){
  const _text=_parsePGNText(pgnText);
  if(!_text)return null;
  _pgnNotifyMultiGame(_text.multiGame);
  _pgnNotifyRavOverBudget(_text.overBudget);
  _pgnLogParseWarnings(_text.warnings);
  return _replayPGNText(_text);
}

// Apply a single SAN move to a game state, returning the new state + notation + move
// Returns null if the move is invalid.
// Uses DroidFish-style constraint-based SAN matching (TextIO.stringToMove):
//   1. Parse piece type, disambiguation file/rank, destination, promotion from SAN
//   2. Match against all legal moves using those constraints
//   3. If multiple candidates remain, try requiring capture if 'x' present
//   4. If still ambiguous, try all legal moves and match by moveAlg output
function _applySANMove(state,san){
  if(!state||!san||typeof san!=='string')return null;
  // Strip leading move number prefix if present (e.g. "1.e4" → "e4", "2...Nf3" → "Nf3")
  san=san.replace(/^\d+\.+\s*/,'');
  // Clean up the SAN notation: strip check/mate/annotation suffixes
  const _sp=_splitSanSuffix(san);
  let cleanSAN=_sp.core;
  if(!cleanSAN)return null;

  // Castling — support multiple common notations (O-O, 0-0, o-o, etc.)
  // v1.0.6: Chess960-aware — find the king's ACTUAL column instead of
  // hardcoding col 4 (e1). In Chess960, the king can start on any column
  // b1-g1. The king always castles to col 6 (kingside) or col 2 (queenside).
  const upperSAN=cleanSAN.toUpperCase();
  if(upperSAN==='O-O'||cleanSAN==='0-0'){
    const row=state.currentTurn==='white'?7:0;
    let kingCol=4; // default: standard chess
    for(let c=0;c<8;c++){const p=state.board[row][c];if(p?.type==='king'&&p.color===state.currentTurn){kingCol=c;break;}}
    const kingFrom={row,col:kingCol};
    const kingTo={row,col:6};
    const move=_findLegalMove(state,kingFrom,kingTo,'king');
    if(move)return _executeAndRecord(state,move,'O-O');
    return null;
  }
  if(upperSAN==='O-O-O'||cleanSAN==='0-0-0'){
    const row=state.currentTurn==='white'?7:0;
    let kingCol=4; // default: standard chess
    for(let c=0;c<8;c++){const p=state.board[row][c];if(p?.type==='king'&&p.color===state.currentTurn){kingCol=c;break;}}
    const kingFrom={row,col:kingCol};
    const kingTo={row,col:2};
    const move=_findLegalMove(state,kingFrom,kingTo,'king');
    if(move)return _executeAndRecord(state,move,'O-O-O');
    return null;
  }

  // Parse SAN: [Piece][disambiguation][x][destination][=Promotion]
  // Piece: K, Q, R, B, N (absent for pawn)
  let idx=0;
  let pieceType='pawn';
  if(cleanSAN[0]==='K'){pieceType='king';idx=1;}
  else if(cleanSAN[0]==='Q'){pieceType='queen';idx=1;}
  else if(cleanSAN[0]==='R'){pieceType='rook';idx=1;}
  else if(cleanSAN[0]==='B'){pieceType='bishop';idx=1;}
  else if(cleanSAN[0]==='N'){pieceType='knight';idx=1;}

  // Check for promotion at the end
  let promotion=null;
  const promoMatch=cleanSAN.match(/=([QRBN])/i);
  if(promoMatch){
    const promoChar=promoMatch[1].toUpperCase();
    promotion=promoChar==='Q'?'queen':promoChar==='R'?'rook':promoChar==='B'?'bishop':'knight';
    cleanSAN=cleanSAN.replace(/=[QRBN]/i,'');
  }
  // Also handle pawn promotion without = sign (e.g. e8Q instead of e8=Q)
  if(pieceType==='pawn'&&cleanSAN.length>=3){
    const lastChar=cleanSAN[cleanSAN.length-1];
    if(lastChar==='Q'||lastChar==='R'||lastChar==='B'||lastChar==='N'){
      promotion=lastChar==='Q'?'queen':lastChar==='R'?'rook':lastChar==='B'?'bishop':'knight';
      cleanSAN=cleanSAN.slice(0,-1);
    }
  }

  // Destination square is always the last two characters
  if(cleanSAN.length<2)return null;
  const destStr=cleanSAN.slice(-2);
  if(!destStr||typeof destStr!=='string'||destStr.length<2)return null;
  let destCol,destRow;
  try{
    destCol=destStr.charCodeAt(0)-97;
    destRow=8-Number.parseInt(destStr[1],10);
  }catch(e){return null;}
  if(destCol<0||destCol>7||destRow<0||destRow>7||Number.isNaN(destRow))return null;

  // Disambiguation: everything between piece letter and destination
  let disambig=cleanSAN.slice(idx,-2);
  // Remove capture markers ('x' and ':' — colon capture notation is rare but valid)
  disambig=disambig.replace(/[x:]/g,'');

  let disambigFile=-1,disambigRank=-1;
  for(const ch of disambig){
    if(ch>='a'&&ch<='h')disambigFile=ch.charCodeAt(0)-97;
    else if(ch>='1'&&ch<='8')disambigRank=8-Number.parseInt(ch,10);
  }

  // Determine if capture was indicated in original SAN
  const hasCapture=san.includes('x')||san.includes(':');

  // Handle pawn capture disambiguation without 'x' (e.g. "ed5" — pawn on e-file takes on d5).
  // When pieceType is pawn, disambigFile is set, and no capture marker was present,
  // treat the file letter as the originating file for a capture move.
  const isPawnCaptureNoX=pieceType==='pawn'&&disambigFile>=0&&!hasCapture;

  // Find all legal moves for this piece type to the destination (constraint-based matching)
  const allMoves=allLegalMoves(state);
  let candidates=allMoves.filter(m=>{
    const piece=state.board[m.from.row][m.from.col];
    if(!piece||piece.type!==pieceType||piece.color!==state.currentTurn)return false;
    if(m.to.row!==destRow||m.to.col!==destCol)return false;
    if(disambigFile>=0&&m.from.col!==disambigFile)return false;
    if(disambigRank>=0&&m.from.row!==disambigRank)return false;
    if(promotion&&m.promotion!==promotion)return false;
    if(!promotion&&m.promotion&&pieceType==='pawn')return false; // non-promotion pawn move
    return true;
  });

  // DroidFish-style: if multiple candidates, try requiring capture
  if(candidates.length>1&&hasCapture){
    const capCandidates=candidates.filter(m=>{
      return !!state.board[m.to.row][m.to.col]||
        (pieceType==='pawn'&&state.enPassantTarget&&m.to.row===state.enPassantTarget.row&&m.to.col===state.enPassantTarget.col);
    });
    if(capCandidates.length===1)candidates=capCandidates;
  }

  // Pawn capture without 'x': if we have multiple pawn candidates and disambigFile is set,
  // prefer capture moves (piece on destination or en passant)
  if(candidates.length>1&&isPawnCaptureNoX){
    const capCandidates=candidates.filter(m=>{
      return !!state.board[m.to.row][m.to.col]||
        (state.enPassantTarget&&m.to.row===state.enPassantTarget.row&&m.to.col===state.enPassantTarget.col);
    });
    if(capCandidates.length===1)candidates=capCandidates;
  }

  // If still ambiguous, try matching by moveAlg output (DroidFish-style fallback)
  if(candidates.length>1){
    const sanClean=san.replace(/[+#!?]+$/,'');
    for(const m of candidates){
      try{
        const preState=state;
        const postState=makeMv(preState,m);
        const alg=moveAlg(preState,m,postState);
        if(alg===sanClean||alg.replace(/[+#!?]+$/,'')===sanClean){
          return _executeAndRecord(state,m,alg);
        }
      }catch(e){console.warn('[Tablebase]',e?.message?e.message:e);}
    }
  }

  if(candidates.length!==1)return null; // Ambiguous or no match

  const move=candidates[0];
  // Build proper notation using moveAlg (ensures correct disambiguation)
  try{
    const preState=state;
    const postState=makeMv(preState,move);
    const notation=moveAlg(preState,move,postState);
    return _executeAndRecord(state,move,notation);
  }catch(e){
    return _executeAndRecord(state,move,san);
  }
}

function _findLegalMove(state,from,to,pieceType){
  const allMoves=allLegalMoves(state);
  const _matches=m=>{
    const piece=state.board[m.from.row][m.from.col];
    return piece?.type===pieceType&&piece.color===state.currentTurn&&
           m.from.row===from.row&&m.from.col===from.col&&
           m.to.row===to.row&&m.to.col===to.col;
  };
  // v1.2.3 round-49 (F1): this helper is only called from the O-O / O-O-O
  //   branches of _applySANMove, so when BOTH a plain king move and a
  //   castling move reach the same destination (Chess960 short castle, e.g.
  //   SP-ID 12 king f1→g1), the candidate carrying the explicit castle flag
  //   (set by pseudoMoves) MUST win. pseudoMoves pushes the king's 8
  //   directional moves before the castling candidates, so an unfiltered
  //   .find() would pick the plain king move and leave the rook behind —
  //   corrupting every subsequent SAN parsed on that board.
  // v1.2.4 round-156 (N16/N17): a plain king step to g1/c1 is NOT O-O/O-O-O;
  //   never fall back to a move without the castling flag.
  return allMoves.find(m=>_matches(m)&&m.to.castle)||null;
}

function _executeAndRecord(state,move,notation){
  // Defensive: validate move object before proceeding
  if(!move||!move.from||!move.to||typeof move.from.row!=='number'||typeof move.from.col!=='number'||typeof move.to.row!=='number'||typeof move.to.col!=='number')return null;
  makeMvInPlace(state,move);
  // makeMvInPlace mutates state in place and returns undo info, NOT the post-move state.
  // After the call, 'state' IS the post-move state.
  // Determine check status using the mutated post-move state
  // After makeMvInPlace, currentTurn has already switched to the opponent's turn
  const oppColor=state.currentTurn; // side to move next (might be in check)
  const oppKing=oppColor==='white'?state.wk:state.bk;
  const isCheck=oppKing?inCheck(state.board,oppColor,oppKing):false;
  // Add check/mate symbols to notation if not already present
  if(!notation.includes('+')&&!notation.includes('#')){
    if(isCheck){
      if(!hasLegalMoves(state))notation+='#';
      else notation+='+';
    }
  }
  return{state,notation,move,time:null};
}

// ============================================================================
// PGN-IMPORT ROLLBACK MANIFEST (v1.2.4 round-100, T-32 / T-27)
// ============================================================================
// v1.2.4 round-100 (T-32): the rollback used to consist of TWO hand-kept
//   lists — the snapshot literal inside importPGN() and the restore block
//   in its catch{} — that had already drifted apart: the restore list was
//   missing a dozen-plus fields that the import mutates or that
//   _resetGameUIState() wipes (_cachedOriginalPGN, _visualAnnotationsCache,
//   reviewStates, reviewCritical, gameClocks, the Chess960 identity, ...).
//   A field that is snapshotted but not restored leaves a "hybrid" game:
//   part of the pre-import state, part of the imported one.
//
//   BOTH sides are now generated from THIS ONE manifest, so a field can no
//   longer be snapshotted without being restored (and vice versa).
//
//   Entry shape: [ name, default, getter, setter ]
//     name    — the manifest key (also the _prevImport property name)
//     default — value used when the getter throws (name not declared in
//               this scope, e.g. per-file source-module analysis)
//     getter  — reads the CURRENT value into the snapshot
//     setter  — writes the SNAPSHOT value back (rollback runs
//               CLEAR-FIRST / RESTORE-SECOND: _resetGameUIState() is called
//               BEFORE the setters run, because the reset wipes several of
//               these fields itself)
//
// v1.2.4 round-100 (T-27): gameVariant / gameSPID / the engine's
//   UCI_Chess960 flag were missing from BOTH lists. The import could leave
//   gameVariant==='chess960' (so the exported PGN kept a
//   "[Variant \"Chess960\"]" tag) while the rest of the state was rolled
//   back to a STANDARD game — i.e. the rollback produced a game that
//   claimed to be Chess960 but was not. The engine-side UCI_Chess960 flag
//   is engine state, so restoring it means RE-ISSUING the option through
//   the setChess960Mode() accessor (chess960.js owns the binding).
// v1.2.4 round-100 (T-27): the PRE-IMPORT Chess960 identity.
//   importPGN() switches gameVariant / gameSPID / the engine's UCI_Chess960
//   flag over to the IMPORTED game BEFORE the rollback snapshot is taken —
//   the variant block MUST run before the replay (see the round-49 F1 note:
//   _applySANMove / legalMoves have to run under the imported game's
//   variant mode). A plain manifest getter would therefore snapshot the
//   ALREADY-CLOBBERED values, and a failed import would roll the variant
//   back to "not Chess960" instead of to the pre-import identity.
//   These holders capture the identity as it was BEFORE the import, so the
//   manifest's getters can read the real pre-import values.
let _preImportGameVariant=null;
let _preImportGameSPID=null;
let _preImportChess960Mode=false;
// v1.2.4 round-103 (T-06): the ORIGINAL game's review evals, captured BEFORE
//   importPGN clears the cache. _reviewEvalCache is cleared by the explicit
//   clear below AND again by _resetGameUIState(), and the manifest never
//   restored it, so a failed import left the cache empty.
let _preImportEvalCache=null;
const _IMPORT_ROLLBACK_FIELDS=[
// --- game / board state -------------------------------------------------
['gameState',null,function(){return gameState;},function(v){if(typeof setGameState==='function')setGameState(v);}],
['moveRecords',null,function(){return moveRecords;},function(v){if(typeof setMoveRecords==='function')setMoveRecords(v);}],
['stateHistory',null,function(){return stateHistory;},function(v){if(typeof setStateHistory==='function')setStateHistory(v);}],
['reviewBaseState',null,function(){return reviewBaseState;},function(v){if(typeof setReviewBaseState==='function')setReviewBaseState(v);}],
['lastMove',null,function(){return lastMove;},function(v){if(typeof setLastMove==='function')setLastMove(v);}],
['gameOver',null,function(){return gameOver;},function(v){if(typeof setGameOver==='function')setGameOver(v);}],
['_gameOverStatusKey',null,function(){return _gameOverStatusKey;},function(v){if(typeof setGameOverStatusKey==='function')setGameOverStatusKey(v);}],
// v1.2.4 round-138b: the import's own reset clears the accepted draw claim; a rollback must put
//   the pre-import claim back, or the restored game re-offers a claim the player already accepted.
['acceptedDrawClaim',null,function(){return (typeof _getAcceptedDrawClaim==='function')?_getAcceptedDrawClaim():null;},function(v){if(typeof _setAcceptedDrawClaim==='function')_setAcceptedDrawClaim(v?v.key:null,v?v.status:null,(v&&v.count!=null)?v.count:null,(v&&v.step!=null)?v.step:null);}],
['gameOverSoundPlayed',false,function(){return gameOverSoundPlayed;},function(v){if(typeof setGameOverSoundPlayed==='function')setGameOverSoundPlayed(v);}],
['gameClocks',null,function(){return gameClocks;},function(v){if(typeof setGameClocks==='function')setGameClocks(v);}],
['gameClockExpired',null,function(){return gameClockExpired;},function(v){if(typeof setGameClockExpired==='function')setGameClockExpired(v);}],
['_turnStartTime',0,function(){return _turnStartTime;},function(v){if(typeof setTurnStartTime==='function')setTurnStartTime(v);}],
['_redoStack',null,function(){return _redoStack;},function(v){if(typeof setRedoStack==='function')setRedoStack(v);}],
// --- variant identity (T-27) -------------------------------------------
// The engine-side UCI_Chess960 flag is owned by chess960.js; the manifest
// reads it through isChess960Mode() and restores it by RE-ISSUING the
// option through setChess960Mode() (the engine has to be told again).
['gameVariant',null,function(){return _preImportGameVariant;},function(v){if(typeof setGameVariant==='function')setGameVariant(v);}],
['gameSPID',null,function(){return _preImportGameSPID;},function(v){if(typeof setGameSPID==='function')setGameSPID(v);}],
['_engineChess960Mode',false,function(){return _preImportChess960Mode;},function(v){if(typeof setChess960Mode==='function')setChess960Mode(!!v);}],
// --- player identity / PGN anchors --------------------------------------
['playerWhite',undefined,function(){return playerWhite;},function(v){if(typeof setPlayerWhite==='function')setPlayerWhite(v);}],
['playerBlack',undefined,function(){return playerBlack;},function(v){if(typeof setPlayerBlack==='function')setPlayerBlack(v);}],
['_humanPlayerName',undefined,function(){return _humanPlayerName;},function(v){if(typeof setHumanPlayerName==='function')setHumanPlayerName(v);}],
['_setupFEN',null,function(){return _setupFEN;},function(v){if(typeof _setSetupFEN==='function')_setSetupFEN(v);}],
['_importedStartMoveNum',1,function(){return _importedStartMoveNum;},function(v){if(typeof setImportedStartMoveNum==='function')setImportedStartMoveNum(v);}],
// --- review state -------------------------------------------------------
['reviewMode',false,function(){return reviewMode;},function(v){if(typeof setReviewMode==='function')setReviewMode(v);}],
['reviewStep',0,function(){return reviewStep;},function(v){if(typeof setReviewStep==='function')setReviewStep(v);}],
['reviewStates',null,function(){return reviewStates;},function(v){if(typeof setReviewStates==='function')setReviewStates(v);}],
['reviewCritical',null,function(){return reviewCritical;},function(v){if(typeof setReviewCritical==='function')setReviewCritical(v);}],
['_preReviewSnapshot',null,function(){return _preReviewSnapshot;},function(v){if(typeof setPreReviewSnapshot==='function')setPreReviewSnapshot(v);}],
// --- UI flags / dialogs -------------------------------------------------
['setupMode',false,function(){return setupMode;},function(v){if(typeof setSetupMode==='function')setSetupMode(v);}],
['showNewGameDialog',false,function(){return showNewGameDialog;},function(v){if(typeof setShowNewGameDialog==='function')setShowNewGameDialog(v);}],
['showAboutPage',false,function(){return showAboutPage;},function(v){if(typeof setShowAboutPage==='function')setShowAboutPage(v);}],
['showImportDialog',false,function(){return showImportDialog;},function(v){if(typeof setShowImportDialog==='function')setShowImportDialog(v);}],
['showEngineConfig',false,function(){return showEngineConfig;},function(v){if(typeof setShowEngineConfig==='function')setShowEngineConfig(v);}],
['showPGNCacheManager',false,function(){return showPGNCacheManager;},function(v){if(typeof setShowPGNCacheManager==='function')setShowPGNCacheManager(v);}],
['showSavePGNPrompt',false,function(){return showSavePGNPrompt;},function(v){if(typeof setShowSavePGNPrompt==='function')setShowSavePGNPrompt(v);}],
['showResignConfirm',false,function(){return showResignConfirm;},function(v){if(typeof setShowResignConfirm==='function')setShowResignConfirm(v);}],
['showDrawClaimPrompt',false,function(){return showDrawClaimPrompt;},function(v){if(typeof setShowDrawClaimPrompt==='function')setShowDrawClaimPrompt(v);}],
['_drawClaimStatusKey','',function(){return _drawClaimStatusKey;},function(v){if(typeof setDrawClaimStatusKey==='function')setDrawClaimStatusKey(v);}],
// v1.2.4 round-139b: the import's own reset clears these three too — without them a restored
//   pre-move claim records the wrong decline key and never resumes the clock.
['_drawClaimPreMove',false,function(){return _drawClaimPreMove;},function(v){if(typeof setDrawClaimPreMove==='function')setDrawClaimPreMove(v);}],
['_drawClaimPreMoveKey',null,function(){return _drawClaimPreMoveKey;},function(v){if(typeof setDrawClaimPreMoveKey==='function')setDrawClaimPreMoveKey(v);}],
['_drawClaimPausedClock',false,function(){return _drawClaimPausedClock;},function(v){if(typeof setDrawClaimPausedClock==='function')setDrawClaimPausedClock(v);}],
// v1.2.4 round-139d: the import's own reset clears both stamps too — without them a restored
//   claim prompt charges its wait to %emt, and a timed game loses the pause marker it set.
['window._claimPromptOpenedAt',0,function(){return (typeof window!=='undefined'&&typeof window._claimPromptOpenedAt==='number')?window._claimPromptOpenedAt:0;},function(v){if(typeof window!=='undefined')window._claimPromptOpenedAt=(typeof v==='number')?v:0;}],
['window._clockPauseStart',null,function(){return (typeof window!=='undefined'&&window._clockPauseStart!=null)?window._clockPauseStart:null;},function(v){if(typeof window!=='undefined')window._clockPauseStart=(v==null?null:v);}],
// v1.2.4 round-139f: the import's reset clears the declined-claim records too — without them a
//   restored claim prompt re-asks for a claim the player already declined.
['_drawClaimDeclinedHash','',function(){return _drawClaimDeclinedHash;},function(v){if(typeof _setDrawClaimDeclinedKey==='function')_setDrawClaimDeclinedKey(v);}],
['_resignWinnerColor',null,function(){return _resignWinnerColor;},function(v){if(typeof setResignWinnerColor==='function')setResignWinnerColor(v);}],
['_timeoutWinnerColor',null,function(){return _timeoutWinnerColor;},function(v){if(typeof setTimeoutWinnerColor==='function')setTimeoutWinnerColor(v);}],
// --- board interaction --------------------------------------------------
['selectedSquare',null,function(){return selectedSquare;},function(v){if(typeof setSelectedSquare==='function')setSelectedSquare(v);}],
['legalMvs',null,function(){return legalMvs;},function(v){if(typeof setLegalMvs==='function')setLegalMvs(v);}],
['legalSet',null,function(){return legalSet;},function(v){if(typeof setLegalSet==='function')setLegalSet(v);}],
['pendingPromotion',null,function(){return pendingPromotion;},function(v){if(typeof setPendingPromotion==='function')setPendingPromotion(v);}],
['setupHistory',null,function(){return setupHistory;},function(v){if(typeof setSetupHistory==='function')setSetupHistory(v);}],
['setupErrors',null,function(){return setupErrors;},function(v){if(typeof setSetupErrors==='function')setSetupErrors(v);}],
['setupRedoStack',null,function(){return setupRedoStack;},function(v){if(typeof setSetupRedoStack==='function')setSetupRedoStack(v);}],
// --- AI / hint state ----------------------------------------------------
['_aiBarInfo','',function(){return _aiBarInfo;},function(v){if(typeof setAiBarInfo==='function')setAiBarInfo(v);}],
['_hintBarInfo','',function(){return _hintBarInfo;},function(v){if(typeof setHintBarInfo==='function')setHintBarInfo(v);}],
['hintText','',function(){return hintText;},function(v){if(typeof setHintText==='function')setHintText(v);}],
['isHintLoading',false,function(){return isHintLoading;},function(v){if(typeof setIsHintLoading==='function')setIsHintLoading(v);}],
['aiThinkInfo','',function(){return aiThinkInfo;},function(v){if(typeof setAiThinkInfo==='function')setAiThinkInfo(v);}],
['isAIThinking',false,function(){return isAIThinking;},function(v){if(typeof setIsAIThinking==='function')setIsAIThinking(v);}],
['_aiRetryCount',0,function(){return _aiRetryCount;},function(v){if(typeof setAiRetryCount==='function')setAiRetryCount(v);}],
// --- ECO switches -------------------------------------------------------
['_ecoEnabled',false,function(){return _ecoEnabled;},function(v){if(typeof setEcoEnabled==='function')setEcoEnabled(v);}],
['useBookMoves',false,function(){return useBookMoves;},function(v){if(typeof setUseBookMoves==='function')setUseBookMoves(v);}],
// --- evaluation caches --------------------------------------------------
['_cachedStatus',null,function(){return _cachedStatus;},function(v){if(typeof setCachedStatus==='function')setCachedStatus(v);}],
['_cachedStatusKey','',function(){return _cachedStatusKey;},function(v){if(typeof setCachedStatusKey==='function')setCachedStatusKey(v);}],
['cachedCtrlKey','',function(){return cachedCtrlKey;},function(v){if(typeof setCachedCtrlKey==='function')setCachedCtrlKey(v);}],
['_reviewEvalRequestedStep',-1,function(){return _reviewEvalRequestedStep;},function(v){if(typeof setReviewEvalRequestedStep==='function')setReviewEvalRequestedStep(v);}],
['_needNewGameForEngine',true,function(){return _needNewGameForEngine;},function(v){if(typeof setNeedNewGameForEngine==='function')setNeedNewGameForEngine(v);}],
['_tbLoading',false,function(){return _tbLoading;},function(v){_tbLoading=v;}],
['_tbRetryCount',0,function(){return _tbRetryCount;},function(v){_tbRetryCount=v;}],
// --- per-game caches ----------------------------------------------------
// _visualAnnotationsCache is a Map whose ENTRIES are mutated in place by
// the import (the per-move {csl,cal,imported} objects are edited, not
// replaced), so the manifest snapshots a COPY of its entries and restores
// them into the SAME Map instance (identity preserved).
['_visualAnnotationsCache',null,function(){
  let _m=null;
  try{
    _m=new Map();
    if(_visualAnnotationsCache)_visualAnnotationsCache.forEach(function(v,k){
      _m.set(k,(v&&typeof v==='object')?{csl:(v.csl||[]).slice(),cal:(v.cal||[]).slice(),imported:!!v.imported}:v);
    });
  }catch(e){
    // v1.2.4 round-103 (T-27): returning null is the SAFE direction — the
    //   setter then clears the live Map and restores nothing, so a torn
    //   snapshot can never write half-built annotation entries back. The
    //   rollback toast already reports "not restored" via _rollbackOk.
    // v1.2.4 round-104 (T-17): comment-ONLY catch body. SonarJS S2486 accepts a
    //   catch whose body is comments alone, so the `return` moved below the
    //   try/catch; _m stays null on a torn snapshot, same value as before.
  }
  return _m;
},function(v){
  // v1.2.4 round-103 (T-04): iterate the SNAPSHOT v, not the just-cleared Map.
  //   The old code walked _visualAnnotationsCache AFTER clear(), so it restored
  //   nothing while the rollback still reported success — the original game's
  //   step-0 arrows/highlights were gone and the toast claimed "已恢复".
  //   No inner catch: the outer per-field try/catch in importPGN already
  //   isolates a failing field AND marks the rollback as NOT ok, which is what
  //   the toast now reflects. Every other manifest setter behaves the same way.
  if(!_visualAnnotationsCache)return;
  _visualAnnotationsCache.clear();
  if(v)v.forEach(function(val,k){_visualAnnotationsCache.set(k,val);});
}],
// v1.2.4 round-103 (T-06): a failed import must not destroy the original
//   game's evals. The getter reads the pre-import holder (same pattern as
//   _preImportGameVariant) because by snapshot time the cache is already empty.
['_reviewEvalCache',null,function(){return _preImportEvalCache;},function(v){
  if(typeof _reviewEvalCache==='undefined'||!_reviewEvalCache)return;
  _reviewEvalCache.clear();
  if(v&&typeof v.forEach==='function'){
    v.forEach(function(val,k){_reviewEvalCache.set(k,val);});
  }
}],
['_cachedOriginalPGN',null,function(){return _cachedOriginalPGN;},function(v){if(typeof setCachedOriginalPGN==='function')setCachedOriginalPGN(v);}],
['_ecoRecCache',null,function(){return _ecoRecCache;},function(v){if(typeof setEcoRecCache==='function')setEcoRecCache(v);}],
['_pvCache',null,function(){return _pvCache;},function(v){if(typeof setPvCache==='function')setPvCache(v);}],
['_pendingEngineSANs',null,function(){return _pendingEngineSANs;},function(v){if(typeof setPendingEngineSANs==='function')setPendingEngineSANs(v);}],
['_pendingEnginePVs',null,function(){return _pendingEnginePVs;},function(v){if(typeof setPendingEnginePVs==='function')setPendingEnginePVs(v);}],
['_multiPVLines',null,function(){return _multiPVLines;},function(v){if(typeof setMultiPVLines==='function')setMultiPVLines(v);}],
['_multiPVResult',null,function(){return _multiPVResult;},function(v){if(typeof setMultiPVResult==='function')setMultiPVResult(v);}],
['_lastEngineVariation',null,function(){return _lastEngineVariation;},function(v){if(typeof setLastEngineVariation==='function')setLastEngineVariation(v);}],
// v1.2.4 round-153 (O16): importPGN REPLACES the skipped-token index AFTER the snapshot,
//   so a replay failure left the failed PGN's indices on the restored game and its review
//   stopped flagging repetitionUnknown after a skipped token. Copy the Set: the setter
//   below swaps in a fresh one and must not alias the snapshot.
['_skippedMoveRecordIdx',null,function(){return (_skippedMoveRecordIdx instanceof Set)?new Set(_skippedMoveRecordIdx):null;},function(v){_skippedMoveRecordIdx=(v instanceof Set)?v:new Set();}],
// v1.2.4 round-160 (N10/N21): both resets clear the imported [Result]; a failed import must
//   hand the original game's result back, or a re-export of that game loses it.
['_importedGameResult',null,function(){return (typeof window!=='undefined')?window._importedGameResult:null;},function(v){if(typeof window!=='undefined')window._importedGameResult=(typeof _normalizeImportedResult==='function')?_normalizeImportedResult(v):((typeof v==='string'&&v)?v:null);}]
];

// v1.2.4 round-112 (O-04): `preText` is an optional, already-computed text
//   stage result (the Web Worker's output). When it is present AND provably
//   belongs to pgnText, the parse reuses it instead of re-running the text
//   stage; the SAN replay and everything below are unchanged. When it is
//   absent (or does not match), the import behaves exactly as before.
function importPGN(pgnText,preText){
  // v1.2.4 round-120 (R120-19): a stale scope flag must never survive into the
  //   next import — the parse below sets it for THIS pgnText only.
  _pgnMultiGamePending=false;
  _pgnRavOverBudgetPending=false;
  if(!pgnText||typeof pgnText!=='string')return;
  // round-99 (CodeRabbit C5 / Sonar S2392): the rollback snapshot MUST be
  //   declared OUTSIDE the try block. A block-scoped `const` inside `try{}`
  //   is NOT visible to the matching `catch{}` at line ~1941 -- the old
  //   round-98 comment claiming "const is function-scoped" was wrong and
  //   made every failed PGN import raise ReferenceError inside the rollback,
  //   silently skip the restore, and still show "restored" to the user.
  //   `let ... = null` also makes a pre-snapshot failure skip the restore.
  let _prevImport=null;
  // v1.2.4 round-103 (T-07): these holders are module-level. Resetting them per
  //   call means a failure BEFORE they are assigned can never read a previous
  //   import's values. _identityTouched records whether THIS call already
  //   switched the variant identity, so the rollback can restore it even when
  //   the snapshot was never taken.
  _preImportGameVariant=null;
  _preImportGameSPID=null;
  _preImportChess960Mode=false;
  _preImportEvalCache=null;
  let _identityTouched=false;
  // v1.2.4 round-169 (#24): the imported human player name is persisted ONLY on the
  //   success path — a rollback restores _humanPlayerName in memory but cannot undo a
  //   native Regalia_humanName write already made during the import.
  let _pendingHumanNamePersist=null;
  // v1.2.4 round-104 (T-05): whether THIS import already cleared the eval cache.
  //   _identityTouched is raised BEFORE the parse, but the cache is only
  //   snapshotted+cleared afterwards — so a parse that throws (e.g. a nested
  //   variation whose recursive flattening blows the stack) leaves
  //   _preImportEvalCache null while _identityTouched is already true. The local
  //   rollback then handed null to the restorer, which CLEARED the original game's
  //   evals and wrote nothing back. This flag keeps the two facts apart.
  let _evalCacheCleared=false;
  try{
  // Reject FEN-only input — Paste PGN only accepts PGN format
  const trimmed=pgnText.trim();
  // Robust FEN detection: FEN has exactly 8 ranks separated by '/',
  // no PGN header tags, no move numbers, and no parenthesized variations
  // v1.2.4 round-112 (O-04): the first line is taken with indexOf/slice
  //   instead of split('\n')[0]. split() allocates an array holding EVERY
  //   line of the file — for a 9 MB PGN that was ~10 ms of main-thread
  //   work before the import even started, i.e. exactly the kind of block
  //   O-04 removes. The result is identical: both expressions yield the
  //   text up to the first '\n' (or the whole string when there is none).
  const _firstNl=trimmed.indexOf('\n');
  const firstLine=(_firstNl<0?trimmed:trimmed.slice(0,_firstNl)).trim();
  const looksLikeFEN=firstLine.includes('/')&&firstLine.split('/').length===8&&!firstLine.includes('[')&&!firstLine.includes('(')&&!firstLine.match(/\d+\./);
  if(looksLikeFEN){
    showToast(T('pgn_fen_rejected'),3750);
    return;
  }
  // Additional heuristic: if the entire text can be parsed as FEN, reject it
  if(fenToState(trimmed)){
    showToast(T('pgn_fen_rejected'),3750);
    return;
  }
  // v1.2.4 round-152 (B07): narrow header scans to the FIRST game's header
  //   block so a multi-game PGN does not leak headers from game 2+ into game 1.
  // v1.2.4 round-153 (O02/O15): the block comes from the game SPLITTER, not from a
  //   blank-line slice, so tags separated by blank lines still count — and the old
  //   `||pgnText.match(...)` fallbacks are gone: a missing tag on game 1 now keeps its
  //   default instead of borrowing game 2's [Variant] / [White] / [Black].
  // v1.2.4 round-154 (N37-N39): same normalizer + same splitter as the parse itself, so
  //   the metadata below describes the game the replay actually loaded (CR-only files
  //   kept game 2 in _hdr and its [Result] overwrote game 1's).
  // v1.2.4 round-158 (N44): the worker's text stage already split the first game and
  //   read its real header tags / result; reuse them instead of re-scanning the whole text.
  const _preMeta=(preText&&preText.ok===true&&preText.result&&preText.len===pgnText.length&&preText.head===pgnText.slice(0,256)&&preText.result.headerTags)?preText.result:null;
  const _g1Text=_preMeta?null:_pgnFirstGameText(pgnText);
  // v1.2.4 round-156 (N01/N02/N18/N19): variant / player names come from the SAME
  //   real tag pairs as the text stage and the file pre-check — not from _g1Text.
  const _hdrTags=_preMeta?_preMeta.headerTags:_pgnHeaderTags(_g1Text);
  // v1.2.3 round-49 (F1): pre-scan the [Variant] header and activate Chess960
  //   mode BEFORE _parsePGN replays the SAN moves. Previously the mode was
  //   only toggled AFTER parsing (the `result.variant==='chess960'` block
  //   below), so _applySANMove/legalMoves ran under the PREVIOUS game's
  //   variant mode — a Chess960 short-distance castle (e.g. SP-ID 12 king
  //   f1→g1) was matched as a plain king move, the rook stayed behind, and
  //   every subsequent SAN was parsed on a corrupted board (moves skipped or
  //   mismatched). If parsing then fails, restore the previous mode so a
  //   failed import still cannot corrupt the current game's variant state
  //   (preserves the v1.0.8 Phase 49 guarantee).
  const _preVariant=_hdrTags.variant;
  let _preIs960=!!_preVariant&&['chess960','fischerandom','fischer random','frc'].includes(_preVariant.toLowerCase());
  // v1.2.4 round-188 (F-13): a PGN may omit [Variant "Chess960"] while its
  // [FEN] still needs Shredder castling (or has a non-standard king/rook
  // layout). Derive Chess960 identity before replay so SAN castling is parsed
  // under the correct rules and the exporter emits [Variant "Chess960"].
  let _derived960FromFEN=false;
  if(!_preIs960&&_hdrTags.fen&&typeof fenToState==='function'&&typeof _needsShredderFEN==='function'){
    try{
      const _preFenState=fenToState(_hdrTags.fen.trim());
      if(_preFenState&&_needsShredderFEN(_preFenState)){_preIs960=true;_derived960FromFEN=true;}
    }catch(e){console.warn('importPGN: FEN-based Chess960 detection failed:',e);}
  }
  const _prev960mode=(typeof isChess960Mode==='function')?isChess960Mode():false;
  const _prevGameVariant=(typeof gameVariant!=='undefined')?gameVariant:null;
  // v1.2.4 round-100 (T-27): the SP-ID is part of the game's Chess960
  //   identity too — it is what the PGN export and the Shredder-FEN
  //   derivation read, so it must be part of the rollback snapshot.
  const _prevGameSPID=(typeof gameSPID!=='undefined')?gameSPID:null;
  // v1.2.4 round-100 (T-27): publish the pre-import identity for the
  //   rollback manifest (see _preImportGameVariant above): the variant
  //   block below overwrites gameVariant / gameSPID / UCI_Chess960 for the
  //   IMPORTED game long before the snapshot is taken.
  _preImportGameVariant=_prevGameVariant;
  _preImportGameSPID=_prevGameSPID;
  _preImportChess960Mode=_prev960mode;
  const _restorePreParseVariant=()=>{
    if(typeof setChess960Mode==='function')setChess960Mode(_prev960mode);
    if(gameVariant !== undefined)gameVariant=_prevGameVariant;
  };
  if(_preIs960){
    if(typeof setChess960Mode==='function')setChess960Mode(true);
    if(gameVariant !== undefined)gameVariant='chess960';
    _identityTouched=true;
  }
  const result=_importPGNParse(pgnText,preText);
  if(!result||!result.moves||!result.moves.length){
    if(_preIs960)_restorePreParseVariant();
    showToast(T('pgn_invalid'),3000);return;
  }
  // Start from FEN or initial position
  // v1.0.8 PHASE 49: validate startState BEFORE clearing _reviewEvalCache and
  //   toggling Chess960 mode. The old order (clear cache + set Chess960 first,
  //   then validate startState) destroyed ALL persisted evals AND corrupted
  //   the current game's Chess960 mode when a PGN had a valid movetext but an
  //   invalid [FEN] tag — even though the import ultimately failed. Now the
  //   side effects only run once we know the import will succeed.
  const startState=result.startFEN?fenToState(result.startFEN):initState();
  if(!startState){
    // v1.2.3 round-49 (F1 follow-up): the F1 pre-scan above may have already
    //   activated Chess960 mode — restore it so this failed import leaves the
    //   current game's variant state untouched (Phase 49 guarantee).
    if(_preIs960)_restorePreParseVariant();
    showToast(T('pgn_invalid'),3000);return;
  }
  // v1.0.7 BUG FIX:
  // Clear _reviewEvalCache before importing a new PGN — see _startGameImpl()
  // for rationale (cache is keyed by per-game reviewStep, switching games
  // invalidates the entire key space).
  // v1.2.4 round-103 (T-06): capture the original game's evals BEFORE the clear.
  _preImportEvalCache=(function(){
    let _m=null;
    try{
      _m=new Map();
      if(typeof _reviewEvalCache!=='undefined'&&_reviewEvalCache&&typeof _reviewEvalCache.keys==='function'){
        for(const _k of _reviewEvalCache.keys()){_m.set(_k,_reviewEvalCache.peek(_k));}
      }
    }catch(e){
      // v1.2.4 round-104 (T-18): comment-ONLY catch body (SonarJS S2486). _m
      //   stays null, which the rollback restorer reads as "restore nothing"
      //   after clearing — the safe direction, same as the previous return null.
    }
    return _m;
  })();
  try{
    if(_reviewEvalCache !== undefined&&_reviewEvalCache){
      _reviewEvalCache.clear();
    }
    if(typeof _reviewEvalRequestedStep!=='undefined')_reviewEvalRequestedStep=-1;
  }catch(e){console.warn('importPGN: review eval cache clear failed',e);}
  // v1.2.4 round-104 (T-05): from here on the original game's evals are gone, so a
  //   later failure MUST restore them from the snapshot.
  _evalCacheCleared=true;

  // v1.0.4 NEW: Detect Chess960 variant from PGN [Variant] tag.
  // If detected, enable Chess960 engine mode and set gameVariant for PGN round-trip.
  // v1.2.3 round-23 (Q1 fix): unconditionally reset Chess960 identity BEFORE
  //   the derivation runs. Previously a failed backRankToSPID derivation
  //   would leave the previous game's SP-ID/variant flag in place,
  //   polluting the new game. Now: reset to defaults first, then let a
  //   successful derivation overwrite. The else branch (variant!=='chess960')
  //   still sets gameSPID=null as before.
  if(_preIs960){
    if(typeof setChess960Mode==='function')setChess960Mode(true);
    if(gameVariant !== undefined)gameVariant='chess960';
    if(typeof gameSPID!=='undefined'){
      // Reset to null FIRST so a failed derivation below cannot retain the
      // previous game's SP-ID.
      gameSPID=null;
      // Try to derive SP-ID from the starting FEN's back rank
      if(result.startFEN&&typeof backRankToSPID==='function'){
        // FEN row 8 (top) is for black; we look at row 1 (bottom) for white's pieces
        const fenRows=result.startFEN.split(' ')[0].split('/');
        if(fenRows.length===8){
          // White's back rank is fenRows[7] (last element, row 1 in chess notation)
          const whiteRow=fenRows[7];
          const backRank=[];
          let idx=0;
          for(const ch of whiteRow){
            if(ch>='1'&&ch<='8'){for(let k=0;k<Number.parseInt(ch,10);k++){backRank[idx++]=null;}}
            else{
              const t=ch.toLowerCase()==='r'?'rook':ch.toLowerCase()==='n'?'knight':ch.toLowerCase()==='b'?'bishop':ch.toLowerCase()==='q'?'queen':ch.toLowerCase()==='k'?'king':null;
              if(t)backRank[idx++]=t;
            }
          }
          if(idx===8){
            const spid=backRankToSPID(backRank);
            if(spid>=0)gameSPID=spid;
          }
        }
      }else{
        // v1.2.3 round-18 (bug fix): Chess960 PGN without a [FEN] tag —
        //   clear any stale SP-ID from the previous game. Otherwise the old
        //   gameSPID persisted while the position is the standard initial
        //   one, mislabeling the game (and any SP-ID display) going forward.
        gameSPID=null;
      }
    }
  }else{
    if(typeof setChess960Mode==='function')setChess960Mode(false);
    if(gameVariant !== undefined)gameVariant=null;
    if(typeof gameSPID!=='undefined')gameSPID=null;
  }

  // v1.0.6 FIX: Preserve the imported start FEN so PGN round-trip export
  // includes the [SetUp "1"] and [FEN "..."] headers. Previously, importPGN()
  // consumed result.startFEN to build startState but never assigned it to
  // _setupFEN, so _buildPGNString() emitted neither header on export.
  // _startGameImpl() (ui.js) clears _setupFEN=null on new game, so this
  // assignment is safe — it only persists until the next new-game action.
  // v1.1.1 Phase 61: _setupFEN assignment moved AFTER _resetGameUIState()
  //   (which now clears _setupFEN as part of the centralized cache reset).
  //   We capture the value here and assign it after the reset below.
  const _importedSetupFEN = (result.startFEN && typeof _setupFEN!=='undefined') ? result.startFEN : null;
  // v1.0.4: If the PGN declared Chess960, mark the start state too
  if(_preIs960){
    startState.chess960=true;
    if(typeof gameSPID!=='undefined'&&gameSPID!=null)startState.spid=gameSPID;
  }

  // v1.0.3: Track the FEN's starting move number so the move list / PGN export
  // can display correct move numbers (e.g., "4. Bxf7+ Kxf7 5. Ne5" instead of
  // "1. Bxf7+ Kxf7 2. Ne5" when the FEN starts at move 4). For the standard
  // initial position, this is 1 (no change in behavior).
  // v1.1.1 Phase 61: _importedStartMoveNum assignment moved AFTER _resetGameUIState().
  //   We capture the value here and assign it after the reset below.
  const _importedStartMoveNumVal = (startState.fullMoveNumber&&startState.fullMoveNumber>0)?startState.fullMoveNumber:1;

  // v1.1.1 Phase 61: _resetGameUIState() now clears ALL per-game caches centrally.
  //   We call it FIRST, then set the PGN-import-specific values AFTER so they
  //   survive the reset.
  // v1.2.4 round-94 (P1-36): transactional boundary. The destructive
  //   state swap used to happen BEFORE the variation-replay loop, and a
  //   single throw in moveAlg() left the user's game destroyed on the
  //   PGN's start position with no way back. Snapshot first, restore on
  //   ANY failure below.
  // round-99: assigned here, declared above the try (see C5 note).
  // v1.2.4 round-100 (T-32/T-27): the snapshot is generated from the
  //   ONE rollback manifest (_IMPORT_ROLLBACK_FIELDS) — the same manifest
  //   drives the restore below, so a field can no longer be snapshotted
  //   without being restored. The per-field getter is wrapped in try/catch:
  //   a name that is not declared in this scope (per-file source-module
  //   analysis) falls back to the manifest's default instead of aborting
  //   the whole import.
  _prevImport={};
  for(const _rf of _IMPORT_ROLLBACK_FIELDS){
    let _rv=_rf[1];
    try{_rv=_rf[2]();}catch(e){_rv=_rf[1];}
    _prevImport[_rf[0]]=_rv;
  }
  gameState=startState;_pgnImportSelfReset();gameOverSoundPlayed=false;
  // v1.1.1 Phase 61: Set PGN-import-specific values (after reset).
  if(_importedSetupFEN!==null&&typeof _setupFEN!=='undefined'){
    _setSetupFEN(_importedSetupFEN);
  }
  if(typeof _importedStartMoveNum!=='undefined'){
    _importedStartMoveNum=_importedStartMoveNumVal;
  }
  _cachedStatus=null;_cachedStatusKey='';
  _updateEvalDisplay();
  // _reviewEvalCache was cleared by _resetGameUIState() — we populate it
  // below from the PGN's [%eval ...] comments (if any).
  reviewMode=false;setupMode=false;showNewGameDialog=false;
  gameOver=null;_gameOverStatusKey=null;selectedSquare=null;legalMvs=[];legalSet=new Set();
  lastMove=null;pendingPromotion=null;
  _aiBarInfo='';_hintBarInfo='';
  stateHistory=[];moveRecords=[];
  hintText='';isHintLoading=false;
  setupHistory=[];setupErrors=[];
  _ecoEnabled=false;
  // v1.2.4 round-100 (T-26): publish through the owner's setter — see the
  //   FEN-import path above.
  if(typeof setEcoEnabled==='function')setEcoEnabled(false);
  reviewBaseState=cloneS(gameState);

  // v1.0.4 Rev24: Extract player names from PGN headers — used by _buildPGNString
  // for [White "..."]/[Black "..."] tags, and to detect if the human player's
  // name should be updated. We use the global playerWhite/playerBlack variables
  // (declared in ai-bridge.js). If the PGN's White/Black matches the human
  // player's slot, we also update _humanPlayerName (the rename feature).
  try{
    // v1.2.4 round-160 (N20): the reset leaves both names undefined, so a typeof test on
    //   the value would always skip this block; write through the setters instead (an
    //   absent tag leaves that name unset, never taken from a later game).
    if(typeof setPlayerWhite==='function'||typeof playerWhite!=='undefined'){
      // v1.2.4 round-156 (N01/N02/N18/N19): real tag pairs of the first game only.
      const _pgnWhite=_hdrTags.white!==undefined?_pgnDecodeTagValue(_hdrTags.white):undefined;
      const _pgnBlack=_hdrTags.black!==undefined?_pgnDecodeTagValue(_hdrTags.black):undefined;
      if(typeof setPlayerWhite==='function')setPlayerWhite(_pgnWhite);else playerWhite=_pgnWhite;
      if(typeof setPlayerBlack==='function')setPlayerBlack(_pgnBlack);else playerBlack=_pgnBlack;
      // If the human player's slot has a name (and it's not the default "你"/"You"
      // or "AI对手"/"AI Opponent"), persist it as the renamed human name.
      const _humanSlot=playerColor;
      const _humanName=_humanSlot==='white'?_pgnWhite:_pgnBlack;
      if(_humanName&&typeof _humanPlayerName!=='undefined'){
        const _isDefault=(_humanName===T('you')||_humanName==='你'||_humanName==='You'||_humanName===T('ai_opponent')||_humanName==='AI对手'||_humanName==='AI Opponent'||/Lv\.\d/.test(_humanName)||/SL/.test(_humanName));
        if(!_isDefault){
          _humanPlayerName=_humanName;
          _pendingHumanNamePersist=_humanName;
        }
      }
    }
  }catch(e){console.warn('importPGN: player name extraction failed',e);}

  // v1.0.2 FIX: Black-to-move opening move record fix.
  // If the PGN's [FEN] header (or the start position) has black to move, prepend
  // null placeholder so the first replayed move (black's) lands in the black slot.
  _prependBlackToMovePlaceholder();

  // Replay all moves using the _parsePGN results which already have
  // validated moves with correct notation and post-move states.
  let moveIdx=0;
  let replayState=startState;
  // v1.2.4 round-148: the review rebuild must tell a SKIPPED token from the black-to-move
  //   placeholder, but both are a plain null in moveRecords — remember the indices here.
  _skippedMoveRecordIdx=new Set();

  for(const parsedMove of result.moves){
    // v1.0.3 patch: handle "skipped" placeholder moves (invalid SAN that
    // couldn't be parsed). Push a null moveRecord so moveRecords indices
    // stay aligned with PGN move numbers. The display layer renders null
    // entries as a dimmed "—" marker (same as the black-to-move placeholder).
    if(parsedMove?.skipped){
      // v1.2.4 round-136: the undo snapshot is the state BEFORE the skipped token — take it
      //   before repetitionUnknown is set and before the null placeholder is pushed.
      stateHistory.push({state:cloneS(replayState),moveRecords:[...moveRecords],lastMove:lastMove?{...lastMove}:null,selectedSquare:null});
      // v1.2.4 round-126: a skipped token was never a real position — every later state
      //   inherits repetitionUnknown, so a repetition claim cannot be invented from it.
      replayState.repetitionUnknown=true;
      _skippedMoveRecordIdx.add(moveRecords.length);
      moveRecords.push(null);
      // v1.2.3 round-49 (F2): the parse phase advances side-to-move (and
      //   fullMoveNumber when black was to move) on a skipped token — see
      //   _parsePGN "MUST still advance" — so the replay loop MUST do the
      //   same. Without this, from the skip point on replayState.currentTurn
      //   is always the side that JUST moved (makeMvInPlace flips once per
      //   real move), so an odd number of skips leaves the final
      //   currentTurn inverted (wrong gameStatus verdict, AI moving on the
      //   player's turn) and fullMoveNumber under-counted. The hash side bit
      //   must flip in lockstep with currentTurn — otherwise the Zobrist key
      //   no longer matches the position's side-to-move and threefold
      //   repetition counting desyncs. Mirrors the variation-branch
      //   compensation (vIsWhite/vMoveNum advance) below.
      if(replayState.currentTurn==='black')replayState.fullMoveNumber++;
      replayState.currentTurn=OPP_COLOR[replayState.currentTurn];
      replayState.hash^=zobrist.side;
      // v1.2.4 round-124 (B9-01): the normalized position key must follow the flipped
      //   side to move too — B7/N03 reads repetition from posKey, so a skip branch that
      //   leaves the mover's key behind lets the next gameStatus() read another side's
      //   repetition count. A skipped token adds NO occurrence.
      replayState.posKey=_positionKey(replayState);
      moveIdx++;
      continue;
    }
    // Bug 2 fix: Null check for parsedMove.move.from/to before accessing .row
    if(!parsedMove||!parsedMove.move||!parsedMove.move.from||!parsedMove.move.to){
      console.error('importPGN: skipping move with null from/to at index',moveIdx);
      replayState.repetitionUnknown=true; // v1.2.4 round-126: see the skipped-token branch
      // v1.2.4 round-176 (B-07): mirror the skipped-token/divergence branches so
      //   moveRecords/stateHistory stay index-aligned and the side-to-move advances.
      stateHistory.push({state:cloneS(replayState),moveRecords:[...moveRecords],lastMove:lastMove?{...lastMove}:null,selectedSquare:null});
      _skippedMoveRecordIdx.add(moveRecords.length);
      moveRecords.push(null);
      if(replayState.currentTurn==='black')replayState.fullMoveNumber++;
      replayState.currentTurn=OPP_COLOR[replayState.currentTurn];
      replayState.hash^=zobrist.side;
      replayState.posKey=_positionKey(replayState);
      moveIdx++;continue;
    }
    const from=parsedMove.move.from;
    const to=parsedMove.move.to;
    // Validate from/to have proper row/col before accessing board
    if(typeof from.row!=='number'||typeof from.col!=='number'||typeof to.row!=='number'||typeof to.col!=='number'){
      console.error('importPGN: skipping move with invalid from/to at index',moveIdx,'from=',from,'to=',to);
      replayState.repetitionUnknown=true; // v1.2.4 round-126: see the skipped-token branch
      // v1.2.4 round-176 (B-07): same placeholder + turn advance as the branch above.
      stateHistory.push({state:cloneS(replayState),moveRecords:[...moveRecords],lastMove:lastMove?{...lastMove}:null,selectedSquare:null});
      _skippedMoveRecordIdx.add(moveRecords.length);
      moveRecords.push(null);
      if(replayState.currentTurn==='black')replayState.fullMoveNumber++;
      replayState.currentTurn=OPP_COLOR[replayState.currentTurn];
      replayState.hash^=zobrist.side;
      replayState.posKey=_positionKey(replayState);
      moveIdx++;continue;
    }
    const piece=replayState.board[from.row][from.col];
    // v1.2.3 round-49 (F3): when the replay board has diverged from the parse
    //   board (no piece on the from-square), mirror the `skipped` branch
    //   below — push a null placeholder so moveRecords/stateHistory stay
    //   index-aligned with moveIdx (otherwise variation keys and exported
    //   move numbers shift by one from here on), and advance side-to-move +
    //   fullMoveNumber + hash side bit because the parse phase DID apply
    //   this move (same compensation as the F2 skip-branch fix).
    if(!piece){
      console.warn('importPGN: board diverged at index',moveIdx,'from=',from,'— pushing null placeholder');
      // v1.2.4 round-167 (K34): same order as the skipped-token branch — snapshot BEFORE the
      //   flag (the pre-move state was repetition-verifiable) and register the skipped index so
      //   the review rebuild does not read this null as the black-to-move placeholder.
      stateHistory.push({state:cloneS(replayState),moveRecords:[...moveRecords],lastMove:lastMove?{...lastMove}:null,selectedSquare:null});
      replayState.repetitionUnknown=true; // v1.2.4 round-126: see the skipped-token branch
      _skippedMoveRecordIdx.add(moveRecords.length);
      moveRecords.push(null);
      if(replayState.currentTurn==='black')replayState.fullMoveNumber++;
      replayState.currentTurn=OPP_COLOR[replayState.currentTurn];
      replayState.hash^=zobrist.side;
      // v1.2.4 round-124 (B9-01): the normalized position key must follow the flipped
      //   side to move too — B7/N03 reads repetition from posKey, so a skip branch that
      //   leaves the mover's key behind lets the next gameStatus() read another side's
      //   repetition count. A skipped token adds NO occurrence.
      replayState.posKey=_positionKey(replayState);
      moveIdx++;
      continue;
    }

    // Save pre-move state for stateHistory and variations
    const preMoveState=cloneS(replayState);
    const undoInfo=makeMvInPlace(replayState,parsedMove.move);
    // v1.2.3 round-49 (F3): validate makeMvInPlace's return value. The `piece`
    //   guard above only catches an empty from-square; if makeMvInPlace gains
    //   another null-return path (it currently returns null only BEFORE any
    //   mutation, so replayState is untouched here), we must not silently
    //   record the move. Mirror the skip/divergence branches: push a null
    //   placeholder so moveRecords/stateHistory stay index-aligned, and
    //   advance side-to-move + fullMoveNumber + hash side bit because the
    //   parse phase DID apply this move (its turn flip already happened in
    //   _parsePGN) — see the F2 fix at the skip branch above.
    if(!undoInfo){
      console.warn('importPGN: makeMvInPlace returned null at index',moveIdx,'— pushing null placeholder');
      stateHistory.push({state:cloneS(replayState),moveRecords:[...moveRecords],lastMove:lastMove?{...lastMove}:null,selectedSquare:null});
      moveRecords.push(null);
      if(replayState.currentTurn==='black')replayState.fullMoveNumber++;
      replayState.currentTurn=OPP_COLOR[replayState.currentTurn];
      replayState.hash^=zobrist.side;
      // v1.2.4 round-124 (B9-01): the normalized position key must follow the flipped
      //   side to move too — B7/N03 reads repetition from posKey, so a skip branch that
      //   leaves the mover's key behind lets the next gameStatus() read another side's
      //   repetition count. A skipped token adds NO occurrence.
      replayState.posKey=_positionKey(replayState);
      moveIdx++;
      continue;
    }

    // Build proper notation using moveAlg for correct disambiguation per PGN spec
    let properNotation;
    try{properNotation=moveAlg(preMoveState,parsedMove.move,replayState);}catch(e){properNotation=parsedMove.notation||'';}

    // Build variations for this move from PGN
    // v1.0.1 FIX: Use parsedMove.mainTokenIdx (original main-line token index)
    // instead of moveIdx (which only counts valid moves). This ensures variations
    // are correctly looked up even if some main-line tokens were skipped during parsing.
    const _varKey=(parsedMove.mainTokenIdx!=null)?parsedMove.mainTokenIdx:moveIdx;
    const pgnVars=result.variations&&result.variations.get(_varKey);
    const varEntries=[];
    if(pgnVars?.length>0){
      const postMoveState=replayState; // read-only: replayState already updated by makeMvInPlace
      const branchMoveIsWhite=preMoveState.currentTurn==='white';
      const branchMoveNum=preMoveState.fullMoveNumber||Math.floor(moveIdx/2)+1;
      for(let vi=0;vi<pgnVars.length;vi++){
        let _typeBPrefixEllipsis=false; // v1.0.2: flag for Type B prefix "..."
        let _typeBPrefixNum=0; // v1.0.2: the move number for the "N..." prefix
        // v1.0.1: Each entry is now an object with .sanTokens (was a bare array).
        // For nested variations, sanTokens already includes the parent variation's
        // prefix moves, so the entire array replays from the start position.
        const vEntry=pgnVars[vi];
        const vTokens=(vEntry?.sanTokens)?vEntry.sanTokens:vEntry; // backward-compatible
        const sanParts=[];
        let vState=null, vIsWhite, vMoveNum, startIdx=0;
        // PGN variations can start from either side:
        //   Type A: same side as branching move (alternative to the branching move itself)
        //   Type B: opponent's response (continuation after the branching move)
        if(vTokens.length>0){
          // Attempt Type A first: first token matches from preMoveState (same side)
          const tryA=_applySANMove(cloneS(preMoveState),vTokens[0]);
          if(tryA){
            vState=tryA.state;
            vIsWhite=branchMoveIsWhite;
            vMoveNum=branchMoveNum;
            startIdx=1; // first token already applied
            sanParts.push(tryA.notation);
          }else{
            // Fallback Type A: try moveAlg matching from preMoveState.
            // v1.0.1: Some PGNs use slightly non-standard SAN (e.g., missing
            // disambiguation, or check suffixes that confuse _applySANMove).
            // moveAlg-based matching is more forgiving and recovers these cases.
            const fbAState=cloneS(preMoveState);
            const fbAMoves=allLegalMoves(fbAState);
            let fbAMatch=null;
            for(const vm of fbAMoves){
              const vAlg=moveAlg(fbAState,vm);
              if(vAlg.replace(/[+#!?]+$/,'')===vTokens[0].replace(/[+#!?]+$/,'')){fbAMatch=vm;break;}
            }
            if(fbAMatch){
              sanParts.push(moveAlg(fbAState,fbAMatch));
              makeMvInPlace(fbAState,fbAMatch);
              vState=fbAState;
              vIsWhite=branchMoveIsWhite;
              vMoveNum=branchMoveNum;
              startIdx=1;
            }else{
              // Attempt Type B: first token matches from postMoveState (opponent's side)
              // v1.0.2 FIX (PGN spec): For Type B variations (continuation after the
              // branching move), the variation should start with the owning move's
              // move number. If the owning move is Black's and the variation starts
              // with White, the display is "N... (N+1).WhiteMove BlackMove ..." where
              // N... is the ellipsis prefix indicating the Black branch point.
              const tryB=_applySANMove(cloneS(postMoveState),vTokens[0]);
              if(tryB){
                vState=tryB.state;
                vIsWhite=!branchMoveIsWhite;
                // v1.0.2: varMoveNum should be the actual move number of the
                // variation's first move. If owning is Black (branchMoveIsWhite=false),
                // the variation's first White move is at branchMoveNum+1.
                // If owning is White (branchMoveIsWhite=true), the variation's
                // first Black move is at branchMoveNum.
                vMoveNum=branchMoveIsWhite?branchMoveNum:(branchMoveNum+1);
                // prefixEllipsis: show "N..." when the owning move is Black's
                // and the variation starts with White's next move.
                _typeBPrefixEllipsis=!branchMoveIsWhite;
                _typeBPrefixNum=branchMoveNum;
                startIdx=1;
                sanParts.push(tryB.notation);
              }else{
                // Fallback Type B: try moveAlg matching from postMoveState
                const fbState=cloneS(postMoveState);
                const fbMoves=allLegalMoves(fbState);
                let fbMatch=null;
                for(const vm of fbMoves){
                  const vAlg=moveAlg(fbState,vm);
                  if(vAlg.replace(/[+#!?]+$/,'')===vTokens[0].replace(/[+#!?]+$/,'')){fbMatch=vm;break;}
                }
                if(fbMatch){
                  sanParts.push(moveAlg(fbState,fbMatch));
                  makeMvInPlace(fbState,fbMatch);
                  vState=fbState;
                  vIsWhite=!branchMoveIsWhite;
                  vMoveNum=branchMoveIsWhite?branchMoveNum:(branchMoveNum+1);
                  _typeBPrefixEllipsis=!branchMoveIsWhite;
                  _typeBPrefixNum=branchMoveNum;
                  startIdx=1;
                }
              }
            }
          }
        }
        if(!vState){
          // v1.0.1: Log dropped variations for diagnostics — helps identify which
          // PGN inputs are losing variations and why.
          console.warn('importPGN: could not match first variation token, dropping. vTokens[0]=',vTokens[0],'branchMoveIsWhite=',branchMoveIsWhite);
          continue;
        }
        const initialVIsWhite=vIsWhite;
        const initialVMoveNum=vMoveNum;

        // v1.0.2 FIX: Replace the previous `break` on unparseable token with
        // `continue` so that ONE malformed SAN in the middle of a variation
        // doesn't TRUNCATE the entire variation. The previous behavior
        // manifest as "variation segments incomplete" — only the moves up to
        // the first unparseable token were displayed.
        // Also unified the moveAlg fallback so EVERY token (not just the first)
        // gets the same forgiving matching that the first token already had.
        // v1.0.2 FIX (first-principles re-audit): when a token is unparseable
        // and skipped, the side-to-move and move number MUST still advance —
        // otherwise the next token (which alternates side per PGN spec) would
        // be assigned to the wrong side, desynchronizing the entire remaining
        // variation. The skipped token still "occupies" a move slot in the
        // variation sequence even though no actual move was made on the board.
        for(let ti=startIdx;ti<vTokens.length;ti++){
          const vToken=vTokens[ti];
          const vResult=_applySANMove(vState,vToken);
          if(!vResult){
            const vAllMoves=allLegalMoves(vState);
            let vMatched=null;
            const vTokenClean=vToken.replace(/[+#!?]+$/,'');
            for(const vm of vAllMoves){
              const vAlg=moveAlg(vState,vm).replace(/[+#!?]+$/,'');
              if(vAlg===vTokenClean){vMatched=vm;break;}
            }
            if(!vMatched){
              // v1.0.2: skip this token but CONTINUE parsing the rest of the
              // variation — do not abort the whole variation. Advance the
              // side-to-move + move number so the next token is correctly
              // attributed (a skipped move still consumes a turn per PGN spec).
              console.warn('importPGN: skipping unparseable variation token at',ti,'token=',vToken);
              if(!vIsWhite)vMoveNum++;
              vIsWhite=!vIsWhite;
              continue;
            }
            sanParts.push(moveAlg(vState,vMatched));
            if(!vIsWhite)vMoveNum++;
            vIsWhite=!vIsWhite;
            makeMvInPlace(vState,vMatched);
          }else{
            sanParts.push(vResult.notation);
            if(!vIsWhite)vMoveNum++;
            vIsWhite=!vIsWhite;
            vState=vResult.state;
          }
        }

        if(sanParts.length>0){
          varEntries.push({
            group:'pgn',
            san:sanParts.join(' '),
            varMoveNum:initialVMoveNum,
            firstMoveIsWhite:initialVIsWhite,
            lineNum:vi+1,
            // v1.0.2: prefixEllipsis — when true, prepend "N..." before the
            // variation's first White move to indicate the Black move is the
            // branch point (per PGN spec and user requirement).
            prefixEllipsis:!!_typeBPrefixEllipsis,
            prefixEllipsisNum:_typeBPrefixNum
          });
        }
        _typeBPrefixEllipsis=false;
        _typeBPrefixNum=0;
      }
    }

    const capPiece=undoInfo?undoInfo.capPiece:null;
    // Validate from/to: must be valid algebraic strings (posAlg output) for consistent moveRecords format
    let fromAlg=typeof from==='object'&&from!==null&&('row' in from)&&('col' in from)?posAlg(from):String(from);
    let toAlg=typeof to==='object'&&to!==null&&('row' in to)&&('col' in to)?posAlg(to):String(to);
    // Bug 1 fix: Validate that fromAlg/toAlg are proper 2-char algebraic strings (e.g. "e2")
    const algRe=/^[a-h][1-8]$/;
    if(!algRe.test(fromAlg)){console.error('importPGN: invalid fromAlg at index',moveIdx,fromAlg);fromAlg=posAlg(from)||'??';}
    if(!algRe.test(toAlg)){console.error('importPGN: invalid toAlg at index',moveIdx,toAlg);toAlg=posAlg(to)||'??';}
    // v1.0.9 PHASE 52 FIX: compute isCheck and isCastling for imported moves.
    //   Previously, imported moveRecords lacked these fields, so:
    //   (1) Red check arrows + green escape arrows were never generated for
    //       imported PGNs (moveRecords[moveIdx].isCheck was undefined).
    //   (2) Chess960 castling detection in the annotation replay path relied
    //       solely on _castleSide's heuristic fallback.
    //   Now we compute both from the post-move replayState (same logic as
    //   executeMove in ui.js) so imported games get the same visual
    //   annotation treatment as live-played games.
    const _oppColor=replayState.currentTurn;
    const _oppKing=_oppColor==='white'?replayState.wk:replayState.bk;
    const _isCheck=_oppKing?inCheck(replayState.board,_oppColor,_oppKing):false;
    const _isCastling=!!(typeof _castleSide==='function'&&parsedMove&&parsedMove.move&&_castleSide(parsedMove.move,preMoveState));
    // v1.0.1 CRITICAL FIX: Push stateHistory BEFORE adding the current move to moveRecords.
    // Previously this was pushed AFTER moveRecords.push(), which meant each stateHistory
    // entry's moveRecords INCLUDES the move that was just added. When undoMove() restored
    // such an entry, the move was still in moveRecords — so undo didn't actually remove
    // the move from the move list (symptom: "can't undo white's first move from move records").
    // The correct order (matching executeMove in ui.js) is: snapshot first, then push the move.
    stateHistory.push({state:preMoveState,moveRecords:[...moveRecords],lastMove:lastMove?{...lastMove}:null,selectedSquare:null});
    moveRecords.push({
      notation:properNotation,
      from:fromAlg,
      to:toAlg,
      piece:piece,
      captured:capPiece,
      // v1.0.4 Rev28: Include promotion field so openStatsPage() serializes it
      // to the stats page. Without this, the stats page board shows a pawn on
      // the back rank instead of the promoted piece (queen/rook/bishop/knight).
      // The parsed move's promotion field comes from _applySANMove
      // (which extracts =Q/=R/=B/=N or trailing Q/R/B/N from the SAN).
      // v1.0.4 Rev29 FIX (CRITICAL): was `move.promotion` but `move` is NOT in
      // scope here — the loop variable is `parsedMove`. This ReferenceError
      // was caught by the surrounding try/catch and surfaced to the user as
      // "PGN invalid" — making EVERY PGN import fail. Fixed to use
      // parsedMove.move.promotion (the move object on the parsed result).
      // v1.2.3 round-29 (PR52 S6582): collapse `parsedMove?.move && parsedMove.move.promotion`
      //   into the equivalent `parsedMove?.move?.promotion`.
      promotion:parsedMove?.move?.promotion||null,
      isCheck:_isCheck,
      isCastling:_isCastling,
      time:null,
      variations:varEntries
    });
    lastMove={from,to};
    _cachedStatus=null;_cachedStatusKey='';
    moveIdx++;
  }

  // Validate that moveRecords has proper entries after import
  let _badRecords=0;
  for(let _ri=0;_ri<moveRecords.length;_ri++){
    const _mr=moveRecords[_ri];
    if(!_mr||typeof _mr.from!=='string'||typeof _mr.to!=='string'||_mr.from.length<2||_mr.to.length<2){
      console.error('importPGN: invalid moveRecord at index',_ri,_mr);
      _badRecords++;
    }
  }
  if(_badRecords>0){
    console.warn('importPGN:',_badRecords,'invalid moveRecords found out of',moveRecords.length);
  }

  gameState=replayState;

  // v1.0.2 FIX: Post-process PGN variations — relocate each variation to the
  // divergence point where the actual game moves diverge from the variation.
  // The variation's moves are compared against the actual game moves starting
  // from the move AFTER the owning move. Matching prefix is stripped. If the
  // game fully follows the variation, the variation is removed (redundant).
  // If the game diverges, the variation is moved to the divergence-point move.
  // v1.0.2 FIX (second pass): Mark moved variations with _relocated=true to
  // prevent them from being reprocessed when the loop reaches their new location.
  // Without this, a variation moved from moveRecord[mi] to moveRecord[divergeIdx]
  // would be processed AGAIN at divergeIdx, creating duplicates.
  //
  // v1.0.3 FIX (Type A vs Type B): The relocate logic only makes sense for
  // Type B variations (continuations after the owning move — firstMoveIsWhite
  // matches the side of mi+1). Type A variations (alternatives to the owning
  // move — firstMoveIsWhite matches the side of mi) must be KEPT at mi. The
  // previous code relocated Type A variations to mi+1 with the wrong side
  // label, producing nonsensical displays like "7... hxg3 Qxh1 8.Nc3 ..."
  // for a variation that is actually "7. hxg3 Qxh1 8.Nc3 ..." (alternative
  // to 7.Kf2, not a continuation after 7...h5).
  for(let mi=0;mi<moveRecords.length;mi++){
    const mr=moveRecords[mi];
    if(!mr||!mr.variations||mr.variations.length===0)continue;
    const remainingVars=[];
    for(const v of mr.variations){
      if(v.group!=='pgn'){remainingVars.push(v);continue;}
      // Skip variations that were already relocated from an earlier moveRecord
      if(v._relocated){remainingVars.push(v);continue;}
      // v1.0.3: Type A variation — alternative to owning move.
      //   owning move mi is white  ⇔  mi%2===0  ⇔  firstMoveIsWhite===true
      //   owning move mi is black  ⇔  mi%2===1  ⇔  firstMoveIsWhite===false
      // Type A means firstMoveIsWhite matches (mi%2===0). Keep at mi.
      const _owningSideIsWhite=(mi%2===0);
      if(v.firstMoveIsWhite===_owningSideIsWhite){
        remainingVars.push(v);
        continue;
      }
      // Parse the variation's SAN moves
      const sanMoves=v.san.trim().split(/\s+/).filter(s=>s);
      if(sanMoves.length===0){continue;}
      let matchCount=0;
      let divergeIdx=-1;
      for(let vi=0;vi<sanMoves.length;vi++){
        const actualIdx=mi+1+vi;
        if(actualIdx>=moveRecords.length){
          // Game ended before all variation moves were checked
          divergeIdx=actualIdx;
          break;
        }
        const actualMr=moveRecords[actualIdx];
        if(!actualMr||actualMr===null){
          // v1.0.2 FIX: Null placeholder means the actual move at this position
          // is a "pass" (black-to-move opening). This is NOT a match — treat as
          // divergence since the variation expects a real move here.
          divergeIdx=actualIdx;
          break;
        }
        const varSAN=sanMoves[vi].replace(/[+#!?]+$/,'');
        const actualSAN=(actualMr.notation||'').replace(/[+#!?]+$/,'');
        if(varSAN===actualSAN){
          matchCount++;
        }else{
          divergeIdx=actualIdx;
          break;
        }
      }
      if(divergeIdx<0) continue;
      // v1.2.1 round-9: Removed redundant `divergeIdx>=0&&` prefixes and the
      //   unreachable `else` branch. The `if(divergeIdx<0) continue;` above
      //   guarantees divergeIdx>=0 here, so the two remaining cases are
      //   exhaustive: (a) divergeIdx < moveRecords.length, (b) divergeIdx >=
      //   moveRecords.length. The previous `else` branch ("No divergence
      //   found and not all matched — keep at original location") was dead
      //   code — it could never execute because the prior `continue` handles
      //   the divergeIdx<0 case. Verified by reading the surrounding logic.
      if(divergeIdx<moveRecords.length){
        // Move the variation to the divergence-point move
        const remainingSAN=sanMoves.slice(matchCount).join(' ');
        if(remainingSAN.length>0){
          const targetMr=moveRecords[divergeIdx];
          if(targetMr){
            if(!targetMr.variations)targetMr.variations=[];
            const isWhite=(divergeIdx%2===0);
            // v1.2.3 round-13 (P2): apply the imported-start-move-number
            //   offset so variations relocated to a FEN-started game display
            //   the correct move-number prefix. The rest of the codebase
            //   (ui.js _mvStartOffset, ai-bridge.js _pgnMvStartOffset)
            //   already applies this offset; this relocation path was missed,
            //   causing _formatSANAsRAV to show "1. Nf3" instead of "5. Nf3"
            //   for a game imported from a FEN at move 5.
            const _mvStartOffset=(typeof _importedStartMoveNum!=='undefined'&&_importedStartMoveNum>0)?_importedStartMoveNum:1;
            const moveNum=Math.floor(divergeIdx/2)+_mvStartOffset;
            targetMr.variations.push({
              group:'pgn',
              san:remainingSAN,
              varMoveNum:moveNum,
              firstMoveIsWhite:isWhite,
              lineNum:v.lineNum,
              prefixEllipsis:false,
              prefixEllipsisNum:0,
              _relocated:true // Mark as relocated to prevent reprocessing
            });
          }
        }
        // Don't add to remainingVars (moved to new location)
      }else{
        // v1.0.2 FIX: Variation starts BEYOND the game end — the game hasn't
        // reached the variation's starting move. Cache it (don't display).
        // For PGN import, this means the variation is a hypothetical continuation
        // that was never reached. Don't add to remainingVars (remove from display).
        continue;
      }
    }
    mr.variations=remainingVars.length>0?remainingVars:undefined;
  }
  // Clean up _relocated flags (not needed for display)
  // v1.0.2: Also deduplicate variations — remove identical SAN content
  // v1.2.4 round-87 (T-13, W3): the key is the FINAL RAV TEXT, the same key
  //   the output boundary uses (_variationKey in ai-bridge.js). The round-86
  //   key was `group|san`, which treated a 'pgn'-sourced and an engine-derived
  //   copy of the same line as two different lines and kept both in the move
  //   record; the duplicate was only dropped later, at serialization.
  //   The fallbacks must be the ones the output boundary will use, so they
  //   are derived from the record index exactly like ai-bridge.js does
  //   (_pgnMvStartOffset + floor(i/2), and the side of move i).
  const _dedupMvOffset=(typeof _importedStartMoveNum!=='undefined'&&_importedStartMoveNum>0)?_importedStartMoveNum:1;
  moveRecords.forEach(function(mr,idx){
    if(!mr?.variations)return;
    const seen=new Set();
    const deduped=[];
    const vmnFallback=_dedupMvOffset+Math.floor(idx/2);
    const fiwFallback=(idx%2===1);          // color!=='white' -> black
    const keyOf=(v)=>(typeof _variationKey==='function')
      ?_variationKey(v,vmnFallback,fiwFallback)
      :((v.group||'')+'|'+(v.san||''));
    for(const v of mr.variations){
      if(v._relocated)delete v._relocated;
      const key=keyOf(v);
      if(!key)continue;
      if(seen.has(key))continue; // Skip duplicate
      seen.add(key);
      deduped.push(v);
    }
    mr.variations=deduped.length>0?deduped:undefined;
  });

  // Check for game over
  const st=gameStatus(gameState);
  if(st&&st!=='play'){_applyGameOver(st);}

  // v1.0.4 Rev24: Populate _reviewEvalCache from extracted [%eval ...] tags.
  // This implements the "instant recovery from PGN comments" requirement —
  // when the user enters review mode after import, all positions with
  // [%eval ...] annotations are immediately shown with their cached eval,
  // WITHOUT calling the engine. The engine is only invoked for positions
  // that have no [%eval ...] annotation.
  // v1.0.7 PHASE 16: The cache was already fully cleared at the top of
  // importPGN (line ~935), so no selective pre-clear is needed here.
  // The old code had a redundant loop deleting entries 0..moveRecords.length+1
  // "to preserve other games' entries" — but the full clear already removed
  // everything, so the loop was dead work and its comment was misleading.
  try{
    if(result.extractedEvals&&result.extractedEvals.length>0&&_reviewEvalCache !== undefined){
      const _maxStep=moveRecords.length;
      // v1.0.7 PHASE 19 (critical bug fix): When a black-to-move placeholder
      // exists at moveRecords[0] (from _prependBlackToMovePlaceholder for FEN
      // imports where Black is to move), the eval reviewStep values computed
      // by _parsePGN are offset by 1 — _parsePGN doesn't know about the
      // placeholder that importPGN prepends AFTER parsing. Without this offset,
      // evals attach to the wrong step and are invisible on PGN re-export.
      // v1.2.4 round-175 (P1-11): only a REAL black-to-move placeholder gets +1;
      //   a skipped first token is also a null in moveRecords but is already counted
      //   by the text scanner (its reviewStep needs no shift).
      const _skippedIdx0=(typeof _skippedMoveRecordIdx!=='undefined'&&_skippedMoveRecordIdx&&typeof _skippedMoveRecordIdx.has==='function'&&_skippedMoveRecordIdx.has(0));
      const _placeholderOffset=(moveRecords.length>0&&moveRecords[0]===null&&!_skippedIdx0)?1:0;
      for(const _e of result.extractedEvals){
        // The starting-position eval (reviewStep 0) stays on step 0; only steps after
        // the prepended placeholder move by one.
        const _step=_e.reviewStep+((_placeholderOffset===1&&_e.reviewStep>0)?1:0);
        if(_step>=0&&_step<=_maxStep){
          // v1.2.4 round-152 (B05): preserve kind/result so terminal-draw entries
          //   survive PGN round-trips and don't get re-classified as cp 0.
          _reviewEvalCache.set(_step,{eval:_e.eval,mate:_e.mate||0,depth:_e.depth||0,wdlW:_e.wdlW!=null?_e.wdlW:-1,wdlD:_e.wdlD!=null?_e.wdlD:-1,wdlL:_e.wdlL!=null?_e.wdlL:-1,kind:_e.kind,result:_e.result});
        }
      }
    }
  }catch(e){console.warn('importPGN: eval cache population failed',e);}

  // v1.2.4 round-153 (O17): the text stage STRIPS the result marker and never emits
  //   kind/result, so the last review step lost a result the BOARD cannot derive
  //   (agreement draw, resignation, timeout) and the review dropped the game's outcome.
  //   Keep the FIRST game's own result and build the terminal record for the LAST step
  //   only — no fabricated [%eval 0.00], nothing applied to earlier steps.
  try{
    // v1.2.4 round-154 (N09-N12/N40-N42): read the result from the real tag / main-line
    //   token of the FIRST game only — the raw-text regex also matched a [Result] that
    //   sat inside a comment or a variation.
    const _res=(_preMeta&&_preMeta.gameResult!==undefined)?_preMeta.gameResult:_pgnGameResult(_g1Text!==null?_g1Text:_pgnFirstGameText(pgnText));
    // v1.2.4 round-158 (N16): publish the imported game's own result for review / export.
    if(typeof window!=='undefined')window._importedGameResult=_res||null;
    if(_res&&_reviewEvalCache&&typeof _terminalReviewEvalEntry==='function'){
      // v1.2.4 round-156 (N20/N21): keep the last move's real engine eval — store the
      //   result beside it instead of overwriting the imported [%eval] comment. Only
      //   when no eval exists does the terminal entry become the visible outcome.
      const _lastEval=_reviewEvalCache.peek(moveRecords.length);
      if(_lastEval&&_lastEval.kind!=='terminal'&&_lastEval.result!=='1-0'&&_lastEval.result!=='0-1'&&_lastEval.result!=='1/2-1/2'){
        _reviewEvalCache.set(moveRecords.length,Object.assign({},_lastEval,{gameResult:_res}));
      }else{
        // v1.2.4 round-154 (N14): only a board-confirmed mate may render as a mate label.
        // v1.2.4 round-169 (#11): the board-confirmed mate must also agree with the PGN
        //   winner — a board checkmate against the side to move (currentTurn) only confirms
        //   a 1-0 / 0-1 tag that names that same winner; a conflicting tag is not a mate label.
        const _boardMateWinner=(st==='checkmate')?(gameState.currentTurn==='white'?'0-1':'1-0'):null;
        _reviewEvalCache.set(moveRecords.length,_terminalReviewEvalEntry(_res,0,0,undefined,undefined,undefined,_boardMateWinner!==null&&_boardMateWinner===_res));
      }
    }
  }catch(e){console.warn('importPGN: PGN result cache failed',e);}

  // v1.0.4 Round-5 Rev48 NEW: Populate _visualAnnotationsCache from
  // extracted [%csl]/[%cal] tags. This implements the user requirement:
  // "all valid {} comments must be fully received" — previously, imported
  // PGNs with [%csl]/[%cal] tags had their visual annotation info LOST
  // during parsing (the comment-stripping phase removed them).
  //
  // Now: each move with [%csl]/[%cal] in its PGN comment gets the cache
  // entry set, so:
  //   - PGN re-export preserves the tags (via _getVisualAnnotations)
  //   - The review board can render the annotations (when heatmap is off)
  //   - The stats page can count them in the visual annotations section
  //
  // If a moveIdx has BOTH auto-generated annotations (from
  // _computeAndCacheVisualAnnotations, called during executeMove) AND
  // imported annotations, the IMPORTED ones take precedence (they came
  // from the PGN author's explicit annotation, not from our heuristic).
  // v1.1.1 Phase 62: Mark imported entries with imported=true so
  //   _buildPGNString() knows to export them (auto-generated entries have
  //   imported=false and are skipped during PGN export).
  try{
    if(result.extractedAnnotations&&result.extractedAnnotations.length>0&&typeof _visualAnnotationsCache!=='undefined'){
      // v1.0.7 PHASE 19: Apply same placeholder offset as eval cache above.
      const _skippedIdx0A=(typeof _skippedMoveRecordIdx!=='undefined'&&_skippedMoveRecordIdx&&typeof _skippedMoveRecordIdx.has==='function'&&_skippedMoveRecordIdx.has(0));
      const _placeholderOffset=(moveRecords.length>0&&moveRecords[0]===null&&!_skippedIdx0A)?1:0;
      for(const _a of result.extractedAnnotations){
        const _idx=_a.moveIdx+_placeholderOffset;
        if(_idx>=0&&_idx<moveRecords.length){
          // Merge with any existing cache entry (e.g., if there were multiple
          // comments for the same move). Deduplicate by color+square /
          // color+from+to.
          // v1.1.1 Phase 62: Ensure imported flag is set to true.
          const _existing=_visualAnnotationsCache.get(_idx)||{csl:[],cal:[],imported:false};
          _existing.imported=true; // Mark as human-authored (from PGN import)
          const _cslSeen=new Set(_existing.csl.map(x=>x.color+x.square));
          for(const _c of _a.csl){
            const _k=_c.color+_c.square;
            if(!_cslSeen.has(_k)){
              _existing.csl.push({color:_c.color,square:_c.square});
              _cslSeen.add(_k);
            }
          }
          const _calSeen=new Set(_existing.cal.map(x=>x.color+x.from+x.to));
          for(const _c of _a.cal){
            const _k=_c.color+_c.from+_c.to;
            if(!_calSeen.has(_k)){
              _existing.cal.push({color:_c.color,from:_c.from,to:_c.to});
              _calSeen.add(_k);
            }
          }
          _visualAnnotationsCache.set(_idx,_existing);
        }
      }
    }
  }catch(e){console.warn('importPGN: visual annotations cache population failed',e);}

  // v1.0.4 Round-5 Rev48 NEW: Populate mr.comment from extracted free-text
  // comments. This preserves the human-readable annotation text from the
  // PGN so it can be:
  //   - Displayed inline in the move list / review mode
  //   - Re-exported in _buildPGNString() (so PGN round-trip is lossless)
  try{
    if(result.extractedComments&&result.extractedComments.length>0){
      // v1.0.7 PHASE 19: Apply same placeholder offset as eval cache above.
      const _skippedIdx0C=(typeof _skippedMoveRecordIdx!=='undefined'&&_skippedMoveRecordIdx&&typeof _skippedMoveRecordIdx.has==='function'&&_skippedMoveRecordIdx.has(0));
      const _placeholderOffset=(moveRecords.length>0&&moveRecords[0]===null&&!_skippedIdx0C)?1:0;
      for(const _c of result.extractedComments){
        const _idx=_c.moveIdx+_placeholderOffset;
        if(_idx>=0&&_idx<moveRecords.length&&moveRecords[_idx]){
          if(moveRecords[_idx].comment){
            // Append to existing comment (multiple comments for the same move)
            moveRecords[_idx].comment+=' | '+_c.comment;
          }else{
            moveRecords[_idx].comment=_c.comment;
          }
        }
      }
    }
  }catch(e){console.warn('importPGN: comment population failed',e);}

  render();
  // v1.0.3: Cache the original PGN text so the stats page can access the
  // complete PGN with all headers ([FEN], [SetUp], [TimeControl], [%clk]
  // comments, etc.) — not just the rebuilt move text from _buildPGNString().
  // v1.0.4 Rev24: We still cache the original PGN for the stats page, BUT
  // for PGN cache save (📚) we use _buildPGNString() which includes the
  // latest moveRecords + variations + [%eval] from the review cache.
  if(typeof _cachedOriginalPGN!=='undefined'){
    _cachedOriginalPGN=pgnText;
  }
  // v1.2.4 round-120 (R120-19): state success AND scope in one message.
  if(_pgnMultiGamePending){
    _pgnMultiGamePending=false;
    _pgnRavOverBudgetPending=false;
    showToast(T('pgn_imported_multi_game'),5000);
  }else if(_pgnRavOverBudgetPending){
    _pgnRavOverBudgetPending=false;
    showToast(T('pgn_imported_variations_omitted'),5000);
  }else if(_derived960FromFEN){
    showToast(T('chess960_from_fen_notice'),4000);
  }else{
    showToast(T('pgn_imported'),3000);
  }
  requestEngineEval();
  // v1.2.4 round-103 (T-02): 记录「这份缓存属于刚导入的这一局」。**必须写在成功
  //   路径上**：写在 [%eval] 写入处（try 内）的话，一旦后续抛错进入回滚，token 会
  //   停在失败那一局上，与回滚后的原局不匹配，反而把原局评估清掉。
  if(typeof _reviewGameToken==='function'&&typeof _reviewEvalCacheWriteToken==='function'){
    const _tok=_reviewGameToken();
    if(typeof _tok==='string'&&_tok!==''&&_tok!=='0:')_reviewEvalCacheWriteToken(_tok);
  }
  // v1.2.4 round-169 (#24): persist the imported player name only now that the import
  //   can no longer roll back.
  if(_pendingHumanNamePersist){
    try{if(typeof AndroidBridge!=='undefined'&&AndroidBridge.persistentSet)AndroidBridge.persistentSet('Regalia_humanName',_pendingHumanNamePersist);}catch(e){console.warn('[Tablebase]',e?.message?e.message:e);}
  }
  return true;                 // v1.2.4 round-94 (P1-39): explicit success
  }catch(e){
    console.error('importPGN: error during import',e);
    // v1.2.4 round-94 (P1-36): roll back EVERY piece of state the import
    //   touched before replay, then re-render. The user sees the original
    //   game, not a half-imported one.
    // v1.2.4 round-100 (T-05/T-27/T-32): the restore is now generated from
    //   the SAME manifest that produced the snapshot.
    //   v1.2.4 round-95 (C2 / CodeRabbit Major): CLEAR FIRST, RESTORE SECOND.
    //   round-94 restored the snapshot and THEN called _resetGameUIState(),
    //   which wipes _setupFEN / lastMove / reviewBaseState / the imported
    //   start-move number. For a game that began from a custom FEN the
    //   failed import therefore destroyed the [SetUp]/[FEN] anchor and the
    //   exported PGN could no longer be replayed.
    let _rollbackOk=true;
    let _rollbackRestored=false;
    try{
      if(_prevImport){
      // v1.2.4 round-103 (T-05): _resetGameUIState() clears gameClockTimerId, so
      //   note whether the tick interval was running BEFORE it runs.
      const _clockWasRunning=(typeof gameClockTimerId!=='undefined'&&gameClockTimerId!=null);
      if(typeof _resetGameUIState==='function')_pgnImportSelfReset();
      for(const _rf of _IMPORT_ROLLBACK_FIELDS){
        try{_rf[3](_prevImport[_rf[0]]);}
        catch(e){_rollbackOk=false;console.warn('[Tablebase] rollback field "'+_rf[0]+'" failed:',e?.message?e.message:e);}
      }
      // v1.2.4 round-103 (T-05): the manifest restores the clock VALUES, but the
      //   tick interval _resetGameUIState() destroyed was never restarted — a
      //   restored timed game stopped counting down and never detected a flag
      //   fall. Restart only when it WAS running and the restored game is timed
      //   and not already expired. Same 200ms setup as initGameClocks() and the
      //   undo/redo restore in ui-interactions.js.
      if(_clockWasRunning&&typeof gameClocks!=='undefined'&&gameClocks
      &&(typeof gameClockExpired==='undefined'||!gameClockExpired)
      &&typeof _tickGameClock==='function'&&typeof gameClockTimerId!=='undefined'){
        if(gameClockTimerId){clearInterval(gameClockTimerId);setGameClockTimerId(null);}
        setGameClockTimerId(setInterval(_tickGameClock,200));
      }
      if(typeof render==='function')render();
      // v1.2.4 round-104 (T-04): the rollback restores isAIThinking from the
      //   snapshot, but _resetGameUIState() already set it false, invalidated the
      //   AI request epoch and killed the safety timer (ui.js:5613-5620). So a
      //   restored TRUE means "the AI was thinking when the import started" with NO
      //   search in flight — and doAIMove() returns early while isAIThinking is true,
      //   so the original game sat at the AI's turn forever with no pending request.
      //   Clear the stale flag and re-dispatch; doAIMove() self-guards on gameOver /
      //   reviewMode / setupMode / currentTurn / showDrawClaimPrompt.
      //   _aiRetryCount is reset too: the interrupted search's retry budget must not
      //   make the fresh dispatch give up immediately.
      if(typeof isAIThinking!=='undefined'&&isAIThinking){
        try{
          if(typeof _invalidateAiRequest==='function')_invalidateAiRequest('import-rollback');
          if(typeof setIsAIThinking==='function')setIsAIThinking(false);
          else console.warn('[Tablebase] setIsAIThinking missing — AI may stay stuck');
          if(typeof setAiBarInfo==='function')setAiBarInfo('');
          if(typeof setAiRetryCount==='function')setAiRetryCount(0);
          if(typeof render==='function')render();
          if(typeof doAIMove==='function')doAIMove();
        }catch(e){
          console.warn('[Tablebase] rollback AI re-dispatch failed:',e?.message?e.message:e);
        }
      }
      _rollbackRestored=true;
      }else if(_identityTouched){
      // v1.2.4 round-103 (T-07): the snapshot was never taken, but THIS call had
      //   already switched the variant identity (and may have cleared the eval
      //   cache). Restore just those fields from the pre-import holders instead
      //   of leaving the game tagged Chess960 with an empty cache.
      for(const _rf of _IMPORT_ROLLBACK_FIELDS){
        const _n=_rf[0];
        if(_n!=='gameVariant'&&_n!=='gameSPID'&&_n!=='_engineChess960Mode'&&_n!=='_reviewEvalCache')continue;
        // v1.2.4 round-104 (T-05): only restore the eval cache when THIS import
        //   actually cleared it. Before that point _preImportEvalCache is still
        //   null and the restorer would clear the original evals for nothing.
        if(_n==='_reviewEvalCache'&&!_evalCacheCleared)continue;
        try{_rf[3](_rf[2]());}
        catch(e){_rollbackOk=false;console.warn('[Tablebase] rollback field "'+_n+'" failed:',e?.message?e.message:e);}
      }
      if(typeof render==='function')render();
      _rollbackRestored=true;
      }
    }catch(error){
      _rollbackOk=false;
      console.warn('[Tablebase] import rollback failed:',error?.message?error.message:error);
    }
    // v1.2.4 round-100 (T-05): the toast must describe what ACTUALLY
    //   happened. The old code showed "已恢复原对局 / previous game restored"
    //   UNCONDITIONALLY — even when the rollback itself threw, i.e. when the
    //   user's game was left in a hybrid state and nothing was restored.
    //   The "restored" message belongs to the success branch; a failed
    //   rollback gets its own bilingual message.
    // v1.2.4 round-103 (T-07): the toast must describe what ACTUALLY happened.
    //   When _prevImport was null and nothing had been touched, the old code
    //   still said "已恢复原对局" although NOTHING was restored.
    showToast(T((_rollbackRestored&&_rollbackOk)?'pgn_import_failed_restored':'pgn_import_failed_not_restored'),3000);
    return false;              // v1.2.4 round-94 (P1-39): explicit failure
  }
}

// ---------------------------------------------------------------------------
// v1.2.4 round-112 (O-04): the Web Worker that parses large PGNs.
// ---------------------------------------------------------------------------
// The worker source is built from the LIVE source text of the two pure
// functions that make up the parse's text stage (_pgnFirstGameSplit +
// _parsePGNText). Function.prototype.toString() is specified to return the
// function's source text, so the worker runs BYTE-IDENTICAL code to the main
// thread — there is no second copy of the parser that could drift.
// The SAN replay stays on the main thread: it produces the post-move states
// that importPGN stores, and those are live game states.
//
// Why a Blob URL and not a separate worker file:
//   chess.html is loaded from file:///android_asset/chess.html, where
//   `new Worker('file://...')` is refused by the WebView (a file:// document
//   has an opaque origin and may not load a file:// script), and
//   build-chess.py's module list is fixed — no new asset may be added.
//   A blob: URL is minted by the page itself, so it inherits the page's
//   origin and needs no extra asset.
//   The pattern is already in production in this app: stats.html runs its
//   heatmap worker from a blob: URL under file:///android_asset/stats.html.
//   stats.html keeps an explicit `worker-src blob:` CSP directive; chess.html
//   has no worker-src, so the CSP fallback chain applies
//   (worker-src -> child-src -> script-src -> default-src) and chess.html's
//   script-src already allows blob:.
//   If the worker cannot be created (old WebView, blocked blob:, no Worker)
//   the import falls back to the synchronous parser — identical behaviour to
//   the pre-O-04 path, only slower.
const _PGN_WORKER_MIN_BYTES=65536;   // below this the synchronous fast path wins
const _PGN_WORKER_TIMEOUT_MS=30000;  // the historical workerParsePGN budget
let _pgnWorker=null;
let _pgnWorkerUrl=null;
let _pgnWorkerReqId=0;
let _pgnWorkerSupported=(typeof Worker!=='undefined')&&(typeof Blob!=='undefined')&&
                        (typeof URL!=='undefined')&&(typeof URL.createObjectURL==='function');
// v1.2.4 round-112 (O-04): the import generation. Every importPGNAsync call
//   claims a generation; an async import that resolves after a newer import
//   has started is STALE and is DISCARDED instead of being applied over the
//   newer game. This is the same "discard the outdated result" contract the
//   PGN-cache importer uses at its call site (ui.js _pgnCacheImportEpoch) —
//   but it now covers the parse itself, which is the part that became
//   asynchronous.
let _pgnImportGeneration=0;

// v1.2.4 round-112 (O-04): the worker source. The two functions below are the
//   LIVE source of the main-thread parser; they are self-contained (the text
//   stage calls nothing but _pgnFirstGameSplit and the standard built-ins),
//   which is what lets them run in a worker with no other bundle code.
function _pgnWorkerSource(){
  return [
    "'use strict';",
    // v1.2.4 round-124 (B8-07 / B9-02): the splitter's tag helpers must travel with
    //   it — the worker only gets these toString() sources, and a missing helper
    //   made every worker parse fail with "is not defined" (caught by o04 in CI).
    _pgmLeadingTagsEnd.toString(),
    _pgmStripTrailingComments.toString(),
    // v1.2.4 round-171 (#46/#50): mainline-result split helper travels with the splitter.
    _pgmResultSplit.toString(),
    _pgnFirstGameSplit.toString(),
    // v1.2.4 round-154 (N37-N39): _parsePGNText normalizes through this helper before it
    //   splits, so the worker needs its source text too.
    _pgnNormalizeText.toString(),
    // v1.2.4 round-166 (R-03): _pgnNormalizeText calls this linear move-number helper;
    //   a worker source list without it made every worker parse fail with
    //   "_spaceAfterMoveNumDots is not defined" and fall back to the sync parser (o04).
    _spaceAfterMoveNumDots.toString(),
    // v1.2.4 round-167 (K33): _parsePGNText's comment pass scans move numbers with this helper.
    _spaceAfterMoveNumDotsPgn.toString(),
    // v1.2.4 round-156 (N01/N02/N18/N19): the text stage reads its metadata through this
    //   shared header-tag parser, so the worker must carry its source text as well.
    _pgnHeaderTags.toString(),
    // v1.2.4 round-158 (N13/N14/N42/N44/N45): text stage's tag cleanup and game-result read.
    _pgnCleanMoveText.toString(),
    _pgnGameResult.toString(),
    _parsePGNText.toString(),
    "self.onmessage=function(e){",
    "  var d=(e&&e.data)||{};",
    "  try{",
    "    var r=_parsePGNText(d.text);",
    "    self.postMessage({ok:true,id:d.id,len:d.len,head:d.head,result:r});",
    "  }catch(err){",
    "    self.postMessage({ok:false,id:d.id,len:d.len,head:d.head,error:String((err&&err.message)||err)});",
    "  }",
    "};"
  ].join('\n');
}

// v1.2.4 round-113 (R-30): one request owns the worker, its listeners, timer
// and Blob URL. A request is never left pending after cancellation.
let _pgnWorkerRequest=null;
function _getPgnWorker(){
  if(!_pgnWorkerSupported)return null;
  if(_pgnWorker)return _pgnWorker;
  let _url=null;
  try{
    const _blob=new Blob([_pgnWorkerSource()],{type:'application/javascript'});
    _url=URL.createObjectURL(_blob);
    const _w=new Worker(_url);
    _pgnWorker=_w;
    _pgnWorkerUrl=_url;
    return _w;
  }catch(e){
    // Worker construction can fail AFTER createObjectURL succeeded. Revoke the
    // local URL here; assigning only the success path used to leak that Blob.
    if(_url){try{URL.revokeObjectURL(_url);}catch(_e){} _url=null;}
    _pgnWorker=null;_pgnWorkerUrl=null;
    console.warn('[Tablebase] PGN worker unavailable — falling back to the synchronous parser:',e?.message?e.message:e);
    _pgnWorkerSupported=false;
    return null;
  }
}

// Stop the worker and release its blob URL. Safe to call more than once.
function _pgnTerminateWorker(){
  const _w=_pgnWorker;
  _pgnWorker=null;
  if(_w){try{_w.terminate();}catch(e){}}
  if(_pgnWorkerUrl){
    try{URL.revokeObjectURL(_pgnWorkerUrl);}catch(e){}
    _pgnWorkerUrl=null;
  }
}

function _pgnFinishWorkerRequest(req,value){
  if(!req||req.done)return;
  req.done=true;
  if(req.timer!==null){try{clearTimeout(req.timer);}catch(e){} req.timer=null;}
  if(req.onMessage){try{req.worker.removeEventListener('message',req.onMessage);}catch(e){} req.onMessage=null;}
  if(req.onError){try{req.worker.removeEventListener('error',req.onError);}catch(e){} req.onError=null;}
  if(_pgnWorkerRequest===req)_pgnWorkerRequest=null;
  // Every terminal path releases the same resources. In particular, timeout
  // and parse/worker errors cannot leave a busy worker for the next import.
  _pgnTerminateWorker();
  req.resolve(value);
}

function _pgnCancelWorkerRequest(){
  const req=_pgnWorkerRequest;
  if(req)_pgnFinishWorkerRequest(req,{ok:false,cancelled:true});
  else _pgnTerminateWorker();
}

// Resolve {ok:true,result,len,head} on success, null for a retryable worker
// failure, or {cancelled:true} when superseded/cancelled. Exactly one terminal
// path settles the request and releases its worker, listeners, timer and URL.
function _pgnParseInWorker(pgnText){
  _pgnCancelWorkerRequest();
  return new Promise(function(resolve){
    const _w=_getPgnWorker();
    if(!_w){resolve(null);return;}
    const req={id:++_pgnWorkerReqId,worker:_w,resolve:resolve,done:false,
      timer:null,onMessage:null,onError:null};
    _pgnWorkerRequest=req;
    req.timer=setTimeout(function(){
      console.warn('[Tablebase] PGN worker timed out — falling back to the synchronous parser');
      _pgnFinishWorkerRequest(req,null);
    },_PGN_WORKER_TIMEOUT_MS);
    req.onMessage=function(e){
      const _d=(e&&e.data)||{};
      if(req.done||_d.id!==req.id)return;
      if(!_d.ok){
        console.warn('[Tablebase] PGN worker reported a parse error — falling back to the synchronous parser:',_d.error);
        _pgnFinishWorkerRequest(req,null);
        return;
      }
      _pgnFinishWorkerRequest(req,{ok:true,result:_d.result,len:_d.len,head:_d.head});
    };
    req.onError=function(e){
      console.warn('[Tablebase] PGN worker failed — falling back to the synchronous parser:',(e&&e.message)||e);
      _pgnFinishWorkerRequest(req,null);
    };
    _w.addEventListener('message',req.onMessage);
    _w.addEventListener('error',req.onError);
    try{
      _w.postMessage({id:req.id,text:pgnText,len:pgnText.length,head:pgnText.slice(0,256)});
    }catch(e){
      console.warn('[Tablebase] PGN worker postMessage failed — falling back to the synchronous parser:',e?.message?e.message:e);
      _pgnFinishWorkerRequest(req,null);
    }
  });
}

// v1.2.4 round-112 (O-04): the multi-game notice, raised on the MAIN thread
//   (the text stage may run in a worker, where showToast/T do not exist).
// v1.2.4 round-120 (R120-19): the scope notice used to be raised here and then
//   immediately REPLACED by the "imported" toast, so the user never learned
//   that only the first game of a multi-game PGN was imported. The flag is
//   recorded here and the success toast states BOTH facts; importPGN() clears
//   it so a failed import cannot leak the notice into the next one.
let _pgnMultiGamePending=false;
function _pgnNotifyMultiGame(multiGame){
  _pgnMultiGamePending=!!multiGame;
}
// v1.2.4 round-192 (V-01): the RAV-budget notice is also raised on the MAIN
//   thread, because the worker's _parsePGNText only returns the overBudget bit.
let _pgnRavOverBudgetPending=false;
function _pgnNotifyRavOverBudget(overBudget){
  _pgnRavOverBudgetPending=!!overBudget;
}

// v1.2.4 round-112 (O-04): replay the diagnostics the text stage collected
//   (it runs in a worker, whose console is not the page console).
function _pgnLogParseWarnings(warnings){
  if(!warnings||!warnings.length)return;
  for(const _w of warnings){
    try{console.warn(_w);}catch(e){}
  }
}

// v1.2.4 round-112 (O-04): pick the parse source. `preText` is a
//   worker-produced text-stage result; it is used ONLY when it provably
//   belongs to this pgnText (same length AND same first 256 characters),
//   otherwise the synchronous parse runs. A stale or mismatched result can
//   therefore never be applied to the wrong game.
function _importPGNParse(pgnText,preText){
  // v1.2.4 round-152 (P06): explicit three-stage check — identity, ok status, then result.
  //   Prevents re-running the text parse when the Worker returns {ok:true,result:null}.
  if(preText&&preText.len===pgnText.length&&preText.head===pgnText.slice(0,256)){
    if(preText.ok!==true)return _parsePGN(pgnText);
    if(!preText.result)return null;
    const _t=preText.result;
    _pgnNotifyMultiGame(_t.multiGame);
    _pgnNotifyRavOverBudget(_t.overBudget);
    _pgnLogParseWarnings(_t.warnings);
    return _replayPGNText(_t);
  }
  return _parsePGN(pgnText);
}

// v1.2.4 round-112 (O-04): the synchronous import wrapper. `preText` is the
//   worker-produced text-stage result (null → parse it here).
function _importPGNSync(pgnText,preText){
  try{
    return (importPGN(pgnText,preText)===true);
  }catch(e){
    console.error('importPGNAsync: sync import failed',e);
    try{showToast(T('pgn_invalid'),3000);}catch(_e){}
    return false;
  }
}

// v1.2.4 round-112 (O-04): cancel an in-flight PGN import.
//   Bumping the generation makes every pending import stale, so its result is
//   discarded instead of being applied; the worker is terminated so the parse
//   stops burning CPU. The user's game is left exactly as it was.
//   Returns true — the cancellation was applied (every pending import is now
//   stale). Calling it with no import in flight is a harmless no-op.
// v1.2.4 round-121 (R121-05): how many times an import was CANCELLED (by a
//   new game, a new pick, a new import). A caller that started an import can
//   compare this counter to tell a user cancellation from a parse failure —
//   cancelPGNImport() settles the pending promise with false, exactly like a
//   failed parse, so the counter is the only way to distinguish them.
//   The counter lives on window (same convention as window._clockPauseStart):
//   round114-pgn-worker-lifecycle-test.js extracts cancelPGNImport() ALONE into
//   a bare VM context, where a module-level `let` does not exist.
function pgnImportCancelCount(){return (typeof window!=='undefined'&&window._pgnImportCancelCount)||0;}
// v1.2.4 round-122 (R122-02): 导入自身的提交/回滚也会走到这里（importPGN → _resetGameUIState），
//   那不是「用户取消」，不计入取消计数——否则每一次成功的缓存导入都会被判为被取消。
function _pgnImportSelfReset(){
  if(typeof window!=='undefined')window._pgnImportSelfCommit=true;
  try{_resetGameUIState();}
  finally{if(typeof window!=='undefined')window._pgnImportSelfCommit=false;}
}
function cancelPGNImport(){
  _pgnImportGeneration++;
  if(typeof window!=='undefined'&&!window._pgnImportSelfCommit){
    window._pgnImportCancelCount=(window._pgnImportCancelCount||0)+1;
  }
  _pgnCancelWorkerRequest();
  return true;
}

// v1.2.4 round-123 (R123-19): mark the caller's token as SUPERSEDED. A superseded
//   import resolves false exactly like a parse failure, so the boolean alone cannot
//   tell them apart; the token carries that difference (the cache import stays
//   silent instead of reporting a false "import failed").
function _pgnMarkSuperseded(token){if(token)token.superseded=true;}

// v1.0.8 PHASE 34: Async PGN import with worker offloading + loading indicator.
//   v1.0.8 PHASE 35: now resolves with a boolean success flag so callers can
//     distinguish success from failure (importPGN returns void but shows its
//     own error toast on invalid PGN; the boolean lets callers avoid showing
//     a misleading success toast).
//   Returns Promise<boolean>: true = import succeeded, false = import failed
//   (invalid PGN). The caller should check the flag before showing success UI.
//   v1.2.4 round-123 (R123-19): the optional second argument `token` (an object)
//     is marked `superseded=true` when a NEWER import took over — the promise
//     still resolves false, but the caller can tell "superseded" from "failed"
//     and stay silent instead of reporting a bogus import error.
//   v1.2.4 round-112 (O-04): the text stage of a LARGE PGN is parsed in a Web
//     Worker, so the UI thread stays responsive. Small PGNs keep the
//     synchronous fast path (a worker round-trip costs more than parsing a
//     few hundred bytes). Both paths produce the same result — the worker
//     runs the very same source text.
// v1.2.4 round-160 (N13): a review exit skipped the old game's resume for the cache import.
//   The import that took over owns that obligation: only a request that is NOT superseded and
//   leaves the same live game behind (failure rollback) resumes eval + AI; a replaced game
//   just drops the obligation.
function _pgnSettleReviewExitResume(ok,superseded){
  const _w=(typeof window!=='undefined')?window:null;
  if(!_w||_w._reviewExitResumeState==null)return;
  if(typeof gameState!=='undefined'&&gameState!==_w._reviewExitResumeState){_w._reviewExitResumeState=null;return;}
  if(superseded)return;
  _w._reviewExitResumeState=null;
  // v1.2.4 round-161 (N22): the skipped exitReview clock resume belongs to the SAME
  //   obligation — when the failed import leaves the old game live, its clock must be
  //   rebased here too, or _tickGameClock deducts the whole parse window at once.
  if(!ok&&typeof _resumeGameAfterReviewExit==='function'){
    // v1.2.4 round-164: the helper guards reviewMode and resumes the clock only when the
    //   old game is actually live (not when the user re-entered review while importing).
    _resumeGameAfterReviewExit();
  }
}
function importPGNAsync(pgnText,token){
  if(!pgnText||typeof pgnText!=='string')return Promise.resolve(false);
  // v1.2.4 round-121 (R121-06): a newer paste / cache import is ACCEPTED here,
  //   so a SAF file read still pending natively is stale from this moment on —
  //   it must not be able to cancel this import when it finally returns.
  if(typeof invalidatePGNFileRequest==='function')invalidatePGNFileRequest();
  // Starting another import supersedes ANY older request, including when this
  // one takes the small synchronous fast path. The old promise settles at once.
  _pgnCancelWorkerRequest();
  const _gen=++_pgnImportGeneration;
  // Show loading indicator
  try{showToast(T('importing_pgn'),4500);}catch(e){console.warn('[Tablebase]',e?.message?e.message:e);}
  // v1.2.4 round-112 (O-04): small PGN → the synchronous fast path. The
  //   50ms setTimeout yield (so the toast paints before the heavy parse) is
  //   retained.
  if(pgnText.length<=_PGN_WORKER_MIN_BYTES){
    return new Promise(function(resolve){
      setTimeout(function(){
        if(_gen!==_pgnImportGeneration){_pgnMarkSuperseded(token);_pgnSettleReviewExitResume(false,true);resolve(false);return;}   // superseded
        const _ok=_importPGNSync(pgnText,null);
        _pgnSettleReviewExitResume(_ok,false);
        resolve(_ok);
      },50); // 50ms yield for UI paint
    });
  }
  // v1.2.4 round-112 (O-04): large PGN → the text stage runs in the worker.
  //   If the worker is unavailable or fails, the synchronous parser takes
  //   over, so the import outcome is the same either way.
  return _pgnParseInWorker(pgnText).then(function(_pre){
    if(_pre&&_pre.cancelled){_pgnMarkSuperseded(token);_pgnSettleReviewExitResume(false,true);return false;}   // no fallback after cancel
    if(_gen!==_pgnImportGeneration){_pgnMarkSuperseded(token);_pgnSettleReviewExitResume(false,true);return false;}   // superseded
    const _ok=(_pre&&_pre.ok)?_importPGNSync(pgnText,_pre):_importPGNSync(pgnText,null);
    _pgnSettleReviewExitResume(_ok,false);
    return _ok;
  },function(){
    if(_gen!==_pgnImportGeneration){_pgnMarkSuperseded(token);_pgnSettleReviewExitResume(false,true);return false;}
    const _ok=_importPGNSync(pgnText,null);
    _pgnSettleReviewExitResume(_ok,false);
    return _ok;
  });
}

// v1.2.4 round-120 (R120-11): identity of the outstanding SAF file read.
//   The native callback used to carry NO identity, so a slow read could land
//   after the user had already started a new game (or picked another file) and
//   overwrite it — cancelPGNImport() cannot help, it only invalidates imports
//   that already entered JS, and importPGNAsync() allocates a FRESH generation
//   for the late callback. Every pick therefore gets an id; the callback must
//   present the id that is still active, and _resetGameUIState() (the shared
//   new-game / FEN-import / PGN-import funnel) clears the active id.
let _pgnFileRequestSeq=0;
let _pgnFileRequestActive=null;
// v1.2.4 round-124 (B7-06): the id that was active BEFORE the current pick, so
//   a cancelled pick can hand it back and an earlier read that is still running
//   is not silently discarded.
let _pgnFileRequestPrev=null;
// v1.2.4 round-124 (B10-05): _pgnFileRequestPrev as it was BEFORE the current pick was
//   requested — a refused / failed pick must restore BOTH fields, or a later cancel
//   hands the still-running earlier read back to itself.
let _pgnFileRequestPrevBeforePick=null;
// v1.2.4 round-124 (B10-03): a read that arrived while a NEWER pick is still
//   unconfirmed. It is replayed when that pick is cancelled / fails to start, and
//   dropped once the newer pick confirms a valid file.
// v1.2.4 round-126: EVERY earlier read is kept by request id — the single prev slot
//   dropped A when it arrived after B and C had been picked.
let _pgnFileReadStashed=new Map();
// v1.2.4 round-158 (N46/N47): request ids that failed / could not be verified while still
//   reachable; restoring the chain skips them so an older stashed read can still replay.
let _pgnFileReadFailed=new Set();
// v1.2.4 round-136: the stash is keyed by request id — a body whose id can no longer be reached
//   by the chain (active / prev / prevBeforePick) can never be replayed and must not stay alive.
// v1.2.4 round-158 (N18/N19): stash acceptance and pruning share this exact reachability set.
function _pgnReachableFileRequests(){
  const _keep=new Set([_pgnFileRequestActive,_pgnFileRequestPrev,_pgnFileRequestPrevBeforePick]);
  // v1.2.4 round-156 (N03/N04): a cancelled / failed newer pick restores the chain from
  //   _pgnFilePickUndo (including its nested snapshots), so those bodies are still reachable.
  for(let _u=_pgnFilePickUndo;_u;_u=_u.prevUndo||null){
    _keep.add(_u.active);_keep.add(_u.prev);_keep.add(_u.prevBeforePick);
  }
  return _keep;
}
function _pruneStashedPgnReads(){
  const _keep=_pgnReachableFileRequests();
  for(const _k of Array.from(_pgnFileReadStashed.keys())){
    if(!_keep.has(_k))_pgnFileReadStashed.delete(_k);
  }
  for(const _k of Array.from(_pgnFileReadFailed)){
    if(!_keep.has(_k))_pgnFileReadFailed.delete(_k);
  }
}
function _replayStashedPgnRead(){
  const _id=_pgnFileRequestActive;
  if(_id==null||!_pgnFileReadStashed.has(_id))return;
  const _content=_pgnFileReadStashed.get(_id);
  _pgnFileReadStashed.delete(_id);
  onPGNFileRead(_content,_id);
}
// v1.2.4 round-154 (B20/N43/N44): the chain as it was BEFORE the last pick was requested.
//   Rolling forward one slot (active=prev, prev=prevBeforePick) dropped the pick before
//   that, so its stashed read could never be replayed again — even though the native side
//   had refused the new pick and no file of its own ever existed.
let _pgnFilePickUndo=null;
function _restorePgnRequestsAfterFailedPick(){
  // v1.2.4 round-158 (N46/N47): roll back past requests already known to have failed, so an
  //   older stashed read stays reachable and is replayed once it is the active request.
  for(;;){
    const _u=_pgnFilePickUndo;
    _pgnFilePickUndo=null;
    if(_u&&_u.req!=null&&_u.req===_pgnFileRequestActive){
      // The refused / failed pick never owned a read: put ALL THREE fields back, drop only
      // the body stashed under its own (now dead) id, and keep the earlier ones replayable.
      _pgnFileRequestActive=_u.active;
      _pgnFileRequestPrev=_u.prev;
      _pgnFileRequestPrevBeforePick=_u.prevBeforePick;
      // v1.2.4 round-156 (N22/N23): the snapshot this pick overwrote belongs to an earlier
      //   still-pending pick — restore it instead of discarding its rollback data.
      _pgnFilePickUndo=_u.prevUndo||null;
      _pgnFileReadStashed.delete(_u.req);
      _pgnFileReadFailed.delete(_u.req);
    }else{
      _pgnFileRequestActive=_pgnFileRequestPrev;
      _pgnFileRequestPrev=_pgnFileRequestPrevBeforePick;
      _pgnFileRequestPrevBeforePick=null;
    }
    if(_pgnFileRequestActive==null||!_pgnFileReadFailed.has(_pgnFileRequestActive))break;
  }
  _replayStashedPgnRead();
  _pruneStashedPgnReads();
}
// v1.2.4 round-124 (B10-03): the newest pick did NOT confirm a valid file, so the
//   previous request stays active — its read may still arrive and must not be lost.
function _pgnFileReadUnconfirmed(){
  // v1.2.4 round-153 (O07): restore the WHOLE chain like a failed pick — dropping
  //   _pgnFileRequestPrevBeforePick stranded an earlier read (A) when B was also
  //   invalid, so A could never be replayed. active=prev keeps the single-pick case.
  _restorePgnRequestsAfterFailedPick();
}
function onPGNImportCancelled(requestId){
  if(requestId==null||requestId!==_pgnFileRequestActive)return;
  // v1.2.4 round-134: restore the WHOLE chain like the failed-pick path — clearing
  //   _pgnFileRequestPrev stranded an earlier stashed read that only that id can replay.
  _restorePgnRequestsAfterFailedPick();
}
// v1.2.4 round-124 (B10-02): the native side reports an ASYNC start failure WITH the
//   request id. Only the still-active pick gives the previous request back — a newer
//   pick or a new game must not be overwritten.
function onPGNFilePickerStartFailed(requestId){
  if(requestId==null||requestId!==_pgnFileRequestActive)return;
  _restorePgnRequestsAfterFailedPick();
}
function setPgnFileRequestActive(v){_pgnFileRequestActive=v;}
function invalidatePGNFileRequest(){
  _pgnFileRequestActive=null;_pgnFileRequestPrev=null;
  // v1.2.4 round-159 (N24/N46): drop the rollback chain too, otherwise _pgnReachableFileRequests
  //   still reports invalidated ids reachable for a late read.
  _pgnFileRequestPrevBeforePick=null;_pgnFilePickUndo=null;_pgnFileReadStashed.clear();
  _pgnFileReadFailed.clear();
}

// Import PGN from file (SAF)
function importPGNFile(){
  // v1.2.4 round-123 (R123-21): remember the previous request id — when the native
  //   side REFUSES the picker (another picker is still pending) it returns false
  //   and no read will ever arrive for the new id, so the old id must stay
  //   active or its read would be discarded as "superseded".
  // v1.2.4 round-154 (B20/N43/N44): remember the WHOLE chain before this pick, so a
  //   refusal can be undone as a whole. The stash is pruned only once the pick is
  //   ACCEPTED: pruning here dropped the read of the pick before the previous one, which
  //   the refusal then could no longer reach.
  const _prev=_pgnFileRequestActive;
  const _prevPrev=_pgnFileRequestPrev;
  // v1.2.4 round-156 (N22/N23): keep the snapshot of an earlier pick that is still pending,
  //   so a refused pick restores that snapshot instead of losing its rollback chain.
  const _prevUndo=(_pgnFilePickUndo&&_pgnFilePickUndo.req!=null&&_pgnFilePickUndo.req===_prev)?_pgnFilePickUndo:null;
  _pgnFilePickUndo={req:null,active:_prev,prev:_prevPrev,prevBeforePick:_pgnFileRequestPrevBeforePick,prevUndo:_prevUndo};
  _pgnFileRequestPrev=_prev;
  _pgnFileRequestPrevBeforePick=_prevPrev;
  try{
    if(typeof AndroidBridge!=='undefined'&&typeof AndroidBridge.openPGNFilePicker==='function'){
      const _req='pgnfile-'+(++_pgnFileRequestSeq);
      _pgnFilePickUndo.req=_req;
      _pgnFileRequestActive=_req;
      // v1.2.4 round-122 (R122-04): 打开选择器不再取消仍在解析的旧导入（用户取消选择器时
      //   旧导入必须还能继续）。旧解析若先提交，_resetGameUIState() 不会作废这个更新的请求 id
      //   （见 ui.js 的 invalidatePGNFileRequest 调用）；新文件真正到达时才在 onPGNFileRead 里取消旧导入。
      const _started=AndroidBridge.openPGNFilePicker(_req);
      // v1.2.4 round-123 (R123-21): only an EXPLICIT false (refused / failed to
      //   start) gives the request id back — an undefined return (older native
      //   side) keeps the new id.
      // v1.2.4 round-124 (B10-05): a refused pick must restore BOTH fields. With A
      //   reading and B open, requesting C overwrote prev with B; restoring only the
      //   active id made a later "cancel B" hand B back to itself and A's read was
      //   discarded. An ASYNC start failure arrives on
      //   onPGNFilePickerStartFailed(requestId) and restores the same way.
      if(_started===false)_restorePgnRequestsAfterFailedPick();
      else _pruneStashedPgnReads();   // accepted: the chain moved, older stashes are unreachable
    }else{
      _restorePgnRequestsAfterFailedPick();
      showToast(T('engine_unavailable_bridge'),3000);
    }
  }catch(e){
    _restorePgnRequestsAfterFailedPick();
    showToast(T('engine_unavailable_bridge'),3000);
  }
}

// Callback from Java when PGN file content is read via SAF
function onPGNFileRead(content,requestId){
  try{
  // v1.2.4 round-120 (R120-11): drop a read that a newer action superseded.
  //   Both branches below (FEN and PGN) are gated, so a stale file can change
  //   NOTHING about the current game. A callback without an id (pre-round-120
  //   native side) keeps the old behaviour.
  if(requestId!=null&&requestId!==_pgnFileRequestActive){
    // v1.2.4 round-126: a newer pick is still UNCONFIRMED, so this earlier read must not
    //   be lost — keep it by request id; a later cancel/failure of the newer pick replays
    //   it, and a confirmed newer file drops the whole stash.
    // v1.2.4 round-131: keep the body ONLY while that request can still be restored — a
    //   read that lands after a new game invalidated every id must be dropped.
    // v1.2.4 round-133: recoverability is decided by THIS request id — a read whose id is
    //   neither the pending predecessor nor the one before it can never be replayed.
    // v1.2.4 round-158 (N18/N19): accept exactly what _pruneStashedPgnReads keeps reachable.
    if(_pgnReachableFileRequests().has(requestId)){
      _pgnFileReadStashed.set(requestId,content);
    }else{
      console.warn('[Tablebase] discarding a superseded PGN file read:',requestId);
    }
    return;
  }
  if(!content||typeof content!=='string'){_pgnFileReadUnconfirmed();showToast(T('pgn_invalid'),3000);return;}
  // Sanitize: remove control characters that might remain after Java-side cleanup
  // v1.2.4 round-154 (B22/N49): normalize CRLF/CR like the text stage does, BEFORE the
  //   FEN sniff and the pre-check read the text — a ';' comment only ends at '\n', so a
  //   CR-only file had every move after its first comment treated as comment text.
  const sanitized=content.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g,'').replace(/\r\n?/g,'\n');
  if(!sanitized.trim()){_pgnFileReadUnconfirmed();showToast(T('pgn_invalid'),3000);return;}
  // Always try PGN import. FEN-only files should use the FEN import button.
  // Check if the content looks like a FEN (8 ranks separated by /) vs PGN (has move text)
  const firstLine=sanitized.trim().split('\n')[0].trim();
  const looksLikeFEN=firstLine.includes('/')&&firstLine.split('/').length===8&&!firstLine.includes('[')&&!firstLine.includes('(');
  // v1.2.4 round-125: commit the replacement ONLY after the new content parses as a
  //   FEN or carries PGN movetext / tags. A non-empty but unparseable file used to
  //   clear the pending request, drop the stashed earlier read and cancel the
  //   in-flight import BEFORE it was looked at — the earlier pick was then lost too.
  const _looksValid=looksLikeFEN?fenToState(sanitized.trim())!==null:_pgnLooksParseable(sanitized);
  if(_looksValid===false){
    _pgnFileReadUnconfirmed();showToast(T('pgn_invalid'),3000);return;
  }
  // v1.2.4 round-156 (N05/N06/N24/N25): unverified (probe budget exhausted) must not
  //   clear the request chain or cancel the import in flight.
  // v1.2.4 round-158 (N20): so do not roll back / replay an older stashed read here either;
  //   mark the id unrecoverable so a later chain restore skips it.
  // v1.2.4 round-159 (N22/N23/N25): budget exhaustion is not a valid file, but it must not end
  //   the import silently either; the chain / in-flight import stay untouched.
  if(_looksValid===null){if(requestId!=null)_pgnFileReadFailed.add(requestId);showToast(T('pgn_invalid'),3000);return;}
  // v1.2.4 round-124 (B10-03): this pick confirmed a valid file — the request is
  //   consumed and an older stashed read is stale now.
  _pgnFileRequestActive=null;
  _pgnFileRequestPrev=null;
  _pgnFileRequestPrevBeforePick=null;
  _pgnFilePickUndo=null;
  _pgnFileReadStashed.clear();
  _pgnFileReadFailed.clear();
  // v1.2.4 round-122 (R122-04): 新文件真正到达才取消仍在解析的旧导入
  // v1.2.4 round-123 (R123-18): 校验通过之后才取消——一个空/无效的文件不得摧毁
  //   正在解析的大棋谱（取消放在校验之前会让两份棋谱都不加载）。
  if(typeof cancelPGNImport==='function')cancelPGNImport();
  if(looksLikeFEN){
    _applyImportedFEN(sanitized.trim());
  }else{
    // v1.0.8 PHASE 34: use async import with worker offloading for large files
    // v1.2.3 round-53 (S9383): void-marks the intentional fire-and-forget —
    //   the returned promise never rejects (importPGNAsync resolves false and
    //   shows its own error toast on failure) and the caller has no use for
    //   the boolean result, so the call is explicitly marked as ignored.
    if(typeof importPGNAsync==='function'){
      void importPGNAsync(sanitized);
    }else{
      importPGN(sanitized);
    }
  }
  }catch(e){
    console.error('onPGNFileRead: error processing file',e);
    showToast(T('pgn_invalid'),3000);
  }
}

// v1.2.4 round-123 (R123-20): the native side reports a failed / truncated file
//   read WITH the request id, so a read that a newer action superseded cannot
//   overwrite the current import's feedback (showToast is a single slot).
// v1.2.4 round-125: a cheap structural check run BEFORE a picked file is allowed to
//   replace the previous request. It is not the parser — it only rejects text that
//   carries neither PGN tags, nor a result marker, nor a single SAN movetext token.
// v1.2.4 round-148: the indices of moveRecords entries that came from a SKIPPED (invalid)
//   token rather than the black-to-move placeholder. Read by enterReview()'s rebuild.
let _skippedMoveRecordIdx=new Set();
function _getSkippedMoveRecordIdx(){return _skippedMoveRecordIdx;}
// v1.2.4 round-154 (B25): the set belongs to ONE game. ui.js calls this from
//   _resetGameUIState() — without it the previous game's skipped-token indices made the
//   next game's review report repetitionUnknown on ordinary moves.
function _resetSkippedMoveRecordIdx(){_skippedMoveRecordIdx=new Set();}
// v1.2.4 round-166 (B17): ONE budget shared by the paste/worker parser and the
//   file pre-check, so a critical sample is accepted or rejected identically.
function _pgnSkipLimit(tokenCount){return Math.max(15,Math.floor(tokenCount*0.1));}
function _pgnLooksParseable(text){
  // v1.2.4 round-126: the pre-check must agree with the real parser, which returns
  //   null when a PGN yields no move (tablebase.js `moves.length===0`). Tags and a
  //   result marker alone are therefore NOT enough — at least one SAN token is.
  // v1.2.4 round-131: brace comments are stripped FIRST (a `{e4}` inside a comment is
  //   not a move) and the promotion shorthands the parser supports (a8Q / a8=Q, with an
  //   optional check/mate suffix) count as moves. A file with no move is still rejected.
  // v1.2.4 round-154 (B21/N53): the real parser loads the FIRST game only, so a move in
  //   game 2 must not let this pre-check approve a file whose game 1 has none.
  // v1.2.4 round-154 (B22/N37-N39/N49): and it is the SAME first-game text the parser
  //   splits — escape lines are already gone (round-134: a '%' line is a COMMENT).
  const _g1=_pgnFirstGameText(String(text));
  // v1.2.4 round-158 (N13/N14/N45): same tag/comment-aware cleanup + continuations as the parser.
  const _pre=_pgnCleanMoveText(_g1);
  // v1.2.4 round-136: ONE pass over the brace comments — the regex rescanned the rest of the
  //   text from every unclosed '{' (O(n^2) on the main thread, before the Worker starts).
  // v1.2.4 round-137c: an unclosed '{' truncates FROM it, exactly like the real parser
  //   (tablebase.js:788-795 keeps the movetext before the brace) — the prefix must be kept here too.
  // v1.2.4 round-145: scan in CHARACTER order for both comment kinds -- a '{' inside a ';'
  //   comment is comment text (PGN spec section 5), so the old brace-first scan truncated a
  //   valid game ("; note {" / "1. e4 *") at the '{' and the file entry rejected it. A
  //   genuinely unclosed '{' outside a comment still truncates from the brace (round-137c).
  let body='',_i=0,_depth=0;
  for(;;){
    const _c=_pre.charAt(_i);
    if(_c===''){body+=_pre.slice(_i);break;}
    if(_c===';'){
      const _nl=_pre.indexOf('\n',_i);
      if(_nl<0)break;
      body+=' ';
      _i=_nl+1;
    }else if(_c==='{'){
      const _e=_pre.indexOf('}',_i+1);
      if(_e<0)break;
      body+=' ';
      _i=_e+1;
    // v1.2.4 round-153 (O05): the real parser keeps RAV contents OUT of the main line,
    //   so their SAN tokens are not moves this pre-check may accept. Counting them let a
    //   file whose only move sat in a variation (tags + "(1. e4) *") pass, cancel
    //   the import in flight and then fail to parse — both games lost.
    // v1.2.4 round-154 (N50/N51): a variation is a BOUNDARY — dropping its text with no
    //   separator glued the main-line moves around it together ("Nf3(1. d4)Nf6" → "Nf3Nf6")
    //   and this check rejected a file the parser replays fine.
    }else if(_c==='('){_depth++;body+=' ';_i++;}
    else if(_c===')'){_depth=Math.max(0,_depth-1);body+=' ';_i++;}
    else if(_depth>0){_i++;}
    else{
      body+=_c;
      _i++;
    }
  }
  // v1.2.4 round-155 (N31) / round-159 (N47/N48/N49): the SAME main-line cleanup and
  //   tokenization rules as _parsePGNText, so the pre-check and the parser agree on every token
  //   (a bare move number "1 e4", an attached result "1. e4*", annotation symbols).
  body=body.replace(/\$\d+/g,'');
  body=body.replace(/\b1-0\b/g,'').replace(/\b0-1\b/g,'').replace(/\b1\/2-1\/2\b/g,'').replace(/\*/g,'');
  body=body.replace(/\b1\s+-\s+0\b/g,'').replace(/\b0\s+-\s+1\b/g,'').replace(/\b1\/2\s+-\s+1\/2\b/g,'');
  body=body.replace(/\s+/g,' ').trim();
  body=_spaceAfterMoveNumDots(body);
  body=body.replace(/(^|\s)(\d+)\s+(?=[a-hKQRBNOo])/g,'$1$2. ');
  body=body.replace(/\s[!?]{1,5}\s/g,' ').replace(/^[!?]{1,5}\s/g,'').replace(/\s[!?]{1,5}$/g,'');
  // v1.2.4 round-134: the SAN parser upper-cases, so o-o is a move it accepts; the pre-check
  //   must not reject a file whose only move is written in lower case.
  // v1.2.4 round-136: ... nor one written in mixed case (O-o), which upper-cases to O-O.
  // v1.2.4 round-148: long algebraic (e2e4 / e2-e4 / Nb1c3 / e7e8Q) is replayed by the
  //   parser, so the pre-check must accept it too — otherwise a valid file is refused.
  if(!/\b(?:[KQRBN][a-h]?[1-8]?x?[a-h][1-8](?:=?[QRBN])?|[KQRBN]?[a-h][1-8][-x]?[a-h][1-8](?:=?[QRBN])?|[Oo]-[Oo](?:-[Oo])?|0-0(?:-0)?|[a-h]x?[a-h][1-8](?:=?[QRBN])?|[a-h][1-8](?:=?[QRBN])?)[+#]?(?![A-Za-z0-9])/.test(body))return false;
  // v1.2.4 round-154 (N45-N48/N52/N53): a SAN-SHAPED token is not a PLAYABLE move. "1. e5 *"
  //   passed the shape test, so the picked file superseded (and killed) the import in flight
  //   and then replaced the game with a row of skipped placeholders. Confirm ONE legal
  //   main-line move of the first game before the caller may take over.
  if(typeof initState!=='function'||typeof _applySANMove!=='function'||typeof fenToState!=='function')return true;
  // v1.2.4 round-155 (N30): a [Variant] tag never bypasses start-position validation —
  //   an invalid [FEN] or unplayable move must reject the pick before it cancels the
  //   import in flight. Supported variants replay through the same _applySANMove rules.
  // v1.2.4 round-156 (N01/N02/N18/N19): [FEN] comes from the real tag pairs only.
  const _fm=(_pgnHeaderTags(_g1).fen||'').trim()||null;
  let _st=null;
  try{_st=_fm?fenToState(_fm):initState();}catch(e){_st=null;}
  if(!_st)return false;   // an invalid [FEN] makes importPGN fail after the takeover
  // v1.2.4 round-156 (N26/N27): mirror _replayPGNText's main-line token cleaning, side-to-
  //   move advance on a skipped token, and consecutive-skip stop rule.
  const _tokens=[];
  for(const _tok of body.match(/\S+/g)||[]){
    const _rawSan=_tok.replace(/^\d+\.+\s*/,'');
    const _san=_splitSanSuffix(_rawSan).core;
    if(!_san||/^\.{3,}$/.test(_san)||/^(?:1-0|0-1|1\/2-1\/2|\*)$/.test(_san))continue;
    _tokens.push(_san);
  }
  const _skipLimit=_pgnSkipLimit(_tokens.length);
  let _consecutiveSkips=0;
  for(const _san of _tokens){
    if(_applySANMove(_st,_san))return true;
    if(_st.currentTurn==='black')_st.fullMoveNumber=(_st.fullMoveNumber||1)+1;
    _st.currentTurn=_st.currentTurn==='white'?'black':'white';
    _consecutiveSkips++;
    if(_consecutiveSkips>=_skipLimit)return false;
  }
  return false;
}
function onPGNFileReadFailed(requestId){
  // v1.2.4 round-124 (B10-03): the previous request's notice is still the user's
  //   latest confirmed choice while a newer pick is unconfirmed — do not swallow it.
  // v1.2.4 round-158 (N46/N47): remember a failure for any still-reachable id, so a later
  //   chain restore skips that request and can replay an older stashed read.
  if(requestId!=null){
    if(!_pgnReachableFileRequests().has(requestId)){
      console.warn('[Tablebase] ignoring a superseded PGN file read failure:',requestId);
      return;
    }
    if(requestId!==_pgnFileRequestActive)_pgnFileReadFailed.add(requestId);
  }
  // v1.2.4 round-125: the CURRENT pick could not be read, so it never confirmed —
  //   hand the request back to the still-pending earlier pick (its read may already
  //   be stashed). A failure for the PREVIOUS id leaves the newer selection alone.
  if(requestId===_pgnFileRequestActive)_pgnFileReadUnconfirmed();
  showToast(T('pgn_read_failed'),3000);
}
function onPGNFileReadTruncated(requestId){
  if(requestId!=null&&requestId!==_pgnFileRequestActive&&requestId!==_pgnFileRequestPrev){
    console.warn('[Tablebase] ignoring a superseded PGN file truncation notice:',requestId);
    return;
  }
  showToast(T('pgn_truncated_notice'),3500);
}

// Parse FEN string into game state (for import in setup mode)
// v1.2.2 (audit YELLOW-1): Added length limit to prevent DoS via pathologically
//   long FEN strings. Standard FEN is ≤87 chars; 200 allows Chess960 Shredder
//   notation + en passant + extended fields with comfortable margin. The audit
//   also suggested a character whitelist regex, but that was rejected because
//   it would break Chess960 (file letters a-h in castling rights) and en
//   passant target squares — the per-character validation below already
//   rejects invalid piece characters, which is the correct whitelist approach.
function fenToState(fen){
// v1.2.4 round-188 (F-02/F-14): strict FEN / X-FEN parsing is owned by the
// shared Position Notation module. The main page keeps its own state fields
// (move history, repetition map, hash and non-mover check adapter) so the
// public entry point is unchanged.
const s=positionNotationParseFEN(fen,{inCheck:inCheck});
if(!s)return null;
s.moveHistory=[];s.posCount=new Map();s.hash=0;
syncHash(s);s.posCount.set(s.posKey,1);
return s;
}
// Tablebase offline flag (set true after repeated failures, auto-recover after 60s)
let _tbOffline=false;
let _tbFailCount=0;
let _tbOfflineSince=0;
function isTbOffline(){if(_tbOffline&&Date.now()-_tbOfflineSince>60000){_tbOffline=false;_tbFailCount=0;}return _tbOffline}
// v1.2.4 round-85 review-2 (SonarCloud S3504+S2703, PR #64): `let` (was
//   `var`) — the flag is still assigned from game-logic.js (AI level-7
//   auto-probe) cross-module, but a top-level `let` binding IS shared across
//   the concatenated single-script bundle at runtime and per-file analysis
//   flags only bare ASSIGNMENTS in the other file (S2703), not reads — so
//   the round-85 game-logic.js `var` re-declaration is gone (var triggered
//   S3504) and game-logic's writes (old lines) keep resolving to this
//   binding unchanged.
let _tbLoading=false;
// v1.2.3 round-69 (CodeRabbit PR#57 Minor): ownership token for the shared
//   _tbLoading flag. round-68 used the board REFERENCE as the token — but
//   the AI entry re-arms without a re-entry check, and when an in-flight
//   manual query and a fresh AI arm saved the SAME board reference, the
//   earlier callback still passed the identity check and lowered the flag
//   while the newer query was still in flight (the UI would report "not
//   loading" for a probe still airborne). round-69 arms a FRESH OBJECT per
//   query: uniqueness by construction, so a callback may lower the flag
//   only while its token is still the CURRENT one (58b Bug F "settle only
//   your own state"). Reference-equality semantics are kept (military
//   rule 2) — the reference is now to a per-query token, never to a board,
//   which two queries can share. Board identity checks REMAIN where they
//   guard PAYLOAD correctness (autoSelect/executeMove must not act on a
//   stale recommendation) — they just no longer double as the loading-flag
//   ownership proof. Hoisted to shared scope because two writers (this
//   manual trigger + game-logic's AI tablebase move) share one flag.
let _tbLoadingOwner=null;
// v1.2.4 round-85 review-3 (SonarCloud S2703, PR #64): cross-module WRITES go
//   through accessors — game-logic.js's AI level-7 auto-probe arms/lowers the
//   shared flag and the ownership token, and per-file analysis flags those
//   bare assignments in the other file as implicit globals. Reads stay
//   direct (reads are not flagged; the single-script bundle shares the
//   binding at runtime — the r85 harnesses load every module).
function setTbLoading(v){_tbLoading=v;}
function setTbLoadingOwner(v){_tbLoadingOwner=v;}
let _tbRetryCount=0;
let _tbLastRequestTime=0;
// v1.2.4 round-108 (R-05): cross-module WRITE accessor for _tbRetryCount.
//   game-logic.js:3736/3766/3770 wrote this name bare. Per-file analysis flags a
//   bare assignment to a name declared in another file as an implicit global
//   (SonarJS S2703), which is the pattern round-85/93 established the
//   "single let + accessor" rule to avoid — and which once dragged New Code
//   Reliability to C and failed the Quality Gate. setTbLoading /
//   setTbLoadingOwner right above are the same shape; _tbRetryCount was the last
//   cross-module-write name without one. Reads stay bare (reads are not flagged).
//   PLACEMENT: after the two adjacent `let` declarations above, never between
//   them — build-chess.py's MODULE_BLOCK regex depends on the declaration order.
function setTbRetryCount(v){_tbRetryCount=v;}

// Tablebase result cache (LRU, keyed by FEN, max 50 entries)
const _tbCache = new Map();
const _TB_CACHE_MAX = 50;

// Helper: count total pieces on board
function countPieces(board){let n=0;for(let r=0;r<8;r++){for(let c=0;c<8;c++){if(board[r][c]){n++;}}}return n}
function pieceCountLE7(board){return countPieces(board)<=7}

// Probe Syzygy tablebase API (with timeout + offline fallback + rate limiting)
async function probeTablebase(s){
// v1.2.3 round-41: defensive entry guard — reject a null state, a missing
//   board, or a >7-piece position BEFORE any work (generateFEN would throw on
//   a missing board, and >7-piece positions are never in the Syzygy
//   tablebase). Callers no longer need to pre-check piece count.
if(!s||!s.board||!pieceCountLE7(s.board))return null;
if(isTbOffline())return null;
const fen=generateFEN(s);
// Check cache first
// v1.0.2 FIX: Refresh LRU order on cache hit. Previously a hit just returned
// the value without reordering, so frequently-accessed entries could be
// evicted before rarely-accessed ones — defeating the LRU cache's purpose.
// The delete+set pattern moves the entry to the "newest" position (Map
// preserves insertion order in JS).
// v1.2.3 round-30 (perf): collapse has()+get() into a single get() call —
//   Map.get returns undefined for missing keys, so the nullish check
//   replaces has(). Saves one Map lookup per cache hit.
const _cached=_tbCache.get(fen);
if(_cached!==undefined){
  _tbCache.delete(fen);
  _tbCache.set(fen,_cached);
  return _cached;
}
// Rate limit: ≥600ms between requests
// FIX: Reserve the time slot immediately (before async wait) to prevent TOCTOU race
// where two concurrent calls both compute wait=0 and bypass the rate limit.
const now=Date.now();const wait=Math.max(0,600-(now-_tbLastRequestTime));
_tbLastRequestTime=now+wait; // Reserve slot immediately
if(wait>0)await new Promise(r=>setTimeout(r,wait));
// v1.2.3 round-66 (F-11): two gaps on legacy WebViews (no AbortController,
//   Chrome < 66; minSdk 23 can ship such WebViews unreplaced): (a) the fetch
//   had NO timeout at all — a stalled network hung the probe forever;
//   (b) clearTimeout ran only on the success path, so a rejected fetch left
//   the abort timer armed for its full 5s. (a) is fixed with a 5s
//   Promise.race wall-clock fallback that rejects into the existing catch
//   (uniform fail-count semantics; Promise.race attaches handlers to the
//   losing fetch, so a late network rejection cannot become an unhandled
//   rejection); (b) by clearing the timer in a finally.
// v1.2.3 round-68 (T4, CodeRabbit r67 Major, outside-diff :2125): the 5s
//   deadline now covers the response BODY read too. The round-66/67 form
//   cleared the abort timer in a finally that ended right after fetch
//   resolved — i.e. as soon as the response HEADERS arrived — so a server
//   that sent headers and then stalled the body could hang the probe
//   forever (the AbortController signal already covers the body stream; it
//   was being disarmed early). The timer now stays armed through the whole
//   headers→status→body→parse chain (outer finally below), and an
//   AbortError raised during the body read is RETHROWN into the existing
//   catch — a stalled body is a network failure (fail-count semantics),
//   NOT a malformed payload (PHASE 19 path). The legacy no-AbortController
//   path gets the same coverage: the 5s wall-clock race wraps the whole
//   chain, not just the fetch. Semantics otherwise unchanged: 404 does not
//   count toward _tbFailCount (Rev62), bad JSON does not count (PHASE 19),
//   5xx/network errors three-strike offline for 60s.
const ctrl=typeof AbortController!=='undefined'?new AbortController():null;
const tmr=ctrl?setTimeout(()=>ctrl.abort(),5000):null;
// round-69: sentinel for "server-side 5xx" — counted ONCE at the single
//   accounting point after the race/call, never inside the fetch chain.
//   Frozen and unique (===) — a tablebase JSON body can never collide with
//   it; undefined stays reserved for the no-count handled outcomes (4xx,
//   malformed payload).
const _TB_NETFAIL=Object.freeze({netfail:true});
try{
const _tbUrl=`https://tablebase.lichess.ovh/standard?fen=${encodeURIComponent(fen)}`;
// One chain for both paths: headers → status gates → body parse. Returns
// undefined for the handled non-network outcomes (4xx/5xx gates applied,
// malformed payload) and the parsed payload otherwise; a deadline abort
// during fetch OR body read throws into the outer catch.
const _fetchProbe=async()=>{
  const r=await fetch(_tbUrl,ctrl?{signal:ctrl.signal}:undefined);
  // v1.0.5 Round-6 Rev62 (2026.6.27) FIX: a 404 response means "position not in
  // tablebase", NOT "server is down". (The entry is already defended — v1.2.3
  //   round-41 added the pieceCountLE7 guard at the top of probeTablebase — but a
  //   404 can still occur for positions outside the tablebase's coverage, e.g.
  //   positions with castling rights.) Previously, 3 consecutive 404s would
  //   falsely set _tbOffline=true for 60 seconds, blocking ALL tablebase queries
  //   even though the server is healthy. Now only 5xx errors and network errors
  //   (caught below) count toward _tbFailCount; 4xx errors return null silently.
  if(!r.ok){
    if(r.status>=500){
      // round-69 (CodeRabbit PR#57 Minor): return a NETFAIL sentinel instead
      //   of counting here. The legacy no-AbortController path races this
      //   chain against a 5s wall-clock rejection: if the deadline fires
      //   first the outer catch already counted this query, and a LATE 5xx
      //   resolution counting again would double-charge one query (two
      //   failed queries could trip the 3-strike 60s offline). The single
      //   accounting point is after the race (below), so every query counts
      //   at most once no matter which arm settles first.
      return _TB_NETFAIL;
    }
    return undefined;
  }
  // v1.0.7 PHASE 19 (bug fix): Parse JSON in its own try/catch so a malformed
  //   response body (server reachable but bad payload) does NOT count toward
  //   _tbFailCount and trip _tbOffline. Previously, a JSON parse error threw into
  //   the generic catch below, incrementing the fail count — contradicting the
  //   Rev62 fix that excluded 4xx errors for the same reason (server is reachable).
  try{
    return await r.json();
  }catch(e){
    // round-68 (T4): a deadline abort during the body read is a NETWORK
    //   failure — rethrow to the existing catch (fail-count semantics);
    //   only genuine malformed payloads take the PHASE 19 no-count path.
    if(ctrl&&e&&e.name==='AbortError')throw e;
    console.warn('probeTablebase: bad JSON response',e);
    return undefined;
  }
};
let data;
if(ctrl){
  data=await _fetchProbe();
}else{
  data=await Promise.race([
    _fetchProbe(),
    new Promise((_,rej)=>setTimeout(()=>rej(new Error('tablebase probe: 5s wall-clock timeout (no AbortController)')),5000))
  ]);
}
// undefined = handled outcome (4xx/5xx gates or malformed payload) — the
// caller gets null. (A literal JSON `null` body — never produced by the
// tablebase API — is NOT undefined, so it keeps the historical cache+reset
// semantics instead of being mistaken for a handled failure.)
if(data===undefined)return null;
// round-69 (CodeRabbit PR#57 Minor): the single fail-count accounting point
//   for server-side 5xx outcomes — runs once, after the race/call settled,
//   so a legacy-path LATE 5xx resolution (whose race was already lost to
//   the wall-clock timeout, counted in the catch) can never double-charge.
//   404/bad-JSON still count zero; network/deadline errors are counted by
//   the catch below. Three strikes trip the 60s offline as before.
if(data===_TB_NETFAIL){_tbFailCount++;if(_tbFailCount>=3){_tbOffline=true;_tbOfflineSince=Date.now();}return null;}
// LRU cache: evict oldest when full
if(_tbCache.size>=_TB_CACHE_MAX){const firstKey=_tbCache.keys().next().value;_tbCache.delete(firstKey);}
_tbCache.set(fen,data);
_tbFailCount=0;
return data;
}catch(e){_tbFailCount++;if(_tbFailCount>=3){_tbOffline=true;_tbOfflineSince=Date.now();}return null}
finally{if(tmr)clearTimeout(tmr);}
}

// v1.2.4 round-181 (A1/A2) introduced deterministic WDL/DTZ selection, but
// v1.2.4 round-188 (F-01) corrects its perspective: the TOP-LEVEL category is
// from the side to move, while every moves[].category is from the side to move
// AFTER the move (the opponent). A child "win" is therefore a loss for the
// current player. The selector now keeps the top-level WDL constraint and uses
// move categories only in the matching child bucket; malformed/unknown
// payloads return null so the caller falls back to the engine instead of
// fabricating a move.
function _pickBestTablebaseMove(data){
if(!data||!Array.isArray(data.moves)||data.moves.length===0)return null;
const moves=data.moves.filter(function(m){return m&&typeof m==='object';});
if(!moves.length)return null;
const cat=function(m){return (typeof m.category==='string')?m.category.toLowerCase().replace(/[\s_-]+/g,''):'';};
const dtz=function(m){const n=Number(m.dtz);return (m.dtz!==undefined&&m.dtz!==null&&Number.isFinite(n))?n:null;};
const top=cat(data);
let topBucket='';
if(top==='win'||top==='syzygywin'||top==='maybewin'||top==='cursedwin')topBucket='win';
else if(top==='draw')topBucket='draw';
else if(top==='loss'||top==='syzygyloss'||top==='maybeloss'||top==='blessedloss')topBucket='loss';
else return null;
const topIsCursedWin=top==='cursedwin';
const candidates=[];
for(const m of moves){
const c=cat(m),d=dtz(m);
if(topBucket==='win'&&(c==='loss'||c==='blessedloss')){
// A child "loss" is the cleanest win for the current player; a child
// "blessed loss" is only a fallback (the current win may be cursed).
candidates.push({m:m,d:d,rank:c==='loss'?(topIsCursedWin?1:0):(topIsCursedWin?0:1)});
}else if(topBucket==='draw'&&c==='draw'){
candidates.push({m:m,d:d,rank:0});
}else if(topBucket==='loss'&&(c==='win'||c==='cursedwin')){
// With a lost top position, a child "cursed win" is better for the
// defender than a clean child "win" (the opponent may not convert under
// the fifty-move rule). Within a bucket, a longer DTZ delays the loss.
candidates.push({m:m,d:d,rank:c==='cursedwin'?0:1});
}
}
if(!candidates.length)return null;
if(topBucket==='draw')return candidates[0].m;
candidates.sort(function(a,b){
if(a.rank!==b.rank)return a.rank-b.rank;
if(a.d===null&&b.d===null)return 0;
if(a.d===null)return 1;
if(b.d===null)return -1;
return topBucket==='win'?Math.abs(a.d)-Math.abs(b.d):Math.abs(b.d)-Math.abs(a.d);
});
return candidates[0].m;
}
// Get best move from tablebase, validated against the current position.
function bestMoveFromTablebase(data){
const best=_pickBestTablebaseMove(data);
if(!best||typeof best.uci!=='string')return null;
const uci=best.uci;
if(!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci))return null;
try{
if(typeof gameState==='undefined'||!gameState||typeof legalMoves!=='function'||typeof uciToCoords!=='function')return null;
const coords=uciToCoords(uci);
if(!coords||!coords.from||!coords.to)return null;
const legal=legalMoves(gameState,coords.from)||[];
const hit=legal.some(function(m){return m&&m.row===coords.to.row&&m.col===coords.to.col&&((m.promotion||null)===(coords.promotion||null));});
if(!hit)return null;
}catch(e){console.warn('bestMoveFromTablebase validation failed:',e);return null;}
return best;
}
// Manual trigger: user clicks to query tablebase for current position
function _triggerTbQuery(){
if(_tbLoading||isTbOffline())return;
//   v1.2.3 round-68 (T5, CodeRabbit r67 Minor, outside-diff :2174) →
//   round-69 (CodeRabbit PR#57 Minor): manual-path stale-callback checks.
//   The probe is async — if the position changed while it was in flight,
//   the payload describes the OLD position and must never be autoSelected
//   onto the changed board (board identity check, below). The loading flag
//   is lowered only when this callback still owns it: a newer query (the AI
//   path can start while a manual query is in flight — it re-arms
//   _tbLoading without a re-entry check) has replaced _tbLoadingOwner with
//   ITS fresh token, and that flag is not ours to lower.
const _boardAtQuery=gameState.board;
// v1.2.4 round-176 (B-10): board identity alone misses in-place moves
//   (makeMvInPlace mutates the same array), so also pin the position key.
const _posKeyAtQuery=(typeof _positionKey==='function')?_positionKey(gameState):null;
// round-69: a FRESH token object per manual query — never the board
//   reference (see the _tbLoadingOwner declaration above for why).
const _myOwnerToken={};
_tbLoadingOwner=_myOwnerToken;
_tbLoading=true;render();
probeTablebase(gameState).then(function(d){
if(_tbLoadingOwner===_myOwnerToken){_tbLoading=false;_tbLoadingOwner=null;}
// Auto-select piece on tablebase recommendation
if(gameState.board===_boardAtQuery
   &&(_posKeyAtQuery===null||(typeof _positionKey==='function'&&_positionKey(gameState)===_posKeyAtQuery))){
if(d){const bm=bestMoveFromTablebase(d);if(bm){autoSelectTablebaseMove(bm.uci);}}
}
render();
// v1.2.3 round-13 (P3): log the error so a bug in bestMoveFromTablebase or
//   autoSelectTablebaseMove is not silently swallowed. probeTablebase itself
//   has its own internal try/catch that logs and returns null; this catch
//   covers errors from the downstream callbacks in the promise chain.
}).catch(function(e){console.warn('probeTablebase callback failed:',e);
if(_tbLoadingOwner===_myOwnerToken){_tbLoading=false;_tbLoadingOwner=null;}
render();});
}

// Auto-select the piece for a tablebase-recommended move
// Called both from _triggerTbQuery and when user clicks the recommended move in UI
// Auto-select piece for tablebase recommendation only during gameplay.
// In setup mode (setupMode=true), we must NOT auto-select pieces, since the user
// is freely arranging pieces and an unexpected selection would disrupt their workflow.
function autoSelectTablebaseMove(uciMove){
// No auto-selection in setup mode
if(setupMode)return;
if(!uciMove)return;
const coords=uciToCoords(uciMove);
if(!coords||!coords.from)return;
const piece=gameState.board[coords.from.row][coords.from.col];
// Only auto-select if it's the player's turn and the piece belongs to the player
if(piece&&gameState.currentTurn===playerColor&&piece.color===playerColor){
selectedSquare=coords.from;
legalMvs=legalMoves(gameState,selectedSquare);
legalSet=new Set(legalMvs.map(m=>m.row*8+m.col));
_updateBoardLightweight();
}
}

// ---- Exports ----
// v1.2.1 round-9: Added 3 names that ARE defined in this file but were
// missing from the export list:
//   - copyFEN (line 30) — called from ui.js
//   - copyReviewFEN (line 35) — called from ui.js
//   - fenToState (line 1729) — called from ai-bridge.js; was previously
//     (incorrectly) exported from game-logic.js. Moved here where it's
//     actually defined. In source-module mode the missing export would
//     cause a ReferenceError; in bundled mode build-chess.py strips the
//     `export {}` line so there was no production impact, but the list
//     was incomplete/misleading.
export {isTbOffline,countPieces,pieceCountLE7,probeTablebase,bestMoveFromTablebase,_pickBestTablebaseMove,_triggerTbQuery,autoSelectTablebaseMove,importFEN,importPGN,importPGNAsync,cancelPGNImport,importPGNFile,onPGNFileRead,onPGNFileReadFailed,onPGNFileReadTruncated,onPGNFilePickerStartFailed,_applyImportedFEN,copyFEN,copyReviewFEN,fenToState};
