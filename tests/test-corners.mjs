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
const C = globalThis.CornersCore;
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
const seq = [['2026-09-01', 'AAA', 'BBB', 1, 4], ['2026-09-08', 'CCC', 'AAA', 5, 2], ['2026-09-15', 'AAA', 'DDD', 3, 7]];
ok(C.run(seq, 'AAA', C.RUNS[0]).map((g) => g.conceded).join() === '5,7', 'a run stops at the first miss, latest last');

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

console.log(`test-corners OK: ${n} checks, the site's functions reproduce the backtest ` +
  `(${nTest} unseen matches, Brier ${want.brier_base} -> ${want.brier_model}, ` +
  `more-corners side right ${(want.direction_right * 100).toFixed(1)}%)`);
