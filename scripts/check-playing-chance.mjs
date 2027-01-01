#!/usr/bin/env node
/* A player's chance allows for the chance that he does not play.
 *
 * His share of the minutes, and an OUT or DOUBT mark for that match, say how likely
 * he is to play. What the absent leave goes to their team-mates, so a side's minutes
 * add up as before. Every page, card and answer uses the one rule in assets/core.js.
 *
 * Every squad, list and team sheet here is made up. At the end the code is broken on
 * purpose, one fault at a time, and this check must notice each one.
 *
 *     node scripts/check-playing-chance.mjs
 */
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { byHand } from './playing-by-hand.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(join(root, f), 'utf8');
const near = (a, b, why, by = 1e-8) => assert.ok(Math.abs(a - b) <= by, `${why}: ${a}, not ${b}`);
const add = (xs) => Array.from(xs).reduce((a, b) => a + b, 0);
const ok = (t) => console.log('  ok  ' + t);
/* How the shared pages price a match is in assets/pricing.js, which today.html loads. */
const text = (page, from = read) => from(page) + (page === 'today.html' ? from('assets/pricing.js') : '');
const lift = (page, name, pad, kind = '', src = text(page)) => {
  const at = src.indexOf(`\n${pad}${kind}function ${name}(`);
  assert.ok(at >= 0, `${page} has lost ${name}`);
  const one = src.slice(at + 1, src.indexOf('\n', at + 1));
  return /\}\s*$/.test(one) ? `\n${one}\n` : src.slice(at, src.indexOf(`\n${pad}}\n`, at) + pad.length + 3);
};
/* core.js and plmodel.js from their own text, so that a fault can be put in it. */
const build = (core, model) => {
  const box = vm.createContext({ console }); box.window = box; box.globalThis = box; box.self = box;
  vm.runInContext(core, box); vm.runInContext(model, box);
  /* How many names are folded while fn runs. */
  const folds = (fn) => { const P = vm.runInContext('String.prototype', box), was = P.normalize; let n = 0; P.normalize = function (f) { n++; return was.call(this, f); }; try { fn(); } finally { P.normalize = was; } return n; };
  /* How many times two names are set against each other while fn runs. */
  const pairs = (fn) => { const P = vm.runInContext('String.prototype', box), was = P.startsWith; let n = 0; P.startsWith = function (...a) { n++; return was.apply(this, a); }; try { fn(); } finally { P.startsWith = was; } return n; };
  return { C: box.PLDCore, PLModel: box.PLModel, folds, pairs };
};
const CORE = read('assets/core.js'), MODEL_JS = read('assets/plmodel.js');

/* ---- the made-up league ---------------------------------------------------- */
const WORDS = ['Ash', 'Birch', 'Cedar', 'Dogwood', 'Elm', 'Fir', 'Gorse', 'Hazel', 'Ivy', 'Juniper', 'Kapok', 'Larch', 'Maple', 'Oak', 'Pine', 'Quince', 'Rowan', 'Sorrel'];
const POS = ['GK', 'DF', 'DF', 'DF', 'DF', 'MF', 'MF', 'MF', 'FW', 'FW', 'FW', 'GK', 'DF', 'MF', 'FW', 'DF', 'MF', 'FW'];
const called = (c, i) => `${c[0]}. ${WORDS[i]}${c.toLowerCase()}`;
const squad = (c, b) => WORDS.map((_, i) => ({ n: called(c, i), c, p: POS[i], min: i < 11 ? 1000 - i * 45 : 420 - (i - 11) * 50, yc: 1 + (i % 4), y: 0.1 + i * 0.012, f: 1, fw: 1, r: 1.2, ls: false, b, lyc: 0 }));
const REF = { n: 'R. Whistle', ypg: 4.4, cpf: 0.19, matches: 9, red: 0.1 }, REFS = [REF, { n: 'S. Mild', ypg: 3.1, cpf: 0.14, matches: 9, red: 0.05 }];
const FX = { id: 7, h: 'AAA', a: 'BBB', r: 13, d: '2031-02-01T15:00:00Z', st: 'NS', ref: null };
const PAST = Array.from({ length: 12 }, (_, i) => ({ id: 100 + i, h: 'AAA', a: 'BBB', r: i + 1, d: new Date(Date.UTC(2030, 7, 10 + i * 7)).toISOString(), st: 'FT' }));
const LIST = [...PAST, FX];
const MODEL = { shrink: { ycMean: {}, ycLeague: 0.18, foulMean: {}, foulLeague: 1.1, strengthMatches: 6 }, nbFouls: { dispersion: 4 } };
const row = (i, type = 'Missing Fixture', fx = 7, c = 'AAA') => ({ c, n: called(c, i), type, reason: 'Knock', fx });
const OUT = 2, DOUBT = 5;
const ROWS = [row(OUT), row(DOUBT, 'Questionable'), row(1, 'Missing Fixture', 7, 'BBB')];
const sheet = (c, from = 0) => ({ start: Array.from({ length: 11 }, (_, i) => called(c, i + from)), sub: Array.from({ length: 5 }, (_, i) => called(c, i + from + 11)) });
const SHEETS = { 7: { AAA: sheet('AAA'), BBB: sheet('BBB') } };
const DESKS = [['PL', 'PL', null], ['EFLC', 'EFLC', 'eflc.html'], ['LL', 'LL', 'laliga.html'], ['SA', 'SA', 'seriea.html']];

/* ---- the rule, on whatever core.js it is given ------------------------------ */
function rule({ C, PLModel, folds, pairs }) {
  const side = (injuries, more = {}) => C.sideCards({ players: squad('AAA', 'LL').map((p) => ({ ...p, _y90: p.y })), share: (p) => p.min, club: 'AAA', factor: 1, opponent: 1, injuries, fxId: 7, ...more });
  const by = (s) => Object.fromEntries(s.all.map((r) => [r.p.n, r]));
  const plain = side([]);

  /* The sum, against the one done by hand, for many sides and marks. */
  let seed = 5; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let n = 0; n < 60; n++) {
    const w = C.minuteWeights(Array.from({ length: 14 + Math.floor(rnd() * 14) }, () => (rnd() < 0.1 ? 0 : rnd() * 1000)), 11);
    const marks = w.map(() => (rnd() < 0.15 ? 'OUT' : rnd() < 0.1 ? 'DOUBT' : null)), a = C.playingShares(w, marks), b = byHand(w, marks);
    a.plays.forEach((x, i) => { near(x, b.plays[i], 'the chance he plays', 1e-6); near(a.mins[i], b.mins[i], 'his minutes if he does'); });
    near(add(a.share) + a.short, add(w), 'the side\'s minutes do not add up as before', 1e-6);
    a.plays.forEach((x, i) => { if (marks[i]) near(x, byHand([w[i]], [marks[i]]).plays[0], 'a man with a mark is made likelier to play because others are out'); });
  }

  /* His mark, in this match. */
  const s = side(ROWS), now = by(s), was = by(plain), o = called('AAA', OUT), d = called('AAA', DOUBT);
  assert.equal(now[o].mark, 'OUT'); assert.equal(now[d].mark, 'DOUBT');
  assert.ok(now[o].prob > 0 && now[o].prob < was[o].prob * 0.3, `a man who is out: ${was[o].prob} to ${now[o].prob}`);
  assert.ok(now[d].prob > now[o].prob && now[d].prob < was[d].prob * 0.8, `a doubt: ${was[d].prob} to ${now[d].prob}`);
  for (const r of plain.all) if (r.p.n !== o && r.p.n !== d) assert.ok(now[r.p.n].prob >= r.prob, `${r.p.n} is less likely with two team-mates missing`);
  near(add(s.all.map((r) => r.weight)), 11, 'the side has not eleven men\'s minutes', 1e-6);
  assert.ok(!s.top.some((r) => r.p.n === o) && s.all.some((r) => r.p.n === o), 'a man who is out leads a list, or has gone from the squad');

  assert.deepEqual(Array.from(C.likeliest([{ prob: 0.3, mark: 'OUT' }, { prob: 0.1 }, { prob: 0.2, mark: 'DOUBT' }]), (r) => r.prob), [0.2, 0.1], 'a man who is out leads a list, however high his rate');

  /* THE MARK IS FOR ANOTHER MATCH, or for another club. */
  for (const other of [[row(OUT, 'Missing Fixture', 8)], [{ ...row(OUT), c: 'BBB' }]]) assert.deepEqual(side(other).ps, plain.ps, 'a mark for another match moves this one');
  assert.deepEqual(side(ROWS, { fxId: undefined }).ps, plain.ps, 'a whole season of absences is read when no match is named');

  /* WHOSE ROW IT IS. One that fits two men marks neither, unless it is exactly one
     man's name. A squad name of one word takes a row with that surname when he is the
     only one there who has it. */
  const who = (n, men) => men.filter((m) => C.unavailable(m, 'AAA', [{ c: 'AAA', n, fx: 7 }], 7, men)).join();
  for (const [n, men, his, why] of [
    ['J. Silva', ['Jorge Silva', 'João Silva'], '', 'one row marks two men'],
    ['J. Silva', ['J. Silva', 'João Silva'], 'J. Silva', 'a row with exactly his name is not his'],
    ['J. Moncayola', ['Moncayola', 'J. Oak'], 'Moncayola', 'a squad name of one word does not take its own surname'],
    ['J. Moncayola', ['Moncayola', 'A. Moncayola'], '', 'a surname two men have marks one of them'],
    ['J. Moncayola', ['Moncayola', 'Jon Moncayola'], 'Jon Moncayola', 'a surname alone beats the initial and the surname'],
    ['J. Moncayola', ['P. Moncayola', 'J. Oak'], '', 'another man of that surname is marked'],
    ['Pablo Mar', ['Mar', 'Pablo Martin'], 'Pablo Martin', 'a row that is one man\'s is given to the man with its surname as well'],
  ]) assert.equal(who(n, men), his, `${why}: ${n} for ${men.join(' and ')}`);
  assert.equal(C.unavailable('Moncayola', 'AAA', [{ c: 'AAA', n: 'J. Moncayola', fx: 7 }, { c: 'AAA', n: 'P. Moncayola', fx: 7 }], 7, ['Moncayola']), null, 'two absent men of one surname mark one');

  /* THE WORK OF MATCHING THE NAMES. Each name is folded once however often a match is
     priced, and a second pricing matches nothing. Counted, not timed: names times rows
     on every pricing froze the pages for four seconds on a slow phone. */
  {
    const men = Array.from({ length: 30 }, (_, i) => `Zed ${WORDS[i % 18]}q${'abcdefghij'[i % 10]}${i > 17 ? 'x' : ''}`), list = Array.from({ length: 9 }, (_, i) => ({ c: 'AAA', n: `W. ${WORDS[i]}w`, type: 'Missing Fixture', fx: 7 })), both = [...list, ...list.map((r) => ({ ...r, fx: 8 }))];
    const first = folds(() => C.matchMarks(men, 'AAA', both, 7, men)), again = folds(() => { for (let i = 0; i < 20; i++) C.matchMarks(men, 'AAA', both, 7 + (i % 2), men); });
    assert.ok(first > 0 && first <= men.length + list.length, `${first} names folded to match ${men.length} men and ${list.length} rows`);
    assert.equal(again, 0, 'a match priced again, or the next one, folds the same names again');
    /* And the answer for a match is kept: the rows are not set against the men again. */
    const both2 = both.map((r) => ({ ...r })), once = pairs(() => C.matchMarks(men, 'AAA', both2, 7, men)), more = pairs(() => { for (let i = 0; i < 20; i++) C.matchMarks(men, 'AAA', both2, 7, men); });
    assert.ok(once >= men.length * list.length, `${once} pairs of names compared, so this is not counting them`);
    assert.equal(more, 0, 'a match priced again sets every row against every man again');
  }

  /* THE TEAM SHEET BEATS THE MARK. */
  const roles = C.lineupRoles(sheet('AAA'), squad('AAA', 'LL').map((p) => p.n));
  assert.equal(roles[o], 'start');
  assert.deepEqual(side(ROWS, { roles }).ps, side([], { roles }).ps, 'he is on the team sheet and his mark still counts');

  /* ALL OF A POSITION OUT, and FEWER THAN ELEVEN LEFT. */
  const keepers = side(POS.map((p, i) => (p === 'GK' ? row(i) : null)).filter(Boolean));
  assert.ok(keepers.ps.every((x) => x >= 0 && x < 1)); near(add(keepers.all.map((r) => r.weight)), 11, 'no keeper left: the side\'s minutes', 1e-6);
  const few = side(WORDS.map((_, i) => (i < 10 ? row(i) : null)).filter(Boolean)), listed = add(few.all.map((r) => r.weight));
  assert.ok(listed < 10, 'eight men are given eleven men\'s minutes'); assert.ok(few.ps.length > few.all.length, 'nobody plays the minutes that are left');
  assert.ok(few.all.every((r) => r.plays <= 0.97 && r.weight <= 1)); for (const r of few.all) if (r.mark) assert.ok(r.plays < 0.25, `${r.p.n} is out and is made to play`);
  /* Eleven men's minutes, at the rates of the men who are left (the reserves here are
     the likelier to be booked). */
  const rates = few.all.filter((r) => !r.mark).map((r) => C.pCardFromLambda(C.cardLambda(r.y90, 90, { ref: 1, opponent: 1 })));
  assert.ok(add(few.ps) > 10.5 * Math.min(...rates) && add(few.ps) < 11 * Math.max(...rates), `ten out: ${add(few.ps)} cards from eleven men at ${Math.min(...rates)} to ${Math.max(...rates)}`);
  const none = side(WORDS.map((_, i) => row(i))); assert.ok(none.ps.every((x) => isFinite(x) && x >= 0 && x < 1) && add(none.ps) > 0.5, 'a whole squad out leaves no price');

  /* HIS MINUTES ARE USED ONCE. */
  for (const r of s.all) near(r.prob, r.plays * C.pCardFromLambda(C.cardLambda(r.y90, r.mins90, { ref: 1, opponent: 1 })), `${r.p.n}: his minutes are not counted once`, 1e-12);
  const P = squad('AAA', 'PL').concat(squad('BBB', 'PL')), M = PLModel.create({ model: MODEL, sim: null, refs: REFS, players: P, injuries: ROWS, magnet: () => 1 });
  const b = M.board('AAA', 'BBB', REF, false, undefined, undefined, null, 13, 7), clean = M.board('AAA', 'BBB', REF, false, undefined, undefined, null, 13);
  const h = byHand(C.minuteWeights(b.home.all.map((r) => r.p.min), 11), b.home.all.map((r) => r.mark)), mark = (k, i) => b[k].all.find((r) => r.p.n === called(k === 'home' ? 'AAA' : 'BBB', i)).mark;
  assert.deepEqual([mark('home', OUT), mark('home', DOUBT), mark('away', 1)], ['OUT', 'DOUBT', 'OUT'], 'the Premier League model does not read the marks');
  b.home.all.forEach((r, i) => { near(r.prob, r.full * h.share[i], `${r.p.n}: his minutes are not counted once`, 1e-6); near(r.full, clean.home.all[i].full, 'his full-match chance has moved'); });
  assert.ok(clean.home.all.every((r) => !r.mark), 'marks are read with no match named');
  /* Ten out in the Premier League: the minutes nobody listed can play count in the total. */
  {
    const gone = WORDS.map((_, i) => (i < 10 ? row(i) : null)).filter(Boolean), m = PLModel.create({ model: MODEL, sim: null, refs: REFS, players: P, injuries: gone, magnet: () => 1 }).board('AAA', 'BBB', REF, false, undefined, undefined, null, 13, 7);
    const named = add(m.home.all.map((r) => r.prob)), left = 11 - add(m.home.all.map((r) => r.share == null ? NaN : r.share));
    assert.ok(m.home.all.filter((r) => r.mark).length === 10 && m.expectedHome > named + 0.1, `ten out: the named add up to ${named} and the side to ${m.expectedHome}`);
  }

  /* AN OLD LIST. */
  const at = Date.parse('2027-02-01T12:00:00Z'), ago = (hr) => new Date(at - hr * 36e5).toISOString();
  const L = (built) => C.injuryList(ROWS, built, at);
  assert.deepEqual([L(ago(1)).ok, L(ago(47)).ok, L(ago(49)).ok, L(ago(49)).rows.length, L(ago(49)).why], [true, true, false, 0, 'old'], 'a list two days old is still used, or a fresh one is not');
  assert.deepEqual([C.injuryList(null).ok, C.injuryList(null).why], [false, 'missing']);
  assert.equal(L(undefined).ok, false, 'a list with no date is used for ever');
}
const REAL = build(CORE, MODEL_JS);
rule(REAL);
ok('the rule: this match\'s mark, a fresh list, the team sheet first, and every minute played once');

/* ---- one number on every page ---------------------------------------------- */
const { C, PLModel } = REAL;
const fresh = new Date().toISOString(), stale = new Date(Date.now() - 60 * 36e5).toISOString();
const todayPage = (code, b, { sheets = null, rows = ROWS, built = fresh } = {}) => {
  const box = vm.createContext({ C, PLModel, OPENED: Date.now(), window: { PLModel }, SHRINK_MATCHES: C.SHRINK_MATCHES, console });
  vm.runInContext(['prepare', 'refFactor', 'rolesFor', 'sideProbs', 'inMatch', 'magnetFor', 'price', 'europeSide'].map((n) => lift('today.html', n, '  ')).join(''), box);
  box.L = { code, players: [...squad('AAA', b), ...squad('BBB', b)], refs: REFS, fixtures: LIST, fxstats: null, clubs: [], CLUBS: [], model: MODEL, sim: null, bookings: null, injuries: rows, injuriesBuilt: built };
  box.fx = FX; box.XI_SHEETS = sheets;
  const p = vm.runInContext('prepare(L); price(L, fx)', box); p.europe = vm.runInContext("europeSide(L, 'AAA', true, 1)", box); p.y90 = box.L.players;
  return p;
};
const chances = (rows) => Object.fromEntries(Array.from(rows, (r) => [r.p.n, r.prob]));
const alike = (a, b, why) => { assert.deepEqual(Object.keys(a).sort(), Object.keys(b).sort(), why); for (const n of Object.keys(b)) near(a[n], b[n], `${why}: ${n}`, 1e-12); };
const D = await import('../netlify/lib/desk.mjs'), A = await import('./accas.mjs');
for (const [code, b, file] of DESKS) {
  for (const [why, rows, built, sheets] of [['marks', ROWS, fresh, null], ['an old list', ROWS, stale, null], ['no list', null, null, null], ['team sheets', ROWS, fresh, SHEETS]]) {
    const p = todayPage(code, b, { rows, built, sheets }), who = `${code}, ${why}`, used = C.injuryList(rows, built);
    const marked = Array.from(p.home.all).filter((r) => r.mark).length;
    assert.equal(marked, why === 'marks' ? 2 : 0, `${who}: ${marked} marks counted`);
    assert.equal(p.L && p.L.injuryList ? p.L.injuryList.ok : used.ok, used.ok);
    for (const [k, c] of [['home', 'AAA'], ['away', 'BBB']]) {
      near(add(p[k].ps), p.m[k === 'home' ? 'expectedHome' : 'expectedAway'], `${who}: the names do not add up`, 0.0051);
      /* The connector and the record price with the same file, over a league they load. */
      const own_ = { code, clubs: [], refs: REFS, players: p.y90.map((q) => ({ ...q })), fixtures: LIST, fxstats: null, bookings: null, injuries: rows, injuriesBuilt: built, model: MODEL, sim: null };
      if (sheets) A.SHEETS[7] = sheets[7];
      try {
        A.PRICING.prepare(own_);
        assert.deepEqual([own_.injuryList.ok, own_.injuries.length], [used.ok, used.rows.length], `${who}: the connector reads another list`);
        alike(chances(D._price({ L: own_, pl: own_.pl || null, plDraw: null }, FX, c).rows), chances(p[k].all), `${who}: the connector`);
        alike(chances(A.PRICING.price(own_, FX)[k].all), chances(p[k].all), `${who}: the record`);
      } finally { delete A.SHEETS[7]; }
      if (file) {
        const box = vm.createContext({ C, PLAYERS: p.y90, shareMin: C.shareMinutes(p.y90, null, LIST), INJURIES: used, XI_SHEETS: sheets });
        vm.runInContext(lift(file, 'rolesFor', '  ') + lift(file, 'sideProbs', '  '), box);
        const own = vm.runInContext(`sideProbs('${c}', 1, XI_SHEETS && rolesFor({ id: 7 }, '${c}'), ${file === 'eflc.html' ? '7' : '1, 7'})`, box);
        alike(chances(own.all), chances(p[k].all), `${who}: ${file}`);
        assert.ok(!Array.from(own.top).some((r) => r.mark === 'OUT'), `${who}: ${file} lists a man who is out`);
      }
    }
    /* The list is for league matches. A European tie has no marks, and allows for
       his chance of playing. */
    if (why === 'marks') { assert.ok(Array.from(p.europe.all).every((r) => !r.mark), `${code}: a league absence is used in Europe`); if (file) assert.ok(Array.from(p.europe.all).every((r) => r.plays > 0 && r.plays < 1)); }
  }
  assert.ok(!Array.from(todayPage(code, b).home.top).some((r) => r.p.n === called('AAA', OUT)), `${code}: /cards lists a man who is out`);
}
ok('the match pages, each league\'s own page and the connector give one number');

/* /pl: the file moves the numbers; the live feed only leaves men off the lists. */
{
  const make = (st) => {
    const P = [...squad('AAA', 'PL'), ...squad('BBB', 'PL')].map((p, i) => ({ ...p, live: { st: i === 3 ? st : 'a', min: 900, yc: 1 } }));
    const box = vm.createContext({ PLDCore: C, C, PL_PLAYERS: P, PL_LEDGER: null, MODEL, MODEL_OK: true, SIM: null, REFS, XI_SHEETS: null, window: { PLModel, CARD_MODEL: MODEL, SIM_MODEL: null }, PLModel, PL_FIXTURES: [FX], PL_CARD_MODEL: null, PL_SHARE: null, PL_INJURIES: ROWS, PL_INJURIES_BUILT: fresh,
      simFor: () => null, rEff: (p) => p.r, pImp: () => 0.2, fEff: (p) => p.f, fixtureProb: () => 0.2, plMagnet: () => ({ value: 1 }), refNameFor: () => null, refIsAppointed: () => false });
    vm.runInContext(['plOwn', 'plMarks', 'plOutOf', 'plShareMin', 'plPlays', 'gwCandidates', 'rolesFor', 'plBoardSides', 'plCardModel', 'plPricedRow'].map((n) => lift('index.html', n, '')).join('') + 'var PL_INJ, PL_WHO = null, PLDWho = { then: (fn) => fn() };' + lift('index.html', 'plWho', '') + 'plWho();', box);
    box.fixtureMeta = () => ({ h: 'AAA', a: 'BBB', ref: null, rf: 1, derby: false, heat: 4, board: { expected: 4, over: {} } }); box.f = { id: 9001, event: 13, kickoff_time: FX.d };
    return (s) => vm.runInContext(s, box);
  };
  const fit = make('a'), hurt = make('i'), names = (run) => Array.from(run("gwCandidates('AAA','BBB',null,false)"), (c) => c.p.n), chance = (run) => Array.from(run("plBoardSides('AAA','BBB',null,false,9001)").hp);
  assert.ok(!names(fit).includes(called('AAA', OUT)), '/pl lists a man the file has out');
  assert.ok(names(fit).includes(called('AAA', 3)) && !names(hurt).includes(called('AAA', 3)), '/pl lists a man the live feed has out');
  assert.deepEqual(chance(fit), chance(hurt), '/pl: the live feed moves the match, so it is not the one on /cards');
  alike(chances(hurt('plPricedRow(f, undefined, true)').home.top), chances(todayPage('PL', 'PL').home.all), '/pl: a card is not the one on /cards');
  assert.ok(!Array.from(hurt('plPricedRow(f)').home.top).some((r) => [called('AAA', OUT), called('AAA', 3)].includes(r.p.n)), '/pl: the text pack lists a man who is out');
}
ok('/pl: the injury file moves the numbers, and the live feed only its lists');

/* ---- the files -------------------------------------------------------------- */
/* On whatever text it is given, so that a fault can be put in a page. */
const LATER = 'For matches after each club&rsquo;s next one, we know only some of the players who are out.';
function files(read) {
  const waits = new Set();
  for (const [page, key] of [['index.html', 'pl'], ['eflc.html', 'eflc'], ['laliga.html', 'laliga'], ['seriea.html', 'seriea']]) {
    const src = read(page), tag = `<script src="data/${key}_injuries.js" async onload="PLDWho.done()" onerror="PLDWho.done()"></script>`, K = `${key.toUpperCase()}_INJURIES`;
    assert.ok(src.includes(tag), `${page}: a slow file of who is out holds up the whole page, or is not loaded`);
    const code = src.replace(tag, '');
    assert.equal((code.match(/injuryList\(/g) || []).length, 1, `${page} reads the list more than once, so a late file could change a number`);
    assert.equal((code.match(new RegExp(`typeof ${K}_BUILT\\b`, 'g')) || []).length, 1, `${page} does not look at the list's age`);
    assert.match(code, /injuryNote\(\[/, `${page} does not say when the list is missing`);
    assert.equal(code.split(LATER).length, 2); assert.equal(code.split(`<p class="note" id="outNote">${LATER}</p>`).length, 2, `${page} does not say once that we know only some of the men out of later matches`);
    /* Never beside the line that says we have no list. */
    for (const ok_ of [true, false]) {
      const els = {}, at = code.search(/\$\(['"]#?injNote['"]\)\.textContent/), box = vm.createContext({ C, PLDCore: C, INJURIES: { ok: ok_ }, PL_INJ: { ok: ok_ }, $: (id) => (els[id.replace('#', '')] = els[id.replace('#', '')] || { hidden: null }) });
      vm.runInContext(code.slice(at, code.indexOf('outNote', at) + 60).split('\n').slice(0, 3).join('\n'), box);
      assert.deepEqual([els.injNote.hidden, els.outNote && els.outNote.hidden], [ok_, !ok_], `${page}: with ${ok_ ? 'a' : 'no'} list, the two lines about it are not one or the other`);
    }

    /* The wait: none when the file is in or has failed, half a second when it is late,
       and a file later than that starts nothing again. */
    const wait = /<script>\n(var PLDWho = [\s\S]*?)<\/script>/.exec(src)[1]; waits.add(wait);
    for (const [when, lag] of [['before', 0], ['late', 500]]) {
      const timers = [], ran = [], box = vm.createContext({ setTimeout: (fn, ms) => timers.push([fn, ms]) }); vm.runInContext(wait, box);
      const w = vm.runInContext('PLDWho', box);
      if (when === 'before') w.done();
      w.then(() => ran.push(1));
      if (when === 'before') { assert.equal(ran.length, 1, `${page} waits for a file it has`); continue; }
      assert.deepEqual([ran.length, timers.length, timers[0][1]], [0, 1, lag], `${page} does not wait ${lag} ms for a late file, and no longer`);
      timers[0][0](); w.done(); w.done(); assert.equal(ran.length, 1, `${page} prices again when a late file comes`);
    }
    if (page !== 'index.html') {
      const main = src.indexOf("<script>\nPLDWho.then(function () {\n  'use strict';"), end = src.indexOf('\n});\n</script>', main);
      assert.ok(main > 0 && src.indexOf('injuryList(') > main && src.indexOf('injuryList(') < end, `${page} prices before it has waited for the list`);
    } else {
      const load = lift(page, 'loadLive', '', 'async ', src), ok = load.lastIndexOf('await plWho();');
      assert.equal(load.split('await plWho();').length, 3); assert.ok(load.indexOf('await plWho();') < load.indexOf('LIVE_STATE="error"') && ok < load.indexOf('LIVE={bootstrap') && ok > load.indexOf('LIVE_STATE="error"'), '/pl prices before it has waited for the list');
    }
  }
  assert.equal(waits.size, 1, 'the league pages do not wait in the same way');

  /* today.html: his opponent counts, and it says when a league has no list. */
  const t = text('today.html', read);
  {
    const box = vm.createContext({ C }); vm.runInContext(lift('today.html', 'sideProbs', '  ', '', t), box);
    const men = squad('AAA', 'LL').map((p) => ({ ...p, _y90: p.y })), share = (p) => p.min;
    box.L = { code: 'LL', players: men, injuries: ROWS, shareMin: share }; box.men = men;
    const args = lift('today.html', 'sideProbs', '  ', '', t).match(/function sideProbs\(([^)]*)\)/)[1].split(',').map((x) => x.trim());
    const call = (opponent) => vm.runInContext(`sideProbs(${args.map((a) => ({ L: 'L', short: "'AAA'", club: "'AAA'", factor: '1', opponent: String(opponent), roles: 'null', fxId: '7' }[a] || 'undefined')).join(', ')})`, box);
    for (const opponent of [1, 1.3]) alike(chances(call(opponent).all), chances(C.sideCards({ players: men, share, club: 'AAA', factor: 1, opponent, injuries: ROWS, fxId: 7 }).all), `today.html, opponent ${opponent}`);
  }
  for (const [ok_, seen] of [[false, true], [true, false]]) {
    const note = { hidden: !seen, textContent: '' }, later = [{ hidden: seen ? false : true }, { hidden: false }], box = vm.createContext({ C, $: () => note, document: { querySelectorAll: (q) => (q === '[data-some-out]' ? later : []) }, LEAGUES: [{ name: 'La Liga', injuryList: { ok: ok_ } }, { name: 'Serie A', injuryList: { ok: true } }] });
    vm.runInContext(lift('today.html', 'noLists', '  ', '', t) + lift('today.html', 'injuriesSay', '  ', '', t) + 'injuriesSay();', box);
    assert.equal(!note.hidden, seen, `today.html ${seen ? 'does not say' : 'says'} that a list is missing`);
    assert.equal(note.textContent, seen ? C.injuryNote(['La Liga']) : '');
    assert.deepEqual(later.map((n) => n.hidden), [seen, seen], `today.html: with ${seen ? 'no' : 'a'} list, the line about later matches is ${seen ? 'still there' : 'gone'}`);
  }
  assert.ok((t.match(/\binjuriesSay\(\)/g) || []).length >= 3, 'today.html does not look for a missing list on every page');
  assert.equal(t.split(`<p class="note" data-some-out>${LATER}</p>`).length, 3, 'today.html does not say once on /season and once on /cards that we know only some of the men out of later matches');
  assert.equal(t.split(LATER).length, 3); assert.match(t, /noList: noLists\(\)\.length > 0/, 'the week ahead picture is not told that a list is missing');
  assert.match(t, /injuriesBuilt: d\.injuriesBuilt \|\| null, now: OPENED/); assert.equal((t.match(/C\.injuryList\(/g) || []).length, 1);

  /* data-frame.html hands on each league's list and its time. */
  const frame = /window\.__data = (\{[\s\S]*?\n  \});/.exec(read('data-frame.html'))[1];
  for (const K of ['PL', 'EFLC', 'LALIGA', 'SERIEA']) {
    const d = vm.runInNewContext(`(${frame})`, { window: {}, [`${K}_INJURIES`]: ROWS, [`${K}_INJURIES_BUILT`]: fresh });
    assert.deepEqual([d.injuries, d.injuriesBuilt], [ROWS, fresh], `data-frame.html drops the ${K} list, or its time`);
  }
  /* A saved acca keeps the chances it was picked on, and the match card does not. */
  assert.match(t, /Each chance is as saved '\s*\+ 'when the acca was picked/); assert.match(t, /Each chance is as saved when the acca was picked\. Our numbers/);
  assert.match(read('assets/share.js'), /LOGGED_CHANCE = '[^']* as saved when picked/);
}
files(read);
for (const key of ['pl', 'eflc', 'laliga', 'seriea']) {
  const K = `${key.toUpperCase()}_INJURIES`, data = read(`data/${key}_injuries.js`), box = vm.createContext({}); vm.runInContext(data.replace(/^const /gm, 'var '), box);
  if (box[`${K}_BUILT`] !== undefined) assert.ok(isFinite(Date.parse(box[`${K}_BUILT`])), `data/${key}_injuries.js: its date cannot be read`);
  assert.ok(read('sw.js').includes(`'/data/${key}_injuries.js'`), `sw.js does not keep the ${key} list, so the page offline has other numbers`);
}
assert.equal(C.injuryNote([]), ''); assert.match(C.injuryNote(['EFL Championship']), /for the Championship\./); assert.match(C.injuryNote(['Premier League', 'La Liga']), /for the Premier League and La Liga\. The chances there do not allow/);
assert.ok(existsSync(join(root, 'research/playing-chance/README.md')));
ok('each page waits half a second at most for the list, reads it once, and says when it has none');

/* ---- faults put in on purpose ----------------------------------------------- */
{
  const FAULTS = [
    ['a mark for another match', "kept.byMatch.get(fxId + '|' + club)", "list.filter((r) => r && r.c === club)"],
    ['a mark for another club', "kept.byMatch.get(fxId + '|' + club)", "list.filter((r) => r && r.fx === fxId)"],
    ['names folded for every man and row', 'if (k !== undefined) return k;', ''],
    ['a match matched again each time', 'if (was && same(was.squad)) return was.out;', 'KEYS.clear();'],
    ['a row that fits two men', 'hit.r.fits.length === 1)) give(m, hit.r);', 'true)) give(m, hit.r);'],
    ['an exact name that is not his', 'hit.r.named ? hit.f.full : hit.r.fits.length === 1', 'hit.r.fits.length === 1'],
    ['a surname two men have', 'const m = only(men.filter((x) => x.k.last === r.k.last));', 'const m = men.filter((x) => x.k.last === r.k.last)[0];'],
    ['a surname row that is already another man\'s', 'rows.filter((r) => !r.fits.length && rows', 'rows.filter((r) => rows'],
    ['the answer for a match is not kept', 'kept.done.set(key, { squad: squad.slice(), out });', ''],
    ['a surname on its own', 'if (m && m.k.full === r.k.last && !out.has(m.n)) give(m, r);', ''],
    ['the Premier League loses the minutes left over', 'for (let left = s.short; left > 1e-6', 'for (let left = 0; left > 1e-6'],
    ['an old list', 'at - t > INJURIES_MAX_HOURS * 36e5', 'false'],
    ['a list with no date', ': at > UNDATED_UNTIL', ': false'],
    ['the mark beats the sheet', 'const s = roles ? { plays: w.map(() => 1), mins: w, share: w, short: 0 } : playingShares(w, marks);', "const mk = matchMarks(men.map((p) => p.n), o.club, o.injuries, o.fxId, mine.map((p) => p.n)); const s = roles ? { plays: w.map((_, i) => (mk[i] ? 0.2 : 1)), mins: w, share: w, short: 0 } : playingShares(w, marks);"],
    ['the marked are made to play', 'marked(i) || plays[i] >= PLAYS_MAX,', 'plays[i] >= PLAYS_MAX,'],
    ['the minutes left over are lost', 'let gap = s.short +', 'let gap ='],
    ['the absent leave their minutes to nobody', 'n <= w.length; n++) {\n      const left', 'n < 0; n++) {\n      const left'],
    ['his minutes are used twice', 'return s.plays[i] * chance(y, s.mins[i]); };', 'return s.share[i] * chance(y, s.mins[i]); };'],
    ['a man who is out leads the list', "all.filter((r) => r.mark !== 'OUT')", 'all.slice()'],
    ['the Premier League does not read the marks', 'marks: C.matchMarks(', 'marks: null && C.matchMarks('],
    ['the Premier League uses his minutes twice', 'prob: s.ps[i], full: x.prob', 'prob: s.ps[i] * (man.share || 1), full: x.prob'],
  ];
  for (const [why, from, to] of FAULTS) {
    const inCore = CORE.split(from).length - 1, inModel = MODEL_JS.split(from).length - 1;
    assert.equal(inCore + inModel, 1, `the fault "${why}" has no one place to go: bring it up to date`);
    let seen = false;
    try { rule(build(inCore ? CORE.replace(from, () => to) : CORE, inModel ? MODEL_JS.replace(from, () => to) : MODEL_JS)); } catch (e) { if (e.code !== 'ERR_ASSERTION') throw e; seen = true; }
    assert.ok(seen, `this check does not notice: ${why}`);
  }
  const PAGES = [
    ['today.html drops the opponent', 'assets/pricing.js', 'factor: factor, opponent: opponent, roles: roles,\n        injuries', 'factor: factor, roles: roles,\n        injuries'],
    ['today.html never says a list is missing', 'today.html', "$('#injNote').hidden = !names.length;", "$('#injNote').hidden = true;"],
    ['today.html keeps the line about later matches beside the other', 'today.html', 'n.hidden = !!names.length;', ''],
    ['the line about later matches is hidden on today.html for good', 'today.html', 'data-some-out>For matches after each club&rsquo;s next one, we know only some of the players who are out.</p>\n    <div class="stats" id="statsSeason">', 'data-some-out hidden>For matches after each club&rsquo;s next one, we know only some of the players who are out.</p>\n    <div class="stats" id="statsSeason">'],
    ['the Serie A page keeps it too', 'seriea.html', "$('#outNote').hidden = !INJURIES.ok;", "$('#outNote').hidden = false;"],
    ['/pl keeps it too', 'index.html', '$("outNote").hidden=!PL_INJ.ok;', '$("outNote").hidden=false;'],
    ['the frame drops the time', 'data-frame.html', "typeof LALIGA_INJURIES_BUILT !== 'undefined' ? LALIGA_INJURIES_BUILT", 'false ? 0'],
    ['a slow list holds up the page', 'laliga.html', ' async onload="PLDWho.done()" onerror="PLDWho.done()"', ' onerror="void 0"'],
    ['a late list changes the numbers', 'laliga.html', 'var fn = run; run = null;', 'var fn = run;'],
    ['/pl does not wait', 'index.html', '  await plWho();\n  // Stage 2', '  // Stage 2'],
  ];
  for (const [why, page, from, to] of PAGES) {
    assert.equal(read(page).split(from).length, 2, `the fault "${why}" has no one place to go: bring it up to date`);
    let seen = false;
    try { files((f) => (f === page ? read(f).replace(from, () => to) : read(f))); } catch (e) { if (e.code !== 'ERR_ASSERTION') throw e; seen = true; }
    assert.ok(seen, `this check does not notice: ${why}`);
  }
  ok(`${FAULTS.length + PAGES.length} faults put in on purpose, and each one is noticed`);
}
console.log('check-playing-chance: a chance allows for the chance that he does not play, once, and the same everywhere');
