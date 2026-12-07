"use strict";

function rankLane(rates, builds, lane, sort = "score") {
  return rates.flatMap(([id, win, pick, ban]) => {
    if (!builds[id]?.some(([position]) => position === lane)) return [];
    const score = win + ban / 4;
    const tier = score >= 56 ? "S+" : score >= 53 ? "S" : score >= 50.5 ? "A" : score >= 48 ? "B" : "C";
    return [{ id, win, pick, ban, score, tier, rare: pick < 0.3 }];
  }).sort((a, b) => (b[sort] ?? b.score) - (a[sort] ?? a.score) || b.score - a.score || a.id.localeCompare(b.id));
}

function rankProDraft(stats, builds, lane = "", sort = "presence") {
  return stats.flatMap(([id, picks, wins, bans]) => {
    if (lane && !builds[id]?.some(([position]) => position === lane)) return [];
    const winRate = picks ? wins / picks : null;
    return [{ id, picks, wins, bans, winRate, presence: picks + bans }];
  }).sort((a, b) => {
    // Keep high win rates on one or two maps out of the lead by default.
    const smallSample = sort === "winRate" ? Number(a.picks < 5) - Number(b.picks < 5) : 0;
    return smallSample || (b[sort] ?? -1) - (a[sort] ?? -1) || b.presence - a.presence ||
      b.picks - a.picks || a.id.localeCompare(b.id);
  });
}
