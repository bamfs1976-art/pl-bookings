// node tests/test-standouts.mjs
//
// PLDCore.standouts and PLDCore.isRegular: the choosing behind the homepage's
// "Today's standouts". The page hands over rows it has already priced; nothing
// here prices anything, so every number below is made up.
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const C = createRequire(import.meta.url)(join(root, 'assets', 'core.js'));

let n = 0;
const test = (name, fn) => {
  try { fn(); } catch (e) { e.message = `${name}: ${e.message}`; throw e; }
  n++;
};

// A regular, unmarked player and an unstarted match; each test changes what it is about.
const pl = (name, prob, more) => ({
  name, club: 'AAA', prob, mark: null, confirmed: false, min: 1500, clubMatches: 18, yc: 5, ...more,
});
const row = (id, players, more) => ({
  id, league: 'PL', kickoff: '2026-12-30T19:45:00Z', started: false, off: false,
  home: `Home ${id}`, away: `Away ${id}`, cards: null, over35: null, corners: null, over95: null,
  players: players || [], ...more,
});
const lead = (rows) => { const p = C.standouts(rows).player; return p && p.player.name; };

test('a rarely used player does not lead', () => {
  assert.equal(lead([row(1, [pl('Rare', 0.370, { min: 383 }), pl('Regular', 0.350, { min: 1156 })])]), 'Regular');
});

test('a confirmed starter leads whatever his minutes', () => {
  assert.equal(lead([row(1, [pl('Rare', 0.370, { min: 383, confirmed: true }), pl('Regular', 0.350, { min: 1156 })])]), 'Rare');
});

test('exactly half the minutes counts as regular', () => {
  assert.equal(C.isRegular(pl('Half', 0.3, { min: 810 })), true);
  assert.equal(C.isRegular(pl('Under', 0.3, { min: 809 })), false);
});

test('no finished club matches means nobody is ruled out', () => {
  assert.equal(C.isRegular(pl('New', 0.3, { min: 0, clubMatches: 0 })), true);
  assert.equal(C.isRegular(pl('New', 0.3, { min: null, clubMatches: 0 })), true);
  assert.equal(C.isRegular(pl('New', 0.3, { min: 0, clubMatches: null })), true);
  assert.equal(C.isRegular(pl('New', 0.3, { min: 0, clubMatches: undefined })), true);
});

test('unknown minutes are not regular unless confirmed', () => {
  for (const min of [null, undefined, NaN]) {
    assert.equal(C.isRegular(pl('Unknown', 0.3, { min })), false, String(min));
    assert.equal(C.isRegular(pl('Unknown', 0.3, { min, confirmed: true })), true, String(min));
  }
  assert.equal(lead([row(1, [pl('Unknown', 0.6, { min: null }), pl('Known', 0.2)])]), 'Known');
});

test('marked players never lead', () => {
  for (const mark of ['DOUBT', 'OUT', 'SUB', 'BANNED?']) {
    // A confirmed flag does not lift a mark.
    const rows = [row(1, [pl('Marked', 0.6, { mark, confirmed: true }), pl('Fit', 0.2)]),
      row(2, [pl('Marked two', 0.5, { mark }), pl('Fit two', 0.1)])];
    const s = C.standouts(rows);
    assert.equal(s.player.player.name, 'Fit', mark);
    assert.deepEqual(s.double.legs.map((l) => l.player.name), ['Fit', 'Fit two'], mark);
  }
});

test('the double uses two matches', () => {
  const rows = [row(1, [pl('One', 0.5), pl('Two', 0.45)]), row(2, [pl('Three', 0.3), pl('Four', 0.4)])];
  const d = C.standouts(rows).double;
  assert.deepEqual(d.legs.map((l) => [l.player.name, l.row.id]), [['One', 1], ['Four', 2]]);
  assert.equal(d.prob, 0.5 * 0.4);
});

test('one match gives no double', () => {
  const s = C.standouts([row(1, [pl('One', 0.5), pl('Two', 0.45)])]);
  assert.equal(s.player.player.name, 'One');
  assert.equal(s.double, null);
});

test('started and called-off matches are ignored', () => {
  const best = { cards: 9, over35: 0.9, corners: 19, over95: 0.9 };
  const rows = [
    row(1, [pl('Started', 0.9)], { ...best, started: true, kickoff: '2026-12-30T12:00:00Z' }),
    row(2, [pl('Off', 0.8)], { ...best, off: true, kickoff: '2026-12-30T13:00:00Z' }),
    row(3, [pl('On', 0.2)], { cards: 3, corners: 8 }),
  ];
  const s = C.standouts(rows);
  assert.equal(s.player.player.name, 'On');
  assert.equal(s.cards.id, 3);
  assert.equal(s.corners.id, 3);
  assert.equal(s.double, null);
  assert.equal(s.priced, 1);
  assert.equal(s.firstKickoff, '2026-12-30T19:45:00Z');
});

test('cards and corners take the most expected', () => {
  const s = C.standouts([row(1, [], { cards: 5.1, corners: 9 }), row(2, [], { cards: 4.2, corners: 11 })]);
  assert.equal(s.cards.id, 1);
  assert.equal(s.corners.id, 2);
});

test('null corners are skipped', () => {
  const s = C.standouts([
    row(1, [], { cards: 5, corners: null }),
    row(2, [], { cards: NaN, corners: 8 }),
    row(3, [], { cards: Infinity, corners: NaN }),
    row(4, [pl('No price', null), pl('Bad price', NaN), pl('Priced', 0.1)]),
  ]);
  assert.equal(s.cards.id, 1);
  assert.equal(s.corners.id, 2);
  assert.equal(s.player.player.name, 'Priced');
  assert.equal(C.standouts([row(1, [], { cards: 5 })]).corners, null);
});

test('priced counts matches with a number to show', () => {
  const s = C.standouts([
    row(1, [], { kickoff: '2026-12-30T12:00:00Z' }),
    row(2, [pl('No price', null)], { kickoff: '2026-12-30T13:00:00Z' }),
    row(3, [pl('Rare', 0.3, { min: 0, mark: 'OUT' })], { kickoff: '2026-12-30T20:00:00Z' }),
    row(4, [], { over95: 0.4, kickoff: '2026-12-30T17:30:00Z' }),
    row(5, [], { over35: 0.4, kickoff: null }),
  ]);
  assert.equal(s.priced, 3);
  assert.equal(s.firstKickoff, '2026-12-30T17:30:00Z');
});

test('no rows gives nulls and priced 0', () => {
  const none = { player: null, cards: null, corners: null, double: null, priced: 0, firstKickoff: null };
  assert.deepEqual(C.standouts([]), none);
  assert.deepEqual(C.standouts(), none);
});

test('ties go to the earlier kick-off, then the lower id', () => {
  const at = (id, kickoff, name) => row(id, [pl(name || `P${id}`, 0.4)], { kickoff, cards: 4, corners: 10 });
  const picked = (rows) => {
    // Either way round, so the order the page loads leagues in cannot decide.
    const a = C.standouts(rows), b = C.standouts(rows.slice().reverse());
    const ids = (s) => [s.player.row.id, s.cards.id, s.corners.id, s.double.legs[1].row.id];
    assert.deepEqual(ids(a), ids(b));
    return ids(a);
  };
  assert.deepEqual(picked([at(1, '2026-12-30T20:00:00Z'), at(9, '2026-12-30T19:00:00Z')]), [9, 9, 9, 1]);
  // Ids are compared as numbers, even when they arrive as strings.
  assert.deepEqual(picked([at('10', '2026-12-30T19:00:00Z'), at('9', '2026-12-30T19:00:00Z')]), ['9', '9', '9', '10']);
  // An unknown kick-off sorts last.
  assert.deepEqual(picked([at(1, null), at(2, '2026-12-30T20:00:00Z')]), [2, 2, 2, 1]);
  // Same match: the name decides.
  const same = [pl('Zed', 0.4), pl('Abe', 0.4)];
  assert.equal(lead([row(1, same)]), 'Abe');
  assert.equal(lead([row(1, same.slice().reverse())]), 'Abe');
});

test('two leagues sharing an id, a kick-off and a name settle by league', () => {
  const rows = ['SA', 'LL'].map((league) => row(7, [pl('Same', 0.4)],
    { league, home: 'Same FC', kickoff: '2026-12-30T19:00:00Z', cards: 4, corners: 10 }));
  for (const list of [rows, rows.slice().reverse()]) {
    const s = C.standouts(list);
    assert.deepEqual([s.player.row.league, s.cards.league, s.corners.league, s.double.legs[1].row.league], ['LL', 'LL', 'LL', 'SA']);
  }
});

test('the rows are left as they were', () => {
  const rows = [row(2, [pl('B', 0.2), pl('A', 0.5)], { cards: 3 }), row(1, [pl('C', 0.4)], { cards: 5 })];
  const before = JSON.stringify(rows);
  C.standouts(rows);
  assert.equal(JSON.stringify(rows), before);
});

console.log(`test-standouts OK: ${n} tests`);
