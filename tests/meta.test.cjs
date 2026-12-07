const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

const rankLane = runInNewContext(`${readFileSync(join(__dirname, '..', 'js', 'meta.js'), 'utf8')}\nrankLane;`);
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
});

const rankProDraft = runInNewContext(`${readFileSync(join(__dirname, '..', 'js', 'meta.js'), 'utf8')}\nrankProDraft;`);

test('ПРО-мета разделяет частоту драфта и винрейт, учитывает малую выборку', () => {
  const stats = [['hero-a', 6, 3, 2], ['hero-b', 1, 1, 10], ['hero-c', 0, 0, 12]];
  assert.deepEqual(Array.from(rankProDraft(stats, builds), row => row.id), ['hero-c', 'hero-b', 'hero-a']);
  assert.deepEqual(Array.from(rankProDraft(stats, builds, 'Mid', 'winRate'), row => row.id), ['hero-a', 'hero-b']);
  assert.equal(rankProDraft(stats, builds, 'Roam')[0].winRate, null);
});
