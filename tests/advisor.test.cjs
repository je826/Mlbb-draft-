const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { runInNewContext } = require('node:vm');

const code = readFileSync(join(__dirname, '..', 'js', 'advisor.js'), 'utf8');
const createDraftAdvisor = runInNewContext(`${code}\ncreateDraftAdvisor;`);

function setup() {
  return createDraftAdvisor({
    counters: [['a', 'x', 4.5], ['a', 'y', -2], ['b', 'x', 3], ['b', 'y', 0.4], ['d', 'x', -8]],
    allies: [['a', 'b', 2]],
    guideCounters: [['c', 'x'], ['d', 'x']],
    guideAllies: [['a', 'c']],
  });
}

test('Контрпики: направление, пропуски и конфликт измерения со справочником', () => {
  const advisor = setup();
  assert.equal(advisor.matchup('a', 'x').points, 4.5);
  assert.equal(advisor.matchup('x', 'a').points, -4.5);
  assert.equal(advisor.matchup('a', 'a'), null);
  assert.equal(advisor.matchup('c', 'y'), null);
  assert.equal(advisor.matchup('c', 'x').points, null);
  assert.equal(advisor.matchup('d', 'x').points, -8);
  assert.equal(advisor.counterPicks(['a', 'b', 'c'], [], new Set()).length, 0);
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

test('Связки симметричны; текущий состав и кандидаты считаются отдельно', () => {
  const advisor = setup();
  assert.equal(advisor.synergy('b', 'a').points, 2);
  assert.equal(advisor.synergy('a', 'b').points, 2);
  assert.equal(advisor.synergy('c', 'a').points, null);
  assert.equal(advisor.synergy('a', 'x'), null);
  assert.equal(advisor.teamSynergies(['a', 'b', 'c']).length, 2);
  assert.equal(advisor.partners(['a', 'b', 'c'], ['a'], new Set(['b']))[0].id, 'c');
});
