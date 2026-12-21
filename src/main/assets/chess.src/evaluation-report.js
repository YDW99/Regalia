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

export {
  evalPlayerSign,
  evalBucketForCp,
  evalPlayerValue,
  evalPlayerBucket,
  evalPlayerEmoji,
  evalPlayerDescKey,
  evalPlayerReport
};
