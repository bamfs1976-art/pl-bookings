#!/usr/bin/env node
/* Builds tests/magnet_record.json, the match record scripts/check-magnet.mjs
 * walks forward: eight seasons (2018/19 to 2025/26) of the Premier League,
 * La Liga and Serie A, one row per match with the yellows, goals and fouls of
 * each side and the referee.
 *
 * SOURCE AND LICENCE. football-data.co.uk via the DataHub mirror
 * (github.com/datasets/football-datasets), Public Domain Dedication and
 * Licence (PDDL): the same source as data/pl_backtest_2526.js and
 * data/ref_history.js, so no new dependency and no new licence.
 *
 * Committed rather than fetched in CI so the guard runs offline and cannot
 * change under a build. Re-run by hand to add a season:
 *     node scripts/build-magnet-record.mjs
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = 'https://raw.githubusercontent.com/datasets/football-datasets/main/datasets/';
const LEAGUES = { PL: 'premier-league', LL: 'la-liga', SA: 'serie-a' };
const SEASONS = ['1819', '1920', '2021', '2122', '2223', '2324', '2425', '2526'];
const COLS = ['Date', 'HomeTeam', 'AwayTeam', 'Referee', 'HY', 'AY', 'FTHG', 'FTAG', 'HF', 'AF'];

const out = { source: 'football-data.co.uk via the DataHub mirror (PDDL)',
  sourceUrl: 'https://github.com/datasets/football-datasets', licence: 'PDDL',
  columns: ['d', 'h', 'a', 'ref', 'hy', 'ay', 'hg', 'ag', 'hf', 'af'], seasons: [] };
for (const [code, slug] of Object.entries(LEAGUES)) {
  for (const s of SEASONS) {
    const res = await fetch(`${BASE}${slug}/season-${s}.csv`);
    if (!res.ok) throw new Error(`${code} ${s}: HTTP ${res.status}`);
    const lines = (await res.text()).split(/\r?\n/).filter((l) => l.trim());
    const head = lines[0].split(',');
    const idx = COLS.map((c) => head.indexOf(c));
    if (idx.some((i) => i < 0)) throw new Error(`${code} ${s}: missing a column of ${COLS.join(',')}`);
    const rows = lines.slice(1).map((l) => l.split(','))
      .filter((v) => v[idx[1]] && v[idx[4]] !== '' && v[idx[5]] !== '')
      .map((v) => idx.map((i, k) => (k < 4 ? v[i] : Number(v[i]))));
    out.seasons.push({ league: code, season: `20${s.slice(0, 2)}/${s.slice(2)}`, matches: rows });
    console.log(code, s, rows.length);
  }
}
writeFileSync(join(root, 'tests', 'magnet_record.json'), JSON.stringify(out) + '\n');
