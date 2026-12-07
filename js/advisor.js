"use strict";

function createDraftAdvisor(data) {
  const key = (a, b) => `${a}:${b}`;
  const pair = (a, b) => a < b ? key(a, b) : key(b, a);
  const counters = new Map(data.counters.map(([a, b, value]) => [key(a, b), value]));
  const allies = new Map(data.allies.map(([a, b, value]) => [key(a, b), value]));
  const guideCounters = new Set(data.guideCounters.map(([a, b]) => key(a, b)));
  const guideAllies = new Set(data.guideAllies.map(([a, b]) => key(a, b)));
  const counterNotes = new Map([
    [key("diggie", "atlas"), "Ультимейт Дигги помогает снять массовый контроль Атласа."],
    [key("diggie", "tigreal"), "Ультимейт Дигги помогает снять массовый контроль Тигрила."],
  ]);
  const allyNotes = new Map([
    [pair("atlas", "gord"), "Атлас стягивает врагов, чтобы Горд мог накрыть их массовым уроном."],
    [pair("atlas", "layla"), "Инициация Атласа даёт Лейле время атаковать с безопасной дистанции."],
  ]);

  function matchup(hero, enemy) {
    if (hero === enemy) return null;
    const measured = counters.get(pair(hero, enemy));
    const points = measured === undefined ? null : (hero < enemy ? measured : -measured);
    const id = key(hero, enemy);
    const mechanic = counterNotes.get(id);
    const note = mechanic || (guideCounters.has(id) ? "Указан как контрпик в справочнике героев." : "");
    return points !== null || note ? { points, note, mechanic } : null;
  }

  function synergy(hero, ally) {
    if (hero === ally) return null;
    const id = pair(hero, ally);
    const points = allies.get(id) ?? null;
    const mechanic = allyNotes.get(id);
    const note = mechanic || (guideAllies.has(id) ? "Связка указана в справочнике героев." : "");
    return points !== null || note ? { points, note, mechanic } : null;
  }

  function counterPicks(heroes, enemies, unavailable) {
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
      const score = Math.round(measured.reduce((total, m) => total + m.points, 0) * 100) / 100;
      results.push({ id, matches, favorable, measured: measured.length, score, positive: measured.some(m => m.points > 0) });
    }
    return results.sort((a, b) => Number(b.positive) - Number(a.positive) || b.score - a.score ||
      b.favorable.length - a.favorable.length);
  }

  function partners(heroes, team, unavailable) {
    return heroes.filter(id => !unavailable.has(id) && !team.includes(id)).flatMap(id => {
      const matches = team.flatMap(other => {
        const evidence = synergy(id, other);
        return evidence ? [{ other, ...evidence }] : [];
      });
      return matches.length ? [{ id, matches, score: matches.reduce((sum, m) => sum + (m.points ?? 0), 0) }] : [];
    }).sort((a, b) => b.score - a.score || b.matches.length - a.matches.length);
  }

  function teamSynergies(team) {
    return team.flatMap((hero, i) => team.slice(i + 1).flatMap(ally => {
      const evidence = synergy(hero, ally);
      return evidence ? [{ hero, ally, ...evidence }] : [];
    })).sort((a, b) => (b.points ?? 0) - (a.points ?? 0));
  }

  return { matchup, synergy, counterPicks, partners, teamSynergies };
}
