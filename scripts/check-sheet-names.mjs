#!/usr/bin/env node
/* A team sheet with one awkward name on it.
 *
 * One starter the join could not place used to void his whole side, and with
 * it the match. On 30 December 2026 that lost 4 of 14 sides. This holds the
 * three things PLDCore.lineupRoles now does about it:
 *   1. it pairs a leftover starter with an unclaimed squad player only on
 *      evidence that has never paired two different people;
 *   2. it carries ONE starter who is not in our list as an average starter,
 *      still counting eleven, and never when he might be somebody we do list;
 *   3. every caller prices such a side the same way, and says so.
 *
 * Every squad here is made up or written out in full, so no data refresh can
 * break this file. The history it rests on is in docs/lineup-pricing.md.
 *
 *     node scripts/check-sheet-names.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(join(root, f), 'utf8');
const C = require(join(root, 'assets', 'core.js'));
const near = (a, b, why) => assert.ok(Math.abs(a - b) < 1e-9, `${why}: ${a}, not ${b}`);
let passed = 0;
const ok = (what) => { console.log('  ok - ' + what); passed++; };

/* Ten men whose names share nothing with anybody below. */
const TEN = ['Aaron Quill', 'Ben Oxford', 'Carl Umber', 'Dan Vetch', 'Eli Wroth',
  'Finn Zorn', 'Gus Ibbot', 'Hal Jupp', 'Ian Krebs', 'Jon Lunt'];
const roles = (starter, extra, sub = []) =>
  C.lineupRoles({ start: [...TEN, starter], sub }, [...TEN, ...extra]);
/* Who the eleventh starter was paired with: a squad name, 'unknown', or null
   when the side is not used. */
const eleventh = (starter, extra, sub) => {
  const r = roles(starter, extra, sub);
  if (!r) return null;
  const named = extra.filter((n) => r[n] === 'start');
  assert.equal(named.length + C.unknownStarters(r), 1, `${starter}: not eleven starters`);
  return named[0] || 'unknown';
};

/* ---- 1. the pairings --------------------------------------------------- */
for (const [starter, squad] of [
  ['Y. Yarmolyuk', 'Yehor Yarmoliuk'],      // yu / iu
  ['Timur Tuterov', 'Tymur Tutierov'],      // ie / e, and y / i in the first name
  ['Enrico Delprato', 'E. Del Prato'],      // a space
  ['E. Kroupi', 'Junior Kroupi'],           // Junior is not a first name to disagree with
  ['Alejandro Catena', 'Catena'],           // one-word squad names
  ['Gleison Bremer', 'Bremer'],
]) {
  assert.equal(C.matchSquadName(starter, [squad]), null, `${starter} needs no new rule`);
  assert.equal(eleventh(starter, [squad, 'Sam Other']), squad, `${starter} was not paired with ${squad}`);
}
ok('the same man under two spellings is paired');

/* Different people, or nobody can say. The first two are real: both would have
   been paired by "same surname, only one of them left". */
for (const [starter, extra, why] of [
  ['M. James', ['A. James'], 'two different men at one club'],
  ['Arnau Martínez', ['M. Martinez'], 'two different men at one club'],
  ['Jacob Murphy', ['Luke Murphy'], 'brothers'],
  ['J. Murphy', ['Jacob Murphy', 'Josh Murphy'], 'brothers with one initial'],
  ['I. Yarmolyuk', ['Yehor Yarmoliuk'], 'the first initials disagree'],
  ['Taras Tuterov', ['Tymur Tutierov'], 'the first names disagree'],
  ['Junior Kroupi', ['Eli Kroupi'], 'Junior on the sheet says nothing about which Kroupi'],
  ['M. Silva', ['Silva', 'Junior Silva'], 'two squad players fit one starter'],
]) assert.equal(eleventh(starter, extra), null, `${starter} / ${extra}: ${why}, but the side was used`);
for (const [starter, squad] of [
  ['J. Martins', 'Javier Martinez'], ['A. Silvestre', 'Andre Silva'], ['J. Hernandez', 'Jorge Fernandez'],
  ['D. Kamada', 'Daniel Kamara'], ['B. Johnston', 'Brad Johnson'], ['L. Gomes', 'Luis Gomez'],
  ['P. Smyth', 'Paul Smith'], ['R. Pereyra', 'Rui Pereira'],
]) assert.equal(eleventh(starter, [squad]), 'unknown', `${starter} was paired with ${squad}`);
for (const [starter, squad] of [['R. Nielson', 'Reiss Nelson'], ['M. Nielsen', 'Mads Nelsen'], ['J. Pierre', 'Jon Perre']]) {
  assert.equal(eleventh(starter, [squad]), null, `${starter} / ${squad}: two real surnames, but the side was used`);
}
/* A second man of that surname in the squad, even one the sheet has placed. */
for (const lone of ['Junior Firpo', 'Firpo']) {
  assert.equal(C.lineupRoles({ start: [...TEN.slice(1), 'Eli Firpo', 'A. Firpo'] }, [...TEN, 'Eli Firpo', lone]), null,
    `${lone} was given to a new man while the club has another Firpo`);
}
ok('brothers, shared surnames and look-alike surnames are never paired');

/* One squad player, two claims. */
assert.equal(C.lineupRoles({ start: [...TEN.slice(1), 'Y. Yarmolyuk', 'Yehor Yarmolyuk'] },
  [...TEN, 'Yehor Yarmoliuk']), null, 'two starters took one squad player');
assert.equal(eleventh('E. Kroupi', ['Junior Kroupi'], ['F. Kroupi']), null,
  'a substitute fits the same squad player, and the starter was given him');
assert.equal(eleventh('Y. Yarmolyuk', ['Yehor Yarmoliuk'], ['Yehor Yarmoliuk']), 'unknown',
  'a squad player already on the bench was also made a starter');
ok('a squad player is claimed once, and an earlier exact match keeps him');

/* No other caller of the join moves. */
for (const [n, s] of [['E. Kroupi', 'Junior Kroupi'], ['Timur Tuterov', 'Tymur Tutierov'], ['Gleison Bremer', 'Bremer']]) {
  assert.equal(C.matchSquadName(n, [s]), null, 'the looser rules reached matchSquadName');
}
ok('matchSquadName itself is unchanged');

/* ---- 2. the starter we do not list ------------------------------------- */
const UNK = roles('C. Ezenwata', ['Reece Hart', 'Sol Park'], ['Reece Hart', 'Sol Park']);
assert.ok(UNK, 'one starter who is not in our list still voids the side');
assert.equal(C.unknownStarters(UNK), 1);
assert.equal(UNK['Reece Hart'], 'sub');
assert.equal(C.unknownStarters(roles('Sam Other', ['Sam Other'])), 0);
assert.equal(C.unknownStarters(null), 0);
assert.equal(C.lineupRoles({ start: [...TEN.slice(1), 'C. Ezenwata', 'D. Obuya'] }, TEN), null,
  'two starters who are not in our list, and the side was used');
assert.equal(C.lineupRoles({ start: [...TEN, ''] }, TEN), null, 'a blank name counted as a starter');
assert.equal(C.lineupRoles({ start: [...TEN] }, TEN), null, 'ten names made a side');
assert.equal(C.lineupRoles({ start: [...TEN, 'C. Ezenwata', 'Sam Other'] }, [...TEN, 'Sam Other']), null,
  'twelve names made a side');
/* He may be in our list after all. Pricing the listed man at nothing while he
   plays is worse than not using the sheet. */
assert.equal(roles('Álex Baena', ['Alejandro Baena Rodríguez']), null,
  'a starter who shares a surname with an unclaimed squad player was called unknown');
assert.equal(roles('Álvaro Carreras', ['Álvaro Fernández']), null,
  'a starter with an unclaimed squad player\'s first name was called unknown');
assert.ok(roles('J. Moylan', ['J. Alnwick']), 'one shared initial voids the side');
assert.equal(roles('Djené', ['D. Dakonam']), null, 'a nickname was called unknown');
assert.equal(roles('Rafa Garrido', ['Rafita']), null, 'a man we may list by nickname was called unknown');
assert.ok(roles('Costinha', ['Sam Other']), 'a one-word name nobody fits voids the side');
ok('one starter not in our list is carried, two are not, and a possible match is not');

{
  const list = [...TEN, 'Reece Hart', 'Sol Park'].map((n) => UNK[n] || null);
  const w = C.xiWeights(list, 1);
  const full = C.xiWeights([...Array(11).fill('start'), 'sub', 'sub']);
  near(w[0], full[0], 'his team-mates were promoted to fill his minutes');
  near(w.reduce((a, b) => a + b, 0) + full[0], 11, 'the side is not eleven strong');
  assert.deepEqual(C.xiWeights(list, 0), C.xiWeights(list), 'no unknown starter must change nothing');
  const ps = list.map((r, i) => (r === 'start' ? 0.1 + i / 100 : 0.02));
  const filled = C.fillUnknownStarter(ps, list, UNK);
  assert.equal(filled.length, ps.length + 1);
  assert.deepEqual(filled.slice(0, -1), ps, 'a listed player\'s chance moved');
  near(filled[filled.length - 1], 0.145, 'he is not the average of the ten starters');
  assert.equal(C.fillUnknownStarter(ps, list, null), ps);
  ok('the side still plays 990 minutes and he counts as an average starter');
}

/* If none of the ten is a goalkeeper, he is the goalkeeper. */
const KEEPERS = [{ n: 'Kit Glove', c: 'ZZZ', p: 'GK', min: 1800, yc: 1 }, { n: 'Lee Save', c: 'ZZZ', p: 'GK', min: 900, yc: 0 }];
const FIELD = TEN.map((n) => ({ n, c: 'AAA', p: 'DF', min: 900, yc: 2 }));
{
  const scale = (players) => C.unlistedScale(UNK, 'AAA', players);
  near(scale([...FIELD, ...KEEPERS]), (1 / 2700) / (20 / 9000), 'he is not at the league keepers\' rate');
  assert.equal(scale([...FIELD.slice(1), { ...FIELD[0], p: 'GK' }, ...KEEPERS]), 1, 'the side has its keeper, and he was priced as another');
  assert.equal(scale([...FIELD.slice(1), { ...FIELD[0], p: null }, ...KEEPERS]), 1, 'a starter with no position might be the keeper');
  assert.equal(scale(FIELD), 1, 'no keeper has a record to go by');
  assert.equal(C.unlistedScale(roles('Sam Other', ['Sam Other']), 'AAA', [...FIELD, ...KEEPERS]), 1);
  const list = [...Array(10).fill('start'), 'sub'];
  near(C.fillUnknownStarter([...Array(10).fill(0.2), 0.03], list, UNK, 0.25)[11], 0.05, 'the keeper\'s rate is not used');
}
ok('an unlisted goalkeeper is carried at a goalkeeper\'s rate');

/* ---- 3. every caller ---------------------------------------------------- */
/* A function lifted out of a page by name, so the page's own code runs. */
function lift(file, name) {
  /* The shared pages' pricing is in a file of its own, which today.html loads. */
  const src = read(file) + (file === 'today.html' ? read('assets/pricing.js') : '');
  const at = src.search(new RegExp(`function ${name}\\(`));
  assert.ok(at >= 0, `${file} has no ${name}`);
  const open = src.indexOf('{', src.indexOf(')', at));
  for (let i = open, d = 0; i < src.length; i++) {
    if (src[i] === '{') d++;
    if (src[i] === '}' && --d === 0) return src.slice(at, i + 1);
  }
  throw new Error(`${file}: ${name} never closes`);
}
const SQUAD = [...TEN, 'Reece Hart', 'Sol Park'].map((n, i) => (
  { n, c: 'AAA', p: 'MF', yc: 2, min: 900, _y90: 0.1 + i / 50, prob: 0.1 + i / 50 }));
/* The league, whose keepers play for another club: the unlisted man is a keeper. */
const LEAGUE = [...SQUAD, ...KEEPERS];
const SCALE = C.unlistedScale(UNK, 'AAA', LEAGUE);
assert.ok(SCALE > 0 && SCALE < 0.5);
const SHEET = { 7: { AAA: { start: [...TEN, 'C. Ezenwata'], sub: ['Reece Hart', 'Sol Park'] } } };
const LIST = SQUAD.map((p) => UNK[p.n] || null);
const W = C.xiWeights(LIST, 1);
const lamWant = SQUAD.map((p, i) => C.pCardFromLambda(C.cardLambda(p._y90, W[i] * 90, { ref: 1 })));
const mean = (ps) => ps.slice(0, 10).reduce((a, b) => a + b, 0) / 10;
const same = (got, want, who) => {
  assert.equal(got.length, 13, `${who}: ${got.length} chances for twelve listed players and one we do not list`);
  [...want, mean(want) * SCALE].forEach((v, i) => near(got[i], v, `${who}, chance ${i}`));
};

for (const [page, L] of [['eflc.html', 0], ['laliga.html', 0], ['seriea.html', 0], ['today.html', 1]]) {
  const box = { C, INJURIES: { rows: [], ok: true }, PLAYERS: LEAGUE, shareMin: (p) => p.min, XI_SHEETS: SHEET, L: { players: LEAGUE } };
  vm.createContext(box);
  vm.runInContext(lift(page, 'rolesFor') + ';' + lift(page, 'sideProbs'), box);
  const side = vm.runInContext(L ? "sideProbs(L, 'AAA', 1, rolesFor(L, { id: 7 }, 'AAA'), 1)"
    : "sideProbs('AAA', 1, rolesFor({ id: 7 }, 'AAA'), 1)", box);
  same(side.ps, lamWant, page);
  assert.equal(side.all.length, 12, `${page}: the starter we do not list is shown as a squad player`);
}
const plWant = SQUAD.map((p, i) => p.prob * W[i]);
{
  const box = { PLDCore: C, PL_PLAYERS: [...LEAGUE, ...SQUAD.map((p) => ({ ...p, c: 'BBB' }))], window: {},
    plShareMin: (p) => p.min, PL_INJ: { rows: [] }, XI_SHEETS: { 7: { AAA: SHEET[7].AAA, BBB: SHEET[7].AAA } } };
  box.gwCandidates = () => box.PL_PLAYERS.map((p) => ({ p, prob: p.prob }));
  vm.createContext(box);
  vm.runInContext(['rolesFor', 'plOwn', 'plMarks', 'plBoardSides'].map((n) => lift('index.html', n)).join(';'), box);
  const s = vm.runInContext("plBoardSides('AAA', 'BBB', null, false, 7)", box);
  same(s.hp, plWant, 'index.html home');
  same(s.ap, plWant, 'index.html away');
}
ok('all five pages price the side the same way');

/* A browser can hold last week's core.js beside this week's page for a few
   minutes. The page then prices without the sheet. It must not stop. */
{
  const OLD = { ...C };
  for (const f of ['unknownStarters', 'fillUnknownStarter', 'unlistedStarter', 'lineupStatus']) delete OLD[f];
  for (const page of ['eflc.html', 'laliga.html', 'seriea.html', 'today.html', 'index.html']) {
    const box = { C: OLD, PLDCore: OLD, INJURIES: { rows: [], ok: true }, PLAYERS: SQUAD, PL_PLAYERS: SQUAD, shareMin: (p) => p.min, XI_SHEETS: SHEET, L: { players: SQUAD } };
    vm.createContext(box);
    vm.runInContext(lift(page, 'rolesFor'), box);
    const call = { 'today.html': "rolesFor(L, { id: 7 }, 'AAA')", 'index.html': "rolesFor(7, 'AAA')" }[page] || "rolesFor({ id: 7 }, 'AAA')";
    assert.equal(vm.runInContext(call, box), null, `${page} uses a sheet its core.js cannot price`);
    if (page === 'index.html') continue;
    vm.runInContext(lift(page, 'sideProbs'), box);
    assert.equal(vm.runInContext(page === 'today.html' ? "sideProbs(L, 'AAA', 1, null, 1)" : "sideProbs('AAA', 1, null, 1)", box).ps.length, 13, 'nobody is sure to play, so twelve men cannot fill eleven places: a part of a match is left for somebody else');
  }
}
ok('a page beside an older core.js still prices');

/* The Premier League board Today uses, and the connector. Both need a fitted
   model or a data file to run end to end, so their one shared line is run and
   the rest is read. */
let plGot;
{
  const src = read('assets/plmodel.js');
  const body = src.match(/var side = function \(c, r\) \{[\s\S]*?\n {6}\};/);
  assert.ok(body, 'plmodel.board has no side()');
  const box = { C, INJURIES: null, fxId: 7, squadOf: () => [], shareMin: (p) => p.min, PLAYERS: LEAGUE, cands: SQUAD.map((p) => ({ p, prob: p.prob })), UNK };
  vm.createContext(box);
  same(plGot = vm.runInContext(`${body[0]} side('AAA', UNK).ps`, box), plWant, 'plmodel.js');
}
{
  const { _price, _starting } = await import('../netlify/lib/desk.mjs'), A = await import('./accas.mjs');
  /* The board's own chances, minutes and the starter we do not list included: neither is counted twice. */
  const sure = roles('Sam Other', ['Sam Other', 'Reece Hart'], ['Reece Hart']);
  assert.deepEqual(['Sam Other', 'Reece Hart', 'Not Named'].map((n) => _starting(sure, n)), [true, false, false]);
  assert.deepEqual([TEN[0], 'Reece Hart', 'Not Named'].map((n) => _starting(UNK, n)), [true, false, null]);
  /* The connector, run whole: its chances are the ones the pages add up. */
  const team = (c) => LEAGUE.map((p) => ({ ...p, c: p.c === 'AAA' ? c : `K${p.c}`, y: 0.2, f: 1, r: 1 })), both = [...team('AAA'), ...team('BBB').filter((p) => p.c === 'BBB')];
  const fx = { id: 7, h: 'AAA', a: 'BBB', r: 1, d: '2031-01-01T15:00:00Z', ref: null }, had = A.SHEETS[7];
  A.SHEETS[7] = { AAA: SHEET[7].AAA, BBB: SHEET[7].AAA };
  for (const [code, model] of [['LL', null], ['PL', { shrink: { ycMean: {}, ycLeague: 0.18, foulMean: {}, foulLeague: 1.1, strengthMatches: 6 } }]]) {
    const L = { code, players: both, refs: [], fixtures: [fx], fxstats: null, clubs: [], injuries: [], bookings: null, model, sim: null };
    A.PRICING.prepare(L);
    const sp = _price({ L, pl: L.pl, plDraw: null }, fx, 'AAA'), p = A.PRICING.price(L, fx);
    assert.equal(sp.ps.length, 13, `the connector, ${code}: ${sp.ps.length} chances for twelve listed players and one we do not list`);
    assert.deepEqual(sp.ps, p.home.ps, `the connector, ${code}`);
    const listed = p.home.all.filter((r) => UNK[r.p.n] === 'start').map((r) => r.prob);
    near(sp.ps[12], listed.reduce((a, b) => a + b, 0) / 10 * C.unlistedScale(UNK, 'AAA', both), `the connector, ${code}: the starter we do not list`);
  }
  if (had) A.SHEETS[7] = had; else delete A.SHEETS[7];
  /* Nobody it offers is missing from that sheet. The ordinary case is unchanged. */
  const { _splitOut } = await import('../netlify/lib/desk.mjs');
  const side = (starter) => ({ start: [...TEN, starter], sub: ['Reece Hart'] });
  const squad = [...TEN, 'Reece Hart', 'Not Named'].flatMap((n) => [{ n, c: 'AAA' }, { n, c: 'BBB' }]);
  const under = (sheets, fn) => { const was = A.SHEETS[7]; if (sheets[7]) A.SHEETS[7] = sheets[7]; else delete A.SHEETS[7]; try { return fn(); } finally { if (was) A.SHEETS[7] = was; else delete A.SHEETS[7]; } };
  const offered = (sheets) => under(sheets, () => _splitOut({ L: { players: squad }, players: squad, injuries: [] }, { id: 7, h: 'AAA', a: 'BBB' },
    squad.filter((p) => p.c === 'AAA').map((p) => ({ p, prob: 0.2 }))).playing.map((x) => x.p.n));
  assert.deepEqual(offered({ 7: { AAA: side('C. Ezenwata'), BBB: side('C. Ezenwata') } }), [...TEN, 'Reece Hart']);
  assert.ok(offered({}).includes('Not Named'), 'no team sheet, and a player is left out');
  /* Asked about one player, it says why it cannot tell. Nobody else gets the note. */
  const { _lineup } = await import('../netlify/lib/desk.mjs');
  const more = [...squad, { n: 'Sam Other', c: 'AAA' }, { n: 'Sam Other', c: 'BBB' }];
  const asked = (starter, name) => under({ 7: { AAA: side(starter), BBB: side(starter) } }, () => _lineup({ L: { players: more }, players: more, sheets: A.SHEETS }, { id: 7, h: 'AAA', a: 'BBB' }, 'AAA', name));
  assert.deepEqual(asked('C. Ezenwata', 'Not Named'), { lineup_confirmed: true, starting: null, on_bench: false,
    note_lineup: 'He is not named on the team sheet we have. One starter on it is not in our list.' });
  for (const [starter, name, starting] of [['C. Ezenwata', TEN[0], true], ['C. Ezenwata', 'Reece Hart', false], ['Sam Other', 'Not Named', false]]) {
    assert.deepEqual(asked(starter, name), { lineup_confirmed: true, starting, on_bench: name === 'Reece Hart' }, `${name}, with ${starter} starting`);
  }
}
ok('the Premier League board and the connector agree');

/* The live view's "before kick-off" total is the page's own. */
for (const f of ['index.html', 'eflc.html', 'laliga.html', 'seriea.html']) {
  assert.equal(lift(f, f === 'index.html' ? 'plInPlayState' : 'inPlayState').split('.unlistedStarter(').length, 3,
    `${f}: the live view leaves out the starter we do not list`);
}
assert.deepEqual(C.unlistedStarter('AAA', [0.1, 0.2], 2), []);
assert.deepEqual(C.unlistedStarter('AAA', [0.1, 0.2, 0.15], 2),
  [{ name: 'Starter not in our list', club: 'AAA', pre: 0.15, match: 0.15 }]);
ok('the live view counts him too');

/* ---- 4. the words ------------------------------------------------------- */
assert.equal(C.lineupStatus({ xi: false }), 'Line-ups not confirmed');
assert.equal(C.lineupStatus({ xi: true, xiUnknown: 0 }), 'Line-ups confirmed');
assert.match(C.lineupStatus({ xi: true, xiUnknown: 1 }), /^Line-ups confirmed\. 1 starter is not in our list/);
assert.match(C.lineupStatus({ xi: true, xiUnknown: 2 }), /2 starters are not in our list/);
assert.ok(lift('today.html', 'matchHTML').includes('C.lineupStatus('), 'the match page writes its own line-up status');
{
  const box = { window: {}, document: { createElement: () => ({}) } };
  const S = require(join(root, 'assets', 'share.js'));
  const share = S && S.jointMatchSpec ? S : (globalThis.PLDShare || box.window.PLDShare);
  const priced = { fx: { h: 'AAA', a: 'BBB', r: 1 }, m: { xi: true, xiUnknown: 1, over: {} }, home: { top: [] }, away: { top: [] }, ref: {} };
  const ctx = { league: 'PL', clubBy: {}, pricedOffXI: true };
  assert.equal(share.jointMatchSpec(priced, null, ctx).lineup.text, 'Line-ups confirmed, 1 not listed');
}
for (const f of ['assets/pricing.js', 'index.html', 'eflc.html', 'laliga.html', 'seriea.html', 'assets/plmodel.js']) {
  assert.ok(/\.xiUnknown\s*=\s*\w+\.xi\s*\?\s*\w+\.unknownStarters\(\w+\)\s*\+\s*\w+\.unknownStarters\(\w+\)/.test(read(f)),
    `${f} does not count the starters we do not list`);
}
ok('the match page and the match card say when a starter is not in our list');

console.log(`\n${passed} checks passed`);
