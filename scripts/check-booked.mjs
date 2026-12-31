// Guard /booked — the cards actually shown, and the three tables that count them.
//
// Everything else on this site is a forecast, and a forecast that is wrong is
// an opinion. This page states FACTS about named players, which makes its
// failure modes different in kind: a leaderboard that miscounts is a public
// claim that a particular man has been booked more often than he has.
//
// Four ways it goes wrong, and none of them looks wrong on the page.
//
//   1. A SECOND YELLOW COUNTED TWICE. The feed reports a sending-off as two
//      yellows and a red. Count all three and a dismissal is worth three
//      cards — and it inflates exactly the players a leaderboard puts at the
//      top. The convention lives in data/build_bookings.py and is pinned by
//      data/test_bookings.py; what is checked here is that the PAGE does not
//      recount anything, because a second implementation is how the two would
//      come to disagree.
//   2. THE THREE TABLES DISAGREE. Season, last five rounds and per club are
//      one ledger sliced three ways. A player's total in the club table has
//      to be his total in the league table.
//   3. THE RECENT WINDOW IS THE WRONG FIVE ROUNDS. "The last five" is a
//      question about a league, and a league plays a round at a time. But the
//      highest round number is not the latest round: La Liga played two matches
//      of round 23 when it had finished 14, and the table showed rounds 19 to 23.
//   4. THE LEDGER IS ABSENT AND THE PAGE LOOKS BROKEN. Before the first
//      harvest there is no file, and "no bookings recorded yet" is a state,
//      not a fault.
//
//     node scripts/check-booked.mjs
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(join(root, f), 'utf8');
const today = read('today.html');

/* ---- 1. the page counts nothing of its own ------------------------------ */
/* The ledger already stores cards per round with a second yellow counted
   once. A page that reached for `yc` or `rc` would be re-deriving a total
   from the raw feed fields under a different convention. */
assert.ok(!/\.yc\b[\s\S]{0,40}\+[\s\S]{0,40}\.rc\b/.test(today),
  'today.html adds a yellow count to a red count — the ledger has already ' +
  'resolved a dismissal, and adding them again counts a second yellow twice');
assert.ok(/p\.rds/.test(today),
  'today.html no longer reads the ledger\'s per-round map, so whatever it is ' +
  'counting is not what the ledger recorded');

/* ---- 2. the last five rounds the league has really played ----------------- */
/* The page's own functions, on a made-up league of six matches a round that has
   played eight rounds. Two matches of round 12 came forward to the fourth
   week, and one of round 3 went back to the last. */
const span = /var RECENT_ROUNDS = (\d+);/.exec(today);
assert.ok(span && Number(span[1]) === 5,
  `the page's recent window is ${span ? span[1] : 'missing'} rounds, and the ` +
  'section is headed "the last five"');
{
  const fn = (name) => {
    const m = new RegExp(`\\n  function ${name}\\([\\s\\S]*?\\n  \\}`).exec(today);
    assert.ok(m, `today.html has no ${name}`);
    return m[0];
  };
  const box = { console };
  vm.createContext(box);
  vm.runInContext(read('assets/core.js'), box);
  vm.runInContext(`var C = globalThis.PLDCore || PLDCore; ${span[0]}\n${['roundsPlayed', 'recentRounds', 'throughText', 'bookedRows'].map(fn).join('\n')}`, box);
  const day = (n) => new Date(Date.UTC(2026, 7, 1 + n, 15)).toISOString();
  const make = (change) => {
    const out = [];
    for (let r = 1; r <= 12; r++) for (let i = 0; i < 6; i++) {
      out.push(Object.assign({ id: r * 100 + i, r, d: day((r - 1) * 7), h: 'H' + i, a: 'A' + i, st: r <= 8 ? 'FT' : 'NS' }, change && change(r, i)));
    }
    return out;
  };
  const players = [
    { n: 'Steady', c: 'H0', rds: { 1: 1, 4: 1, 8: 1 } },
    { n: 'Early', c: 'H1', rds: { 12: 2, 7: 1 } },
    { n: 'Late', c: 'H2', rds: { 3: 1, 2: 1 } },
  ];
  const L = (fixtures, rounds) => ({ fixtures, bookings: { rounds, players } });
  const list = (x) => JSON.parse(JSON.stringify(x));
  const odd = L(make((r, i) => (r === 12 && i < 2 ? { d: day(23), st: 'FT' } : r === 3 && i === 2 ? { d: day(50) } : null)), 12);
  assert.deepEqual(list(box.recentRounds(odd)), [4, 5, 6, 7, 8],
    'a match brought forward, or one moved back, changes which rounds are the last five');
  assert.deepEqual(list(box.bookedRows(odd, box.recentRounds(odd))).map((r) => [r.n, r.cards, r.cells]),
    [['Steady', 2, [1, 0, 0, 0, 1]], ['Early', 1, [0, 0, 0, 1, 0]]],
    'the last-five table counts a card from outside its rounds, or misses one inside them');
  assert.deepEqual(list(box.bookedRows(odd)).map((r) => [r.n, r.cards, r.cells]),
    [['Steady', 3, null], ['Early', 3, null], ['Late', 2, null]], 'the season table lost a card from a match played early');
  assert.equal(box.throughText(odd), 'through round 8, and 2 matches from later rounds',
    'the season label claims rounds the league has not played, or hides the ones it has');
  assert.equal(box.throughText(L(make((r, i) => (r === 12 && i < 1 ? { d: day(23), st: 'FT' } : null)), 12)), 'through round 8, and 1 match from a later round');
  assert.equal(box.throughText(L(make(), 8)), 'through round 8');
  /* A whole round moved to the end IS one of the last five. */
  assert.deepEqual(list(box.recentRounds(L(make((r) => (r === 3 ? { d: day(52) } : null)), 8))), [3, 5, 6, 7, 8]);
  /* Early in the season, and with no fixture list to read. */
  assert.deepEqual(list(box.recentRounds(L(make((r) => (r > 3 ? { st: 'NS' } : null)), 3))), [1, 2, 3]);
  assert.deepEqual(list(box.recentRounds(L([], 7))), [3, 4, 5, 6, 7]);
}

/* ---- 3. the three tables slice ONE list -------------------------------- */
/* bookedRows is the only thing that turns a ledger into rows; all three
   sections call it. A second row builder is how the club table would come to
   count differently from the league table above it. */
const builders = (today.match(/function booked(Rows|Table)\(/g) || []).length;
assert.equal(builders, 2,
  `today.html has ${builders} booking row/table builders, expected exactly ` +
  'two (one that slices the ledger, one that draws a table) — a third is a ' +
  'second convention waiting to disagree with the first');
for (const section of ['#bookedLeagues', '#bookedRecent', '#bookedClubs']) {
  assert.ok(today.includes(section), `today.html has no ${section} section`);
}

/* ---- 4. and the arithmetic, over the shipped ledgers -------------------- */
/* Run against the real files where they exist. This is the assertion that
   would have caught a merge bug in the ledger builder AFTER it shipped, which
   the Python tests cannot: they test the builder, this tests the artefact. */
/* FOUR, not three. Serie A's ledger has been built, committed, staged by
   fixtures.yml and rendered on the page since the desk was added, and this
   list never grew with it — so 88 booked players shipped to readers with none
   of the checks below ever looking at them. The summary said "3 ledger(s),
   216 booked player(s)" every run, and 38 + 85 + 93 is exactly 216, which is
   what a silently missing league looks like: a number that adds up. */
const LEDGERS = [
  ['data/pl_bookings.js', 'PL_BOOKINGS', 'PL'],
  ['data/eflc_bookings.js', 'EFLC_BOOKINGS', 'EFLC'],
  ['data/laliga_bookings.js', 'LALIGA_BOOKINGS', 'LL'],
  ['data/seriea_bookings.js', 'SERIEA_BOOKINGS', 'SA'],
];
let seen = 0, players = 0, cards = 0;
for (const [file, konst, code] of LEDGERS) {
  if (!existsSync(join(root, file))) continue;
  const c = {};
  vm.createContext(c);
  vm.runInContext(read(file), c);
  const led = vm.runInContext(konst, c);
  seen++;
  assert.ok(led && Array.isArray(led.players),
    `${file} does not hold a players list`);
  assert.ok(Number(led.rounds) >= 1, `${file} records no rounds`);
  assert.ok(Array.isArray(led.fixtures) && led.fixtures.length,
    `${file} records no fixtures — the harvest would re-walk the season and ` +
    'the merge would have nothing to protect against double counting');
  const ids = new Set(led.fixtures);
  assert.equal(ids.size, led.fixtures.length,
    `${file} lists a fixture twice, so a re-walk would double its cards`);

  const namesSeen = new Set();
  for (const p of led.players) {
    assert.ok(p.n && p.c, `${file} has a row with no name or club`);
    const key = p.c + '|' + p.n;
    assert.ok(!namesSeen.has(key),
      `${file} lists ${p.n} (${p.c}) twice — two rows for one man split his ` +
      'total and neither is right');
    namesSeen.add(key);
    const rds = Object.keys(p.rds || {});
    assert.ok(rds.length, `${file}: ${p.n} is in the ledger with no rounds`);
    for (const r of rds) {
      assert.ok(Number(r) >= 1 && Number(r) <= led.rounds,
        `${file}: ${p.n} is booked in round ${r}, but the ledger has only ` +
        `reached round ${led.rounds}`);
      assert.ok(Number(p.rds[r]) >= 1,
        `${file}: ${p.n} has a round with no cards in it — a player who was ` +
        'not booked should not be in the ledger at all');
    }
    players++;
    cards += rds.reduce((a, r) => a + Number(p.rds[r]), 0);
  }

  /* SORTED BY CARDS, most first. The page re-sorts, so this is not what the
     reader sees — but a ledger that arrives unsorted means the builder's
     ordering has been lost, and the top of the file is what anyone reading
     the data by hand will trust. */
  const totals = led.players.map((p) =>
    Object.values(p.rds).reduce((a, b) => a + Number(b), 0));
  for (let i = 1; i < totals.length; i++) {
    assert.ok(totals[i] <= totals[i - 1],
      `${file} is not ordered by cards: row ${i} has ${totals[i]} after ` +
      `${totals[i - 1]}`);
  }
  /* AND NOBODY HAS MORE CARDS THAN ROUNDS PLAYED TIMES TWO. Two in a match is
     a dismissal; three is the second yellow counted twice, which is the one
     arithmetic error this whole file exists to catch. */
  for (const p of led.players) {
    for (const r of Object.keys(p.rds)) {
      assert.ok(Number(p.rds[r]) <= 2,
        `${file}: ${p.n} is recorded with ${p.rds[r]} cards in round ${r}. ` +
        'Two is a booking and a dismissal; more than two means a second ' +
        'yellow has been counted as a yellow AND a red');
    }
  }
}

/* ---- 4a. and WHICH round, not only how many ---------------------------- */
/* The recent table's whole point is the shape of a run: two cards is a total,
   "booked in the last round and the one before" is form. The cells themselves
   are checked in 2, on the page's own row builder. */
assert.ok(/bookedTable\(rows, 10, \{ rounds: heads \}\)/.test(today),
  'the last-five table is drawn without its round columns');
/* ---- 4b. the faces, and the join that must not be done twice ------------ */
/* A leaderboard of names is a list; a leaderboard of faces is the page. But a
   photograph is the most dangerous payload in this pipeline: everywhere else a
   bad join costs a rate, here it prints the WRONG MAN beside a public claim
   about how often he has been booked.
   So the join happens once, in Python, against the rule data/test_names.py
   already exercises in both directions — and the page reads `ph` off the row.
   The three assertions below are the three ways that arrangement gets undone:
   the page starts matching names itself, the ledger stops carrying the field,
   or the card stops asking for it. */
assert.ok(!/same_?[Pp]erson|nameTokens|name_keys/.test(today),
  'today.html has grown its own player-name matcher. The ledger spells a ' +
  'player one feed\'s way and the squads spell him another\'s; that rule lives ' +
  'in data/build_pl_data.py and is tested in both directions. A second copy in ' +
  'the browser is how the two come to disagree about who somebody is.');
assert.ok(/ph: p\.ph \|\| null/.test(today),
  'bookedRows no longer carries the photograph the ledger joined, so every row ' +
  'draws a monogram whatever the build found');
assert.ok(/PLDProfile\.face\(/.test(today),
  'today.html draws the booked tables without PLDProfile.face — a bare <img> ' +
  'here brings back the broken-image glyph the crest helper exists to prevent');
/* NO PLAYER PHOTOGRAPH AND NO CLUB BADGE ON A SHARED CARD: the right to publish
   them is not confirmed. The tables on the page keep theirs. */
{
  const from = today.indexOf('function bookedShare('), body = today.slice(from, today.indexOf('\n  }\n', from));
  assert.ok(from > 0 && !/\bph\b|\bimg\b|crest/.test(body), 'a booked share card is given a photograph or a badge');
}
/* AND THE LEDGERS ACTUALLY CARRY THEM. A build that silently stopped joining
   would leave the page correct and empty-faced, which looks like a design. */
for (const [file, konst] of LEDGERS) {
  if (!existsSync(join(root, file))) continue;
  const c = {}; vm.createContext(c);
  vm.runInContext(read(file), c);
  const led = vm.runInContext(konst, c);
  let faces = 0;
  for (const p of led.players) {
    if (!p.ph) continue;
    faces++;
    assert.ok(/^https:\/\/(media\.api-sports\.io|cdn\.sportmonks\.com)\//.test(p.ph),
      `${file}: ${p.n} carries a photograph at ${p.ph}, which is not one of ` +
      'the two hosts the pages\' Content-Security-Policy allows — it would be ' +
      'blocked in the browser and drawn as a monogram');
  }
  /* A FLOOR, PER DIVISION. Two things this must not be. Not a presence check —
     `some row has a face` passes when the join has collapsed from 185 to 1,
     which is exactly what happens when a feed changes how it writes a name.
     And not an average over all three: the Championship losing every face
     while the other two hold would leave the aggregate above any sensible
     floor, and the Championship is the division whose squad feed abbreviates
     forenames, so it is the one most likely to go. */
  assert.ok(!led.players.length || faces / led.players.length > 0.5,
    `${file}: only ${faces} of ${led.players.length} booked players have a ` +
    'photograph. An exact join on club and name finds about 35% and the shared ' +
    'name rule about 85%, so this reads as the join having quietly stopped ' +
    'matching in this division.');
}

/* ---- 5. an absent ledger is a state, not a fault ----------------------- */
assert.ok(/No bookings have been/.test(today),
  'today.html no longer says anything when no ledger has been built — a blank ' +
  'page is indistinguishable from a broken one');
assert.ok(/bookings: d\.bookings \|\| null/.test(read('today.html')),
  'today.html no longer tolerates a league without a ledger');
assert.ok(/bookings:/.test(read('data-frame.html')),
  'data-frame.html does not publish the ledger, so no league can have one');

/* ---- 6. two of the four sections make a card ---------------------------- */
/* One card per question: the last five rounds and the clubs stay as tables. */
assert.deepEqual([...today.matchAll(/data-book-share="(\w+)"/g)].map((m) => m[1]), ['league', 'streaks'],
  '/booked shares something other than the season table and the streaks');
assert.ok(/S\.rankCard\(/.test(today) && /S\.streakCard\(/.test(today), 'today.html never builds one of its two cards');

/* ---- 7. exactly ONE workflow builds the ledger, and it commits it ------- */
/* It was in two: the daily refresh and the three-times-a-day fixture job. Two
   copies of a build step is this repository's most reliable way of producing
   two that disagree, and the daily one was redundant the moment the frequent
   one existed. The ledger is only interesting once matches have FINISHED, so
   it belongs with the job that runs after them. */
const wf = join(root, '.github', 'workflows');
const flows = readdirSync(wf).filter((f) => /\.ya?ml$/.test(f));
const ledgerJobs = flows.filter((f) =>
  /build_bookings\.py/.test(readFileSync(join(wf, f), 'utf8')));
assert.equal(ledgerJobs.length, 1,
  `${ledgerJobs.length} workflow(s) build the bookings ledger (${ledgerJobs.join(', ')}) — ` +
  'one owner, or the two will drift and the page will show whichever ran last');
const owner = readFileSync(join(wf, ledgerJobs[0]), 'utf8');
/* From LEDGERS, so this list cannot fall behind that one the way both fell
   behind the desks. */
for (const f of LEDGERS.map(([p]) => p.replace('data/', ''))) {
  assert.ok(owner.includes('data/' + f),
    `${ledgerJobs[0]} builds the ledger but never stages data/${f} — the file is ` +
    'written on the runner, reported in the log, and discarded when it is torn down');
}
/* AND IT RUNS AFTER THE FOOTBALL, not once a day. A leaderboard of cards
   shown is stale the moment a match finishes. */
const crons = [...owner.matchAll(/cron:\s*'(\d+)\s+(\d+)/g)].map((m) => Number(m[2]));
assert.ok(crons.length >= 5,
  `the ledger is rebuilt ${crons.length} time(s) a day, which cannot follow a ` +
  'round of football — matches finish through the afternoon and the evening');
assert.ok(crons.some((h) => h >= 16 && h <= 18),
  'nothing runs in the hour after an English afternoon kick-off finishes');
assert.ok(crons.some((h) => h >= 21 || h <= 1),
  'nothing runs after a Spanish evening kick-off finishes');

console.log(`check-booked OK: ${seen} ledger(s), ${players} booked player(s), ` +
  `${cards} card(s); no player recorded with more than two in a match, the ` +
  'recent window is the last five rounds really played, one row builder feeds all three tables, ' +
  'every face is joined once in Python and served from a host the CSP allows, ' +
  `the season table and the streaks make a card, and ${ledgerJobs[0]} rebuilds it ` +
  `${crons.length} times a day`);
