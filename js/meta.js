"use strict";

const LANE_SORTS = new Set(["score", "win", "pick", "ban"]);
const PRO_SORTS = new Set(["presence", "picks", "bans", "winRate"]);
const defaultCompareIds = (a, b) => a.localeCompare(b);

function roundScore(value) {
  const rounded = Math.round(Number((value * 100).toFixed(6))) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function rankLane(rates, builds, lane, sort = "score", compareIds = defaultCompareIds) {
  const key = LANE_SORTS.has(sort) ? sort : "score";
  return rates.flatMap(([id, win, pick, ban]) => {
    if (!builds[id]?.some(([position]) => position === lane)) return [];
    const score = roundScore(win + ban / 4);
    const tier = score >= 56 ? "S+" : score >= 53 ? "S" : score >= 50.5 ? "A" : score >= 48 ? "B" : "C";
    return [{ id, win, pick, ban, score, tier, rare: pick < 0.3 }];
  }).sort((a, b) => b[key] - a[key] || b.score - a.score || compareIds(a.id, b.id));
}

function compareWinRate(a, b) {
  if (a.picks === 0 && b.picks === 0) return 0;
  if (a.picks === 0) return 1;
  if (b.picks === 0) return -1;
  return b.wins * a.picks - a.wins * b.picks;
}

function rankProDraft(stats, builds, lane = "", sort = "presence", compareIds = defaultCompareIds) {
  const key = PRO_SORTS.has(sort) ? sort : "presence";
  return stats.flatMap(([id, picks, wins, bans]) => {
    if (lane && !builds[id]?.some(([position]) => position === lane)) return [];
    const winRate = picks ? wins / picks : null;
    return [{ id, picks, wins, bans, winRate, presence: picks + bans }];
  }).sort((a, b) => {
    // Keep high win rates on one or two maps out of the lead by default.
    const smallSample = key === "winRate" ? Number(a.picks < 5) - Number(b.picks < 5) : 0;
    const primary = key === "winRate" ? compareWinRate(a, b) : b[key] - a[key];
    return smallSample || primary || b.presence - a.presence ||
      b.picks - a.picks || compareIds(a.id, b.id);
  });
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { rankLane, rankProDraft, roundScore };
}
