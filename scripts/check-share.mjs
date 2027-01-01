// Guard the share cards.
//
// A share card is the one artefact that leaves the site — it gets posted, and
// nobody who sees it can check it against the page it came from. So the two
// things worth pinning are that it says the same numbers as the desk, and that
// it cannot silently lose a league's identity.
//
// This runs assets/share.js in a VM with a stub canvas that RECORDS every draw
// call instead of rasterising. That is deliberate: rendering a PNG in CI and
// diffing pixels would fail on a font substitution and pass on a wrong number,
// which is exactly backwards. What matters is the text drawn.
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import assert from 'node:assert';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/* A 2d context that measures plausibly and remembers what it was told to
   draw. measureText has to return something monotonic in length or the
   fit()/truncation paths never exercise. */
/* Every letter is 11px wide unless a section below asks for more. */
let glyph = () => 11;
function stubCtx(drawn, placed) {
  const noop = () => {};
  return {
    canvas: null,
    set fillStyle(v) {}, get fillStyle() { return '#000'; },
    set strokeStyle(v) {}, set lineWidth(v) {},
    set font(v) { this._font = v; }, get font() { return this._font || ''; },
    /* textAlign is TRACKED, not swallowed. The card sets it to 'right' for
       every price and back to 'left' after, and a stub that always answers
       'left' makes every right-aligned label look like it starts where it
       actually ends — which turns the overlap check below into noise. */
    set textAlign(v) { this._align = v; }, get textAlign() { return this._align || 'left'; },
    set textBaseline(v) {}, get textBaseline() { return 'alphabetic'; },
    fillRect: noop, beginPath: noop, moveTo: noop, arcTo: noop, closePath: noop,
    fill: noop, stroke: noop, save: noop, restore: noop, translate: noop, rotate: noop,
    /* The circle-clip a portrait is drawn inside, and the draw itself. These
       were absent while nothing in the guard reached face() or crestOn(); the
       stat sheet does now, and a stub missing them fails as a TypeError deep
       in a promise rather than as an assertion. `drew` records what actually
       reached the canvas so the tests below can tell a real picture from the
       monogram that stands in for a missing one. */
    arc: noop, clip: noop, rect: noop, lineTo: noop,
    set globalAlpha(v) {}, get globalAlpha() { return 1; },
    drawImage(img) { if (drawn.__pics) drawn.__pics.push(img && img.src); },
    createLinearGradient: () => ({ addColorStop: noop }),
    measureText(t) { return { width: String(t).length * glyph(this._font) }; },
    fillText(t, x, y) {
      drawn.push(String(t));
      if (placed) {
        const w = String(t).length * glyph(this._font);
        const a = this._align || 'left';
        const x0 = a === 'right' ? x - w : a === 'center' ? x - w / 2 : x;
        /* The font goes in too: the stat sheet sizes its headline figure to
           the box it ends up with, and that is only observable here. */
        placed.push({ t: String(t), y, x0, x1: x0 + w, f: this._font || '' });
      }
    }
  };
}

function makeSandbox(drawn, placed) {
  const ctx = {
    document: {
      createElement: () => ({
        width: 0, height: 0,
        getContext: () => stubCtx(drawn, placed),
        toBlob: (cb) => cb({ __blob: true, size: 1024 })
      }),
      fonts: { ready: Promise.resolve() }
    },
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} },
    /* A PHOTO HOST THAT ANSWERS, and one that does not. Neither image CDN is
       reachable from the sandbox this runs in, so without a stub every card
       here renders its no-picture branch and the drawing code that runs in a
       browser is never executed at all. A URL under /ok/ loads; anything else
       fails the way a 404 does, which is the case both feeds actually hit —
       the PL cutout CDN has no portrait for a good share of the league. */
    Image: class {
      constructor() { this.naturalWidth = 0; this.naturalHeight = 0; }
      set src(u) {
        this._src = u;
        const good = /\/ok\//.test(u);
        setTimeout(() => {
          if (good) { this.naturalWidth = 110; this.naturalHeight = 140; }
          const cb = good ? this.onload : this.onerror;
          if (cb) cb.call(this);
        }, 0);
      }
      get src() { return this._src; }
    },
    setTimeout, console, Promise
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  /* accas.js FIRST: share.js's combo strip calls it rather than carrying its
     own copy of the double/treble rule, and throws by design if it is absent.
     A stub here would defeat the point — the assertions below about what a
     combo strip draws have to run against the real rule. */
  vm.runInContext(readFileSync(join(root, 'assets', 'accas.js'), 'utf8'), ctx);
  vm.runInContext(readFileSync(join(root, 'assets', 'share.js'), 'utf8'), ctx);
  return ctx;
}

const drawn = [];
const placed = [];
const sb = makeSandbox(drawn, placed);
const S = sb.PLDShare;
assert.ok(S, 'assets/share.js did not export PLDShare');

/* ---- every desk has an identity ---------------------------------------- */
for (const code of ['PL', 'EFLC', 'LL', 'SA', 'ALL', 'UCL']) {
  const t = S.theme(code);
  assert.ok(t && t.strap && t.slug, `theme ${code} is incomplete`);
  assert.ok(/^#[0-9a-f]{6}$/i.test(t.from) && /^#[0-9a-f]{6}$/i.test(t.to),
    `theme ${code} has a malformed gradient`);
}
/* Two desks with the same line at the top would make their cards impossible
   to tell apart once posted. */
const straps = ['PL', 'EFLC', 'LL', 'SA', 'ALL', 'UCL'].map((c) => S.theme(c).strap);
assert.equal(new Set(straps).size, straps.length, `two leagues say the same thing at the top: ${straps.join(', ')}`);
const slugs = ['PL', 'EFLC', 'LL', 'SA', 'ALL', 'UCL'].map((c) => S.theme(c).slug);
assert.equal(new Set(slugs).size, slugs.length,
  `duplicate filename slugs — cards would overwrite each other in Downloads: ${slugs.join(', ')}`);

/* A priced match in the shape priceFixture() returns, for the stat sheet. */
const priced = {
  fx: { id: 42, d: '2026-08-15T14:00:00+00:00', r: 1, h: 'CHA', a: 'DER', ref: null },
  ref: { ref: { n: 'A Referee', ypg: 4.86 }, name: 'A Referee', appointed: true },
  factor: 1.12,
  home: { ps: [0.2, 0.1], top: [{ p: { n: 'H One', p: 'DF', f: 1.2 }, prob: 0.21 }] },
  away: { ps: [0.3, 0.1], top: [{ p: { n: 'A One', p: 'MF', f: 1.4 }, prob: 0.33 }] },
  m: { expected: 4.04, expectedHome: 1.9, expectedAway: 2.1,
       over: { 3.5: 0.586, 4.5: 0.379, 5.5: 0.212 }, bothCarded: 0.776 }
};
const ctx = {
  league: 'EFLC', seasonLabel: 'EFL Championship 2026-27', roundWord: 'Matchday',
  clubBy: { CHA: { name: 'Charlton Athletic' }, DER: { name: 'Derby County' } },
  whenText: () => 'Sat, Aug 15, 15:00'
};
/* Spanish officials print with their accents, on La Liga cards only, and a
   name that already has them is left alone. Display only: the tables keep
   the feed's spelling because the pipeline joins on it. */
assert.equal(S.refDisplay('Alejandro Quintero Gonzalez', 'LL'), 'Alejandro Quintero González');
assert.equal(S.refDisplay('Miguel Angel Ortiz Arias', 'LL'), 'Miguel Ángel Ortiz Arias');
assert.equal(S.refDisplay('José María Sánchez Martínez', 'LL'), 'José María Sánchez Martínez');
assert.equal(S.refDisplay('Mateo Busquets Ferrer', 'LL'), 'Mateo Busquets Ferrer');
assert.equal(S.refDisplay('Anthony Taylor', 'PL'), 'Anthony Taylor');
assert.equal(S.refDisplay('Martin Atkinson', 'EFLC'), 'Martin Atkinson',
  'an English official was given a Spanish accent');

/* ---- the stat sheet ------------------------------------------------------
 *
 * A LANDSCAPE CARD ON A SHARED CANVAS. Adding it meant giving canvas(),
 * brandBand() and footer() explicit dimensions, and the risk in that is the
 * 18+ line: the alternative — the sheet drawing its own band and footer —
 * would have put a second copy of it on the page, free to drift from the one
 * every other card uses. There is still exactly one, so it is asserted here
 * the same way as everywhere else.
 *
 * EVERY PANEL MUST BE A BOOKINGS PANEL. The graphic this borrows its shape
 * from ranks goals, assists, shots and saves; this desk models none of those
 * and must not imply it does. The assertion below is that the four panel
 * headings are the card ones — a future edit that copies the reference
 * layout's headings across fails here rather than shipping a card that claims
 * numbers the desk cannot produce.
 */
drawn.length = 0;
const sheetSpec = S.deskStatSheetSpec(priced, {
  ...ctx,
  /* A two-club squad, written here rather than loaded: this is about the
     card's shape, and a real dataset would make the assertions below depend on
     which players happen to lead a rate this week. `ls: true` is the
     low-sample flag — a player with no minutes has no rate, and the panels
     must drop him rather than rank him last, which would state that he never
     fouls. */
  squadOf: (short) => [
    { c: 'CHA', n: 'H One', y: 0.42, f: 1.2, fw: 0.9, ls: false },
    { c: 'CHA', n: 'H Two', y: 0.30, f: 0.8, fw: 1.4, ls: false },
    { c: 'CHA', n: 'H Nought', y: 9.99, f: 9.99, fw: 9.99, ls: true },
    { c: 'DER', n: 'A One', y: 0.55, f: 1.4, fw: 1.1, ls: false },
    { c: 'DER', n: 'A Two', y: 0.28, f: 1.0, fw: 0.6, ls: false },
  ].filter((p) => p.c === short),
  h2hRows: [{ left: 'Last 6 meetings', right: '4.8 cards avg' }],
});
assert.equal(sheetSpec.home.short, 'CHA');
assert.equal(sheetSpec.away.short, 'DER');
/* The referee panel drops penalties per game for cards per foul — penalties
   are not in the match records the referee table is built from, so that field
   is null for every official in all three divisions. */
const refLabels = sheetSpec.ref.stats.map((r) => r.label);
assert.deepEqual(refLabels,
  ['fouls per game', 'yellows per game', 'cards per foul', 'reds per game'],
  `the stat sheet's referee panel changed shape: ${refLabels.join(', ')}`);
assert.ok(!refLabels.some((l) => /penalt|pens/i.test(l)),
  'the stat sheet is asking for penalties per game, which is null for every ' +
  'referee in all three divisions — it would draw a column of dashes');

const sheetMark = placed.length;
const sheetBlob = await S.statSheetCard(sheetSpec);
assert.ok(sheetBlob && sheetBlob.__blob, 'statSheetCard did not produce a blob');
const sheetText = drawn.join('\n');

/* ---- the stat sheet's last-5 strips, ranks and referee seasons ---------- */
{
  const clubBy = {
    CHA: { name: 'Charlton Athletic', caH: 2.1, caA: 2.4 }, DER: { name: 'Derby County', caH: 1.5, caA: 2.9 },
    AAA: { caH: 3.0, caA: 1.0 }, BBB: { caH: 1.0, caA: 1.2 }, NEW: { caH: null, caA: null },
  };
  const rich = S.deskStatSheetSpec(priced, {
    ...ctx, clubBy, seasonLabel: 'EFL Championship 2026-27',
    squadOf: (short) => [{ c: short, n: short + ' F', y: 0.4, f: 1.5, fw: 1, ls: false }],
    formOf: () => ({ dots: [true, false, false, true, false] }),
    foulsOf: () => ({ dots: [true, true, false, true, true] }),
    refThisSeason: () => ({ n: 4, ypg: 3.25 }),
  });
  assert.equal(rich.home.rank, '2.10 cards a game at home · 2nd highest of the 4 clubs with a home rate',
    'the home side is not ranked among home rates: ' + rich.home.rank);
  assert.equal(rich.away.rank, '2.90 cards a game away · highest of the 4 clubs with an away rate', rich.away.rank);
  const fouls = rich.home.panels.find((p) => /fouls committed/i.test(p.label));
  assert.deepEqual(fouls.rows[0].dots, [true, true, false, true, true], 'the fouls strip did not reach the row');
  const booked = rich.home.panels.find((p) => /booked/i.test(p.label));
  assert.ok(booked.rows.every((r) => r.dots), 'the booked strip did not reach the rows');
  /* A referee's own fields are this season's. Last season's have an l in front. */
  const REC = { n: 'E Bell', matches: 9, ypg: 4.78, red: 0.1, fpg: 21, cpf: 0.2, lmatches: 11, lypg: 4.27 };
  const seasons = (ref, more = {}) => JSON.parse(JSON.stringify(S.deskStatSheetSpec({ ...priced, ref: { ref, name: ref.n } }, { ...ctx, clubBy, seasonLabel: 'EFL Championship 2026-27', ...more }).ref.seasons ?? null));
  const now_ = { label: '2026-27', ypg: 4.78, n: 9 }, last = { label: '2025-26', ypg: 4.27, n: 11 };
  assert.deepEqual(seasons(REC, { refThisSeason: () => ({ n: 9, ypg: 4.78 }) }), [now_, last], 'the referee box does not set this season against last');
  assert.deepEqual(seasons(REC, { refThisSeason: () => ({ n: 0, ypg: null }) }), [now_, last], 'the table\u2019s own season is lost when the match counts have not loaded');
  assert.deepEqual(seasons({ ...REC, lmatches: null, lypg: null }, { refThisSeason: () => null }), [now_], 'a new referee is given a last season');
  assert.deepEqual(seasons({ ...REC, matches: 0, ypg: null }, { refThisSeason: () => null }), [last], 'a referee with no match yet this season');
  assert.deepEqual(seasons({ ...REC, lborrowed: 'PL' }, { refThisSeason: () => null })[1], { ...last, from: 'Premier League' }, 'another league\u2019s season passes for this league\u2019s');
  /* A table that has not been switched to this season holds last season in the plain fields. */
  assert.deepEqual(seasons({ n: 'E Bell', matches: 11, ypg: 4.27 }, { refThisSeason: () => ({ n: 9, ypg: 4.78 }) }), [now_, last]);
  {
    drawn.length = 0; await S.statSheetCard(S.deskStatSheetSpec({ ...priced, ref: { ref: { ...REC, lborrowed: 'PL' }, name: 'E Bell' } }, { ...ctx, clubBy, seasonLabel: 'EFL Championship 2026-27', refThisSeason: () => ({ n: 9, ypg: 4.78 }) }));
    assert.ok(drawn.join('\n').includes('2026-27: 4.78 yellows a game (9 games)   ·   2025-26: 4.27 yellows a game (11 games, Premier League)'), drawn.filter((x) => /2025-26/.test(x)).join());
  }
  drawn.length = 0;
  await S.statSheetCard(rich);
  const t = drawn.join('\n');
  assert.ok(t.includes('2.10 cards a game at home'), 'the rank is in the spec but never drawn');
  assert.ok(/LAST 5/.test(t), 'a panel with strips does not say what the dots are');
  /* No strips, no ranks, no seasons: the sheet a desk without a ledger
     shares is the sheet it always shared. */
  const bare = S.deskStatSheetSpec(priced, { ...ctx });
  assert.ok(!bare.home.rank && !bare.ref.seasons, 'a desk with no data still gets ranks or seasons');
}
assert.ok(/18\+/.test(sheetText) && /begambleaware/.test(sheetText),
  'the stat sheet went out without the 18+ / BeGambleAware line — the ' +
  'landscape canvas has its own dimensions and this is the line that must ' +
  'survive them');
for (const need of ['CHARLTON ATHLETIC', 'DERBY COUNTY', 'CHA', 'DER', 'REFEREE',
                    'EXPECTED CARDS', 'MOST LIKELY TO BE BOOKED', 'FOULS COMMITTED',
                    'FOULS WON', 'YELLOWS']) {
  assert.ok(sheetText.includes(need), `the stat sheet never drew ${JSON.stringify(need)}`);
}
/* Not the reference graphic's panels. */
for (const banned of ['GOALS', 'ASSISTS', 'SHOTS ON TARGET', 'GOALKEEPER SAVES']) {
  assert.ok(!sheetText.includes(banned),
    `the stat sheet drew ${JSON.stringify(banned)} — this desk does not model ` +
    'it, and a panel heading is a claim that it does');
}
/* And it draws the desk's OWN read on the fixture, which is the panel a stats
   graphic cannot print: a probability for tonight, not a season rate. */
assert.ok(/33%|21%/.test(sheetText),
  'the stat sheet never drew a per-fixture booking probability');
/* A LOW-SAMPLE PLAYER IS DROPPED, not ranked. "H Nought" carries the highest
   rate in every column and no minutes behind it; a panel that ranks him first
   is telling the reader he is the most foul-prone man on the pitch. */
assert.ok(!sheetText.includes('H Nought'),
  'the stat sheet ranked a player the desk has flagged low-sample, whose ' +
  'rate is an artefact of having barely played');

/* THE MIDDLE COLUMN FILLS, WITH A HEAD TO HEAD AND WITHOUT.
 *
 * Both of its lower panels are elastic, and both have been drawn wrong. The
 * combined page carries no h2h files, so a card shared from /today left the
 * bottom third of the column blank; and every desk emits h2h as a single
 * summary line rather than a list of meetings, so with h2h the box was three
 * hundred pixels tall around one row. Both read as a card that failed to
 * finish rather than one with nothing to say.
 *
 * Asserted as a comparison between the two renders rather than against a
 * pixel constant: the panel heights are derived from the canvas and the
 * footer, and a guard that hard-coded where the last line lands would fail
 * the next time the card is resized while catching nothing about the bug.
 * What must hold is that BOTH cases reach the same floor, and that the
 * headline figure is sized to the box it was given.
 */
const midCol = (from, to) =>
  placed.slice(from, to).filter((p) => p.x0 >= 480 && p.x1 <= 1130);
const floorOf = (rows) => Math.max(...rows.map((r) => r.y));
const figureSize = (rows) => {
  const i = rows.findIndex((r) => r.t === 'EXPECTED CARDS');
  assert.ok(i >= 0 && rows[i + 1], 'the stat sheet drew no expected-cards figure');
  return Number((/(\d+)px/.exec(rows[i + 1].f) || [])[1]);
};
const noH2HMark = placed.length;
await S.statSheetCard({ ...sheetSpec, h2h: null });
const withH2H = midCol(sheetMark, noH2HMark);
const noH2H = midCol(noH2HMark);
assert.ok(withH2H.length && noH2H.length, 'the stat sheet drew no middle column');
assert.ok(Math.abs(floorOf(withH2H) - floorOf(noH2H)) <= 40,
  'the stat sheet\'s middle column ends in a different place depending on ' +
  `whether the fixture has a head to head (${Math.round(floorOf(withH2H))} ` +
  `against ${Math.round(floorOf(noH2H))}) — one of the two leaves the column ` +
  'short of the footer');
for (const [what, rows] of [['with a head to head', withH2H], ['without one', noH2H]]) {
  assert.ok(figureSize(rows) >= 100,
    `the stat sheet ${what} drew its expected-cards figure at ` +
    `${figureSize(rows)}px — it is meant to grow into the panel it is given, ` +
    'and at the old fixed size it reads as one small number adrift in white');
}

/* ---- the form grid -------------------------------------------------------
 *
 * The reference layout this borrows from carries a trends grid of goals,
 * corners and both-teams-to-score. This desk models none of those, so the grid
 * asks the same question in the only currency here — was this club carded, and
 * how heavily — off the feed's own per-fixture counts rather than off the
 * model. Two properties make it honest and both are asserted:
 *
 *   A CLUB WITH FEWER THAN FIVE PLAYED MATCHES GETS DASHES, NOT NOES. Every
 *   club in August is in that state. Padding with `false` would state that a
 *   club kept a clean sheet in a match it has not played.
 *
 *   THE ROWS MIRROR THE MARKET CELLS ABOVE THEM. Over 3.5 is four or more, so
 *   the row reads "4+ in match" — a reader holds the forecast against the
 *   record without doing arithmetic, and the two cannot drift into asking
 *   different questions.
 */
{
  const rows = S.trendRows(
    [{ tc: 2, mc: 5, both: true }, { tc: 0, mc: 1, both: false },
     { tc: 3, mc: 4, both: true }],
    []);
  assert.deepEqual(rows.map((r) => r.label),
    ['2+ team cards', '4+ in match', 'Both carded'],
    `the form grid's questions changed: ${rows.map((r) => r.label).join(', ')}`);
  assert.deepEqual(rows[0].home, [true, false, true, null, null],
    'a club with three played matches is not being padded with nulls — two ' +
    'unplayed games are being reported as games in which it was not carded');
  assert.deepEqual(rows[1].home, [true, false, true, null, null],
    '"4+ in match" is not reading match cards (5, 1, 4)');
  assert.deepEqual(rows[2].home, [true, false, true, null, null],
    '"Both carded" is not reading the both flag');
  assert.deepEqual(rows[0].away, [null, null, null, null, null],
    'a club with no played matches should be five dashes, not five noes');

  /* AND IT DRAWS, with the labels and the club codes, and does not cost the
     card the things that were already on it. */
  drawn.length = 0;
  await S.statSheetCard({
    ...sheetSpec,
    trends: { label: 'Last 5 · cards', rows },
    basis: 'EFL Championship 2026-27 only',
  });
  const tText = drawn.join('\n');
  for (const need of ['LAST 5 · CARDS', '2+ TEAM CARDS', '4+ IN MATCH',
                      'BOTH CARDED', 'CHA', 'DER',
                      'EXPECTED CARDS', 'MOST LIKELY TO BE BOOKED']) {
    assert.ok(tText.includes(need),
      `the card with a form grid never drew ${JSON.stringify(need)}`);
  }
  assert.ok(tText.includes('–'),
    'no dash was drawn for an unplayed match — a null is being rendered as a ' +
    'result');
  /* The provenance line the reference carries along its bottom edge. */
  assert.ok(/EFL Championship 2026-27 only/.test(tText),
    'the card does not say what season its numbers are drawn from');
  assert.ok(/18\+/.test(tText) && /begambleaware/.test(tText),
    'the basis line displaced the 18+ / BeGambleAware line');
}

/* ---- the acca card ------------------------------------------------------ */
/*
 * These cards are the tracker's record leaving the site, and the tracker only
 * means anything because it publishes losses. So the assertions below are
 * mostly about the LOSING card: a winners-only share button turns a record
 * built to be checked back into an advert, and it would do that while every
 * test about drawing a card still passed.
 *
 * The numbers are chosen so no assertion can be satisfied by a different piece
 * of text on the same card — the stake, the price, the returns and the P/L are
 * all distinct, which is the trap that has caught several checks in this file.
 */
const accaRow = {
  id: 'PL:2026-27:1', league: 'PL', season: '2026-27', matchday: 1,
  kickoff_first: '2026-08-22T14:00:00+00:00',
  legs: 3, stake: 0.5, fair_odds: 72.67, priced_odds: 60.36, status: 'open', pl: null
};
const accaLegs = [
  { leg: 1, player: 'James Garner', club: 'EVE', prob: 0.26, priced_odds: 3.62, carded: null },
  { leg: 2, player: 'Moisés Caicedo', club: 'CHE', prob: 0.238, priced_odds: 3.95, carded: null },
  { leg: 3, player: 'Ethan Ampadu', club: 'LEE', prob: 0.223, priced_odds: 4.23, carded: null }
];

const aSpec = S.accaRowSpec(accaRow, accaLegs);
assert.equal(aSpec.league, 'PL');
assert.equal(aSpec.title, 'Recommended acca', aSpec.title);
assert.ok(aSpec.subtitle.includes('Matchday 1'), aSpec.subtitle);
assert.equal(aSpec.odds, 60.36, 'the spec did not take the PRICED odds');
assert.notEqual(aSpec.odds, accaRow.fair_odds,
  'the card is showing the fair price — nobody could have backed that number');
assert.equal(aSpec.legs.length, 3);
assert.equal(aSpec.legs[0].odds, 3.62, 'a leg lost its priced odds');
assert.ok(/\.png$/.test(aSpec.filename) && aSpec.filename.startsWith('flag-and-card-pl-'),
  aSpec.filename);

/* matchday null is not missing data — it is what makes an acca the
   cross-league one, and a spec that defaulted it away would put
   "Matchday undefined" on every cross-league card. */
const allSpec = S.accaRowSpec(
  { ...accaRow, id: 'ALL:2026-27:2026-08-15', league: 'ALL', matchday: null,
    kickoff_first: '2026-08-15T14:00:00+00:00' }, accaLegs);
assert.ok(!/Matchday|undefined/.test(allSpec.title + allSpec.subtitle), allSpec.subtitle);
assert.notEqual(allSpec.filename, aSpec.filename,
  'two accas share a filename — the second would overwrite the first in Downloads');

drawn.length = 0;
const openBlob = await S.accaCard(aSpec);
assert.ok(openBlob && openBlob.__blob,
  'accaCard did not produce a blob — download() would save a 0-byte PNG');
const aOpen = drawn.join('\n');
for (const need of ['Matchday 1', 'James Garner', 'EVE', 'Ethan Ampadu',
                    '26%', '3.62', '£0.50', '60.36', '£30.18']) {
  assert.ok(aOpen.includes(need), `the open acca card never drew ${JSON.stringify(need)}`);
}
assert.ok(aOpen.includes('OPEN · 3 PLAYERS TO BE BOOKED'), 'the open card does not say it is open');
assert.ok(!/\bWON\b|\bLOST\b/.test(aOpen),
  'an unsettled acca card claims a result');
assert.ok(/18\+/.test(aOpen) && /begambleaware/.test(aOpen),
  'the acca card went out without the 18+ / BeGambleAware line');
/* The margin disclosure. 60.36 is a fair-price treble shaded once per leg, and
   a card that prints it without saying so is advertising a number that was
   never on offer. */
assert.ok(/margin/i.test(aOpen),
  'the acca card shows a treble price without disclosing the margin');

/* THE LOSING CARD. This is the one that matters. */
drawn.length = 0;
await S.accaCard(S.accaRowSpec(
  { ...accaRow, status: 'lost', pl: -0.5 },
  [{ ...accaLegs[0], carded: true }, { ...accaLegs[1], carded: false },
   { ...accaLegs[2], carded: true }]));
const aLost = drawn.join('\n');
assert.ok(aLost.includes('LOST'), 'a lost acca card does not say it lost');
assert.ok(!aLost.includes('WON'), 'a lost acca card also says WON');
assert.ok(aLost.includes('−£0.50'),
  'the lost card does not show the loss — the P/L is the point of the record');
/* Per-leg marks: "it lost" says nothing about the model, and a card that
   hides WHICH leg failed cannot be checked against the fixture it came from. */
assert.ok(aLost.includes('✗') && aLost.includes('✓'),
  'the settled card does not mark which legs came in');
assert.ok(/WOULD HAVE RETURNED/.test(aLost),
  'the settled card presents its return as if the acca were still live');

drawn.length = 0;
await S.accaCard(S.accaRowSpec({ ...accaRow, status: 'won', pl: 29.68 },
  accaLegs.map((l) => ({ ...l, carded: true }))));
const aWon = drawn.join('\n');
assert.ok(aWon.includes('WON') && !aWon.includes('LOST'), 'the won card is mislabelled');
assert.ok(aWon.includes('+£29.68'), 'the won card does not show the profit');
assert.ok(!aWon.includes('✗'), 'a won card marks one of its legs as failed');
assert.ok(/RETURNED/.test(aWon) && !/WOULD HAVE RETURNED/.test(aWon),
  'a winning acca is labelled "would have returned" — it did return');
assert.ok(/RETURNS/.test(aOpen) && !/RETURNED/.test(aOpen),
  'an open acca is labelled in the past tense');

/* THE CROSS-LEAGUE CARD MUST NAME ITS DIVISIONS. Three club codes and no tag
   leaves the reader to work out which competition each leg came from — the
   same defect the combined round card is guarded against above. */
drawn.length = 0;
await S.accaCard(S.accaRowSpec(
  { ...accaRow, league: 'ALL', matchday: null },
  [{ ...accaLegs[0], club: 'SEV', league: 'LL' },
   { ...accaLegs[1], club: 'GET', league: 'LL' },
   { ...accaLegs[2], club: 'QPR', league: 'EFLC' }]));
/* Asserted on the LEG list, not the whole card: the wordmark and strap say
   "FLAG & CARD · ALL LEAGUES", and an earlier version of this check passed
   on the strap alone with every per-leg tag deleted. */
const legTags = drawn.filter((t) => t === 'LL' || t === 'EFLC');
assert.ok(legTags.filter((t) => t === 'LL').length === 2
       && legTags.filter((t) => t === 'EFLC').length === 1,
  'the cross-league acca card does not tag each leg with its division — it ' +
  `drew ${JSON.stringify(legTags)}`);
/* A single-division card must NOT repeat its own league on every row: the
   band already says it, and three redundant tags is noise. */
drawn.length = 0;
await S.accaCard(S.accaRowSpec(accaRow,
  accaLegs.map((l) => ({ ...l, league: 'PL' }))));
assert.equal(drawn.filter((t) => t === 'PL').length, 0,
  'a single-division card tags every leg with the league already in its header');

/* A card with more legs than it can show must say so, and price them all. */
drawn.length = 0;
await S.accaCard(S.accaRowSpec({ ...accaRow, legs: 13 }, Array.from({ length: 13 }, (_, i) => ({
  leg: i + 1, player: 'Player ' + (i + 1), club: 'ABC', prob: 0.2, priced_odds: 5, carded: null }))));
const aCut = drawn.join('\n');
assert.ok(aCut.includes('OPEN · 13 PLAYERS TO BE BOOKED'),
  'a truncated card counts only the legs it drew, describing itself as complete');
assert.ok(/not shown/.test(aCut) && /all 13/.test(aCut),
  'the card dropped legs without saying so, while pricing all of them');

/* roundRect must bound its own radius. arcTo does not: a pill drawn with
   r=999 swept arcs across the entire card the first time this was tried, and
   nothing threw. */
{
  const radii = [];
  const rec = { beginPath() {}, moveTo() {}, closePath() {},
                arcTo(_a, _b, _c, _d, r) { radii.push(r); } };
  const text = readFileSync(join(root, 'assets/share.js'), 'utf8'), at = text.indexOf('  function roundRect(');
  vm.runInNewContext(`${text.slice(at, text.indexOf('\n  }', at) + 4)}\nroundRect(rec, 0, 0, 200, 26, 999);`, { rec });
  assert.ok(radii.length && Math.max(...radii) <= 13,
    `roundRect passed a radius of ${Math.max(...radii)} for a 26px-tall box`);
}

/* ---- the pages are wired to it ------------------------------------------ */
for (const [page, needs] of [
  ['eflc.html', ['assets/share.js', 'PLDShare', 'leagueCards', 'fxShareBtn', 'data-share']],
  ['laliga.html', ['assets/share.js', 'PLDShare', 'leagueCards', 'fxShareBtn', 'data-share']],
  ['seriea.html', ['assets/share.js', 'PLDShare', 'leagueCards', 'fxShareBtn', 'data-share']],
  ['today.html', ['assets/share.js', 'PLDShare', 'leagueRoundSpec', 'data-frame.html']]
]) {
  if (!existsSync(join(root, page))) continue;
  const src = readFileSync(join(root, page), 'utf8');
  for (const n of needs) {
    assert.ok(src.includes(n), `${page} no longer references ${n}`);
  }
}

/* today.html reads the frames' published __data, never their globals. The
   datasets use `const`, which never becomes a window property, so reading
   contentWindow.CLUBS silently yields nothing at all. */
/* Source assertions must look at CODE, not prose. Three checks in this file
   have already been fooled by a comment containing the exact string they were
   searching for — including the one immediately below, which passed while the
   PL frame had stopped loading the card model. */
function codeOnly(src) {
  return src
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

const todaySrc = readFileSync(join(root, 'today.html'), 'utf8');
assert.ok(todaySrc.includes('__data'),
  'today.html must read the frame\'s published __data — contentWindow.CLUBS is ' +
  'always undefined for a top-level const');
/* Comments stripped first. The previous version of this check tripped on the
   COMMENT that explains the bug — the same way an earlier guard in
   check-eflc.mjs failed on a comment rather than on code. A check that cannot
   tell prose from code will eventually be deleted by whoever it annoys. */
const todayCode = codeOnly(todaySrc);
assert.ok(!/contentWindow\.(CLUBS|REFS)\b/.test(todayCode),
  'today.html reads a const off contentWindow, which is always undefined');

/* The frame only loads files from its allow-list: it writes a script tag out
   of the URL hash, which anyone can put in a link. */
const frameSrc = codeOnly(readFileSync(join(root, 'data-frame.html'), 'utf8'));
assert.ok(/ALLOWED\s*=/.test(frameSrc) && frameSrc.includes('location.hash'),
  'data-frame.html must keep its allow-list');
assert.ok(!/document\.write\([^)]*location\.hash/.test(frameSrc),
  'data-frame.html interpolates the hash straight into a script tag');

/* ---- the Premier League model is shared, not copied ---------------------- */
/* /today prices a PL fixture through assets/plmodel.js, and so does the desk.
   Two implementations of that wiring would print different numbers for the
   same match on two pages of the same site, which is the one thing a combined
   view must not do. These checks are cheap; the failure is not. */
const plCtx = { PLDCore: JSON.parse('{}'), console };
plCtx.globalThis = plCtx;
vm.createContext(plCtx);
vm.runInContext(readFileSync(join(root, 'assets', 'core.js'), 'utf8'), plCtx);
vm.runInContext(readFileSync(join(root, 'assets', 'plmodel.js'), 'utf8'), plCtx);
const PLModel = plCtx.PLModel;
assert.ok(PLModel && typeof PLModel.create === 'function',
  'assets/plmodel.js did not export PLModel');
assert.ok(Array.isArray(PLModel.DERBIES) && PLModel.DERBIES.length >= 8,
  `the derby list looks wrong: ${PLModel.DERBIES && PLModel.DERBIES.length} entries`);
for (const d of PLModel.DERBIES) {
  assert.ok(Array.isArray(d) && d.length === 2 && d.every((x) => /^[A-Z]{3}$/.test(x)),
    `malformed derby entry ${JSON.stringify(d)}`);
}

/* index.html must READ that list rather than keep its own. A second copy is
   not a syntax error and not visible on either page — it just quietly moves
   every player's number on a derby, on one page only. */
const deskSrc = readFileSync(join(root, 'index.html'), 'utf8');
assert.ok(deskSrc.includes('assets/plmodel.js'),
  'index.html no longer loads assets/plmodel.js');
assert.ok(/const DERBIES\s*=\s*\(typeof PLModel/.test(deskSrc),
  'index.html has its own derby list again — it must read PLModel.DERBIES, or ' +
  'the desk and /today will disagree about which fixtures are derbies');

/* The model reproduces the desk's calls over the shipped data. */
const plDataCtx = {};
vm.createContext(plDataCtx);
vm.runInContext(readFileSync(join(root, 'assets', 'core.js'), 'utf8'), plDataCtx);
vm.runInContext(readFileSync(join(root, 'data', 'pl_data.js'), 'utf8'), plDataCtx);
const { PL_PLAYERS, REFS: PLREFS, CLUBS: PLCLUBS } =
  vm.runInContext('({PL_PLAYERS, REFS, CLUBS})', plDataCtx);
const model = existsSync(join(root, 'data', 'model.js'))
  ? JSON.parse(JSON.stringify((await import(
      'file://' + join(root, 'data', 'model.js'))).default)) : null;
const M = PLModel.create({ model, sim: null, refs: PLREFS, players: PL_PLAYERS });
const someBoard = M.board(PLCLUBS[0].short, PLCLUBS[1].short, null, false);
assert.ok(someBoard && someBoard.expected > 1 && someBoard.expected < 9,
  `the PL model priced a fixture at ${someBoard && someBoard.expected} expected cards`);
assert.ok(M.isDerby('ARS', 'TOT') && !M.isDerby('ARS', 'BOU'),
  'the derby lookup is not working');
/* Order must not matter: a derby is a derby whichever club is at home. */
assert.equal(M.isDerby('TOT', 'ARS'), M.isDerby('ARS', 'TOT'));

/* ---- /today carries every league it can ---------------------------------- */
const frameSrc2 = codeOnly(readFileSync(join(root, 'data-frame.html'), 'utf8'));
for (const code of ['pl', 'eflc', 'laliga', 'seriea']) {
  assert.ok(new RegExp(`\\b${code}:\\s*\\[`).test(frameSrc2),
    `data-frame.html cannot load the ${code} dataset`);
}
assert.ok(/data\/model\.js/.test(frameSrc2) && /data\/sim_model\.js/.test(frameSrc2),
  'the PL frame must load the card model and the match model, or /today would ' +
  'price the Premier League with a reduced model and print a different number ' +
  'for the same match than the desk does');
assert.ok(todaySrc.includes('PLModel'),
  'today.html must price the Premier League through the shared model');
for (const code of ['PL', 'EFLC', 'LL', 'SA']) {
  assert.ok(new RegExp(`code:\\s*'${code}'`).test(todaySrc),
    `today.html no longer lists ${code} as a source`);
}

/* ---- the two views must stay one implementation -------------------------- */
/* One date at a time, or every date consolidated into a calendar. These are
   now two ROUTES off one file — /matches and /today — rather than two radio
   buttons, but nothing below changes because of that: they are still two
   renderings of the same priced rows, and the whole value of that is that a
   fixture reads identically either way. The things worth pinning are the ones
   that would let them drift apart silently.
   ONE FILE IS THE POINT. Splitting today.html in two would have forked the
   pricing, the confirmed-XI join and both card builders — so the first thing
   asserted is that the split is a route, not a copy. */
assert.ok(/data-route/.test(todaySrc),
  'today.html no longer reads a route, so /matches and /today are not two views of ' +
  'one file — check that the second page is not a forked copy of this one');
for (const v of ['renderOne', 'renderAll']) {
  assert.ok(new RegExp(`function ${v}\\(`).test(todayCode),
    `today.html has lost its ${v}() view`);
}
assert.ok(/if \(all\) renderAll\(\); else renderOne\(\);/.test(todayCode),
  'render() no longer chooses between the two views, so one route can no ' +
  'longer reach its own content');

/* ONE row renderer. Two would let the calendar and the single date show
   different columns, or sort differently, for the same match. */
assert.equal((todayCode.match(/function rowHTML\b/g) || []).length, 1,
  'today.html must build a fixture row in exactly one place');
/* Both paths must reach it: the single date calls rowHTML directly, the
   calendar reaches it through dayGroupHTML. Checked as a chain rather than by
   scanning each function for the name, because only one of them calls it. */
const body = (name) => {
  const m = new RegExp(`function ${name}\\([^)]*\\)\\s*\\{([\\s\\S]*?)\\n  \\}`).exec(todayCode);
  assert.ok(m, `today.html has no ${name}()`);
  return m[1];
};
assert.ok(/rowHTML/.test(body('renderOne')),
  'renderOne() does not use the shared row renderer');
assert.ok(/dayGroupHTML/.test(body('renderAll')),
  'renderAll() does not build its dates from dayGroupHTML');
assert.ok(/rowHTML/.test(body('dayGroupHTML')),
  'dayGroupHTML() does not use the shared row renderer, so the calendar and ' +
  'the single date could show the same fixture differently');
/* And both must order a date the same way, or a match would sit in one place
   when picked and another when scrolled to. */
assert.ok(/rowsFor/.test(body('dayGroupHTML')) && /rowsFor/.test(body('selected')),
  'the two views do not share rowsFor(), so they can sort a date differently');
/* AND THE ORDER ITSELF is the tested one, in Cards and in Corners. */
assert.ok(/CornersCore\.sortMatches\(/.test(body('rowsFor')),
  'rowsFor() no longer orders matches through CornersCore.sortMatches, so the ' +
  'corners sort on Today is not the tested one');
/* The accas and the combos are about cards. The reader's sort must not
   reorder them. The matchday card follows the sort: see its section below. */
for (const [name, code] of [['dayLegs', body('dayLegs')], ['renderCombos', body('renderCombos')]]) {
  assert.ok(/rowsFor\([^;]*'cards'\)/.test(code),
    `${name}() follows the reader's sort; it must ask rowsFor() for card order`);
}

assert.ok(/formSeason:\s*'2026-27'/.test(todayCode),
  'today.html does not tell the European card its rates are 2026-27 form');

/* A DATE WITH NO CORNER NUMBER is in card order whatever the reader picked, so
   neither the note nor the heading may claim a corners order for it. */
assert.ok(/No match here has a corner number, so they are in card order\./.test(body('renderOne')),
  'renderOne() claims a corners order on a date where no match has a corner number');
assert.ok(/Matches with no corner number come last\./.test(body('renderOne')),
  'renderOne() does not say where matches with no corner number go');
assert.ok(/sortCopy\([^;]*'cards'[^;]*\)/.test(body('renderOne')),
  'renderOne() leaves the "most corners first" heading on a date in card order');
assert.ok(/come last/.test(body('renderAll')),
  'the season note does not say unpriced matches come last');

/* ONE card builder, and it must take the date as an argument. This is the
   failure that motivated the assertion: the calendar draws a share button per
   date, so a shareDay() that read the #day dropdown instead of its argument
   would make all ~128 buttons export the SAME card — every one of them
   downloading successfully, with the wrong day's fixtures on it. */
assert.equal((todayCode.match(/S\.matchdayCard\(/g) || []).length, 1,
  'today.html must build the matchday card in exactly one place');
/* A league match and a European tie are the two callers of one design. */
for (const f of ['matchCardFor', 'shareTie']) assert.equal((body(f).match(/S\.jointMatchCard\(/g) || []).length, 1, `${f}() does not draw the match card once`);
assert.equal((todayCode.match(/S\.jointMatchCard\(/g) || []).length, 2, 'today.html builds the match card somewhere else as well');
/* The homepage shows both cards as pictures. They come from the functions the
   share buttons call, so a picture and its button cannot be two cards. */
for (const [maker, button] of [['dayCardFor', 'shareDay'], ['matchCardFor', 'shareFixture']]) {
  assert.equal((todayCode.match(new RegExp(`function ${maker}\\(`, 'g')) || []).length, 1, `no pictures: today.html has no ${maker}()`);
  assert.ok(new RegExp(`${maker}\\(`).test(body(button)), `${button}() builds a card of its own`);
  assert.ok(new RegExp(`${maker}\\(`).test(body('cardsShow')), `the homepage does not use ${maker}()`);
}
assert.ok(!/#day/.test(body('dayCardFor')), 'dayCardFor reads the #day dropdown');
const share = /function shareDay\(([^)]*)\)([\s\S]*?)\n  \}/.exec(todayCode);
assert.ok(share, 'today.html has no shareDay()');
assert.ok(/^\s*key\b/.test(share[1]),
  `shareDay takes (${share[1].trim()}) — it must take the date, not read the dropdown`);
assert.ok(!/#day/.test(share[2]),
  'shareDay reads the #day dropdown, so every calendar date would export the ' +
  'selected date\'s card rather than its own');

/* The calendar's buttons are rebuilt on every render, so they must be handled
   by delegation — per-node listeners would stack a fresh set per redraw. */
assert.ok(/#list'\)\.addEventListener\(\s*'click'/.test(todayCode),
  'the calendar\'s per-date share buttons are not delegated off #list');

/* Scope an assertion to one function body rather than to a 1,400-line file,
   which is how a check ends up satisfied by code three screens away. */
function fnBody(src, name) {
  const i = src.indexOf('function ' + name + '(');
  assert.ok(i > -1, `today.html no longer defines ${name}`);
  const j = src.indexOf('\n  function ', i + 1);
  return src.slice(i, j > -1 ? j : i + 3000);
}

/* ---- the tracker offers a card for every acca, not just the good ones ---- */
const shareAccaFn = fnBody(todayCode, 'shareAcca');
assert.equal((shareAccaFn.match(/S\.accaCard\(/g) || []).length, 1,
  'the tracker must build its acca card in exactly one place');
assert.ok(/S\.accaRowSpec\(/.test(shareAccaFn),
  'today.html builds its own acca spec instead of using the shared mapping, ' +
  'so the card and the database row can drift apart');
/* Delegated, because renderTrack replaces the whole list on every load and
   listeners bound to the buttons would be discarded with them. */
assert.ok(/#trackList'\)\.addEventListener\(\s*'click'/.test(todayCode),
  'the per-acca share buttons are not delegated off #trackList');

/* THE BUTTON IS UNCONDITIONAL. A `status === 'won'` guard around it would pass
   every other check in this file and quietly turn the record into a showreel.
   *
   * RUN, not read. The first version of this check filtered renderTrack's
   * source for the line carrying `data-share-acca` and asserted no status test
   * appeared on it — and the markup spans three lines, so the condition landed
   * on the line above and the assertion never saw it. Wrapping the emit in
   * `a.status === 'won' ? … : ''` passed. So today.html builds the row in a
   * named function and this runs it, once per status. */
const rowFn = /\n  function accaRowHTML\(a, legs\) \{([\s\S]*?)\n  \}\n/.exec(todaySrc);
assert.ok(rowFn, 'today.html has no accaRowHTML() — the tracker row must be a ' +
  'named function so this check can execute it rather than pattern-match it');
const rowCtx = { esc: (s) => String(s), money: (v) => '£' + Number(v || 0).toFixed(2) };
vm.createContext(rowCtx);
vm.runInContext(`function accaRowHTML(a, legs) {${rowFn[1]}\n}`, rowCtx);

const sampleLegs = [{ leg: 1, player: 'A Player', club: 'ABC', prob: 0.26,
                      priced_odds: 3.62, carded: false }];
for (const status of ['open', 'won', 'lost']) {
  const html = rowCtx.accaRowHTML(
    { id: 'X:1:' + status, league: 'PL', matchday: 1, legs: 3, stake: 0.5,
      priced_odds: 60.36, status, pl: status === 'won' ? 29.68 : -0.5 }, sampleLegs);
  assert.ok(/data-share-acca="X:1:/.test(html),
    `a ${status} acca gets no share button — every logged acca must be ` +
    'shareable, or the record stops being a record');
  assert.ok(html.includes('A Player'), `the ${status} row lost its legs`);
}
/* And a lost one must show the loss on the row, not only on the card — in the
   past tense, because "returns £30.18 if it lands" under the word LOST reads
   as a bet that is still running. */
const lostRow = rowCtx.accaRowHTML(
  { id: 'X', league: 'PL', matchday: 1, legs: 3, stake: 0.5, priced_odds: 60.36,
    status: 'lost', pl: -0.5 }, sampleLegs);
assert.ok(/LOST/.test(lostRow), 'the tracker row does not label a lost acca');
assert.ok(!/if it lands/.test(lostRow),
  'a settled acca row is still written as though it could still land');
assert.ok(/if it lands/.test(rowCtx.accaRowHTML(
  { id: 'X', league: 'PL', matchday: 1, legs: 3, stake: 0.5, priced_odds: 60.36,
    status: 'open', pl: null }, sampleLegs)),
  'an open acca row does not say its return is conditional');

/* The handler must take the id it was clicked with. Reading a "current" acca
   instead would make all forty buttons export the same card — every one of
   them downloading successfully, with the wrong acca on it. Same failure the
   calendar's shareDay() had. */
const shareAcca = /function shareAcca\(([^)]*)\)([\s\S]*?)\n  \}/.exec(todayCode);
assert.ok(shareAcca, 'today.html has no shareAcca()');
assert.ok(/^\s*id\b/.test(shareAcca[1]),
  `shareAcca takes (${shareAcca[1].trim()}) — it must take the acca's id`);
assert.ok(/\[id\]/.test(shareAcca[2]),
  'shareAcca does not look its acca up by the id it was given');

/* ---- the buttons are actually wired ------------------------------------- *
 *
 * Everything above tests the DRAWING. None of it touches the click, which is
 * how two dead buttons shipped on two desks:
 *
 *   1. fixtureCard() renders "Share match" into BOTH fixture grids — #fxList
 *      on Fixtures and #mdList on This Matchday — and the delegation was
 *      bound to #fxList alone. The button on the tab people land on did
 *      nothing.
 *   2. #fxShareBtn called shareRound(btn) instead of shareRound(round, btn),
 *      so the fixture filter matched nothing and `if (!list.length) return`
 *      swallowed it.
 *
 * Neither throws. Neither logs. A dead button and a working one look exactly
 * alike until somebody clicks, which is why this RUNS the page's own wiring
 * against a stub DOM and dispatches real clicks rather than reading the
 * source for a pattern.
 */
function stubEl(tag) {
  const node = {
    tagName: tag, dataset: {}, style: {}, _l: {}, _parent: null, _children: [],
    textContent: '', hidden: false, disabled: false, _html: '',
    classList: { add() {}, remove() {}, contains: () => false },
    set innerHTML(v) { this._html = v; }, get innerHTML() { return this._html; },
    addEventListener(type, fn) { (this._l[type] || (this._l[type] = [])).push(fn); },
    append(child) { child._parent = this; this._children.push(child); return child; },
    closest(sel) {
      let n = this;
      while (n) {
        if (sel === '[data-share]' && n.dataset && n.dataset.share != null) return n;
        n = n._parent;
      }
      return null;
    },
    click() {                       /* bubble, like a real listener chain */
      let n = this;
      while (n) {
        for (const fn of (n._l.click || [])) fn({ target: this });
        n = n._parent;
      }
    }
  };
  return node;
}

for (const page of ['eflc.html', 'laliga.html', 'seriea.html']) {
  const src = readFileSync(join(root, page), 'utf8');
  const from = src.indexOf('  function shareBusy(btn, on) {');
  const to = src.indexOf('/* ---- provenance', from);
  assert.ok(from > 0 && to > from, `${page}: the share-wiring block has moved or been renamed`);
  const wiring = src.slice(from, to);

  const nodes = {
    '#fxList': stubEl('div'), '#mdList': stubEl('div'),
    '#fxShareBtn': stubEl('button'), '#fxRound': stubEl('select')
  };
  nodes['#fxRound'].value = '7';
  nodes['#fxShareBtn'].textContent = '\u2b07 Share matchday';

  const calls = { match: [], round: [] };
  const card = (list, id) => (list.push(id), { spec: {}, file: 'c.png', draw: () => Promise.resolve({}) });
  const sandbox = {
    $: (sel) => nodes[sel] || null,
    document: { documentElement: { classList: { add() {} } } },
    console: { error() {} },
    S: { download() {}, leagueCards: () => ({ match: (fx) => card(calls.match, fx && fx.id), round: (r) => card(calls.round, r) }) },
    C: {}, SHARE_CTX: { league: 'X', CC: {} },
    FIXTURES: [{ id: 101, r: 7 }, { id: 102, r: 7 }, { id: 103, r: 8 }],
    priceFixture: (fx) => ({ fx, m: { expected: 4, xi: false } })
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(wiring, sandbox);

  /* A share button in each grid, exactly as fixtureCard() renders it. */
  for (const [host, id] of [['#fxList', '101'], ['#mdList', '102']]) {
    const btn = stubEl('button');
    btn.dataset.share = id;
    btn.textContent = '⬇ Share match';
    nodes[host].append(btn);
    btn.click();
    assert.ok(calls.match.includes(Number(id)) || calls.match.includes(id),
      `${page}: the "Share match" button in ${host} does nothing when clicked — ` +
      'the grid is not wired, so the button is inert on that tab');
  }

  /* And the matchday button must share the SELECTED round, not whatever it
     was handed. Asserting on the round proves the argument order, which a
     truthiness check would not: a button passed as `round` is truthy. */
  nodes['#fxShareBtn'].click();
  assert.deepEqual(calls.round, [7],
    `${page}: "Share matchday" did not export the selected round (got ` +
    `${JSON.stringify(calls.round)}) — check the arguments to sendCard()`);
}

/* THE SAME BLOCK WHEN IT CANNOT MAKE CARDS: share.js is old, or core.js is, or
   neither is there. The buttons go, and nothing after the block is lost. */
for (const page of ['eflc.html', 'laliga.html', 'seriea.html']) {
  const src = readFileSync(join(root, page), 'utf8');
  const wiring = src.slice(src.indexOf('  function shareBusy(btn, on) {'), src.indexOf('/* ---- provenance'));
  const Core = createRequire(import.meta.url)('../assets/core.js'), K = createRequire(import.meta.url)('../assets/corners.js');
  const less = (o, ...names) => { const c = { ...o }; names.forEach((n) => delete c[n]); return c; };
  for (const [why, share, core, gone] of [['new files', S, Core, false], ['an old share.js', less(S, 'leagueCards'), Core, true], ['an old core.js', S, less(Core, 'resultsTo', 'squadStatus', 'dayReferees'), true], ['no share.js', null, Core, true]]) {
    const ids = ['#fxShareBtn', '#fxBoardBtn', '#fxRefsBtn', '#mdShareBtn'], nodes = Object.fromEntries(['#fxList', '#mdList', '#fxRound', ...ids].map((id) => [id, stubEl('div')])), marks = [], said = [];
    nodes['#fxRound'].value = '7';
    const FIXTURES = [{ id: 101, r: 7, h: 'AAA', a: 'BBB', d: '2099-01-01T15:00:00Z', st: 'NS' }];
    const box = { $: (sel) => nodes[sel] || null, document: { documentElement: { classList: { add: (n) => marks.push(n) } } }, console: { error() {} }, S: share, C: core, FIXTURES, toastLite: (t) => said.push(t),
      clubBy: {}, SHARE_CTX: { C: core, CC: K, league: 'LL', clubBy: {}, fixtures: FIXTURES, fxstats: {}, squadOf: () => [], price: (fx) => ({ fx, m: {}, ref: {}, home: { top: [] }, away: { top: [] } }) }, priceFixture: (fx) => ({ fx, m: {} }) };
    box.globalThis = box; vm.createContext(box);
    vm.runInContext(`${wiring}\nthis.reached = true;`, box);
    assert.ok(box.reached, `${page} with ${why} stops half way`);
    assert.deepEqual([ids.every((id) => nodes[id].hidden === true), marks.includes('no-share')], [gone, gone], `${page} with ${why}: ${gone ? 'a button that cannot work is left' : 'the buttons are gone'}`);
    vm.runInContext("offerCards(7, ['#fxShareBtn'], null)", box);
    /* The text pack, when statpack.js is the old one. */
    box.window = { PLDStatPack: { open() { throw new Error('planted'); } } }; box.C = { ...core, statPack: () => ({}) };
    vm.runInContext('openPack(7)', box); assert.deepEqual(said.splice(0), ['This page was updated a moment ago. Reload it in five minutes to get the pack.'], `${page}: a pack that will not open says nothing`);
    /* A card that will not draw says so. */
    const fail = (e) => vm.runInContext('sendCard', box)({ file: 'a.png', draw: () => Promise.reject(e) }, null);
    fail(Object.assign(new Error('x'), { say: 'Words for the reader.' })); fail(new Error('x')); await new Promise((ok) => setImmediate(ok));
    assert.deepEqual(said, ['Words for the reader.', 'Could not make that card. Try again.'], `${page}: a card that fails says nothing`);
  }
  assert.ok(/<script src="data\/\w+_injuries\.js" async onload="PLDWho\.done\(\)" onerror="PLDWho\.done\(\)"><\/script>/.test(src) && src.indexOf('PLDWho.then(') < src.indexOf('injuryList('), `${page} does not wait for the list of who is out before it prices a match`);
  { /* The words are seen on the tab the button is on, not only on Players. */
    const fn = /  function toastLite\(msg\) \{[\s\S]*?\n  \}/.exec(src)[0];
    for (const away of [true, false]) {
      const note = { ...stubEl('span'), closest: () => (away ? {} : null) }, made = [], els = { '#csvNote': note };
      const box = vm.createContext({ $: (s) => els[s] || null, setTimeout() {}, clearTimeout() {}, document: { body: { appendChild: (n) => { made.push(n); els['#' + n.id] = n; } }, createElement: () => ({ style: {}, setAttribute(k, v) { this[k] = v; } }) } });
      vm.runInContext(`${fn}\ntoastLite('One.'); toastLite('Two.')`, box);
      assert.deepEqual([made.length, made[0] && made[0].role, (made[0] || note).textContent], away ? [1, 'status', 'Two.'] : [0, undefined, 'Two.'], `${page}: what a card button says is written where nobody can see it`);
    }
  }
  assert.ok(/sheets: XI_SHEETS/.test(src), `${page} does not hand its cards the team sheets`);
}

{ /* /pl leaves anyone the live feed lists as out off its own lists. Its cards
     hand him to assets/share.js, which marks him, or not, as /cards does. */
  const src = readFileSync(join(root, 'index.html'), 'utf8'), lift_ = (n) => { const i = src.indexOf(`\nfunction ${n}(`); assert.ok(i > 0, `index.html has lost ${n}`); return src.slice(i, src.indexOf('\n}\n', i) + 3); };
  const man = (n, c, st) => ({ n, c, live: { st } });
  const box = { CLUBMAP: {}, CLUB_COLOURS: {}, SEASON: '2026-27', HEAT_WARM: 3, HEAT_HOT: 4, XI_SHEETS: { 9: {} }, PLDCore: {}, PL_LEDGER: null, plForm: null, recentCards: null, h2hFor: null, REFS: [],
    PL_PLAYERS: [man('Fit', 'AAA', 'a'), man('Hurt', 'AAA', 'i'), man('Banned', 'BBB', 's'), man('Gone', 'BBB', 'u')], rEff: () => 1, pImp: () => 0.5, fixtureProb: () => 0.3, simFor: () => null, PL_CARD_MODEL: null, MODEL: null, plMagnet: () => ({ value: 1 }),
    fixtureMeta: () => ({ h: 'AAA', a: 'BBB', ref: null, board: {} }), refNameFor: null, refIsAppointed: () => false };
  /* The board both pages share, as far as this needs it: one chance for each man it is given. */
  box.PLModel = { create: ({ players }) => ({ board: (h, a) => { const side = (c) => ({ all: players.filter((p) => p.c === c).map((p) => ({ p, prob: 0.3 })) }); return { home: side(h), away: side(a) }; } }) };
  box.window = { PLDShare: { leagueCards: (o) => o } }; vm.createContext(box);
  box.PL_INJ = { rows: [], ok: true };
  vm.runInContext('function plOwn(' + src.split('\nfunction plOwn(')[1].split('\n')[0] + '\n' + ['rolesFor', 'plCardModel', 'plPricedRow', 'plCards'].map(lift_).join('\n'), box);
  const f = { live: { id: 1, event: 7 } }, row = vm.runInContext('plCards([])', box).price(f), names_ = (x) => [...x.home.top, ...x.away.top].map((t) => t.p.n);
  assert.deepEqual([...names_(row)], ['Fit', 'Hurt', 'Banned', 'Gone'], 'a card on /pl cannot mark the players who are out');
  box.f = f.live; assert.deepEqual([...names_(vm.runInContext('plPricedRow(f)', box))], ['Fit'], 'the text pack on /pl lists players who are out');
  assert.equal(vm.runInContext('plCards([])', box).sheets, box.XI_SHEETS);
  { /* A player either source has as out is marked, whatever the other says. */
    const real = PLDCore.squadStatus, listed = [{ c: 'AAA', n: 'Fit', type: 'Missing Fixture', reason: 'Knee', fx: 5 }];
    const marks = (list) => {
      box.PL_INJ.rows = list || [];
      const out = vm.runInContext("plCards([{ id: 5, h: 'AAA', a: 'BBB' }, { id: 6, h: 'CCC', a: 'AAA' }])", box).injuries();
      return [['AAA', 'Fit', 5], ['AAA', 'Hurt', 5], ['AAA', 'Hurt', 6], ['BBB', 'Banned', 5], ['BBB', 'Gone', 5]]
        .map(([club, n, fxId]) => ((real({ club, injuries: out, fxId, squad: [n] })(n).mark || {}).text || '-'));
    };
    assert.deepEqual(marks(null), ['-', 'OUT', 'OUT', 'OUT', 'OUT'], 'a card on /pl does not mark a player the live feed has as out');
    assert.deepEqual(marks(listed), ['OUT', 'OUT', 'OUT', 'OUT', 'OUT'], 'a card on /pl loses a player only the injuries file has as out');
    assert.deepEqual(marks([{ c: 'AAA', n: 'Hurt', type: 'Questionable', fx: 5 }])[1], 'OUT', 'a doubt in the file hides a player the live feed has as out');
  }
  /* Beside the last release's files /pl makes no card and says when to come back. */
  const gate = /\nconst SHEET_OK=[^\n]+/.exec(src)[0].replace('const SHEET_OK=', '');
  const now_ = { leagueCards: 1, IN_MATCH: true }, ok_ = (core, share) => vm.runInNewContext(gate, { window: { PLDShare: share, CornersCore: {}, PLModel: { IN_MATCH: true } }, PLDCore: core });
  assert.deepEqual([ok_({ resultsTo: 1, squadStatus: 1 }, now_), ok_({ resultsTo: 1 }, now_), ok_({ resultsTo: 1, squadStatus: 1 }, { IN_MATCH: true })].map(Boolean), [true, false, false], '/pl offers cards its files cannot make');
  const said = []; vm.runInNewContext(`${lift_('plShare')}\nplShare('round', 7)`, { SHEET_OK: false, plReady: () => false, toast: (t) => said.push(t) });
  assert.deepEqual(said, ['This page was updated a moment ago. Reload it in five minutes to get the card']);
  /* A yellow card rate says yellows. */
  assert.ok(!/ypg[^\n]{0,40}cards\/game/.test(src), 'a yellow card rate on /pl is called cards');
}

console.log('check-share: both fixture grids and the matchday button are wired on the three league pages');

/* ---- every desk that USES the module actually LOADS it -------------------
 *
 * The Premier League desk referenced window.PLDShare from two places — the
 * nine-fold acca card and, later, the stat sheet — and never had the script
 * tag. Both are gated on the module being present, so neither threw and
 * neither worked: the acca share button had been quietly absent for as long
 * as it had existed, because a guard that only reads share.js cannot see a
 * page that forgot to include it. Asserted from the page's own text rather
 * than from a list kept here, so adding a fourth caller cannot go stale.
 */
for (const page of ['index.html', 'eflc.html', 'laliga.html', 'seriea.html', 'today.html']) {
  const html = readFileSync(join(root, page), 'utf8');
  if (!/window\.PLDShare|PLDShare\./.test(html)) continue;
  assert.ok(/<script src="assets\/share\.js"><\/script>/.test(html),
    `${page} calls window.PLDShare but never loads assets/share.js — every ` +
    'card on that page is gated on the module being defined, so the buttons ' +
    'are not broken, they are silently absent');
  /* AND IN THE SHELL, or the page works online and loses its share buttons
     the first time someone opens it from the home screen offline. */
  const sw = readFileSync(join(root, 'sw.js'), 'utf8');
  assert.ok(sw.includes("'/assets/share.js'"),
    'assets/share.js is not precached by sw.js');
}

/* ---- one colour table, and it covers the clubs that actually ship ---------
 *
 * The colours are DATA, not tokens, so they live in assets/clubcolours.js
 * rather than the stylesheet — assets/share.js draws to a canvas and cannot
 * read a stylesheet at all. That puts them outside check-palette.mjs's remit,
 * so their equivalent guarantees are asserted here:
 *
 *   every club in every shipped dataset has a colour, which is what makes a
 *   promotion or relegation a build failure rather than a chip that quietly
 *   comes out teal in August; and
 *
 *   no two DIFFERENT clubs share a short code across the three divisions,
 *   because /today merges all three into one lookup and a collision there
 *   would hand one club another's colour with nothing to show for it.
 */
{
  const src = readFileSync(join(root, 'assets', 'clubcolours.js'), 'utf8');
  const sb2 = { module: { exports: {} } };
  sb2.globalThis = sb2;
  vm.createContext(sb2);
  vm.runInContext(src, sb2);
  const CC = sb2.PLDClubColours;
  assert.ok(CC && CC.of && CC.merged, 'assets/clubcolours.js exports no table');

  const DATASETS = [
    ['PL', 'pl_data.js'], ['EFLC', 'eflc_data.js'], ['LL', 'laliga_data.js'], ['SA', 'seriea_data.js']
  ];
  const shorts = {};
  for (const [code, file] of DATASETS) {
    if (!existsSync(join(root, 'data', file))) {
      console.log(`check-share: data/${file} not built yet, its club colours are checked on the first refresh`);
      continue;
    }
    const data = readFileSync(join(root, 'data', file), 'utf8');
    const open = data.indexOf('const CLUBS');
    assert.ok(open >= 0, `data/${file} declares no CLUBS`);
    const block = data.slice(open, data.indexOf('\n];', open));
    const codes = [...block.matchAll(/short:"([A-Z0-9]+)"/g)].map((m) => m[1]);
    assert.ok(codes.length >= 20, `data/${file} lists only ${codes.length} clubs`);
    shorts[code] = codes;
    const table = CC.of(code);
    const missing = codes.filter((s) => !table[s]);
    assert.deepEqual(missing, [],
      `assets/clubcolours.js has no colour for ${missing.join(', ')} in ${code} — ` +
      'a club that ships without one draws a hue hashed from its three letters ' +
      'on the page and the league ink on a share card');
    /* And nothing the other way: an entry for a club that no longer plays in
       the division is a colour nobody will ever see, kept for a club that has
       gone up or down and whose new division's table is the one that matters. */
    const stale = Object.keys(table).filter((s) => codes.indexOf(s) < 0);
    assert.deepEqual(stale, [],
      `assets/clubcolours.js keeps ${stale.join(', ')} under ${code}, which no ` +
      'longer appears in that division\'s dataset');
  }

  /* The merge /today relies on. Asserted against the tables rather than the
     merged result, because the merged result is where the evidence is lost. */
  const seen = {};
  for (const [code] of DATASETS) {
    const table = CC.of(code);
    for (const s of Object.keys(table)) {
      if (seen[s] && seen[s].colour !== table[s]) {
        assert.fail(`club code ${s} means one thing in ${seen[s].code} (${seen[s].colour}) ` +
          `and another in ${code} (${table[s]}) — /today merges all three ` +
          'into one lookup and one of the two would wear the other\'s colour');
      }
      seen[s] = { code, colour: table[s] };
    }
  }

  /* Every value a colour a canvas and a style attribute can both take. */
  for (const [code] of DATASETS) {
    const table = CC.of(code);
    for (const s of Object.keys(table)) {
      assert.ok(/^#[0-9A-Fa-f]{6}$/.test(table[s]),
        `${code}/${s} is "${table[s]}", which is not a six-digit hex — the ` +
        'canvas and the chip both take it verbatim');
    }
  }
}

/* AND EVERY DESK PASSES ITS OWN DIVISION'S TABLE. Wiring the module in and
   then not handing it to the card is the state the desks were already in. */
for (const [page, needle] of [
  ['eflc.html', /palette:[\s\S]{0,90}?PLDClubColours\.of\('EFLC'\)/],
  ['laliga.html', /palette:[\s\S]{0,90}?PLDClubColours\.of\('LL'\)/],
  ['seriea.html', /palette:[\s\S]{0,90}?PLDClubColours\.of\('SA'\)/],
  ['today.html', /palette:\s*paletteFor\(code\)/]
]) {
  const html = readFileSync(join(root, page), 'utf8');
  assert.ok(/<script src="assets\/clubcolours\.js"><\/script>/.test(html),
    `${page} never loads assets/clubcolours.js`);
  assert.ok(needle.test(html),
    `${page} loads the colour table but does not pass it to its share cards — ` +
    'both halves of every stat sheet then draw in the league ink');
}

/* THE FORM GRID NEEDS ITS FEED, and /today needs it through a frame.
 *
 * Three of the four desks load data/<league>_fxstats.js directly. /today
 * cannot: it holds three datasets at once and reads each through a hidden
 * same-origin frame, because the data files declare `const`, which is lexical
 * and never becomes a window property. So the frame has to LOAD the file and
 * PUBLISH it, and a desk that asks for a grid it is never given draws nothing
 * and says nothing — which is the failure this asserts away.
 */
{
  const frame = readFileSync(join(root, 'data-frame.html'), 'utf8');
  for (const f of ['pl_fxstats.js', 'eflc_fxstats.js', 'laliga_fxstats.js', 'seriea_fxstats.js']) {
    assert.ok(frame.includes('data/' + f),
      `data-frame.html does not load data/${f}, so /today can never draw a ` +
      'form grid for that division');
  }
  assert.ok(/fxstats:\s*typeof PL_FXSTATS/.test(frame),
    'data-frame.html loads the fixture stats but does not publish them on ' +
    '__data — a top-level const is lexical, so the parent frame reads ' +
    'undefined however long it waits');

  const today = readFileSync(join(root, 'today.html'), 'utf8');
  assert.ok(/fxstats:\s*d\.fxstats/.test(today),
    'today.html does not read fxstats off the frame');
  assert.ok(/recentFor:[\s\S]{0,80}recentCards\(p\.L,/.test(today),
    "today.html's stat sheet does not pass a form history, or passes one that " +
    'is not scoped to the fixture\'s own division — this page holds three ' +
    'datasets and a global would be whichever loaded last');

  /* AND EVERY DESK SAYS WHAT SEASON ITS NUMBERS ARE FROM. A card outlives the
     page it came from. */
  for (const page of ['index.html', 'eflc.html', 'laliga.html', 'seriea.html', 'today.html']) {
    const html = readFileSync(join(root, page), 'utf8');
    assert.ok(/basis:/.test(html),
      `${page} builds a stat sheet without a basis line — the card would not ` +
      'say which season its rates are drawn from');
  }
}

/* THE TWO SIDES MUST BE THE TWO CLUBS' COLOURS.
 *
 * clubColour() falls back to the league's ink when the spec carries no
 * palette, and no desk passed one — so every stat sheet ever exported drew
 * both halves in the same purple and the layout's whole organising idea, that
 * you can tell at a glance which side you are reading, did nothing. Only the
 * Premier League desk has a club colour table, so it is the only one this can
 * be asserted of; the other three are named in the message so that whoever
 * adds a table there knows to wire it through as well.
 */
{
  const html = readFileSync(join(root, 'index.html'), 'utf8');
  const call = /leagueCards\(\{[\s\S]*?\n  \}\)/.exec(html);
  assert.ok(call, 'index.html no longer builds its cards with leagueCards');
  assert.ok(/palette\s*:\s*CLUB_COLOURS/.test(call[0]), 'index.html draws its cards without its clubs\u2019 colours');
}

/* ---- the joint match card ------------------------------------------------
 * Cards and corners for one match. It is posted where nobody can open the
 * page, so it must say the page's own numbers, say what is missing in words,
 * and keep the 18+ line whole beside any club name in the data. The letters
 * here grow with the font, or nothing would ever run out of room. */
{
  assert.equal(typeof S.jointMatchCard, 'function', 'jointMatchCard is not a function');
  assert.equal(typeof S.jointMatchSpec, 'function', 'jointMatchSpec is not a function');
  const require = createRequire(import.meta.url);
  const Core = require('../assets/corners.js');
  const Views = require('../assets/cornersviews.js');
  const size = (font) => Number((/(\d+)px/.exec(font || '') || [0, 20])[1]);
  glyph = (font) => size(font) * 0.58;

  const risks = (c, base) => [1, 2, 3, 4].map((n) => ({ p: { n: `${c} Man ${n}`, c, p: 'DF' }, prob: base - n / 20 }));
  const match = (over) => ({
    fx: { id: 7, d: '2026-12-30T20:15:00+00:00', r: 19, h: 'EVE', a: 'MCI', ref: 'J. Brooks', st: 'NS' },
    ref: { ref: { n: 'John Brooks', ypg: 4.86 }, name: 'J. Brooks', appointed: true }, factor: 1.1,
    home: { top: risks('EVE', 0.5) }, away: { top: risks('MCI', 0.4) },
    m: { expected: 4.14, expectedHome: 1.93, expectedAway: 2.21, bothCarded: 0.74,
         over: { 3.5: 0.59, 4.5: 0.38, 5.5: 0.21 }, xi: false },
    ...over
  });
  const jctx = {
    league: 'PL', seasonLabel: 'Premier League 2026-27', roundWord: 'Gameweek', pricedOffXI: false,
    clubBy: { EVE: { name: 'Everton' }, MCI: { name: 'Manchester City' } },
    whenText: () => 'Wed, 30 Dec, 20:15', resultsTo: '2026-12-28', madeAt: '2026-12-29T14:05:00Z'
  };
  const exp = { home: 6.21, away: 3.89, total: 10.1, base: 10 };
  const corners = { exp, lean: 'even', lines: [8.5, 9.5, 10.5, 11.5].map((line) => ({ line, ours: Core.pOver(line, exp.total), market: 0.123, diff: 0.4 })) };
  const draw = async (p, c, over) => {
    const text = [], at = [], sizes = [], box = makeSandbox(text, at);
    const make = box.document.createElement;
    box.document.createElement = () => {
      const cv = make();
      cv.toBlob = (cb) => { sizes.push([cv.width, cv.height]); cb({ __blob: true }); };
      return cv;
    };
    const spec = box.PLDShare.jointMatchSpec(p, c, { ...jctx, ...over });
    assert.ok((await box.PLDShare.jointMatchCard(spec)).__blob, 'the match card did not produce a blob');
    assert.deepEqual(sizes, [[1080, 1350]], 'the match card is not 1080 by 1350');
    /* What stands on every card, whatever the match. */
    for (const need of ['18+ · begambleaware.org', 'flagandcard.netlify.app', 'CARDS', 'CORNERS']) {
      assert.ok(text.includes(need), `the match card never drew ${JSON.stringify(need)} whole`);
    }
    for (const r of at) assert.ok(r.x0 >= 0 && r.x1 <= 1080, `"${r.t}" runs off the match card (${r.x0} to ${r.x1})`);
    at.forEach((a, i) => at.slice(i + 1).forEach((b) => {
      const clash = a.x0 < b.x1 && b.x0 < a.x1 && a.y - size(a.f) * 0.7 < b.y && b.y - size(b.f) * 0.7 < a.y;
      assert.ok(!clash, `"${a.t}" and "${b.t}" overlap on the match card`);
    }));
    assert.ok(!text.some((t) => /—|undefined|null|NaN/.test(t)), `a stray value on the match card: ${text.join(' | ')}`);
    /* Text in the right-hand half, under its panel's heading and above the risks. */
    const head = at.find((r) => r.t === 'CORNERS'), end = at.find((r) => r.t === 'Most likely to be booked');
    const panel = at.filter((r) => r.x0 >= 540 && r.y > head.y && r.y < end.y).map((r) => r.t);
    return { spec, text, at, panel, all: text.join('\n') };
  };

  const pl = await draw(match(), corners);
  /* Each number beside its own words. A number that is somewhere on the card
     proves nothing: swapped sides, or one chance printed on every line, still
     draws numbers the card should have. */
  const beside = (card, label, right) => {
    const half = card.at.filter((r) => (r.x0 >= 540) === right), at = half.filter((r) => r.t === label);
    assert.equal(at.length, 1, `"${label}" is on the ${right ? 'right' : 'left'} of the card ${at.length} times`);
    return half.filter((r) => r.y === at[0].y && r !== at[0]).map((r) => r.t).join(' ');
  };
  const panelOf = (card) => ({ ...card, at: card.at.filter((r) => r.y < 830) });
  const reads = (card, right, want) => {
    for (const [label, value] of Object.entries(want)) assert.equal(beside(panelOf(card), label, right), value, `${right ? 'corners' : 'cards'}, ${label}`);
  };
  reads(pl, false, { Everton: '1.9', 'Manchester City': '2.2', 'Over 3.5': '59%', 'Over 4.5': '38%', 'Over 5.5': '21%', 'Both carded': '74%' });
  reads(pl, true, { Everton: '6.2', 'Manchester City': '3.9',
    ...Object.fromEntries(corners.lines.map((l) => [`Over ${l.line}`, Views.pct(l.ours)])) });
  for (const [right, total] of [[false, '4.1'], [true, '10.1']]) {
    const under = pl.at.filter((r) => (r.x0 >= 540) === right && r.y > pl.at.find((h) => h.t === 'Expected total').y);
    assert.equal(under[0].t, total, 'the number under "Expected total" is not the total');
  }
  for (const [i, c, base] of [[0, 'EVE', 0.5], [1, 'MCI', 0.4]]) for (const n of [1, 2, 3]) {
    const name = pl.at.find((r) => r.t === `${c} Man ${n}`);
    const price = pl.at.filter((r) => /%$/.test(r.t) && (r.x0 >= 540) === !!i && Math.abs(r.y - name.y) < 20).map((r) => r.t);
    assert.deepEqual(price, [`${Math.round((base - n / 20) * 100)}%`], `${c} Man ${n} is beside another player's chance`);
  }

  /* The data time is UK time on every device, winter and summer. */
  const zone = process.env.TZ;
  for (const tz of ['America/Los_Angeles', 'Asia/Tokyo', 'UTC']) {
    process.env.TZ = tz;
    for (const [madeAt, want] of [['2026-12-29T21:30:00Z', '29 Dec 2026, 21:30'], ['2026-07-03T23:20:00Z', '4 Jul 2026, 00:20']]) {
      assert.ok((await draw(match(), corners, { madeAt })).text.includes(`Results to 28 Dec 2026 · made ${want} UK time`), `the data time in ${tz} is not "${want} UK time"`);
    }
  }
  if (zone == null) delete process.env.TZ; else process.env.TZ = zone;
  assert.ok(pl.text.includes('Line-ups not confirmed'), 'the match card does not give the line-up status');
  assert.ok((await draw(match(), corners, { pricedOffXI: true })).text.includes('Line-ups confirmed'));
  assert.ok(pl.text.includes('4.1') && pl.panel.includes('10.1'), 'the match card is missing an expected total');
  /* Rounded by the page's own rule. toFixed() alone gives 5.2 and 4.9 or the
     like on ties, and the card then differs from /match by a tenth. */
  for (const total of [5.15, 4.95, 8.35, 9.45, 10.05, 10.25, 11.75]) {
    const c = { ...corners, exp: { ...exp, total, home: total / 2, away: total / 2 } };
    const { panel } = await draw(match(), c);
    assert.ok(panel.includes(Views.one(total)) && panel.includes(Views.one(total / 2)), `${total} corners is rounded differently from the page`);
  }
  for (const l of corners.lines) assert.ok(pl.panel.includes(`Over ${l.line}`) && pl.panel.includes(Views.pct(l.ours)), `no chance over ${l.line} corners`);
  assert.ok(!pl.panel.includes('12%') && !/market|diff|too close/i.test(pl.all), 'the match card shows a market figure or a lean');
  for (const c of ['EVE', 'MCI']) {
    assert.deepEqual(pl.text.filter((t) => t.startsWith(`${c} Man`)), [1, 2, 3].map((n) => `${c} Man ${n}`), `not three risks for ${c}`);
  }
  assert.match(pl.all, /Referee: J\. Brooks · 4\.86 yellows a game/);
  assert.equal(pl.spec.filename, 'flag-and-card-pl-eve-mci.png');

  const ef = await draw(match(), null, { league: 'EFLC', cornersNote: 'Championship corners: not tested' });
  assert.match(ef.panel.join(' '), /Championship corners: not tested/, 'the Championship card does not say its corners are not tested');
  assert.ok(ef.panel.includes('–') && !/%/.test(ef.panel.join()), 'the Championship card shows a corner chance');

  const none = await draw(match({ ref: { ref: null, name: null, appointed: false } }), null);
  assert.ok(none.text.includes('Referee not named') && !/Referee: |appointed/.test(none.all), 'a match with no referee does not say so');
  assert.ok(none.panel.includes('–') && /no data for this match/.test(none.panel.join(' ')), 'a match with no corners has no dash or no reason');
  assert.match((await draw(match({ ref: { ref: null, name: 'A New', appointed: true } }), corners)).all,
    /Referee: A New \(no card record yet, so the league rate is used\)/);
  assert.ok((await draw(match({ home: { top: [] } }), corners)).text.includes('No rated players.'));
  assert.ok((await draw(match(), corners, { resultsTo: null })).all.includes('Results date not available'));
  assert.ok(pl.text.includes('Research estimates, not a guarantee.'));
  const inPlay = await draw(match(), corners, { cardNote: 'Kicked off. These numbers do not use the live match.' });
  for (const note of ['Kicked off. These numbers do not use the live match.', 'Research estimates, not a guarantee.']) {
    assert.ok(inPlay.text.includes(note), `the card of a match in play does not say "${note}"`);
  }

  /* The page may choose the players and mark them. The mark is its own line of
     words under the name, and the player keeps the price beside it. */
  const marked = await draw(match(), corners, { risks: {
    EVE: [{ name: 'Out Man', prob: 0.41, mark: 'OUT' }, { name: 'Bench Man', prob: 0.33, mark: 'SUB' }, { name: 'Fit Man', prob: 0.22, mark: null }],
    MCI: [{ name: 'Maybe Man', prob: 0.31, mark: 'DOUBT' }] } });
  for (const [name, price, mark] of [['Out Man', '41%', 'OUT'], ['Bench Man', '33%', 'SUB'], ['Fit Man', '22%', null], ['Maybe Man', '31%', 'DOUBT']]) {
    const n = marked.at.find((r) => r.t === name);
    const near = marked.at.filter((r) => r !== n && r.y >= n.y - 5 && r.y < n.y + 40 && (r.x0 >= 540) === (n.x0 >= 540));
    assert.deepEqual(near.map((r) => r.t).sort(), [price, mark].filter(Boolean).sort(), `${name} has the wrong price or mark`);
    const m = near.find((r) => r.t === mark);
    if (mark) assert.ok(m.y > n.y && m.x0 === n.x0 && size(m.f) >= 24, `the ${mark} mark is not a readable line under the name`);
  }
  assert.ok(!marked.all.includes('EVE Man'), 'the card lists players the page left out');

  /* The two longest club names that ship, together, with a long referee, and
     long player names. The club names must be whole in the title. */
  const names = ['pl', 'eflc', 'laliga', 'seriea'].flatMap((f) => {
    const data = readFileSync(join(root, 'data', `${f}_data.js`), 'utf8'), open = data.indexOf('const CLUBS');
    return [...data.slice(open, data.indexOf('\n];', open)).matchAll(/name:"([^"]+)"/g)].map((m) => m[1]);
  }).sort((a, b) => b.length - a.length);
  assert.ok(names.length > 70 && names[0].length > 20, 'the club names were not read');
  const long = (c) => ({ top: [1, 2, 3].map((n) => ({ p: { n: `Maximiliano Fernandez-Etxeberria ${n}`, c, p: 'DF' }, prob: 0.4 })) });
  const wide = await draw(match({ home: long('EVE'), away: long('MCI'),
    ref: { ref: { n: 'x', ypg: 5.12, borrowed: true }, name: 'Alejandro Quintero Gonzalez', appointed: true } }), corners,
    { clubBy: { EVE: { name: names[0] }, MCI: { name: names[1] } }, whenText: () => 'Wed, 30 Dec 2026, time to be confirmed' });
  assert.ok(wide.text.includes(`${names[0]} v ${names[1]}`), 'the title cuts one of the two longest club names');
  /* A long referee line is set smaller. The name, the rate and the note that
     says whose record it is all stay whole, at a size that can be read. */
  {
    const name = 'Alejandro Quintero Gonzalez';
    const { at } = await draw(match({ ref: { ref: { n: 'x', ypg: 5.12, borrowed: true }, name, appointed: true } }), corners);
    const line = at.find((r) => r.t.startsWith('Referee: '));
    assert.equal(line.t, `Referee: ${name} · 5.12 yellows a game (card record from another league)`);
    assert.ok(size(line.f) >= 17, `the referee line is ${size(line.f)}px`);
  }
  glyph = () => 11;

  /* today.html, run: what the match card is given. */
  const page = readFileSync(join(root, 'today.html'), 'utf8') + readFileSync(join(root, 'assets', 'pricing.js'), 'utf8');
  const fn = (name) => {
    const at = page.indexOf(`function ${name}(`);
    assert.ok(at >= 0, `today.html has no ${name}()`);
    for (let i = page.indexOf('{', at), depth = 0; i < page.length; i++) {
      if (page[i] === '{') depth++;
      else if (page[i] === '}' && --depth === 0) return page.slice(at, i + 1);
    }
  };
  const PC = require('../assets/core.js');
  const NOW = Date.parse('2026-12-29T14:05:00Z');
  const click = async (st, _none, league = 'PL', played = [['2026-12-26', 'A', 'B', 5, 5], ['2026-12-28', 'C', 'D', 5, 5]], more = {}) => {
    const got = [], p = match(more.over);
    p.fx = { ...p.fx, st, ...more.fx };
    p.L = { code: league, name: league, clubBy: {}, fixtures: [p.fx, ...(more.fixtures || [])], corners: played && { code: league, name: league, tested: league !== 'EFLC', played }, players: [], injuries: null };
    const share = {
      download() {},
      jointMatchSpec: (_p, c, x) => { got.push({ c, x }); return { filename: 'new.png' }; }, jointMatchCard: async () => got.push('new'), ukTime: S.ukTime, kickoffUK: S.kickoffUK
    };
    const box = { S: share, C: PC, PLDCore: PC, CV: Views, SHARE_META: {}, window: {}, console, p, pricedFor: () => p, paletteFor: () => ({}),
      cornersOf: () => (league === 'EFLC' || !played ? null : corners), XI_SHEETS: null,
      Date: class extends Date { constructor(...a) { if (a.length) super(...a); else super(NOW); } static now() { return NOW; } } };
    vm.runInNewContext(`${['esc', 'fmtWhen', 'fmtDay', 'dayKey', 'calledOff', 'kickoffText', 'kickoffUK', 'kickedOff', 'cornersNote', 'rolesFor', 'injuryMark', 'playerStatus', 'riskList', 'legList', 'cardName', 'forCard', 'matchCardFor', 'sendCard', 'shareFixture'].map(fn).join('\n')}\nshareFixture('7','${league}',null)`, box);
    await new Promise((done) => setTimeout(done, 5));
    return got;
  };
  const fresh = await click('NS');
  assert.equal(fresh[1], 'new', 'today.html does not draw the joint card');
  assert.equal(fresh[0].c, corners, 'the card is not given the corners the page shows');
  assert.equal(fresh[0].x.resultsTo, '2026-12-28', 'the data time is not the newest match');
  assert.ok(!isNaN(Date.parse(fresh[0].x.madeAt)));
  assert.equal((await click('NS', null, 'EFLC'))[0].x.cornersNote, 'Championship corners: not tested');
  assert.equal((await click('NS', null, 'PL', null))[0].x.cornersNote, 'Corners: no data for this match.');
  assert.equal((await click('NS', null, 'PL', null))[0].x.resultsTo, null);
  assert.equal((await click('NS', null, 'PL', [['2026-12-28', 'C', 'D', 5, 5]], {}))[0].x.pricedOffXI, false);
  assert.equal((await click('NS', null, 'PL', [], { over: { m: { ...match().m, xi: true } } }))[0].x.pricedOffXI, true);
  { // Tested, but with too few games to price: the match page's own sentence.
    const few = await click('NS', null, 'PL', []);
    const said = /class="note">([^<]*)</.exec(Views.panel({ code: 'PL', name: 'PL', tested: true, played: [], upcoming: [],
      clubs: { EVE: { name: 'E' }, MCI: { name: 'M' } } }, match().fx, null, new Date(NOW)));
    assert.equal(few[0].x.cornersNote, 'Not enough games yet to price this match.');
    assert.ok(said && said[1].includes(few[0].x.cornersNote), `/match says "${said && said[1]}"`);
  }
  { // Kick-off, in UK time on any device, and never a placeholder time.
    const zone = process.env.TZ;
    for (const tz of ['Pacific/Auckland', 'America/Los_Angeles', 'Europe/London']) {
      process.env.TZ = tz;
      const when = async (d, fixtures) => (await click('NS', null, 'PL', [], { fx: { d }, fixtures }))[0].x.whenText();
      assert.match(await when('2026-12-30T20:15:00+00:00'), /^Wed,? 30 Dec, 20:15$/, tz);
      assert.match(await when('2026-07-03T23:30:00+00:00'), /^Sat,? 4 Jul, 00:30$/, tz);
      assert.equal(await when(null), 'Time to be confirmed');
      const d = '2027-05-30T15:00:00+00:00', same = Array.from({ length: 20 }, (_, i) => ({ id: 100 + i, r: 19, d, h: `H${i}`, a: `A${i}`, st: 'NS' }))
        .concat([{ id: 200, r: 30, d, h: 'H', a: 'A', st: 'NS' }]);
      assert.ok(PC.kickoffTbc([{ ...match().fx, d }, ...same]).has('7'), 'the stand-in fixtures no longer look like placeholders');
      assert.match(await when(d, same), /^Sun,? 30 May, time to be confirmed$/, tz);
    }
    if (zone == null) delete process.env.TZ; else process.env.TZ = zone;
  }
  assert.equal(fresh[0].x.cardNote, null);
  assert.equal((await click('1H', null, 'PL', [], { fx: { d: '2026-12-29T13:30:00+00:00' } }))[0].x.cardNote,
    'Kicked off. These numbers do not use the live match.', 'a match in play is not marked as kicked off');
  for (const st of ['FT', 'AET', 'PEN', 'PST', 'CANC', 'ABD', 'AWD', 'WO']) assert.deepEqual(await click(st), [], `a match card is offered for a match that is ${st}`);
  assert.equal((await click('1H'))[1], 'new', 'a match in play lost its card');
}

/* ---- a marked name on a card ---------------------------------------------
 * A mark makes a name longer. A combo is priced on every leg, so every
 * player named on the week ahead card is named whole, mark and all: smaller, or on two lines,
 * and never cut. */
{
  const draw = async (card, spec) => {
    glyph = (font) => Number(/(\d+)px/.exec(font || '')[1]) * 0.58;
    const text = [], at = [], box = makeSandbox(text, at);
    await box.PLDShare[card](spec);
    for (const r of at) assert.ok(r.x1 <= 1080, `${card}: "${r.t}" runs off the card`);
    glyph = () => 11;
    return at;
  };
  const strong = (names) => ({ rows: Array.from({ length: 6 }, () => ({ code: 'PL', home: 'A', away: 'B', homeName: 'A Town', awayName: 'B Town', exp: 4, o35: 0.5, when: 'Tue', picks: names.map((name, i) => ({ name, prob: 0.4 - i / 50 })) })) });
  const LISTS = [['M. Crooks (DOUBT)', 'E. Ampadu (DOUBT)', 'S. Longstaff'],
    ['B. Norton-Cuffy (DOUBT)', 'José María Andrés Baixauli (DOUBT)', 'L. Gourna-Douath (DOUBT)'],
    ['José María Andrés Baixauli (DOUBT)', 'José María Andrés Baixauli (DOUBT)', 'José María Andrés Baixauli (DOUBT)']];
  for (const list of LISTS) for (const [card, spec, left, right] of [['strongestCard', strong, 64, 1016]]) {
    const unique = list.map((n, i) => (new Set(list).size === 1 ? n.replace('Andrés', ['Andrés', 'Andrea', 'Andreu'][i]) : n));
    const at = (await draw(card, spec(unique))).filter((r) => r.x0 === left && r.y > 330);
    const text = at.map((r) => r.t).join(' ');
    for (const n of unique) assert.ok(text.includes(n), `${card} drops ${n}: ${text}`);
    assert.ok(!/…/.test(text), `${card} cuts a name: ${text}`);
    for (const r of at) {
      assert.ok(r.x1 <= right + 1, `${card}: "${r.t}" runs off the row`);
      if (/[A-Z]\. |José/.test(r.t)) assert.ok(Number(/(\d+)px/.exec(r.f)[1]) >= 15, `${card}: a name at ${r.f}`);
    }
  }
}

/* ---- the matchday card ---------------------------------------------------
 * One date: time, teams, expected cards, expected corners, in the order on
 * screen. A number on the wrong row still looks right, so each row's teams,
 * cards and corners are read off the same row of the picture. */
{
  assert.equal(typeof S.matchdaySpec, 'function', 'matchdaySpec is not a function');
  assert.equal(typeof S.matchdayCard, 'function', 'matchdayCard is not a function');
  const require = createRequire(import.meta.url);
  const Core = require('../assets/corners.js'), Views = require('../assets/cornersviews.js'), PC = require('../assets/core.js');
  const size = (font) => Number((/(\d+)px/.exec(font || '') || [0, 20])[1]);
  const SITE = 'flagandcard.netlify.app', NONE = '\u2013';
  const META = { key: '2026-12-29', sort: 'cards', resultsTo: '2026-12-28', madeAt: '2026-12-29T14:05:00Z' };

  const draw = async (rows, over) => {
    glyph = (font) => size(font) * 0.58;
    const text = [], at = [], sizes = [], box = makeSandbox(text, at), make = box.document.createElement;
    box.document.createElement = () => {
      const cv = make();
      cv.toBlob = (cb) => { sizes.push([cv.width, cv.height]); cb({ __blob: true }); };
      return cv;
    };
    const spec = box.PLDShare.matchdaySpec(rows, { ...META, total: rows.length, ...over });
    assert.ok((await box.PLDShare.matchdayCard(spec)).__blob, 'the matchday card did not produce a blob');
    glyph = () => 11;
    assert.deepEqual(sizes, [[1080, 1350]], 'the matchday card is not 1080 by 1350');
    for (const need of ['18+ · begambleaware.org', SITE, 'CARDS', 'CORNERS', 'Tuesday 29 December 2026',
      spec.meta.results ? 'Made 29 Dec 2026, 14:05 UK time' : `Results to ${Number(({ ...META, ...over }).resultsTo.slice(8))} Dec 2026 · made 29 Dec 2026, 14:05 UK time`, ...(spec.meta.results ? [spec.meta.results] : []), 'Research estimates, not a guarantee.', 'Expected totals · UK time']) {
      assert.ok(text.map((t) => t.replace(/^(\w+day),/, '$1')).includes(need), `the matchday card never drew ${JSON.stringify(need)} whole: ${text.join(' | ')}`);
    }
    for (const r of at) assert.ok(r.x0 >= 0 && r.x1 <= 1080, `"${r.t}" runs off the matchday card (${r.x0} to ${r.x1})`);
    at.forEach((a, i) => at.slice(i + 1).forEach((b) => {
      const clash = a.x0 < b.x1 && b.x0 < a.x1 && a.y - size(a.f) * 0.7 < b.y && b.y - size(b.f) * 0.7 < a.y;
      assert.ok(!clash, `"${a.t}" and "${b.t}" overlap on the matchday card`);
    }));
    assert.ok(!text.some((t) => /ACCA|BUILDER|—|undefined|null|NaN/i.test(t)), `a stray value on the matchday card: ${text.join(' | ')}`);
    /* The picture as a table: whatever stands nearest each pair of teams, under
       the heading it is under. One to three matches get a block each, with its
       own headings under the teams, and a lone match has its teams on two lines. */
    const mid = (r) => (r.x0 + r.x1) / 2, quiet = rows.length < 4;
    const teams = at.filter((r) => / v( |$)/.test(r.t)).map((r) => {
      const rest = / v$/.test(r.t) ? at.find((q) => q.x0 === r.x0 && q.y > r.y) : null;
      return { ...r, t: rest ? `${r.t} ${rest.t}` : r.t, y: rest ? rest.y : r.y, top: r.y };
    });
    const step = teams[1] ? teams[1].y - teams[0].y : 200, floor = 1190;
    const table = teams.map((t, i) => {
      const band = quiet ? at.filter((r) => r.y > t.y && r.y < (teams[i + 1] ? teams[i + 1].top : floor))
        : at.filter((r) => r.y !== t.y && r.y > t.y - step * 0.4 && r.y < t.y + step * 0.6);
      const under = (h) => {
        const head = (quiet ? band : at).filter((r) => r.t === h);
        assert.equal(head.length, 1, `${head.length} ${h} headings for ${t.t}`);
        return band.filter((r) => r !== head[0] && r.x0 !== t.x0 && Math.abs(mid(r) - mid(head[0])) < 30 && (!quiet || r.y > head[0].y)).map((r) => r.t).join(' ');
      };
      return { teams: t.t, cards: under('CARDS'), corners: under('CORNERS'),
        when: band.filter((r) => r.x0 === t.x0).slice(0, quiet ? 1 : 9).map((r) => r.t).join(' ') };
    });
    if (quiet) { // Large type, down to the foot of the card, and evenly spaced.
      const nums = at.filter((r) => /^(\d+\.\d|\u2013)$/.test(r.t));
      assert.equal(nums.length, rows.length * 2);
      nums.forEach((r) => assert.ok(size(r.f) >= [0, 200, 120, 80][rows.length], `${rows.length} matches: a number at ${size(r.f)}px leaves the card empty`));
      teams.forEach((r) => assert.ok(size(r.f) >= 30, `${rows.length} matches: teams at ${size(r.f)}px`));
      const last = Math.max(...nums.map((r) => r.y));
      assert.ok(last > 900 - spec.notes.length * 30 && last < floor, `${rows.length} matches: the last number is at ${last}, so the card is empty below it`);
      const gaps = teams.slice(1).map((t, i) => t.top - teams[i].top);
      gaps.forEach((g) => assert.ok(Math.abs(g - gaps[0]) < 2, 'the matches are not evenly spaced'));
    }
    return { spec, text, table, all: text.join('\n') };
  };

  const page0 = readFileSync(join(root, 'today.html'), 'utf8');
  const many = (n) => Array.from({ length: n }, (_, i) => ({ time: `${12 + (i % 9)}:0${i % 6}`, tag: ['PL', 'LL', 'SA'][i % 3], home: `Home ${i}`, away: `Away ${i}`, cards: 6.04 - i / 7, corners: 8.03 + i / 6 }));
  const wants = (rows) => rows.slice(0, 10).map((r) => ({ teams: `${r.home} v ${r.away}`, cards: r.cards.toFixed(1), corners: Views.one(r.corners) }));
  const seen = (card) => card.table.map(({ teams, cards, corners }) => ({ teams, cards, corners }));

  for (const n of [1, 2, 3, 4, 5, 9, 10, 11, 22, 30]) {
    const rows = many(n), card = await draw(rows);
    assert.deepEqual(seen(card), wants(rows), `${n} matches: a row does not carry its own numbers`);
    card.table.forEach((r, i) => assert.ok(r.when.startsWith(rows[i].time) && r.when.includes({ PL: 'Premier League', LL: 'La Liga', SA: 'Serie A' }[rows[i].tag]), `row ${i}: ${r.when}`));
    assert.deepEqual(card.text.filter((t) => /\d+ of \d+/.test(t)), n > 10 ? [`10 of ${n} matches`] : [], `${n} matches: the count is wrong`);
    assert.ok(!/not tested|dash|Finished|Kicked/.test(card.all), 'a note about something that is not on the card');
  }
  assert.ok((await draw(many(3))).text.includes('Ranked by expected cards'), 'the card does not name the cards order');
  const byCorners = await draw(many(3), { sort: 'corners' });
  assert.ok(byCorners.text.includes('Ranked by expected corners') && !byCorners.text.includes('Ranked by expected cards'), 'the card does not name the corners order');

  { // The longest names, every note at once, on a full card.
    const rows = many(22).map((r) => ({ ...r, home: 'West Bromwich Albion', away: 'Wolverhampton Wanderers' }));
    Object.assign(rows[0], { tag: 'EFLC', corners: null, time: 'TBC' });
    Object.assign(rows[1], { state: 'finished' });
    Object.assign(rows[2], { state: 'live' });
    Object.assign(rows[3], { corners: null });
    const { table, text } = await draw(rows);
    assert.deepEqual([table[0].cards, table[0].corners], ['6.0', NONE]);
    assert.match(table[0].when, /^TBC.*Championship/);
    /* The page prices a finished match with today's ratings. No row that says
       Finished may carry that number, even if a page sends it. */
    assert.deepEqual([table[1].cards, table[1].corners], [NONE, Views.one(rows[1].corners)], 'a finished match shows a card number');
    assert.match(table[1].when, /Finished/); assert.match(table[2].when, /Kicked off/);
    assert.deepEqual([table[2].cards, table[3].corners], [rows[2].cards.toFixed(1), NONE]);
    for (const t of table) assert.equal(t.teams, 'West Bromwich Albion v Wolverhampton Wanderers', 'a team name is cut');
    for (const need of ['Championship corners: not tested', 'Finished matches: no card number. Order uses today\u2019s ratings.',
      'A dash under corners means there is no number for that match.', 'Kicked off: these numbers do not use the live match.', '10 of 22 matches']) assert.ok(text.includes(need), `missing: ${need}`);
  }
  for (const n of [1, 2, 3]) { // The longest names and every note, on a quiet day.
    const rows = many(n).map((r) => ({ ...r, home: 'West Bromwich Albion', away: 'Wolverhampton Wanderers' }));
    Object.assign(rows[0], { tag: 'EFLC', corners: null, state: 'finished', time: 'TBC' });
    if (rows[1]) Object.assign(rows[1], { state: 'live' });
    if (rows[2]) Object.assign(rows[2], { corners: null });
    const { table, text } = await draw(rows);
    assert.deepEqual([table[0].cards, table[0].corners], [NONE, NONE]);
    for (const t of table) assert.equal(t.teams, 'West Bromwich Albion v Wolverhampton Wanderers', 'a team name is cut');
    assert.ok(text.includes('Championship corners: not tested') && text.some((t) => /^TBC.*Championship.*Finished$/.test(t)));
    if (n > 1) assert.ok(text.includes('Kicked off: these numbers do not use the live match.') && /Kicked off$/.test(table[1].when));
  }
  { // Sorted by corners, the order owes nothing to today's card ratings.
    const rows = many(3); rows[1].state = 'finished';
    assert.ok((await draw(rows, { sort: 'corners' })).text.includes('Finished matches: no card number.'));
  }
  { // In corners order a dash is out of the order, and the card says where it is.
    const LAST = 'Matches with no corner number come last.';
    for (const n of [2, 3, 8, 22]) {
      const rows = many(n); rows[1].corners = null;
      assert.ok((await draw(rows, { sort: 'corners' })).text.includes(LAST), `${n} matches: nothing says why the dash is last`);
      assert.ok(!(await draw(rows)).text.includes(LAST), 'a corners note on a card in card order');
      assert.ok(!(await draw(many(n), { sort: 'corners' })).text.includes(LAST), 'a note about dashes with none showing');
    }
    assert.ok(page0.includes(LAST), 'Today says it another way');
  }
  { // Championship corners are not tested, whatever a page sends.
    const rows = many(3); Object.assign(rows[0], { tag: 'EFLC', corners: 10.4 });
    const card = await draw(rows);
    assert.equal(card.table[0].corners, NONE, 'a Championship match has a corner number');
    assert.ok(card.text.includes('Championship corners: not tested') && !card.all.includes('10.4'));
  }
  { // A note is about the ten rows drawn, not the ones left off.
    const rows = many(12); Object.assign(rows[11], { tag: 'EFLC', corners: null, state: 'live' });
    assert.ok(!/not tested|Kicked/.test((await draw(rows)).all), 'a note about a match that is not on the card');
  }

  /* today.html, run: the rows on screen and the rows on the card, together. */
  const page = readFileSync(join(root, 'today.html'), 'utf8') + readFileSync(join(root, 'assets', 'pricing.js'), 'utf8');
  const fn = (name) => {
    const at = page.indexOf(`function ${name}(`);
    assert.ok(at >= 0, `today.html has no ${name}()`);
    for (let i = page.indexOf('{', at), depth = 0; i < page.length; i++) {
      if (page[i] === '{') depth++;
      else if (page[i] === '}' && --depth === 0) return page.slice(at, i + 1);
    }
  };
  const KEY = '2026-12-29', NOW = Date.parse('2026-12-29T14:05:00Z');
  const press = async ({ sort = 'cards', cc = true, old = false, edit = () => {} } = {}) => {
    const got = {}, league = (code, last) => ({ code, name: code, fixtures: [], clubBy: { A1: { name: `${code} First` } }, corners: { code, tested: code !== 'EFLC', played: [['2026-08-20', 'X', 'Y', 5, 5], [last, 'X', 'Y', 5, 5]] } });
    const Ls = { PL: league('PL', '2026-12-27'), SA: league('SA', '2026-12-28'), EFLC: league('EFLC', '2026-12-26') };
    /* Cards fall as the number rises; corners do not follow them. */
    const rows = [['PL', 9.1], ['EFLC', null], ['SA', 12.26], ['PL', 7.7], ['SA', null], ['EFLC', null], ['PL', 10.4], ['SA', 8.8], ['PL', 11.3], ['SA', 9.9], ['PL', 10.9], ['SA', 7.2]]
      .map(([code, c], i) => ({ L: Ls[code], c, fx: { id: i + 1, h: i ? `H${i}` : 'A1', a: `W${i}`, st: 'NS', d: `${KEY}T${15 + (i % 6)}:30:00+00:00` }, m: { expected: 6.3 - i * 0.31 }, home: {}, away: {} }));
    edit(rows, Ls);
    for (const r of rows) r.L.fixtures.push(r.fx);
    const share = { ukTime: S.ukTime, slug: S.slug, ...(old ? {} : { resultsMeta: S.resultsMeta }), download() {}, matchdaySpec: (...a) => (got.args = a, S.matchdaySpec(...a)), matchdayCard: async (x) => { got.spec = x; } };
    const box = { S: share, C: PC, PLDCore: PC, CC: cc ? Core : null, CV: Views, window: { CornersCore: Core }, DAYS: { [KEY]: rows, '2026-12-30': [] }, LEAGUES: Object.values(Ls), SORT: sort, console,
      $: (q) => assert.fail(`shareDay reads ${q}`), CORNER_CACHE: {}, building: (_b, p, f) => { got.file = f; got.p = p; },
      candidates: (p) => [{ name: `Man ${p.fx.id}`, prob: 0.4 }], cornersOf: (p) => (cc && p.c != null ? { exp: { total: p.c } } : null),
      Date: class extends Date { constructor(...a) { if (a.length) super(...a); else super(NOW); } static now() { return NOW; } } };
    vm.runInNewContext(`${['sortKey', 'rowsFor', 'calledOff', 'playable', 'leaguesOn', 'fmtDay', 'dayKey', 'clubName', 'kickedOff', 'dayOrder', 'dayRow', 'dayShares', 'resultsTo', 'resultsFor', 'dayCardFor', 'shareDay'].map(fn).join('\n')}
      shareDay('${KEY}', {}); order = rowsFor('${KEY}').map(function (p) { return p; });`, box);
    await got.p;
    got.screen = box.order;
    return got;
  };
  const expects = (list) => list.map((p) => ({ home: p.L.clubBy[p.fx.h]?.name || p.fx.h, away: p.fx.a, tag: p.L.code, cards: p.m.expected, corners: p.c }));
  const plain = (rows) => rows.map(({ home, away, tag, cards, corners }) => ({ home, away, tag, cards, corners }));
  for (const sort of ['cards', 'corners']) {
    const g = await press({ sort });
    assert.deepEqual(plain(g.args[0]), expects(g.screen), `sorted by ${sort}, the card is not the list on screen`);
    assert.equal(g.args[1].sort, sort); assert.equal(g.args[1].total, 12); assert.equal(g.args[1].key, KEY);
    /* Until 1 January 2027 the card gave all three the oldest of their dates. */
    assert.equal(g.spec.meta.results, 'Results: Premier League to 27 Dec, Championship to 26 Dec, Serie A to 28 Dec.', 'the card says it has results that one of its leagues has not'); assert.equal(Date.parse(g.args[1].madeAt), NOW);
    assert.equal(g.file, `flag-and-card-${KEY}.png`);
    const drawnRows = seen(await draw(g.args[0], g.args[1]));
    assert.deepEqual(drawnRows, g.screen.slice(0, 10).map((p) => ({ teams: `${p.L.clubBy[p.fx.h]?.name || p.fx.h} v ${p.fx.a}`, cards: p.m.expected.toFixed(1), corners: p.c == null ? NONE : Views.one(p.c) })));
  }
  /* Beside a share.js from before that, the oldest: nobody's results are overstated. */
  assert.equal((await press({ old: true })).args[1].resultsTo, '2026-12-26');
  assert.notDeepEqual((await press({ sort: 'corners' })).screen.map((p) => p.fx.id), (await press()).screen.map((p) => p.fx.id), 'the two orders are the same, so this proves nothing');
  /* No corner number on the date: the page puts it in card order and says so. */
  assert.equal((await press({ sort: 'corners', edit: (rows) => rows.forEach((r) => { r.c = null; }) })).args[1].sort, 'cards', 'a date in card order is called corners order');
  assert.equal((await press({ sort: 'corners', cc: false })).args[1].sort, 'cards');
  { // Called off: not on the card and not in the count.
    const g = await press({ edit: (rows) => { rows[0].fx.st = 'PST'; rows[3].fx.st = 'CANC'; rows[5].fx.st = 'ABD'; } });
    assert.equal(g.args[1].total, 9); assert.equal(g.args[0].length, 9);
    assert.ok(!g.args[0].some((r) => ['PL First', 'H3', 'H5'].includes(r.home)), 'a called-off match is on the card');
    assert.equal((await press({ edit: (rows) => rows.forEach((r) => { r.fx.st = 'PST'; }) })).p, undefined, 'a card of a day with nothing on');
  }
  { // Finished and in play.
    const g = await press({ edit: (rows) => { rows[0].fx.st = 'FT'; rows[1].fx.st = 'PEN'; rows[2].fx.st = '1H'; rows[2].fx.d = `${KEY}T13:30:00+00:00`; rows[3].fx.d = `${KEY}T12:00:00+00:00`; } });
    assert.deepEqual([...g.args[0].slice(0, 5).map((r) => [r.cards, r.state].join())], [',finished', ',finished', `${6.3 - 2 * 0.31},live`, `${6.3 - 3 * 0.31},live`, `${6.3 - 4 * 0.31},`]);
    assert.equal(g.args[0][0].corners, 9.1, 'a finished match loses the corner number its row shows');
  }
  { // UK time on any device, and never a placeholder.
    const zone = process.env.TZ;
    for (const tz of ['Pacific/Auckland', 'America/Los_Angeles']) {
      process.env.TZ = tz;
      assert.equal((await press()).args[0][0].time, '15:30', tz);
      assert.equal((await press({ edit: (rows) => { rows[0].fx.d = '2026-07-04T15:30:00+00:00'; } })).args[0][0].time, '16:30', tz);
    }
    if (zone == null) delete process.env.TZ; else process.env.TZ = zone;
    const tbc = (await press({ edit: (rows, Ls) => {
      const d = `${KEY}T15:00:00+00:00`;
      for (const r of rows) if (r.L.code === 'PL') { r.fx.d = d; r.fx.r = 19; }
      for (const r of [30, 31, 32]) Ls.PL.fixtures.push({ id: 900 + r, r, d: '2027-05-01T15:00:00+00:00', h: 'Q', a: 'R', st: 'NS' });
    } })).args[0];
    assert.ok(tbc.some((r) => r.tag === 'PL') && tbc.every((r) => (r.time === 'TBC') === (r.tag === 'PL')), `an unconfirmed time is shown: ${tbc.map((r) => r.tag + r.time)}`);
  }
  { // Nothing to print but dashes: no card, and no button for one.
    const over = (rows) => rows.forEach((r) => { r.fx.st = 'FT'; r.c = null; });
    assert.equal((await press({ edit: over })).p, undefined, 'a card of nothing but dashes');
    assert.ok((await press({ edit: (rows) => { over(rows); rows[4].c = 9; } })).args, 'one corner number is enough for a card');
    assert.ok((await press({ edit: (rows) => { over(rows); rows[4].fx.st = 'NS'; } })).args, 'one card number is enough for a card');
    assert.match(fn('renderOne'), /\$\('#shareBtn'\)\.hidden = !S \|\| !dayShares\(rows\);/, 'Today offers a card of nothing but dashes');
    assert.match(fn('dayGroupHTML'), /\(S && dayShares\(rows\) \? '<button class="btn" type="button" data-share=/, 'the calendar offers a card of nothing but dashes');
  }
  { // The same button twice: one card, and its own label afterwards.
    const btn = { textContent: 'Share', disabled: false }, jobs = [], saved = [];
    const box = { S: { download: (_b, f) => saved.push(f) }, console };
    vm.runInNewContext(fn('building'), box);
    const job = () => { let end; const p = new Promise((res) => { end = res; }); jobs.push(end); return p; };
    box.building(btn, job(), 'a.png');
    btn.disabled = false; // what a change of date does
    box.building(btn, job(), 'b.png');
    jobs.forEach((end) => end({})); await new Promise((res) => setTimeout(res, 5));
    assert.deepEqual([btn.textContent, btn.disabled, saved.join()], ['Share', false, 'a.png'], 'a second click while a card is building');
    box.building(btn, Promise.resolve({}), 'c.png'); await new Promise((res) => setTimeout(res, 5));
    assert.deepEqual([btn.textContent, saved.join()], ['Share', 'a.png,c.png'], 'the button does not work again');
  }
}

/* ---- the league cheat sheets ----------------------------------------------
 * One 1080 by 1920 picture for a league's next round. The numbers are worth
 * nothing on the wrong match, so the picture is read back as a table.
 */
{
  const { default: vm } = await import('node:vm');
  await import('../assets/corners.js');
  await import('../assets/cornersviews.js');
  const Core = globalThis.CornersCore, Views = globalThis.CornersViews, PC = globalThis.PLDCore;
  const size = (font) => Number((/(\d+)px/.exec(font || '') || [0, 20])[1]);
  const NONE = '\u2013', page = readFileSync(join(root, 'today.html'), 'utf8');
  const fn = (name) => {
    const at = page.indexOf(`function ${name}(`);
    assert.ok(at >= 0, `today.html has no ${name}()`);
    for (let i = page.indexOf('{', at), depth = 0; i < page.length; i++) {
      if (page[i] === '{') depth++;
      else if (page[i] === '}' && --depth === 0) return page.slice(at, i + 1);
    }
  };
  /* A league of 2n clubs, each with its own corner counts, and a round of n. */
  const NOW = '2026-12-29T14:05:00Z';
  const league = (n, long) => {
    const code = (i) => String.fromCharCode(65 + Math.floor(i / 5)) + 'C' + (i % 5), CLUBS = [], fixtures = [], fxstats = {};
    for (let i = 0; i < 20; i++) CLUBS.push({ short: code(i), name: long ? `Wolverhampton Wanderers ${i}` : `Club ${code(i)}`, img: `https://x.test/${i}.png` });
    let id = 0;
    for (let r = 1; r <= 12; r++) for (let i = 0; i < 10; i++) {
      const h = (i * 2 + r) % 20, a = (i * 2 + r + 1 + 2 * (r % 9)) % 20;
      if (h === a) continue;
      fixtures.push({ id: ++id, r, h: code(h), a: code(a), st: 'FT', d: `2026-${String(8 + Math.floor(r / 4)).padStart(2, '0')}-${10 + r}T15:00:00+00:00` });
      fxstats[id] = { [code(h)]: { corners: 3 + (h * 7) % 6 + (h === 5 ? 6 : 0) }, [code(a)]: { corners: 2 + (a * 3) % 7 } };
    }
    for (let i = 0; i < n; i++) fixtures.push({ id: 900 + i, r: 20, h: code(i), a: code(10 + i), st: 'NS', d: `2027-01-0${2 + (i % 3)}T${12 + i}:30:00+00:00`, ref: i % 3 ? `Official ${code(i)}` : null });
    return { CLUBS, fixtures, fxstats };
  };
  const draw = async ({ n = 10, code = 'PL', long = false, edit = () => {}, ctx = {} } = {}) => {
    glyph = (font) => size(font) * 0.56;
    const text = [], at = [], sizes = [], box = makeSandbox(text, at), make = box.document.createElement;
    box.document.createElement = () => { const cv = make(); cv.toBlob = (cb) => { sizes.push([cv.width, cv.height]); cb({ __blob: true }); }; return cv; };
    const data = league(n, long), L = Core.league(code, data, NOW), card = Core.shareCard(L, NOW), byId = {};
    data.fixtures.slice(-n).forEach((f, i) => { byId[f.id] = { cards: 3 + ((i * 7) % 10) * 0.33, time: f.d.slice(11, 16), state: null, referee: f.ref }; });
    edit(byId, card, L);
    const spec = box.PLDShare.cheatSheetSpec(L, card, byId, { roundWord: 'Gameweek', total: 10, resultsTo: '2026-12-28', madeAt: NOW, ...ctx });
    assert.ok((await box.PLDShare.cheatSheetCard(spec)).__blob, 'the cheat sheet did not produce a blob');
    glyph = () => 11;
    assert.deepEqual(sizes, [[1080, 1920]], 'the cheat sheet is not 1080 by 1920');
    for (const need of ['18+ · begambleaware.org', 'flagandcard.netlify.app', 'CARDS', 'CORNERS', `${L.name} round`,
      'Results to 28 Dec 2026 · made 29 Dec 2026, 14:05 UK time', 'Research estimates, not a guarantee.', 'MOST WON', 'MOST CONCEDED']) {
      assert.ok(text.includes(need), `the cheat sheet never drew ${JSON.stringify(need)} whole: ${text.join(' | ')}`);
    }
    for (const r of at) {
      assert.ok(r.x0 >= 0 && r.x1 <= 1080 && r.y <= 1900, `"${r.t}" runs off the cheat sheet`);
      assert.ok(size(r.f) >= 20 || /^[A-Z0-9]{3}$/.test(r.t), `"${r.t}" is ${size(r.f)}px, too small to read on a phone`);
    }
    at.forEach((a, i) => at.slice(i + 1).forEach((b) => assert.ok(!(a.x0 < b.x1 && b.x0 < a.x1 && a.y - size(a.f) * 0.7 < b.y && b.y - size(b.f) * 0.7 < a.y),
      `"${a.t}" and "${b.t}" overlap on the cheat sheet`)));
    assert.ok(!text.some((t) => /undefined|null|NaN|—|\bacca\b|\bbest\b|\btip|angles/i.test(t)), `a stray value on the cheat sheet: ${text.join(' | ')}`);
    /* Each match: from its home side's name to the foot of its referee line. */
    const refs = at.filter((r) => /Referee/.test(r.t)).sort((a, b) => a.y - b.y);
    const mid = (r) => (r.x0 + r.x1) / 2, under = (band, h) => {
      const head = at.filter((r) => r.t === h);
      assert.equal(head.length, 1, `${head.length} ${h} headings`);
      return band.filter((r) => Math.abs(mid(r) - mid(head[0])) < 30).sort((a, b) => a.y - b.y).map((r) => r.t);
    };
    const table = refs.map((ref, i) => {
      const from = i ? refs[i - 1].y : Math.max(...at.filter((r) => ['CARDS', 'CORNERS', 'WON', 'CONC.'].includes(r.t)).map((r) => r.y));
      const band = at.filter((r) => r.y > from && r.y <= ref.y && r !== ref);
      return { teams: band.filter((r) => /Club|Wolverhampton/.test(r.t)).sort((a, b) => a.y - b.y).map((r) => r.t), won: under(band, 'WON'), conceded: under(band, 'CONC.'),
        cards: under(band, 'CARDS').join(), corners: under(band, 'CORNERS').join(), line: ref.t };
    });
    return { spec, text, all: text.join('\n'), table, card, byId, L, at, data };
  };
  /* The league's own figures, counted here from the raw rows. Asking shareCard
     what it got would only prove that it agrees with itself. */
  const recount = (data) => {
    const rows = data.fixtures.filter((f) => f.st === 'FT').map((f) => ({ ...f, hc: data.fxstats[f.id][f.h].corners, ac: data.fxstats[f.id][f.a].corners }));
    const name = Object.fromEntries(data.CLUBS.map((c) => [c.short, c.name])), games = {};
    for (const f of rows) { (games[f.h] ||= []).push([f.hc, f.ac]); (games[f.a] ||= []).push([f.ac, f.hc]); }
    const mean = (code, k) => games[code].reduce((t, g) => t + g[k], 0) / games[code].length;
    const top = (k) => Object.keys(games).sort((a, b) => mean(b, k) - mean(a, k) || a.localeCompare(b)).map((c) => [name[c], mean(c, k).toFixed(1)]);
    const kinds = { 'conceding 5+ corners': (w, c) => c >= 5, 'winning 6+ corners': (w) => w >= 6, 'winning the corner count': (w, c) => w > c, 'games with 11+ corners': (w, c) => w + c >= 11, 'games with 8 or fewer': (w, c) => w + c <= 8 };
    const run = (code, kind) => { const last = [...games[code]].reverse(), stop = last.findIndex((g) => !kinds[kind](...g)); return stop < 0 ? last.length : stop; };
    const over = (line) => `${Math.round(rows.filter((f) => f.hc + f.ac > line).length / rows.length * 100)}%`;
    return { average: (rows.reduce((t, f) => t + f.hc + f.ac, 0) / rows.length).toFixed(1), games: rows.length, over, won: top(0), conceded: top(1), kinds, run, code: Object.fromEntries(data.CLUBS.map((c) => [c.name, c.short])) };
  };
  const day = (d) => new Date(d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Europe/London' });
  for (const n of [3, 5, 9, 10]) for (const code of ['PL', 'LL', 'SA']) {
    const s = await draw({ n, code });
    assert.equal(s.table.length, n, `${s.table.length} matches drawn of ${n}`);
    assert.deepEqual(s.table, s.card.fixtures.map((f) => ({
      teams: [s.L.clubs[f.fx.h].name, s.L.clubs[f.fx.a].name],
      won: [Views.one(f.home.won), Views.one(f.away.won)], conceded: [Views.one(f.home.conceded), Views.one(f.away.conceded)],
      cards: s.byId[f.fx.id].cards.toFixed(1), corners: Views.one(f.exp.total),
      line: `${day(f.fx.d)} · ${s.byId[f.fx.id].time} · ${s.byId[f.fx.id].referee ? 'Referee: ' + s.byId[f.fx.id].referee : 'Referee not named'}`
    })), `${n} matches: a row on the cheat sheet is not its match`);
    assert.equal(s.text.includes(`${n} of 10 matches`), n < 10);
    const raw = recount(s.data), find = (t) => { const hit = s.at.filter((r) => r.t === t); assert.equal(hit.length, 1, `${hit.length} of "${t}"`); return hit[0]; };
    for (const k of ['won', 'conceded']) assert.ok(raw[k][0][1] !== raw[k][1][1], `the top two for ${k} are level, so a swap would not show`);
    /* A tile is a value, its name and a line under it, from the same left edge. */
    const tiles = s.at.filter((r) => r.y > 234 && r.y < 346).reduce((o, r) => { (o[r.x0] ||= []).push(r); return o; }, {});
    assert.deepEqual(Object.keys(tiles).map(Number).sort((x, y) => x - y).map((x) => tiles[x].sort((p, q) => p.y - q.y).map((r) => r.t)), [
      [raw.average, 'Corners a game', `${raw.games} games`], [raw.over(9.5), 'Games over 9.5', `${raw.over(10.5)} over 10.5`],
      [raw.won[0][1], raw.won[0][0], 'most won a game'], [raw.conceded[0][1], raw.conceded[0][0], 'most conceded']], 'a tile is not what the results add up to');
    /* Each list as the pairs drawn on one line under its heading. */
    const few = n > 8 ? 3 : 5, foot = s.at.find((r) => r.t === 'CURRENT RUNS')?.y ?? find('Research estimates, not a guarantee.').y;
    for (const [head, key] of [['MOST WON', 'won'], ['MOST CONCEDED', 'conceded']]) {
      const h = find(head), side = s.at.filter((r) => r.y > h.y && r.y < foot && (r.x0 < 540) === (h.x0 < 540));
      const pairs = side.filter((r) => r.x0 === h.x0).sort((p, q) => p.y - q.y).map((r) => [r.t, ...side.filter((q) => q !== r && q.y === r.y).map((q) => q.t)]);
      assert.deepEqual(pairs, raw[key].slice(0, few), `${head} is not what the results add up to`);
    }
    if (n > 3) assert.ok(s.card.runs.length > 1, 'the test league has no runs, so this proves nothing');
    const drawnRuns = s.at.filter((r) => raw.kinds[r.t]).map((r) => ({ kind: r.t, line: s.at.filter((q) => q !== r && q.y === r.y).sort((p, q) => p.x0 - q.x0).map((q) => q.t) }));
    assert.equal(drawnRuns.length, Math.min(s.card.runs.length, n > 8 ? 3 : 4));
    for (const { kind, line } of drawnRuns) assert.equal(line[1], `${raw.run(raw.code[line[0]], kind)} in a row`, `${line[0]}, ${kind}: the run is not the one in the results`);
  }
  assert.ok((await draw({ n: 10, long: true })).table.every((r) => r.teams.length === 2), 'long names lose a team');
  { // In play, finished, no time, no number: the matchday card's own words.
    const s = await draw({ edit: (by) => { Object.assign(by[900], { state: 'finished', cards: 4.44 }); Object.assign(by[901], { state: 'live' }); Object.assign(by[902], { time: 'TBC' }); delete by[903]; } });
    const row = (id) => s.table[s.card.fixtures.findIndex((f) => f.fx.id === id)];
    assert.equal(row(900).cards, NONE, 'a finished match has a card number'); assert.match(row(900).line, / · Finished · /);
    assert.match(row(901).line, / · Kicked off · /); assert.ok(s.text.includes('Kicked off: these numbers do not use the live match.'));
    assert.match(row(902).line, / · TBC · Referee/); assert.equal(row(903).cards, NONE); assert.match(row(903).line, /Referee not named$/);
    assert.ok(s.text.includes('A dash under cards means there is no number for that match.'));
  }
  { // After midnight in the UK is still the day before in UTC, all summer.
    const s = await draw({ n: 3, edit: (by, card) => card.fixtures.forEach((f, i) => { f.fx.d = `2026-08-2${1 + i}T23:30:00+00:00`; }) });
    assert.ok(s.text.includes('Gameweek 20 · Sat 22 Aug to Mon 24 Aug · UK time'), `the dates are not UK dates: ${s.spec.subtitle}`);
    assert.deepEqual(s.table.map((r) => r.line.slice(0, 10)), ['Sat 22 Aug', 'Sun 23 Aug', 'Mon 24 Aug']);
    assert.match(s.spec.filename, /-2026-08-22\.png$/);
  }
  /* A referee's name, a club's name and a run come from feeds. A canvas is safe
     with any of them, so the page is where they are checked, below. */

  /* today.html: which addresses ask for a sheet. */
  const asked = (search, route = 'season') => {
    const box = { location: { search }, ROUTE: route };
    return vm.runInNewContext(`${/var SHEET_LEAGUES = [^;]+;/.exec(page)[0]}\n${fn('sheetAsked')}\nsheetAsked()`, box);
  };
  for (const [q, want] of [['?sheet=PL', 'PL'], ['?sheet=LL', 'LL'], ['?x=1&sheet=SA', 'SA'], ['?sheet=EFLC', null], ['?sheet=x', null], ['', null], ['?sheet=', null],
    ['?sheet=pl', null], ['?sheet=XX', null], ['?sheet=PLX', null], ['?sheet=toString', null], ['?sheet=constructor', null], ['?sheet=%3Cimg%20src=x%3E', null], ['?asheet=PL', null], ['?sheet=%', null]]) {
    assert.equal(asked(q), want, `${q || 'no query'} asks for ${asked(q)}`);
  }
  assert.equal(asked('?sheet=PL', 'home'), null, 'a sheet opens on a page that has no way back to it');
  assert.ok(!/innerHTML/.test(['sheetOpen', 'sheetSay', 'sheetFill', 'sheetFresh', 'sheetDay', 'sheetDraw', 'sheetSpec', 'sheetClosed', 'sheetClose', 'sheetShow', 'sheetSend', 'sendPicture'].map(fn).join('')), 'the preview writes HTML');

  /* Its states, run. */
  const run = ({ lose = [], share = {}, noCorners = false, due = 10, now = NOW, fail = false, edit = () => {} } = {}) => {
    const data = league(due), L = { code: 'PL', name: 'Premier League', fixtures: data.fixtures, clubBy: Object.fromEntries(data.CLUBS.map((c) => [c.short, c])), corners: noCorners ? null : Core.league('PL', data, now) };
    edit(L); if (!noCorners) L.corners = Core.league('PL', { ...data, fixtures: L.fixtures }, now);
    const said = [], SHEET = { code: 'PL', turn: 1 }, S2 = { ukTime: S.ukTime, refDisplay: S.refDisplay, slug: S.slug, leagueRoundSpec: (ctx) => { said.ctx = ctx; return S.leagueRoundSpec({ ...ctx, now: new Date(now) }); },
      cheatSheetCard: async () => { if (fail) throw new Error('no canvas'); return { size: 1 }; }, ...share };
    for (const k of lose) delete S2[k];
    const box = { SHEET, LEAGUES: [L], S: lose.includes('S') ? undefined : S2, C: PC, CC: Core, console: { error() {} }, window: { console: { error() {} } }, SHARE_META: { PL: { roundWord: 'Gameweek' } }, sheetSay: (t, again) => said.push([t, !!again]),
      sheetShow: (b, spec) => { said.blob = b; said.spec = spec; }, paletteFor: () => ({}), pricedFor: (id) => { const fx = L.fixtures.find((f) => f.id === id); return { L, fx, m: { expected: id / 200 } }; },
      cornersOf: (p) => Core.priceIn(L.corners, p.fx, null), price: () => assert.fail('priced twice'),
      Date: class extends Date { constructor(...a) { if (a.length) super(...a); else super(now); } static now() { return Date.parse(now); } } };
    vm.runInNewContext(`${['clubName', 'sheetDay', 'kickedOff', 'unconfirmed', 'dayRow', 'resultsTo', 'sheetSpec', 'sheetDraw'].map(fn).join('\n')}`, box);
    said.done = box.sheetDraw(L); said.sheet = SHEET;
    return said;
  };
  const NO_ROUND = 'No round to share yet';
  { const g = run(); await g.done; assert.ok(g.blob, 'no picture for a round that is due'); assert.equal(g.spec.rows.length, 10);
    assert.equal(g.spec.count, null); assert.equal(g.spec.meta.resultsTo, g.ctx.corners.played.at(-1)[0]);
    const all = league(10), code = (name) => all.CLUBS.find((c) => c.name === name).short, seenRefs = new Set();
    for (const r of g.spec.rows) {
      const f = all.fixtures.find((x) => x.id >= 900 && x.h === code(r.home.name) && x.a === code(r.away.name));
      assert.equal(r.cards, (f.id / 200).toFixed(1), 'the card number is not the one Today shows');
      assert.equal(r.corners, Views.one(Core.priceIn(g.ctx.corners, f, null).exp.total), 'the corner number is not the one Today shows');
      assert.ok(r.line.endsWith(f.ref ? `Referee: ${f.ref}` : 'Referee not named'), 'a match has another match\'s referee'); seenRefs.add(r.line.split('Referee')[1]);
    }
    assert.ok(seenRefs.size > 5, 'the test round has one referee, so this proves nothing'); }
  for (const [why, o] of [['two matches are not a round', { due: 2 }], ['nothing due', { due: 0 }],
    ['every match called off', { edit: (L) => { L.fixtures.filter((f) => f.id >= 900).forEach((f) => { f.st = 'PST'; }); } }]]) {
    const g = run(o); await g.done; assert.equal(g[0]?.[0], NO_ROUND, why); assert.ok(!g.blob, why);
  }
  { // Four matches in four days, two each from two rounds, are not a round.
    const g = run({ due: 4, edit: (L) => { L.fixtures.filter((f) => f.id > 901).forEach((f) => { f.r = 19; }); } });
    await g.done; assert.equal(g[0]?.[0], NO_ROUND, 'two part rounds are drawn as one'); assert.ok(!g.blob);
  }
  for (const keep of [0, 2]) { // Too early in the season for corners: the cards, and it says so.
    const g = run({ edit: (L) => { L.fixtures = L.fixtures.filter((f) => f.id >= 900 || f.r <= keep); } });
    await g.done; assert.ok(g.blob, `${keep} rounds played: no card`); assert.equal(g.spec.corners, false); assert.equal(g.spec.rows.length, 10);
    assert.ok(g.spec.notes.includes('Premier League corners: not enough games yet'), g.spec.notes.join());
  }
  { // Three due, but one club has no games yet, so corners for only two.
    const g = run({ due: 3, edit: (L) => { const h = L.fixtures.find((f) => f.id === 900).h; L.fixtures = L.fixtures.filter((f) => f.id >= 900 || (f.h !== h && f.a !== h)); } });
    await g.done; assert.ok(g.blob); assert.equal(g.spec.corners, false); assert.equal(g.spec.rows.length, 3, 'a match is missing');
  }
  { // An open sheet is drawn again once a match on it has started, or at midnight.
    const g = run(); await g.done;
    const fresh = (now, over = {}) => {
      const did = [], box = { SHEET: { ...g.sheet, busy: 0, missed: false, blob: {}, ...over }, document: { visibilityState: over.state || 'visible', activeElement: null }, sheetFill: () => did.push('fill'), sheetSay: () => {},
        $: () => ({ hidden: false, focus() {}, contains: () => false, removeAttribute() {} }), Date: class extends Date { constructor(...a) { if (a.length) super(...a); else super(now); } static now() { return Date.parse(now); } } };
      vm.runInNewContext(`${fn('sheetDay')}\n${fn('sheetFresh')}\nsheetFresh()`, box);
      return { drew: did.length, box };
    };
    assert.equal(fresh('2026-12-29T23:00:00Z').drew, 0, 'drawn again with nothing changed');
    assert.equal(fresh('2026-12-30T00:01:00Z').drew, 1, 'still up the next day');
    assert.equal(fresh('2027-01-02T12:29:00Z', { day: '2027-01-02' }).drew, 0, 'the round has not started');
    assert.equal(fresh('2027-01-02T12:30:00Z', { day: '2027-01-02' }).drew, 1, 'still up after the first kick-off');
    assert.equal(fresh('2026-07-01T23:01:00Z', { day: '2026-07-01' }).drew, 1, 'the day is not the UK day'); assert.equal(fresh('2026-07-01T22:59:00Z', { day: '2026-07-01' }).drew, 0);
    assert.equal(fresh('2026-12-30T00:01:00Z', { state: 'hidden' }).drew, 0); assert.equal(fresh('2026-12-30T00:01:00Z', { code: null }).drew, 0, 'a closed sheet is drawn');
    assert.equal(fresh('2026-12-30T00:01:00Z').box.SHEET.blob, null, 'the old picture can still be sent');
    const tap = fresh('2026-12-30T00:01:00Z', { busy: 1 }); assert.equal(tap.drew, 0, 'drawn again inside a Share tap'); assert.equal(tap.box.SHEET.missed, true, 'and forgotten afterwards');
  }
  { // Sharing: sent straight from the tap, and only then looked at again.
    const order = [], box = { SHEET: { code: 'PL', blob: {}, name: 'a.png', busy: 0, missed: false }, window: {}, navigator: { userAgent: '' }, sheetSay() {}, sheetFresh: () => order.push('fresh'),
      S: { download: () => { order.push('send'); box.SHEET.missed = true; return Promise.resolve('share'); } } };
    vm.runInNewContext(`${fn('sendPicture')}\n${fn('sheetSend')}`, box); box.sheetSend(true);
    assert.deepEqual(order, ['send'], 'the picture is not sent inside the tap'); assert.equal(box.SHEET.busy, 1);
    await new Promise((res) => setTimeout(res, 5)); assert.deepEqual(order, ['send', 'fresh']); assert.equal(box.SHEET.busy, 0); assert.equal(box.SHEET.missed, false);
  }
  for (const [why, late, shows] of [['open', () => {}, true], ['closed', (sheet) => { sheet.code = null; }, false], ['drawn again since', (sheet) => { sheet.turn++; }, false]]) {
    const el = {}, box = { SHEET: { code: 'PL', turn: 1, blob: null }, sheetSay() {}, $: (q) => (el[q] ||= { hidden: true }), FileReader: function () { this.readAsDataURL = () => { late(box.SHEET); this.result = 'data:x'; this.onload(); }; } };
    vm.runInNewContext(fn('sheetShow'), box);
    await box.sheetShow({}, { title: 't', subtitle: 's', rows: [], filename: 'f' }, 1);
    assert.equal(!!el['#csImg']?.src, shows, `${why}: the picture`); assert.equal(!!box.SHEET.blob, shows, `${why}: the file`);
  }
  assert.match(page, /html:has\(\.cs-dlg\[open\]\)\{overflow:hidden\}/, 'the page scrolls behind the preview');
  assert.match(page, /\.cs-body\{[^}]*overscroll-behavior:contain/, 'the preview scrolls the page at its ends');
  assert.match(page, /addEventListener\('visibilitychange', sheetFresh\)/);
  { const g = run({ edit: (L) => { L.fixtures.find((f) => f.id === 904).st = 'PST'; } }); await g.done; assert.equal(g.spec.rows.length, 9, 'a called-off match is on the sheet'); assert.equal(g.spec.count, null, 'a called-off match is in the count'); }
  for (const [why, o] of [['no corner data', { noCorners: true }], ['an old share.js', { lose: ['leagueRoundSpec', 'cheatSheetCard'] }], ['no share.js', { lose: ['S'] }], ['a drawing fault', { fail: true }]]) {
    const g = run(o); await g.done; assert.ok(!g.blob && g.length === 1 && g[0][0].length > 20 && g[0][1], `${why}: ${JSON.stringify(g)}`); assert.notEqual(g[0][0], NO_ROUND, why);
    assert.equal(/out of date/.test(g[0][0]), /share\.js/.test(why), `${why}: the wrong reason is given`);
    assert.equal(/corner numbers/.test(g[0][0]), why === 'no corner data', `${why}: the wrong reason is given`);
  }

  /* The way in: a button for each tested league and none for the Championship. */
  const views = Views.matches(Object.fromEntries(['PL', 'EFLC', 'LL', 'SA'].map((k) => [k, Core.league(k, league(4), NOW)])), null, NOW, {});
  const links = [...views.matchAll(/<a class="btn" href="\/today\?sheet=(\w+)">([^<]+)<\/a>/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(links, [['PL', 'Premier League'], ['LL', 'La Liga'], ['SA', 'Serie A']], '/corners does not have its three cheat sheet buttons');
}

/* ---- the booking streaks card ------------------------------------------- */
{
  drawn.length = 0;
  const b = await S.streakCard({
    title: 'Booking streaks', subtitle: 'Booked in 3+ of their last 5',
    rows: [{ n: 'A Streak', c: 'SEV', code: 'LL', dots: [true, true, false, true, true],
             hit: '4/5', season: '0.81 yellows per 90', next: 'Sat v BAR (A) · Gil Manzano', prob: 0.31 },
           { n: 'No Fixture', c: 'GET', code: 'LL', dots: [true, false, true, true, false],
             hit: '3/5', season: '', next: '', prob: null }],
  });
  assert.ok(b && b.__blob, 'the streaks card did not produce a blob');
  const t = drawn.join('\n');
  for (const need of ['A Streak', '4/5', '31%', 'Sat v BAR', 'No match listed yet', '18+', 'NEXT MATCH']) {
    assert.ok(t.includes(need), `the streaks card never drew ${JSON.stringify(need)}`);
  }
  drawn.length = 0;
  await S.streakCard({ title: 'Booking streaks', subtitle: 'x', rows: [] });
  assert.ok(drawn.some((x) => /No player is on a streak/.test(x)),
    'an empty streaks card is a blank card rather than saying why');
}

console.log(
  `check-share OK: ${['PL', 'EFLC', 'LL', 'SA', 'ALL', 'UCL'].length} leagues told apart, every card drawn carries 18+, ` +
  '/today renders one date and the whole calendar from one row builder and one card builder, ' +
  'the cards say the numbers on screen, and every logged acca, won, lost or open, has a card that states its result'
);
