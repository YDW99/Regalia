// ===================== MODULE: evaluation-report =====================
// Shared White-POV numeric / Player-POV report contract.
//
// Scores and trend data stay White-POV in the data layer. Only the human
// report (emoji, advantage wording and colour) is flipped for a Black player.
// Both the main page and the Statistics page call these helpers so the two
// pages cannot drift into different thresholds or sign rules (round-188).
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

function evalPlayerSign(playerColor) {
  return playerColor === 'black' ? -1 : 1;
}

function evalBucketForCp(ev) {
  if (ev > 600) return 4;
  if (ev > 350) return 3;
  if (ev > 150) return 2;
  if (ev > 50) return 1;
  if (ev > -50) return 0;
  if (ev > -150) return -1;
  if (ev > -350) return -2;
  if (ev > -600) return -3;
  return -4;
}

function evalPlayerValue(whiteValue, playerColor) {
  if (!Number.isFinite(whiteValue)) return null;
  return evalPlayerSign(playerColor) * whiteValue;
}

function evalPlayerBucket(whiteValue, playerColor) {
  const playerValue = evalPlayerValue(whiteValue, playerColor);
  return playerValue === null ? null : evalBucketForCp(playerValue);
}

function evalPlayerEmoji(bucket) {
  if (bucket === 4) return '🏆';
  if (bucket === 3) return '😄';
  if (bucket === 2) return '😊';
  if (bucket === 1) return '🙂';
  if (bucket === 0) return '😐';
  if (bucket === -1) return '😟';
  if (bucket === -2) return '😰';
  if (bucket === -3) return '😱';
  return '💀';
}

function evalPlayerDescKey(bucket) {
  const keys = {
    4: 'you_winning', 3: 'huge_adv', 2: 'advantage', 1: 'slight_adv',
    0: 'equal_pos', '-1': 'slight_dis', '-2': 'disadvantage',
    '-3': 'huge_dis', '-4': 'you_losing'
  };
  return keys[bucket] || 'equal_pos';
}

function evalPlayerReport(whiteValue, playerColor) {
  const playerEvalCp = evalPlayerValue(whiteValue, playerColor);
  if (playerEvalCp === null) return null;
  const bucket = evalBucketForCp(playerEvalCp);
  return {
    playerEvalCp,
    bucket,
    emoji: evalPlayerEmoji(bucket),
    descKey: evalPlayerDescKey(bucket)
  };
}


// Round 193: whole-entry and mate helpers for review rows, trend summary,
// MultiPV badges and statistics cards. Numeric perspective stays White-POV;
// emoji and wording always describe the named player's own position.
function evalPlayerEntryWhiteValue(entry) {
  if (!entry || typeof entry !== 'object' || !Number.isFinite(entry.eval)) return null;
  if (entry.kind === 'terminal' || entry.result === '1-0' || entry.result === '0-1' || entry.result === '1/2-1/2') {
    if (entry.result === '1-0') return 90000;
    if (entry.result === '0-1') return -90000;
    return 0;
  }
  const mate = Number.isFinite(entry.mate) ? Math.trunc(entry.mate) : 0;
  if (entry.kind === 'mate' || mate !== 0) {
    if (mate > 0) return 90000;
    if (mate < 0) return -90000;
  }
  return Math.trunc(entry.eval);
}

function evalPlayerEntryReport(entry, playerColor) {
  const whiteValue = evalPlayerEntryWhiteValue(entry);
  if (whiteValue === null) return null;
  const isTerminal = entry.kind === 'terminal' || entry.result === '1-0' || entry.result === '0-1' || entry.result === '1/2-1/2';
  if (isTerminal) {
    if (entry.result !== '1-0' && entry.result !== '0-1') {
      return { emoji: '🤝', descKey: 'draw_game', kind: 'terminal', isTerminal: true, isDraw: true, whiteValue: 0, playerEvalCp: 0, bucket: 0 };
    }
    const whiteWins = entry.result === '1-0';
    const playerWins = (playerColor === 'black' ? !whiteWins : whiteWins);
    return {
      emoji: playerWins ? '🏆' : '💀',
      descKey: playerWins ? 'player_win' : 'player_loss',
      kind: 'terminal',
      isTerminal: true,
      isDraw: false,
      whiteValue,
      playerEvalCp: evalPlayerValue(whiteValue, playerColor),
      bucket: playerWins ? 4 : -4
    };
  }
  const base = evalPlayerReport(whiteValue, playerColor);
  if (!base) return null;
  return { ...base, kind: entry.kind === 'mate' ? 'mate' : 'cp', isTerminal: false, isDraw: false, whiteValue };
}

function evalPlayerMateReport(mateDistanceOrSign, playerColor) {
  if (!Number.isFinite(mateDistanceOrSign)) return null;
  const m = Math.trunc(mateDistanceOrSign);
  let whiteValue = 0;
  if (m > 0) whiteValue = 90000;
  else if (m < 0) whiteValue = -90000;
  const base = evalPlayerReport(whiteValue, playerColor);
  if (!base) return null;
  return { ...base, kind: 'mate', isTerminal: false, isDraw: false, whiteValue };
}

export { evalPlayerSign, evalBucketForCp, evalPlayerValue, evalPlayerBucket, evalPlayerEmoji, evalPlayerDescKey, evalPlayerReport, evalPlayerEntryWhiteValue, evalPlayerEntryReport, evalPlayerMateReport };
