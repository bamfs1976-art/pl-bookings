// How a finished match is graded: players' cards only, as bookmakers settle
// card markets. Run with: node tests/test-grading.mjs
import assert from 'node:assert/strict';

const A = await import('../scripts/accas.mjs');
let passed = 0;
function t(name, fn) { fn(); passed++; console.log('  ok - ' + name); }

const fixture = (events, withLineups = true) => ({
  fixture: { status: { short: 'FT' } },
  teams: { home: { id: 1 }, away: { id: 2 } },
  lineups: withLineups ? [
    { team: { id: 1 }, startXI: [{ player: { id: 11 } }, { player: { id: 12 } }], substitutes: [{ player: { id: 13 } }] },
    { team: { id: 2 }, startXI: [{ player: { id: 21 } }], substitutes: [{ player: { id: 22 } }] },
  ] : [],
  events,
});
const card = (team, player, detail) => ({ type: 'Card', team: { id: team }, player: { id: player, name: 'x' }, detail });

console.log('grading');
t('a manager\'s card does not count', () => {
  const c = A.cardCountsFromFixture(fixture([
    card(1, 11, 'Yellow Card'), card(1, 9001, 'Yellow Card'), card(2, 21, 'Yellow Card'),
  ]));
  assert.equal(c.yellows_home, 1);
  assert.equal(c.yellows_away, 1);
  assert.equal(c.staff_cards, 1);
});
t('a substitute\'s card counts', () => {
  const c = A.cardCountsFromFixture(fixture([card(2, 22, 'Yellow Card')]));
  assert.equal(c.yellows_away, 1);
  assert.equal(c.staff_cards, 0);
});
t('a second yellow is a red, counted once more', () => {
  const c = A.cardCountsFromFixture(fixture([card(1, 12, 'Yellow Card'), card(1, 12, 'Second Yellow card')]));
  assert.equal(c.yellows_home, 1);
  assert.equal(c.second_yellows_home, 1);
  assert.equal(A.outcomeTotals(c).cards_total, 2);
});
t('without team sheets, a card with no player id is treated as staff', () => {
  const c = A.cardCountsFromFixture(fixture([card(1, 11, 'Yellow Card'), card(1, null, 'Red Card')], false));
  assert.equal(c.yellows_home, 1);
  assert.equal(c.reds_home, 0);
  assert.equal(c.staff_cards, 1);
});
t('an unfinished match is not graded', () => {
  const f = fixture([]); f.fixture.status.short = '2H';
  assert.equal(A.cardCountsFromFixture(f), null);
});

console.log(`\n${passed} tests passed`);
