// Guard for the Refs to Watch card of one day, and for the older cards that now
// sit beside it on /cards.
//
// The card sets each referee against his own league. The ways it goes wrong
// quietly: a raw rate ranking the leagues instead of the referees; a man with
// two matches leading it; a record borrowed from another division measured
// against this one's average; the same man twice under two spellings; a
// difference that does not follow from the two numbers printed; and a long name
// running into its own figures. Everything here is made up, and the clock is
// fixed. The page itself is run in check-home.mjs.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(join(root, f), 'utf8');
const C = createRequire(import.meta.url)(join(root, 'assets', 'core.js'));

/* ---- a canvas that writes down what it is told ----------------------------- */
/* A letter is as wide as its font makes it, so shrinking to fit really happens. */
const drawn = [];
const letter = (font) => Number(/(\d+)px/.exec(font || '')?.[1] || 20) * 0.56;
function pen() {
  const own = {
    font: '', textAlign: 'left',
    measureText(t) { return { width: String(t).length * letter(this.font) }; },
    createLinearGradient: () => ({ addColorStop() {} }),
    fillText(t, x, y) {
      const w = String(t).length * letter(this.font), a = this.textAlign;
      const left = a === 'right' ? x - w : a === 'center' ? x - w / 2 : x;
      drawn.push({ t: String(t), y, left, right: left + w, size: letter(this.font) / 0.56 });
    }
  };
  return new Proxy(own, { get: (o, k) => (k in o ? o[k] : () => {}), set: (o, k, v) => { o[k] = v; return true; } });
}
const ctx = vm.createContext({
  console, setTimeout, Promise,
  document: { fonts: { ready: Promise.resolve() }, createElement: () => ({ getContext: pen, toBlob: (cb) => cb({ size: 1 }) }) },
  Image: class { set src(u) { setTimeout(() => this.onerror && this.onerror(), 0); } }
});
ctx.window = ctx;
for (const f of ['assets/accas.js', 'assets/share.js']) vm.runInContext(read(f), ctx);
const S = ctx.PLDShare;
const plain = (x) => JSON.parse(JSON.stringify(x));
async function draw(card, spec) {
  drawn.length = 0;
  await S[card](spec);
  return drawn.slice();
}
const inside = (marks, why) => {
  for (const m of marks) assert.ok(m.left >= 0 && m.right <= 1080 && m.y > 0 && m.y < 1350, `${why}: "${m.t}" runs off the card`);
  for (const [i, a] of marks.entries()) for (const b of marks.slice(i + 1)) {
    if (Math.abs(a.y - b.y) < Math.min(a.size, b.size) * 0.7) assert.ok(a.right <= b.left || b.right <= a.left, `${why}: "${a.t}" runs into "${b.t}"`);
  }
};

/* ---- 1. who is on the card, and in what order ------------------------------ */
const AVG = { PL: 4.0944, EFLC: 3.8333, LL: 4.5174, SA: 3.2813 };
let made = 0;
const ref = (n, league, ypg, matches = 9, over = {}) => ({
  league, home: `Home ${++made}`, away: `Away ${made}`, time: '15:00',
  ref: { n, matches, ypg, sl: AVG[league], ...over }
});
const META = { key: '2027-01-01', resultsTo: '2026-12-29', madeAt: '2027-01-01T10:00:00Z' };
const card = (rows, meta = META) => { const s = S.dayRefsSpec(rows, meta, C); return s && plain(s); };
const names = (s) => s.groups.map((g) => [g.more, ...g.rows.map((r) => r.name)]);

{ /* Two leagues. By raw rate Cal leads Bea; against his own league he does not. */
  const rows = [ref('Ann Low', 'EFLC', 2.8), ref('Bea High', 'EFLC', 4.78), ref('Cal High', 'PL', 4.9), ref('Dee Low', 'PL', 3.5)];
  const s = card(rows);
  assert.deepEqual(names(s), [[true, 'Bea High', 'Cal High'], [false, 'Ann Low', 'Dee Low']]);
  assert.deepEqual(s.groups.map((g) => g.title), ['More cards than average', 'Fewer cards than average']);
  assert.deepEqual(s.groups.flatMap((g) => g.rows.map((r) => [r.rate, r.diff])),
    [['4.78', '+0.95'], ['4.90', '+0.81'], ['2.80', '\u22121.03'], ['3.50', '\u22120.59']]);
  assert.deepEqual([s.title, s.subtitle], ['Refs to Watch', 'Friday 1 January 2027 \u00b7 each against their league\u2019s average']);
  assert.deepEqual([s.groups[0].rows[0].fixture, s.groups[0].rows[0].when], ['Home 2 v Away 2', '15:00 \u00b7 9 matches this season']);
  assert.deepEqual(s.notes, ['League averages: Championship 3.83 cards a game, Premier League 4.09. Five matches or more only.',
    'Past cards, not a forecast. Our test found a referee\u2019s record barely predicts bookings.']);
  assert.equal(s.meta.resultsTo, '2026-12-29');
  /* What is printed adds up, for every referee a reader can check. */
  for (let y = 2; y < 7; y += 0.017) {
    const t = card([ref('A One', 'LL', y), ref('B Two', 'SA', 9), ref('C Three', 'SA', 9), ref('D Four', 'SA', 9)]);
    const r = t.groups.flatMap((g) => g.rows).find((q) => q.name === 'A One');
    if (r) assert.equal((Number(r.rate) - 4.52).toFixed(2).replace('-', '\u2212').replace(/^(?=\d)/, '+'), r.diff, `${y}: the difference is not the one between the two numbers printed`);
  }
}
{ /* Only the leagues on the card, and only the three furthest each way. */
  const more = [4.2, 4.6, 4.4, 4.8, 5].map((y, i) => ref(`Mo Re${'abcde'[i]}`, 'EFLC', y));
  const s = card(more.concat([ref('Few Er', 'SA', 2), ref('Too New', 'LL', 7, 4)]));
  assert.deepEqual(names(s), [[true, 'Mo Ree', 'Mo Red', 'Mo Reb'], [false, 'Few Er']], 'not the three furthest from the average, furthest first');
  assert.equal(s.notes[0], 'League averages: Championship 3.83 cards a game, Serie A 3.28. Five matches or more only.');
  /* A league whose only referee did not make the three has no average here. */
  assert.ok(!card(more.concat([ref('Pip Less', 'PL', 4.1), ref('Few Er', 'SA', 2)])).notes[0].includes('Premier League'), 'an average for a league with nobody on the card');
}
{ /* Five matches, a borrowed record, no record, the average itself, no referee. */
  const base = [ref('Ann High', 'EFLC', 5), ref('Bea High', 'EFLC', 4.5), ref('Cal Low', 'EFLC', 3)];
  const has = (row) => names(card(base.concat([row]))).flat().includes(row.ref.n);
  assert.deepEqual([has(ref('Fi Ve', 'EFLC', 6, 5)), has(ref('Fo Ur', 'EFLC', 6, 4))], [true, false], 'the five match limit');
  assert.equal(has(ref('Bor Rowed', 'EFLC', 6, 9, { borrowed: 'PL' })), false, 'a record borrowed from another division is set against this one');
  assert.equal(has(ref('Last Year', 'EFLC', 6, 9, { lborrowed: 'PL' })), true, 'only last season was borrowed, which this card does not use');
  assert.equal(has(ref('No Record', 'EFLC', null, 0)), false);
  assert.equal(has(ref('No Average', 'EFLC', 6, 9, { sl: null })), false);
  assert.equal(has(ref('Ave Rage', 'EFLC', 3.83)), false, 'a referee on the average is more or fewer than it');
  assert.equal(card(base.concat([{ league: 'EFLC', home: 'X', away: 'Y', time: '15:00', ref: null }])).groups.flatMap((g) => g.rows).length, 3);
  /* Too few, counting only those who can be listed. */
  assert.equal(card(base.slice(0, 2)), null, 'a card for two referees');
  assert.equal(card(base.slice(0, 2).concat([ref('Fo Ur', 'EFLC', 6, 4), ref('Ave Rage', 'EFLC', 3.83)])), null, 'referees who cannot be listed make up the three');
  assert.equal(card([]), null);
  /* One group only. */
  const one = card([ref('Ann High', 'EFLC', 5), ref('Bea High', 'EFLC', 4.5), ref('Cal High', 'EFLC', 4)]);
  assert.deepEqual(names(one), [[true, 'Ann High', 'Bea High', 'Cal High']], 'an empty group is still there');
}
{ /* Level: more matches first, then the name, whatever order they come in. */
  const rows = [ref('Zed Same', 'EFLC', 5, 8), ref('Abe Same', 'EFLC', 5, 8), ref('Max Same', 'EFLC', 5, 12)];
  for (const order of [rows, rows.slice().reverse()]) assert.deepEqual(names(card(order)), [[true, 'Max Same', 'Abe Same', 'Zed Same']], 'level referees change places with the order of the matches');
}
{ /* One man, two matches, or two spellings of him in two leagues. */
  const twice = ref('Ann High', 'EFLC', 5), base = [twice, ref('Bea High', 'EFLC', 4.5), ref('Cal Low', 'EFLC', 3)];
  assert.deepEqual(names(card(base.concat([{ ...twice, home: 'Later', time: '20:00' }]))), [[true, 'Ann High', 'Bea High'], [false, 'Cal Low']], 'a referee is listed twice');
  assert.deepEqual(names(card(base.concat([ref('A High', 'PL', 5, 6)]))), [[true, 'Ann High', 'Bea High'], [false, 'Cal Low']], 'the same referee is listed under two spellings');
  assert.equal(card([twice, twice, twice, ref('Bea High', 'EFLC', 4.5)]), null, 'one referee counts three times towards the three');
}
{ /* A time nobody has set, and an older core.js. */
  const rows = [ref('Ann High', 'EFLC', 5), ref('Bea High', 'EFLC', 4.5), ref('Cal Low', 'LL', 3)];
  rows[0].time = 'TBC';
  assert.equal(card(rows).groups[0].rows[0].when, 'Time to be confirmed \u00b7 9 matches this season');
  assert.equal(S.dayRefsSpec(rows, META, { ...C, dayReferees: undefined }), null, 'a page newer than core.js throws');
}

/* ---- 2. the picture --------------------------------------------------------- */
{
  const long = 'Bartholomew Featherstonehaugh-Cholmondeley III';
  const wide = (n, l, y, m = 12) => ({ ...ref(n, l, y, m), home: 'Wolverhampton Wanderers', away: 'Brighton and Hove Albion' });
  const six = [wide(long, 'EFLC', 5), wide('Bea High', 'PL', 5), wide('Cal High', 'LL', 5.4), wide(`X ${long}`, 'SA', 2), wide('Eve Low', 'EFLC', 2.9), wide('Flo Low', 'PL', 3.1)];
  for (const [why, rows] of [['six long names', six], ['one group', six.slice(0, 3)], ['three', [six[0], six[3], six[4]]]]) {
    const s = card(rows), marks = await draw('dayRefsCard', s), all = marks.map((m) => m.t).join(' | ');
    inside(marks, why);
    for (const r of s.groups.flatMap((g) => g.rows)) {
      assert.ok(all.includes(r.rate) && all.includes(r.diff), `${why}: ${r.name} has no numbers`);
      assert.ok(all.includes(r.name.slice(0, 20)), `${why}: ${r.name} is not named`);
    }
    /* A note is wrapped, never cut. */
    assert.ok(marks.map((m) => m.t).join(' ').includes(s.notes[0]), `${why}: the averages are cut short`);
    assert.ok(marks.map((m) => m.t).join(' ').includes(s.notes[1]), `${why}: the caveat is cut short`);
    for (const g of ['More cards than average', 'Fewer cards than average']) assert.equal(all.includes(g), s.groups.some((x) => x.title === g), `${why}: ${g}`);
    for (const must of ['Results to 29 Dec 2026', '18+ \u00b7 begambleaware.org', 'flagandcard.netlify.app']) assert.ok(all.includes(must), `${why}: the footer has lost "${must}"`);
    assert.ok(!/undefined|NaN|null/.test(all), all);
  }
}

/* ---- 3. the older cards beside it ------------------------------------------- */
/* The same foot as the new ones, UK dates, and their own numbers and caveats. */
const FOOT = { resultsTo: '2026-12-29', madeAt: '2027-01-01T10:00:00Z' };
const footed = (all, why) => {
  for (const must of ['Results to 29 Dec 2026 \u00b7 made 1 Jan 2027, 10:00 UK time', '18+ \u00b7 begambleaware.org', 'flagandcard.netlify.app']) {
    assert.ok(all.includes(must), `${why}: the footer has no "${must}"`);
  }
  assert.ok(!/hottest|undefined|NaN|null/i.test(all), `${why}: ${all}`);
};
{
  const row = { id: 'x', league: 'ALL', season: '2026-27', matchday: null, kickoff_first: '2027-01-02T23:30:00+00:00', stake: 0.5, fair_odds: 41.49, priced_odds: 34.52, status: 'open' };
  const leg = (i, over) => ({ player: `P. Layer${i}`, club: 'ABC', league: 'LL', prob: 0.3, priced_odds: 3.09, carded: null, ...over });
  for (const n of [2, 3, 4, 7, 9, 10]) {
    const spec = plain(S.accaRowSpec(row, Array.from({ length: n }, (_, i) => leg(i)), FOOT));
    assert.equal(spec.subtitle, '2026-27 season \u00b7 Sat 2 Jan');
    assert.ok(spec.filename.includes('2027-01-02'), 'the file lost the date that tells two accas apart');
    const marks = await draw('accaCard', spec), all = marks.map((m) => m.t).join(' | '), at = (t) => marks.find((m) => m.t === t).y;
    inside(marks, `an acca of ${n}`); footed(all, 'the acca card');
    for (const must of ['MODEL CHANCE', '2.41%', '2.90%', '\u221217p in \u00a31', '\u00a30.50', '34.52', '\u00a317.26', `OPEN \u00b7 ${n} LEGS`]) assert.ok(all.includes(must), `the acca card lost ${must}`);
    assert.match(all, /margin/i);
    /* The legs sit in the middle of the space between the count and the chance. */
    const over = at('P. Layer0') - at(`OPEN \u00b7 ${n} LEGS`), under = at('MODEL CHANCE') - at(`P. Layer${n - 1}`);
    assert.ok(Math.abs(over - under) < 50, `an acca of ${n}: ${over} above the legs and ${under} below`);
  }
  assert.equal(S.accaRowSpec({ ...row, kickoff_first: null }, [], FOOT).subtitle, '2026-27 season');
  /* Summer time: 23:30 UTC on Saturday is Sunday here. */
  assert.match(S.accaRowSpec({ ...row, kickoff_first: '2027-04-03T23:30:00+00:00' }, [], FOOT).subtitle, /Sun 4 Apr$/);
}
{
  const picks = [{ name: 'A. Longsurname', prob: 0.41 }, { name: 'B. Longsurname', prob: 0.31 }, { name: 'C. Longsurname', prob: 0.3 }];
  const rows = Array.from({ length: 6 }, (_, i) => ({ code: 'LL', id: i, homeName: 'Wolverhampton Wanderers', awayName: 'Brighton and Hove Albion', when: 'Sun 4 Apr, 15:15', ref: 'Ann Whistle', refFactor: 1.2, refDriven: !i, exp: 5.34, o35: 0.81, picks }));
  const marks = await draw('strongestCard', { title: 'Strongest card games', subtitle: 'Next 7 days', rows, note: 'Research, not advice', meta: FOOT });
  const all = marks.map((m) => m.t).join(' | ');
  inside(marks, 'strongest'); footed(all, 'the strongest games card');
  for (const must of ['Research, not advice', 'Sun 4 Apr, 15:15', 'REFEREE-DRIVEN \u00d71.20', '5.34', '81%', 'A. Longsurname 41%']) assert.ok(all.includes(must), `the strongest games card lost ${must}`);
}
{
  const fixtures = Array.from({ length: 8 }, (_, i) => ({ date: 'Sun 4 Apr', home: 'ABC', away: 'DEF', tag: 'EFLC', heat: 5.6 - i / 10, top: { name: 'A. Longsurname (DOUBT)', prob: 0.3 } }));
  const legs = ['One', 'Two', 'Three'].map((n) => ({ name: `Bartholomew ${n} (DOUBT)`, club: 'ABC', prob: 0.4 }));
  const marks = await draw('calendarCard', { league: 'ALL', title: 'Most cards expected this season', subtitle: 'x', stats: [{ value: 67, label: 'match dates' }], fixtures, legs,
    coverage: { dates: 67, matches: 672, filter: 'max 3 a league, 1 a club \u00b7 from today' }, note: 'Legs on different days', meta: FOOT });
  const all = marks.map((m) => m.t).join(' | ');
  inside(marks, 'calendar'); footed(all, 'the calendar card');
  for (const must of ['8 of 672 matches across 67 dates', 'max 3 a league', 'Legs on different days', 'Sun 4 Apr', '5.6', 'ALL BOOKED']) assert.ok(all.includes(must), `the calendar card lost ${must}`);
}

console.log('check-share-cards OK: the day\u2019s referees are set against their own leagues');
