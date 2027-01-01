#!/usr/bin/env node
/* One player, one chance: every shared page, card and answer gives a player's
 * chance in THIS match, with his playing time allowed for.
 *
 * The Premier League's names used to carry a full-match chance beside a match
 * total worked out on likely minutes, and beside three leagues whose names were
 * on likely minutes too. So the names did not add up to the total, and a list
 * across the leagues put the Premier League first for the wrong reason.
 *
 * Every squad, referee and team sheet here is made up.
 *
 *     node scripts/check-one-basis.mjs
 */
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { byHand } from './playing-by-hand.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(join(root, f), 'utf8');
const need = createRequire(import.meta.url);
const C = globalThis.PLDCore = need('../assets/core.js');
need('../assets/plmodel.js');
need('../assets/share.js');
const PLModel = globalThis.PLModel, S = globalThis.PLDShare;
const near = (a, b, why, by = 1e-12) => assert.ok(Math.abs(a - b) <= by, `${why}: ${a}, not ${b}`);
const add = (rows) => rows.reduce((t, r) => t + r.prob, 0);
/* Every number in one answer against another. The two are worked out differently, so
   the last digits are not the same. */
const alike = (a, b, why) => {
  if (typeof b === 'number') return near(a, b, why, 1e-7);
  if (!b || typeof b !== 'object') return assert.equal(a, b, why);
  assert.deepEqual(Object.keys(a), Object.keys(b), why);
  for (const k of Object.keys(b)) alike(a[k], b[k], `${why}, ${k}`);
};
const ok = (t) => console.log('  ok  ' + t);
/* A function out of a page, by name. `pad` is how far in the page writes it. */
const lift = (page, name, pad) => {
  /* The shared pages' pricing is in a file of its own, which today.html loads. */
  const src = read(page) + (page === 'today.html' ? read('assets/pricing.js') : ''), at = src.indexOf(`\n${pad}function ${name}(`);
  assert.ok(at >= 0, `${page} has lost ${name}`);
  return src.slice(at, src.indexOf(`\n${pad}}\n`, at) + pad.length + 3);
};
const today = (...names) => names.map((n) => lift('today.html', n, '  ')).join('');
const pl = (...names) => names.map((n) => lift('index.html', n, '')).join('');

/* ---- the made-up league ---------------------------------------------------- */
/* Sixteen men a side. The first eleven play most weeks. The hothead (number 14)
   has the highest rate of all and hardly plays: a full-match list leads with him,
   and a list for this match must not. */
const WORDS = ['Ash', 'Birch', 'Cedar', 'Dogwood', 'Elm', 'Fir', 'Gorse', 'Hazel', 'Ivy', 'Juniper', 'Kapok', 'Larch', 'Maple', 'Hothead', 'Oak', 'Pine'];
const squad = (c) => WORDS.map((w, i) => ({ n: `${c[0]}. ${w}${c.toLowerCase()}`, c, p: i ? ['DF', 'MF', 'FW'][i % 3] : 'GK',
  min: i < 11 ? 1500 - i * 40 : i === 13 ? 300 : 500 - i * 10, y: i === 13 ? 0.62 : 0.08 + i * 0.02, yc: i === 13 ? 2 : 1 + (i % 5), f: 1 + i / 10, r: 1 + i / 10, lyc: i % 5 }));
const PLAYERS = [...squad('AAA'), ...squad('BBB')];
const REF = { n: 'R. Whistle', ypg: 4.4, cpf: 0.19, matches: 9, red: 0.1 }, REFS = [REF, { n: 'S. Mild', ypg: 3.1, cpf: 0.14, matches: 9, red: 0.05 }];
const FX = { id: 7, h: 'AAA', a: 'BBB', r: 9, d: '2031-02-01T15:00:00Z', st: 'NS', ref: REF.n };
const MODEL = { shrink: { ycMean: {}, ycLeague: 0.18, foulMean: {}, foulLeague: 1.1, strengthMatches: 6 } };
const maker = (players = PLAYERS, from = PLModel) => from.create({ model: MODEL, sim: null, refs: REFS, players, magnet: (c) => (c === 'AAA' ? 1.1 : 0.95) });
const sheet = (c, eleventh) => ({ start: [...WORDS.slice(0, 10), eleventh].map((w) => (w === 'Stranger' ? 'Q. Stranger' : `${c[0]}. ${w}${c.toLowerCase()}`)), sub: ['Maple', 'Hothead'].map((w) => `${c[0]}. ${w}${c.toLowerCase()}`) });
const SHEETS = { none: null, 'team sheets': { 7: { AAA: sheet('AAA', 'Larch'), BBB: sheet('BBB', 'Kapok') } }, 'a starter we do not list': { 7: { AAA: sheet('AAA', 'Stranger'), BBB: sheet('BBB', 'Kapok') } } };
const rolesOf = (sheets) => sheets && { home: C.lineupRoles(sheets[7].AAA, PLAYERS.filter((p) => p.c === 'AAA').map((p) => p.n)), away: C.lineupRoles(sheets[7].BBB, PLAYERS.filter((p) => p.c === 'BBB').map((p) => p.n)) };
assert.equal(C.unknownStarters(rolesOf(SHEETS['a starter we do not list']).home), 1, 'the made-up sheet does not have a starter we do not list');

/* ---- 1. the Premier League's own board ------------------------------------- */
/* The total worked out here by itself. */
const boardBefore = (M, roles) => {
  const cands = M.candidates('AAA', 'BBB', REF, false, undefined, 9);
  return ['AAA', 'BBB'].map((c) => {
    const s = cands.filter((x) => x.p.c === c), r = roles && roles[c === 'AAA' ? 'home' : 'away'], full = s.map((x) => x.prob), named = s.map((x) => (r && r[x.p.n]) || null);
    return r ? C.fillUnknownStarter(C.lambdasFromWeights(full, C.xiWeights(named, C.unknownStarters(r))), named, r, C.unlistedScale(r, c, PLAYERS)) : byHand(C.minuteWeights(s.map((x) => x.p.min), 11)).share.map((x, i) => x * full[i]);
  });
};
for (const [why, sheets] of Object.entries(SHEETS)) {
  const M = maker(), roles = rolesOf(sheets), b = M.board('AAA', 'BBB', REF, false, undefined, undefined, roles, 9), was = boardBefore(M, roles), m = C.teamCardMarkets(was[0], was[1], [3.5, 4.5, 5.5]);
  for (const k of Object.keys(m)) alike(b[k], m[k], `${why}: the match's ${k} has moved`);
  ['home', 'away'].forEach((k, i) => {
    assert.ok(b[k] && b[k].all, `${why}: the board does not say what each ${k} player adds to it`);
    assert.equal(b[k].ps.length, was[i].length); b[k].ps.forEach((x, j) => near(x, was[i][j], `${why}: the ${k} chances are not the ones the total is made of`, 1e-8));
    assert.equal(b[k].all.length, 16, `${why}: a man who is not in the squad is given a name`);
    const extra = b[k].ps.slice(16).reduce((x, y) => x + y, 0);
    assert.equal(extra > 0, why === 'a starter we do not list' && k === 'home', `${why}: the starter we do not list`);
    near(add(b[k].all) + extra, was[i].reduce((x, y) => x + y, 0), `${why}: the ${k} names do not add up to the total`);
    for (const r of b[k].all) {
      assert.ok(r.full >= r.prob, `${why}: ${r.p.n} is likelier in part of a match than in all of it`);
      near(r.full, M.candidates('AAA', 'BBB', REF, false, undefined, 9).find((x) => x.p === r.p).prob, `${why}: ${r.p.n}'s full-match chance`);
    }
  });
}
ok('the board names each player with the chance he adds to the total, and no total has moved');

/* ---- 2. the shared pages, in every league ---------------------------------- */
const CODES = ['PL', 'EFLC', 'LL', 'SA'];
/* today.html's own prepare() and price(). `models` is the plmodel.js it is beside. */
function page(code, sheets, models = PLModel) {
  const box = vm.createContext({ C, PLModel: models, OPENED: Date.now(), window: { PLModel: models }, SHRINK_MATCHES: 6, console });
  vm.runInContext(today('prepare', 'refFactor', 'rolesFor', 'sideProbs', 'inMatch', 'magnetFor', 'price'), box);
  box.L = { code, players: PLAYERS.map((p) => ({ ...p })), refs: REFS, fixtures: [FX], fxstats: null, clubs: [{ short: 'AAA' }, { short: 'BBB' }], CLUBS: [{ short: 'AAA' }, { short: 'BBB' }], model: MODEL, sim: null };
  box.fx = FX;
  /* Set after the page's own code, which says what it is without a sheet. */
  box.XI_SHEETS = sheets;
  const p = vm.runInContext('prepare(L); price(L, fx)', box);
  assert.equal(!!p.m.xi, !!(sheets && sheets[7].BBB), `${code}: the made-up team sheets are not the ones it is priced on`);
  return p;
}
/* plmodel.js as it was: a board with no names. */
const OLD_MODEL = { ...PLModel, create: (o) => { const M = PLModel.create(o); return { ...M, board: (...a) => { const b = M.board(...a); if (b) { delete b.home; delete b.away; } return b; } }; } };
for (const [why, sheets] of Object.entries(SHEETS)) for (const code of CODES) {
  const p = page(code, sheets), who = `${code}, ${why}`;
  for (const [k, e] of [['home', 'expectedHome'], ['away', 'expectedAway']]) {
    const extra = p[k].ps.slice(p[k].all.length).reduce((x, y) => x + y, 0);
    assert.equal(p[k].all.length, 16, `${who}: ${p[k].all.length} names`);
    near(add(p[k].all) + extra, p.m[e], `${who}: the ${k} names do not add up to the match's total`, 0.0051);
    assert.deepEqual(Array.from(p[k].top, (t) => t.p.n), Array.from(p[k].all).sort((a, b) => b.prob - a.prob).slice(0, 4).map((t) => t.p.n), `${who}: not the likeliest four`);
    assert.ok(!/Hothead/.test(p[k].top[0].p.n), `${who}: a man who hardly plays leads the list`);
  }
  assert.equal(p.inMatch, true, `${who}: nothing tells the cards what these chances are`);
}
for (const [why, sheets] of Object.entries(SHEETS)) {
  const now = page('PL', sheets), old = page('PL', sheets, OLD_MODEL);
  for (const k of ['home', 'away']) assert.deepEqual(Array.from(old[k].all, (t) => [t.p.n, t.prob]), Array.from(now[k].all, (t) => [t.p.n, t.prob]), `${why}: beside the last plmodel.js a player reads differently`);
  assert.equal(old.m.expected, now.m.expected);
}
ok('in all four leagues the names add up to the total, with and without team sheets, and beside the last plmodel.js');

/* A tap on a player opens his card with the chance his row carries, so the row
   carries the one it shows. */
{
  const said = [];
  const box = vm.createContext({ C, S: null, pipMeter: () => '', injuryMark: () => null, markHTML: () => '', esc: String, pct: (x) => `${(x * 100).toFixed(1)}%`, PLDProfile: { crest: () => '', open: (r) => said.push(r) } });
  vm.runInContext(today('band', 'bandWord', 'candHTML', 'openCand'), box);
  for (const code of CODES) {
    const p = page(code, null); box.p = Object.assign(p, { L: { ...p.L, code, clubBy: {} } }); box.LEAGUES = [p.L];
    for (const t of p.home.all) {
      box.t = t; const html = vm.runInContext('candHTML(p, t)', box), carried = /data-prob="([^"]*)"/.exec(html)[1];
      near(Number(carried), t.prob, `${code}: ${t.p.n}'s row carries another chance than the one it shows`);
      assert.ok(html.includes(box.pct(t.prob)), `${code}: ${t.p.n}'s row does not show it`);
      box.el = { closest: () => ({ getAttribute: () => code }), getAttribute: (k) => (k === 'data-prob' ? carried : `${t.p.c}|${t.p.n}`) };
      vm.runInContext('openCand(el)', box); near(said.at(-1).prob, t.prob, `${code}: ${t.p.n}'s card opens with another chance`); near(said.at(-1).odds, C.fairOdds(t.prob), `${code}: his fair odds`);
    }
  }
  /* The same words as the Premier League page's key, on every page. */
  const sev = vm.createContext({}); vm.runInContext(pl('severity'), sev);
  for (const file of ['today.html', 'eflc.html', 'laliga.html', 'seriea.html']) {
    const b = vm.createContext({}); vm.runInContext(lift(file, 'band', '  ') + lift(file, 'bandWord', '  '), b);
    for (const v of [0.05, 0.1799, 0.18, 0.282, 0.2999, 0.3, 0.4999, 0.5, 0.8]) assert.equal(vm.runInContext(`bandWord(${v})`, b), vm.runInContext(`severity(${v}).label`, sev), `${file}: the word for ${v}`);
    assert.equal(vm.runInContext('bandWord(null)', b), '', `${file}: a player with no chance is given a word`);
    assert.match(read(file), /band: \{ label: bandWord\(prob\)/, `${file}: the player card has its own words`);
  }
}
ok('a row carries the chance it shows, and a player card uses the Premier League page\'s words for it');

/* ---- 3. the Premier League page's cards ------------------------------------ */
/* /pl prices its own tables with the live feed: this season's live rates, and
   nobody the feed has out. A card it makes must read as the same card on /cards,
   which has no live feed. */
{
  const live = PLAYERS.map((p, i) => ({ ...p, ...(i % 4 === 1 ? { live: { st: 'i', min: 900, yc: 9 } } : { live: { st: 'a', min: 1100, yc: 7 } }), yLive: 0.7, rLive: 3, liveRate: true, liveFouls: true, fLive: 3, fMinLive: 1100 }));
  const box = vm.createContext({ PLDCore: C, PL_PLAYERS: live, MODEL, SIM: null, SIM_MODEL: null, REFS, XI_SHEETS: null, OPENED: Date.now(), window: { PLModel }, PLModel, plMagnet: () => ({ value: 1 }), refNameFor: () => REF.n, refIsAppointed: () => true, PL_FIXTURES: [FX], CARD_MODEL: MODEL, PL_CARD_MODEL: null, PL_LEDGER: null });
  box.window.CARD_MODEL = MODEL; box.window.SIM_MODEL = null;
  box.gwCandidates = () => live.map((p) => ({ p, prob: 0.5 }));
  box.fixtureMeta = () => ({ h: 'AAA', a: 'BBB', ref: REF, rf: 1.1, derby: false, sim: null, heat: 4, board: { expected: 4.321, over: {}, bothCarded: 0.8, bothTwo: 0.5 } });
  vm.runInContext(pl('plOwn', 'rolesFor', 'plCardModel', 'plPricedRow'), box);
  box.f = { id: 1, event: 9, kickoff_time: FX.d };
  const all = vm.runInContext('plPricedRow(f, undefined, true)', box), some = vm.runInContext('plPricedRow(f)', box);
  /* The page's opponent factor is a function of its own; here both are neutral. */
  const want = PLModel.create({ model: MODEL, sim: null, refs: REFS, players: PLAYERS, magnet: () => 1 }).board('AAA', 'BBB', REF, false, undefined, undefined, null, 9);
  for (const k of ['home', 'away']) {
    const by = Object.fromEntries(want[k].all.map((r) => [r.p.n, r.prob]));
    assert.equal(all[k].top.length, 16, '/pl: a card leaves somebody out, so it cannot mark him');
    for (const t of all[k].top) { near(t.prob, by[t.p.n], `/pl: ${t.p.n} reads differently on a card made there`); assert.ok(live.includes(t.p), '/pl: a card has a copy of the player, so his form is lost'); }
    assert.deepEqual(Array.from(all[k].top, (t) => t.prob), Array.from(all[k].top, (t) => t.prob).sort((a, b) => b - a), '/pl: not likeliest first');
    assert.ok(some[k].top.length && some[k].top.every((t) => t.p.live.st === 'a'), '/pl: the text pack lists a player the feed has out');
  }
  assert.equal(all.m.expected, 4.321, '/pl: a card made there has another total');
  /* A team sheet: the names, the total and the words about the line-ups are one
     match card, so all three come off the sheet, as they do on /cards. With a
     sheet for one side only neither page uses it. The sheet is kept under our own
     number for the match (7), which is not the live feed's (1). */
  const ONE = { 7: { AAA: SHEETS['team sheets'][7].AAA } };
  for (const [why, sheets, on] of [['no sheet', null, false], ['one side', ONE, false], ['both sides', SHEETS['team sheets'], true], ['a starter we do not list', SHEETS['a starter we do not list'], true]]) {
    box.XI_SHEETS = sheets;
    const here = vm.runInContext('plPricedRow(f, undefined, true)', box), there = page('PL', sheets);
    for (const k of ['home', 'away']) assert.deepEqual(Object.fromEntries(here[k].top.map((t) => [t.p.n, t.prob])), Object.fromEntries(there[k].all.map((t) => [t.p.n, t.prob])), `/pl, ${why}: the ${k} names are not the ones on /cards`);
    const card = (r) => { const s = S.jointMatchSpec(r, null, { league: 'PL', clubBy: {}, palette: {}, pricedOffXI: !!(r.m && r.m.xi) }); return JSON.stringify([s.lineup, s.cards]); };
    if (on) { assert.equal(card(here), card(there), `/pl, ${why}: the total or the line-ups are not the ones on /cards`); assert.match(card(here), /Line-ups confirmed/, why); } else {
      assert.equal(here.m.expected, 4.321, `/pl, ${why}: the page's own total has moved`); assert.match(card(here), /Line-ups not confirmed/, why); }
  }
  box.XI_SHEETS = null;
  assert.equal(all.inMatch, true, '/pl: nothing tells the cards what these chances are');
}
ok('a card made on /pl has the chances /cards has, whatever the live feed says');

/* ---- 4. the words on the cards --------------------------------------------- */
/* The words follow the row, not the league, because for five minutes after a
   release the last page can hand its full-match numbers to this share.js. */
{
  const FULL = /if he plays the full match/, LIKELY = /allowing for his likely minutes/;
  const man = (n) => ({ p: { n, c: 'AAA', p: 'MF', y: 0.3, f: 1 }, prob: 0.2 });
  const row = (inMatch) => ({ fx: FX, m: { expected: 4, expectedHome: 2, expectedAway: 2, over: {}, bothCarded: 0.8 }, ref: {}, factor: 1, home: { top: [man('One')] }, away: { top: [man('Two')] }, ...(inMatch ? { inMatch } : {}) });
  const ctx = { league: 'PL', clubBy: {}, palette: {}, squadOf: () => [], meta: {}, round: 9 };
  const words = { 'match card': (on) => S.jointMatchSpec(row(on), null, ctx).chance, 'stat sheet': (on) => S.deskStatSheetSpec(row(on), ctx).chance, 'players to watch': (on) => S.deskBoardSpec([row(on), row(on)], ctx).chance,
    'week ahead': (on) => S.weekSpec([{ code: 'PL', inMatch: on, picks: [] }], { days: 7 }).notes.join(' ') };
  for (const [card, say] of Object.entries(words)) {
    assert.match(say(true), LIKELY, `${card}: does not say his minutes are allowed for`); assert.doesNotMatch(say(true), FULL, `${card}: says a full match`);
    assert.match(say(undefined), FULL, `${card}: the last page's full-match numbers are said to allow for his minutes`);
  }
  assert.match(S.deskBoardSpec([row(true), row(undefined)], ctx).chance, FULL, 'players to watch: one full-match row is passed over');
  /* The text pack made on /pl, by the same rule. */
  const pack = (inMatch) => C.statPackMarkdown(C.statPack({ league: 'PL', leagueName: 'Made up', round: 9, roundWord: 'Gameweek', season: '', rows: [row(true)], fixtures: [], fxstats: {}, clubName: {}, inMatch }));
  assert.match(pack(true), /Highest-priced players, likely minutes allowed for: /); assert.match(pack(undefined), /Highest-priced players: /, 'the text pack claims it for the last page\'s numbers');
  assert.equal(S.IN_MATCH, true, 'share.js does not say it can tell the two chances apart');
  /* And the pages hand the flag over. */
  const src = read('today.html');
  assert.match(today('forCard'), /inMatch: p\.inMatch/, 'today.html: a card made from a match loses what its chances are');
  assert.match(today('strongestRows'), /inMatch: p\.inMatch/, 'today.html: the week ahead');
  assert.match(today('streakRows'), /inMatch: /, 'today.html: the streaks');
  assert.match(today('bookedCardFor'), /inMatch: r\.inMatch/, 'today.html: the streaks card');
  /* A page beside the last share.js offers no card, because that one would say a
     full match under these numbers. */
  const gate = /var OLD_FILES = ([^\n]+);/.exec(src)[1], plGate = /\nconst SHEET_OK=([^\n]+);/.exec(read('index.html'))[1];
  const core = { resultsTo: 1, squadStatus: 1 }, share = { leagueCards: 1, IN_MATCH: true };
  assert.deepEqual([share, { leagueCards: 1 }].map((s) => !!vm.runInNewContext(gate, { S: s, C: core })), [false, true], 'today.html makes cards with the last share.js');
  const plOk = (s, m) => !!vm.runInNewContext(plGate, { OPENED: Date.now(), window: { PLDShare: s, CornersCore: {}, PLModel: m }, PLDCore: core });
  assert.deepEqual([plOk(share, { IN_MATCH: true }), plOk({ leagueCards: 1 }, { IN_MATCH: true }), plOk(share, {})], [true, false, false], '/pl makes cards with the last share.js or plmodel.js');
}
ok('a card says what its chances are, and beside the last release\'s files none is made');

/* ---- 5. the connector ------------------------------------------------------- */
{
  const D = await import('../netlify/lib/desk.mjs'), A = await import('./accas.mjs');
  for (const [why, sheets] of Object.entries(SHEETS)) {
    const L = { code: 'PL', players: PLAYERS, refs: REFS, fixtures: [FX], fxstats: null, clubs: [], model: MODEL, sim: null, injuries: [] };
    A.PRICING.prepare(L);
    /* The sheets the connector reads, for as long as this takes. */
    const had = A.SHEETS[7]; if (sheets) A.SHEETS[7] = sheets[7]; else delete A.SHEETS[7];
    const g = { L, pl: L.pl, plDraw: null, players: PLAYERS, refs: REFS, fixtures: [FX], injuries: [] }, M = L.pl;
    const p = page('PL', sheets), b = M.board('AAA', 'BBB', REF, false, undefined, undefined, rolesOf(sheets), 9);
    for (const [k, club] of [['home', 'AAA'], ['away', 'BBB']]) {
      const sp = D._price(g, FX, club), by = Object.fromEntries(b[k].all.map((r) => [r.p.n, r]));
      assert.equal(sp.rows.length, 16);
      for (const r of sp.rows) { near(r.prob, by[r.p.n].prob, `the connector, ${why}: ${r.p.n}`); near(r.full, by[r.p.n].full, `the connector, ${why}: ${r.p.n}'s full-match chance`); }
      assert.deepEqual(sp.rows.map((r) => r.prob), sp.rows.map((r) => r.prob).sort((x, y) => y - x), `the connector, ${why}: not likeliest first`);
      assert.deepEqual(sp.ps, b[k].ps, `the connector, ${why}: his minutes are counted twice in the total`);
      if (!sheets) assert.deepEqual(Array.from(p[k].top, (t) => t.p.n), sp.rows.slice(0, 4).map((r) => r.p.n), `the connector, ${why}: not the page's order`);
    }
    if (had) A.SHEETS[7] = had; else delete A.SHEETS[7];
  }
  const src = read('netlify/lib/desk.mjs');
  assert.ok((src.match(/fullMatch\((c|row)\)/g) || []).length >= 3 && /prob_full_match/.test(src), 'the connector does not name the full-match chance in its picks, its fixture and its player');
  assert.match(read('netlify/functions/mcp.mjs'), /prob_full_match/, 'the connector does not say what the full-match number is');
}
ok('the connector gives the page\'s chance, and the full-match one under its own name');

/* ---- 6. the pages say which is which --------------------------------------- */
{
  const src = read('today.html');
  assert.ok((src.match(/chanceNote\(\)/g) || []).length >= 5 && /likely minutes [\s\S]*full match/.test(today('chanceNote')), 'the shared pages do not say what a chance is, or that the Premier League page has another');
  const p = read('index.html');
  assert.match(lift('index.html', 'fixtureCardHtml', ''), /class="cand-basis faint">Chance of a card if he plays the full match\./, 'a match on /pl does not say its chances are for a full match');
  for (const [what, re] of [['the players table', /title="[^"]*if he plays the full match[^"]*"><button data-sort="ip"/], ['the key', /50%\+ chance of a card if he plays the full match/], ['the guide', /playing time/]]) assert.match(p, re, `/pl: ${what} does not say which chance it is`);
}
/* SOME MEN ARE IN THE TOTAL AND ON NO LIST. Said once under the likeliest players, on
   Today, /matches, /match, /europe and the three league pages, and only when it is true. */
{
  const man = (n, y) => ({ c: 'AAA', n, p: 'MF', min: y == null ? 0 : 900, yc: y, y: y && y / 10, _y90: y == null ? null : 0.2 });
  const share = (p) => p.m ?? 900; share.full = () => 9900;
  const side = (men) => C.sideCards({ players: men, share, club: 'AAA', factor: 1, opponent: 1 });
  const ours = Array.from({ length: 11 }, (_, i) => man(`P${i}`, 2)), said = C.unlistedNote([side(ours), side([...ours.slice(1), man('New', null)])]);
  assert.equal(said, ' Some players count in the match total but are not listed, because we have no booking record for them.');
  assert.equal(C.unlistedNote([side(ours), side(ours)]), '', 'it is said when everyone is listed');
  assert.equal(C.unlistedNote([side(ours.slice(1)), null]), '', 'a gap in our list is not a man with no record');
  const page = read('today.html'), body = (n) => lift('today.html', n, '  ');
  const own = vm.runInContext(`(${body('unlistedNote').trim()})`, vm.createContext({ C }));
  assert.equal(own([{ home: side(ours), away: side([...ours.slice(1), man('New', null)]) }]), said);
  assert.equal(vm.runInContext(`(${body('unlistedNote').trim()})`, vm.createContext({ C: {} }))([]), '', 'an older core.js stops the page');
  for (const [fn, re] of [['matchHTML', /unlistedNote\(\[p\]\)/], ['renderEurope', /unlistedNote\(TIES\)/]]) assert.match(body(fn), re, `${fn} does not say that some players are not listed`);
  assert.equal((page.match(/chanceNote\(\)\s*\+ unlistedNote\((rows|keys\.reduce)/g) || []).length, 2, 'Today or the match list does not say that some players are not listed');
  for (const f of ['eflc.html', 'laliga.html', 'seriea.html']) assert.match(read(f), /\$\('#mdNote'\)\.textContent = 'Ranked[^;]*C\.unlistedNote\(list\.reduce/, `${f}: does not say that some players are not listed`);
}
ok('a page says when some players are in the total and on no list');

/* /pl's own percentages assume a full match, so no page may say that they compare
   directly with another league's. */
{
  const files = readdirSync(root).filter((f) => f.endsWith('.html'));
  for (const f of files) {
    const text = read(f).replace(/\s+/g, ' ');
    /* In any words: "compare directly", "directly comparable", "compared directly".
       Two lines
       are about other things: rates from one division, and yellows in two places. */
    for (const m of text.replace(/Same division, directly comparable\.|so the two numbers are directly comparable\./g, (x) => ' '.repeat(x.length)).matchAll(/compar\w*\s+(?:\w+\s+){0,2}directly|directly\s+(?:\w+\s+)?compar|like[- ]for[- ]like|\b(?:same|equal|common) (?:basis|footing|yardstick)\b|\bon a par\b|compar\w*\s+(?:\w+\s+){0,4}(?:the|all|our) four (?:leagues|divisions)|(?:the|all|our) four (?:leagues|divisions)(?:\s+\w+){0,3}\s+compar/gi)) {
      const near_ = text.slice(m.index, m.index + 330);
      assert.ok(f !== 'index.html', '/pl says its percentages compare directly with another league');
      assert.ok(/^[^;]{0,60}chanceNote\(\)/.test(near_) || /the Premier League page[^.]*full match/i.test(near_), `${f}: says the percentages compare directly, and not that the Premier League page's do not`);
    }
  }
  const tour = /sel:"\.leaguebar"[^\n]*/.exec(read('index.html'))[0];
  assert.match(tour, /full match/); assert.match(tour, /likely minutes/);
  for (const f of ['eflc.html', 'laliga.html', 'seriea.html']) {
    const key = /\['P\(card\)',[^\n]*/.exec(read(f))[0], step = /sel: '\.leaguebar'[\s\S]*?\},/.exec(read(f))[0];
    for (const [what, t] of [['the key', key], ['the tour', step]]) { assert.match(t, /full match/, `${f}: ${what}`); assert.match(t, /likely minutes/, `${f}: ${what}`); }
  }
}
ok('no page says that /pl\'s own percentages compare directly');
ok('the shared pages say what a chance is, and /pl says its own are for a full match');
console.log('check-one-basis: a player has one chance in a match, wherever it is shown');
