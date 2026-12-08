"use strict";

function roundPoints(value) {
  const rounded = Math.round(Number((value * 100).toFixed(6))) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function sumPoints(values) {
  return roundPoints(values.reduce((total, value) => total + value, 0));
}

function createDraftAdvisor(data, notes) {
  const key = (a, b) => `${a}:${b}`;
  const pair = (a, b) => a < b ? key(a, b) : key(b, a);
  const resolvedNotes = notes === undefined
    ? (typeof MLBB_MECHANIC_NOTES !== "undefined" ? MLBB_MECHANIC_NOTES : null)
    : notes;

  const counters = new Map();
  for (const [a, b, value] of data.counters ?? []) {
    if (a === b) continue;
    if (a < b) counters.set(key(a, b), value);
    else counters.set(key(b, a), Object.is(-value, -0) ? 0 : -value);
  }
  const allies = new Map();
  for (const [a, b, value] of data.allies ?? []) {
    if (a === b) continue;
    allies.set(pair(a, b), value);
  }
  const guideCounters = new Set(
    (data.guideCounters ?? []).filter(([a, b]) => a !== b).map(([a, b]) => key(a, b)),
  );
  const guideAllies = new Set(
    (data.guideAllies ?? []).filter(([a, b]) => a !== b).map(([a, b]) => pair(a, b)),
  );
  const counterNotes = new Map(
    (resolvedNotes?.counters ?? []).filter(([a, b]) => a !== b).map(([a, b, text]) => [key(a, b), text]),
  );
  const allyNotes = new Map(
    (resolvedNotes?.allies ?? []).filter(([a, b]) => a !== b).map(([a, b, text]) => [pair(a, b), text]),
  );

  function matchup(hero, enemy) {
    if (hero === enemy) return null;
    const measured = counters.get(pair(hero, enemy));
    const points = measured === undefined ? null : (hero < enemy ? measured : (Object.is(-measured, -0) ? 0 : -measured));
    const id = key(hero, enemy);
    // Do not return a positive counter note when measured win rate contradicts it.
    const contradicted = points !== null && points < 0;
    const mechanic = contradicted ? undefined : counterNotes.get(id);
    const note = contradicted ? "" : (mechanic || (guideCounters.has(id) ? "Указан как контрпик в справочнике героев." : ""));
    return points !== null || note ? { points, note, mechanic } : null;
  }

  function synergy(hero, ally) {
    if (hero === ally) return null;
    const id = pair(hero, ally);
    const points = allies.get(id) ?? null;
    const contradicted = points !== null && points < 0;
    const mechanic = contradicted ? undefined : allyNotes.get(id);
    const note = contradicted ? "" : (mechanic || (guideAllies.has(id) ? "Связка указана в справочнике героев." : ""));
    return points !== null || note ? { points, note, mechanic } : null;
  }

  function counterBucket(result) {
    if (result.positive && result.score > 0) return 2;
    if (result.measured === 0) return 1;
    return 0;
  }

  function counterPicks(heroes, enemies, unavailable, compareIds) {
    const results = [];
    for (const id of heroes) {
      if (unavailable.has(id) || enemies.includes(id)) continue;
      const matches = enemies.flatMap(other => {
        const evidence = matchup(id, other);
        return evidence ? [{ other, ...evidence }] : [];
      });
      const favorable = matches.filter(m => m.points > 0 || (m.points === null && m.note));
      if (!favorable.length) continue;
      const measured = matches.filter(m => m.points !== null);
      const score = sumPoints(measured.map(m => m.points));
      results.push({ id, matches, favorable, measured: measured.length, score, positive: measured.some(m => m.points > 0) });
    }
    return results.sort((a, b) =>
      counterBucket(b) - counterBucket(a) ||
      b.score - a.score ||
      Number(b.positive) - Number(a.positive) ||
      b.favorable.length - a.favorable.length ||
      (compareIds ? compareIds(a.id, b.id) : 0));
  }

  function partners(heroes, team, unavailable, compareIds) {
    return heroes.filter(id => !unavailable.has(id) && !team.includes(id)).flatMap(id => {
      const matches = team.flatMap(other => {
        const evidence = synergy(id, other);
        return evidence ? [{ other, ...evidence }] : [];
      });
      if (!matches.length) return [];
      const measured = matches.filter(m => m.points !== null).length;
      const score = sumPoints(matches.map(m => m.points ?? 0));
      return [{ id, matches, measured, score }];
    }).sort((a, b) =>
      b.score - a.score ||
      b.matches.length - a.matches.length ||
      (compareIds ? compareIds(a.id, b.id) : 0));
  }

  function teamSynergies(team) {
    return team.flatMap((hero, i) => team.slice(i + 1).flatMap(ally => {
      const evidence = synergy(hero, ally);
      return evidence ? [{ hero, ally, ...evidence }] : [];
    })).sort((a, b) => {
      if (a.points === null && b.points === null) return 0;
      if (a.points === null) return 1;
      if (b.points === null) return -1;
      return b.points - a.points;
    });
  }

  return { matchup, synergy, counterPicks, partners, teamSynergies };
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { createDraftAdvisor, roundPoints, sumPoints };
}
