"use strict";

function rankLane(rates, builds, lane, sort = "score") {
  return rates.flatMap(([id, win, pick, ban]) => {
    if (!builds[id]?.some(([position]) => position === lane)) return [];
    const score = win + ban / 4;
    const tier = score >= 56 ? "S+" : score >= 53 ? "S" : score >= 50.5 ? "A" : score >= 48 ? "B" : "C";
    return [{ id, win, pick, ban, score, tier, rare: pick < 0.3 }];
  }).sort((a, b) => (b[sort] ?? b.score) - (a[sort] ?? a.score) || b.score - a.score || a.id.localeCompare(b.id));
}
