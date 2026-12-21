// ===================== MODULE: position-notation =====================
// Shared strict FEN / X-FEN / Shredder-FEN position notation.
//
// This module is the single implementation used by the main page and the
// Statistics page. Callers supply their own inCheck(board, color, king)
// adapter; the parser fails closed when that adapter is missing so the two
// pages can never drift into different legality rules again.
//
// Copyright (C) 2026 Regalia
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

/**
 * Parse X-FEN / Shredder-FEN castling rights into the app's internal shape.
 *
 * K/Q/k/q select the outermost rook on the requested side of the king.
 * An explicit file letter selects that exact rook, including an inner rook.
 * A right is never migrated to the other side when the requested side has no
 * rook (round-188 F-02).
 */
function positionNotationParseCastling(str, board) {
  const cr = {
    whiteKingside: false, whiteQueenside: false,
    blackKingside: false, blackQueenside: false,
    whiteKingsideRookFile: null, whiteQueensideRookFile: null,
    blackKingsideRookFile: null, blackQueensideRookFile: null
  };
  if (!str || str === '-') return cr;
  if (!board || !board[7] || !board[0]) return cr;
  let wKing = -1, bKing = -1;
  for (let c = 0; c < 8; c++) {
    if (board[7][c] && board[7][c].type === 'king' && board[7][c].color === 'white') wKing = c;
    if (board[0][c] && board[0][c].type === 'king' && board[0][c].color === 'black') bKing = c;
  }
  function _hasRookOn(color, file) {
    const row = color === 'white' ? 7 : 0;
    const p = board[row] && board[row][file];
    return !!(p && p.type === 'rook' && p.color === color);
  }
  function _outermostRookFile(color, kingside) {
    const row = color === 'white' ? 7 : 0;
    const king = color === 'white' ? wKing : bKing;
    if (king < 0) return -1;
    let found = -1;
    for (let c = 0; c < 8; c++) {
      const p = board[row] && board[row][c];
      if (!p || p.type !== 'rook' || p.color !== color) continue;
      if (kingside ? c > king : c < king) {
        if (kingside) {
          if (found < 0 || c > found) found = c;
        } else if (found < 0 || c < found) {
          found = c;
        }
      }
    }
    return found;
  }
  function _setRight(isWhite, file, outermost) {
    if (file < 0) return;
    if (!outermost && !_hasRookOn(isWhite ? 'white' : 'black', file)) return;
    if (isWhite) {
      if (wKing < 0 || file === wKing) return;
      if (file > wKing) { cr.whiteKingside = true; cr.whiteKingsideRookFile = file; }
      else { cr.whiteQueenside = true; cr.whiteQueensideRookFile = file; }
    } else {
      if (bKing < 0 || file === bKing) return;
      if (file > bKing) { cr.blackKingside = true; cr.blackKingsideRookFile = file; }
      else { cr.blackQueenside = true; cr.blackQueensideRookFile = file; }
    }
  }
  for (const ch of str) {
    if (ch === 'K') _setRight(true, _outermostRookFile('white', true), true);
    else if (ch === 'Q') _setRight(true, _outermostRookFile('white', false), true);
    else if (ch === 'k') _setRight(false, _outermostRookFile('black', true), true);
    else if (ch === 'q') _setRight(false, _outermostRookFile('black', false), true);
    else if (ch >= 'A' && ch <= 'H') _setRight(true, ch.charCodeAt(0) - 65, false);
    else if (ch >= 'a' && ch <= 'h') _setRight(false, ch.charCodeAt(0) - 97, false);
    // Unknown / '-' characters are ignored here; strict FEN validation rejects
    // any illegal castling-field character before this helper is called.
  }
  return cr;
}

/**
 * Parse a strict FEN into the base state shared by both pages.
 *
 * @param {string} fen
 * @param {{inCheck: Function}} opts mandatory legality adapter
 * @returns {Object|null}
 */
function positionNotationParseFEN(fen, opts) {
  if (!opts || typeof opts.inCheck !== 'function') return null;
  if (!fen || typeof fen !== 'string') return null;
  if (fen.length > 200) return null;
  const parts = fen.trim().split(/\s+/);
  if (parts.length < 2 || parts.length > 6) return null;
  const rows = parts[0].split('/');
  if (rows.length !== 8) return null;
  const board = Array.from({ length: 8 }, () => Array(8).fill(null));
  let wk = null, bk = null;
  for (let r = 0; r < 8; r++) {
    const row = rows[r];
    if (!row) return null;
    let c = 0;
    let previousWasDigit = false;
    for (let i = 0; i < row.length; i++) {
      const ch = row[i];
      if (ch >= '1' && ch <= '8') {
        if (previousWasDigit) return null;
        previousWasDigit = true;
        c += ch.charCodeAt(0) - 48;
        if (c > 8) return null;
        continue;
      }
      previousWasDigit = false;
      const lower = ch.toLowerCase();
      const type = lower === 'p' ? 'pawn' : lower === 'n' ? 'knight' :
        lower === 'b' ? 'bishop' : lower === 'r' ? 'rook' :
        lower === 'q' ? 'queen' : lower === 'k' ? 'king' : null;
      if (!type || c >= 8) return null;
      if (type === 'pawn' && (r === 0 || r === 7)) return null;
      const color = ch === ch.toUpperCase() ? 'white' : 'black';
      board[r][c] = { type, color };
      if (type === 'king') {
        if (color === 'white') {
          if (wk) return null;
          wk = { row: r, col: c };
        } else {
          if (bk) return null;
          bk = { row: r, col: c };
        }
      }
      c++;
    }
    if (c !== 8) return null;
  }
  if (!wk || !bk) return null;
  if (parts[1] !== 'w' && parts[1] !== 'b') return null;
  const currentTurn = parts[1] === 'b' ? 'black' : 'white';
  const crStr = parts[2] || '-';
  if (crStr !== '-' && !/^[KQkqA-Ha-h]+$/.test(crStr)) return null;
  const castlingRights = positionNotationParseCastling(crStr, board);
  let enPassantTarget = null;
  const epStr = parts[3] || '-';
  if (epStr !== '-') {
    if (!/^[a-h][1-8]$/.test(epStr)) return null;
    const ec = epStr.charCodeAt(0) - 97;
    const er = 8 - Number.parseInt(epStr[1], 10);
    const validRow = (currentTurn === 'white' && er === 2) || (currentTurn === 'black' && er === 5);
    if (!validRow || !board[er]) return null;
    if (board[er][ec]) return null;
    const pd = currentTurn === 'white' ? 1 : -1;
    const dmr = er + pd;
    const origin = er - pd;
    const dm = (board[dmr] && board[dmr][ec]) ? board[dmr][ec] : null;
    const expectedColor = currentTurn === 'white' ? 'black' : 'white';
    if (!dm || dm.type !== 'pawn' || dm.color !== expectedColor) return null;
    if (origin < 0 || origin > 7 || board[origin][ec]) return null;
    let hasCapturer = false;
    for (const dc of [-1, 1]) {
      const cc = ec + dc;
      if (dmr >= 0 && dmr < 8 && cc >= 0 && cc < 8 &&
          board[dmr][cc] && board[dmr][cc].type === 'pawn' &&
          board[dmr][cc].color === currentTurn) {
        hasCapturer = true;
        break;
      }
    }
    // An ep field that is structurally impossible is rejected. A structurally
    // valid target with no adjacent capturer is accepted as a legal FEN but
    // carries no capture right (matching the main page's historical behavior).
    if (hasCapturer) enPassantTarget = { row: er, col: ec };
  }
  let halfMoveClock = 0, fullMoveNumber = 1;
  if (parts[4] !== undefined) {
    if (!/^\d+$/.test(parts[4])) return null;
    halfMoveClock = Number.parseInt(parts[4], 10);
    if (!Number.isFinite(halfMoveClock)) return null;
  }
  if (parts[5] !== undefined) {
    if (!/^\d+$/.test(parts[5])) return null;
    fullMoveNumber = Number.parseInt(parts[5], 10);
    if (!Number.isFinite(fullMoveNumber) || fullMoveNumber < 1) return null;
  }
  const nonMover = currentTurn === 'white' ? 'black' : 'white';
  const nonMoverKing = nonMover === 'white' ? wk : bk;
  if (nonMoverKing && opts.inCheck(board, nonMover, nonMoverKing)) return null;
  return {
    board, currentTurn, castlingRights, enPassantTarget,
    halfMoveClock, fullMoveNumber, wk, bk
  };
}

export { positionNotationParseCastling, positionNotationParseFEN };
