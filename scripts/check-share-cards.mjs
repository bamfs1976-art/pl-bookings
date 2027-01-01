// Guard for the eleven share cards: what every one of them must have and must not,
// and the Refs to Watch card in detail.
//
// Refs to Watch sets each referee against his own league. The ways it goes wrong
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
const drawn = [], canvases = [], pics = [], boxes = [];
const letter = (font) => Number(/(\d+)px/.exec(font || '')?.[1] || 20) * 0.56;
function pen() {
  const own = {
    font: '', textAlign: 'left', low: 0,
    beginPath() { this.low = 0; }, arcTo(a, b, c, y) { this.low = Math.max(this.low, b, y); },
    fill() { if (this.low) boxes.push(this.low); }, stroke() { if (this.low) boxes.push(this.low); },
    drawImage() { pics.push('drawn'); },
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
  document: { fonts: { ready: Promise.resolve() }, createElement: () => { const c = { getContext: pen, toBlob: (cb) => cb({ size: 1 }) }; canvases.push(c); return c; } },
  Image: class { set src(u) { pics.push(u); setTimeout(() => this.onerror && this.onerror(), 0); } }
});
ctx.window = ctx;
for (const f of ['assets/accas.js', 'assets/share.js']) vm.runInContext(read(f), ctx);
const S = ctx.PLDShare;
const plain = (x) => JSON.parse(JSON.stringify(x));
async function draw(card, spec) {
  drawn.length = 0; boxes.length = 0;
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
/* Each league's last result, all four different. Asked for one at a time. */
const BY = { PL: '2026-12-30', EFLC: '2026-12-29', LL: '2026-12-21', SA: '2026-12-20' };
const DAYS = { PL: '30 Dec', EFLC: '29 Dec', LL: '21 Dec', SA: '20 Dec' };
const by = (codes) => { assert.equal(codes.length, 1, 'several leagues are given one date'); return BY[codes[0]]; };
const META = { key: '2027-01-01', resultsTo: by, madeAt: '2027-01-01T10:00:00Z' };
const card = (rows, meta = META) => { const s = S.dayRefsSpec(rows, meta, C); return s && plain(s); };
const names = (s) => s.groups.map((g) => [g.more, ...g.rows.map((r) => r.name)]);

{ /* Two leagues. By raw rate Cal leads Bea; against his own league he does not. */
  const rows = [ref('Ann Low', 'EFLC', 2.8), ref('Bea High', 'EFLC', 4.78), ref('Cal High', 'PL', 4.9), ref('Dee Low', 'PL', 3.5)];
  const s = card(rows);
  assert.deepEqual(names(s), [[true, 'Bea High', 'Cal High'], [false, 'Ann Low', 'Dee Low']]);
  assert.deepEqual(s.groups.map((g) => g.title), ['More yellows than average', 'Fewer yellows than average']);
  assert.deepEqual(s.groups.flatMap((g) => g.rows.map((r) => [r.rate, r.diff])),
    [['4.78', '+0.95'], ['4.90', '+0.81'], ['2.80', '\u22121.03'], ['3.50', '\u22120.59']]);
  assert.deepEqual([s.title, s.subtitle], ['Refs to Watch', 'Friday 1 January 2027 \u00b7 each against their league\u2019s average']);
  assert.deepEqual([s.groups[0].rows[0].fixture, s.groups[0].rows[0].when], ['Home 2 v Away 2', '15:00 \u00b7 9 matches this season']);
  assert.deepEqual(s.notes, [['League averages: Championship 3.83 yellows a game, Premier League 4.09.', 'Five league matches or more this season.'],
    'Past yellows, not a forecast. Our test found a referee\u2019s record barely predicts bookings.']);
  assert.deepEqual(s.meta, { dated: true, results: 'Results: Premier League to 30 Dec, Championship to 29 Dec.', madeAt: META.madeAt });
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
  assert.equal(s.notes[0][0], 'League averages: Championship 3.83 yellows a game, Serie A 3.28.');
  /* A league whose only referee did not make the three has no average here. */
  assert.ok(!card(more.concat([ref('Pip Less', 'PL', 4.1), ref('Few Er', 'SA', 2)])).notes[0][0].includes('Premier League'), 'an average for a league with nobody on the card');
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
{ /* Named as the match names him, not as his record does. */
  const row = { ...ref('E Bell', 'EFLC', 5), name: 'Elliot Bell' };
  assert.deepEqual(names(card([row, ref('Bea High', 'EFLC', 4.5), ref('Cal Low', 'EFLC', 3)])), [[true, 'Elliot Bell', 'Bea High'], [false, 'Cal Low']]);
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
    assert.ok(marks.map((m) => m.t).join(' ').includes(s.notes[0].join(' ')), `${why}: the averages are cut short`);
    assert.ok(marks.map((m) => m.t).join(' ').includes(s.notes[1]), `${why}: the caveat is cut short`);
    for (const g of ['More yellows than average', 'Fewer yellows than average']) assert.equal(all.includes(g), s.groups.some((x) => x.title === g), `${why}: ${g}`);
    /* The figures are yellow cards, and the card says which. */
    assert.ok(marks.some((m) => m.t === 'YELLOWS A GAME') && !/cards a game/i.test(all), `${why}: yellow cards are called cards`);
    /* The rule is one line of its own, or the end of the line before it. */
    assert.ok(marks.some((m) => m.t.endsWith('Five league matches or more this season.')) && !marks.some((m) => /^(or )?more only|^matches or/.test(m.t)), `${why}: the five match rule is split over two lines`);
    if (why === 'six long names') assert.ok(marks.some((m) => m.t === 'Five league matches or more this season.'), 'four leagues and the rule share a line they do not fit');
    if (why === 'one group') assert.ok(marks.some((m) => m.t === 'Five league matches or more this season.') || marks.some((m) => m.t === s.notes[0].join(' ')));
    for (const must of ['Made 1 Jan 2027, 10:00 UK time', '29 Dec', '18+ \u00b7 begambleaware.org', 'flagandcard.netlify.app']) assert.ok(all.includes(must), `${why}: the footer has lost "${must}"`);
    assert.ok(!/undefined|NaN|null/.test(all), all);
  }
}

/* ---- 3. the eleven cards ------------------------------------------------------- */
/* What all eleven share: one header, one foot, no pictures, no name cut short, and
   a percentage that says what it is. */
const FOOT = { resultsTo: '2026-12-29', madeAt: '2027-01-01T10:00:00Z' };
/* A card of several leagues asks for the date of each. */
const EACH = { ...FOOT, resultsTo: by };
const LONG = 'Bartholomew Featherstonehaugh-Cholmondeley III', WOLVES = 'Wolverhampton Wanderers', HOVE = 'Brighton and Hove Albion';
const FULL = 'if he plays the full match', LIKELY = 'allowing for his likely minutes';
const NAMES = { PL: 'Premier League', EFLC: 'Championship', LL: 'La Liga', SA: 'Serie A' };
const CODES = Object.keys(NAMES);
const clubBy = { ABC: { short: 'ABC', name: WOLVES, img: 'https://pics.test/abc.png' }, DEF: { short: 'DEF', name: HOVE, img: 'https://pics.test/def.png' } };
const palette = { ABC: '#fdb913', DEF: '#0057b8' };
const man = (n, c, prob) => ({ p: { n, c, p: 'MID', ph: `https://pics.test/${prob}.png`, y: 0.31, f: 1.6, fw: 1.2 }, prob });
const match = (i, over = {}) => ({
  fx: { id: 100 + i, h: 'ABC', a: 'DEF', r: 18, d: '2027-01-02T15:00:00+00:00', st: 'NS', ref: `Elliot Bell${'abcdefghijkl'[i]}` }, factor: 1.05,
  m: { expected: 5.4 - i / 10, expectedHome: 2.9, expectedAway: 2.5, over: { 3.5: 0.81, 4.5: 0.6, 5.5: 0.4 }, bothCarded: 0.93, bothTwo: 0.7 },
  ref: { ref: { n: `E Bell${'abcdefghijkl'[i]}`, ypg: 4.86, matches: 9, sl: 4 }, name: `Elliot Bell${'abcdefghijkl'[i]}`, appointed: true },
  home: { top: [man(`${LONG} ${'abcdefghijkl'[i]}`, 'ABC', 0.52 - i / 100), man(`A. Second${i}`, 'ABC', 0.31)] }, away: { top: [man(`W. Other${i}`, 'DEF', 0.3)] }, ...over
});
/* Draws one, and checks what every card must have. `height` is the canvas. */
async function one(card_, spec, why, { league = 'ALL', w = 1080, h = 1350, on = null } = {}) {
  pics.length = 0;
  const marks = await draw(card_, spec), all = marks.map((m) => m.t).join(' | '), run = marks.map((m) => m.t).join(' ');
  const strap = { PL: 'PREMIER LEAGUE', EFLC: 'EFL CHAMPIONSHIP', LL: 'LA LIGA', SA: 'SERIE A', ALL: 'ALL LEAGUES', UCL: 'CHAMPIONS LEAGUE' }[league];
  assert.deepEqual([canvases.at(-1).width, canvases.at(-1).height], [w, h], `${why}: the size of the picture`);
  assert.equal(marks[0].t, `FLAG & CARD \u00b7 ${strap}`, `${why}: not the shared header`);
  /* `on` is the leagues on the card. One: its date is in the foot. Two or more: each
     has its own in the line above, and the foot has only when the card was made. */
  const several = on && on.length > 1, foot = several ? 'Made 1 Jan 2027, 10:00 UK time' : `Results to ${on ? DAYS[on[0]] : '29 Dec'} 2026 \u00b7 made 1 Jan 2027, 10:00 UK time`;
  const said = /Results: [^.]*\./.exec(run)?.[0];
  assert.equal(said, several ? `Results: ${Object.keys(BY).filter((x) => on.includes(x)).map((x) => `${NAMES[x]} to ${DAYS[x]}`).join(', ')}.` : undefined, `${why}: a league has another league's results date`);
  if (several) {
    assert.ok(!all.includes('Results to'), `${why}: one date for every league`);
    /* The notes are the lines at the left above "Made", 28 apart. Readable, and under everything else. */
    const up = [], left = marks.filter((m) => m.left === 64);
    for (let y = h - 102, m; (m = left.find((q) => q.y === y)); y -= 28) up.push(m);
    assert.ok(up.some((m) => m.t.startsWith('Results: ')), `${why}: the results line is not with the notes`);
    for (const m of up) assert.ok(m.size >= 18, `${why}: "${m.t}" is too small to read`);
    const top = Math.min(...up.map((m) => m.y - m.size * 0.75)), low = Math.max(...boxes.filter((b) => b < h - 1));
    assert.ok(low <= top, `${why}: a box ends at ${low} and the notes start at ${top}`);
  }
  for (const must of [foot, '18+ \u00b7 begambleaware.org', 'flagandcard.netlify.app']) {
    assert.equal(marks.filter((m) => m.t === must).length, 1, `${why}: the foot has no "${must}"`);
  }
  /* The mark sits in the top right corner, from 955. */
  if (w === 1080) for (const m of marks) assert.ok(m.y > 168 || m.right <= 945, `${why}: "${m.t}" runs into the mark`);
  assert.deepEqual(pics, [], `${why}: a photo or a club badge is asked for, or drawn`);
  assert.ok(!all.includes('\u2026'), `${why}: words are cut short: ${marks.filter((m) => m.t.includes('\u2026')).map((m) => m.t)}`);
  assert.ok(!/undefined|NaN|null|hottest|BOOKINGS|ACCA BUILDER|ALL BOOKED|DOUBLE|TREBLE/.test(all), `${why}: ${all}`);
  assert.ok(!/\u2014/.test(all), `${why}: a long dash in its words`);
  for (const m of marks) assert.ok(m.left >= 0 && m.right <= w && m.y > 0 && m.y < h, `${why}: "${m.t}" runs off the card`);
  for (const [i, a] of marks.entries()) for (const b of marks.slice(i + 1)) {
    if (Math.abs(a.y - b.y) < Math.min(a.size, b.size) * 0.7) assert.ok(a.right <= b.left || b.right <= a.left, `${why}: "${a.t}" runs into "${b.t}"`);
  }
  return { marks, all, run, has: (...list) => { for (const t of list) assert.ok(all.includes(t) || run.includes(t), `${why} has lost "${t}": ${all}`); } };
}
/* The percentages of players on a card, and the leagues they are from. */
const says = (c, why, codes) => {
  const pl = codes.includes('PL'), rest = codes.some((x) => x !== 'PL');
  assert.equal(c.all.includes(FULL), pl, `${why}: whether a Premier League chance is ${FULL}`);
  if (!pl) assert.ok(c.all.includes(LIKELY), `${why}: a percentage does not say what it is`);
  if (pl && rest) assert.ok(c.all.includes(`Premier League: ${FULL}`), `${why}: two leagues are set side by side with no word on it`);
  assert.match(c.all, /chance of a card/i);
};

{ /* 1. The day's matches. */
  const rows = Array.from({ length: 12 }, (_, i) => ({ time: '15:00', tag: CODES[i % 4], home: WOLVES, away: HOVE, cards: 5.1 - i / 10, corners: 9.4, state: null }));
  for (const n of [1, 2, 3, 10, 12]) (await one('matchdayCard', S.matchdaySpec(rows.slice(0, n), { key: '2027-01-02', sort: 'cards', total: n, ...EACH }), `the day's matches, ${n}`, { on: CODES.slice(0, n) }))
    .has('Saturday 2 January 2027', 'CARDS', 'CORNERS', '5.1', ...(n > 1 ? ['Championship corners: not tested'] : []));
  /* As full as it gets: every note, and four leagues. */
  const full = rows.map((r, i) => ({ ...r, state: ['finished', 'live', null][i % 3], corners: i === 2 ? null : r.corners }));
  for (const n of [4, 10, 12]) (await one('matchdayCard', S.matchdaySpec(full.slice(0, n), { key: '2027-01-02', sort: 'corners', total: 22, ...EACH }), `a full day, ${n}`, { on: CODES }))
    .has('Championship corners: not tested', 'A dash under corners', 'come last', 'Finished matches: no card number.', 'Kicked off: these numbers', `${Math.min(n, 10)} of 22 matches`, 'Research estimates, not a guarantee.');
  for (const n of [2, 3]) {
    const c = await one('matchdayCard', S.matchdaySpec(full.slice(0, n), { key: '2027-01-02', sort: 'corners', total: 22, ...EACH }), `a quiet day, ${n}`, { on: CODES.slice(0, n) });
    const first = c.marks.find((m) => m.t === `${n} of 22 matches`), low = Math.max(...boxes.filter((b) => b < 1349));
    assert.ok(low <= first.y - first.size * 0.75, `a quiet day, ${n}: a box ends at ${low} and "${first.t}" is at ${first.y}`);
  }
  /* The eleventh match is not on the card, and nor is its league. */
  const late = rows.map((r, i) => ({ ...r, tag: i > 9 ? 'SA' : i % 2 ? 'PL' : 'LL' }));
  await one('matchdayCard', S.matchdaySpec(late, { key: '2027-01-02', sort: 'cards', total: 12, ...EACH }), 'a league below the ten shown', { on: ['PL', 'LL'] });
  /* A page from before the rule sends one date, and the card says what it did then. */
  await one('matchdayCard', S.matchdaySpec(rows, { key: '2027-01-02', sort: 'cards', total: 12, ...FOOT }), 'an old page');
}
{ /* 2. Week ahead. */
  const SOME_OUT = 'For matches after each club\u2019s next one, we know only some of the players who are out.';
  const picks = [LONG, 'B. Longsurname', 'C. Longsurname (DOUBT)'].map((name, i) => ({ name, prob: 0.41 - i / 10 }));
  const rows = (codes) => Array.from({ length: 6 }, (_, i) => ({ code: codes[i % codes.length], id: i, homeName: WOLVES, awayName: HOVE, when: 'Sun 4 Apr, 15:15', ref: LONG, refFactor: 1.2, refDriven: !i, exp: 5.34, o35: 0.81, picks }));
  for (const codes of [['LL'], ['PL'], ['PL', 'LL', 'SA'], CODES]) {
    const c = await one('strongestCard', S.weekSpec(rows(codes), { days: 7, flag: 1.15, ...EACH }), `week ahead, ${codes}`, { on: codes });
    c.has('Week ahead', 'most cards expected first', 'Next 7 days', 'EXPECTED CARDS', 'OVER 3.5 CARDS', 'REFEREE-DRIVEN \u00d71.20', 'barely predicts bookings', 'Research estimates, not a guarantee.', '5.34', '81%', `${LONG} 41%`, `Sun 4 Apr, 15:15 \u00b7 Referee: ${LONG}`);
    says(c, `week ahead, ${codes}`, codes);
    c.has(SOME_OUT);
    assert.ok(c.marks.find((m) => m.t === SOME_OUT).size >= 18, 'the line about later matches is too small to read');
    /* The last row's box ends above the first note. */
    const first = Math.min(...c.marks.filter((m) => m.t.startsWith('Referee-driven: ')).map((m) => m.y - m.size));
    const names = c.marks.filter((m) => m.t.startsWith(`${WOLVES} v `)).map((m) => m.y), box = names[5] + (names[5] - names[4]) - 47;
    assert.ok(names.length === 6 && box <= first, `week ahead, ${codes}: the last row ends at ${box} and the notes start at ${first}`);
    const none = await one('strongestCard', S.weekSpec(rows(codes), { days: 7, flag: 1.15, noList: true, ...EACH }), `week ahead with a list missing, ${codes}`, { on: codes });
    assert.ok(!none.all.includes('players who are out'), 'the week ahead says we know some of the men out when a list is missing'); none.has('Research estimates, not a guarantee.');
  }
  assert.ok(!(await one('strongestCard', S.weekSpec(rows(['LL']).slice(1), { days: 7, flag: 1.15, ...EACH }), 'week ahead', { on: ['LL'] })).all.includes('barely predicts'), 'the referee caveat is there with no such match');
}
{ /* 3. Refs to Watch: a day, or one league's round, and one design. */
  const rows = [[LONG, 5], ['Bea High', 4.5], ['Cal High', 4.4], [`X ${LONG}`, 2], ['Eve Low', 2.9]].map(([n, y]) => ({ ...ref(n, 'EFLC', y), home: WOLVES, away: HOVE, day: 'Sat 2 Jan' }));
  const day = await one('dayRefsCard', S.dayRefsSpec(rows, { ...META }, C), 'refs, a day', { on: ['EFLC'] });
  const spec = plain(S.dayRefsSpec(rows, { ...FOOT, round: { league: 'EFLC', text: 'Matchday 25' } }, C));
  const round = await one('dayRefsCard', spec, 'refs, a round', { league: 'EFLC' });
  day.has('Friday 1 January 2027 \u00b7 each against their league\u2019s average', '15:00 \u00b7 9 matches this season');
  round.has('Matchday 25 \u00b7 each against the league\u2019s average', 'Sat 2 Jan, 15:00 \u00b7 9 matches this season', 'Championship 3.83 yellows a game');
  for (const c of [day, round]) c.has('Refs to Watch', 'More yellows than average', 'Fewer yellows than average', 'V AVERAGE', 'Past yellows, not a forecast.', LONG, '+1.17');
  assert.equal(spec.filename, 'flag-and-card-eflc-refs-matchday-25.png');
  rows[0].time = 'TBC';
  assert.match(S.dayRefsSpec(rows, { ...FOOT, round: { league: 'EFLC', text: 'Matchday 25' } }, C).groups[0].rows[0].when, /^Sat 2 Jan, time to be confirmed/);
}
/* 4. The match card, in each league, and for a European tie. */
for (const league of CODES) {
  const ctx_ = { league, clubBy, palette, seasonLabel: 'Season 2026-27', whenText: () => 'Sat 2 Jan, 15:00', pricedOffXI: false, cornersNote: 'Championship corners: not tested', ...FOOT };
  const c = await one('jointMatchCard', S.jointMatchSpec(match(0), null, ctx_), `match card, ${league}`, { league });
  c.has('Line-ups not confirmed', 'Championship corners: not tested', 'Research estimates, not a guarantee.', 'Referee: Elliot Bella', '4.86 yellows a game', `${LONG} a`, 'Over 3.5', '81%', 'Both carded', '93%', '52%');
  says(c, `match card, ${league}`, [league]);
}
{
  const tie = match(0, { fx: { id: 9, h: 'ABC', a: 'DEF', r: 'League Stage - 3', d: null }, uref: { ypg: 4.2, matches: 6 }, ref: { ref: { n: 'E Bella', ypg: 9.99, matches: 9 }, name: 'Elliot Bella', appointed: true } });
  const ctx_ = { clubBy, palette, seasonLabel: '2026-27', formSeason: '2026-27', whenText: () => 'Tue 5 Jan, 20:00', ...FOOT };
  const c = await one('jointMatchCard', S.uclMatchSpec(tie, ctx_), 'a European tie', { league: 'UCL' });
  c.has('2026-27 \u00b7 League Stage - 3', 'Kick-off not published yet', '4.20 yellows a game in 6 Champions League matches', 'Each side is priced on its own league form, 2026-27.', 'Corners: not worked out for European matches.', 'Line-ups not confirmed');
  assert.ok(!/9\.99|Matchday/.test(c.all), 'a European card has the referee\u2019s record at home, or a round it made up');
  says(c, 'a European tie', ['UCL']);
  /* Each club's league, or the one they share, with three players a side marked. */
  const three = { top: ['x', 'y', 'z'].map((n, i) => man(`${LONG} ${n}`, 'ABC', 0.5 - i / 10)) }, risks = Object.fromEntries(['ABC', 'DEF'].map((s) => [s, three.top.map((t) => ({ name: t.p.n, prob: t.prob, mark: 'DOUBT' }))]));
  for (const [h, a] of [['LL', 'SA'], ['EFLC', 'PL'], ['LL', 'LL']]) {
    const t = await one('jointMatchCard', S.uclMatchSpec({ ...tie, Lh: { code: h }, La: { code: a } }, { ...ctx_, ...EACH, risks }), `a tie, ${h} and ${a}`, { league: 'UCL', on: h === a ? [h] : [h, a] });
    t.has('Each side is priced on its own league form, 2026-27.', 'Research estimates, not a guarantee.', `${LONG} z`, 'DOUBT', 'Both carded', '93%');
    const players = Math.max(...t.marks.filter((m) => m.t === 'DOUBT').map((m) => m.y)), head = t.marks.find((m) => m.t === 'Most likely to be booked'), last = t.marks.filter((m) => m.t === 'Both carded').map((m) => m.y)[0];
    assert.ok(players < 1192 && last + 20 < head.y - head.size * 0.7, 'the panels run into the players');
  }
  (await one('jointMatchCard', S.uclMatchSpec({ ...tie, uref: null, fx: { ...tie.fx, d: '2027-01-05T20:00:00Z' } }, ctx_), 'a tie with a new referee', { league: 'UCL' })).has('Tue 5 Jan, 20:00', 'no European record');
  (await one('jointMatchCard', S.uclMatchSpec({ ...tie, uref: null, ref: {} }, ctx_), 'a tie with no referee', { league: 'UCL' })).has('Referee not named');
}
/* 5. The stat sheet. */
for (const league of CODES) {
  const squad = Array.from({ length: 6 }, (_, i) => ({ ...man(`${LONG} ${i}`, 'ABC', 0.3).p, y: 0.4 - i / 100 }));
  const spec = S.deskStatSheetSpec(match(0), { league, clubBy, palette, seasonLabel: 'Season 2026-27', whenText: () => 'Sat 2 Jan, 15:00', pricedOffXI: false, squadOf: (c) => squad.map((p) => ({ ...p, c })),
    recentFor: () => [{ tc: 2, mc: 4, both: true }], h2hRows: [{ left: 'Last 6 meetings', right: '4.1 cards avg' }], basis: 'Season 2026-27 only', meta: FOOT });
  const c = await one('statSheetCard', spec, `stat sheet, ${league}`, { league, w: S.SHEET_W, h: S.SHEET_H });
  c.has(WOLVES.toUpperCase(), 'Season 2026-27 only', 'Research estimates, not a guarantee.', 'LINE-UPS NOT CONFIRMED', 'Elliot Bella', 'EXPECTED CARDS', '5.4', '0.40', `${LONG} a`);
  says(c, `stat sheet, ${league}`, [league]);
}
/* 6. The league round, with corners where they are tested, and without. */
{
  const L = { code: 'EFLC', name: 'Championship', clubs: clubBy };
  const fixtures = Array.from({ length: 12 }, (_, i) => ({ id: 100 + i, d: '2027-01-02T15:00:00+00:00', r: 25, h: 'ABC', a: 'DEF' }));
  const by = Object.fromEntries(fixtures.map((f, i) => [f.id, { cards: 3 + i / 10, over35: 0.41 + i / 100, both: 0.8, time: '15:00', state: null, referee: i ? LONG : null }]));
  for (const n of [1, 4, 10, 12]) {
    const spec = plain(S.cheatSheetSpec(L, null, by, { fixtures: fixtures.slice(0, n), total: 12, roundWord: 'Matchday', palette, ...FOOT }));
    const c = await one('cheatSheetCard', spec, `Championship round, ${n}`, { league: 'EFLC', h: 1920 });
    c.has('Championship round', 'Matchday 25 \u00b7 Sat 2 Jan \u00b7 UK time', 'Most expected cards first', 'CARDS', 'OVER 3.5', 'BOTH', 'Championship corners: not tested', WOLVES, HOVE, 'Referee not named', '3.0', '41%', '80%', 'Research estimates, not a guarantee.');
    assert.equal(c.all.includes(`${n} of 12 matches`), n < 12);
    assert.deepEqual(spec.rows.map((r) => r.cards), spec.rows.map((r) => r.cards).slice().sort().reverse(), 'not most cards first');
    assert.ok(!/CORNERS|WON|CONC/.test(c.all), 'corner columns for a league whose corners are not tested');
  }
  assert.ok(S.cheatSheetSpec(L, null, by, { fixtures, roundWord: 'Matchday', ...FOOT }).filename.startsWith('flag-and-card-championship-round-2027-01-02'));
}
/* 7. Players to watch. */
for (const league of CODES) {
  const c = await one('bookingBoardCard', S.deskBoardSpec(Array.from({ length: 10 }, (_, i) => match(i)), { league, round: 18, seasonLabel: 'Season 2026-27', clubBy, palette, meta: FOOT }), `players to watch, ${league}`, { league });
  c.has('Players to watch', 'Season 2026-27 \u00b7 Matchday 18', 'Not yet tested on past matches', 'ine-ups may change', `${LONG} a`, `${WOLVES} v ${HOVE}`, '52%', 'fair odds 1.9');
  says(c, `players to watch, ${league}`, [league]);
  (await one('bookingBoardCard', S.deskBoardSpec([], { league, round: 18, meta: FOOT }), 'nobody to watch', { league })).has('No players to show yet.');
}
{ /* 8. The recommended acca, open, won and lost. */
  const row = { id: 'x', league: 'ALL', season: '2026-27', matchday: null, kickoff_first: '2027-01-02T23:30:00+00:00', stake: 0.5, fair_odds: 41.49, priced_odds: 34.52, status: 'open' };
  const leg = (i, over) => ({ player: i ? `P. Layer${i}` : LONG, club: 'ABC', league: 'LL', prob: 0.3, priced_odds: 3.09, carded: null, ...over });
  for (const n of [2, 3, 4, 7]) {
    const spec = plain(S.accaRowSpec(row, Array.from({ length: n }, (_, i) => leg(i)), FOOT));
    assert.equal(spec.subtitle, '2026-27 season \u00b7 Sat 2 Jan');
    assert.ok(spec.filename.includes('2027-01-02'), 'the file lost the date that tells two accas apart');
    const c = await one('accaCard', spec, `an acca of ${n}`), at = (t) => c.marks.find((m) => m.t.startsWith(t)).y;
    c.has('Recommended acca', 'MODEL CHANCE', '2.41%', '2.90%', '\u221217p in \u00a31', '\u00a30.50', '34.52', '\u00a317.26', `OPEN \u00b7 ${n} PLAYERS TO BE BOOKED`, 'margin', 'not a guarantee');
    says(c, `an acca of ${n}`, ['LL']);
    /* The legs sit in the middle of the space between the count and the chance. */
    const over = at(LONG.split(' ')[0]) - at('OPEN'), under = at('MODEL CHANCE') - at(`P. Layer${n - 1}`);
    assert.ok(Math.abs(over - under) < 60, `an acca of ${n}: ${over} above the legs and ${under} below`);
  }
  /* Every leg on record is priced on likely minutes, a Premier League player's too. */
  for (const [why, r, legs] of [['an acca with a Premier League player', row, [leg(0, { league: 'PL' }), leg(1), leg(2)]], ['a Premier League acca', { ...row, league: 'PL', matchday: 18 }, [leg(0, { league: null }), leg(1, { league: 'PL' })]]]) {
    const c = await one('accaCard', S.accaRowSpec(r, legs, FOOT), why, { league: r.league });
    c.has('A player\u2019s % is his chance of a card as saved when picked, allowing for his likely minutes.'); assert.ok(!c.all.includes(FULL) && !/Premier League:/.test(c.all), `${why} says ${FULL}`);
  }
  for (const [status, pl, word] of [['won', 16.76, 'WON'], ['lost', -0.5, 'LOST']]) {
    (await one('accaCard', S.accaRowSpec({ ...row, status, pl }, [leg(0, { carded: status === 'won' }), leg(1, { carded: true })], FOOT), status)).has(word, status === 'won' ? '+\u00a316.76' : '\u2212\u00a30.50', status === 'won' ? 'RETURNED' : 'WOULD HAVE RETURNED');
  }
  (await one('accaCard', S.accaRowSpec(row, Array.from({ length: 9 }, (_, i) => leg(i)), FOOT), 'too many to list')).has('2 more players not shown. The price is for all 9.');
  /* Two, three and four leagues, open and settled, and more legs than fit. */
  for (const [on, n, over] of [[['PL', 'LL'], 2, {}], [['LL', 'SA', 'EFLC'], 3, {}], [CODES, 7, {}], [CODES, 9, {}], [CODES, 7, { status: 'lost', pl: -0.5 }], [['SA'], 3, {}]]) {
    const c = await one('accaCard', S.accaRowSpec({ ...row, ...over }, Array.from({ length: n }, (_, i) => leg(i, { league: on[i % on.length], carded: over.status ? i > 0 : null })), EACH), `an acca of ${n} across ${on}`, { on });
    c.has('MODEL CHANCE', '\u00a317.26', 'margin', 'as saved when picked', 'not a guarantee', ...(n > 7 ? ['2 more players not shown. The price is for all 9.'] : []));
  }
  /* A leg with no league in an acca of all of them: nobody's date is made up. */
  assert.equal(S.accaRowSpec(row, [leg(0, { league: null }), leg(1)], EACH).meta.resultsTo, BY.LL);
  assert.equal(S.accaRowSpec({ ...row, kickoff_first: null }, [], FOOT).subtitle, '2026-27 season');
  /* Summer time: 23:30 UTC on Saturday is Sunday here. */
  assert.match(S.accaRowSpec({ ...row, kickoff_first: '2027-04-03T23:30:00+00:00' }, [], FOOT).subtitle, /Sun 4 Apr$/);
}
/* 9. Most booked this season, for one league or all four. */
for (const n of [1, 2, 3, 4]) {
  const panels = CODES.slice(0, n).map((code) => ({ code, title: NAMES[code], sub: 'through round 17, and 2 matches from later rounds', rows: Array.from({ length: 10 }, (_, i) => ({ n: i % 2 ? `A. Name${i}` : `${LONG} ${i}`, c: 'ABC', v: 11 - i })) }));
  const c = await one('rankCard', { title: 'Most booked this season', subtitle: 'Season 2026-27', panels, palettes: { PL: palette }, meta: S.resultsMeta(CODES.slice(0, n), by, FOOT.madeAt) }, `most booked, ${n}`, { on: CODES.slice(0, n) });
  c.has('Most booked this season', 'a second yellow counts once', 'through round 17, and 2 matches from later rounds', `${LONG} 0`, `${LONG} 8`, 'A. Name9', 'ABC');
  for (const code of CODES) assert.equal(c.all.includes(NAMES[code]), CODES.indexOf(code) < n);
  /* Two to a row, so a name has room. */
  if (n === 4) assert.equal(new Set(c.marks.filter((m) => Object.values(NAMES).includes(m.t)).map((m) => Math.round(m.left))).size <= 4 && new Set(c.marks.filter((m) => Object.values(NAMES).includes(m.t)).map((m) => m.y)).size, 2, 'the four leagues are not two by two');
}
{ /* 10. Booking streaks. */
  const rows = (codes) => Array.from({ length: 10 }, (_, i) => ({ n: i % 2 ? `A. Name${i}` : `${LONG} ${i}`, c: 'ABC', code: codes[i % codes.length], dots: [true, false, true, true, true], hit: '4/5', season: '0.42 yellows per 90', next: 'Sat 2 Jan v DEF (H) \u00b7 Elliot Featherstonehaugh', prob: i === 9 ? null : 0.31 }));
  for (const codes of [['LL'], ['PL'], CODES]) {
    const c = await one('streakCard', { title: 'Booking streaks', subtitle: 'Booked in 3 or more of their last 5', rows: rows(codes), palettes: {}, meta: S.resultsMeta(rows(codes).map((r) => r.code), by, FOOT.madeAt) }, `streaks, ${codes}`, { on: codes });
    c.has('Booking streaks', 'LAST 5', 'NEXT MATCH', '4/5', '31%', `${LONG} 0`, 'Sat 2 Jan v DEF (H)', 'Research estimates, not a guarantee.');
    says(c, `streaks, ${codes}`, codes);
  }
  (await one('streakCard', { title: 'Booking streaks', subtitle: 'x', rows: [], meta: FOOT }, 'no streaks')).has('No player is on a streak of three or more yet.');
}
{ /* 11. Card Clashes: counts of what happened, in words, and never a chance. */
  const made_ = (codes, n = 6, without = []) => ({ without, rows: Array.from({ length: n }, (_, i) => ({ code: codes[i % codes.length], fx: { id: i, h: 'ABC', a: 'DEF' }, side: i % 2 ? 'ABC' : 'DEF', rival: i % 2 ? 'DEF' : 'ABC', shown: 17 - i, of: 18, drew: 15 - i, rivalOf: 19, score: 0.8 })) });
  const o = { C, name: (code, c) => clubBy[c].name, when: () => 'Sat 2 Jan \u00b7 time TBC', resultsTo: by, madeAt: FOOT.madeAt };
  for (const [codes, n, without] of [[['LL'], 6, []], [['PL', 'SA'], 3, []], [CODES, 6, []], [['EFLC'], 4, []], [['PL', 'LL', 'SA'], 6, ['EFLC']], [['EFLC'], 3, ['PL', 'LL', 'SA']]]) {
    const why = `card clashes, ${codes} without ${without}`, spec = plain(S.clashSpec(made_(codes, n, without), o)), c = await one('clashCard', spec, why, { on: codes.slice(0, n) });
    c.has('Card Clashes', 'Next 7 days', `${WOLVES} v ${HOVE}`, 'Sat 2 Jan \u00b7 time TBC', '17 of 18 matches', '15 of 19 matches', `${HOVE} shown 2+ cards`, `${WOLVES}\u2019 opponents shown 2+ cards`, '14 of 19 matches', 'Next 7 days \u00b7 teams often shown cards, against teams whose opponents often are', 'League matches this season. Yellows and reds added together.', 'Strongest first. 8 matches or more a side. What has happened, not a forecast.');
    assert.ok(!/%|magnet/i.test(c.all), `${why}: a bare percentage, or another account's words`);
    assert.equal(c.marks.filter((m) => / of \d+ matches$/.test(m.t)).length, n * 2, `${why}: a row without its two counts`);
    /* We allow for the opponent in three leagues. The Championship is not one. */
    const some = codes.some((x) => x !== 'EFLC'), champ = codes.includes('EFLC');
    assert.equal(c.all.includes('already allow for opponents who draw cards'), some, why);
    assert.equal(c.all.includes('draw cards, but not in the Championship.'), some && champ, why); assert.equal(c.all.includes('Our Championship chances do not use this.'), !some, why);
    for (const code of CODES) assert.equal(/Not here: [^.]*\./.exec(c.all)?.[0].includes(NAMES[code]) || false, without.includes(code), `${why}: ${NAMES[code]}`);
    const notes = c.marks.filter((m) => /^(Not here|League matches this season|Strongest first|Our |Results: )/.test(m.t)), facts = c.marks.filter((m) => m.t.endsWith('opponents shown 2+ cards')).map((m) => m.y);
    assert.ok(Math.max(...facts) + 24 < Math.min(...notes.map((m) => m.y - m.size)), `${why}: the last row runs into the notes`); for (const m of notes) assert.ok(m.size >= 18, `${why}: a note is too small`);
    assert.equal(spec.filename, 'flag-and-card-clashes.png');
  }
  assert.deepEqual([S.clashSpec({ rows: [], without: [] }, o), S.clashSpec(null, o)], [null, null], 'a card with nothing on it');
  assert.ok(S.clashSpec(made_(['LL'], 3), { ...o, name: (code, c) => (c === 'ABC' ? 'Burnley' : 'Hull City') }).rows[0].facts[1].text === 'Burnley\u2019s opponents shown 2+ cards');
}
{ /* Refs to Watch: each league's own results date, with one league or with four. */
  for (const codes of [['EFLC', 'PL'], ['EFLC', 'LL', 'PL', 'SA'], ['SA']]) {
    const rows = Array.from({ length: 6 }, (_, i) => ({ ...ref(`${'ABCDEF'[i]}${i ? 'nn' : ''} Man${'abcdef'[i]}`, codes[i % codes.length], i % 2 ? 1 : 6), home: WOLVES, away: HOVE, counts: { n: 9, four: 5, both: 4 } }));
    await one('dayRefsCard', S.dayRefsSpec(rows, META, C), `refs, ${codes}`, { on: codes });
  }
  const lost = S.dayRefsSpec([ref('Ann High', 'PL', 5), ref('Bea High', 'SA', 4.5), ref('Cal Low', 'PL', 3)], { ...META, resultsTo: ([c]) => (c === 'PL' ? BY.PL : null) }, C);
  assert.equal(plain(lost).meta.results, 'Results: Premier League to 30 Dec, Serie A date not available.');
  /* A league this site has no page for is named, and has no date. A league twice is there once. */
  assert.deepEqual(plain(S.resultsMeta(['BL', 'SA', 'PL', 'SA'], ([c]) => BY[c], 'x')), { dated: true, results: 'Results: Premier League to 30 Dec, Serie A to 20 Dec, BL date not available.', madeAt: 'x' });
  assert.deepEqual([S.resultsMeta([], by, 'x'), S.resultsMeta(['ALL', null], by, 'x'), S.resultsMeta(['SA', 'SA'], by, 'x'), S.resultsMeta(['PL', 'SA'], '2026-12-20', 'x')].map((m) => plain(m)), [null, null, BY.SA, '2026-12-20'].map((resultsTo) => ({ resultsTo, madeAt: 'x' })));
}
{ /* Every club's name, on both sides of a clash. */
  const clubs = ['pl', 'eflc', 'laliga', 'seriea'].flatMap((k) => vm.runInNewContext(`${read(`data/${k}_data.js`)};CLUBS`).map((c) => c.name)); assert.ok(clubs.length > 80);
  for (const name of clubs) {
    const one_ = { code: 'PL', fx: { id: 1, h: 'A', a: 'B' }, side: 'A', rival: 'A', shown: 38, of: 38, drew: 38, rivalOf: 38 };
    const c = await one('clashCard', S.clashSpec({ rows: Array(6).fill(one_), without: [] }, { C, name: () => name, when: () => 'Wed 30 Dec \u00b7 time TBC', resultsTo: by, madeAt: FOOT.madeAt }), `card clashes, ${name}`, { on: ['PL'] });
    for (const t of [`${name} shown 2+ cards`, `opponents shown 2+ cards`]) { const m = c.marks.find((x) => x.t.endsWith(t)); assert.ok(m && m.size >= 15, `${name}: "${t}" is too small: ${m?.size}`); }
  }
}
{ /* Refs to Watch with the two counts: three lines a man, whole, and each of its own. */
  const counts = (n, four, both) => ({ n, four, both }), with_ = (over, home, away) => [['Ann High', 5, [9, 6, 4]], [LONG, 4.5, [12, 7, 3]], ['Cal High', 4.4, null], ['Dee Low', 2, [10, 1, 0]], [`X ${LONG}`, 2.9, [38, 20, 10]], ['Flo Low', 3, [9, 2, 2]]]
    .map(([n, y, k]) => ({ ...ref(n, 'EFLC', y, k ? k[0] : 9), counts: k && counts(...k), home, away, ...over }));
  for (const [why, over, home, away, meta] of [['short', {}, 'Leeds United', 'Everton', META], ['long', {}, WOLVES, HOVE, META], ['a round', { day: 'Sat 2 Jan' }, WOLVES, HOVE, { ...FOOT, round: { league: 'EFLC', text: 'Matchday 25' } }], ['no time', { day: 'Sat 2 Jan', time: 'TBC' }, WOLVES, HOVE, { ...FOOT, round: { league: 'EFLC', text: 'Matchday 25' } }]]) {
    const c = await one('dayRefsCard', S.dayRefsSpec(with_(over, home, away), meta, C), `refs with counts, ${why}`, meta.round ? { league: 'EFLC' } : { on: ['EFLC'] });
    c.has('4+ cards in 6 of 9 matches \u00b7 both sides 2+ in 4 of 9', '4+ cards in 7 of 12 matches \u00b7 both sides 2+ in 3 of 12', '4+ cards in 20 of 38 matches \u00b7 both sides 2+ in 10 of 38', '9 matches this season', home, away, LONG, 'The averages are yellows only. 4+ and 2+ count yellows and reds.', over.time ? 'ime to be confirmed' : '15:00');
    assert.equal(c.marks.filter((m) => /^4\+ cards in/.test(m.t)).length, 5, 'a referee with no sure counts is given some'); for (const m of c.marks.filter((x) => /^4\+ cards/.test(x.t))) assert.ok(m.size >= 20, `${why}: the counts are too small to read on a phone`);
  }
  assert.ok(!/4\+/.test(JSON.stringify(S.dayRefsSpec(with_({ counts: null }, 'A', 'B'), META, C))), 'the card explains counts it does not have');
}
/* The cards that went are gone, and so is everything that fetched a picture. */
for (const gone of ['matchCard', 'roundCard', 'deskRoundSpec', 'refsToWatchCard', 'deskRefsSpec', 'calendarCard', 'statPackCard', 'statPackSpecs', 'nineFoldSpec', 'deskMatchSpec', 'cardFoot']) assert.equal(S[gone], undefined, `${gone} is still there`);
assert.deepEqual(Object.keys(S).filter((k) => /Card$/.test(k)).sort(), ['accaCard', 'bookingBoardCard', 'cheatSheetCard', 'clashCard', 'dayRefsCard', 'jointMatchCard', 'matchdayCard', 'rankCard', 'statSheetCard', 'streakCard', 'strongestCard'], 'not the eleven cards');
assert.ok(!/drawImage|new Image|crossOrigin/.test(read('assets/share.js')), 'a card can hold a picture again');
/* The date is the last match with corner counts, as the corners pages have it. */
{
  const K = createRequire(import.meta.url)(join(root, 'assets', 'corners.js'));
  const fixtures = [{ id: 1, h: 'A', a: 'B', st: 'FT', d: '2026-12-26T15:00:00+00:00' }, { id: 3, h: 'C', a: 'D', st: 'FT', d: '2026-12-29T15:00:00+00:00' }, { id: 2, h: 'A', a: 'C', st: 'AET', d: '2026-12-28T15:00:00+00:00' }, { id: 4, h: 'B', a: 'D', st: 'NS', d: '2027-01-02T15:00:00+00:00' }];
  const n = (h, a) => ({ [h]: { corners: 5 }, [a]: { corners: 0 } });
  const stats = { 1: n('A', 'B'), 2: n('A', 'C'), 4: n('B', 'D') };
  const rows = K.rowsFrom(fixtures, stats);
  assert.equal(C.resultsTo(fixtures, stats), '2026-12-28', 'a finished match with no counts yet, or one not played, dates the card');
  assert.equal(C.resultsTo(fixtures, stats), rows[rows.length - 1][0]);
  for (const nothing of [[null, stats], [fixtures, null], [[], {}], [undefined, undefined]]) assert.equal(C.resultsTo(...nothing), null);
}

/* ---- 4. the site's own fonts ------------------------------------------------ */
/* A canvas draws in a fallback font when the page has not used that weight yet,
   so the faces are asked for before the first card is drawn. */
{
  const box = (fonts) => {
    const c = vm.createContext({ console, setTimeout: (f, ms) => { c.waits.push([ms, f]); return c.waits.length; }, clearTimeout() {}, Promise, waits: [], document: { fonts, createElement: () => ({ getContext: pen, toBlob: (cb) => cb({ size: 1 }) }) } });
    c.window = c; for (const f of ['assets/accas.js', 'assets/share.js']) vm.runInContext(read(f), c); return c;
  };
  const spec = card([ref('Ann High', 'EFLC', 5), ref('Bea High', 'EFLC', 4.5), ref('Cal Low', 'EFLC', 3)]);
  const tick = () => new Promise((ok) => setImmediate(ok));
  const asked = []; let came;
  let c = box({ ready: Promise.resolve(), load: (f, t) => { asked.push([f, t]); return new Promise((ok) => { came = ok; }); } });
  drawn.length = 0; let done = false; const p = c.PLDShare.dayRefsCard(spec).then(() => { done = true; }); await tick();
  assert.equal(done || drawn.length > 0, false, 'the card is drawn before the fonts have come');
  for (const [name, weights] of [['Bricolage Grotesque', [700, 800]], ['Hanken Grotesk', [600, 700]]]) for (const w of weights) assert.ok(asked.some(([f]) => f.startsWith(`${w} `) && f.includes(name)), `${name} ${w} is not asked for`);
  assert.ok(asked.every(([, t]) => /\u010d/.test(t) && /a/.test(t)), 'the letters of names such as Kova\u010di\u0107 are not asked for');
  /* A font that never comes does not stop the card. */
  assert.ok(c.waits.length && c.waits.every(([ms]) => ms >= 1000 && ms <= 5000)); c.waits.forEach(([, f]) => f()); await tick(); await tick(); await p; assert.ok(done && came);
  for (const load of [() => Promise.reject(new Error('blocked')), () => { throw new Error('old browser'); }, undefined]) { c = box({ ready: Promise.resolve(), load }); assert.ok(await c.PLDShare.dayRefsCard(spec)); }
}

/* ---- 5. one league's page --------------------------------------------------- */
/* /pl, /championship, /la-liga and /serie-a hand their matches to leagueCards
   and get the same cards as everywhere else, or the words for why there is none. */
{
  const K = createRequire(import.meta.url)(join(root, 'assets', 'corners.js'));
  const clubs = ['AAA', 'BBB', 'CCC', 'DDD', 'EEE', 'FFF', 'GGG', 'HHH'], clubBy = Object.fromEntries(clubs.map((c) => [c, { name: `${c} Town`, short: c }]));
  const now = new Date('2027-01-08T12:00:00Z'), fixtures = [], fxstats = {};
  /* Twelve rounds played, with corners. */
  for (let r = 1; r <= 12; r++) for (let i = 0; i < 4; i++) {
    const pair = [clubs[i], clubs[4 + ((i + r) % 4)]], [h, a] = r % 2 ? pair : pair.reverse(), id = r * 100 + i;
    fixtures.push({ id, r, h, a, st: 'FT', d: new Date(Date.UTC(2026, 8, 5 + r * 7, 15)).toISOString() });
    fxstats[id] = { [h]: { corners: 4 + ((r + i) % 5), yc: 2 }, [a]: { corners: 3 + (i % 4), yc: 1 } };
  }
  const next = (id, h, a, d, st = 'NS', ref) => fixtures.push({ id, r: 13, h, a, d, st, ref });
  next(1301, 'AAA', 'EEE', '2027-01-07T20:00:00Z', 'FT', 'Z Played');
  next(1302, 'BBB', 'FFF', '2027-01-08T11:30:00Z', '1H', 'Z Live');
  next(1303, 'CCC', 'GGG', '2027-01-09T15:00:00Z', 'NS', 'Ann High');
  next(1304, 'DDD', 'HHH', '2027-01-09T17:30:00Z', 'NS', 'Bea High');
  next(1305, 'EEE', 'BBB', '2027-01-10T14:00:00Z', 'NS', 'Cal Low');
  next(1306, 'GGG', 'AAA', '2027-01-10T16:00:00Z', 'PST', 'Dan Off');
  const REC = { 'Ann High': 5, 'Bea High': 4.5, 'Cal Low': 3, 'Z Played': 6, 'Z Live': 6, 'Dan Off': 6 };
  /* Who is out is the feed's word, match by match, not a flag on the player. */
  const OUT = [1302, 1303, 1304, 1305].map((fx) => { const f = fixtures.find((x) => x.id === fx); return { c: f.a, n: `${f.a} Hurt`, type: 'Missing Fixture', reason: 'Knock', fx }; });
  let asked = 0;
  const make = (league, more = {}) => S.leagueCards({
    C, CC: K, league, seasonLabel: 'Test League 2026-27', roundWord: 'Matchday', clubBy, palette: {}, fixtures, fxstats, now,
    price: (fx) => ({
      fx, m: { expected: 4.2, expectedHome: 2.1, expectedAway: 2.1, over: { 3.5: 0.6, 4.5: 0.4, 5.5: 0.2 }, bothCarded: 0.7, xi: false },
      ref: { appointed: true, name: `${fx.ref[0]} Short`, ref: { n: `${fx.ref[0]} Short`, ypg: REC[fx.ref], sl: 4, matches: 12 } },
      home: { top: [{ p: { n: `${fx.h} Booker`, c: fx.h }, prob: fx.id / 5000 }] }, away: { top: [{ p: { n: `${fx.a} Hurt`, c: fx.a }, prob: 0.9 }] }
    }),
    squadOf: (c) => [{ n: `${c} Booker`, c }, { n: `${c} Hurt`, c }], injuries: () => OUT, loadInjuries: () => { asked++; return Promise.resolve(); }, ...more
  });
  const LL = make('LL'), ids = (code) => fixtures.filter((f) => f.id === code)[0];
  const round = LL.round(13), board = LL.board(13), refs = LL.refs(13), match = LL.match(ids(1303)), sheet = LL.sheet(ids(1303));
  for (const [n, m] of Object.entries({ round, board, refs, match, sheet })) {
    assert.ok(m && m.spec && /\.png$/.test(m.file) && typeof m.draw === 'function', `${n}: ${m}`);
    assert.ok(await m.draw(), `${n} is not drawn`);
    assert.equal(m.spec.meta.resultsTo, '2026-11-28', `${n}: wrong results date`);
    assert.equal(m.spec.meta.madeAt, now.toISOString(), `${n}: wrong time made`);
  }
  /* Only the matches still to come: not the one played, on now or called off. */
  assert.deepEqual(plain(round.spec.rows.map((r) => r.home.code).sort()), ['CCC', 'DDD', 'EEE']);
  assert.ok(round.spec.corners && !make('EFLC').round(13).spec.corners, 'the Championship round shows corners');
  assert.equal(round.spec.count, '3 of 5 matches');
  /* Early in a season there are too few games to work out corners. The cards
     are still worth a picture, and it says why there are no corners on it. */
  {
    const early = fixtures.filter((f) => f.r === 1 || f.r === 13), r1 = make('LL', { fixtures: early }).round(13);
    assert.equal(r1.spec && r1.spec.corners, false, `no round card early in the season: ${r1}`); assert.equal(r1.spec.rows.length, 3);
    assert.ok(r1.spec.notes.includes('La Liga corners: not enough games yet'), r1.spec.notes); assert.ok(!/not tested/.test(r1.spec.notes)); assert.ok(await r1.draw());
  }
  assert.deepEqual(plain(board.spec.rows.map((r) => r.name)), ['EEE Booker', 'DDD Booker', 'CCC Booker'], 'wrong players, or one who is out');
  assert.deepEqual(plain(refs.spec.groups.flatMap((g) => g.rows.map((r) => r.name))), ['Ann High', 'Bea High', 'Cal Low']);
  assert.match(refs.spec.groups[0].rows[0].when, /^Sat 9 Jan, 15:00/); assert.match(refs.spec.subtitle, /^Matchday 13/);
  assert.deepEqual(plain(match.spec.sides.map((s) => s.risks.map((r) => [r.name, r.mark]))), [[['CCC Booker', null]], [['GGG Hurt', 'OUT']]], 'a player who is out is on the match card with nothing to say so');
  { /* His counts, from the matches of his record and from no others. */
    const done = fixtures.filter((f) => f.r <= 12).map((f, i) => ({ ...f, ref: i < 12 ? 'Ann High' : null })), st = Object.fromEntries(Object.entries(fxstats).map(([k, v], i) => [k, Object.fromEntries(Object.entries(v).map(([c, x]) => [c, { ...x, yc: i < 5 ? 2 : 1, rc: 0 }]))]));
    const of = (n) => make('LL', { fixtures: done.concat(fixtures.filter((f) => f.r === 13 && f.st !== 'FT')), fxstats: st, refs: [{ n: 'A Short', matches: n }, { n: 'B Short', matches: 12 }] }).refs(13).spec.groups.flatMap((g) => g.rows.map((r) => r.often));
    assert.deepEqual(plain(of(12)), [null, null, null], 'counts for a man the record does not name');
    for (const f of done) if (f.ref) f.ref = 'A Short';
    assert.deepEqual(plain(of(12)), ['4+ cards in 5 of 12 matches \u00b7 both sides 2+ in 5 of 12', null, null]); assert.deepEqual(plain(of(11)), [null, null, null], 'counts of other matches than his average');
  }
  for (const f of ['eflc.html', 'laliga.html', 'seriea.html', 'index.html']) assert.match(read(f), /fxstats: ?typeof \w+_FXSTATS ?!== ?["']undefined["'] ?\? ?\w+_FXSTATS ?: ?null,\s*refs: ?REF(LIST|S),/, `${f} does not give its card the referees`);
  assert.equal(match.spec.ref.name, 'Referee: Ann High', 'not the name the league published');
  assert.equal(match.spec.when, 'Sat 9 Jan, 15:00'); assert.match(match.spec.corners.total, /^\d+\.\d$/);
  assert.equal(make('EFLC').match(ids(1303)).spec.corners.note, 'Championship corners: not tested');
  assert.equal(LL.match(ids(1302)).spec.meta.warning, 'Kicked off. These numbers do not use the live match.');
  { /* The list of who is out is big, so it is asked for when a card is drawn and
       not before, and the card is drawn from what came. */
    asked = 0; let list = null; const got = {};
    const L2 = make('LL', { injuries: () => list, loadInjuries: () => { asked++; list = OUT; return Promise.resolve(); } });
    const three_ = { match: L2.match(ids(1303)), sheet: L2.sheet(ids(1303)), board: L2.board(13) }, rest = [L2.round(13), L2.refs(13)];
    assert.equal(asked, 0, 'the list of who is out is loaded before a button is pressed');
    for (const m of rest) await m.draw(); assert.equal(asked, 0, 'a card with no players loads the list of who is out');
    for (const [n, m] of Object.entries(three_)) { drawn.length = 0; list = null; assert.ok(await m.draw()); got[n] = drawn.map((x) => x.t).join(' | '); }
    assert.equal(asked, 3); assert.ok(/GGG Hurt[\s\S]*OUT/.test(got.match) && /GGG Hurt \(OUT\)/.test(got.sheet) && !/Hurt/.test(got.board), `a card does not know who is out: ${JSON.stringify(got)}`);
    /* No list, no card: a picture that says nobody is out would be wrong. */
    const lost = make('LL', { injuries: () => null, loadInjuries: () => Promise.reject(new Error('offline')) });
    await assert.rejects(lost.match(ids(1303)).draw(), (e) => e.say === 'We could not load who is out. Try again in a minute.');
    /* And if everyone left is out, it says so instead. */
    const gone = make('LL', { injuries: () => OUT.concat(OUT.map((o) => ({ ...o, n: o.n.replace(o.c, fixtures.find((x) => x.id === o.fx).h).replace('Hurt', 'Booker'), c: fixtures.find((x) => x.id === o.fx).h }))) });
    assert.equal(gone.board(13), 'No players to show for this round yet.');
  }
  { /* The file itself: fetched once, for the league asked for. */
    const box = vm.createContext({ console, setTimeout, clearTimeout, Promise, Date }), tags = []; box.window = box; box.globalThis = box;
    box.document = { createElement: () => ({}), head: { appendChild: (t) => tags.push(t) } };
    vm.runInContext(readFileSync(join(root, 'assets', 'share.js'), 'utf8'), box);
    const P = box.PLDShare; assert.equal(P.injuriesOf('EFLC'), null);
    const a = P.loadInjuries('EFLC'), b = P.loadInjuries('EFLC'); assert.deepEqual(tags.map((t) => t.src), ['/data/eflc_injuries.js']);
    vm.runInContext('const EFLC_INJURIES = [{ n: "A" }];', box); tags[0].onload(); await a; await b; assert.equal(P.injuriesOf('EFLC').length, 1);
    await P.loadInjuries('EFLC'); assert.equal(tags.length, 1, 'the list is fetched again for every card');
    const bad = P.loadInjuries('PL'); tags[1].onerror(); await assert.rejects(bad); P.loadInjuries('PL'); assert.equal(tags.length, 3, 'a list that failed is never tried again');
  }
  /* An older core.js cannot work these out, so the page leaves its cards out. */
  for (const n of ['resultsTo', 'squadStatus']) { const c = { ...C }; delete c[n]; assert.equal(make('LL', { C: c }), null, `cards with no ${n}`); }
  /* No card, and why. */
  const words = 'This match has finished.', off = 'This match is off.';
  assert.deepEqual([LL.match(ids(1301)), LL.match(ids(1306)), LL.sheet(ids(1306)), LL.match(undefined)], [words, off, off, 'No match to share.']);
  assert.ok(LL.sheet(ids(1301)).spec, 'a finished match still has its stat sheet');
  const late = make('LL', { now: new Date('2027-01-12T12:00:00Z') });
  for (const k of ['round', 'board', 'refs']) assert.equal(late[k](13), 'No match left to play in this round.', k);
  /* A referee the reader picked is a guess, and is not on the card. */
  const guess = make('LL', { price: (fx) => ({ fx, m: {}, ref: { appointed: false, ref: { n: 'Ann High', ypg: 5, sl: 4, matches: 9 } } }) });
  assert.match(guess.refs(13), /^No card yet\. It needs three named referees/);
  assert.equal(guess.board(13), 'No players to show for this round yet.');
  /* A page that lists its round in another way, as /pl does. */
  assert.equal(make('LL', { inRound: (r) => (r === 99 ? [ids(1303), ids(1304), ids(1305)] : []) }).round(99).spec.rows.length, 3);
  /* The time is the UK's, and one nobody has set yet is not printed. */
  assert.equal(S.kickoffUK(C, [], { id: 1, d: '2027-06-01T18:45:00Z' }), 'Tue 1 Jun, 19:45');
  assert.equal(S.kickoffUK(C, [], { id: 1 }), 'Time to be confirmed');
}

console.log('check-share-cards OK: the eleven cards say what they are, fit, hold no pictures and share one foot');
