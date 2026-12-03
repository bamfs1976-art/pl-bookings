#!/usr/bin/env node
/* Does the referee factor earn its place? Measured, shown, and NOT changed.
 *
 *     node scripts/check-ref-factor.mjs
 *
 * THE QUESTION. Every desk multiplies a player's booking chance by a referee
 * factor (PLDCore.refCardFactor, x0.75 to x1.30), built from the official's
 * PREVIOUS season: yellows a game and cards per foul against the league. Once
 * you already know the two teams, does that predict this season's yellows?
 *
 * THE TEST. tests/magnet_record.json, the Premier League seasons 2019/20 to
 * 2025/26 (each needs the season before it), about 2,300 matches. La Liga and
 * Serie A carry no referee names in that source, so they cannot be tested.
 * Each match is walked forward a day at a time: the baseline is both sides'
 * yellows a game to date (weighted towards the league) and the home and away
 * shares. Three referee treatments go on top, compared by Poisson likelihood
 * with the scale fitted in closed form so none is credited for recalibrating:
 *   - desk:   last season's figures through refCardFactor, as priced;
 *   - none:   no referee factor at all;
 *   - pooled: last season plus this season to date, through refCardFactor.
 *
 * THE RESULT when this went in (2 December 2026):
 *   - no factor beat the desk's in all 7 seasons, by about 66 log-likelihood
 *     overall and 52 on the three latest;
 *   - pooling this season in beat the desk (+39) but not "none";
 *   - on 2023/24 to 2025/26 the matches with the referees the desk rates
 *     strictest (about x1.12) drew 0.34 FEWER yellows than the baseline.
 *
 * THE DECISION (the owner's, option C): prices are unchanged. The finding is
 * published on the Methodology view, and this guard keeps it true. If a later
 * season makes the desk's factor beat "none", this fails and tells you to
 * revisit the note and the decision, deliberately, in the same commit.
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
          pooled: factor(n2, y2, f2, (pY + lY) / (pN + lN), (pY + lY) / (pF + lF))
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

/* The finding the Methodology note states. If it stops being true, the note
   is wrong, and so may be the decision to keep pricing referees. */
assert.ok(noneVsDesk > 0 && noneVsDeskRecent > 0,
  `the desk's referee factor now beats no factor (${noneVsDesk.toFixed(1)} overall, ${noneVsDeskRecent.toFixed(1)} `
  + 'on the three latest seasons). Good news, but the Methodology note says the opposite: update it, and this '
  + 'guard, in the same commit');
assert.ok(seasonsNoneWins >= Math.ceil(bySeason.length / 2),
  `no factor now wins only ${seasonsNoneWins} of ${bySeason.length} seasons; revisit the note`);

/* The note itself, and the decision it records. */
const pl = read('index.html');
assert.ok(/<h3>How much the referee really matters<\/h3>/.test(pl), 'the Methodology note on the referee test is missing');
assert.ok(/scripts\/check-ref-factor\.mjs/.test(pl), 'the Methodology note no longer names the test that backs it');
assert.ok(/function refFactor\(ref\)\{[\s\S]{0,200}PLDCore\.refCardFactor/.test(pl),
  'the Premier League referee factor changed. That is the decision this guard records (prices unchanged); '
  + 'make it deliberately and update the note and this guard with it');

console.log(`check-ref-factor OK: ${units.length} Premier League matches over ${bySeason.length} seasons walked forward; `
  + `no referee factor beats the desk's by ${noneVsDesk.toFixed(1)} log-likelihood (${noneVsDeskRecent.toFixed(1)} on `
  + `2023/24-2025/26) and wins ${seasonsNoneWins} of ${bySeason.length} seasons; pooling this season in gains `
  + `${pooledVsDesk.toFixed(1)} over the desk; prices unchanged by decision and the Methodology note says so`);
