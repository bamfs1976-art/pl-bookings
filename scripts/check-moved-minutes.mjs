#!/usr/bin/env node
/* Whose minutes are they? A player up from the division below (EFL in the Premier
 * League's squads, L1, SEG and SB in the others) carries LAST season's minutes
 * there, and his share of a match was read off them as if they were this
 * season's. So a man who has not played all season, or has left, took a full
 * share of his side's cards, and his chance was on the lists.
 *
 * Every squad, record and team sheet here is made up.
 *
 *     node scripts/check-moved-minutes.mjs
 */
import { readFileSync } from 'node:fs';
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
const PLModel = globalThis.PLModel;
const near = (a, b, why, by = 1e-12) => assert.ok(Math.abs(a - b) <= by, `${why}: ${a}, not ${b}`);
const ok = (t) => console.log('  ok  ' + t);
const plain = (x) => JSON.parse(JSON.stringify(x));
const lift = (page, name, pad) => {
  /* The shared pages' pricing is in a file of its own, which today.html loads. */
  const src = read(page) + (page === 'today.html' ? read('assets/pricing.js') : ''), at = src.indexOf(`\n${pad}function ${name}(`);
  assert.ok(at >= 0, `${page} has lost ${name}`);
  const one = src.slice(at + 1, src.indexOf('\n', at + 1));
  return /\}\s*$/.test(one) ? `\n${one}\n` : src.slice(at, src.indexOf(`\n${pad}}\n`, at) + pad.length + 3);
};
const today = (...names) => names.map((n) => lift('today.html', n, '  ')).join('');
const pl = (...names) => names.map((n) => lift('index.html', n, '')).join('');

/* ---- the made-up league ---------------------------------------------------- */
/* Twelve rounds in. AAA has fourteen men on this season's minutes and three who
   came up from the division below: None has not played, Some has played a
   little, and Unknown has played but nobody wrote down for how long. */
const WORDS = ['Ash', 'Birch', 'Cedar', 'Dogwood', 'Elm', 'Fir', 'Gorse', 'Hazel', 'Ivy', 'Juniper', 'Kapok', 'Larch', 'Maple', 'Oak'];
const called = (c, i) => `${c[0]}. ${WORDS[i]}${c.toLowerCase()}`;
const POS = ['GK', 'DF', 'DF', 'DF', 'MF', 'MF', 'MF', 'FW', 'FW', 'DF', 'MF', 'FW', 'DF', 'MF'];
const man = (c, i, more) => ({ n: called(c, i), c, p: POS[i % 14], min: 1080 - i * 60, yc: 1 + (i % 4), y: 0.1 + i * 0.01, f: 1, fw: 1, r: 1.2, ls: false, b: 'PL', lyc: 0, ph: `https://x.test/players/${c === 'AAA' ? 100 + i : 200 + i}.png`, ...more });
const up = (c, w, id, more) => ({ n: `${c[0]}. ${w}`, c, p: 'MF', min: 2500, yc: 9, y: 0.32, f: 2, fw: 1, r: 2.6, ls: false, b: 'EFL', lyc: 0, ph: `https://x.test/players/${id}.png`, ...more });
const eleven = (c, n = 14) => Array.from({ length: n }, (_, i) => man(c, i));
const NONE = up('AAA', 'None', 901), SOME = up('AAA', 'Some', 902), UNKNOWN = up('AAA', 'Unknown', 903);
const PLAYERS = [...eleven('AAA'), NONE, SOME, UNKNOWN, ...eleven('BBB')];
const LEDGER = { season: '2030-31', rounds: 12, players: [], form: { 'AAA|A. Some': '000', 'AAA|A. Unknown': '00' }, apps: [
  { c: 'AAA', n: 'Aaron Some', r: [3, 9, 11], f: [0, 0, 0], m: [null, 30, 20], id: 902 },
  { c: 'AAA', n: 'Abel Unknown', r: [2, 4], f: [0, 0], m: [null, null], id: 903 },
  /* The same man's games for another club are not a share of this one's. */
  { c: 'BBB', n: 'Aaron Some', r: [1], f: [0], m: [90], id: 902 }] };
/* The league's list of matches: twelve rounds played, and the one priced here. */
const PAST = Array.from({ length: 12 }, (_, i) => ({ id: 100 + i, h: 'DDD', a: 'EEE', r: i + 1, d: new Date(Date.UTC(2030, 7, 10 + i * 7)).toISOString(), st: 'FT' }));
const REF = { n: 'R. Whistle', ypg: 4.4, cpf: 0.19, matches: 9, red: 0.1 }, REFS = [REF, { n: 'S. Mild', ypg: 3.1, cpf: 0.14, matches: 9, red: 0.05 }];
const FX = { id: 7, h: 'AAA', a: 'BBB', r: 13, d: '2031-02-01T15:00:00Z', st: 'NS', ref: REF.n };
const LIST = [...PAST, FX];
const MODEL = { shrink: { ycMean: {}, ycLeague: 0.18, foulMean: {}, foulLeague: 1.1, strengthMatches: 6 }, nbFouls: { dispersion: 4 } };
const first = (c, from, to) => Array.from({ length: to - from }, (_, i) => called(c, from + i));
const SHEET = { 7: { AAA: { start: [...first('AAA', 0, 10), 'A. None'], sub: first('AAA', 10, 13) }, BBB: { start: first('BBB', 0, 11), sub: first('BBB', 11, 14) } } };
const names = (c) => PLAYERS.filter((p) => p.c === c).map((p) => p.n);
const ROLES = { home: C.lineupRoles(SHEET[7].AAA, names('AAA')), away: C.lineupRoles(SHEET[7].BBB, names('BBB')) };
assert.equal(ROLES.home['A. None'], 'start', 'the made-up sheet does not name him');
const maker = (o = {}) => PLModel.create({ model: MODEL, sim: null, refs: REFS, players: PLAYERS, magnet: () => 1, ledger: LEDGER, fixtures: LIST, ...o });
const boardOf = (M, roles) => M.board('AAA', 'BBB', REF, false, undefined, undefined, roles || null, 13);
const who = (rows) => rows.map((r) => r.p.n);

/* ---- 1. the minutes -------------------------------------------------------- */
{
  assert.equal(typeof C.shareMinutes, 'function', 'core.js cannot say whose minutes they are');
  const of = (players, ledger) => { const f = C.shareMinutes(players, ledger); return (p) => f(p); };
  const now = of(PLAYERS, LEDGER);
  assert.deepEqual([NONE, SOME, UNKNOWN].map(now), [0, 50, 0], 'none, some and unknown minutes this season');
  for (const p of PLAYERS) if (p.b === 'PL') assert.equal(now(p), p.min, `${p.n} has this season's minutes already`);
  /* The live feed is on one page only. */
  assert.equal(now({ ...NONE, sm: 400, live: { min: 700, yc: 3, st: 'a' }, liveRate: true }), 0, 'the live feed moves his share, so /pl and /cards differ');
  assert.equal(now({ ...NONE, ph: null }), 0, 'no number to look him up by');

  /* THE START OF THE SEASON. Until the squads turn over to this season's record,
     after about six rounds, every row in the file is last season's. */
  const early = PLAYERS.map((p) => (p.b === 'PL' ? { ...p, min: p.min * 3 } : p));
  for (const rounds of [0, 1, 3, 5, 6]) {
    const f = of(early, { ...LEDGER, rounds });
    assert.deepEqual(early.map(f), early.map((p) => p.min), `round ${rounds}: this season's games are set against last season's`);
  }
  for (const L of [null, undefined, {}, { rounds: 0 }]) assert.deepEqual(PLAYERS.map(of(PLAYERS, L)), PLAYERS.map((p) => p.min), 'with no record of this season his minutes are taken from him');
  /* Hardly anybody's minutes in the file, and no round played: still last season's. */
  const few = PLAYERS.map((p) => (p.b === 'PL' ? { ...p, min: 90 } : p));
  assert.equal(of(few, { ...LEDGER, rounds: 0 })(NONE), 2500, 'his minutes are taken from him before a ball is kicked');
  /* The day the squads turn over, and the last day of a season. */
  for (const [rounds, most] of [[6, 540], [7, 540], [6, 630], [38, 3420]]) {
    const t = PLAYERS.map((p) => (p.b === 'PL' ? { ...p, min: Math.round(p.min / 1080 * most) } : p));
    assert.equal(of(t, { ...LEDGER, rounds })(NONE), 0, `round ${rounds}, busiest man ${most}: last season's minutes are still used`);
  }

  /* LAST SEASON'S LEDGER, still there in August. It is 38 rounds long, so by itself
     it would say that a full season's minutes are this season's. */
  const next = (n) => [...Array.from({ length: n }, (_, i) => ({ id: i, h: 'AAA', a: 'BBB', r: i + 1, d: `2031-08-${10 + i * 7}T14:00:00Z`, st: 'FT' })), { id: 9, h: 'AAA', a: 'BBB', r: n + 1, d: '2031-09-20T14:00:00Z', st: 'NS' }];
  const old = { ...LEDGER, rounds: 38 };
  for (const n of [0, 2]) assert.deepEqual(early.map((p) => C.shareMinutes(early, old, next(n))(p)), early.map((p) => p.min), `${n} rounds in: last season's ledger is read as this one's`);
  /* The builder writes the new season on the old rounds until it has caught up. */
  assert.equal(C.shareMinutes(early, { ...old, season: '2031-32' }, next(2))(NONE), 2500, 'a new label on last season\'s 38 rounds is believed');
  assert.equal(C.shareMinutes(PLAYERS, { ...LEDGER, season: '2029-30' }, LIST)(NONE), 2500, 'a ledger from another season is read');
  assert.equal(C.shareMinutes(PLAYERS, LEDGER, LIST)(NONE), 0, 'this season\'s ledger is not read');
  /* A caller without the list, or with one that has no dates, goes by the ledger. */
  for (const none of [undefined, null, [], [{ r: 1 }]]) assert.equal(C.shareMinutes(PLAYERS, LEDGER, none)(NONE), 0, 'without the list of matches the rule stops');

  /* A SIDE IS NEVER EMPTIED. A promoted club with ten men on this season's
     minutes cannot be read off them, so all its men stay on one record. */
  const thin = (n) => [...eleven('CCC', n), ...Array.from({ length: 12 }, (_, i) => up('CCC', `Up${i}`, 950 + i)), ...eleven('BBB')];
  const kept = thin(10), turned = thin(11);
  assert.deepEqual(kept.map(of(kept, LEDGER)), kept.map((p) => p.min), 'a side is emptied');
  assert.ok(turned.filter((p) => p.b === 'EFL').every((p) => of(turned, LEDGER)(p) === 0), 'a club with eleven men on this season\'s minutes still uses last season\'s');
}
ok('his minutes are this season\'s once the squads are, last season\'s before that, and no side is emptied');

/* ---- 2. the shared model --------------------------------------------------- */
const without = PLAYERS.filter((p) => p !== NONE && p !== UNKNOWN).map((p) => (p === SOME ? { ...p, share: 50 } : p));
{
  const M = maker(), b = boardOf(M);
  assert.deepEqual(who(b.home.all).filter((n) => /None|Unknown/.test(n)), [], 'a man with no minutes this season is on the list');
  assert.ok(who(b.home.all).includes('A. Some'), 'a man who has played a little has gone');
  /* Worked out here: the same chances, over the minutes there are. */
  const c = M.candidates('AAA', 'BBB', REF, false, undefined, 13), mine = c.filter((x) => x.p.c === 'AAA' && x.p !== NONE && x.p !== UNKNOWN);
  const want = byHand(C.minuteWeights(mine.map((x) => (x.p === SOME ? 50 : x.p.min)), 11)).share.map((x, i) => x * mine[i].prob);
  assert.equal(b.home.ps.length, want.length); b.home.ps.forEach((x, i) => near(x, want[i], 'the home chances', 1e-8));
  assert.deepEqual(b.home.all.map((r) => r.prob), plain(b.home.ps), 'a list and its total are on different minutes');
  near(b.home.ps.reduce((x, y) => x + y, 0), b.expectedHome, 'the names do not add up to the total', 0.0051);
  const old = boardOf(maker({ ledger: null }));
  assert.deepEqual(plain(b.away), plain(old.away), 'the other side has moved');
  assert.ok(old.home.all.length === 17 && old.expected !== b.expected, 'the made-up league does not show the fault');
  /* His rate may still rest on the old figures. */
  near(b.home.all.find((r) => r.p === SOME).full, old.home.all.find((r) => r.p === SOME).full, 'his full-match chance has moved');

  /* NAMED ON THE TEAM SHEET. Then the sheet says what he plays. */
  const s = boardOf(M, ROLES), was = boardOf(maker({ ledger: null }), ROLES);
  assert.equal(s.xi, true);
  for (const k of ['expected', 'expectedHome', 'expectedAway', 'over', 'bothCarded', 'bothTwo']) assert.deepEqual(s[k], was[k], `a team sheet: ${k} has moved`);
  const on = (x) => x.home.all.find((r) => r.p === NONE);
  assert.ok(on(s) && on(s).prob > 0, 'he starts, and he is not on the list'); assert.equal(on(s).prob, on(was).prob, 'he starts, and his chance is not off the sheet');
  assert.ok(!who(s.home.all).includes('A. Unknown'), 'a man not on the sheet, with no minutes, is on the list');
  assert.ok(who(boardOf(M, { home: ROLES.home, away: null }).home.all).every((n) => n !== 'A. None'), 'one sheet of two is used');
  assert.ok(boardOf(maker({ players: PLAYERS.map((p) => (p.b === 'PL' ? { ...p, min: p.min * 3 } : p)), ledger: { ...LEDGER, rounds: 2 } })).home.all.some((r) => r.p.n === 'A. None'), 'he has gone at the start of the season');
}
ok('no minutes, no share: he is on no list and in no total, unless the team sheet names him');

/* ---- 3. the shared pages --------------------------------------------------- */
function page(code, { sheets = null, bookings = LEDGER, models = PLModel } = {}) {
  const box = vm.createContext({ C, PLModel: models, OPENED: Date.now(), window: { PLModel: models }, SHRINK_MATCHES: 6, console });
  vm.runInContext(today('prepare', 'refFactor', 'rolesFor', 'sideProbs', 'inMatch', 'magnetFor', 'price', 'europeSide'), box);
  box.L = { code, players: PLAYERS.map((p) => ({ ...p })), refs: REFS, fixtures: LIST, fxstats: null, clubs: [{ short: 'AAA' }, { short: 'BBB' }], CLUBS: [{ short: 'AAA' }, { short: 'BBB' }], model: MODEL, sim: null, bookings };
  box.fx = FX; box.XI_SHEETS = sheets;
  const p = vm.runInContext('prepare(L); price(L, fx)', box);
  p.europe = vm.runInContext("europeSide(L, 'AAA', true, 1)", box);
  return p;
}
const chances = (rows) => Object.fromEntries(Array.from(rows, (r) => [r.p.n, r.prob]));
{
  const M = maker();
  for (const [why, sheets, roles] of [['no sheet', null, null], ['team sheets', SHEET, ROLES]]) {
    const p = page('PL', { sheets }), b = boardOf(M, roles);
    assert.equal(p.m.expected, b.expected, `/matches, ${why}: another total`);
    assert.deepEqual(chances(p.home.all), chances(b.home.all), `/matches, ${why}: other names`);
  }
  /* A European tie has the club's minutes and never a sheet. */
  const e = page('PL').europe;
  assert.ok(e.all.length === 15 && !/None|Unknown/.test(Array.from(e.all, (r) => r.p.n).join()), '/europe lists a man with no minutes');
  const m = byHand(C.minuteWeights(without.filter((p) => p.c === 'AAA').map((p) => p.share || p.min), 11)).share, at = without.filter((p) => p.c === 'AAA').findIndex((p) => p.n === 'A. Some');
  const some = Array.from(e.all).find((r) => r.p.n === 'A. Some'); near(some.prob, some.full * m[at], '/europe: his share', 1e-8);
  /* It hands over the record and the list of matches: a record from another season
     is not read, and only the two together say so. */
  assert.ok(who(Array.from(page('PL', { bookings: { ...LEDGER, season: '2029-30' } }).home.all)).includes('A. None'), '/matches reads another season\'s record');
  /* The other three leagues ask the same function whose minutes count, and weigh
     exactly what it says. Whether it changes anything is up to that function. */
  for (const code of ['EFLC', 'LL', 'SA']) for (const bookings of [LEDGER, null]) {
    const p = page(code, { bookings }), got = p.home, share = C.shareMinutes(PLAYERS, bookings, LIST), men = Array.from(got.all, (r) => r.p);
    const h = byHand(C.minuteWeights(men.map((p) => share(PLAYERS.find((q) => q.n === p.n && q.c === p.c))), 11));
    assert.ok(men.length > 11);
    men.forEach((q, i) => near(got.all[i].prob, h.plays[i] * (C.pCardFromLambda(C.cardLambda(q._y90, h.mins[i] * 90, { ref: p.factor })) || 0),
      `${code}: ${q.n} is not weighed on the minutes PLDCore.shareMinutes gives`, 1e-8));
  }
  /* Beside the last plmodel.js the names and the total are both the old ones. */
  const OLD = { create: (o) => { const N = PLModel.create({ ...o, ledger: null }); return { ...N, shareMin: undefined, board: (...a) => { const b = N.board(...a); delete b.home; delete b.away; return b; } }; } };
  const o = page('PL', { models: OLD }); near(Array.from(o.home.ps).reduce((x, y) => x + y, 0), o.m.expectedHome, 'beside the last plmodel.js the names do not add up', 0.0051);
}
ok('/cards, /matches and /europe follow it, and the other three leagues ask it too');

/* ---- 4. the Premier League page -------------------------------------------- */
{
  /* The live feed has minutes for every one of them. They must not be added. */
  const live = PLAYERS.map((p) => ({ ...p, live: { st: 'a', min: 1000, yc: 2 }, sm: 1000, sc: 2 }));
  const box = vm.createContext({ PLDCore: C, C, PL_PLAYERS: live, PL_LEDGER: LEDGER, MODEL, MODEL_OK: true, SIM: null, SIM_MODEL: null, CARD_MODEL: MODEL, REFS, XI_SHEETS: null, OPENED: Date.now(), window: { PLModel, CARD_MODEL: MODEL, SIM_MODEL: null }, PLModel, PL_FIXTURES: LIST, PL_CARD_MODEL: null, PL_SHARE: null,
    simFor: () => null, rEff: (p) => p.r, pImp: () => 0.2, fEff: (p) => p.f, fixtureProb: (p) => (p.b === 'EFL' ? 0.4 : 0.2), plMagnet: () => ({ value: 1 }), refNameFor: () => REF.n, refIsAppointed: () => true });
  vm.runInContext('var PL_INJ = { rows: [], ok: true };' + pl('plOwn', 'plMarks', 'plOutOf', 'plShareMin', 'plPlays', 'gwCandidates', 'rolesFor', 'plBoardSides', 'teamFoulBoard', 'plCardModel', 'plPricedRow'), box);
  const run = (s) => vm.runInContext(s, box), list = () => Array.from(run("gwCandidates('AAA','BBB',null,false)"), (c) => c.p.n);
  assert.deepEqual([list().includes('A. None'), list().includes('A. Unknown'), list().includes('A. Some')], [false, false, true], '/pl: who is on the match list');
  const S = run("plBoardSides('AAA','BBB',null,false,1)"), hc = Array.from(S.hc);
  const w = byHand(C.minuteWeights(hc.map((c) => (c.p.n === 'A. Some' ? 50 : c.p.min)), 11)).share;
  hc.forEach((c, i) => near(S.hp[i], c.prob * w[i], `/pl: ${c.p.n}'s share`, 1e-8));
  /* The fouls beside the cards are the same eleven men. */
  const mus = ['AAA', 'BBB'].flatMap((c) => { const s = live.filter((p) => p.c === c && !/None|Unknown/.test(p.n)); return byHand(C.minuteWeights(s.map((p) => (p.n === 'A. Some' ? 50 : p.min)))).share.map((x, i) => x * s[i].f); });
  near(run("teamFoulBoard('AAA','BBB')").expected, C.sumNegBin(mus.filter((x) => x > 0), 4).mu, '/pl: expected fouls', 1e-6);
  /* A card made there is the card on /cards. */
  box.fixtureMeta = () => ({ h: 'AAA', a: 'BBB', ref: REF, rf: 1.1, derby: false, heat: 4, board: { expected: 4.3, over: {} } }); box.f = { id: 1, event: 13, kickoff_time: FX.d };
  for (const sheets of [null, SHEET]) {
    box.XI_SHEETS = sheets;
    assert.deepEqual(chances(run('plPricedRow(f, undefined, true)').home.top), chances(page('PL', { sheets }).home.all), `/pl: a card is not the one on /cards, ${sheets ? 'team sheets' : 'no sheet'}`);
  }
  assert.ok(list().includes('A. None'), '/pl: he starts, and he is not on the match list');
  box.XI_SHEETS = { 7: { AAA: SHEET[7].AAA } }; assert.ok(!list().includes('A. None'), '/pl: one sheet of two is used');
  box.XI_SHEETS = null;
  box.PL_LEDGER = { ...LEDGER, season: '2029-30' }; box.PL_SHARE = null; assert.ok(list().includes('A. None'), '/pl reads another season\'s record');
  box.PL_LEDGER = LEDGER;
  /* A core.js from before the last release: the page prices as it did. */
  box.PLDCore = { ...C, shareMinutes: undefined }; box.PL_SHARE = null; assert.ok(list().includes('A. None'), '/pl stops beside the last core.js');
}
ok('/pl follows it in its lists, its totals, its fouls and its cards, and does not add the live minutes');

/* ---- 5. the connector ------------------------------------------------------- */
{
  const D = await import('../netlify/lib/desk.mjs'), A = await import('./accas.mjs');
  const L = { code: 'PL', players: PLAYERS, refs: REFS, fixtures: LIST, fxstats: null, clubs: [], model: MODEL, sim: null, injuries: [], bookings: LEDGER };
  A.PRICING.prepare(L); const M = L.pl, g = { L, pl: M, plDraw: null, players: PLAYERS, refs: REFS, fixtures: [FX], injuries: [] };
  const want = chances(boardOf(maker()).home.all);
  assert.deepEqual(chances(D._price(g, FX, 'AAA').rows), want, 'the connector has other names');
  /* The league it and the record load, with who has played. */
  const real = A.loadLeague(A.LEAGUES.find((l) => l.code === 'PL'));
  assert.ok(real.bookings && Array.isArray(real.bookings.players || Object.keys(real.bookings)), 'the connector does not read who has played');
  assert.match(read('assets/pricing.js'), /PLModel\.create\(\{[\s\S]{0,400}\bledger: L\.bookings/, 'the connector does not tell the model');
  assert.match(read('assets/pricing.js'), /PLModel\.create\(\{[\s\S]{0,400}\binjuries: L\.injuries/, 'the model is not told who is out');
  assert.match(read('netlify/lib/desk.mjs'), /minutes_counted: g\.L\.shareMin\(p\)/, 'the connector does not say which minutes his share is from');
  assert.match(read('netlify/lib/desk.mjs'), /minutes: from\.mins, yellows: from\.yc/, 'the connector does not give the record the price is from');
  /* It reads the real files, so all four ledgers must be where it looks. */
  for (const f of ['pl', 'eflc', 'laliga', 'seriea']) assert.match(read(`data/${f}_bookings.js`), new RegExp(`const ${f.toUpperCase()}_BOOKINGS = `), `${f}: the connector would not find who has played`);
  for (const l of A.LEAGUES) assert.ok(A.loadLeague(l).bookings, `${l.code}: the connector does not find who has played`);
  for (const l of A.LEAGUES) assert.ok(Array.isArray(A.loadLeague(l).injuries), `${l.code}: the record and the connector price without the list of who is out`);
}
ok('the connector follows it');

/* ---- 6. the other three leagues --------------------------------------------- */
/* Their squad files say who has played: `sm` is his minutes at this club this
   season, whether he has a rate or not. Every man gets that share and no more.
   AAA and BBB have played each other twelve times. AAA's file has all of its
   minutes; BBB's is short, as when a man has been sold. CCC came up together, so
   nobody there is on a row of this division. */
const DESKS = [['EFLC', 'L1', 'eflc.html'], ['LL', 'SEG', 'laliga.html'], ['SA', 'SB', 'seriea.html']];
const PLAYED = [...PAST.map((f) => ({ ...f, h: 'AAA', a: 'BBB' })), FX], K = C.SHRINK_MATCHES;
const sumOf = (xs) => Array.from(xs).reduce((a, b) => a + b, 0);
for (const [own, down, file] of DESKS) {
  const home = (c, n = 14) => eleven(c, n).map((p) => ({ ...p, b: own, sm: p.min, sc: p.yc }));
  const upTo = (c, w, id, sm, more) => ({ ...up(c, w, id), b: down, sm, sc: 1, ...more });
  const none = upTo('AAA', 'None', 901, 0), unknown = upTo('AAA', 'Unknown', 903, null), some = upTo('AAA', 'Some', 902, 400);
  const most = upTo('AAA', 'Riser', 904, 1000, { min: 200 });
  /* He changed clubs inside the division: 90 minutes and two cards for the old one,
     900 minutes and two here. */
  const mover = { ...man('AAA', 13), n: 'A. Mover', b: own, min: 90, yc: 2, sm: 900, sc: 2 };
  /* One bought in January, whose games were all for the club he left. */
  const bought = { ...man('AAA', 13), n: 'A. Bought', b: own, min: 700, sm: null };
  /* No record to rate him on. He plays, with six cards here already. */
  const fresh = { ...upTo('AAA', 'Fresh', 905, 800), b: 'NEW', min: 0, yc: null, y: null, sc: 6 }, idle = { ...fresh, n: 'A. Idle', sm: 0, sc: 0 };
  const together = Array.from({ length: 13 }, (_, i) => upTo('CCC', `Up${WORDS[i]}`, 950 + i, i < 12 ? 1000 - i * 50 : 0));
  const P = [...home('AAA', 13), none, unknown, some, most, mover, bought, fresh, idle, ...home('BBB', 13), ...together];
  const LG = { ...LEDGER, apps: [{ c: 'AAA', n: 'None', r: [1], f: [0], m: [90], id: 901 }] };
  const by = (list, l = LG, f = PLAYED) => C.shareMinutes(list, l, f), each = (list, l, f) => { const g = by(list, l, f); return list.map((p) => g(p)); };
  const now = by(P);
  assert.deepEqual([none, unknown, some, most, mover, bought, fresh, idle].map((p) => now(p)), [0, 0, 400, 1000, 900, 0, 800, 0], `${own}: the minutes his share is from`);
  for (const p of home('AAA', 13)) assert.equal(now(p), p.min);
  assert.equal(now(together[0]), 1000, `${own}: a club that came up together stays on last season's minutes`);
  /* These files say it themselves. No ledger is needed, but one from another
     season means the file cannot be trusted yet. */
  assert.equal(by(P, null, null)(none), 0); assert.equal(by(P, { ...LG, season: '2029-30' })(none), 2500, `${own}: another season's record is read`);
  /* The start of the season: every `min` is last season's. */
  for (const played of [0, 90, 450]) {
    const e = P.map((p) => ({ ...p, min: p.b === own ? 1080 * 3 : p.min, sm: Math.min(p.sm || 0, played) || (played ? 0 : null) }));
    assert.deepEqual(each(e), e.map((p) => p.min), `${own}, ${played} minutes in: this season's games are set against last season's`);
    { const side = C.sideCards({ players: e.map((p) => ({ ...p, _y90: 0.2 })), share: by(e), club: 'AAA', factor: 1 }); assert.ok(side.all.every((r) => r.y90 === 0.2), `${own}, ${played} minutes in: a rate is taken from this season's first games`); }
    assert.ok(!by(e).full || by(e).full('AAA') == null, `${own}, ${played} minutes in: a share is taken of this season's games`);
  }
  /* Eleven men on this season's minutes, or the club stays as it was. */
  const ten = P.map((p) => (p.c === 'CCC' && together.indexOf(p) >= 10 ? { ...p, sm: 0 } : p)), CC = ten.filter((p) => p.c === 'CCC');
  assert.deepEqual(CC.map((p) => by(ten)(p)), CC.map((p) => p.min), `${own}: a side is emptied`);
  assert.equal(by(ten).full('CCC'), null, `${own}: ten men's shares are taken of this season's games`);

  /* WHAT EACH MAN SHOULD GET, worked out here by itself. */
  const mean = {}; for (const q of ['GK', 'DF', 'MF', 'FW']) { const g = P.filter((p) => p.p === q && p.min > 0 && p.y != null); mean[q] = sumOf(g.map((p) => p.y * p.min)) / sumOf(g.map((p) => p.min)); }
  const rate = (p) => (p.min > 0 && p.yc != null ? C.shrinkRate(p.yc, p.min, mean[p.p], K) : null);
  const hope = (y, w) => C.pCardFromLambda(C.cardLambda(y, w * 90, { ref: 1, opponent: 1 }));
  const ALL = { AAA: 12460, BBB: 11880 };       // AAA's own minutes; twelve matches of eleven men
  assert.equal(sumOf(P.filter((p) => p.c === 'AAA').map((p) => now(p))), ALL.AAA); assert.deepEqual([now.full('AAA'), now.full('BBB')], [ALL.AAA, ALL.BBB], `${own}: the minutes a club has had`);
  const want = (c) => {
    const men = P.filter((p) => p.c === c && now(p) > 0), out = { all: {}, extra: 0 };
    const h = byHand(men.map((p) => now(p) * 11 / ALL[c]));
    /* The men on the list, over a whole match, for whoever is not on it. */
    out.each = sumOf(men.map((p, i) => (p === fresh ? 0 : -Math.log(1 - hope(rate(p), 1)) * h.share[i]))) / sumOf(men.map((p, i) => (p === fresh ? 0 : h.share[i])));
    for (const p of men) { const i = men.indexOf(p), v = h.plays[i] * hope(p === mover ? C.shrinkRate(2, 900, mean[p.p], K) : p === fresh ? mean.MF : rate(p), h.mins[i]); if (p === fresh) out.extra += v; else out.all[p.n] = v; }
    return out;
  };
  const same = (got, exp, why) => { assert.deepEqual(Object.keys(got).sort(), Object.keys(exp).sort(), `${why}: who is on the list`); for (const n of Object.keys(exp)) near(got[n], exp[n], `${why}: ${n}`, 1e-8); };

  /* THE PAGES. The league's own, /cards and /matches, /europe, and the connector. */
  const src = read(file), at = src.indexOf('  var shareMin = '); assert.ok(at > 0, `${file} does not say whose minutes they are`);
  const rule = src.slice(at, src.indexOf('\n\n', at));
  const deskBox = (sheets, core = C, ledger = LG) => {
    const box = vm.createContext({ C: core, INJURIES: { rows: [], ok: true }, PLAYERS: P.map((p) => ({ ...p, _y90: rate(p) })), LEDGER: ledger, FIXTURES: PLAYED, XI_SHEETS: sheets });
    vm.runInContext([lift(file, 'rolesFor', '  '), lift(file, 'sideProbs', '  '), rule].join('\n'), box);
    return (c) => vm.runInContext(`sideProbs('${c}', 1, XI_SHEETS && rolesFor({ id: 7 }, '${c}'), 1)`, box);
  };
  const todayBox = (sheets, core = C, ledger = LG) => {
    const box = vm.createContext({ C: core, OPENED: Date.now(), window: {}, SHRINK_MATCHES: K, console, L: { code: own, players: P.map((p) => ({ ...p })), refs: REFS, fixtures: PLAYED, fxstats: null, clubs: [], CLUBS: [], bookings: ledger } });
    vm.runInContext(today('prepare', 'refFactor', 'rolesFor', 'sideProbs', 'magnetFor', 'price', 'europeSide') + ';prepare(L)', box); box.XI_SHEETS = sheets;
    return (c, eu) => vm.runInContext(eu ? `europeSide(L, '${c}', true, 1)` : `sideProbs(L, '${c}', 1, XI_SHEETS && rolesFor(L, { id: 7 }, '${c}'), 1)`, box);
  };
  const D = await import('../netlify/lib/desk.mjs');
  /* The connector's league, put together as it does it, with these team sheets. */
  const A = await import('./accas.mjs');
  const desk = (sheets, fx) => {
    const L = { code: own, players: P.map((p) => ({ ...p })), refs: [], fixtures: PLAYED, fxstats: null, clubs: [], injuries: [], bookings: LG, model: null, sim: null }, had = A.SHEETS[7];
    A.PRICING.prepare(L); if (sheets) A.SHEETS[7] = sheets[7]; else delete A.SHEETS[7];
    try { return D._price({ L, pl: null, plDraw: null, players: L.players, refs: [], fixtures: PLAYED, injuries: [] }, fx, 'AAA'); } finally { if (had) A.SHEETS[7] = had; else delete A.SHEETS[7]; }
  };
  const every = (sheets, c) => [[file, deskBox(sheets)(c)], ['/cards', todayBox(sheets)(c)]];

  for (const c of ['AAA', 'BBB']) for (const [page_, s] of every(null, c)) {
    const w = want(c), why = `${own}, ${page_}, ${c}`;
    same(chances(s.all), w.all, why);
    const listed = sumOf(Object.values(w.all)) + w.extra;
    /* BBB: 9,360 of its 11,880 minutes are in the file. Whoever played the rest
       counts at the side's own average, and nobody listed is given them. */
    const gap = 11 - 9360 * 11 / 11880, L = w.each;
    const rest = c === 'AAA' ? 0 : [1, 1, gap - 2].map((x) => hope(0, 0) + 1 - Math.exp(-L * x)).reduce((a, b) => a + b, 0);
    assert.ok(gap > 2 && gap < 3); near(sumOf(s.ps), listed + rest, `${why}: the total`, 1e-7);
    assert.ok(Array.from(s.all).every((r) => r.share <= now(r.p) * 11 / ALL[c] + 1e-12), `${why}: a man is given more of the match than he has played`);
    assert.ok(!Array.from(s.top).some((r) => /Fresh|Idle|not in our list/.test(r.p.n)));
  }
  /* The man with one early card is not first on two cards in ninety minutes. */
  assert.ok(chances(deskBox(null)('AAA').all)['A. Mover'] < hope(rate(mover), 900 * 11 / ALL.AAA), `${own}: his rate is his old club's ninety minutes`);

  /* TEAM SHEETS. A starter with no rate plays his ninety minutes at the average. */
  const NEWMAN = { 7: { ...SHEET[7], AAA: { start: [...first('AAA', 0, 9), 'A. None', 'A. Fresh'], sub: first('AAA', 9, 12) } } };
  for (const [why, sheets] of [['team sheets', SHEET], ['a new man starts', NEWMAN]]) for (const [page_, s] of every(sheets, 'AAA')) {
    const roles = C.lineupRoles(sheets[7].AAA, P.filter((p) => p.c === 'AAA').map((p) => p.n)), got = chances(s.all), newMan = sheets === NEWMAN;
    assert.ok('A. None' in got && !('A. Fresh' in got) && !('A. Unknown' in got) && !('A. Idle' in got), `${own}, ${page_}, ${why}: who is on the list`);
    const m = Object.values(roles), W = C.xiWeights(m, 0), w = Object.fromEntries(Object.keys(roles).map((n, i) => [n, W[i]])); near(sumOf(W), 11, 'the sheet');
    for (const r of s.all) near(r.prob, hope(r.p.n === 'A. Mover' ? C.shrinkRate(2, 900, mean[r.p.p], K) : rate(r.p), w[r.p.n] || 0), `${own}, ${page_}, ${why}: ${r.p.n}`);
    near(sumOf(s.ps), sumOf(Object.values(got)) + (newMan ? hope(mean.MF, w['A. Fresh']) : 0), `${own}, ${page_}, ${why}: the total`, 1e-9);
  }
  /* One answer everywhere. Only the Championship has no opponent term to set. */
  for (const sheets of [null, SHEET, NEWMAN]) {
    const a = deskBox(sheets)('AAA'), b = todayBox(sheets)('AAA');
    assert.deepEqual(chances(a.all), chances(b.all), `${own}: its own page and /cards differ`); assert.deepEqual(Array.from(a.ps), Array.from(b.ps));
    if (own === 'EFLC') { const x = desk(sheets, { ...FX, ref: null }); assert.deepEqual(chances(x.rows), chances(a.all), `${own}: the connector differs`); assert.deepEqual(Array.from(x.ps), Array.from(a.ps), `${own}: the connector's total`); }
  }
  assert.deepEqual(chances(todayBox(null)('AAA', true).all), chances(deskBox(null)('AAA').all), `${own}: /europe differs`);
  /* Each page hands over the record and the list of matches. With a record from
     another season nothing may be counted, and only the two together say so. */
  for (const [page_, b] of [[file, deskBox], ['/cards', todayBox]]) assert.ok('A. None' in chances(b(null, C, { ...LG, season: '2029-30' })('AAA').all), `${own}, ${page_}: another season's record is read`);

  /* THE LIVE VIEW adds up to the same total. A man with no rate is named once he
     is booked, and not before. */
  {
    const s = deskBox(null)('AAA'), rows = (st) => C.inPlayRest('AAA', s.rest, st);
    near(sumOf(s.all.map((r) => r.prob)) + sumOf(rows({}).map((r) => r.pre)), sumOf(s.ps), `${own}: the live view's total`, 1e-9);
    assert.ok(!rows({}).some((r) => r.name === 'A. Fresh') && rows({ 'AAA|A. Fresh': { yc: 1 } }).some((r) => r.name === 'A. Fresh'), `${own}: the live view's names`);
    assert.match(lift(file, 'inPlayState', '  '), /x\.home\.rest \? C\.inPlayRest\(f\.h, x\.home\.rest, states\)\.concat\(C\.inPlayRest\(f\.a, x\.away\.rest, states\)\)/, `${file}: the live view leaves out men who are in the total`);
  }
  assert.match(src, /whyRate\(row\.p, row\)/, `${file}: the breakdown is not from the record the price is from`);

  /* Beside the core.js from before, a page prices as it did. */
  const OLD = { ...C, shareMinutes: undefined, sideCards: undefined };
  for (const b of [deskBox(null, OLD), todayBox(null, OLD)]) assert.ok(Array.from(b('AAA').all, (r) => r.p.n).includes('A. None'), `${own}: a page stops beside the last core.js`);

  /* THE CONNECTOR ON THE REAL FILES. The test above hands it the minutes, so this
     one sees that it works them out itself. */
  const L = A.LEAGUES.find((x) => x.code === own), real = A.loadConsts(L.data, [L.players])[L.players], fx = A.loadConsts(L.fixtures, [L.fx])[L.fx];
  { const box = { code: own, players: real, refs: [], fixtures: fx, clubs: [], bookings: null }; A.PRICING.prepare(box); }
  const led = L.players.replace('_PLAYERS', '_BOOKINGS'), share = C.shareMinutes(real, A.loadConsts(L.data.replace('_data.js', '_bookings.js'), [led])[led], fx);
  const ij = L.players.replace('_PLAYERS', '_INJURIES'), file_ = A.loadConsts(L.data.replace('_data.js', '_injuries.js'), [ij, `${ij}_BUILT`]), listed = C.injuryList(file_[ij], file_[`${ij}_BUILT`]);
  const next = fx.filter((f) => !C.isPlayed(f)).slice(-12); assert.ok(next.length || fx.every((f) => C.isPlayed(f)));
  for (const f of next) for (const c of [f.h, f.a]) {
    const w = Object.fromEntries(C.sideCards({ players: real, share, club: c, factor: 1, injuries: listed.rows, fxId: f.id }).all.map((r) => [r.p.n, r.weight]));
    for (const r of D._sidePrice(own, f.id, c, false).rows) near(r.weight, w[r.p.n], `${own}: the connector's share for ${r.p.n}`);
  }
}
assert.match(read('assets/pricing.js'), /C\.shareMinutes\(L\.players, L\.bookings, L\.fixtures\)/, 'the connector does not hand over the record and the list of matches');
ok('the Championship, La Liga and Serie A: each man\'s own share, rated or not, on every page and the connector');

/* ---- 7. the opponent, and one full match -------------------------------------- */
/* On the shared pages and the connector. BBB's opponents pick up many cards and AAA's
   few, so each side's chance has the OTHER side's factor in it. And a keeper with more
   minutes than his club's list of matches allows still plays one match, not more. */
{
  const A = await import('./accas.mjs'), D = await import('../netlify/lib/desk.mjs');
  const DONE = Array.from({ length: 12 }, (_, i) => ({ id: 200 + i, h: i % 2 ? 'AAA' : 'BBB', a: i % 2 ? 'BBB' : 'AAA', r: i + 1, d: PAST[i].d, st: 'FT' }));
  /* The factor waits for thirty matches, so two other clubs make up the number. */
  const MORE = Array.from({ length: 24 }, (_, i) => ({ id: 300 + i, h: 'DDD', a: 'EEE', r: i % 12 + 1, d: PAST[i % 12].d, st: 'FT' }));
  const drew = Object.fromEntries([...DONE.map((f) => [f.id, { AAA: { yc: 5 }, BBB: { yc: 1 } }]), ...MORE.map((f) => [f.id, { DDD: { yc: 3 }, EEE: { yc: 3 } }])]);
  for (const own of ['EFLC', 'LL', 'SA']) {
    const men = ['AAA', 'BBB'].flatMap((c) => eleven(c, 13).map((p, i) => ({ ...p, b: own, min: i ? p.min : 1300, sm: i ? p.min : 1300, sc: p.yc })));
    const L = { code: own, players: men, refs: REFS, fixtures: [...DONE, ...MORE, FX], fxstats: drew, clubs: [], injuries: [], bookings: LEDGER, model: null, sim: null };
    const had = A.SHEETS[7]; delete A.SHEETS[7]; A.PRICING.prepare(L);
    const p = A.PRICING.price(L, FX), t = C.drawTable(L.fixtures, drew, { before: FX.d }), of = (c) => (own === 'EFLC' ? 1 : C.magnetFactor(t, c).value);
    if (own !== 'EFLC') assert.ok(of('AAA') < 0.97 && of('BBB') > 1.03, 'the made-up opponents are alike, so this proves nothing');
    for (const [side, club, opp] of [['home', 'AAA', 'BBB'], ['away', 'BBB', 'AAA']]) {
      const sp = D._price({ L, pl: null, plDraw: null, players: men, refs: REFS, fixtures: L.fixtures, injuries: [] }, FX, club);
      assert.equal(p[side].all.length, 13);
      for (const [where, rows] of [['the shared pages', p[side].all], ['the connector', sp.rows]]) for (const [i, r] of Array.from(rows).entries()) {
        const h = byHand(Array.from(rows, (x) => Math.min(1, x.p.sm / 1080))); assert.ok(r.weight <= 1, `${own}, ${where}: ${r.p.n} plays more than a full match`);
        near(r.weight, h.share[i], `${own}, ${where}: ${r.p.n}'s share`, 1e-6);
        near(r.prob, h.plays[i] * C.pCardFromLambda(C.cardLambda(r.p._y90, h.mins[i] * 90, { ref: p.factor, opponent: of(opp) })), `${own}, ${where}: ${r.p.n} is not priced against ${opp}`, 1e-6);
      }
    }
    if (had) A.SHEETS[7] = had;
  }
}
ok('each side is priced against the other, and nobody plays more than one match');
console.log('check-moved-minutes: a player\'s share of a match comes from this season\'s minutes');
