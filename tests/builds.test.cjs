const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

const load = (path, code) => runInNewContext(`${readFileSync(join(__dirname, '..', path), 'utf8')}\n${code}`);
const { situationalBuild, BUILD_BOOTS } = load('js/builds.js', '({ situationalBuild, BUILD_BOOTS })');
const builds = load('data/advisor.js', 'MLBB_ADVISOR.builds');
const items = new Map(load('data/items.js', 'MLBB_ITEMS').map(item => [item.id, item]));
const ids = (hero, lane) => Array.from(situationalBuild(hero, builds[hero].find(row => row[0] === lane)).options, row => row.id);

test('Все ядра и варианты снаряжения валидны; нет дублей и конфликтов пассивок', () => {
  assert.equal(Object.values(builds).flat().length, 163);
  for (const [id, note] of BUILD_BOOTS) {
    assert.ok(items.get(id).categories.includes('movement'), id);
    assert.ok(note);
  }
  for (const [hero, positions] of Object.entries(builds)) for (const build of positions) {
    const { options } = situationalBuild(hero, build);
    const core = build[2];
    const combined = [...core, ...options.map(row => row.id)];
    assert.ok(options.length >= 3, hero);
    assert.equal(new Set(combined).size, combined.length, hero);
    for (const id of combined) assert.equal(items.get(id)?.tier, 3, id);
    for (const { when, text } of options) assert.ok(when.length && text.length, hero);
    for (const group of [['dominance-ice', 'glowing-wand', 'sea-halberd'], ['malefic-gun', 'malefic-roar']]) {
      assert.ok(combined.filter(id => group.includes(id)).length <= 1, hero);
    }
  }
});

test('Докупки различаются для физического стрелка, магического стрелка и танка', () => {
  const claude = ids('claude', 'Gold');
  assert.ok(claude.includes('sea-halberd') && claude.includes('wind-of-nature'));
  assert.ok(!claude.includes('glowing-wand') && !claude.includes('demon-hunter-sword'));
  const harith = ids('harith', 'Gold');
  assert.ok(harith.includes('glowing-wand') && harith.includes('divine-glaive') && !harith.includes('sea-halberd'));
  const jawheadRoam = ids('jawhead', 'Roam');
  const jawheadExp = ids('jawhead', 'Exp');
  assert.ok(jawheadRoam.includes('blade-armor') && !jawheadRoam.includes('blade-of-despair'));
  assert.ok(!jawheadExp.includes('blade-armor') && jawheadExp.includes('blade-of-despair'));
});
