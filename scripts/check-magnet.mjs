#!/usr/bin/env node
/* Card magnets: the opponent factor, and the test that let it into the prices.
 *
 *     node scripts/check-magnet.mjs
 *
 * THE QUESTION. Some sides get their opponents booked more than others. Does
 * knowing that, before kick-off, predict a side's yellows any better than its
 * own card rate, the referee and home or away already do?
 *
 * THE TEST, fixed before it was run (the same shape as the fixture-congestion
 * test in check-fatigue.mjs, which failed and is not priced):
 *   - Record: tests/magnet_record.json, eight seasons (2018/19 to 2025/26) of
 *     the Premier League, La Liga and Serie A. Built by
 *     scripts/build-magnet-record.mjs from football-data.co.uk (PDDL).
 *   - Walked forward a day at a time: each side's yellows are predicted only
 *     from matches already played that season. The baseline is the side's own
 *     yellows a game, the referee's yellows a side and the home or away share,
 *     each weighted towards the league.
 *   - The magnet measure is the opponent's cards drawn: yellows shown to ITS
 *     opponents a game, to date, through PLDCore.magnetFactor, the function
 *     the desks price with, cap included.
 *   - The weight is fitted on 2018/19 to 2022/23 and judged on 2023/24 to
 *     2025/26, which it never saw.
 *
 * TO PASS, all of:
 *   1. the shipped factor improves the Poisson likelihood on the unseen seasons;
 *   2. there, sides facing the top third of magnets out-take sides facing the
 *      bottom third, beyond the baseline, by at least 0.2 yellows a game (the
 *      gate fatigue was held to);
 *   3. it points the same way, clearly, in each of the three leagues;
 *   4. it survives a team-strength control (goal difference a game to date);
 *   5. the weight fitted on the training seasons is the one shipped.
 *
 * THE RESULT when it went in: weight 0.59 (95% interval 0.50 to 0.68), a
 * spread of about 0.35 yellows on the unseen seasons (0.32 after the strength
 * control), and every league positive (PL 0.42, LL 0.31, SA 0.44).
 *
 * THE CHAMPIONSHIP IS LEFT OUT. The record has no Championship seasons, and its
 * own 2026-27 games showed no effect, so eflc.html must not apply it. If a
 * later test passes there, change this guard in the same commit.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');
const C = require('../assets/core.js');
const A = await import('./accas.mjs');

const K = 5, GATE = 0.2;
const record = JSON.parse(read('tests/magnet_record.json'));
assert.equal(record.seasons.length, 24, 'the record should hold 8 seasons of 3 leagues');

/* ---- the walk ---------------------------------------------------------- */
const units = [];
for (const S of record.seasons) {
  const rows = S.matches.map(([d, h, a, ref, hy, ay, hg, ag]) => ({ d, h, a, ref, hy, ay, hg, ag }))
    .sort((x, y) => (x.d < y.d ? -1 : x.d > y.d ? 1 : 0));
  assert.ok(rows.length >= 370, `${S.league} ${S.season}: only ${rows.length} matches`);
  const team = {}, refs = {};
  let lgY = 0, lgN = 0, hY = 0, aY = 0, nM = 0;
  const T = (t) => team[t] || (team[t] = { n: 0, y: 0, drawn: 0, gd: 0 });
  const R = (r) => refs[r] || (refs[r] = { n: 0, y: 0 });
  for (let i = 0; i < rows.length;) {
    const day = rows[i].d, batch = [];
    while (i < rows.length && rows[i].d === day) batch.push(rows[i++]);
    if (nM >= C.MAGNET_MIN_FIXTURES) {
      const L = lgY / lgN;
      /* The table as of this morning, in the shape PLDCore.drawTable returns,
         so the shipped magnetFactor (shrinkage, weight, cap) does the scoring. */
      const table = { fixtures: nM, perSide: L, clubs: {} };
      for (const [k, v] of Object.entries(team)) table.clubs[k] = { n: v.n, drawn: v.drawn };
      for (const m of batch) {
        for (const home of [true, false]) {
          const x = T(home ? m.h : m.a), o = T(home ? m.a : m.h), r = R(m.ref);
          if (x.n < 5 || o.n < 5) continue;
          const own = (x.y + K * L) / (x.n + K) / L;
          const rf = (r.y + 2 * K * L) / (r.n + 2 * K) / L;
          const venue = (home ? hY : aY) / nM / L;
          const raw = (o.drawn + K * L) / (o.n + K) / L;
          units.push({
            lg: S.league, train: Number(S.season.slice(0, 4)) < 2023,
            E0: L * own * rf * venue, raw, mag: C.magnetFactor(table, home ? m.a : m.h).value,
            S: o.gd / (o.n + K) - x.gd / (x.n + K), y: home ? m.hy : m.ay
          });
        }
      }
    }
    for (const m of batch) {
      const h = T(m.h), a = T(m.a), r = R(m.ref);
      h.n++; a.n++; h.y += m.hy; a.y += m.ay; h.drawn += m.ay; a.drawn += m.hy;
      h.gd += m.hg - m.ag; a.gd += m.ag - m.hg;
      r.n += 2; r.y += m.hy + m.ay;
      lgY += m.hy + m.ay; lgN += 2; hY += m.hy; aY += m.ay; nM++;
    }
  }
}
const train = units.filter((u) => u.train), test = units.filter((u) => !u.train);
assert.ok(train.length > 9000 && test.length > 5500, `too few team-games: ${train.length}/${test.length}`);

/* Poisson log-likelihood with the scale fitted in closed form, so a factor is
   credited only for sorting games, never for recalibrating the baseline. */
function ll(u, mu, scale) {
  let sy = 0, sm = 0;
  for (const v of u) { sy += v.y; sm += mu(v); }
  const c = scale == null ? sy / sm : scale;
  let l = 0;
  for (const v of u) { const m = c * mu(v); l += v.y * Math.log(m) - m; }
  return { l, c };
}
const scaleOf = (u, mu) => ll(u, mu).c;
function fitWeight(u, extra) {
  const e = extra || (() => 1);
  let best = { b: 0, l: -Infinity };
  const prof = [];
  for (let b = -1; b <= 1.5001; b += 0.01) {
    const { l } = ll(u, (v) => v.E0 * e(v) * Math.pow(v.raw, b));
    prof.push([b, l]);
    if (l > best.l) best = { b, l };
  }
  const inside = prof.filter(([, l]) => best.l - l <= 1.92).map(([b]) => b);
  return { b: best.b, lo: Math.min(...inside), hi: Math.max(...inside), l: best.l };
}
function spread(u, base) {
  const s = [...u].sort((p, q) => p.raw - q.raw), n = Math.floor(s.length / 3);
  const res = (a) => a.reduce((t, v) => t + v.y - base(v), 0) / a.length;
  return res(s.slice(-n)) - res(s.slice(0, n));
}

/* 5. The weight. */
const fit = fitWeight(train);
assert.ok(fit.lo > 0, `the training seasons give a weight of ${fit.b.toFixed(2)} whose interval reaches 0`);
assert.ok(Math.abs(fit.b - C.MAGNET_WEIGHT) <= 0.05,
  `the training seasons fit a weight of ${fit.b.toFixed(2)}, the desks ship ${C.MAGNET_WEIGHT}`);

/* 1. Out of sample, with the shipped (capped) factor and the training scale. */
const c0 = scaleOf(train, (v) => v.E0), c1 = scaleOf(train, (v) => v.E0 * v.mag);
const gain = ll(test, (v) => v.E0 * v.mag, c1).l - ll(test, (v) => v.E0, c0).l;
assert.ok(gain > 0, `on the unseen seasons the factor makes the prediction worse (${gain.toFixed(2)})`);

/* 2. The size gate. */
const sp = spread(test, (v) => c0 * v.E0);
assert.ok(sp >= GATE, `the unseen-season spread is ${sp.toFixed(3)} yellows, below the ${GATE} gate`);

/* 3. Every league. */
const byLeague = {};
for (const lg of ['PL', 'LL', 'SA']) {
  const u = units.filter((v) => v.lg === lg);
  const f = fitWeight(u);
  assert.ok(f.lo > 0, `${lg}: the weight's interval reaches 0 (${f.lo.toFixed(2)} to ${f.hi.toFixed(2)})`);
  const c = scaleOf(u, (v) => v.E0);
  byLeague[lg] = spread(u, (v) => c * v.E0);
  assert.ok(byLeague[lg] >= GATE, `${lg}: spread ${byLeague[lg].toFixed(3)} is below the gate`);
}

/* 4. Team strength. The strength-only model gets its own best slope on the
   training seasons; the magnet must still add on the unseen ones. */
let g = 0, gl = -Infinity;
for (let k = -0.2; k <= 0.4001; k += 0.01) {
  const { l } = ll(train, (v) => v.E0 * Math.exp(k * v.S));
  if (l > gl) { gl = l; g = k; }
}
const str = (v) => v.E0 * Math.exp(g * v.S);
const cs = scaleOf(train, str), csm = scaleOf(train, (v) => str(v) * v.mag);
const gainS = ll(test, (v) => str(v) * v.mag, csm).l - ll(test, str, cs).l;
const spS = spread(test, (v) => cs * str(v));
assert.ok(gainS > 0 && spS >= GATE,
  `with team strength controlled the factor no longer pays: gain ${gainS.toFixed(2)}, spread ${spS.toFixed(3)}`);

/* ---- the wiring ------------------------------------------------------- */
assert.deepEqual(C.MAGNET_LEAGUES, ['PL', 'LL', 'SA'], 'the magnet leagues changed without this test');
assert.equal(C.MAGNET_CAP, 0.1, 'the agreed cap is ±10%');
{
  const t = { fixtures: 100, perSide: 2, clubs: { X: { n: 40, drawn: 400 }, Y: { n: 40, drawn: 0 } } };
  assert.equal(C.magnetFactor(t, 'X').value, 1.1, 'the cap does not hold at the top');
  assert.equal(C.magnetFactor(t, 'Y').value, 0.9, 'the cap does not hold at the bottom');
  assert.equal(C.magnetFactor({ ...t, fixtures: 10 }, 'X').value, 1, 'too early in a season, the factor should be neutral');
  assert.equal(C.magnetFactor(null, 'X').value, 1, 'no table, no factor');
}
for (const [page, fx] of [['laliga.html', 'LALIGA_FXSTATS'], ['seriea.html', 'SERIEA_FXSTATS']]) {
  const html = read(page);
  assert.ok(new RegExp(`C\\.drawTable\\(FIXTURES,\\s*typeof ${fx}`).test(html), `${page} builds no cards-drawn table`);
  assert.ok(/\{ before: fx\.d/.test(html), `${page} prices a past fixture with cards drawn after it`);
  assert.ok(/C\.cardLambda\(p\._y90, expMin, \{ ref: factor, opponent: opponent \}\)/.test(html),
    `${page} does not price the opponent factor`);
  assert.ok(/sideProbs\(fx\.h, priced, rh, mh\.value, fx\.id\)/.test(html) && /sideProbs\(fx\.a, priced, ra, ma\.value, fx\.id\)/.test(html),
    `${page}: a side is priced against the wrong opponent`);
  assert.ok(/whyOpponent\(/.test(html), `${page}: Why this price leaves out the opponent step`);
}
{
  const pl = read('index.html');
  assert.ok(/PLDCore\.drawTable\(PL_FIXTURES,PL_FXSTATS\)/.test(pl), 'the Premier League desk builds no cards-drawn table');
  assert.ok(/fixtureProb\(p,ref,derby,p\.c===h,s,p\.c===h\?a:h(,gw)?\)/.test(pl),
    'the Premier League board prices a side against the wrong opponent');
}
{
  /* The cross-league home page prices the same fixtures. It must apply the
     factor exactly where the desks do, or a shared card and a desk would print
     two numbers for one match. */
  const today = read('today.html') + read('assets/pricing.js');
  assert.ok(/function magnetFor\(L, fx, opp\)[\s\S]{0,400}C\.MAGNET_LEAGUES[\s\S]{0,400}before: fx\.d/.test(today),
    'the home page does not price the card-magnet factor the way the desks do');
  assert.ok(/sideProbs\(L, fx\.h, priced, rh, mh, fx\.id\)/.test(today) && /opponent: opponent/.test(today),
    'the home page prices a side against the wrong opponent, or not at all');
  assert.ok(/magnet: function \(opp\)/.test(today), 'the home page builds the Premier League model without the magnet');
  const plm = read('assets/plmodel.js');
  assert.ok(/C\.contextProb\(base, rf, df, vf, cf, mf(, bf)?\)/.test(plm) && /p\.c === h \? a : h/.test(plm),
    'assets/plmodel.js drops the opponent factor');
}
{
  const eflc = read('eflc.html');
  assert.ok(!/drawTable|magnetFactor|opponent:/.test(eflc),
    'the Championship desk applies the card-magnet factor, which was never tested on Championship data');
  const L = A.LEAGUES.find((x) => x.code === 'EFLC');
  if (L) assert.equal(A.PRICING.magnetFor(A.loadLeague(L), { d: '2026-12-01' }, 'BUR'), 1, 'the acca record applies it to the Championship');
}

console.log(`check-magnet OK: ${units.length} team-games over 8 seasons of 3 leagues, walked forward; `
  + `weight ${fit.b.toFixed(2)} (${fit.lo.toFixed(2)} to ${fit.hi.toFixed(2)}) fitted on ${train.length}, `
  + `shipped ${C.MAGNET_WEIGHT}; on ${test.length} unseen team-games the capped factor gains `
  + `${gain.toFixed(1)} log-likelihood and the top-third v bottom-third spread is ${sp.toFixed(2)} yellows `
  + `(${spS.toFixed(2)} after a strength control) against a gate of ${GATE}; `
  + `PL ${byLeague.PL.toFixed(2)}, LL ${byLeague.LL.toFixed(2)}, SA ${byLeague.SA.toFixed(2)}; `
  + 'the Championship desk does not apply it');
