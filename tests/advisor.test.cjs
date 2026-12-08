const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { runInNewContext } = require('node:vm');

const { createDraftAdvisor } = require('../js/advisor.js');
const { MLBB_MECHANIC_NOTES } = require('../data/notes.js');

const loadCatalog = (file, name) => runInNewContext(
  `${readFileSync(join(__dirname, '..', 'data', file), 'utf8')}\n${name};`,
);

function setup(notes = null) {
  return createDraftAdvisor({
    counters: [['a', 'x', 4.5], ['a', 'y', -2], ['b', 'x', 3], ['b', 'y', 0.4], ['d', 'x', -8]],
    allies: [['a', 'b', 2]],
    guideCounters: [['c', 'x'], ['d', 'x']],
    guideAllies: [['a', 'c']],
  }, notes);
}

test('Контрпики: направление, пропуски и конфликт измерения со справочником', () => {
  const advisor = setup();
  assert.equal(advisor.matchup('a', 'x').points, 4.5);
  assert.equal(advisor.matchup('x', 'a').points, -4.5);
  assert.equal(advisor.matchup('a', 'a'), null);
  assert.equal(advisor.matchup('c', 'y'), null);
  assert.equal(advisor.matchup('c', 'x').points, null);
  assert.equal(advisor.matchup('c', 'x').note, 'Указан как контрпик в справочнике героев.');
  // Contradictory guideCounters note is suppressed when measured points < 0.
  assert.deepEqual(advisor.matchup('d', 'x'), { points: -8, note: '', mechanic: undefined });
  assert.equal(advisor.counterPicks(['a', 'b', 'c'], [], new Set()).length, 0);
});

test('Нормализует неотсортированные пары на входе createDraftAdvisor', () => {
  const advisor = createDraftAdvisor({
    counters: [['z', 'a', 3.5]],
    allies: [['z', 'b', 1.8]],
    guideCounters: [],
    guideAllies: [['y', 'a']],
  }, null);
  assert.equal(advisor.matchup('z', 'a').points, 3.5);
  assert.equal(advisor.matchup('a', 'z').points, -3.5);
  assert.equal(advisor.synergy('b', 'z').points, 1.8);
  assert.equal(advisor.synergy('a', 'y').note, 'Связка указана в справочнике героев.');
});

test('Драфт: учитывает отрицательные матчапы, не рекомендует занятых, работает для одной цели', () => {
  const advisor = setup();
  const roster = ['a', 'b', 'c', 'd', 'x', 'y'];
  const team = advisor.counterPicks(roster, ['x', 'y'], new Set(['x', 'y']));
  assert.deepEqual(Array.from(team, r => r.id), ['b', 'a', 'c']);
  assert.equal(team[1].score, 2.5);
  assert.equal(team[1].measured, 2);
  assert.equal(team[2].measured, 0);
  assert.deepEqual(Array.from(advisor.counterPicks(roster, ['x'], new Set(['b'])), r => r.id), ['a', 'c']);
});

test('counterPicks ставит непротиворечивые гайды выше смешанных кандидатов с минусовой суммой', () => {
  const advisor = createDraftAdvisor({
    counters: [['pos', 'x', 2], ['mixed', 'x', 1.2], ['mixed', 'y', -5.6], ['badguide', 'x', -3.2]],
    allies: [],
    guideCounters: [['guide', 'x'], ['badguide', 'y']],
    guideAllies: [],
  }, null);
  const ranked = advisor.counterPicks(['mixed', 'badguide', 'guide', 'pos'], ['x', 'y'], new Set(['x', 'y']));
  assert.deepEqual(ranked.map(r => r.id), ['pos', 'guide', 'badguide', 'mixed']);
  assert.equal(ranked[3].score, -4.4);
});

test('Связки симметричны; текущий состав и кандидаты считаются отдельно', () => {
  const advisor = setup();
  assert.equal(advisor.synergy('b', 'a').points, 2);
  assert.equal(advisor.synergy('a', 'b').points, 2);
  assert.equal(advisor.synergy('c', 'a').points, null);
  assert.equal(advisor.synergy('a', 'x'), null);
  assert.equal(advisor.teamSynergies(['a', 'b', 'c']).length, 2);
  assert.equal(advisor.partners(['a', 'b', 'c'], ['a'], new Set(['b']))[0].id, 'c');
});

test('partners округляет сумму до сотых и корректно разрешает ничьи (2.3 + 1.4 == 3.7)', () => {
  const synth = createDraftAdvisor({
    counters: [],
    allies: [['a', 'one', 3.7], ['a', 'two', 2.3], ['b', 'two', 1.4]],
    guideCounters: [],
    guideAllies: [],
  }, null);
  const res = synth.partners(['one', 'two'], ['a', 'b'], new Set(['a', 'b']));
  assert.deepEqual(res.map(r => r.id), ['two', 'one']);
  assert.equal(res[0].score, 3.7);
  assert.equal(res[0].measured, 2);

  // Check real snapshot pairs previously inverted by IEEE-754 drift.
  const heroes = loadCatalog('heroes.js', 'MLBB_HEROES').map(h => h.id);
  const snapshot = loadCatalog('advisor.js', 'MLBB_ADVISOR');
  const realAdvisor = createDraftAdvisor(snapshot, MLBB_MECHANIC_NOTES);
  const ab = realAdvisor.partners(heroes, ['angela', 'benedetta'], new Set(['angela', 'benedetta']));
  assert.ok(ab.findIndex(r => r.id === 'balmond') < ab.findIndex(r => r.id === 'uranus'));
  assert.equal(ab.find(r => r.id === 'balmond').score, 3.7);
  const aj = realAdvisor.partners(heroes, ['angela', 'johnson'], new Set(['angela', 'johnson']));
  assert.equal(aj[0].id, 'balmond');
});

test('Редакционные заметки по механике подключаются отдельно и не противоречат минусу', () => {
  const advisor = createDraftAdvisor(
    { counters: [['diggie', 'atlas', -2]], allies: [], guideCounters: [], guideAllies: [] },
    MLBB_MECHANIC_NOTES,
  );
  assert.equal(advisor.matchup('diggie', 'atlas').mechanic, undefined);
  assert.equal(advisor.matchup('diggie', 'atlas').note, '');
  assert.ok(advisor.matchup('diggie', 'tigreal').mechanic.includes('Дигги'));
});
