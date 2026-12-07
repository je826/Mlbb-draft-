const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { runInNewContext } = require('node:vm');

function loadCatalog(file, name) {
  const path = join(__dirname, '..', 'data', file);
  return runInNewContext(`${readFileSync(path, 'utf8')}\n${name};`, {}, { filename: path });
}

function checkIdentity(rows) {
  const ids = new Set();
  const names = new Set();
  for (const { id, nameEn } of rows) {
    assert.match(id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    assert.ok(!ids.has(id), `Повторяющийся id: ${id}`);
    assert.match(nameEn, /\S/);
    assert.ok(!names.has(nameEn), `Повторяющееся имя: ${nameEn}`);
    ids.add(id);
    names.add(nameEn);
  }
  return ids;
}

function checkTags(tags, allowed, id) {
  assert.ok(Array.isArray(tags) && tags.length > 0, `Нет тегов для ${id}`);
  assert.equal(new Set(tags).size, tags.length, `Дубли тегов для ${id}`);
  for (const tag of tags) assert.ok(allowed.includes(tag), `Неверный тег ${tag} для ${id}`);
}

test('Каталог героев: уникальные ID, русские имена и классы', () => {
  const heroes = loadCatalog('heroes.js', 'MLBB_HEROES');
  assert.equal(heroes.length, 133);
  const ids = checkIdentity(heroes);
  for (const { id, nameRu, roles } of heroes) {
    assert.match(nameRu, /\p{Script=Cyrillic}/u);
    checkTags(roles, ['assassin', 'fighter', 'mage', 'marksman', 'support', 'tank'], id);
  }
  for (const id of ['atlas', 'gord', 'layla', 'diggie', 'tigreal']) assert.ok(ids.has(id), id);
});

test('Каталог предметов: уникальные ID, категории и уровни', () => {
  const items = loadCatalog('items.js', 'MLBB_ITEMS');
  assert.equal(items.length, 92);
  checkIdentity(items);
  const namesRu = new Set();
  for (const { id, nameRu, categories, tier } of items) {
    assert.match(nameRu, /\p{Script=Cyrillic}/u);
    assert.ok(!namesRu.has(nameRu));
    namesRu.add(nameRu);
    checkTags(categories, ['attack', 'magic', 'defense', 'movement'], id);
    assert.ok([1, 2, 3, null].includes(tier), `Неверный уровень ${id}`);
    assert.equal(tier === null, id.endsWith('-potion'), `Неверный уровень ${id}`);
  }
  assert.equal(items.find(({ id }) => id === 'fleeting-time').categories.length, 3);
});

test('Снимок: для каждого героя есть полная сборка, пары ссылаются на каталог', () => {
  const heroes = new Set(loadCatalog('heroes.js', 'MLBB_HEROES').map(row => row.id));
  const items = new Set(loadCatalog('items.js', 'MLBB_ITEMS').filter(row => row.tier === 3).map(row => row.id));
  const snapshot = loadCatalog('advisor.js', 'MLBB_ADVISOR');
  assert.match(snapshot.source, /^[a-f0-9]{40}$/);
  assert.match(snapshot.date, /^\d{4}-\d{2}-\d{2}$/);
  for (const table of ['counters', 'allies', 'guideCounters', 'guideAllies']) {
    const keys = new Set();
    assert.ok(snapshot[table].length > 0);
    for (const [a, b, value] of snapshot[table]) {
      assert.ok(heroes.has(a) && heroes.has(b) && a !== b);
      assert.ok(!keys.has(`${a}:${b}`));
      keys.add(`${a}:${b}`);
      if (table !== 'guideCounters') assert.ok(a < b);
      if (table === 'counters') assert.ok(Number.isFinite(value) && Math.abs(value) <= 100);
      if (table === 'allies') assert.ok(Number.isFinite(value) && value > 0 && value <= 100);
    }
  }
  assert.deepEqual(new Set(Object.keys(snapshot.builds)), heroes);
  for (const [hero, builds] of Object.entries(snapshot.builds)) {
    assert.ok(builds.length > 0, hero);
    assert.equal(new Set(builds.map(([lane]) => lane)).size, builds.length, hero);
    for (const [lane, rank, ids] of builds) {
      assert.ok(['Exp', 'Jungle', 'Roam', 'Mid', 'Gold'].includes(lane));
      assert.ok(['all', 'epic', 'legend', 'mythic', 'honor', 'glory', 'adapted'].includes(rank));
      assert.equal(ids.length, 6, hero);
      assert.equal(new Set(ids).size, 6, hero);
      assert.ok(ids.every(id => items.has(id)), `${hero}: ${ids}`);
    }
  }
});

test('Мета: версия патча, локализованные изменённые предметы и полная статистика рангов', () => {
  const heroes = new Set(loadCatalog('heroes.js', 'MLBB_HEROES').map(row => row.id));
  const items = new Set(loadCatalog('items.js', 'MLBB_ITEMS').map(row => row.id));
  const snapshot = loadCatalog('advisor.js', 'MLBB_ADVISOR');
  const patch = JSON.parse(readFileSync(join(__dirname, '..', 'data', 'live-patch.json'), 'utf8'));
  assert.equal(snapshot.patch.version, patch.version);
  assert.equal(snapshot.patch.released, patch.released);
  assert.equal(snapshot.patch.url, patch.url);
  assert.ok(snapshot.date >= patch.released);
  for (const [id, text] of snapshot.patch.items) {
    assert.ok(items.has(id));
    assert.match(text, /\p{Script=Cyrillic}/u);
  }
  assert.deepEqual(Object.keys(snapshot.rankings).sort(), ['all', 'epic', 'glory', 'honor', 'legend', 'mythic']);
  for (const entries of Object.values(snapshot.rankings)) {
    assert.equal(entries.length, heroes.size);
    assert.deepEqual(new Set(entries.map(([id]) => id)), heroes);
    for (const [, ...rates] of entries) {
      assert.equal(rates.length, 3);
      assert.ok(rates.every(value => Number.isFinite(value) && value >= 0 && value <= 100));
    }
  }
});
