// node tests/test-corners.mjs
//
// 1. Unit checks on assets/corners.js.
// 2. THE CROSS-CHECK: replays research/corners/record.json through the site's
//    own functions and requires the Python backtest's figures
//    (research/corners/result.json) to come out. If the page's maths and the tested
//    maths ever differ, this fails.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
await import(join(root, 'assets', 'corners.js'));
await import(join(root, 'assets', 'cornersviews.js'));
const C = globalThis.CornersCore;
const V = globalThis.CornersViews;
let n = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); n++; };
const near = (a, b, tol, msg) => ok(Math.abs(a - b) <= tol, `${msg}: ${a} v ${b}`);

// ---- unit checks ---------------------------------------------------------
near(C.lgamma(5), Math.log(24), 1e-12, 'lgamma(5) = ln 4!');
near(C.lgamma(0.5), Math.log(Math.sqrt(Math.PI)), 1e-12, 'lgamma(0.5)');
let s = 0; for (let k = 0; k < 200; k++) s += Math.exp(C.nbLogPmf(k, 10.2, 60));
near(s, 1, 1e-9, 'negative binomial sums to 1');
let m = 0; for (let k = 0; k < 200; k++) m += k * Math.exp(C.nbLogPmf(k, 10.2, 60));
near(m, 10.2, 1e-9, 'negative binomial mean is mu');
ok(C.pOver(9.5, 12) > C.pOver(9.5, 9), 'more expected corners, higher over chance');
ok(C.pOver(8.5, 10) > C.pOver(10.5, 10), 'a higher line is harder to go over');
near(C.marketOver(1.647, 2.143), (1 / 1.647) / (1 / 1.647 + 1 / 2.143), 1e-12, 'margin removed in proportion');
ok(C.marketOver(null, 2) === null && C.marketOver(1, 2) === null, 'missing or invalid prices give no market');
ok(C.lean({ home: 6, away: 4 }) === 'home' && C.lean({ home: 4, away: 6 }) === 'away', 'lean names the bigger side');
ok(C.lean({ home: 5, away: 5.1 }) === 'even', 'a gap under 0.25 is even');
ok(C.lean(null) === null, 'no price, no lean');

const rows = [];
for (let i = 0; i < 40; i++) rows.push([`2026-08-${String(10 + (i % 20)).padStart(2, '0')}`, i % 2 ? 'AAA' : 'BBB', i % 2 ? 'BBB' : 'CCC', 6, 4]);
ok(C.expected(C.buildTable(rows.slice(0, 20)), 'AAA', 'BBB') === null, 'under 30 league matches: no price');
ok(C.expected(C.buildTable(rows), 'AAA', 'ZZZ') === null, 'a club with no games: no price');
const t = C.buildTable(rows, '2026-08-15');
ok(rows.filter((r) => r[0] < '2026-08-15').length === t.n, 'only matches before kick-off count');
const f = C.form([['2026-09-01', 'AAA', 'BBB', 7, 3], ['2026-09-08', 'CCC', 'AAA', 2, 5], ['2026-09-15', 'AAA', 'DDD', 4, 4]], 'AAA', 'home', 5);
ok(f.games.length === 2 && f.won === 5.5 && f.conceded === 3.5 && f.games[0].opp === 'DDD', 'home form: newest first, averages');

const a3 = C.acca([{ d: '1', ours: 0.5, market: 0.4 }, { d: '2', ours: 0.9, market: 0.8 }, { d: '3', ours: 0.7, market: null }], 2);
ok(a3.legs[0].ours === 0.9 && a3.legs[1].ours === 0.7, 'acca takes the highest chances first');
near(a3.ours, 0.63, 1e-12, 'acca chance is the legs multiplied');
ok(a3.market === null, 'acca market needs a price on every leg');
near(C.acca([{ d: '1', ours: 0.5, market: 0.4 }, { d: '2', ours: 0.9, market: 0.8 }], 2).market, 0.32, 1e-12, 'acca market multiplied');
ok(C.acca([{ d: '1', ours: 0.5 }], 2) === null, 'too few matches: no acca');

// ---- market chances: margin already removed by data/fetch_corner_odds.py ---
// The same pair and figure as data/test_corner_odds.py, so the two cannot differ.
near(C.marketOver(1.647, 2.143), 0.565435, 5e-7, 'marketOver matches margin_free in Python');
const O = { built: '2026-12-29T14:05Z', fixtures: { 7: { '9.5': 0.548 } } };
ok(C.marketFor(O, 7, '2026-12-30T14:00:00Z')['9.5'] === 0.548, 'a price under 24 hours old shows');
ok(C.marketFor(O, 7, '2026-12-30T14:06:00Z') === null, 'a price over 24 hours old is hidden');
ok(C.marketFor({ fixtures: O.fixtures }, 7, '2026-12-29T15:00:00Z') === null, 'no build time, no price');
ok(C.marketFor(undefined, 7, '2026-12-29T15:00:00Z') === null, 'no file, no price');
ok(C.marketFor(O, 8, '2026-12-29T15:00:00Z') === null && C.marketFor(O, 'toString', '2026-12-29T15:00:00Z') === null, 'no price for this match');
ok(C.marketFor(O, 7) === null, 'no time now, no price');

// ---- tested leagues, and no peeking at the match being priced --------------
ok(C.isTested('PL') && C.isTested('LL') && C.isTested('SA') && !C.isTested('EFLC') && !C.isTested(undefined), 'tested leagues');
// A finished match must not help to price itself, even with a full kick-off time.
const own = rows.concat([['2026-09-20', 'AAA', 'BBB', 30, 0]]);
const fxOwn = { d: '2026-09-20T15:00:00+00:00', h: 'AAA', a: 'BBB' };
ok(C.priceFixture(rows, fxOwn, null).exp.total === C.priceFixture(own, fxOwn, null).exp.total, 'own result never counts');
ok(C.before(own, fxOwn.d).length === rows.length, 'before() drops the match day itself');

ok(C.before(own, undefined).length === 0 && C.before(own, '').length === 0 && C.before(own).length === 0, 'before() with no date lets nothing through');
const priced = C.priceFixture(rows, fxOwn, { '9.5': 0.548 }).lines;
const at95 = priced.find((l) => l.line === 9.5);
ok(at95.market === 0.548 && at95.diff === at95.ours - 0.548, 'the market chance is read as it is');
ok(priced.find((l) => l.line === 8.5).market === null, 'a line with no price has no market');
ok(C.priceFixture(own, { h: 'AAA', a: 'BBB' }, null) === null, 'a match with no date is never priced');
ok(C.buildTable(own, fxOwn.d).n === rows.length, 'buildTable drops the match day, even given a full kick-off time');
ok(C.buildTable(own).n === own.length, 'buildTable with no date counts every row');

// ---- the adapter: the desk's own fixtures, stats and clubs -----------------
const fxs = [
  { id: 1, d: '2026-08-21T19:00:00+00:00', r: 1, h: 'AAA', a: 'BBB', st: 'FT' },
  { id: 2, d: '2026-08-22T19:00:00+00:00', r: 1, h: 'CCC', a: 'DDD', st: 'PST' },
  { id: 3, d: '2026-08-23T19:00:00+00:00', r: 1, h: 'EEE', a: 'FFF', st: 'AET' },
  { id: 4, d: '2026-08-24T19:00:00+00:00', r: 1, h: 'GGG', a: 'HHH', st: 'FT' }];
const sts = { 1: { AAA: { corners: 8 }, BBB: { corners: 0 } }, 3: { EEE: { corners: 4 }, FFF: { corners: 5 } }, 4: { GGG: { corners: 4 }, HHH: {} } };
assert.deepEqual(C.rowsFrom(fxs, sts), [['2026-08-21', 'AAA', 'BBB', 8, 0], ['2026-08-23', 'EEE', 'FFF', 4, 5]]);
assert.deepEqual(C.rowsFrom(fxs, null), []);
assert.deepEqual(C.rowsFrom(null, sts), []);
assert.deepEqual(C.rowsFrom(fxs.slice().reverse(), sts).map((r) => r[1]), ['AAA', 'EEE'], 'rows come oldest first');
n += 4;

const now = '2026-09-10T12:00:00Z';
const at = (id, d, h, a, st = 'NS') => ({ id, d, r: 4, h, a, st });
const deskData = {
  CLUBS: [{ short: 'AAA', name: 'Alpha', img: 'a.png', ca: 2 }, { short: 'BBB', name: 'Beta', img: 'b.png' }],
  fixtures: [
    at(20, '2026-09-18T12:00:00+00:00', 'AAA', 'BBB'),     // exactly eight days ahead: in
    at(21, '2026-09-18T12:01:00+00:00', 'BBB', 'AAA'),     // beyond eight days
    at(22, '2026-09-10T09:00:00+00:00', 'AAA', 'BBB', '2H'), // three hours ago: in
    at(23, '2026-09-10T08:59:00+00:00', 'BBB', 'AAA'),     // too long ago
    at(24, '2026-09-10T11:00:00+00:00', 'AAA', 'BBB', 'FT'), // finished
    ...fxs.slice(0, 1)],
  fxstats: sts
};
const L = C.league('PL', deskData, now);
assert.deepEqual([L.code, L.name, L.tested], ['PL', 'Premier League', true]);
assert.deepEqual(L.clubs, { AAA: { name: 'Alpha', img: 'a.png' }, BBB: { name: 'Beta', img: 'b.png' } });
assert.deepEqual(L.played, [['2026-08-21', 'AAA', 'BBB', 8, 0]]);
assert.deepEqual(L.upcoming.map((f) => f.id), [22, 20], 'three hours ago to eight days ahead, soonest first');
assert.deepEqual(L.upcoming[1], { id: 20, d: '2026-09-18T12:00:00+00:00', r: 4, h: 'AAA', a: 'BBB', tbc: false });
n += 5;
const off = ['PST', 'CANC', 'ABD', 'AWD', 'WO', 'NS'].map((st, i) => at(40 + i, '2026-09-12T15:00:00+00:00', 'AAA', 'BBB', st));
assert.deepEqual(C.league('PL', { fixtures: off }, now).upcoming.map((f) => f.id), [45], 'called-off matches are not upcoming; NS still is');
n++;
globalThis.PLDCore = { kickoffTbc: (f) => new Set([String(f[0].id)]) };
ok(C.league('PL', deskData, now).upcoming.find((f) => f.id === 20).tbc === true, 'tbc comes from PLDCore.kickoffTbc');
delete globalThis.PLDCore;
ok(C.league('EFLC', deskData, now).tested === false && C.league('EFLC', deskData, now).name === 'EFL Championship', 'the Championship is not tested');
ok(C.league('LL', deskData, now).name === 'La Liga' && C.league('SA', deskData, now).name === 'Serie A', 'league names');
ok(C.league('PL', null, now) === null && C.league('PL', { CLUBS: [] }, now) === null, 'no fixtures, no league');

ok(C.priceIn(null, fxs[0], null) === null, 'no league data, no number and no error');
ok(C.priceIn({ tested: false, played: rows }, { d: '2026-12-01', h: 'AAA', a: 'BBB' }, null) === null, 'an untested league is never priced');
ok(C.priceIn({ tested: true, played: rows }, fxOwn, null).exp.total === C.priceFixture(rows, fxOwn, null).exp.total, 'a tested league is priced by priceFixture');
const due = { played: rows, clubs: {}, upcoming: [at(30, '2026-09-12T15:00:00+00:00', 'AAA', 'BBB')] };
ok(C.shareCard({ ...due, tested: true }, now).fixtures.length === 1, 'a tested league gets a card');
ok(C.shareCard({ ...due, tested: false }, now) === null && C.shareCard(null, now) === null, 'no card for an untested or missing league');

// ---- share cards ---------------------------------------------------------
const up = (d, r, h, a) => ({ d: `${d}T15:00:00+00:00`, r, h, a });
const lone = [up('2026-12-01', 9, 'A', 'B'), up('2026-12-02', 14, 'C', 'D'), up('2026-12-02', 14, 'E', 'F'), up('2026-12-03', 14, 'G', 'H'), up('2026-12-20', 15, 'A', 'C')];
ok(C.nextRound(lone, '2026-11-30T00:00:00Z').map((x) => x.h).join('') === 'CEG', 'a lone rearranged game does not take the card');
ok(C.nextRound(lone, '2026-12-02T16:00:00Z').map((x) => x.h).join('') === 'G', 'matches already kicked off drop out');
ok(C.nextRound(lone, '2027-01-01T00:00:00Z').length === 0, 'nothing due, nothing on the card');
// The real next round, whatever has been moved out of it or into the gap before it.
const playing = (d, r, k, m = 0) => Array.from({ length: k }, (_, i) => up(d, r, `H${r}${m + i}`, `V${r}${m + i}`));
const nextUp = (list, at) => { const got = C.nextRound(list, at); return got.map((f) => `${f.r}:${f.d.slice(8, 10)}`).reduce((o, k) => ({ ...o, [k]: (o[k] || 0) + 1 }), {}); };
const MON = '2027-02-01T09:00:00Z';
assert.deepEqual(nextUp([up('2027-02-02', 20, 'P', 'Q'), ...playing('2027-02-07', 25, 10)], MON), { '25:07': 10 }, 'a lone rearranged match five days before the round takes the sheet');
assert.deepEqual(nextUp([up('2027-02-02', 20, 'P', 'Q'), up('2027-02-03', 21, 'R', 'S'), ...playing('2027-02-08', 25, 10)], MON), { '25:08': 10 }, 'two rearranged matches take the sheet');
assert.deepEqual(nextUp([up('2027-02-02', 25, 'P', 'Q'), ...playing('2027-02-06', 25, 5), ...playing('2027-02-07', 25, 4, 5)], MON), { '25:06': 5, '25:07': 4 }, 'a match brought forward cuts the round short');
assert.deepEqual(nextUp([...playing('2027-02-02', 24, 2), ...playing('2027-02-05', 25, 1), ...playing('2027-02-06', 25, 8, 1), ...playing('2027-02-08', 25, 1, 9)], MON), { '25:05': 1, '25:06': 8, '25:08': 1 }, 'the last match of a round is left off');
assert.deepEqual(nextUp([...playing('2027-02-06', 25, 4), ...playing('2027-03-10', 25, 6, 4)], MON), { '25:06': 4 }, 'matches of the round moved to March');
assert.deepEqual(nextUp([...playing('2027-02-08', 25, 1), ...playing('2027-02-10', 25, 9, 1)], MON), { '25:08': 1, '25:10': 9 }, 'a round is shown before all of it is within eight days');
assert.deepEqual(nextUp(playing('2027-02-20', 26, 10), MON), {}, 'a round almost three weeks away is not due');
assert.deepEqual(nextUp([...playing('2027-02-05', 25, 1), ...playing('2027-02-07', 25, 8, 1), ...playing('2027-02-09', 25, 1, 9)], MON), { '25:05': 1, '25:07': 8, '25:09': 1 }, 'a Friday to Tuesday round loses its last match');
assert.deepEqual(nextUp([...playing('2027-02-05', 25, 9), ...playing('2027-02-10', 25, 1, 9)], MON), { '25:05': 9 }, 'a match five days on is in the round');
n += 9;
{ // shareCard sees the whole round, and the list /corners shows does not change.
  const list = [...playing('2027-02-08', 25, 1), ...playing('2027-02-10', 25, 9, 1)].map((f, i) => ({ id: i + 1, st: 'NS', ...f }));
  const lg = C.league('PL', { CLUBS: [], fixtures: list, fxstats: {} }, MON);
  assert.equal(lg.upcoming.length, 1, '/corners lists eight days'); assert.equal(lg.ahead.length, 10); n += 2;
  ok(/nextRound\(L\.ahead \|\| L\.upcoming, now\)/.test(C.shareCard.toString()), 'shareCard works from the part round /corners has loaded');
}
const seq = [['2026-09-01', 'AAA', 'BBB', 1, 4], ['2026-09-08', 'CCC', 'AAA', 5, 2], ['2026-09-15', 'AAA', 'DDD', 3, 7]];
ok(C.run(seq, 'AAA', C.RUNS[0]).map((g) => g.conceded).join() === '5,7', 'a run stops at the first miss, latest last');

// ---- the views -------------------------------------------------------------
const NOW = '2026-12-29T12:00:00Z';
const result = JSON.parse(readFileSync(join(root, 'research', 'corners', 'result.json'), 'utf8'));
const CLUBS6 = { AAA: { name: 'Alpha' }, BBB: { name: 'Beta' }, CCC: { name: 'Gamma' }, DDD: { name: 'Delta' }, EEE: { name: 'Epsilon' }, FFF: { name: 'Zeta' } };
const PAIRS = [['AAA', 'BBB'], ['CCC', 'DDD'], ['EEE', 'FFF']];
// Six clubs, fifteen rounds, both venues: 45 games before any fixture below.
const season = (hc, ac) => {
  const out = [];
  for (let w = 0; w < 15; w++) PAIRS.forEach(([h, a]) => {
    const d = `2026-${w < 7 ? '10' : '11'}-${String(1 + (w % 7) * 3).padStart(2, '0')}`;
    out.push(w % 2 ? [d, a, h, hc, ac] : [d, h, a, hc, ac]);
  });
  return out;
};
const lg = (code, played, upcoming = [], clubs = CLUBS6) => ({ code, name: { PL: 'Premier League', EFLC: 'EFL Championship', LL: 'La Liga', SA: 'Serie A' }[code],
  tested: code !== 'EFLC', clubs, played, upcoming });
const fix = (id, h, a, d = '2027-01-02T15:00:00+00:00', extra = {}) => ({ id, d, r: 20, h, a, st: 'NS', ...extra });
const fxP = fix(100, 'AAA', 'BBB'), fxE = fix(101, 'AAA', 'BBB'), fxS = fix(102, 'AAA', 'BBB'), fxEven = fix(103, 'AAA', 'BBB');
const pl = lg('PL', season(6, 4), [fxP]);
const flat = lg('PL', season(5, 5), [fxEven]);
const eflc = lg('EFLC', season(6, 4), [fxE]);
const shortLeague = lg('LL', season(6, 4).slice(0, 12), [fxS]);
const fxDone = fix(104, 'AAA', 'BBB', '2026-12-20T15:00:00+00:00', { st: 'FT' });
const plWithOwnResult = lg('PL', season(6, 4).concat([['2026-12-20', 'AAA', 'BBB', 30, 0]]));
const oddsNow = { built: '2026-12-29T11:00Z', fixtures: { 100: { '9.5': 0.512 } } };

ok(V.esc('<a href="x">&\'') === '&lt;a href=&quot;x&quot;&gt;&amp;&#39;' && V.esc(null) === '', 'esc');
ok(V.one(10.44) === '10.4' && V.one(null) === '\u2013' && V.pct(0.546) === '55%' && V.pct(null) === '\u2013', 'one and pct');

// panel
ok(/Championship corners: not tested/.test(V.panel(eflc, fxE, null, NOW)) && !/%/.test(V.panel(eflc, fxE, null, NOW)), 'Championship panel has no percentage');
ok(!/%|expected/i.test(V.line(eflc, fxE, null, NOW)), 'nor does its Today line');
// Championship rows on Today show averages only: each side's recent corners.
const lineE = V.line(eflc, fxE, null, NOW), homeE = C.form(C.before(eflc.played, fxE.d), fxE.h, 'home', 5),
  awayE = C.form(C.before(eflc.played, fxE.d), fxE.a, 'away', 5);
ok(homeE.games.length && awayE.games.length, 'the fixture used here has form on both sides');
ok(lineE.includes(`${fxE.h} at home, last ${homeE.games.length}: won ${V.one(homeE.won)}, conceded ${V.one(homeE.conceded)}`)
  && lineE.includes(`${fxE.a} away, last ${awayE.games.length}: won ${V.one(awayE.won)}, conceded ${V.one(awayE.conceded)}`),
  `the Championship line gives both sides' averages: ${lineE}`);
ok(!/at home|away, last/.test(V.line(lg('EFLC', [], []), fxE, null, NOW)), 'no games, no averages');
ok(!/%|expected total/i.test(V.panel(eflc, fxE, { built: oddsNow.built, fixtures: { 101: { '9.5': 0.5 } } }, NOW)), 'nor a market chance, even with one in the file');
ok(/last 5 at home/.test(V.panel(eflc, fxE, null, NOW)) && /last 5 away/.test(V.panel(eflc, fxE, null, NOW)), 'Championship still shows corners won and conceded, home and away');
ok(/Not enough games yet/.test(V.panel(shortLeague, fxS, null, NOW)), 'too little data says so');
ok(/Not enough games yet/i.test(V.line(shortLeague, fxS, null, NOW)) && !/%/.test(V.line(shortLeague, fxS, null, NOW)), 'and so does the line');
ok(/Corners: no data/.test(V.line(null, fxP, null, NOW)), 'a league that failed to load says so');
ok(/Corners: no data/.test(V.panel(null, fxP, null, NOW)), 'and so does the panel');
ok(!V.panel(plWithOwnResult, fxDone, null, NOW).includes('30'), 'last five leave out the match itself');
const panelP = V.panel(pl, fxP, oddsNow, NOW);
ok(['8.5', '9.5', '10.5', '11.5'].every((l) => panelP.includes(`Over ${l}`)) && /Expected total/.test(panelP), 'panel: total and four lines');
ok(panelP.includes('<th scope="col">Market</th>') && panelP.includes('51%') && /margin removed/.test(panelP), 'a fresh market chance shows');
// Diff. is the gap between the two percentages on the page, not between the unrounded chances.
{
  const ours95 = C.priceIn(pl, fxP, null).lines.find((l) => l.line === 9.5).ours;
  let rounded = 0;
  for (let k = -80; k <= 80; k++) {
    const market = ours95 + k / 1000;
    const html = V.panel(pl, fxP, { built: oddsNow.built, fixtures: { [fxP.id]: { 9.5: market } } }, NOW);
    const [, a, b, cls, d] = /Over 9\.5<\/th><td>(\d+)%<\/td><td>(\d+)%<\/td><td><span class="([^"]*)">([+-]?\d+)</.exec(html) || [];
    ok(Number(d) === a - b, `Diff. shows ${d} for ${a}% and ${b}%`);
    ok((cls === 'cn-up') === (a - b >= 5) && (cls === 'cn-down') === (a - b <= -5), `Diff. ${d} is coloured "${cls}"`);
    if (Math.round((ours95 - market) * 100) !== a - b) rounded++;
  }
  ok(rounded > 0, 'the Diff. check covers pairs where rounding used to differ');
}
ok(!/market/i.test(V.panel(pl, fxP, null, NOW)), 'no market chance, no market column or note');
ok(!/market/i.test(V.panel(pl, fxP, oddsNow, '2026-12-31T12:00:00Z')), 'a stale market chance is hidden');
for (const [st, word] of [['PST', 'Postponed'], ['CANC', 'Cancelled'], ['ABD', 'Abandoned']]) {
  const off = { ...fxP, st };
  ok(V.panel(pl, off, oddsNow, NOW).includes(word) && !/%|Expected/.test(V.panel(pl, off, oddsNow, NOW)), `${st}: panel shows the status and no chances`);
  ok(V.line(pl, off, oddsNow, NOW).includes(word.toLowerCase()) && !/%|expected/.test(V.line(pl, off, oddsNow, NOW)), `${st}: line shows the status and no chances`);
}

// line
ok(/too close to call/.test(V.line(flat, fxEven, null, NOW)), 'an even lean is worded as in the spec');
const lineP = V.line(pl, fxP, null, NOW), priceP = C.priceIn(pl, fxP, null);
ok(lineP.includes(`Corners ${V.one(priceP.exp.total)} expected`) && lineP.includes(`Over 9.5: ${V.pct(priceP.lines[1].ours)}`), 'line: expected and over 9.5');
ok(lineP.includes(`More: ${priceP.lean === 'home' ? 'AAA' : 'BBB'}`) && priceP.lean !== 'even', 'line: the club code');

// club
const evil = '<img src=x onerror=alert(1)>';
ok(/No club found/.test(V.club(pl, evil, NOW)) && !/<img src=x/.test(V.club(pl, evil, NOW)), 'a bad club code is safe');
for (const c of ['constructor', '__proto__', 'toString', '', undefined]) ok(/No club found/.test(V.club(pl, c, NOW)), `club ${c} is not found`);
ok(/Corners: no data/.test(V.club(null, 'AAA', NOW)), 'club: league data missing');
const clubA = V.club(pl, 'AAA', NOW);
ok(clubA.includes('Alpha') && /Home/.test(clubA) && /Away/.test(clubA) && clubA.includes('/corners/clubs?lg=PL&amp;c=BBB') && clubA.includes('href="/corners/clubs?lg=PL"'), 'club page: home, away and links');
ok(!/%/.test(V.club(eflc, 'AAA', NOW)) && /not tested/.test(V.club(eflc, 'AAA', NOW)), 'a Championship club has averages only');
const hostile = lg('PL', [['2026-12-01', 'AAA', '"><b>', 5, 4]], [], { AAA: { name: '<script>x</script>' } });
ok(!/<script>|<b>/.test(V.club(hostile, 'AAA', NOW)), 'names and codes from data are escaped');

// club index
const all = { PL: pl, EFLC: eflc, LL: null, SA: lg('SA', season(6, 4)) };
const idx = V.clubIndex(all, 'PL');
ok(idx.includes('href="/corners/clubs?lg=PL&amp;c=AAA"') && idx.includes('href="/corners/clubs?lg=EFLC"') && idx.includes('aria-current="page"'), 'index: club links and league links');
ok(V.clubIndex(all, 'LL').includes('Corners: no data for La Liga'), 'index: a league that failed says so');
ok(V.clubIndex(all, undefined) === idx && V.clubIndex(all, '') === idx, 'index: no lg means the first league');
for (const bad of ['constructor', evil, 'XX']) ok(/No league found/.test(V.clubIndex(all, bad)) && !V.clubIndex(all, bad).includes('<img'), `index: league ${bad} is not found`);
ok(!/%/.test(V.clubIndex(all, 'EFLC')), 'Championship table has no percentage');

// matches
const mv = V.matches({ PL: { ...pl, upcoming: [fxP] }, EFLC: eflc, LL: null, SA: lg('SA', season(6, 4)) }, oddsNow, NOW);
ok(mv.includes('data-cn-lg="ALL"') && mv.includes('data-cn-lg="PL"') && mv.includes('data-cn-lg="EFLC"'), 'matches: league buttons');
ok(mv.includes('href="/corners/clubs?lg=PL&amp;c=AAA"') && mv.includes('Saturday 2 January') && mv.includes('15:00'), 'matches: day, UK time and club links');
ok(/La Liga: no data/.test(mv), 'matches: a failed league is named');
const onlyE = V.matches({ PL: pl, EFLC: eflc }, oddsNow, NOW, { lg: 'EFLC' });
ok(/Championship corners: not tested/.test(onlyE) && !/%/.test(onlyE) && /data-cn-lg="EFLC" aria-pressed="true"/.test(onlyE), 'matches: the Championship has no percentage');
ok(V.matches({ PL: pl }, null, NOW, { lg: 'constructor' }).includes('data-cn-lg="ALL" aria-pressed="true"'), 'matches: an unknown filter shows all');
ok(/No matches in the next eight days/.test(V.matches({ PL: lg('PL', season(6, 4)) }, null, NOW)), 'matches: an empty round');
ok(V.matches({ PL: lg('PL', season(6, 4), [fix(5, 'AAA', 'BBB', undefined, { tbc: true })]) }, null, NOW).includes('time TBC'), 'matches: an unconfirmed time');

// accas: eight priced weekend matches, Friday 1 to Sunday 3 January
const wk = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => fix(200 + i, PAIRS[i % 3][0], PAIRS[i % 3][1], `2027-01-0${1 + (i % 3)}T15:00:00+00:00`));
const accaLs = { PL: lg('PL', season(6, 4), wk.concat([fix(300, 'CCC', 'DDD', '2027-01-05T19:45:00+00:00')])),
  EFLC: lg('EFLC', season(6, 4), [fix(301, 'EEE', 'FFF', '2027-01-02T15:00:00+00:00')]), LL: null };
const ac = V.accas(accaLs, null, NOW, { line: 9.5, folds: 7, result });
ok(ac.includes('Over 9.5 corners, 7-fold') && ac.includes('8 priced matches') && (ac.match(/class="cn-leg"/g) || []).length === 7, 'acca: seven legs from the weekend, no Championship');
ok(ac.includes('data-cn-line="8.5"') && ac.includes('data-cn-line="9.5" aria-pressed="true"') && ac.includes('data-cn-folds="7" aria-pressed="true"'), 'acca: line and fold buttons');
const rec95 = result.acca['9.5'].folds['7'];
ok(/Warning: this acca rarely lands/.test(ac) && ac.includes(`Tested on ${rec95.weeks} past weekends`) && ac.includes('landed <b>twice</b>'), 'acca: the test record and warning');
ok(/La Liga data did not load/.test(ac), 'acca: says a league is missing');
const six = V.accas(accaLs, null, NOW, { line: 8.5, folds: 6, result });
ok(!/Warning/.test(six) && six.includes('landed <b>14 times</b>'), 'acca: no warning where the record holds up');
const eight = V.accas(accaLs, null, NOW, { line: 9.5, folds: 8, result });
ok(/an 8-fold built this way <b>never landed<\/b>\./.test(eight) && !/a 8-fold|0 times|0\.00%/.test(eight), 'acca: an 8-fold that never landed reads as words');
const dflt = V.accas(accaLs, null, NOW, { line: '<i>', folds: 99, result });
ok(dflt.includes('Over 8.5 corners, 6-fold') && !dflt.includes('<i>'), 'acca: bad choices fall back');
ok(V.accas(accaLs, null, NOW, { line: '10.5', folds: '8', result }).includes('Over 10.5 corners, 8-fold'), 'acca: choices may be strings from data attributes');
ok(/Test figures could not be loaded/.test(V.accas(accaLs, null, NOW, { line: 8.5, folds: 6 })), 'acca: no record says so');
ok(/not enough for 10 legs/.test(V.accas(accaLs, null, NOW, { folds: 10, result })), 'acca: too few matches');
const none = V.accas({ PL: pl }, null, '2027-03-01T00:00:00Z', { result });
ok(none.includes('No priced matches from Fri 5 Mar to Sun 7 Mar, not enough for 6 legs.') && !/this weekend|Only 0|Our chance/.test(none), 'acca: nothing this weekend or next names this weekend');
// the last match of a weekend has kicked off: Sunday 3 January, 21:00
const LATE = '2027-01-03T21:00:00Z';
const nextWk = [1, 2, 3, 4, 5, 6].map((i) => fix(400 + i, PAIRS[i % 3][0], PAIRS[i % 3][1], '2027-01-09T15:00:00+00:00'));
const rolled = V.accas({ PL: lg('PL', season(6, 4), wk.concat(nextWk)) }, null, LATE, { line: 8.5, folds: 6, result });
ok(rolled.includes('6 priced matches, Fri 8 Jan to Sun 10 Jan') && (rolled.match(/class="cn-leg"/g) || []).length === 6, 'acca: late on a Sunday it rolls to the next weekend');
ok(V.accas({ PL: pl }, null, LATE, { result }).includes('No priced matches from Fri 8 Jan to Sun 10 Jan'), 'acca: late on a Sunday with nothing priced, it names the coming weekend');
const unpriced = { PL: lg('PL', season(6, 4).slice(0, 12), [fix(410, 'AAA', 'BBB', '2027-01-03T16:30:00+00:00')]) };
ok(V.accas(unpriced, null, '2027-01-03T12:00:00Z', { result }).includes('No priced matches from Fri 1 Jan to Sun 3 Jan'), 'acca: a match still to come on Sunday keeps this weekend');
ok(V.accas({ PL: pl }, null, '2027-01-02T21:00:00Z', { result }).includes('No priced matches from Fri 1 Jan to Sun 3 Jan'), 'acca: Saturday night is still this weekend');
// a blank weekend: fixtures load eight days ahead, so on a Friday or Saturday
// the next weekend is only partly there and must not be picked from
const nextOnly = { PL: lg('PL', season(6, 4), nextWk) };
for (const [day, at] of [['Friday', '2027-01-01T09:00:00Z'], ['Saturday', '2027-01-02T23:30:00Z']]) {
  const blank = V.accas(nextOnly, null, at, { line: 8.5, folds: 6, result });
  ok(blank.includes('No priced matches from Fri 1 Jan to Sun 3 Jan') && !blank.includes('cn-leg'), `acca: a blank weekend on a ${day} does not roll to a part-loaded one`);
}
for (const at of ['2027-01-03T00:30:00Z', LATE]) {
  ok(V.accas(nextOnly, null, at, { line: 8.5, folds: 6, result }).includes('6 priced matches, Fri 8 Jan to Sun 10 Jan'), `acca: on a Sunday (${at}) all of the next weekend is loaded, so it rolls`);
}
ok(/Only 8 priced matches from Fri 1 Jan to Sun 3 Jan, not enough for 10 legs\. Pick fewer legs\./.test(V.accas(accaLs, null, NOW, { folds: 10, result })), 'acca: too few matches, naming the weekend');
ok(V.accas(accaLs, null, NOW).includes('Over 8.5 corners, 6-fold'), 'acca: no options at all');

// method
const meth = V.method(result);
ok(meth.includes('2,967') && meth.includes('0.2281') && meth.includes('0.2255') && meth.includes('66%') && meth.includes('61%') && meth.includes('98 unseen weekends') && meth.includes('in all three leagues') && meth.includes('landed 14 times'), 'method: figures from result.json');
const other = V.method({ ...result, test_matches: 1234, brier_model: 0.2 });
ok(other.includes('1,234') && other.includes('0.2000') && !other.includes('2,967'), 'method: nothing is typed twice');
ok(/Test figures could not be loaded/.test(V.method(null)) && !/2,967|0\.2281/.test(V.method(null)), 'method: no figures without the file');

// the address of the clubs tab: ?lg= and ?c=
ok(/No league found/.test(V.clubs({ PL: pl }, null, 'AAA', NOW)) && !/Alpha/.test(V.clubs({ PL: pl }, null, 'AAA', NOW)), 'clubs: a club with no league is not found');
ok(/No league found/.test(V.clubs({ PL: pl }, '', 'AAA', NOW)) && /No league found/.test(V.clubs({ PL: pl }, 'constructor', 'AAA', NOW)), 'clubs: an empty or unknown league is not found');
ok(V.clubs({ PL: pl }, null, null, NOW) === V.clubIndex({ PL: pl }, null), 'clubs: no league and no club is the first table');
ok(V.clubs({ PL: pl }, 'PL', 'AAA', NOW) === V.club(pl, 'AAA', NOW) && /No club found/.test(V.clubs({ PL: pl }, 'PL', 'ZZZ', NOW)), 'clubs: a league and a club');
ok(/no data for La Liga/.test(V.clubs({ PL: pl, LL: null }, 'LL', 'AAA', NOW)), 'clubs: a league that did not load says so');

// crests only when the page has loaded profile.js
ok(!V.club(pl, 'AAA', NOW).includes('[crest'), 'no profile.js, no crest');
globalThis.PLDProfile = { crest: (c) => `[crest ${c.short} ${c.name}]` };
ok(V.club(pl, 'AAA', NOW).includes('[crest AAA Alpha]') && V.matches({ PL: pl }, null, NOW).includes('[crest BBB Beta]'), 'crests through PLDProfile');
delete globalThis.PLDProfile;

// ---- the caveats from the old pages ----------------------------------------
const MULTIPLY = 'An acca only wins if every leg wins, so the chances multiply. Six legs at 70% each land about 1 weekend in 8.';
ok([ac, six, none, V.accas(accaLs, null, NOW)].every((h) => h.includes(MULTIPLY)), 'acca: the multiplying warning is always there');
const mktOdds = { built: '2026-12-29T11:00Z', fixtures: Object.fromEntries(wk.map((f) => [f.id, { '8.5': 0.6 }])) };
const acMkt = V.accas(accaLs, mktOdds, NOW, { result });
ok(acMkt.includes('<th scope="col">Market</th>') && /consensus total-corners prices with the margin removed, as of Tue 29 Dec, 11:00 UK time/.test(acMkt), 'acca: the market note and its time');
ok(!/margin removed/.test(six), 'acca: no market column, no market note');
ok(/consensus total-corners prices with the margin removed, as of/.test(panelP), 'panel: consensus prices');
ok(mv.includes('The model beats a simple league average in testing, but only by a small margin. Read <a href="/corners/method">how it works</a> before you rely on it.'), 'matches: the small margin caveat');
for (const h of [clubA, idx, V.club(eflc, 'AAA', NOW), V.clubIndex(all, 'EFLC')]) {
  ok(h.includes('Past corners do not guarantee future ones.') && h.includes('This season\'s league matches only.'), 'club pages: past corners caveat');
}
ok(/legs it picks go over more often than matches in general/.test(meth) && /rest on this season only/.test(meth) && /consensus of a few bookmakers/.test(meth), 'method: caveats kept');

// ---- Results to, on every data page ----------------------------------------
ok(six.includes('Results to: Premier League 19 Nov.'), 'accas: results to');
ok(idx.includes('Results to: Premier League 19 Nov.') && clubA.includes('Results to: Premier League 19 Nov.'), 'club pages: results to');

// ---- incomplete test figures -----------------------------------------------
const lost = /Test figures could not be loaded/;
const cut = (fn) => { const r = structuredClone(result); fn(r); return r; };
const partial = {
  'no acca or league figures': { acca: {}, by_league: {} },
  'empty folds': cut((r) => { for (const l of Object.values(r.acca)) l.folds = {}; }),
  'no brier_base': cut((r) => { delete r.brier_base; }),
  'no by_league entries': cut((r) => { r.by_league = {}; }),
  'one tested league missing': cut((r) => { delete r.by_league.SA; }),
  'a tested league with no gain': cut((r) => { r.by_league.LL = {}; }),
  'no 10.5 line': cut((r) => { delete r.acca['10.5']; }),
  'no weeks': cut((r) => { delete r.acca['8.5'].folds['6'].weeks; }),
  'no all_rate': cut((r) => { delete r.acca['8.5'].all_rate; }),
  'empty object': {}
};
for (const [name, r] of Object.entries(partial)) {
  const h = V.method(r);
  ok(lost.test(h) && !/NaN|undefined|Infinity|2,967/.test(h), `method: ${name}`);
  ok(!/NaN|undefined|Infinity/.test(V.accas(accaLs, null, NOW, { result: r })), `accas: ${name}`);
}
ok(lost.test(V.accas(accaLs, null, NOW, { result: partial['no weeks'] })), 'accas: a partial record is not shown');

// ---- table and card markup -------------------------------------------------
const tables = [mv, ac, clubA, idx, panelP].join('');
ok(!/<th>|<th><\/th>|<th [^>]*><\/th>/.test(tables), 'every th has a scope and text');
ok((tables.match(/<table/g) || []).length === (tables.match(/<table class="cn-table" aria-label="[^"]+"/g) || []).length, 'every table is named');
ok((tables.match(/<tr[ >]/g) || []).length === (tables.match(/<thead><tr>/g) || []).length + (tables.match(/<th scope="row">/g) || []).length, 'every body row has a row header');
ok(mv.includes('<article class="fx cn-match" aria-label="Alpha v Beta">'), 'each match card is named');

// ---- hostile names through matches, panel and line -------------------------
const X = '<img src=x onerror=alert(1)>', Y = '"><script>';
const badClubs = { [X]: { name: X }, [Y]: { name: Y }, CCC: { name: X }, DDD: { name: Y }, EEE: { name: X }, FFF: { name: Y } };
const badRows = season(7, 3).map((r) => r.map((v) => (v === 'AAA' ? X : v === 'BBB' ? Y : v)));
const badFx = fix(400, X, Y);
const badPl = lg('PL', badRows, [badFx], badClubs);
ok(C.priceIn(badPl, badFx, null) && C.priceIn(badPl, badFx, null).lean !== 'even', 'the hostile match is priced, with a lean');
for (const [name, h] of [['matches', V.matches({ PL: badPl }, null, NOW)], ['panel', V.panel(badPl, badFx, null, NOW)], ['line', V.line(badPl, badFx, null, NOW)]]) {
  ok(!/<img|<script/.test(h) && /&lt;(img|script)/.test(h), `${name}: hostile names are escaped`);
}

// every view: the old name, em dashes and tipping words stay out
const everything = [mv, onlyE, ac, six, clubA, idx, meth, V.method(null), panelP, lineP].join(' ');
ok(!/Corners Desk|\u2014|\btips?\b|\bbanker|\block(ed)?\b|guaranteed/i.test(everything), 'plain copy');
ok(!/href="(?!\/corners|\/today\?sheet=(?:PL|LL|SA)"|https:)/.test(everything), 'links are root-absolute');

// ---- the cross-check against the Python backtest -------------------------
const rec = JSON.parse(readFileSync(join(root, 'research', 'corners', 'record.json'), 'utf8'));
const want = JSON.parse(readFileSync(join(root, 'research', 'corners', 'result.json'), 'utf8'));
ok(want.K === C.K && want.R === C.R, `site constants K=${C.K}, R=${C.R} match the fitted K=${want.K}, R=${want.R}`);
let nTest = 0, bModel = 0, bBase = 0, right = 0, dec = 0;
const weeks = new Map();
const isoWeek = (d) => {
  const t = new Date(d + 'T12:00:00Z'), day = (t.getUTCDay() + 6) % 7;
  t.setUTCDate(t.getUTCDate() - day + 3);
  const y = t.getUTCFullYear(), first = new Date(Date.UTC(y, 0, 4));
  return `${y}-${String(1 + Math.round(((t - first) / 864e5 - 3 + ((first.getUTCDay() + 6) % 7)) / 7)).padStart(2, '0')}`;
};
for (const S of rec.seasons) {
  if (Number(S.season.slice(2, 4)) < 23) continue;
  const all = S.matches.map((r) => [r[0], r[1], r[2], r[3], r[4]]);
  for (const r of all) {
    const e = C.expected(C.buildTable(all, r[0]), r[1], r[2]);
    if (!e) continue;
    nTest++;
    const tot = r[3] + r[4];
    const dow = new Date(r[0] + 'T12:00:00Z').getUTCDay();   // weekend accas: Fri, Sat, Sun only
    if (dow === 0 || dow >= 5) {
      const wk = isoWeek(r[0]);
      if (!weeks.has(wk)) weeks.set(wk, []);
      weeks.get(wk).push({ d: r[0], e, tot });
    }
    for (const L of C.LINES) {
      bModel += (C.pOver(L, e.total) - (tot > L ? 1 : 0)) ** 2;
      bBase += (C.pOver(L, e.base) - (tot > L ? 1 : 0)) ** 2;
    }
    const l = C.lean(e);
    if (r[3] !== r[4] && l !== 'even') { dec++; right += (l === 'home') === (r[3] > r[4]) ? 1 : 0; }
  }
}
ok(nTest === want.test_matches, `unseen matches ${nTest} v ${want.test_matches}`);
near(bModel / (4 * nTest), want.brier_model, 5e-7, 'model Brier through corners.js');
near(bBase / (4 * nTest), want.brier_base, 5e-7, 'league-average Brier through corners.js');
ok(dec === want.direction_n, `direction sample ${dec} v ${want.direction_n}`);
near(right / dec, want.direction_right, 5e-5, 'direction accuracy through corners.js');

// The weekly accas, rebuilt through C.acca, must match the backtest.
for (const L of C.ACCA_LINES) {
  for (const F of C.ACCA_FOLDS) {
    const w = want.acca[String(L)].folds[String(F)];
    let nw = 0, pred = 0, land = 0;
    for (const vs of weeks.values()) {
      const a = C.acca(vs.map((v) => ({ d: v.d, ours: C.pOver(L, v.e.total), tot: v.tot })), F);
      if (!a) continue;
      nw++; pred += a.ours; land += a.legs.every((g) => g.tot > L) ? 1 : 0;
    }
    ok(nw === w.weeks && land === w.landed, `over ${L} ${F}-fold: ${land} of ${nw} weeks v ${w.landed} of ${w.weeks}`);
    near(pred / nw, w.predicted, 5e-5, `over ${L} ${F}-fold average chance through corners.js`);
  }
}

// ---- the order of matches on Today --------------------------------------
{
  const list = [
    { id: 'a', cards: 3.1, corners: 11 }, { id: 'b', cards: 4.4, corners: null },
    { id: 'c', cards: 2.0, corners: 12.5 }, { id: 'd', cards: 5.0, corners: 9 },
    { id: 'e', cards: 4.0, corners: null }, { id: 'f', cards: 4.9, corners: 11 },
  ];
  const before = list.map((r) => r.id).join('');
  const order = (key) => C.sortMatches(list, key, (r) => r.cards, (r) => r.corners).map((r) => r.id).join('');
  ok(order('cards') === 'dfbeac', `cards: most expected cards first: ${order('cards')}`);
  ok(order('corners') === 'cfadbe', `corners: most expected first, ties and unpriced in card order: ${order('corners')}`);
  ok(order('junk') === order('cards'), 'an unknown key means cards');
  const out = C.sortMatches(list, 'cards', (r) => r.cards, (r) => r.corners);
  ok(out !== list && list.map((r) => r.id).join('') === before, 'the input array is left alone');
  ok(C.sortMatches([], 'corners', (r) => r.cards, (r) => r.corners).length === 0, 'no matches, no rows');
  ok(C.CALLED_OFF.indexOf('PST') !== -1, 'the called-off statuses are shared with Today');
}

console.log(`test-corners OK: ${n} checks, the site's functions reproduce the backtest ` +
  `(${nTest} unseen matches, Brier ${want.brier_base} -> ${want.brier_model}, ` +
  `more-corners side right ${(want.direction_right * 100).toFixed(1)}%)`);
