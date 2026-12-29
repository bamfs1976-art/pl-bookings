// Guard for matches that will not be played: postponed, cancelled, abandoned,
// awarded or a walkover.
//
// What it is for: such a match keeps its row and its price, so it can still
// supply a leg to the day's acca, a double or a share card, or add its cards to
// a total, and nothing looks wrong when it does. Its row must stay on the page
// with its label. The pages' own functions are run here on made-up matches,
// because the committed fixture lists rarely hold a called-off one.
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
const today = read('today.html');
const DAY = '2026-12-30';
const NAMES = ['calledOff', 'playable', 'rowsFor', 'dayLegs', 'weekPool', 'mix', 'windowCounts', 'renderCombos',
  'dayGroupHTML', 'shareDay', 'shareCalendar', 'candidates', 'nextFixtureOf', 'hottest', 'rowHTML', 'renderOne',
  'selected', 'leaguesIn', 'dayKey', 'n1', 'esc', 'pct'];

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
function page(st, { corners = true, only = null } = {}) {
  const els = {}, specs = {};
  const el = (sel) => (els[sel] = els[sel] || { value: DAY, checked: false, textContent: '', innerHTML: '', hidden: false });
  const rows = rowsWith(st).filter((r) => !only || r.fx.id === only);
  const have = NAMES.filter((n) => today.includes(`function ${n}(`));
  const ctx = {
    C, PLDCore: C, PLDAccas: A, CC: corners ? CC : null, CV: corners ? CV : null, WEEK_DAYS: 7, ALL: rows, DAYS: { [DAY]: rows }, DAYKEYS: [DAY],
    LEAGUES: [rows[0].L], ROUTE: 'accas', showPast: true, SORT: 'cards', $: el, document: { querySelectorAll: () => [] }, console,
    PLDProfile: { crest: () => '' }, CORNER_CACHE: {},
    S: { slug: String, statSheetCard() {}, roundCard: (s) => { specs.day = s; }, calendarCard: (s) => { specs.season = s; } },
    onRoute: () => true, sortKey: () => 'cards', sortCopy() {}, cornersOf: () => null, over25: () => 0.8, building() {},
    leaguesOn: () => ['LL'], calendarKeys: () => [DAY], fmtDay: String, shortDay: String, fmtTime: () => '19:00', isFallbackDay: () => false,
    comboBlock: (title, _n, legs) => title + legs.map((l) => ` ${l.p.n}`).join(), refAbbr: String, candHTML: (_p, t) => t.p.n, cornersLine: () => '',
    availFlag: () => '', pipMeter: () => '', band: () => ['', '']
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
  const { run, rows, specs, ctx } = page('PST');
  rows[0].L = { ...rows[0].L, code: 'SA' }; ctx.leaguesOn = () => ['LL', 'SA'];
  assert.equal(run('leaguesIn(playable(ALL)).join()'), 'LL');
  run('shareDay("2026-12-30")'); assert.match(specs.day.subtitle, /^LL · hottest/);
});
const names = (x) => JSON.stringify(x);
const clean = (x, what) => assert.ok(!/OF[AB]/.test(x), `${what} offers a match that will not be played`);

for (const st of OFF) for (const corners of [true, false]) {
  const at = `today.html, ${st}${corners ? '' : ', corners script missing'}`;
  const { run, els, specs } = page(st, { corners });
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
  check(`${at}, the day's share card`, () => { run('shareDay("2026-12-30")'); clean(names(specs.day), 'the card'); assert.equal(specs.day.fixtures.length, 3); });
  check(`${at}, the season's share card`, () => {
    run('shareCalendar()'); clean(names(specs.season), 'the card');
    assert.equal(specs.season.coverage.matches, 3, 'the card counts a match that will not be played');
  });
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
    const alone = page(st, { corners, only: 9 });
    alone.run('renderOne(); renderCombos(); shareDay("2026-12-30")');
    assert.equal(alone.els['#shareBtn'].disabled, true, 'a day with no match to be played still offers a share card');
    assert.equal(alone.els['#comboCard'].hidden, true); assert.equal(alone.specs.day, undefined);
  });
}
/* The hero numbers go through the same helper. */
check('today.html, hero numbers', () => assert.equal((today.match(/\bhottest\(/g) || []).length >= 3, true, 'a hottest-match figure is worked out some other way'));

/* ---- 2. the league desks ------------------------------------------------- */
check('assets/accas.js', () => {
  for (const st of OFF) assert.equal(A.calledOff({ st }), true, `calledOff() does not know ${st}`);
  for (const st of ['NS', 'TBD', 'FT', '1H', undefined]) assert.equal(A.calledOff({ st }), false, `calledOff() stops ${st}`);
});
for (const desk of ['eflc.html', 'laliga.html', 'seriea.html']) {
  const src = read(desk);
  for (const st of OFF) {
    const rows = rowsWith(st), got = {};
    const ctx = {
      PLDAccas: A, C, FIXTURES: rows.map((r) => r.fx), priceFixture: (fx) => rows.find((r) => r.fx.id === fx.id), clubBy: {}, SHARE_CTX: { clubBy: {} },
      S: { deskRoundSpec: S.deskRoundSpec, deskBoardSpec: S.deskBoardSpec, deskRefsSpec: (l) => { got.refs = l.map((p) => p.fx); return { rows: [] }; },
        roundCard: (s) => { got.round = s; return Promise.resolve(); }, bookingBoardCard: (s) => { got.board = s; return Promise.resolve(); }, statPackCard() {}, download() {} },
      shareBusy() {}, toastLite() {}, console: { error() {} }
    };
    ctx.window = { PLDStatPack: { open: (o) => { got.pack = o.pack; } } };
    ctx.C = { ...C, statPack: (o) => o.rows.map((p) => p.fx) };
    vm.createContext(ctx);
    check(`${desk}, ${st}`, () => {
      vm.runInContext(['playable', 'shareRound', 'shareBoard', 'shareRefs', 'openPack', 'expectedTotal'].filter((n) => src.includes(`function ${n}(`))
        .map((n) => fnSource(src, n, desk)).join('\n'), ctx);
      vm.runInContext('shareRound(18); shareBoard(18); shareRefs(18); openPack(18);', ctx);
      for (const [k, v] of Object.entries(got)) { clean(names(v), `the ${k} card`); assert.match(names(v), /AAA/); }
      assert.equal(Object.keys(got).length, 4);
      assert.equal(vm.runInContext('playable(18).length', ctx), 3);
    });
  }
  check(desk, () => assert.match(src, /var on = playable\(r\);\s*var cards = on\.reduce/, 'the matchday total is not taken from the matches being played'));
  check(desk, () => assert.match(src, /PLDAccas\.calledOff\(f\) \? ''\s*: '<button class="mkt fx-share"/, 'a called-off match still offers its own share card'));
}

/* ---- 3. the targets table's next match ------------------------------------ */
for (const st of OFF) check(`assets/targets.js, ${st}`, () => {
  const next = T.nextFixtures([{ h: 'AAA', a: 'OFB', st, d: '2026-12-01' }, { h: 'AAA', a: 'BBB', st: 'NS', d: '2026-12-30' }]);
  assert.equal(next.AAA.opp, 'BBB', 'the next match is one that will not be played');
});

if (fails.length) { console.error(`${fails.length} called-off fault(s):\n  ${fails.join('\n  ')}`); process.exit(1); }
console.log(`called-off matches: kept on the page, out of every pick, card and total (${OFF.join(', ')})`);
