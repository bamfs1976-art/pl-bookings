#!/usr/bin/env node
/* THE RECORD SAVES WHAT THE PAGE SHOWS, and starts again when that began.
 *
 * Before this scripts/accas.mjs had sums of its own. They left out the
 * Premier League's model, the derby increase on players and who was injured, so the
 * record graded numbers no page had shown. This runs the real commands in a copy of
 * the repository, on made-up leagues with a made-up clock and a record in memory:
 *
 *   1. every number saved is the one today.html has, with and without team sheets
 *   2. a match waits for its referee, up to eighteen hours before kick-off
 *   3. nobody who is out is saved, and nobody without minutes is on a slip
 *   4. a league starts on the new method at a round with nothing saved, whole
 *   5. nothing saved is rewritten, and old rows are still graded
 *   6. every reader keeps the two methods apart
 *   7. the version stamp moves when a number behind it does
 *   8. the prices themselves are the fixed answers in record-answers.json, which
 *      belong to one version stamp. The page and the record share one file, so
 *      comparing them cannot see it change. This can.
 *   9. release-check.mjs names what an early release would lose
 *
 *     node scripts/check-record-basis.mjs
 *     node scripts/check-record-basis.mjs --answers    prints the answers for part 8
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { differences, pagePrices } from './page-prices.mjs';
import { ahead, plan, say } from './release-check.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..'), need = createRequire(import.meta.url);
const C = need('../assets/core.js'), V = need('../netlify/lib/versions.js');
const box = mkdtempSync(join(tmpdir(), 'record-basis-'));
process.on('exit', () => rmSync(box, { recursive: true, force: true }));
for (const d of ['scripts', 'assets', 'data']) mkdirSync(join(box, d));
for (const f of ['scripts/accas.mjs', 'assets/core.js', 'assets/accas.js', 'assets/plmodel.js', 'assets/pricing.js', 'today.html', 'data-frame.html']) cpSync(join(root, f), join(box, f));
const ok = (t) => console.log('  ok  ' + t);

/* ---- the made-up leagues ----------------------------------------------------- */
/* Eight clubs, two of them rivals, fifteen men each and no two priced alike. The
   likeliest of all to be booked is out injured, and the next has no minutes. */
const CODES = { PL: ['pl', 'PL', 'EFL'], EFLC: ['eflc', 'EFLC', 'L1'], LL: ['laliga', 'LALIGA', 'SEG'], SA: ['seriea', 'SERIEA', 'SB'] };
const SEASON = '2026-27', KICK = '2027-03-06T15:00:00+00:00', T0 = Date.parse(KICK), H = 3600000;
const clubsOf = (code) => { const d = C.DERBIES_BY_LEAGUE[code] ? C.DERBIES_BY_LEAGUE[code][0].slice(0, 2) : ['ARS', 'TOT']; return [...d, 'QAA', 'QBB', 'QCC', 'QDD', 'QEE', 'QFF']; };
assert.ok(C.isDerby(...clubsOf('PL').slice(0, 2), 'PL'), 'the made-up Premier League has no derby');
const name = (c, k) => `${'ABCDEFGHIJKLMNO'[k]}. ${['Ash', 'Birch', 'Cedar', 'Dogwood', 'Elm', 'Fir', 'Gorse', 'Hazel', 'Ivy', 'Juniper', 'Kapok', 'Larch', 'Maple', 'Oak', 'Pine'][k]}${c.toLowerCase()}`;
const OUT = 1, IDLE = 2, DOUBT = 3;
const squad = (code) => clubsOf(code).flatMap((c, i) => Array.from({ length: 15 }, (_, k) => {
  const hot = k === OUT ? 14 : k === IDLE ? 13 : k === DOUBT ? 9 : (i * 3 + k) % 7, min = 1500 - 40 * k - 7 * i;
  return { n: name(c, k), c, p: k ? ['DF', 'MF', 'FW'][k % 3] : 'GK', min: k === IDLE ? 0 : min, yc: hot, y: Math.round(hot / min * 9000) / 100,
    sm: k === IDLE ? 0 : min, sc: hot, f: 1 + k / 10, fw: 1, r: 1 + k / 10, b: code, lyc: k % 5, ls: false };
}));
const REFS = [{ n: 'Strict Official', matches: 20, ypg: 5.4, sy: 108, sl: 80, cpf: 0.24, red: 0.3 }, { n: 'Mild Official', matches: 20, ypg: 3, sy: 60, sl: 80, cpf: 0.14, red: 0.05 }];
/* Rounds of four, a week apart. The first match of each is the derby. */
const fixtures = (code, { refs = ['Strict Official', 'Mild Official', 'Strict Official', 'Mild Official'], rounds = [30, 31, 32], over = {} } = {}) => {
  const cl = clubsOf(code), base = Object.keys(CODES).indexOf(code) * 1000;
  return rounds.flatMap((r) => [0, 1, 2, 3].map((i) => ({ id: base + r * 10 + i, d: new Date(T0 + (r - 30) * 7 * 24 * H).toISOString().replace('.000Z', '+00:00'),
    r, h: cl[i * 2], a: cl[i * 2 + 1], ref: refs[i], st: 'NS', ...over[r * 10 + i] })));
};
/* The rounds before, all played: they say how much football each side has had. */
const past = (code) => fixtures(code, { rounds: Array.from({ length: 17 }, (_, i) => 13 + i) }).map((f) => ({ ...f, st: 'FT' }));
const stats = (code) => Object.fromEntries(past(code).map((f, i) => [f.id, { [f.h]: { yc: 1 + (i % 4) }, [f.a]: { yc: 3 - (i % 4 ? 1 : 0) } }]));
const put = (f, s) => writeFileSync(join(box, 'data', f), s);
const MODEL = { shrink: { ycMean: { DF: 0.2, MF: 0.22, FW: 0.12, GK: 0.05 }, ycLeague: 0.18, foulMean: {}, foulLeague: 1.1, strengthMatches: 6 }, nbFouls: { dispersion: 4 } };
put('model.js', `const CARD_MODEL = ${JSON.stringify(MODEL)};\nif (typeof window !== "undefined") window.CARD_MODEL = CARD_MODEL;\n`);
/* `age` is how many hours old the list of who is out is when the job runs: null for a
   list with no time on it, and 'none' for no file at all. `marks` can change who is on it. */
let NOW = T0, AGE = 3;
const lists = new Map();
function date(now) {
  NOW = now;
  for (const [file, [k, text]] of lists) {
    const t = typeof AGE !== 'number' ? '' : `const ${k}_INJURIES_BUILT = ${JSON.stringify(new Date(now - AGE * H).toISOString())};\n`;
    if (AGE === 'none') rmSync(join(box, 'data', file), { force: true }); else put(file, text + t);
  }
}
function lay({ sheets = null, list = {}, out = true, players = {}, age = 3, marks = [[OUT, 'Missing Fixture'], [DOUBT, 'Questionable']] } = {}) {
  AGE = age;
  for (const [code, [file, k]] of Object.entries(CODES)) {
    const men = players[code] || squad(code), fx = list[code] || fixtures(code), clubs = clubsOf(code);
    const old = past(code);
    put(`${file}_data.js`, `const CLUBS = ${JSON.stringify(clubs.map((c) => ({ short: c, name: c })))};\nconst REFS = ${JSON.stringify(REFS)};\nconst ${k}_PLAYERS = ${JSON.stringify(men)};\n`);
    put(`${file}_fixtures.js`, `const ${k}_FIXTURES = ${JSON.stringify([...old, ...fx])};\n`);
    put(`${file}_fxstats.js`, `const ${k}_FXSTATS = ${JSON.stringify(stats(code))};\n`);
    put(`${file}_bookings.js`, `const ${k}_BOOKINGS = ${JSON.stringify({ season: SEASON, rounds: 29, players: [], form: {}, apps: [] })};\n`);
    lists.set(`${file}_injuries.js`, [k, `const ${k}_INJURIES = ${JSON.stringify(!out ? [] : fx.flatMap((f) => [f.h, f.a].flatMap((c) => marks.map(([i, type]) => (
      { c, n: name(c, i), type, reason: 'Knock', fx: f.id })))))};\n`]);
  }
  if (sheets) put('lineups.js', `var __LINEUP_SHEETS = ${JSON.stringify(sheets)};\nif (typeof window !== "undefined") window.LINEUP_SHEETS = __LINEUP_SHEETS;\n`);
  else rmSync(join(box, 'data', 'lineups.js'), { force: true });
  date(NOW);
}

/* ---- the made-up clock, record and results feed ------------------------------- */
writeFileSync(join(box, 'net.mjs'), `
import { readFileSync, writeFileSync } from 'node:fs';
const Real = Date, NOW = Number(process.env.BOX_NOW);
globalThis.Date = class extends Real { constructor(...a) { super(...(a.length ? a : [NOW])); } static now() { return NOW; } };
const F = process.env.BOX_DB, db = JSON.parse(readFileSync(F, 'utf8'));
const ok = (x) => ({ ok: true, status: 200, json: async () => x, text: async () => '' });
globalThis.fetch = async (url, o = {}) => {
  const u = new URL(url), m = o.method || 'GET', name = u.pathname.split('/').pop();
  if (u.hostname === 'v3.football.api-sports.io') return ok({ errors: [], response: [db.results[u.searchParams.get('id')]].filter(Boolean) });
  if (u.hostname !== 'record.test') throw new Error('unexpected host ' + u.hostname);
  if (process.env.FAIL === m + ' ' + name) return { ok: false, status: 503, json: async () => ({}), text: async () => 'unavailable' };
  const t = db[name], hits = t.filter((r) => [...u.searchParams].every(([k, v]) => ['select', 'limit', 'on_conflict'].includes(k)
    || (v.startsWith('eq.') ? String(r[k]) === v.slice(3) : v.startsWith('in.') ? v.includes('"' + r[k] + '"') : v === 'is.null' ? r[k] == null
    : v.startsWith('lt.') ? Date.parse(r[k]) < Date.parse(v.slice(3)) : false)));
  if (m === 'GET') return ok(hits);
  if (m === 'PATCH') for (const r of hits) Object.assign(r, JSON.parse(o.body));
  else if (m === 'POST') {
    const keys = u.searchParams.get('on_conflict').split(',');
    for (const r of JSON.parse(o.body)) {
      const i = t.findIndex((x) => keys.every((k) => String(x[k]) === String(r[k])));
      if (i < 0) t.push(r); else if (!/ignore-duplicates/.test(o.headers.Prefer)) t[i] = { ...t[i], ...r };
    }
  } else throw new Error('the record was asked to ' + m);
  writeFileSync(F, JSON.stringify(db));
  return ok([]);
};
`);
const DB = join(box, 'db.json'), TABLES = ['plb_accas', 'plb_acca_legs', 'plb_card_predictions', 'plb_match_predictions'];
const set = (d = {}) => writeFileSync(DB, JSON.stringify({ ...Object.fromEntries(TABLES.map((t) => [t, []])), results: {}, ...d }));
const db = () => JSON.parse(readFileSync(DB, 'utf8'));
function run(cmds, now, FAIL = '') {
  let out = ''; date(now);
  for (const c of cmds) {
    const r = spawnSync(process.execPath, ['--import', join(box, 'net.mjs'), join(box, 'scripts', 'accas.mjs'), c], { encoding: 'utf8',
      env: { PATH: process.env.PATH, BOX_DB: DB, BOX_NOW: String(now), FAIL, SUPABASE_URL: 'https://record.test', SUPABASE_SERVICE_ROLE_KEY: 'x', API_FOOTBALL_KEY: 'x' } });
    out += r.stdout + r.stderr;
    if (FAIL) assert.notEqual(r.status, 0, `${c} carried on after a failed read`); else assert.equal(r.status, 0, r.stderr);
  }
  return out;
}
const JOB = ['build', 'predict', 'match-predict'];
const saved = (d) => ({ players: d.plb_card_predictions, matches: d.plb_match_predictions, legs: d.plb_acca_legs });
const mine = (rows, code) => rows.filter((r) => r.league === code);

/* ---- 1. every number saved is the page's -------------------------------------- */
const sheetFor = (c, k = []) => ({ start: Array.from({ length: 11 }, (_, i) => name(c, i + 4)), sub: [name(c, 0), name(c, IDLE), ...k] });
const someSheets = Object.fromEntries(Object.keys(CODES).map((code) => { const f = fixtures(code)[0]; return [f.id, { [f.h]: sheetFor(f.h), [f.a]: sheetFor(f.a) }]; }));
let compared = 0;
for (const [why, sheets] of [['no team sheets', null], ['team sheets in for some', someSheets]]) {
  lay({ sheets }); set(); run(JOB, T0 - 2 * H);
  const d = db(), page = pagePrices(box, NOW);
  assert.equal(page.leagues.length, 4, 'the page has lost a made-up league');
  assert.deepEqual(differences(page, saved(d)), [], `${why}: a number was saved that the page does not show`);
  for (const code of Object.keys(CODES)) {
    assert.deepEqual([mine(d.plb_match_predictions, code).length, mine(d.plb_card_predictions, code).length], [4, 64], `${why}: ${code} did not save four matches and eight a side`);
    assert.ok(d.plb_accas.some((a) => a.id === `${code}:${SEASON}:30`), `${why}: ${code} has no acca`);
    /* The eight a side are the likeliest eight the page lists who are not out. */
    const L = page.leagues.find((l) => l.code === code);
    for (const fx of L.fixtures.filter((f) => f.r === 30)) for (const [k, c] of [['home', fx.h], ['away', fx.a]]) {
      const says = page.status(L, fx, c), want = Array.from(page.price(L, fx)[k].all).filter((t) => { const s = says(t.p); return t.prob > 0 && s.listed && !(s.mark && s.mark.text === 'OUT'); })
        .sort((a, b) => b.prob - a.prob).slice(0, 8).map((t) => t.p.n);
      assert.deepEqual(d.plb_card_predictions.filter((r) => r.fixture_id === fx.id && r.club === c).map((r) => r.player), want, `${why}: ${code} ${c}: not the page's likeliest eight`);
    }
  }
  assert.ok(d.plb_accas.some((a) => a.league === 'ALL'), `${why}: no acca across the leagues`);
  compared += d.plb_card_predictions.length + d.plb_match_predictions.length + d.plb_acca_legs.length;
  /* The comparison can see a difference of one in the last place, in any table. */
  for (const [t, k] of [['players', 'prob'], ['matches', 'exp_cards'], ['matches', 'p_points_over_45_5'], ['legs', 'prob']]) {
    const s = saved(JSON.parse(JSON.stringify(d))); s[t][1][k] = Number(s[t][1][k]) + (k === 'exp_cards' ? 0.01 : 0.0001);
    assert.equal(differences(page, s).length, 1, `a wrong ${k} in ${t} is not noticed`);
  }
  const derby = mine(d.plb_match_predictions, 'LL').find((r) => r.fixture_id % 10 === 0), plain = d.plb_match_predictions.filter((r) => r.derby).length;
  assert.ok(derby.derby && plain === 4, 'the derbies are not marked');
}
ok(`every number saved is the page's, in four leagues, with and without team sheets (${compared} rows)`);

/* WHO IS OUT. The marks are in the price, so the record has to read the same list as the
   page and think it the same age. A list that is missing or too old gives no marks on
   either side: the match is saved as the page then shows it, and does not wait. */
{
  const at = T0 - 2 * H, got = {};
  for (const [why, age] of [['fresh', 3], ['old', 49], ['no time on it', null], ['missing', 'none']]) for (const [s, sheets] of [['', null], [', team sheets', someSheets]]) {
    lay({ age, sheets }); set(); const said = run(JOB, at); const d = got[why + s] = db(), page = pagePrices(box, NOW);
    assert.deepEqual(differences(page, saved(d)), [], `a list that is ${why}${s}: saved and page differ`);
    assert.ok(page.leagues.every((l) => l.injuryList.ok === (why === 'fresh')), `a list that is ${why}: the page has it the other way`);
    assert.deepEqual([d.plb_match_predictions.length, d.plb_card_predictions.length], [16, 256], `a list that is ${why}${s}: a match waited`);
    assert.equal((said.match(/without OUT and DOUBT marks/g) || []).length, why === 'fresh' ? 0 : 8, `a list that is ${why}: the job does not say so`);
    for (const l of page.leagues) for (const fx of l.fixtures.filter((f) => f.r === 30)) {
      const rows = Array.from(page.price(l, fx).home.all), mark = (k) => rows.find((r) => r.p.n === name(fx.h, k)).mark || null;
      const named = !!(sheets && sheets[fx.id]);
      assert.deepEqual([mark(OUT), mark(DOUBT)], why === 'fresh' && !named ? ['OUT', 'DOUBT'] : [null, null], `a list that is ${why}${s}: ${l.code} ${fx.h} has the wrong marks in its price`);
    }
  }
  const row = (d, k, t = 'plb_card_predictions') => d[t].filter((r) => r.player === name(r.club, k));
  assert.ok(row(got.fresh, DOUBT).length > 0 && row(got.fresh, DOUBT).every((r) => r.prob < row(got.old, DOUBT).find((x) => x.fixture_id === r.fixture_id && x.club === r.club).prob), 'a doubt is saved at the chance of a fit man');
  assert.deepEqual([row(got.fresh, OUT).length, row(got.old, OUT).length], [0, 32], 'the made-up list does not show who is out');
  assert.ok(got.fresh.plb_match_predictions.every((r, i) => r.exp_cards !== got.old.plb_match_predictions[i].exp_cards), 'the marks do not reach the match totals');
  for (const s of ['', ', team sheets']) for (const why of ['no time on it', 'missing']) assert.deepEqual(got[why + s], got['old' + s], `a list that is ${why}${s} is not treated as an old one`);

  /* SAVED WITH THE MARKS KNOWN THEN, and never revised: the doubt is ruled out, the man
     who was out is fit, another is hurt, and nothing saved moves. */
  lay(); set(); run(JOB, T0 - 30 * H); const first = db();
  assert.ok(first.plb_match_predictions.length === 16 && first.plb_acca_legs.length > 0);
  const news = { marks: [[DOUBT, 'Missing Fixture'], [4, 'Missing Fixture']] };
  for (const age of [3, 49, 'none']) { lay({ ...news, age }); run(JOB, T0 - 5 * H); assert.deepEqual(db(), first, 'a saved price was revised when the list of who is out changed'); }
  lay(news); date(T0 - 5 * H); assert.ok(differences(pagePrices(box, NOW), saved(first)).length > 50, 'the news does not change the page, so this proves nothing');

  /* THE SLIPS. One picked now has the match card's own chances. Once the news moves the
     match card, or when it was picked on the older method, it keeps its own and says so. */
  const ctx = { console, PLDCore: C }; ctx.window = ctx; ctx.globalThis = ctx; vm.createContext(ctx);
  for (const f of ['accas', 'share']) vm.runInContext(readFileSync(join(root, 'assets', `${f}.js`), 'utf8'), ctx);
  const pageAt = (o) => { lay(o); date(T0 - 30 * H); return pagePrices(box, NOW); }, then = pageAt(), after = pageAt(news);
  const card = (pg, leg) => { const l = pg.leagues.find((x) => x.code === leg.league), fx = l.fixtures.find((f) => f.id === leg.fixture_id); return Array.from(pg.price(l, fx)[leg.club === fx.h ? 'home' : 'away'].all).find((r) => r.p.n === leg.player); };
  let moved = 0;
  for (const a of first.plb_accas) {
    const legs = first.plb_acca_legs.filter((l) => l.acca_id === a.id), pic = ctx.PLDShare.accaRowSpec(a, legs, {});
    assert.match(pic.chance, /as saved when picked/, 'a slip does not say its chances are as saved');
    legs.forEach((l, i) => {
      assert.ok(Math.abs(pic.legs[i].prob - card(then, l).prob) <= 0.00005 + 1e-9, `${a.id}: ${l.player} was picked at a chance the match card did not have`);
      moved += Math.abs(pic.legs[i].prob - card(after, l).prob) > 0.0005;
    });
    const old = ctx.PLDShare.accaRowSpec(a, legs.map((l) => ({ ...l, prob: 0.4321, model_version: C.olderRecordVersion(l.league) })), { older: true });
    assert.ok(old.legs.every((l) => l.prob === 0.4321) && /as saved when picked/.test(old.chance) && /Older method/.test(old.subtitle), 'an old slip has lost its chances or its label');
  }
  assert.ok(moved > 0, 'the news moves no leg, so this does not show that a slip keeps its chances');
}
ok('the marks in a saved price are the ones on the page then, an old or missing list gives none, and no saved price is revised');

/* ONE SUM, IN ONE PLACE. How a side's cards are shared out can change, and the
   record must follow without a line of its own moving. So the shared price is
   changed here, for a whole side and its total, and everything saved has to move
   with the page. */
{
  lay(); set(); run(JOB, T0 - 2 * H); const was = db(), file = join(box, 'assets', 'pricing.js'), src = readFileSync(file, 'utf8');
  writeFileSync(file, src + `
;(function (root) {
  var api = typeof module !== 'undefined' && module.exports ? module.exports : root.PLDPricing, make = api.make;
  api.make = function () {
    var P = make.apply(null, arguments), price = P.price;
    P.price = function (L, fx) {
      var p = price(L, fx); if (!p) return p;
      ['home', 'away'].forEach(function (k) {
        p[k].all = p[k].all.map(function (t) { return Object.assign({}, t, { prob: t.prob / 2 }); });
        p[k].ps = p[k].ps.map(function (v) { return v / 2; });
      });
      p.m = Object.assign({}, p.m, { expected: p.m.expected + 1 });
      return p;
    };
    return P;
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
`);
  set(); run(JOB, T0 - 2 * H); const d = db();
  assert.deepEqual(differences(pagePrices(box, NOW), saved(d)), [], 'the shared price changed and the record did not follow the page');
  for (const [t, k] of [['plb_card_predictions', 'prob'], ['plb_match_predictions', 'exp_cards'], ['plb_match_predictions', 'exp_points'], ['plb_acca_legs', 'prob']]) {
    assert.ok(d[t].length === was[t].length && d[t].every((r, i) => r[k] !== was[t][i][k]), `${t}.${k} is not taken from the shared price`);
  }
  writeFileSync(file, src);
  for (const f of ['scripts/accas.mjs', 'netlify/lib/desk.mjs']) assert.ok(!/\.(minuteWeights|xiWeights|matchLambdas|lambdasFromWeights|cardLambda|pCardFromLambda|shrinkRate|teamCardMarkets)\(/.test(readFileSync(join(root, f), 'utf8')), `${f} works out a side's cards itself`);
}
ok('a change to the shared price of a side reaches every number saved');

/* ---- 2. the wait for a referee ------------------------------------------------- */
{
  const none = { refs: [null, 'Nobody Knows', 'Strict Official', null] };
  lay({ list: Object.fromEntries(Object.keys(CODES).map((c) => [c, fixtures(c, none)])) });
  const has = (d, t) => [...new Set(mine(d[t], 'SA').map((r) => r.fixture_id % 10))].sort();
  set(); run(JOB, T0 - 19 * H); let d = db();
  for (const t of ['plb_card_predictions', 'plb_match_predictions']) assert.deepEqual(has(d, t), [2], `${t}: nineteen hours out, only the match with a rated referee is saved`);
  run(JOB, T0 - 18 * H); const late = db();
  for (const t of ['plb_card_predictions', 'plb_match_predictions']) {
    assert.deepEqual(has(late, t), [0, 1, 2, 3], `${t}: eighteen hours out, the rest are saved without one`);
    assert.deepEqual(late[t].slice(0, d[t].length), d[t], `${t}: what was saved first has moved`);
  }
  assert.deepEqual(differences(pagePrices(box, NOW), saved(late)), []);
  /* Named an hour later, and a player falls out: the match was saved, and stays. */
  lay(); run(JOB, T0 - 17 * H); assert.deepEqual(db(), late, 'a match already saved was added to');
  set(); run(JOB, T0 + H); d = db();
  assert.equal(TABLES.reduce((n, t) => n + d[t].length, 0), 0, 'something was saved after kick-off');
}
ok('a match waits for its referee, and is saved without one from eighteen hours before');

/* ---- 3. who is never saved ------------------------------------------------------ */
{
  lay(); set(); run(JOB, T0 - 2 * H); const d = db();
  const at = (rows, k) => rows.filter((r) => r.player === name(r.club, k));
  assert.equal(at(d.plb_card_predictions, OUT).length + at(d.plb_acca_legs, OUT).length, 0, 'a player who is out was saved');
  assert.equal(at(d.plb_card_predictions, IDLE).length + at(d.plb_acca_legs, IDLE).length, 0, 'a player with no minutes was saved');
  assert.ok(at(d.plb_card_predictions, DOUBT).length > 0, 'a doubt is not out, and was left off');
  /* He is there to be left out: with nobody injured he is the one the page leads with. */
  lay({ out: false }); set(); run(JOB, T0 - 2 * H);
  assert.ok(at(db().plb_acca_legs, OUT).length > 5, 'the man who is out would not have been a leg anyway, so this proves nothing');
  /* Up from the division below: a full season's minutes there, a rate from it, and
     not one game here. PLDCore.shareMinutes says so and a slip must believe it. */
  const men = squad('PL').map((p) => (p.n === name(p.c, 5) ? { ...p, b: 'EFL', yc: 16, y: 0.9, r: 3, ph: `https://x.test/players/${p.c}.png` } : p));
  lay({ players: { PL: men } }); set(); run(JOB, T0 - 2 * H);
  const pl = mine([...db().plb_acca_legs, ...db().plb_card_predictions], 'PL');
  assert.ok(pl.length > 60 && !pl.some((r) => r.player === name(r.club, 5)), 'a man who has not played this season was saved');
}
ok('nobody who is out is saved, and nobody without minutes this season is on a slip');

/* ---- 4. the switch ---------------------------------------------------------------- */
const older = (code) => C.olderRecordVersion(code);
const oldPlayer = (code, r, i, over = {}) => { const f = fixtures(code).find((x) => x.r === r && x.id % 10 === i); return { season: SEASON, league: code, md: r, fixture_id: f.id, kickoff: f.d, player: name(f.h, 4), club: f.h, prob: 0.5, model_version: older(code), ...over }; };
const oldMatch = (code, r, i, over = {}) => { const f = fixtures(code).find((x) => x.r === r && x.id % 10 === i); return { season: SEASON, league: code, matchday: r, fixture_id: f.id, kickoff: f.d, home: f.h, away: f.a, exp_cards: 9, model_version: older(code), ...over }; };
const oldLeg = (code, r, over = {}) => { const p = oldPlayer(code, r, 1); return { acca_id: 'ALL:2026-27:2027-03-06', leg: 1, league: code, player: p.player, club: p.club, fixture_id: p.fixture_id, kickoff: p.kickoff, prob: 0.5, carded: null, model_version: older(code), ...over }; };
{
  /* A round begun on the older method, by whichever table got there first, gets
     nothing more in any of them. One league is left clean and carries on. */
  const begun = { PL: { plb_card_predictions: [oldPlayer('PL', 30, 0)] }, EFLC: { plb_match_predictions: [oldMatch('EFLC', 30, 2)] }, LL: { plb_acca_legs: [oldLeg('LL', 30)] } };
  const seed = Object.fromEntries(TABLES.map((t) => [t, Object.values(begun).flatMap((x) => x[t] || [])]));
  seed.plb_accas = [{ id: 'ALL:2026-27:2027-03-06', league: 'ALL', status: 'open', legs: 3 }];
  lay(); set(seed);
  for (const now of [T0 - 30 * H, T0 - 11 * H, T0 - H]) run(JOB, now);
  let d = db();
  for (const t of TABLES) for (const code of Object.keys(begun)) assert.deepEqual(mine(d[t], code), mine(seed[t], code), `${code}: round 30 was begun on the older method, and ${t} has more of it or less`);
  assert.deepEqual([mine(d.plb_match_predictions, 'SA').length, mine(d.plb_card_predictions, 'SA').length, mine(d.plb_accas, 'SA').length], [4, 64, 1], 'a league with nothing saved did not start');
  assert.deepEqual(d.plb_accas[0], seed.plb_accas[0], 'an open slip was changed');
  /* The next round is new in every league, whole, and none of it is the older method. */
  run(JOB, T0 + 7 * 24 * H - 11 * H); d = db();
  for (const code of Object.keys(CODES)) {
    const m = mine(d.plb_match_predictions, code).filter((r) => r.matchday === 31), p = mine(d.plb_card_predictions, code).filter((r) => r.md === 31);
    assert.deepEqual([m.length, p.length], [4, 64], `${code}: round 31 did not start on the new method`);
    assert.ok([...m, ...p, ...d.plb_acca_legs.filter((l) => l.acca_id === `${code}:${SEASON}:31`)].every((r) => r.model_version === C.recordVersion(code)), `${code}: round 31 is not stamped with the new method`);
  }
  for (const code of Object.keys(CODES)) for (const r of [30, 31]) {
    const v = new Set([...mine(d.plb_card_predictions, code).filter((x) => x.md === r), ...mine(d.plb_match_predictions, code).filter((x) => x.matchday === r),
      ...mine(d.plb_acca_legs, code).filter((x) => Math.floor((x.fixture_id % 1000) / 10) === r)].map((x) => x.model_version));
    assert.equal(v.size, 1, `${code} round ${r} is half one method and half the other`);
  }
  /* A match of round 30 put off for a month: its round is an old one, so it is not
     saved, while the same thing in a league that began clean is. */
  const off = (code) => { const f = fixtures(code)[3]; return fixtures(code, { over: { 303: { d: '2027-04-07T19:00:00+00:00' } } }).map((x) => (x.id === f.id || x.r > 31 ? x : { ...x, st: 'FT' })); };
  const list = Object.fromEntries(Object.keys(CODES).map((c) => [c, off(c).filter((f) => f.r !== 32)]));
  lay({ list }); set({ ...seed, plb_accas: [] }); run(JOB, Date.parse('2027-04-07T17:00:00Z')); d = db();
  for (const code of Object.keys(begun)) assert.equal(mine(d.plb_match_predictions, code).length + mine(d.plb_card_predictions, code).length,
    seed.plb_match_predictions.filter((r) => r.league === code).length + seed.plb_card_predictions.filter((r) => r.league === code).length, `${code}: a postponed match of an old round was saved on the new method`);
  assert.equal(mine(d.plb_match_predictions, 'SA').length, 1, 'a postponed match of a round nobody had begun was not saved');
  /* ANY other version, not only the last one: a round could have been begun on one
     from before that, or by a row with no version on it. */
  lay();
  for (const v of ['a version before that', null]) {
    const other = { plb_accas: [], plb_card_predictions: [oldPlayer('PL', 30, 0, { model_version: v })], plb_match_predictions: [oldMatch('EFLC', 30, 2, { model_version: v })], plb_acca_legs: [oldLeg('LL', 30, { model_version: v, acca_id: 'LL:x' })] };
    set(other); run(JOB, T0 - H); const got = db();
    for (const code of ['PL', 'EFLC', 'LL']) for (const t of TABLES) assert.deepEqual(mine(got[t], code), mine(other[t], code), `${code}: round 30 has a row saved as ${v}, and ${t} was added to`);
    assert.equal(mine(got.plb_match_predictions, 'SA').length, 4);
  }
  /* A record that cannot be read is not an empty one. */
  lay();
  for (const [cmd, t] of [['build', 'plb_card_predictions'], ['build', 'plb_acca_legs'], ['predict', 'plb_match_predictions'], ['match-predict', 'plb_card_predictions']]) {
    set(seed); run([cmd], T0 - 2 * H, `GET ${t}`);
    for (const x of TABLES) assert.deepEqual(db()[x].filter((r) => !['SA', 'ALL'].includes(r.league) || x === 'plb_acca_legs').length, seed[x].filter((r) => r.league !== 'ALL').length, `${cmd} wrote to ${x} without being able to read ${t}`);
  }
}
ok('a round begun on the older method gets nothing more, and the next one is new and whole');

/* ---- 5. old rows are graded and never rewritten ------------------------------------ */
{
  const p = [oldPlayer('LL', 30, 0, { carded: null }), oldPlayer('LL', 30, 1, { carded: null })], m = oldMatch('LL', 30, 0, { settled_at: null }), leg = oldLeg('LL', 30, { player: p[0].player, fixture_id: p[0].fixture_id });
  const result = (id, h, a, men) => ({ fixture: { status: { short: 'FT' } }, teams: { home: { id: 1 }, away: { id: 2 } }, events: men.map((n) => ({ type: 'Card', detail: 'Yellow Card', team: { id: 1 }, player: { id: 5, name: n } })) });
  const f = fixtures('LL');
  const seed = { plb_card_predictions: p, plb_match_predictions: [m], plb_acca_legs: [leg], plb_accas: [{ id: leg.acca_id, league: 'ALL', status: 'open', legs: 1, stake: 0.5, priced_odds: 3 }],
    results: { [f[0].id]: result(f[0].id, 0, 0, [p[0].player]), [f[1].id]: result(f[1].id, 0, 0, []) } };
  lay({ list: { LL: f.map((x) => (x.r === 30 ? { ...x, st: 'FT' } : x)) } }); set(seed);
  run(['settle', 'grade', 'match-grade'], T0 + 5 * H); const d = db();
  assert.deepEqual(d.plb_card_predictions.map((r) => r.carded), [true, false], 'an old player forecast was not graded');
  assert.deepEqual([d.plb_match_predictions[0].cards_total, d.plb_acca_legs[0].carded, d.plb_accas[0].status], [1, true, 'won'], 'an old match or slip was not settled');
  for (const t of TABLES) seed[t].forEach((r, i) => { for (const k of Object.keys(r)) if (r[k] !== null && k !== 'status') assert.deepEqual(d[t][i][k], r[k], `${t}: grading changed ${k}`); });
}
ok('rows on the older method are still graded, and nothing in them is rewritten');

/* ---- 6. the readers ------------------------------------------------------------------- */
{
  process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'x';
  const R = await import('../netlify/lib/record.mjs'), real = globalThis.fetch;
  const players = (n, code, v, carded) => Array.from({ length: n }, (_, i) => ({ season: '2030-31', league: code, md: 5, prob: 0.3, carded, model_version: v, logged_at: `2030-10-0${1 + (i % 9)}` }));
  const matches = (n, code, v, cards) => Array.from({ length: n }, () => ({ season: '2030-31', league: code, matchday: 5, kickoff: '2030-10-01T15:00:00Z', home: 'AAA', away: 'BBB', exp_cards: 4, p_over_3_5: 0.5, p_over_4_5: 0.3, exp_points: 40, points_total: cards * 10, cards_total: cards, referee: null, ref_carded: false, model_version: v }));
  const ask = async (p, m) => {
    globalThis.fetch = async (url) => ({ ok: true, json: async () => (String(url).includes('plb_match_predictions') ? m : p) });
    try { return await R.record({}); } finally { globalThis.fetch = real; }
  };
  /* Each old league has a version older still, which is in neither. */
  const op = ['PL', 'LL'].flatMap((c) => [...players(10, c, older(c), false), ...players(3, c, 'before that', true)]), om = ['PL', 'LL'].flatMap((c) => [...matches(6, c, older(c), 2), ...matches(2, c, 'before that', 9)]);
  const zero = await ask(op, om);
  assert.deepEqual([zero.players.n, zero.players.older.n, zero.players.older.topHits, zero.matches.n, zero.matches.older.overall.n, zero.matches.older.overall.actual], [0, 20, 0, 0, 12, 2], 'day one: the new record is not nought, or the older one is not itself');
  assert.match(zero.method, /never add the two together/); assert.match(zero.method, /before team sheets/);
  const both = await ask([...op, ...players(5, 'PL', C.recordVersion('PL'), true)], [...om, ...matches(1, 'LL', C.recordVersion('LL'), 7)]);
  assert.deepEqual([both.players.n, both.players.topHits, both.players.older.n, both.matches.overall.n, both.matches.overall.actual, both.matches.older.overall.n], [5, 5, 20, 1, 7, 12], 'the two methods have been added up');
  assert.deepEqual(Object.keys(both.players.older.byLeague), ['PL', 'LL']);
  assert.ok(!('matches' in both.matches.older), 'the connector sends the whole of the older list');
  /* The slips. One leg on the older method is enough to make the whole slip that. */
  const slip = (id, over = {}) => ({ id, league: 'LL', season: SEASON, matchday: 30, kickoff_first: KICK, status: 'lost', legs: 2, stake: 0.5, fair_odds: 9, priced_odds: 8, returns: 0, pl: -0.5, ...over });
  const slips = [slip('new'), slip('old', { status: 'won', returns: 4, pl: 3.5 }), slip('mixed', { league: 'ALL' }), slip('bare')];
  const legsOf = (id, vs) => vs.map((v, i) => ({ acca_id: id, leg: i + 1, league: 'LL', player: 'P', club: 'QAA', prob: 0.3, fair_odds: 3, priced_odds: 3, carded: false, model_version: v }));
  const now = C.recordVersion('LL'), legs = [...legsOf('new', [now, now]), ...legsOf('old', [older('LL'), null]), ...legsOf('mixed', [now, older('PL')])];
  const told = await R.accasFor(null, async (url) => ({ ok: true, json: async () => (url.includes('plb_acca_legs') ? legs : slips) }));
  assert.deepEqual(told.accas.map((a) => [a.id, a.method]), [['new', 'current'], ['old', 'older'], ['mixed', 'older'], ['bare', 'unknown']], 'the connector gives a slip the wrong method');
  assert.match(told.method_note, /never add their profit together/); assert.match(told.method_note, /could not be read/);
  const unread = await R.accasFor(null, async (url) => ({ ok: !url.includes('plb_acca_legs'), json: async () => slips }));
  assert.deepEqual(unread.accas.map((a) => a.method), Array(4).fill('unknown'), 'a failed read gives an acca a method');
  /* The accas page, by its own functions. */
  const today = readFileSync(join(root, 'today.html'), 'utf8');
  const fn = (n) => { const a = today.indexOf(`\n  function ${n}(`); assert.ok(a > 0, `today.html has lost ${n}`); return today.slice(a, today.indexOf('\n  }\n', a) + 5); };
  const by = {}; for (const l of legs) (by[l.acca_id] = by[l.acca_id] || []).push(l);
  const draw = (list, by_ = by) => {
    const els = {}, $ = (id) => (els[id] = els[id] || { innerHTML: '', textContent: '', hidden: true });
    new Function('C', '$', 'list', 'by', `var TRACK = {}, STAKE = 0.5; function money(v) { return (v < 0 ? '-' : '') + '£' + Math.abs(v).toFixed(2); } function accaRowHTML(a) { return '[' + a.id + ']'; }
      ${['trackIsNew', 'trackSumHTML', 'renderTrack'].map(fn).join('')} renderTrack(list, by);`)(C, $, list, by_);
    const plain = (s) => s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(), [top, under] = $('#trackList').innerHTML.split('Older method');
    return { sum: plain($('#trackSum').innerHTML), top: plain(top), under: under == null ? null : plain(under) };
  };
  const page = draw(slips);
  assert.match(page.sum, /^0 of 1 landed · staked £0\.50 · -£0\.50/, 'the headline of the accas page counts the older slips');
  assert.match(page.top, /^The picks in this acca did not load.*\[bare\]\[new\]$/); assert.match(page.under, /1 of 2 landed · staked £1\.00 · £3\.00 .*\[old\]\[mixed\]$/); assert.match(page.under, /two did not always match/);
  /* NOT ONE LEG LOADED. The accas are there, in no record, and it says why. */
  const failed = draw(slips, {});
  assert.deepEqual([failed.sum, failed.under], ['', null], 'accas with no picks loaded are in a record');
  assert.match(failed.top, /^The picks in these accas did not load.*\[new\]\[old\]\[mixed\]\[bare\]$/); assert.ok(!/No accas yet|from zero/.test(failed.top));
  /* And the page gets that far when the request for them fails, either way. */
  const src = fn('trackRows'), one = [{ id: 'a' }];
  for (const legs_ of [async () => ({ ok: false }), async () => { throw new Error('offline'); }]) {
    const got = await new Function('fetch', 'SUPA', `${src} return trackRows();`)(async (u) => (u.includes('plb_acca_legs') ? legs_() : { ok: true, json: async () => one }), { url: '', key: '' });
    assert.deepEqual(got, { accas: one, by: {} }, 'a failed request for the picks loses the accas');
  }
  const start = draw(slips.slice(1, 3));
  assert.equal(start.sum, 'none logged yet'); assert.match(start.top, /starts again from zero/); assert.ok(start.under.includes('[old]'));
  assert.equal(draw(slips.slice(0, 1)).under, null, 'an older method with nothing in it');
  for (const code of V.LEAGUES) assert.ok(V.currentVersion(code) !== V.olderVersion(code) && C.onPageBasis(V.currentVersion(code)) && !C.onPageBasis(V.olderVersion(code)), code);
}
ok('every answer keeps the older method apart, and starts from nought');

/* ---- 7. the stamp ------------------------------------------------------------------------ */
{
  const src = readFileSync(join(root, 'assets', 'core.js'), 'utf8');
  const stamps = (s) => { const m = { exports: {} }; new Function('module', 'exports', s)(m, m.exports); return ['PL', 'LL'].map(m.exports.recordVersion); };
  const was = stamps(src);
  assert.deepEqual(was, [C.recordVersion('PL'), C.recordVersion('LL')]);
  for (const [re, moved] of [[/(const CARD_CONVERSION = ')([^']+)'/, [true, true]], [/(const SHRINK_MATCHES = )(\d+)/, [true, true]], [/(const HISTORY_K = )(\d+)/, [true, false]], [/(const RECORD_BASIS = ')([^']+)'/, [true, true]]]) {
    assert.ok(re.test(src), `core.js no longer declares ${re}`);
    const now = stamps(src.replace(re, (x, a, b) => (/'$/.test(x) ? `${a}${b}x'` : `${a}${Number(b) + 1}`)));
    assert.deepEqual(now.map((v, i) => v !== was[i]), moved, `the stamp and ${re} do not move together`);
  }
}
ok('the version stamp moves with the numbers behind it');

/* ---- 8. the prices, against fixed answers -------------------------------------------------- */
{
  /* A league of its own for this. The sixth man of each side came up from the division
     below: his minutes are last season's, and he has played three games here. The
     seventh came up and has not played. Outside the Premier League the eighth plays and
     has no record to rate him on. Every fixture has two halves that differ. */
  const up = (code) => squad(code).map((p) => {
    const k = 'ABCDEFGHIJKLMNO'.indexOf(p.n[0]), i = clubsOf(code).indexOf(p.c), now = { ...p, sm: p.min };
    return k === 5 || k === 6 ? { ...now, b: CODES[code][2], min: 2900, yc: 12 - k, sm: k === 5 ? 270 : null, ph: `https://x.test/players/${i * 100 + k}.png` }
      : k === 7 && code !== 'PL' ? { ...now, b: 'NEW', min: 0, yc: null, y: null, sm: 600, sc: 2 } : now;
  });
  const apps = (code) => clubsOf(code).map((c, i) => ({ c, id: String(i * 100 + 5), n: name(c, 5), m: [90, 90, 90] }));
  const books = () => { for (const [code, [file, k]] of Object.entries(CODES)) put(`${file}_bookings.js`, `const ${k}_BOOKINGS = ${JSON.stringify({ season: SEASON, rounds: 29, players: [], form: {}, apps: apps(code) })};\n`); };
  const men = Object.fromEntries(Object.keys(CODES).map((c) => [c, up(c)]));
  const at = (sheets, players = men) => { lay({ sheets, players }); books(); set(); run(JOB, T0 - 2 * H); return db(); };
  const plain = at(null), named = at(someSheets);
  for (const code of ['PL', 'LL', 'SA']) { const f = fixtures(code)[0], m = C.magnetFactor(C.drawTable([...past(code), ...fixtures(code)], stats(code), { before: f.d }), f.h).value; assert.ok(Math.abs(m - 1) > 0.01, `${code}: no opponent factor in the made-up league`); }
  const byMatch = (d, id) => d.plb_match_predictions.find((r) => r.fixture_id === id);
  const sum = (d) => { let h = 0; const s = JSON.stringify(TABLES.map((t) => d[t].map((r) => { const { logged_at, created_at, model_version, ...x } = r; return x; }))); for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0; return (h >>> 0).toString(16); };
  const read = (d) => Object.fromEntries(Object.keys(CODES).map((code) => [code, fixtures(code).filter((f) => f.r === 30).map((f) => {
    const m = byMatch(d, f.id), top = d.plb_card_predictions.filter((r) => r.fixture_id === f.id && r.club === f.h)[0];
    return `${f.h} ${m.exp_cards_home} ${f.a} ${m.exp_cards_away} o3.5 ${m.p_over_3_5} pts ${m.exp_points} ${top.player} ${top.prob}`;
  })]));
  const answers = { 'no team sheets': read(plain), 'team sheets for the first match': read(named), 'every row': [sum(plain), sum(named)] };
  if (process.argv.includes('--answers')) { console.log(JSON.stringify({ [C.recordVersion('PL')]: answers }, null, 2)); process.exit(0); }
  const pins = JSON.parse(readFileSync(join(root, 'scripts', 'record-answers.json'), 'utf8')), stamp = C.recordVersion('PL');
  assert.ok(pins[stamp], `the record has a new version, ${stamp}, with no fixed answers. Add them to scripts/record-answers.json with --answers, and leave the old ones there`);
  assert.deepEqual(answers, pins[stamp], `a match is priced differently and the record's version is still ${stamp}. Old and new forecasts would be added together. `
    + 'Change RECORD_BASIS in assets/core.js, then add the new answers beside these. Only if nothing has been saved on this version yet may its answers be replaced');
  const all = Object.values(pins).map((p) => JSON.stringify(p)); assert.equal(new Set(all).size, all.length, 'two versions have the same answers');

  /* BOTH SHEETS OR NEITHER. One side's sheet alone changes no price. It does say who is
     not in the squad, so that side's list can be other men, each at the same chance. */
  const chance = new Map(plain.plb_card_predictions.map((r) => [`${r.fixture_id}|${r.player}`, r.prob]));
  const half = (side) => Object.fromEntries(Object.entries(someSheets).map(([id, s]) => [id, Object.fromEntries([Object.entries(s)[side]])]));
  for (const side of [0, 1]) {
    const d = at(half(side)), both = d.plb_card_predictions.filter((r) => chance.has(`${r.fixture_id}|${r.player}`));
    assert.deepEqual(d.plb_match_predictions, plain.plb_match_predictions, 'a match is priced on one team sheet');
    assert.ok(both.length > 200 && both.every((r) => r.prob === chance.get(`${r.fixture_id}|${r.player}`)), 'a player is priced on one team sheet');
  }
  for (const code of Object.keys(CODES)) assert.notEqual(answers['no team sheets'][code][0], answers['team sheets for the first match'][code][0], `${code}: two team sheets change nothing`);

  /* A MAN WITH NO MINUTES IS IN NO LIST AND NO TOTAL: without him in the squad at all
     every number is the same. */
  const gone = at(null, Object.fromEntries(Object.entries(men).map(([c, l]) => [c, l.filter((p) => p.n !== name(p.c, IDLE))])));
  assert.deepEqual(gone.plb_match_predictions, plain.plb_match_predictions, 'a man with no minutes is in a total');
  assert.ok(![...plain.plb_card_predictions, ...plain.plb_acca_legs].some((r) => r.player === name(r.club, IDLE)), 'a man with no minutes is on a list');
  /* One who plays and has no rate is in the total, at his position's average, and on no list. */
  const fewer = at(null, Object.fromEntries(Object.entries(men).map(([c, l]) => [c, l.map((p) => (p.b === 'NEW' ? { ...p, sm: 0 } : p))])));
  for (const code of ['EFLC', 'LL', 'SA']) assert.notDeepEqual(mine(fewer.plb_match_predictions, code), mine(plain.plb_match_predictions, code), `${code}: a man with no rate is left out of the total`);
  assert.ok(![...plain.plb_card_predictions, ...plain.plb_acca_legs].some((r) => r.league !== 'PL' && r.player === name(r.club, 7)), 'a man with no rate is on a list');
  /* In the Premier League one up from below who has not played is no different. */
  const shy = at(null, { ...men, PL: men.PL.filter((p) => p.n !== name(p.c, 6)) });
  assert.deepEqual(mine(shy.plb_match_predictions, 'PL').map((r) => r.p_over_3_5), mine(plain.plb_match_predictions, 'PL').map((r) => r.p_over_3_5), 'one who has not played this season is in a total');

  /* WHAT THE SUMS ARE GIVEN. The league's own ledger and its own fixture list, which
     says which season it is, in every league and in the Premier League's model. */
  const asked = [], given = [], spy = { ...C, shareMinutes: (...a) => { asked.push(a); return C.shareMinutes(...a); } };
  const scope = { PLDCore: spy, console }; scope.window = scope; scope.globalThis = scope; vm.createContext(scope);
  for (const f of ['plmodel', 'pricing']) vm.runInContext(readFileSync(join(root, 'assets', `${f}.js`), 'utf8'), scope);
  const PM = scope.PLModel, P = scope.PLDPricing.make(spy, { ...PM, create: (o) => { given.push(o); return PM.create(o); } }, null);
  for (const code of Object.keys(CODES)) {
    const L = { code, clubs: clubsOf(code).map((c) => ({ short: c })), refs: REFS, players: up(code), fixtures: [...past(code), ...fixtures(code)], fxstats: stats(code), bookings: { rounds: 29, apps: apps(code) }, injuries: null, model: MODEL, sim: null };
    asked.length = 0; P.prepare(L);
    assert.ok(asked.length > 0 && asked.every((a) => a[0] === L.players && a[1] === L.bookings && a[2] === L.fixtures), `${code}: whose minutes count is asked without the league's ledger or its fixtures`);
  }
  assert.ok(given.length === 1 && given[0].fixtures && given[0].fixtures[0].id === past('PL')[0].id && given[0].ledger, 'the Premier League model is not given its fixtures');
}
ok('the prices are the fixed answers for this version of the record');

/* ---- 9. what an early release would lose, and one run at a time ------------------------------ */
{
  const now = T0 - 24 * H, fx = fixtures('LL', { refs: ['Strict Official', null, 'Nobody Knows', 'Mild Official'] });
  const rows = fx.filter((f) => f.r === 30).map((f) => ({ fixture_id: f.id, matchday: 30, kickoff: f.d, home: f.h, away: f.a, referee: f.ref, ref_carded: /Official/.test(f.ref || '') }));
  const go = (o = {}) => plan({ code: 'LL', rows, accas: [], graded: [], fixtures: fx, now, ...o }), id = (l) => l.map((r) => r.fixture_id % 10);
  const clean = go(); assert.deepEqual([clean.rounds[0].begun, clean.rounds[0].lost.length, clean.starts], [false, 0, 30], 'a round with nothing saved would lose something');
  const begun = { acca: { accas: [{ league: 'LL', matchday: 30, legs: [{}] }] }, all: { accas: [{ league: 'ALL', matchday: null, kickoff_first: KICK, legs: [{ league: 'LL', club: fx[2].h }] }] }, graded: { graded: [{ league: 'LL', md: 30 }] } };
  for (const [why, o] of Object.entries(begun)) {
    const p = go(o); assert.deepEqual([p.rounds[0].begun, id(p.rounds[0].lost), id(p.rounds[0].should), p.starts], [true, [1, 2], [0, 3], 31], `begun by ${why}: the wrong matches would be lost`);
    assert.match(say(p, now), /WOULD BE LOST if released now: .*no referee named/); assert.match(say(p, now), /First round on the new method: 31\./);
  }
  const soon = (ms) => go({ ...begun.acca, now: Math.min(...rows.map((r) => Date.parse(r.kickoff))) - 12 * H - ms }).rounds[0].lost.length;
  assert.ok(soon(60000) === 2 && soon(0) < 2, 'the old job waits until twelve hours before, no more and no less');
  assert.deepEqual(id(go({ ...begun.acca, now: T0 - 12 * H }).rounds[0].lost), [], 'twelve hours before, the old job saves them all');
  assert.equal(go({ accas: [{ league: 'PL', matchday: 30, legs: [{}] }] }).rounds[0].begun, false, "another league's acca begins this one's round");
  /* The days ahead: nothing before a round opens, then each nameless match until twelve
     hours before it, and nothing after that. */
  const day = Date.parse('2031-01-10T00:00:00Z'), one = (h, more) => ({ league: 'LL', kickoff: new Date(day + h * H).toISOString(), ref_carded: false, ...more });
  const later = ahead((t) => (t < day + 5 * H ? [] : [one(30), one(40), one(41, { ref_carded: true })]), day, 60);
  assert.deepEqual(later.map((s) => [(s.from - day) / H, (s.to - day) / H, s.n]), [[0, 5, 0], [5, 18, 2], [18, 28, 1], [28, 61, 0]], 'the days ahead are worked out wrongly');
  assert.deepEqual(later[1].by, { LL: 2 });
  const tool = readFileSync(join(root, 'scripts', 'release-check.mjs'), 'utf8');
  assert.ok(!/supabase|SERVICE_ROLE|rest\/v1/i.test(tool.slice(tool.indexOf('import '))), 'release-check reads the database');
  const job = readFileSync(join(root, '.github', 'workflows', 'accas.yml'), 'utf8').replace(/^\s*#.*$/gm, '');
  assert.match(job, /^concurrency:\n\s+group: accas\n\s+cancel-in-progress: false$/m, 'two runs of the record can overlap, or one can be stopped half way');
}
ok('an early release is told what it would lose, and two runs cannot overlap');
assert.ok(existsSync(join(root, 'scripts', 'compare-record.mjs')), 'the command that compares the real matches has gone');
console.log('check-record-basis: the record saves what the page shows, and starts again where that began');
