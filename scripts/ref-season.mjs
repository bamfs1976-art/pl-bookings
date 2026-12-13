#!/usr/bin/env node
/* Put THIS season's referee record on every desk's REFS rows.
 *
 *     node scripts/ref-season.mjs            # all four divisions, in place
 *     node scripts/ref-season.mjs --check    # report, write nothing
 *
 * THE DECISION (owner, 13 December 2026). Referees are priced from this
 * season's record, pulled towards the league average (PLDCore.refCardFactor,
 * K = REF_SEASON_K games), no longer from last season's. The test is in
 * scripts/check-ref-factor.mjs: last season's record made the forecasts worse
 * in every recent Premier League season; this season's, shrunk, is level with
 * ignoring the referee and removes that harm.
 *
 * WHAT IT WRITES. Each REFS row becomes this season's figures in the fields
 * every page already reads (matches, ypg, red, fpg, cpf), so the words beside
 * a price describe the record that set it, plus:
 *   sy   yellows in his games this season, both sides (the exact count);
 *   sl   the league's yellows a game this season (the same on every row);
 *   lmatches, lypg, lred, lfpg, lcpf   last season's figures, kept for reference;
 *   lborrowed   the division a borrowed row's last-season record came from.
 * An official refereeing this season with no row yet is added (l* null). One
 * with no games this season keeps his row at matches 0 and prices at exactly 1.
 *
 * THE COUNT is PLDCore.refSeason's rule: finished league fixtures with the
 * feed's per-side cards, the fixture's official joined to the table's spelling
 * through PLDCore.matchRefName, the one rule the desks price with. Yellows are
 * team totals from *_fxstats.js, which leave out cards shown to managers.
 *
 * IDEMPOTENT. Last season is read from l* when a row already has them, so
 * running twice changes nothing. It must run AFTER data/build_refs.py and
 * data/cross_refs.py, which rewrite the rows from last season, and BEFORE
 * scripts/build-model.mjs only matters for nothing: that build reads l*.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const C = require('../assets/core.js');
const CHECK = process.argv.includes('--check');

export const LEAGUES = [
  { code: 'PL', data: 'data/pl_data.js', fixtures: 'data/pl_fixtures.js', fx: 'PL_FIXTURES', stats: 'data/pl_fxstats.js', st: 'PL_FXSTATS' },
  { code: 'EFLC', data: 'data/eflc_data.js', fixtures: 'data/eflc_fixtures.js', fx: 'EFLC_FIXTURES', stats: 'data/eflc_fxstats.js', st: 'EFLC_FXSTATS' },
  { code: 'LL', data: 'data/laliga_data.js', fixtures: 'data/laliga_fixtures.js', fx: 'LALIGA_FIXTURES', stats: 'data/laliga_fxstats.js', st: 'LALIGA_FXSTATS' },
  { code: 'SA', data: 'data/seriea_data.js', fixtures: 'data/seriea_fixtures.js', fx: 'SERIEA_FIXTURES', stats: 'data/seriea_fxstats.js', st: 'SERIEA_FXSTATS' }
];

function load(rel, name) {
  const txt = readFileSync(join(root, rel), 'utf8');
  return new Function(`${txt}\n;return typeof ${name}!=="undefined"?${name}:null;`)();
}

const r2 = (x) => (x == null || !isFinite(x) ? null : Math.round(x * 100) / 100);
const r4 = (x) => (x == null || !isFinite(x) ? null : Math.round(x * 10000) / 10000);
const has = (row, k) => Object.prototype.hasOwnProperty.call(row, k);

/* Last season's figures for a row, whether or not this has run on it before. */
function lastSeason(row) {
  if (has(row, 'lmatches')) {
    return { matches: row.lmatches, ypg: row.lypg, red: row.lred, fpg: row.lfpg, cpf: row.lcpf, borrowed: row.lborrowed };
  }
  return { matches: row.matches ?? null, ypg: row.ypg ?? null, red: row.red ?? null, fpg: row.fpg ?? null, cpf: row.cpf ?? null,
    borrowed: row.borrowed };
}

/* {refs, report} for one division: the rows rewritten and what happened. */
export function seasonRefs(refs, fixtures, fxstats) {
  const rows = refs.map((r) => ({ ...r }));
  const known = rows.map((r) => r.n);
  const rec = {};
  let lN = 0, lY = 0, skipped = 0;
  const added = [];
  for (const f of fixtures) {
    if (!f || f.st !== 'FT') continue;
    const st = fxstats && fxstats[String(f.id)];
    const h = st && st[f.h], a = st && st[f.a];
    if (!h || !a || h.yc == null || a.yc == null) continue;
    const y = Number(h.yc) + Number(a.yc);
    lN++; lY += y;
    if (!f.ref) continue;
    let name = C.matchRefName(f.ref, known);
    if (!name) {
      // Not in the table. A brand-new official is added under the feed's
      // spelling; a name that could be two officials already there is left
      // out rather than credited to either.
      const fresh = C.matchRefName(f.ref, added);
      if (fresh) name = fresh;
      else if (known.some((k) => C.matchRefName(k, [f.ref]))) { skipped++; continue; }
      else { name = f.ref; added.push(name); known.push(name); rows.push({ n: name, region: '', pen: null }); }
    }
    const x = rec[name] || (rec[name] = { n: 0, y: 0, f: 0, r: 0, fl: 0 });
    x.n++; x.y += y;
    x.r += Number(h.rc || 0) + Number(a.rc || 0);
    if (h.fouls != null && a.fouls != null) { x.f += Number(h.fouls) + Number(a.fouls); x.fl++; }
  }
  const sl = lN ? lY / lN : null;
  const out = rows.map((row) => {
    const last = lastSeason(row);
    const s = rec[row.n] || { n: 0, y: 0, f: 0, r: 0, fl: 0 };
    const o = { n: row.n, region: row.region ?? '', matches: s.n,
      ypg: s.n ? r2(s.y / s.n) : null, red: s.n ? r2(s.r / s.n) : null, pen: row.pen ?? null,
      fpg: s.fl ? r2(s.f / s.fl) : null, cpf: s.f ? r4(s.y / s.f) : null };
    // NOT BORROWED ANY MORE. A row data/cross_refs.py lent from another
    // division is now priced from his games in THIS one, so the marker that
    // says "another league's record" moves to last season's columns.
    o.sy = s.y; o.sl = r4(sl);
    o.lmatches = last.matches; o.lypg = last.ypg; o.lred = last.red; o.lfpg = last.fpg; o.lcpf = last.cpf;
    if (last.borrowed) o.lborrowed = last.borrowed;
    return o;
  });
  return { refs: out, report: { games: lN, leagueYpg: sl, officials: Object.keys(rec).length, added, skipped } };
}

const js = (v) => (v == null ? 'null' : typeof v === 'string' ? JSON.stringify(v) : String(v));
const KEYS = ['n', 'region', 'matches', 'ypg', 'red', 'pen', 'fpg', 'cpf', 'sy', 'sl', 'lmatches', 'lypg', 'lred', 'lfpg', 'lcpf', 'lborrowed'];
export function refsBlock(refs) {
  const lines = refs.map((r) => '  {' + KEYS.filter((k) => has(r, k)).map((k) => `${k}:${js(r[k])}`).join(',') + '},');
  return 'const REFS = [\n' + lines.join('\n') + '\n];';
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  for (const L of LEAGUES) {
    if (!existsSync(join(root, L.data)) || !existsSync(join(root, L.fixtures)) || !existsSync(join(root, L.stats))) {
      console.log(`${L.code}: dataset not built yet, skipped`);
      continue;
    }
    const refs = load(L.data, 'REFS') || [];
    const { refs: out, report } = seasonRefs(refs, load(L.fixtures, L.fx) || [], load(L.stats, L.st) || {});
    if (report.games < 10) {
      console.log(`${L.code}: only ${report.games} finished games with cards, left as it was`);
      continue;
    }
    const src = readFileSync(join(root, L.data), 'utf8');
    const re = /^const REFS = \[$[\s\S]*?^\];$/m;
    if (!re.test(src)) throw new Error(`${L.data}: no REFS block`);
    const next = src.replace(re, () => refsBlock(out));
    const top = out.filter((r) => r.matches).map((r) => [r.n, C.refCardFactor(r, {})])
      .sort((a, b) => b[1] - a[1]);
    console.log(`${L.code}: ${report.games} games, ${report.leagueYpg.toFixed(2)} yellows a game; `
      + `${report.officials} officials this season (${report.added.length} new to the table`
      + `${report.skipped ? `, ${report.skipped} games with an ambiguous name left out` : ''}); `
      + `factors ${top.length ? `${top[top.length - 1][1].toFixed(2)} to ${top[0][1].toFixed(2)}` : 'none'}`
      + `${next === src ? ', unchanged' : ''}`);
    if (!CHECK && next !== src) writeFileSync(join(root, L.data), next);
  }
}
