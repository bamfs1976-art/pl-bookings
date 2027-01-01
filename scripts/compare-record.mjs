#!/usr/bin/env node
/* Is what the record would save now what the pages show now?
 *
 *     node scripts/compare-record.mjs
 *
 * The real matches still to come, from the files in this copy of the repository.
 * It reads those files and nothing else: no database, no network, no key, and it
 * writes nothing. It fails if any number differs. The same comparison runs in CI
 * on a made-up league (scripts/check-record-basis.mjs), so CI never depends on
 * who is playing.
 */
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pagePrices, differences } from './page-prices.mjs';

globalThis.fetch = () => { throw new Error('compare-record asks nothing of the network'); };
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const A = await import('./accas.mjs');
const now = Date.now(), page = pagePrices(root, now);
let bad = 0, checked = 0;
for (const L of A.LEAGUES) {
  const { round, pool } = A.candidatesFor(L, now), { rows } = A.matchesFor(L, now);
  const wrong = differences(page, { players: pool, matches: rows });
  /* A match with a price on the page and none in the record would be missing. */
  const l = page.leagues.find((x) => x.code === L.code), have = new Set(rows.map((r) => r.fixture_id));
  const open = l ? A.openMatches(l.fixtures, now).matches : [];
  for (const fx of open) if (page.price(l, fx) && !have.has(fx.id)) wrong.push(`${L.code} match ${fx.id}: on the page and not in the record`);
  bad += wrong.length; checked += rows.length + pool.length;
  console.log(`${L.code}: round ${round ?? '-'}, ${rows.length} matches and ${pool.length} players, ${wrong.length} different`);
  for (const w of wrong.slice(0, 20)) console.log('  ' + w);
}
const accas = A.collect(now), wrong = differences(page, { legs: accas.flatMap((a) => a.legs) });
console.log(`accas: ${accas.length}, ${accas.flatMap((a) => a.legs).length} legs, ${wrong.length} different`);
for (const w of wrong) console.log('  ' + w);
if (bad + wrong.length) { console.log('\nThe record would save a number the page does not show.'); process.exit(1); }
console.log(checked ? '\nEvery number the record would save is the one on the page.' : '\nNo match is open, so there was nothing to compare.');
