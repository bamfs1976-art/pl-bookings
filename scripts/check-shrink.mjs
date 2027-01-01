#!/usr/bin/env node
/* One smoothing strength, everywhere.
 *
 * How many matches of evidence a player's position average is worth when his
 * own card rate is smoothed towards it (PLDCore.shrinkRate). It used to be
 * written out as a literal 6 in four pages, the acca engine, the PL model
 * builder and three guards, which is nine chances to drift.
 *
 * WHY 20 (21 December 2026). Tested out of sample on the Premier League,
 * gameweeks 6-16 of 2026/27, 3,088 appearances, each predicted only from the
 * gameweeks before it, with the full-match conversion (core.js cardLambda):
 *   k = 6:  Brier skill over the base rate 0.5%, top band 33% priced -> 18% booked
 *   k = 20: 2.0%, the plateau (20-50 score within noise; 20 keeps the most of
 *           each player's own record)
 * The old Poisson conversion at k = 6 scored 1.2% and priced the whole
 * division 2 points low. See docs/model.md.
 *
 *     node scripts/check-shrink.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const C = require(join(root, 'assets', 'core.js'));
const read = (rel) => readFileSync(join(root, rel), 'utf8');

assert.equal(C.SHRINK_MATCHES, 20, 'assets/core.js must export SHRINK_MATCHES = 20');
assert.equal(C.shrinkRate(0, 0, 0.2), 0.2);
assert.ok(Math.abs(C.shrinkRate(8, 775, 0.2) - (8 + 0.2 * 20) / (775 / 90 + 20)) < 1e-12,
  'shrinkRate must default to the shared strength');

const literal = [
  ['index.html', null], ['eflc.html', /var\s+SHRINK_MATCHES\s*=\s*(\d+)/],
  ['laliga.html', /var\s+SHRINK_MATCHES\s*=\s*(\d+)/], ['seriea.html', /var\s+SHRINK_MATCHES\s*=\s*(\d+)/],
  ['scripts/build-model.mjs', /const\s+SHRINK_K\s*=\s*(\d+)/],
  ['scripts/check-eflc.mjs', /const\s+SHRINK_MATCHES\s*=\s*(\d+)/],
  ['scripts/check-laliga.mjs', /const\s+SHRINK_MATCHES\s*=\s*(\d+)/],
  ['scripts/check-seriea.mjs', /const\s+SHRINK_MATCHES\s*=\s*(\d+)/],
];
let checked = 0;
for (const [file, re] of literal) {
  if (!re) continue;
  const m = re.exec(read(file));
  assert.ok(m, `${file} no longer declares its smoothing strength where this guard looks`);
  assert.equal(Number(m[1]), C.SHRINK_MATCHES, `${file} smooths with ${m[1]} matches, not ${C.SHRINK_MATCHES}`);
  checked++;
}
const model = new Function(read('data/model.js') + ';return CARD_MODEL')();
assert.equal(model.shrink.strengthMatches, C.SHRINK_MATCHES,
  'data/model.js (the Premier League page) smooths with a different strength — rebuild it: node scripts/build-model.mjs');
/* The shared pages and the record: one file, and no number of its own. */
assert.match(read('assets/pricing.js'), /var SHRINK_MATCHES = C\.SHRINK_MATCHES;/, 'assets/pricing.js has a smoothing strength of its own');
assert.ok(!/SHRINK_MATCHES\s*=\s*\d/.test(read('today.html') + read('scripts/accas.mjs') + read('assets/pricing.js')), 'a shared page or the record sets its own smoothing strength');
const A = await import(join(root, 'scripts', 'accas.mjs'));
assert.equal(A.SHRINK_MATCHES, C.SHRINK_MATCHES, 'scripts/accas.mjs smooths with a different strength');
assert.equal(A.modelVersion('LL'), `play-${C.CARD_CONVERSION}/k${C.SHRINK_MATCHES}`,
  'the record must name both the conversion and the strength, or old and new forecasts pool');

console.log(`check-shrink OK: one strength (${C.SHRINK_MATCHES} matches) across core, ${checked} declarations, `
  + `the PL model and the acca engine; record version ${A.modelVersion('LL')}`);
