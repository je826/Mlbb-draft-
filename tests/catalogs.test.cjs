const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { existsSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { runInNewContext } = require('node:vm');

const ROOT = join(__dirname, '..');

function loadCatalog(file, name) {
  const path = join(ROOT, 'data', file);
  return runInNewContext(`${readFileSync(path, 'utf8')}\n${name};`, {}, { filename: path });
}

function assertHttpsUrl(url, label) {
  assert.equal(typeof url, 'string', `${label}: ожидалась строка URL`);
  const parsed = new URL(url);
  assert.equal(parsed.protocol, 'https:', `${label}: ожидался https:// (${url})`);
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
  const namesRu = new Set();
  for (const { id, nameRu, roles } of heroes) {
    assert.match(nameRu, /\p{Script=Cyrillic}/u);
    assert.ok(!namesRu.has(nameRu), `Повторяющееся русское имя: ${nameRu}`);
    namesRu.add(nameRu);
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

test('Снимок: для каждого героя есть три основных предмета, пары ссылаются на каталог', () => {
  const heroes = new Set(loadCatalog('heroes.js', 'MLBB_HEROES').map(row => row.id));
  const items = new Set(loadCatalog('items.js', 'MLBB_ITEMS').filter(row => row.tier === 3 && !row.categories.includes('movement')).map(row => row.id));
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
    for (const [lane, rank, ids, origin] of builds) {
      assert.ok(['Exp', 'Jungle', 'Roam', 'Mid', 'Gold'].includes(lane));
      assert.ok(['all', 'epic', 'legend', 'mythic', 'honor', 'glory'].includes(rank));
      assert.ok(['measured', 'guide'].includes(origin), hero);
      assert.equal(ids.length, 3, hero);
      assert.equal(new Set(ids).size, 3, hero);
      assert.ok(ids.every(id => items.has(id)), `${hero}: ${ids}`);
    }
  }
});

test('Мета: полная синхронизация с live-patch.json, https-ссылки и полная статистика рангов', () => {
  const heroes = new Set(loadCatalog('heroes.js', 'MLBB_HEROES').map(row => row.id));
  const items = new Set(loadCatalog('items.js', 'MLBB_ITEMS').map(row => row.id));
  const snapshot = loadCatalog('advisor.js', 'MLBB_ADVISOR');
  const patch = JSON.parse(readFileSync(join(ROOT, 'data', 'live-patch.json'), 'utf8'));
  assert.deepEqual(structuredClone(snapshot.patch), patch);
  assertHttpsUrl(patch.url, 'patch.url');
  if (patch.fullNotesUrl) assertHttpsUrl(patch.fullNotesUrl, 'patch.fullNotesUrl');
  assert.ok(snapshot.date >= patch.released);
  for (const [id, text] of snapshot.patch.items) {
    assert.ok(items.has(id), id);
    assert.match(text, /\p{Script=Cyrillic}/u);
  }
  for (const [title, text] of snapshot.patch.notes ?? []) {
    assert.match(title, /\p{Script=Cyrillic}/u);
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

test('ПРО-мета: полные драфты, https-ссылки, актуальный турнир отдельно от архива', () => {
  const heroes = new Set(loadCatalog('heroes.js', 'MLBB_HEROES').map(row => row.id));
  const live = loadCatalog('pro-meta.js', 'MLBB_PRO_META');
  const archive = loadCatalog('pro-archive.js', 'MLBB_PRO_ARCHIVE');
  const patch = loadCatalog('advisor.js', 'MLBB_ADVISOR').patch;
  assert.equal(live.patch, patch.version);
  assert.equal(archive.reduce((sum, event) => sum + event.games, 0), 557);
  assertHttpsUrl(live.editorial.source, 'editorial.source');
  for (const [label, url] of live.highlights.links) {
    assert.match(label, /\p{Script=Cyrillic}/u);
    assertHttpsUrl(url, label);
  }
  for (const event of [...live.events, ...archive]) {
    assertHttpsUrl(event.source, event.id);
    assert.ok(event.from <= event.to && event.to <= live.checkedAt);
    assert.ok(archive.includes(event) ? event.to < patch.released : event.from >= patch.released);
    assert.equal(new Set(event.stats.map(([id]) => id)).size, event.stats.length);
    const totals = [0, 0, 0];
    for (const [id, picks, wins, bans] of event.stats) {
      assert.ok(heroes.has(id), id);
      assert.ok([picks, wins, bans].every(n => Number.isInteger(n) && n >= 0), id);
      assert.ok(wins <= picks && picks + bans <= event.games, id);
      totals[0] += picks;
      totals[1] += wins;
      totals[2] += bans;
    }
    assert.deepEqual(totals, [10 * event.games, 5 * event.games, 10 * event.games], event.id);
  }
  assert.equal(live.events[0].stats.length, 57);
  assert.deepEqual(Array.from(live.events[0].stats.find(([id]) => id === 'freya')), ['freya', 2, 2, 26]);
  assert.deepEqual(Object.keys(live.editorial.lanes).sort(), ['Exp', 'Gold', 'Jungle', 'Mid', 'Roam']);
  for (const ids of Object.values(live.editorial.lanes)) for (const id of ids) assert.ok(heroes.has(id), id);
});

test('Редакционные заметки data/notes.js валидны и не дублируются', () => {
  const heroes = new Set(loadCatalog('heroes.js', 'MLBB_HEROES').map(row => row.id));
  const notes = loadCatalog('notes.js', 'MLBB_MECHANIC_NOTES');
  const snapshot = loadCatalog('advisor.js', 'MLBB_ADVISOR');
  const counterMap = new Map(snapshot.counters.map(([a, b, val]) => [`${a}:${b}`, val]));
  const seenCounters = new Set();
  for (const [a, b, text] of notes.counters) {
    assert.ok(heroes.has(a) && heroes.has(b) && a !== b, `${a}:${b}`);
    assert.ok(!seenCounters.has(`${a}:${b}`), `Дубль counter note: ${a}:${b}`);
    seenCounters.add(`${a}:${b}`);
    assert.match(text, /\p{Script=Cyrillic}.{15,}/u, `${a}:${b}`);
    const measured = a < b ? counterMap.get(`${a}:${b}`) : (counterMap.has(`${b}:${a}`) ? -counterMap.get(`${b}:${a}`) : undefined);
    assert.ok(measured === undefined || measured >= 0, `Заметка противоречит замеру: ${a}:${b} (${measured})`);
  }
  const seenAllies = new Set();
  for (const [a, b, text] of notes.allies) {
    assert.ok(heroes.has(a) && heroes.has(b) && a !== b, `${a}:${b}`);
    const pair = a < b ? `${a}:${b}` : `${b}:${a}`;
    assert.ok(!seenAllies.has(pair), `Дубль ally note: ${pair}`);
    seenAllies.add(pair);
    assert.match(text, /\p{Script=Cyrillic}.{15,}/u, pair);
  }
});

test('У каждого героя есть уникальный мини-гайд: драфт, карта и две фишки', () => {
  const heroes = new Set(loadCatalog('heroes.js', 'MLBB_HEROES').map(row => row.id));
  const guides = loadCatalog('hero-guides.js', 'MLBB_HERO_GUIDES');
  assert.deepEqual(new Set(Object.keys(guides)), heroes);
  const unique = new Set();
  for (const [id, { pick, map, tips }] of Object.entries(guides)) {
    assert.equal(tips.length, 2, id);
    for (const text of [pick, map, ...tips]) {
      assert.match(text, /\p{Script=Cyrillic}.{20,}/u, id);
      assert.ok(!unique.has(text), `${id}: повтор текста`);
      unique.add(text);
    }
  }
});

test('Хеши локальных ресурсов в index.html актуальны, мусорные файлы и опечатки отсутствуют', () => {
  assert.equal(existsSync(join(ROOT, 'test.html')), false, 'Черновой файл test.html должен быть удалён');
  const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
  const assetPattern = /<(?:script|link)\b[^>]*?\b(?:src|href)=(["'])(?!https?:|\/\/|data:)((?:js|data)\/[\w./-]+\.js|[\w./-]+\.css)(?:\?v=([^"'&]*))?\1/g;
  const matches = [...html.matchAll(assetPattern)];
  assert.ok(matches.length >= 10);
  for (const [, , relPath, actualHash] of matches) {
    const filePath = join(ROOT, relPath);
    assert.ok(existsSync(filePath), `Ресурс не найден: ${relPath}`);
    const expectedHash = createHash('sha256').update(readFileSync(filePath)).digest('hex').slice(0, 12);
    assert.equal(actualHash, expectedHash, `Устаревший хеш ${relPath}: ${actualHash} !== ${expectedHash}`);
  }
  for (const rel of ['index.html', 'data/live-patch.json', 'data/pro-meta.js']) {
    const content = readFileSync(join(ROOT, rel), 'utf8');
    assert.doesNotMatch(content, /Фре[яюе](?!й)/, `Несогласованное написание «Фрейя» в ${rel}`);
  }
});
