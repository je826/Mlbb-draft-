const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { runInNewContext } = require('node:vm');

const { createDraftAdvisor } = require('../js/advisor.js');
const { rankLane, rankProDraft } = require('../js/meta.js');
const { situationalBuild, BUILD_BOOTS } = require('../js/builds.js');
const { initDraftApp, DRAFT_STORAGE_KEY, INITIAL_BANS, MAX_BANS } = require('../js/draft.js');

const ROOT = join(__dirname, '..');
const loadData = (file, expr) => runInNewContext(
  `${readFileSync(join(ROOT, 'data', file), 'utf8')}\n${expr};`,
);

function realDeps(overrides = {}) {
  return {
    MLBB_HEROES: loadData('heroes.js', 'MLBB_HEROES'),
    MLBB_ITEMS: loadData('items.js', 'MLBB_ITEMS'),
    MLBB_ADVISOR: loadData('advisor.js', 'MLBB_ADVISOR'),
    MLBB_PRO_META: loadData('pro-meta.js', 'MLBB_PRO_META'),
    MLBB_PRO_ARCHIVE: loadData('pro-archive.js', 'MLBB_PRO_ARCHIVE'),
    MLBB_HERO_GUIDES: loadData('hero-guides.js', 'MLBB_HERO_GUIDES'),
    MLBB_MECHANIC_NOTES: loadData('notes.js', 'MLBB_MECHANIC_NOTES'),
    createDraftAdvisor,
    rankLane,
    rankProDraft,
    situationalBuild,
    BUILD_BOOTS,
    ...overrides,
  };
}

class FakeElement {
  constructor(tagName, id = '') {
    this.tagName = tagName.toUpperCase();
    this.id = id;
    this.className = '';
    this.children = [];
    this.childNodes = [];
    this.parentElement = null;
    this.attributes = new Map();
    this.listeners = new Map();
    this.hidden = false;
    this.disabled = false;
    this.open = false;
    this.focused = false;
    this.scrolled = false;
    this.href = '';
    this.title = '';
    this.type = '';
    this.label = '';
    this.target = '';
    this.rel = '';
    this.scope = '';
    this._value = '';
  }

  get childElementCount() {
    return this.children.length;
  }

  get options() {
    const out = [];
    const walk = node => {
      for (const child of node.children) {
        if (child.tagName === 'OPTION') out.push(child);
        else walk(child);
      }
    };
    walk(this);
    return out;
  }

  get value() {
    if (this.tagName === 'SELECT') {
      const opts = this.options;
      if (opts.some(opt => opt.value === this._value)) return this._value;
      return opts.length ? opts[0].value : this._value;
    }
    return this._value;
  }

  set value(val) {
    this._value = String(val ?? '');
  }

  get textContent() {
    return this.childNodes.map(node => (typeof node === 'string' ? node : node.textContent)).join('');
  }

  set textContent(val) {
    this.children = [];
    this.childNodes = val === '' || val === undefined || val === null ? [] : [String(val)];
  }

  append(...nodes) {
    for (const node of nodes) {
      if (typeof node === 'string') {
        this.childNodes.push(node);
      } else if (node instanceof FakeElement) {
        node.parentElement = this;
        this.children.push(node);
        this.childNodes.push(node);
      }
    }
  }

  replaceChildren(...nodes) {
    this.children = [];
    this.childNodes = [];
    this.append(...nodes);
  }

  setAttribute(name, val) {
    this.attributes.set(name, String(val));
  }

  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }

  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }

  dispatchEvent(type) {
    for (const fn of this.listeners.get(type) ?? []) fn({ target: this, type });
  }

  click() {
    if (this.disabled) return;
    this.dispatchEvent('click');
  }

  focus() {
    this.focused = true;
  }

  scrollIntoView() {
    this.scrolled = true;
  }

  queryAll(predicate) {
    const out = [];
    const walk = node => {
      for (const child of node.children) {
        if (predicate(child)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }
}

function createFakeDocumentFromIndexHtml() {
  const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
  const byId = new Map();
  // Register every element id declared in index.html with its real tag name and `hidden` state.
  for (const match of html.matchAll(/<([a-z0-9]+)\b[^>]*\bid="([^"]+)"[^>]*>/gi)) {
    const [full, tag, id] = match;
    const el = new FakeElement(tag, id);
    if (/\bhidden(?:\s*=|\s|>)/i.test(full)) el.hidden = true;
    byId.set(id, el);
  }
  // Pre-populate static <option> children for selects that have them in index.html.
  for (const match of html.matchAll(/<select\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/select>/gi)) {
    const [, id, inner] = match;
    const select = byId.get(id);
    for (const optMatch of inner.matchAll(/<option\b[^>]*\bvalue="([^"]*)"[^>]*>([\s\S]*?)<\/option>/gi)) {
      const opt = new FakeElement('option');
      opt.value = optMatch[1];
      opt.textContent = optMatch[2];
      select.append(opt);
    }
  }
  return {
    byId,
    getElementById: id => byId.get(id) ?? null,
    createElement: tag => new FakeElement(tag),
  };
}

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, val) => map.set(key, String(val)),
    removeItem: key => map.delete(key),
    dump: () => Object.fromEntries(map.entries()),
  };
}

function createFakeWindow(hash = '') {
  const listeners = new Map();
  return {
    location: { hash },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    triggerHash(newHash) {
      this.location.hash = newHash;
      for (const fn of listeners.get('hashchange') ?? []) fn({ type: 'hashchange' });
    },
  };
}

test('initDraftApp показывает понятный баннер ошибки, если скрипт данных не загрузился', () => {
  const doc = createFakeDocumentFromIndexHtml();
  const app = initDraftApp(doc, realDeps({ MLBB_ADVISOR: undefined }));
  assert.equal(app, null);
  const banner = doc.getElementById('app-error');
  assert.equal(banner.hidden, false);
  assert.match(banner.textContent, /MLBB_ADVISOR/);
});

test('Инициализация, пример драфта, сброс и кнопка отмены («Отменить»)', () => {
  const doc = createFakeDocumentFromIndexHtml();
  const storage = createMemoryStorage();
  const win = createFakeWindow();
  const app = initDraftApp(doc, realDeps({ storage, window: win }));
  assert.ok(app);
  assert.equal(doc.getElementById('app-error').hidden, true);
  assert.equal(doc.getElementById('progress').textContent, 'Пиков: 0 из 10');
  assert.equal(app.getDraft().blue.bans.length, INITIAL_BANS);

  // Load example draft (layla vs atlas + gord).
  doc.getElementById('example').click();
  assert.equal(doc.getElementById('progress').textContent, 'Пиков: 3 из 10');
  assert.equal(app.getDraft().blue.picks[0], 'layla');
  assert.deepEqual(app.getDraft().red.picks.slice(0, 2), ['atlas', 'gord']);
  assert.match(doc.getElementById('comment').textContent, /Атлас стягивает врагов/);

  // Reset clears draft and shows Undo bar.
  doc.getElementById('reset').click();
  assert.equal(doc.getElementById('progress').textContent, 'Пиков: 0 из 10');
  const notice = doc.getElementById('draft-notice');
  assert.equal(notice.hidden, false);
  const undoBtn = notice.queryAll(el => el.tagName === 'BUTTON' && el.textContent === 'Отменить')[0];
  assert.ok(undoBtn);
  undoBtn.click();
  assert.equal(doc.getElementById('progress').textContent, 'Пиков: 3 из 10');
  assert.equal(app.getDraft().blue.picks[0], 'layla');
  assert.equal(notice.hidden, true);
});

test('Слоты банов ограничены MAX_BANS и поддерживают удаление', () => {
  const doc = createFakeDocumentFromIndexHtml();
  const app = initDraftApp(doc, realDeps({ storage: createMemoryStorage(), window: createFakeWindow() }));
  const blueCard = () => doc.getElementById('board').children[0];
  const addBanBtn = () => blueCard().queryAll(el => el.tagName === 'BUTTON' && el.textContent === '+ Слот бана')[0];

  while (app.getDraft().blue.bans.length < MAX_BANS) addBanBtn().click();
  assert.equal(app.getDraft().blue.bans.length, MAX_BANS);
  assert.equal(addBanBtn().disabled, true);
  addBanBtn().click();
  assert.equal(app.getDraft().blue.bans.length, MAX_BANS);

  const removeBtns = blueCard().queryAll(el => el.tagName === 'BUTTON' && el.className === 'slot-remove');
  assert.equal(removeBtns.length, MAX_BANS);
  removeBtns[0].click();
  assert.equal(app.getDraft().blue.bans.length, MAX_BANS - 1);
  assert.equal(addBanBtn().disabled, false);
});

test('Поиск героев фильтрует по русским и английским именам, сохраняя уже выбранный слот', () => {
  const doc = createFakeDocumentFromIndexHtml();
  initDraftApp(doc, realDeps({ storage: createMemoryStorage(), window: createFakeWindow() }));
  doc.getElementById('example').click();

  const search = doc.getElementById('hero-search');
  search.value = 'Fanny';
  search.dispatchEvent('input');
  assert.equal(doc.getElementById('hero-search-clear').hidden, false);
  assert.match(doc.getElementById('hero-search-status').textContent, /Найдено героев: 1/);

  const bluePick1 = doc.getElementById('board').children[0].queryAll(el => el.tagName === 'SELECT')[0];
  assert.equal(bluePick1.value, 'layla');
  assert.ok(bluePick1.options.some(opt => opt.value === 'layla'));
  assert.ok(bluePick1.options.some(opt => opt.value === 'fanny' && opt.textContent === 'Фанни (Fanny)'));

  doc.getElementById('hero-search-clear').click();
  assert.equal(search.value, '');
  assert.equal(bluePick1.options.length, 134);
});

test('Ленивый рендер <details>, уникальные aria-label у «Справочник» и подсветка только #1', () => {
  const doc = createFakeDocumentFromIndexHtml();
  initDraftApp(doc, realDeps({ storage: createMemoryStorage(), window: createFakeWindow() }));
  doc.getElementById('example').click();

  const counterBox = doc.getElementById('counter-results');
  const topCards = counterBox.queryAll(el => el.tagName === 'ARTICLE');
  assert.equal(topCards.length, 4);
  assert.equal(topCards[0].className, 'result result-top');
  assert.equal(topCards[1].className, 'result');

  // Guide buttons carry hero-specific aria-labels.
  const guideButtons = counterBox.queryAll(el => el.tagName === 'BUTTON' && el.textContent === 'Справочник');
  assert.equal(guideButtons.length, 4);
  for (const btn of guideButtons) assert.match(btn.getAttribute('aria-label'), /^Справочник: .+/);
  assert.equal(new Set(guideButtons.map(b => b.getAttribute('aria-label'))).size, 4);

  // Second candidate's collapsed build preview is empty until opened.
  const secondPreview = topCards[1].queryAll(el => el.tagName === 'DETAILS')[0];
  assert.equal(secondPreview.open, false);
  assert.equal(secondPreview.children.length, 1); // only <summary>
  secondPreview.open = true;
  secondPreview.dispatchEvent('toggle');
  assert.ok(secondPreview.children.length > 1);

  // Collapsed "Другие варианты" renders cards only on toggle and never marks them result-top.
  const more = counterBox.children.find(el => el.tagName === 'DETAILS');
  assert.ok(more);
  assert.equal(more.children.length, 1);
  more.open = true;
  more.dispatchEvent('toggle');
  const extraCards = more.queryAll(el => el.tagName === 'ARTICLE');
  assert.ok(extraCards.length > 0);
  assert.ok(extraCards.every(card => card.className === 'result'));

  // Clicking "Взять в пик" adds candidate into free blue slot.
  const pickBtn = topCards[0].queryAll(el => el.tagName === 'BUTTON' && el.textContent === 'Взять в пик')[0];
  pickBtn.click();
  assert.equal(doc.getElementById('progress').textContent, 'Пиков: 4 из 10');
});

test('ПРО-мета обновляет баннер в архиве, якорь #meta-gear раскрывает <details>, подмена линии объясняется', () => {
  const doc = createFakeDocumentFromIndexHtml();
  const win = createFakeWindow();
  const app = initDraftApp(doc, realDeps({ storage: createMemoryStorage(), window: win }));

  const takeaway = doc.getElementById('pro-takeaway');
  assert.match(takeaway.textContent, /Фрейя/);
  assert.doesNotMatch(takeaway.textContent, /Фрея/);

  const proEvent = doc.getElementById('pro-event');
  proEvent.value = 'mpl-id-season-18';
  proEvent.dispatchEvent('change');
  assert.match(takeaway.textContent, /Архив MPL ID S18/);
  assert.doesNotMatch(takeaway.textContent, /ML Masters Series/);

  // Clicking #meta-gear link or changing hash opens collapsed <details id="meta-gear">.
  const gear = doc.getElementById('meta-gear');
  assert.equal(gear.open, false);
  doc.getElementById('meta-gear-link').click();
  assert.equal(gear.open, true);
  gear.open = false;
  win.triggerHash('#meta-gear');
  assert.equal(gear.open, true);

  // Opening Belerick for Exp (only Roam exists) shows explicit fallback notice.
  app.openProfile('belerick', 'Exp');
  assert.match(doc.getElementById('profile-build').textContent, /Линия опыта.*нет отдельной сборки.*Роум/);
  // Opening Belerick for Roam shows no fallback notice.
  app.openProfile('belerick', 'Roam');
  assert.doesNotMatch(doc.getElementById('profile-build').textContent, /нет отдельной сборки/);
});

test('localStorage восстанавливает валидный драфт и безопасно игнорирует битые данные', () => {
  const storage = createMemoryStorage();
  const doc1 = createFakeDocumentFromIndexHtml();
  initDraftApp(doc1, realDeps({ storage, window: createFakeWindow() }));
  doc1.getElementById('example').click();
  assert.ok(storage.getItem(DRAFT_STORAGE_KEY));

  // New session restores draft cleanly.
  const doc2 = createFakeDocumentFromIndexHtml();
  const app2 = initDraftApp(doc2, realDeps({ storage, window: createFakeWindow() }));
  assert.equal(doc2.getElementById('progress').textContent, 'Пиков: 3 из 10');
  assert.equal(app2.getDraft().blue.picks[0], 'layla');

  // Corrupted JSON or duplicate/unknown heroes do not crash.
  const broken = createMemoryStorage({ [DRAFT_STORAGE_KEY]: '{not valid json' });
  const doc3 = createFakeDocumentFromIndexHtml();
  assert.ok(initDraftApp(doc3, realDeps({ storage: broken, window: createFakeWindow() })));
  assert.equal(doc3.getElementById('progress').textContent, 'Пиков: 0 из 10');

  const dup = createMemoryStorage({
    [DRAFT_STORAGE_KEY]: JSON.stringify({
      draft: {
        blue: { picks: ['layla', 'layla', 'no-such-hero', '', ''], bans: ['atlas'] },
        red: { picks: ['atlas', '', '', '', ''], bans: ['gord', 'a', 'b', 'c', 'd', 'e', 'f'] },
      },
    }),
  });
  const doc4 = createFakeDocumentFromIndexHtml();
  const app4 = initDraftApp(doc4, realDeps({ storage: dup, window: createFakeWindow() }));
  assert.deepEqual(app4.getDraft().blue.picks, ['layla', '', '', '', '']);
  assert.equal(app4.getDraft().red.picks[0], ''); // atlas already taken in blue bans
  assert.equal(app4.getDraft().red.bans.length, MAX_BANS);
});
