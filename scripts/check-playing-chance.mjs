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
const lift = (page, name, pad) => {
  const src = read(page), at = src.indexOf(`\n${pad}function ${name}(`);
  assert.ok(at >= 0, `${page} has lost ${name}`);
  const one = src.slice(at + 1, src.indexOf('\n', at + 1));
  return /\}\s*$/.test(one) ? `\n${one}\n` : src.slice(at, src.indexOf(`\n${pad}}\n`, at) + pad.length + 3);
};
/* core.js and plmodel.js from their own text, so that a fault can be put in it. */
const build = (core, model) => {
  const box = vm.createContext({ console }); box.window = box; box.globalThis = box; box.self = box;
  vm.runInContext(core, box); vm.runInContext(model, box);
  return { C: box.PLDCore, PLModel: box.PLModel };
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
function rule({ C, PLModel }) {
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

  /* A ROW THAT FITS TWO MEN marks neither. */
  assert.equal(C.unavailable('J. Silva', 'AAA', [{ c: 'AAA', n: 'J. Silva', fx: 7 }], 7, ['J. Silva', 'João Silva']), null, 'one row marks two men');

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
  const box = vm.createContext({ C, OPENED: Date.now(), window: { PLModel }, SHRINK_MATCHES: C.SHRINK_MATCHES, console });
  vm.runInContext(['prepare', 'refFactor', 'rolesFor', 'sideProbs', 'inMatch', 'magnetFor', 'price', 'europeSide'].map((n) => lift('today.html', n, '  ')).join(''), box);
  box.L = { code, players: [...squad('AAA', b), ...squad('BBB', b)], refs: REFS, fixtures: LIST, fxstats: null, clubs: [], CLUBS: [], model: MODEL, sim: null, bookings: null, injuries: rows, injuriesBuilt: built };
  box.fx = FX; box.XI_SHEETS = sheets;
  const p = vm.runInContext('prepare(L); price(L, fx)', box); p.europe = vm.runInContext("europeSide(L, 'AAA', true, 1)", box); p.y90 = box.L.players;
  return p;
};
const chances = (rows) => Object.fromEntries(Array.from(rows, (r) => [r.p.n, r.prob]));
const alike = (a, b, why) => { assert.deepEqual(Object.keys(a).sort(), Object.keys(b).sort(), why); for (const n of Object.keys(b)) near(a[n], b[n], `${why}: ${n}`, 1e-12); };
const D = await import('../netlify/lib/desk.mjs');
for (const [code, b, file] of DESKS) {
  for (const [why, rows, built, sheets] of [['marks', ROWS, fresh, null], ['an old list', ROWS, stale, null], ['no list', null, null, null], ['team sheets', ROWS, fresh, SHEETS]]) {
    const p = todayPage(code, b, { rows, built, sheets }), who = `${code}, ${why}`, used = C.injuryList(rows, built);
    const marked = Array.from(p.home.all).filter((r) => r.mark).length;
    assert.equal(marked, why === 'marks' ? 2 : 0, `${who}: ${marked} marks counted`);
    assert.equal(p.L && p.L.injuryList ? p.L.injuryList.ok : used.ok, used.ok);
    for (const [k, c] of [['home', 'AAA'], ['away', 'BBB']]) {
      near(add(p[k].ps), p.m[k === 'home' ? 'expectedHome' : 'expectedAway'], `${who}: the names do not add up`, 0.0051);
      const g = { pl: null, players: p.y90, sheets: sheets || {}, refs: [], avgs: null, derbies: new Set(), boost: 1, fixtures: LIST, injuries: used.rows, L: { code }, shareMin: (q) => q.min };
      if (code === 'PL') g.pl = PLModel.create({ model: MODEL, sim: null, refs: REFS, players: p.y90, injuries: used.rows, fixtures: LIST, magnet: () => 1 });
      if (code === 'PL' || code === 'EFLC') alike(chances(D._price(g, FX, c).rows), chances(p[k].all), `${who}: the connector`);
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
    vm.runInContext(['plOwn', 'plMarks', 'plOutOf', 'plShareMin', 'plPlays', 'gwCandidates', 'rolesFor', 'plBoardSides', 'plCardModel', 'plPricedRow'].map((n) => lift('index.html', n, '')).join('') + /\nconst (PL_INJ=[\s\S]*?);\n/.exec(read('index.html'))[1].replace(/^/, 'var '), box);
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
for (const [page, key] of [['index.html', 'pl'], ['eflc.html', 'eflc'], ['laliga.html', 'laliga'], ['seriea.html', 'seriea']]) {
  const src = read(page), tag = `<script src="data/${key}_injuries.js" onerror="void 0"></script>`, K = `${key.toUpperCase()}_INJURIES`;
  assert.ok(src.includes(tag), `${page} does not load who is out before it prices, so a number could change as it loads`);
  assert.ok(src.indexOf(tag) < src.indexOf('injuryList('), `${page} reads the list before it is there`);
  const code = src.replace(tag, '');
  assert.equal((code.match(new RegExp(`injuryList\\(`, 'g')) || []).length, 1, `${page} reads the list more than once, so a late file could change a number`);
  assert.equal((code.match(new RegExp(`typeof ${K}_BUILT\\b`, 'g')) || []).length, 1, `${page} does not look at the list's age`);
  assert.match(code, /injuryNote\(\[/, `${page} does not say when the list is missing`);
  const data = read(`data/${key}_injuries.js`), box = vm.createContext({}); vm.runInContext(data.replace(/^const /gm, 'var '), box);
  if (box[`${K}_BUILT`] !== undefined) assert.ok(isFinite(Date.parse(box[`${K}_BUILT`])), `data/${key}_injuries.js: its date cannot be read`);
}
{
  const t = read('today.html'), sw = read('sw.js');
  assert.match(t, /injuriesBuilt: d\.injuriesBuilt/); assert.match(read('data-frame.html'), /injuriesBuilt: typeof PL_INJURIES_BUILT/);
  assert.equal((t.match(/C\.injuryList\(/g) || []).length, 1); assert.match(t, /C\.injuryNote\(names\)/);
  for (const k of ['pl', 'eflc', 'laliga', 'seriea']) assert.ok(sw.includes(`'/data/${k}_injuries.js'`), `sw.js does not keep the ${k} list, so the page offline has other numbers`);
  assert.match(read('data/harvest_extra.py'), /_INJURIES",\s*rows, [^\n]*\n\s*dated=True\)/, 'the harvest writes a list with no date');
  assert.equal(C.injuryNote([]), ''); assert.match(C.injuryNote(['EFL Championship']), /for the Championship\./); assert.match(C.injuryNote(['Premier League', 'La Liga']), /for the Premier League and La Liga\. The chances there do not allow/);
  assert.ok(existsSync(join(root, 'research/playing-chance/README.md')));
}
ok('each page has the list before it prices, reads it once, and says when it has none');

/* ---- faults put in on purpose ----------------------------------------------- */
{
  const FAULTS = [
    ['a mark for another match', "list.filter((r) => r && r.fx === fxId && r.c === club)", "list.filter((r) => r && r.c === club).map((r) => ({ ...r, fx: fxId }))"],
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
  ok(`${FAULTS.length} faults put in on purpose, and each one is noticed`);
}
console.log('check-playing-chance: a chance allows for the chance that he does not play, once, and the same everywhere');
