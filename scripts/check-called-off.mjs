// Guard for matches that will not be played: postponed, cancelled, abandoned,
// awarded or a walkover.
//
// What it is for: such a match keeps its row and its price, so it can still
// supply a leg to the day's acca, a double or a share card, or add its cards to
// a total, and nothing looks wrong when it does. Its row must stay on the page
// with its label. The pages' own functions are run here on made-up matches,
// because the committed fixture lists rarely hold a called-off one, with the
// shared list, without it, and with the copy from before it existed.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const read = (f) => readFileSync(join(root, f), 'utf8');
const C = require('../assets/core.js');
const CC = require('../assets/corners.js');
const CV = require('../assets/cornersviews.js');
const A = require('../assets/accas.js');
const T = require('../assets/targets.js');
require('../assets/share.js');
const S = globalThis.PLDShare;
const OFF = CC.CALLED_OFF;
/* A new page can meet no accas.js, or the copy a browser kept from before the
   release (assets are cached for five minutes), and has to work with both. */
const OLD = { ...A };
delete OLD.calledOff; delete OLD.CALLED_OFF;
const SHARED = { 'shared list': A, 'old accas.js': OLD, 'accas.js missing': undefined };
assert.deepEqual([...OFF].sort(), ['ABD', 'AWD', 'CANC', 'PST', 'WO']);

const fails = [];
const check = (name, fn) => { try { fn(); } catch (e) { fails.push(`${name}: ${e.message.split('\n')[0]}`); } };

/* One function's source, by counting braces from its name. */
function fnSource(src, name, page) {
  const at = src.indexOf(`function ${name}(`);
  assert.ok(at >= 0, `${page} has no ${name}()`);
  let depth = 0;
  for (let i = src.indexOf('{', at); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return src.slice(at, i + 1);
  }
  return assert.fail(`${page}: ${name}() has no end`);
}

/* ---- 1. today.html ------------------------------------------------------- */
const today = read('today.html') + read('assets/pricing.js');
const DAY = '2026-12-30';
const NAMES = ['chanceNote', 'unlistedNote', 'calledOff', 'playable', 'rowsFor', 'dayLegs', 'weekPool', 'mix', 'windowCounts', 'renderCombos',
  'dayGroupHTML', 'dayCardFor', 'shareDay', 'dayOrder', 'dayRow', 'dayShares', 'clubName', 'kickedOff', 'cardDay', 'resultsTo', 'candidates', 'cardName', 'rowList', 'legList', 'riskList', 'playerStatus', 'rolesFor', 'injuryMark', 'nextFixtureOf', 'hottest', 'rowHTML', 'renderOne',
  'selected', 'leaguesOn', 'dayKey', 'n1', 'esc', 'pct'];

/* Four matches on one day. The called-off one, OFA v OFB, has the most cards
   expected and the likeliest players, so it leads every list it gets into. */
function rowsWith(st) {
  const L = { code: 'LL', name: 'La Liga', href: '/laliga', clubBy: {}, players: [] };
  const side = (c, prob) => ({ ps: [], top: [1, 2].map((n) => ({ prob: prob - n / 100, p: { n: `${c} man ${n}`, c, p: 'MF' } })) });
  const mk = (id, h, a, exp, prob, status) => ({
    L, fx: { id, h, a, st: status, d: `${DAY}T19:00:00+00:00`, r: 18, ref: null }, ref: { ref: null, name: null }, factor: 1,
    home: side(h, prob), away: side(a, prob - 0.05),
    m: { expected: exp, thin: false, bothCarded: 0.5 + exp / 20, bothTwo: 0.3, over: { 3.5: exp / 10, 4.5: exp / 14, 5.5: exp / 20 } }
  });
  const rows = [mk(9, 'OFA', 'OFB', 7, 0.6, st), mk(1, 'AAA', 'BBB', 5, 0.4, 'NS'), mk(2, 'CCC', 'DDD', 4, 0.35, 'NS'), mk(3, 'EEE', 'FFF', 3, 0.3, 'NS')];
  L.fixtures = rows.map((r) => r.fx);
  return rows;
}
function page(st, { corners = true, only = null, accas = A } = {}) {
  const els = {}, specs = {};
  const el = (sel) => (els[sel] = els[sel] || { value: DAY, checked: false, textContent: '', innerHTML: '', hidden: false });
  const rows = rowsWith(st).filter((r) => !only || r.fx.id === only);
  const have = NAMES.filter((n) => today.includes(`function ${n}(`));
  const ctx = {
    C, PLDCore: C, ...(accas && { PLDAccas: accas }), CC: corners ? CC : null, CV: corners ? CV : null, WEEK_DAYS: 7, XI_SHEETS: null, ALL: rows, DAYS: { [DAY]: rows }, DAYKEYS: [DAY],
    LEAGUES: [rows[0].L], ROUTE: 'accas', showPast: true, SORT: 'cards', $: el, document: { querySelectorAll: () => [] }, console,
    PLDProfile: { crest: () => '' }, CORNER_CACHE: {},
    S: { slug: String, statSheetCard() {}, ukTime: () => '19:00', matchdaySpec: (rows, meta) => ({ rows, ...meta }), matchdayCard: (s) => { specs.day = s; } },
    onRoute: () => true, sortKey: () => 'cards', sortCopy() {}, cornersOf: () => null, over25: () => 0.8, building() {},
    calendarKeys: () => [DAY], fmtDay: String, shortDay: String, fmtTime: () => '19:00', isFallbackDay: () => false,
    comboBlock: (title, _n, legs) => title + legs.map((l) => ` ${l.p.n}`).join(), refAbbr: String, candHTML: (_p, t) => t.p.n, cornersLine: () => '',
    pipMeter: () => '', band: () => ['', '']
  };
  ctx.window = { CornersCore: CC };
  vm.createContext(ctx);
  /* A helper the page keeps that this file does not stub is an empty string. */
  const src = have.map((n) => fnSource(today, n, 'today.html')).join('\n');
  for (;;) {
    try { vm.runInContext(`${src}\nrowHTML(ALL[0]);`, ctx); break; } catch (e) {
      const miss = /^(\w+) is not defined$/.exec(e.message);
      if (!miss) throw e;
      ctx[miss[1]] = () => '';
    }
  }
  return { ctx, els, specs, rows, run: (code) => vm.runInContext(code, ctx) };
}
/* A league whose only match is off is not one the picks are drawn from. */
check('today.html, leagues named', () => {
  const { run, rows, specs } = page('PST');
  rows[0].L = { ...rows[0].L, code: 'SA' };
  assert.equal(run('leaguesOn("2026-12-30").join()'), 'LL', 'a league whose only match is off counts as playing');
  run('shareDay("2026-12-30")'); assert.deepEqual([...specs.day.rows].map((r) => r.tag), ['LL', 'LL', 'LL'], 'the card has a league with no match on');
  const html = run('dayGroupHTML("2026-12-30")');
  assert.ok(!/ leagues</.test(html) && !/>SA /.test(html), 'the calendar gives it a chip');
  assert.match(html, /data-share="/);
});
const names = (x) => JSON.stringify(x);
const clean = (x, what) => assert.ok(!/OF[AB]/.test(x), `${what} offers a match that will not be played`);

for (const st of OFF) for (const corners of [true, false]) for (const [have, accas] of Object.entries(SHARED)) {
  const at = `today.html, ${st}, ${have}${corners ? '' : ', corners script missing'}`;
  const { run, els, specs } = page(st, { corners, accas });
  check(`${at}, day's acca`, () => {
    const legs = JSON.parse(run('JSON.stringify(dayLegs("2026-12-30").map(function (l) { return l.p.fx.h; }))'));
    clean(names(legs), 'the acca'); assert.equal(legs.length, 3);
  });
  check(`${at}, week's nine-fold`, () => {
    const pool = run('JSON.stringify(weekPool("2026-12-30"), function (k, v) { return k === "p" ? undefined : v; })');
    clean(pool, 'the nine-fold'); assert.match(pool, /AAA v BBB/);
    assert.equal(run('windowCounts("2026-12-30").total'), 3, 'the nine-fold counts a match that will not be played');
  });
  check(`${at}, doubles and trebles`, () => {
    run('renderCombos()');
    clean(els['#comboBody'].innerHTML, 'the combos'); assert.match(els['#comboBody'].innerHTML, /AAA v BBB/);
    assert.match(els['#comboSub'].textContent, /^Built from 3 matches/);
  });
  check(`${at}, the day's share card`, () => { run('shareDay("2026-12-30")'); clean(names(specs.day), 'the card'); assert.equal(specs.day.rows.length, 3); assert.equal(specs.day.total, 3, 'the card counts a match that will not be played'); });
  check(`${at}, the calendar`, () => {
    const html = run('dayGroupHTML("2026-12-30")');
    assert.match(html, /12\.0 cards expected/, 'the total is not the three matches being played');
    assert.match(html, /4 matches, 1 called off/, 'the day does not say a match is called off');
    assert.match(html, /OFA/, 'the called-off match has left the list');
  });
  check(`${at}, the row`, () => {
    const html = run('rowHTML(ALL[0])');
    assert.ok(html.includes(`<b>${CV.off[st]}.</b>`), 'the label has gone');
    assert.ok(!/data-share-fx|data-sheet-fx/.test(html), 'the row still offers a card of a match that will not be played');
    assert.match(run('rowHTML(ALL[1])'), /data-share-fx/);
    assert.equal(run('selected().length'), 4, 'the called-off match has left the list');
  });
  check(`${at}, the hottest match`, () => assert.equal(run('hottest(ALL).fx.h'), 'AAA'));
  check(`${at}, a player's next match`, () => {
    run('Date = function () { return { getTime: function () { return 9e15; } }; }; Date.now = function () { return 0; };');
    assert.equal(run('nextFixtureOf(LEAGUES[0], "OFA")'), null, 'the booking streaks price a match that will not be played');
    assert.equal(run('nextFixtureOf(LEAGUES[0], "AAA").id'), 1);
  });
  check(`${at}, nothing else on`, () => {
    const alone = page(st, { corners, accas, only: 9 });
    alone.run('renderOne(); renderCombos(); shareDay("2026-12-30")');
    assert.equal(alone.els['#shareBtn'].disabled, true, 'a day with no match to be played still offers a share card');
    assert.equal(alone.els['#comboCard'].hidden, true); assert.equal(alone.specs.day, undefined);
    const html = alone.run('dayGroupHTML("2026-12-30")');
    assert.match(html, /1 match, 1 called off/);
    assert.ok(!/data-share="/.test(html), 'the calendar offers a share button that does nothing');
    assert.match(alone.run('dayGroupHTML("2026-12-30")'), /OFA/);
  });
}
/* A leg is priced as if the player is on the pitch, so a named substitute, who
   has the best price here, is in no double or treble, nor in the players a
   league's card is made from. He stays in the row. */
check('today.html, a substitute is not a leg', () => {
  const { run, ctx, els, rows } = page('NS'), xi = Array.from({ length: 11 }, (_, i) => `Xi ${'abcdefghijk'[i]}son`);
  rows[0].home.top[0].p.n = 'Di Bench'; rows[0].home.top[1].p.n = 'Al Start';
  rows[0].L.players = ['Di Bench', 'Al Start', ...xi].map((n) => ({ c: 'OFA', n, p: 'MF' }));
  ctx.XI_SHEETS = { 9: { OFA: { start: ['Al Start', ...xi.slice(0, 10)], sub: ['Di Bench', 'Xi kson'] } } };
  run('renderCombos()');
  assert.match(run('rowHTML(ALL[0])'), /Di Bench/, 'he has left the row');
  for (const [what, legs] of [['the combos', els['#comboBody'].innerHTML], ['players to watch', names(run('legList(ALL[0], "home")').map((t) => t.p.n))]]) {
    assert.ok(!/Di Bench/.test(legs), `${what}: a substitute is a leg`);
    assert.match(legs, /Al Start/, `${what}: the next player did not move up`);
  }
});
/* The hero numbers go through the same helper. */
check('today.html, hero numbers', () => assert.equal((today.match(/\bhottest\(/g) || []).length >= 3, true, 'a hottest-match figure is worked out some other way'));

/* ---- 2. the league desks ------------------------------------------------- */
check('assets/accas.js', () => {
  for (const st of OFF) assert.equal(A.calledOff({ st }), true, `calledOff() does not know ${st}`);
  for (const st of ['NS', 'TBD', 'FT', '1H', undefined]) assert.equal(A.calledOff({ st }), false, `calledOff() stops ${st}`);
});
const LABEL = { PST: 'Postponed', CANC: 'Cancelled', ABD: 'Abandoned', AWD: 'Awarded without play', WO: 'Walkover' };
/* The referee button is dimmed, not disabled, and a press says why. */
const BUTTONS = ['#fxShareBtn', '#fxBoardBtn', '#fxPackBtn', '#mdShareBtn', '#mdPackBtn'];
function deskPage(desk, rows, accas) {
  const src = read(desk), got = {}, els = {};
  rows.forEach((r) => { r.fx.ref = `Ref ${r.fx.h}`; });
  const $ = (sel) => (els[sel] = els[sel] || { value: '18', innerHTML: '', textContent: '', disabled: false, style: {}, dataset: {}, addEventListener() {} });
  const ctx = {
    ...(accas && { PLDAccas: accas }), $, $$: () => [], FIXTURES: rows.map((r) => r.fx), clubBy: {},
    /* Every match has a referee who could be on a card. */
    priceFixture: (fx) => { const r = rows.find((x) => x.fx.id === fx.id); return r && { ...r, ref: { appointed: true, name: `Ref ${fx.h}`, ref: { n: `Ref ${fx.h}`, ypg: 5 + fx.id / 2, sl: 4, matches: 9 } } }; },
    PLDProfile: { crest: () => '' }, esc: String, n1: (x) => Number(x).toFixed(1), S,
    PRICES: null, shareBusy() {}, toastLite() {}, console: { error() {} }, C: { ...C, statPack: (o) => o.rows.map((p) => p.fx) }
  };
  ctx.window = { CornersCore: CC, PLDStatPack: { open: (o) => { got.pack = o.pack; } } };
  /* One match already played, with its corners. It is not in the round. */
  ctx.FIXTURES.push({ id: 900, h: 'AAA', a: 'BBB', r: 1, st: 'FT', d: '2026-12-19T15:00:00+00:00' });
  /* The squads: the players the rows name. */
  const squad = rows.flatMap((r) => [['home', 'h'], ['away', 'a']].flatMap(([k, c]) => ((r[k] || {}).top || []).map((t) => ({ ...t.p, c: r.fx[c] }))));
  for (const n of ['EFLC', 'LALIGA', 'SERIEA']) ctx[`${n}_PLAYERS`] = squad;
  for (const n of ['EFLC', 'LALIGA', 'SERIEA']) ctx[`${n}_FXSTATS`] = { 900: { AAA: { corners: 4 }, BBB: { corners: 5 } } };
  vm.createContext(ctx);
  const names_ = ['calledOff', 'playable', 'offerCards', 'openPack', 'nextRound', 'fixtureCard', 'renderMatchday', 'renderFixtures'];
  const code = names_.filter((n) => src.includes(`function ${n}(`)).map((n) => fnSource(src, n, desk)).join('\n');
  const run = (x) => vm.runInContext(x, ctx);
  run(code);
  /* The page's own cards, on the morning of the matches. */
  const at = (from, to) => { const i = src.indexOf(from), j = src.indexOf(to, i); assert.ok(i > 0 && j > i, `${desk} has lost ${from}`); return src.slice(i, j + to.length); };
  const cards = `${at('var SHARE_CTX = {', '\n  };')}\n${at('var CARDS = ', ';')}\nSHARE_CTX.now = new Date('${DAY}T10:00:00Z');`;
  /* A helper this file does not stub is an empty string. One of our own is not
     stubbed: a script that did not load has to stay a script that did not load. */
  for (;;) {
    try { run(`${cards}\nrenderMatchday(); renderFixtures();`); break; } catch (e) {
      const miss = /^(\w+) is not defined$/.exec(e.message);
      if (!miss || miss[1] === 'PLDAccas') throw e;
      ctx[miss[1]] = miss[1] === 'refOptions' ? () => [] : () => '';
    }
  }
  return { run, got, els, cards: () => run('CARDS') };
}
for (const desk of ['eflc.html', 'laliga.html', 'seriea.html']) {
  for (const st of OFF) for (const [have, accas] of Object.entries(SHARED)) check(`${desk}, ${st}, ${have}`, () => {
    const { run, got, els, cards } = deskPage(desk, rowsWith(st), accas);
    run('openPack(18);'); for (const k of ['round', 'board', 'refs']) got[k] = cards()[k](18).spec;
    /* The three league cards date themselves by the last match with corner counts.
       The referee card says it in a note, with the league's name. */
    for (const k of ['round', 'board', 'refs']) { if (k === 'refs') assert.match(got[k].notes.at(-1), /^Results: [A-Z][A-Za-z ]+ to 19 Dec\.$/, 'the refs card has no results date'); else assert.equal(got[k] && got[k].meta.resultsTo, '2026-12-19', `the ${k} card has no results date`); assert.equal(got[k].meta.madeAt, `${DAY}T10:00:00.000Z`, `the ${k} card does not say when it was made`); }
    for (const [k, v] of Object.entries(got)) { clean(names(v), `the ${k} card`); assert.match(names(v), /AAA/); }
    assert.equal(Object.keys(got).length, 4);
    assert.equal(got.round.rows.length, 3); assert.equal(got.refs.groups.reduce((n, g) => n + g.rows.length, 0), 3);
    assert.equal(cards().match(rowsWith(st)[0].fx), 'This match is off.');
    const stats = els['#mdStats'].innerHTML;
    assert.match(stats, /<b>4<\/b><span>matches, 1 called off</, 'the matches figure does not say one is called off');
    assert.match(stats, /<b>12\.0<\/b><span>cards expected/, 'the total is not the three matches being played');
    assert.match(stats, /<b>4\.00<\/b><span>a match/);
    assert.equal(els['#fxCount'].textContent, '4 fixtures, 1 called off');
    for (const id of ['#mdList', '#fxList']) {
      const cards = els[id].innerHTML.split('<div class="fx">').slice(1);
      assert.equal(cards.length, 4, 'the called-off match has left the list');
      const [off] = cards.filter((x) => x.includes('OFA')), on = cards.filter((x) => !x.includes('OFA'));
      assert.ok(off.includes(`<b>${LABEL[st]}.</b> These card numbers do not apply.`), `${id} lists the match with no label`);
      assert.ok(!/data-share|data-sheet/.test(off), 'a called-off match still offers its own card');
      assert.ok(on.every((x) => /data-share/.test(x) && /data-sheet/.test(x) && !/do not apply/.test(x)));
    }
    for (const id of BUTTONS) assert.ok(!els[id].disabled, `${id} is off while matches are being played`);
    const alone = deskPage(desk, rowsWith(st).slice(0, 1), accas);
    for (const id of BUTTONS) assert.equal(alone.els[id].disabled, true, `${id} does nothing and does not show it`);
    for (const k of ['round', 'board', 'refs']) assert.equal(alone.cards()[k](18), 'No match left to play in this round.');
    assert.match(alone.els['#mdStats'].innerHTML, /<b>0\.0<\/b>/);
  });
  /* Nothing called off, nothing moves. Added in the listed order these come to
     14.4; in file order they come to 14.3. */
  check(`${desk}, nothing called off`, () => {
    const rows = rowsWith('NS').slice(0, 3);
    [4.25, 5.36, 4.74].forEach((x, i) => { rows[i].m.expected = x; });
    const { els } = deskPage(desk, rows, A), stats = els['#mdStats'].innerHTML;
    const want = [5.36, 4.74, 4.25].reduce((a, x) => a + x, 0).toFixed(1);
    assert.notEqual(want, [4.25, 5.36, 4.74].reduce((a, x) => a + x, 0).toFixed(1));
    assert.ok(stats.includes(`<b>${want}</b><span>cards expected`), 'the total is added up in another order');
    assert.match(stats, /<b>3<\/b><span>matches</);
    assert.equal(els['#fxCount'].textContent, '3 fixtures');
  });
}

/* ---- 3. the targets table's next match ------------------------------------ */
for (const st of OFF) check(`assets/targets.js, ${st}`, () => {
  const next = T.nextFixtures([{ h: 'AAA', a: 'OFB', st, d: '2026-12-01' }, { h: 'AAA', a: 'BBB', st: 'NS', d: '2026-12-30' }]);
  assert.equal(next.AAA.opp, 'BBB', 'the next match is one that will not be played');
});

if (fails.length) { console.error(`${fails.length} called-off fault(s):\n  ${fails.join('\n  ')}`); process.exit(1); }
console.log(`called-off matches: kept on the page with a label, out of every pick, card and total (${OFF.join(', ')})`);
