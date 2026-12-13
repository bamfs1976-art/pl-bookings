#!/usr/bin/env node
/* Does the referee factor earn its place? Measured, and the desks priced on
 * the answer.
 *
 *     node scripts/check-ref-factor.mjs
 *
 * THE QUESTION. Every desk multiplies a player's booking chance by a referee
 * factor (PLDCore.refCardFactor, x0.75 to x1.30). Once you already know the
 * two teams, does the referee's record predict this season's yellows?
 *
 * THE TEST. tests/magnet_record.json, the Premier League seasons 2019/20 to
 * 2025/26 (each needs the season before it), about 2,300 matches. La Liga and
 * Serie A carry no referee names in that source, so they cannot be tested.
 * Each match is walked forward a day at a time: the baseline is both sides'
 * yellows a game to date (weighted towards the league) and the home and away
 * shares. Referee treatments go on top, compared by Poisson likelihood with
 * the scale fitted in closed form so none is credited for recalibrating:
 *   - last:   last season's figures through refCardFactor (priced until
 *             13 December 2026);
 *   - none:   no referee factor at all;
 *   - pooled: last season plus this season to date;
 *   - season: THIS season to date, pulled towards the league, through
 *             refCardFactor's season rule exactly as the desks now price.
 *
 * THE FINDINGS:
 *   - 2 December 2026: no factor beat last season's in all 7 seasons (+66
 *     overall, +52 on the three latest); the strictest-rated third drew FEWER
 *     yellows than expected. Prices left unchanged (option C).
 *   - 13 December 2026: this season's record, shrunk with K = 10, beats last
 *     season's by about 77 overall and 53 on the three latest, and is level
 *     with no factor. The owner chose it; every desk prices on it
 *     (scripts/ref-season.mjs writes the record onto the REFS rows).
 *
 * If the season rule stops beating last season's, or falls clearly behind no
 * factor, this fails: revisit the rule, the Methodology note and this guard
 * in the same commit.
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
const K = 5;

const record = JSON.parse(read('tests/magnet_record.json'));
const seasons = record.seasons.filter((s) => s.league === 'PL').sort((a, b) => (a.season < b.season ? -1 : 1));
assert.ok(seasons.length >= 8, `only ${seasons.length} Premier League seasons in the record`);
for (const S of seasons) {
  const named = S.matches.filter((m) => m[3]).length / S.matches.length;
  assert.ok(named > 0.95, `${S.season}: only ${(100 * named).toFixed(0)}% of matches name a referee`);
}

const units = [];
for (let si = 1; si < seasons.length; si++) {
  const prev = {};
  let pY = 0, pF = 0, pN = 0;
  for (const [, , , ref, hy, ay, , , hf, af] of seasons[si - 1].matches) {
    const r = prev[ref] || (prev[ref] = { n: 0, y: 0, f: 0 });
    r.n++; r.y += hy + ay; r.f += hf + af; pY += hy + ay; pF += hf + af; pN++;
  }
  const rows = seasons[si].matches.map(([d, h, a, ref, hy, ay, , , hf, af]) => ({ d, h, a, ref, hy, ay, hf, af }))
    .sort((x, y) => (x.d < y.d ? -1 : x.d > y.d ? 1 : 0));
  const team = {}, cur = {};
  let lY = 0, lF = 0, lN = 0, hY = 0, aY = 0;
  const T = (t) => team[t] || (team[t] = { n: 0, y: 0 });
  const factor = (n, y, f, avgYpg, avgCpf) => (n
    ? C.refCardFactor({ ypg: y / n, cpf: f ? y / f : null }, { avgYpg, avgCpf }, {}) : 1);
  for (let i = 0; i < rows.length;) {
    const day = rows[i].d, batch = [];
    while (i < rows.length && rows[i].d === day) batch.push(rows[i++]);
    if (lN >= 30) {
      const L = lY / (2 * lN);
      for (const m of batch) {
        const H = T(m.h), A = T(m.a);
        if (H.n < 5 || A.n < 5) continue;
        const base = (H.y + K * L) / (H.n + K) * (hY / lN / L) + (A.y + K * L) / (A.n + K) * (aY / lN / L);
        const p = prev[m.ref], c = cur[m.ref];
        const n2 = (p ? p.n : 0) + (c ? c.n : 0), y2 = (p ? p.y : 0) + (c ? c.y : 0), f2 = (p ? p.f : 0) + (c ? c.f : 0);
        units.push({
          s: seasons[si].season, y: m.hy + m.ay, base, none: 1,
          desk: p ? factor(p.n, p.y, p.f, pY / pN, pY / pF) : 1,
          pooled: factor(n2, y2, f2, (pY + lY) / (pN + lN), (pY + lY) / (pF + lF)),
          // The rule the desks price with, called exactly as they call it.
          season: C.refCardFactor({ matches: c ? c.n : 0, sy: c ? c.y : 0, sl: lY / lN }, {})
        });
      }
    }
    for (const m of batch) {
      const H = T(m.h), A = T(m.a);
      H.n++; A.n++; H.y += m.hy; A.y += m.ay;
      const c = cur[m.ref] || (cur[m.ref] = { n: 0, y: 0, f: 0 });
      c.n++; c.y += m.hy + m.ay; c.f += m.hf + m.af;
      lY += m.hy + m.ay; lF += m.hf + m.af; lN++; hY += m.hy; aY += m.ay;
    }
  }
}
assert.ok(units.length > 2000, `only ${units.length} matches walked`);

function ll(u, k) {
  let sy = 0, sm = 0;
  for (const v of u) { sy += v.y; sm += v.base * v[k]; }
  const c = sy / sm;
  return u.reduce((t, v) => { const mu = c * v.base * v[k]; return t + v.y * Math.log(mu) - mu; }, 0);
}
const recent = units.filter((v) => v.s >= '2023');
const noneVsDesk = ll(units, 'none') - ll(units, 'desk');
const noneVsDeskRecent = ll(recent, 'none') - ll(recent, 'desk');
const pooledVsDesk = ll(units, 'pooled') - ll(units, 'desk');
const bySeason = [...new Set(units.map((v) => v.s))].map((s) => {
  const u = units.filter((v) => v.s === s);
  return [s, ll(u, 'none') - ll(u, 'desk')];
});
const seasonsNoneWins = bySeason.filter(([, d]) => d > 0).length;

const seasonVsDesk = ll(units, 'season') - ll(units, 'desk');
const seasonVsDeskRecent = ll(recent, 'season') - ll(recent, 'desk');
const seasonVsNone = ll(units, 'season') - ll(units, 'none');
const seasonVsNoneRecent = ll(recent, 'season') - ll(recent, 'none');

/* The first finding still stands: last season's record does harm. */
assert.ok(noneVsDesk > 0 && noneVsDeskRecent > 0,
  `last season's referee factor now beats no factor (${noneVsDesk.toFixed(1)} overall, `
  + `${noneVsDeskRecent.toFixed(1)} on the three latest). Update the Methodology note and this guard`);
assert.ok(seasonsNoneWins >= Math.ceil(bySeason.length / 2),
  `no factor now beats last season's in only ${seasonsNoneWins} of ${bySeason.length} seasons; revisit the note`);

/* The rule the desks price with: better than last season's, level with none. */
assert.ok(seasonVsDesk > 30 && seasonVsDeskRecent > 20,
  `this season's record no longer clearly beats last season's (${seasonVsDesk.toFixed(1)} overall, `
  + `${seasonVsDeskRecent.toFixed(1)} on the three latest): the reason for the switch has gone`);
assert.ok(seasonVsNone > -10 && seasonVsNoneRecent > -10,
  `this season's record now trails no factor by ${(-seasonVsNone).toFixed(1)} overall `
  + `(${(-seasonVsNoneRecent).toFixed(1)} on the three latest): the referee may be doing harm again`);

/* The shipped data prices on it: every desk's REFS rows carry this season's record. */
for (const [file, label] of [['data/pl_data.js', 'PL'], ['data/eflc_data.js', 'EFLC'],
  ['data/laliga_data.js', 'LL'], ['data/seriea_data.js', 'SA']]) {
  const refs = new Function(read(file) + ';return typeof REFS!=="undefined"?REFS:[];')();
  if (!refs.length) continue;
  const on = refs.filter((r) => r.sl > 0 && r.sy != null && 'lmatches' in r).length;
  assert.equal(on, refs.length, `${label}: ${refs.length - on} of ${refs.length} referee rows lack this season's `
    + 'record (run node scripts/ref-season.mjs after build_refs.py and cross_refs.py)');
  assert.ok(refs.every((r) => !r.borrowed), `${label}: a row is still marked borrowed; it prices from this league's games now`);
}

/* The note itself, and the decision it records. */
const pl = read('index.html');
assert.ok(/<h3>How much the referee really matters<\/h3>/.test(pl), 'the Methodology note on the referee test is missing');
assert.ok(/scripts\/check-ref-factor\.mjs/.test(pl), 'the Methodology note no longer names the test that backs it');
assert.ok(/this season/i.test(pl.slice(pl.indexOf('How much the referee really matters'), pl.indexOf('How much the referee really matters') + 3000)),
  'the Methodology note does not say the desks now use this season\'s record');
assert.ok(/function refFactor\(ref\)\{[\s\S]{0,200}PLDCore\.refCardFactor/.test(pl),
  'the Premier League referee factor no longer goes through PLDCore.refCardFactor');

console.log(`check-ref-factor OK: ${units.length} Premier League matches over ${bySeason.length} seasons walked forward; `
  + `this season's record (shrunk, as priced) beats last season's by ${seasonVsDesk.toFixed(1)} log-likelihood `
  + `(${seasonVsDeskRecent.toFixed(1)} on 2023/24-2025/26) and sits ${seasonVsNone >= 0 ? '+' : ''}${seasonVsNone.toFixed(1)} `
  + `against no factor (${seasonVsNoneRecent >= 0 ? '+' : ''}${seasonVsNoneRecent.toFixed(1)} recent); last season's still loses to no factor `
  + `by ${noneVsDesk.toFixed(1)}; every desk's REFS rows carry this season's record`);
