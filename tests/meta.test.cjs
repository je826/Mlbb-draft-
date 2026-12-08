const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

const { rankLane, rankProDraft } = require('../js/meta.js');

const load = (file, name) => runInNewContext(`${readFileSync(join(__dirname, '..', 'data', file), 'utf8')}\n${name};`);
const rates = [['hero-a', 51, 1.2, 24], ['hero-b', 54, 0.29, 0], ['hero-c', 60, 1.1, 0]];
const builds = { 'hero-a': [['Mid'], ['Jungle']], 'hero-b': [['Mid']], 'hero-c': [['Roam']] };

test('Мета фильтрует по позиции и сортирует по оценке или выбранной статистике', () => {
  const mid = rankLane(rates, builds, 'Mid');
  assert.deepEqual(Array.from(mid, row => row.id), ['hero-a', 'hero-b']);
  assert.equal(mid[0].score, 57);
  assert.equal(mid[0].tier, 'S+');
  assert.equal(mid[1].tier, 'S');
  assert.equal(mid[1].rare, true);
  assert.deepEqual(Array.from(rankLane(rates, builds, 'Mid', 'win'), row => row.id), ['hero-b', 'hero-a']);
  assert.deepEqual(Array.from(rankLane(rates, builds, 'Jungle'), row => row.id), ['hero-a']);
  assert.equal(rankLane(rates, builds, 'Gold').length, 0);
  // Invalid sort key safely falls back to score.
  assert.deepEqual(Array.from(rankLane(rates, builds, 'Mid', 'rare'), row => row.id), ['hero-a', 'hero-b']);
  assert.deepEqual(Array.from(rankLane(rates, builds, 'Mid', 'unknown'), row => row.id), ['hero-a', 'hero-b']);
});

test('Оценка меты округлена до сотых и всегда согласована со значком тира', () => {
  const boundary = rankLane([['thamuz', 48.8, 2.39, 6.78]], { thamuz: [['Exp']] }, 'Exp');
  assert.equal(boundary[0].score, 50.5);
  assert.equal(boundary[0].tier, 'A');

  const snapshot = load('advisor.js', 'MLBB_ADVISOR');
  const fmt = new Intl.NumberFormat('ru', { minimumFractionDigits: 1, maximumFractionDigits: 2 });
  for (const [rank, rows] of Object.entries(snapshot.rankings)) {
    for (const lane of ['Exp', 'Jungle', 'Roam', 'Mid', 'Gold']) {
      for (const row of rankLane(rows, snapshot.builds, lane)) {
        const displayed = parseFloat(fmt.format(row.score).replace(',', '.'));
        const expected = displayed >= 56 ? 'S+' : displayed >= 53 ? 'S' : displayed >= 50.5 ? 'A' : displayed >= 48 ? 'B' : 'C';
        assert.equal(row.tier, expected, `${rank}/${lane}/${row.id}: ${row.score} -> ${displayed}`);
      }
    }
  }
});

test('ПРО-мета разделяет частоту драфта и винрейт, учитывает малую выборку и локализованную сортировку ничьих', () => {
  const stats = [['hero-a', 6, 3, 2], ['hero-b', 1, 1, 10], ['hero-c', 0, 0, 12]];
  assert.deepEqual(Array.from(rankProDraft(stats, builds), row => row.id), ['hero-c', 'hero-b', 'hero-a']);
  assert.deepEqual(Array.from(rankProDraft(stats, builds, 'Mid', 'winRate'), row => row.id), ['hero-a', 'hero-b']);
  assert.equal(rankProDraft(stats, builds, 'Roam')[0].winRate, null);

  // Equivalent ratios (2/6 === 3/9) break ties cleanly by presence/picks, not float noise.
  const ties = [['x', 6, 2, 4], ['y', 9, 3, 1]];
  const tieBuilds = { x: [['Mid']], y: [['Mid']] };
  assert.deepEqual(rankProDraft(ties, tieBuilds, 'Mid', 'winRate').map(r => r.id), ['y', 'x']);

  // Russian name tie-breaker orders Марсель before Эсмеральда and Маша before Фрейя.
  const ruNames = { esmeralda: 'Эсмеральда', marcel: 'Марсель', freya: 'Фрейя', masha: 'Маша' };
  const compareRu = (a, b) => ruNames[a].localeCompare(ruNames[b], 'ru');
  const tiedPresence = [['esmeralda', 8, 5, 20], ['marcel', 8, 3, 20]];
  assert.deepEqual(
    rankProDraft(tiedPresence, { esmeralda: [['Exp']], marcel: [['Roam']] }, '', 'presence', compareRu).map(r => r.id),
    ['marcel', 'esmeralda'],
  );
  const tiedBans = [['freya', 2, 2, 26], ['masha', 2, 1, 26]];
  assert.deepEqual(
    rankProDraft(tiedBans, { freya: [['Exp']], masha: [['Exp']] }, '', 'bans', compareRu).map(r => r.id),
    ['masha', 'freya'],
  );
});
