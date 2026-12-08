const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

const { situationalBuild, BUILD_BOOTS, HERO_GROUPS } = require('../js/builds.js');

const load = (path, code) => runInNewContext(`${readFileSync(join(__dirname, '..', path), 'utf8')}\n${code}`);
const heroes = new Set(load('data/heroes.js', 'MLBB_HEROES').map(hero => hero.id));
const builds = load('data/advisor.js', 'MLBB_ADVISOR.builds');
const items = new Map(load('data/items.js', 'MLBB_ITEMS').map(item => [item.id, item]));
const ids = (hero, lane) => Array.from(
  situationalBuild(hero, builds[hero].find(row => row[0] === lane), items).options,
  row => row.id,
);

test('Все ядра и варианты снаряжения валидны; нет дублей и конфликтов пассивок', () => {
  assert.equal(Object.values(builds).flat().length, 163);
  for (const [id, note] of BUILD_BOOTS) {
    assert.ok(items.get(id).categories.includes('movement'), id);
    assert.ok(note);
  }
  for (const [hero, positions] of Object.entries(builds)) for (const build of positions) {
    const { options } = situationalBuild(hero, build, items);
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

test('Все ID героев в списках классификации js/builds.js существуют в каталоге', () => {
  for (const [groupName, set] of Object.entries(HERO_GROUPS)) {
    assert.ok(set.size > 0, groupName);
    for (const id of set) assert.ok(heroes.has(id), `${groupName}: неизвестный герой ${id}`);
  }
  for (const tankId of ['atlas', 'franco', 'hilda']) {
    assert.ok(HERO_GROUPS.FRONTLINERS.has(tankId), tankId);
  }
});

test('Полностью защитные сборки на линии опыта определяются как фронтлайн', () => {
  const balmondExp = ids('balmond', 'Exp');
  assert.ok(balmondExp.includes('dominance-ice') && balmondExp.includes('blade-armor'));
  assert.ok(!balmondExp.includes('sea-halberd') && !balmondExp.includes('blade-of-despair'));

  const soraExp = ids('sora', 'Exp');
  assert.ok(soraExp.includes('blade-armor') && soraExp.includes('chastise-pauldron'));
  assert.ok(!soraExp.includes('malefic-roar') && !soraExp.includes('blade-of-despair'));
});

test('Докупки различаются для автоатакеров, прокастовых стрелков, магов, лесников-стрелков и танков', () => {
  const claude = ids('claude', 'Gold');
  assert.ok(claude.includes('sea-halberd') && claude.includes('wind-of-nature'));
  assert.ok(!claude.includes('glowing-wand') && !claude.includes('demon-hunter-sword'));

  const harith = ids('harith', 'Gold');
  assert.ok(harith.includes('glowing-wand') && harith.includes('divine-glaive') && !harith.includes('sea-halberd'));

  const jawheadRoam = ids('jawhead', 'Roam');
  const jawheadExp = ids('jawhead', 'Exp');
  assert.ok(jawheadRoam.includes('blade-armor') && !jawheadRoam.includes('blade-of-despair'));
  assert.ok(!jawheadExp.includes('blade-armor') && jawheadExp.includes('blade-of-despair'));

  // Popol and Kupa remains a ranged physical marksman in Jungle.
  const popolJungle = ids('popol-and-kupa', 'Jungle');
  assert.ok(popolJungle.includes('wind-of-nature') && popolJungle.includes('malefic-gun'));

  // Burst/caster marksmen do not receive Demon Hunter Sword.
  for (const caster of ['brody', 'clint', 'beatrix']) {
    const opts = ids(caster, 'Gold');
    assert.ok(!opts.includes('demon-hunter-sword'), caster);
    assert.ok(opts.includes('wind-of-nature'), caster);
  }
  assert.ok(ids('brody', 'Gold').includes('blade-of-despair'));
  assert.ok(ids('clint', 'Gold').includes('blade-of-despair'));
});
