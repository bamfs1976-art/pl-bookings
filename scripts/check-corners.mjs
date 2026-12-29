#!/usr/bin/env node
/* The corners numbers, on the desk's own data: `node scripts/check-corners.mjs`.
 *
 * tests/test-corners.mjs pins the maths. This loads each league's real files
 * the way data-frame.html does and checks what the adapter in assets/corners.js
 * makes of them:
 *   1. finished Premier League, La Liga and Serie A matches have corner counts.
 *      Matches over three days old without them are named; a league fails when
 *      there are more than 10 of them and more than 5% of its finished ones;
 *   2. every club in the fixtures has a name;
 *   3. every upcoming match in those leagues is priced, unless the league or a
 *      club has too few games (the start of a season);
 *   4. the Championship is never priced;
 *   5. a finished match's own corners do not change its expected total;
 *   6. each league's share card agrees with the prices and the raw rows.
 *
 * It runs in every workflow before data is pushed, so a small gap in the feed
 * warns rather than blocks. check-all.mjs shows only the last line of a passing
 * guard, so the warning goes in that line.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
require('../assets/core.js');          // PLDCore, for the unset kick-off times
const C = require('../assets/corners.js');

const LEAGUES = [['PL', 'pl', 'PL'], ['EFLC', 'eflc', 'EFLC'], ['LL', 'laliga', 'LALIGA'], ['SA', 'seriea', 'SERIEA']];
const MAX_GAP = 0.05, MIN_GAPS = 10, LATE = 3 * 864e5, SHOWN = 5;
const now = Date.now();

function load(file, prefix) {
  const c = vm.createContext({ window: {} });
  for (const name of ['data', 'fixtures', 'fxstats']) {
    vm.runInContext(readFileSync(join(root, 'data', `${file}_${name}.js`), 'utf8'), c);
  }
  return vm.runInContext(`({ CLUBS: CLUBS, fixtures: ${prefix}_FIXTURES, fxstats: ${prefix}_FXSTATS })`, c);
}

const summary = [], warnings = [];
for (const [code, file, prefix] of LEAGUES) {
  const data = load(file, prefix);
  const L = C.league(code, data, now);
  assert.ok(L && data.fixtures.length, `${code}: no fixtures`);

  const unnamed = [...new Set(data.fixtures.flatMap((f) => [f.h, f.a]))].filter((c) => !L.clubs[c]);
  assert.deepEqual(unnamed, [], `${code}: no club name for ${unnamed.join(', ')}`);

  assert.equal(L.tested, code !== 'EFLC', `${code}: only the Championship is untested`);
  if (code === 'EFLC') {
    for (const f of data.fixtures) assert.equal(C.priceIn(L, f, null), null, `${code}: ${f.h} v ${f.a} was priced`);
    assert.equal(C.shareCard(L, now), null, `${code}: a share card for an untested league`);
    summary.push(`${code} never priced`);
    continue;
  }

  // Corner counts on finished matches.
  const due = data.fixtures.filter((f) => ['FT', 'AET', 'PEN'].includes(f.st) && Date.parse(f.d) < now - LATE);
  const gaps = due.filter((f) => !C.rowsFrom([f], data.fxstats).length);
  const names = gaps.map((f) => `${f.d.slice(0, 10)} ${f.h} v ${f.a} (${f.id})`);
  assert.ok(gaps.length <= Math.max(MIN_GAPS, MAX_GAP * due.length),
    `${code}: ${gaps.length} of ${due.length} finished matches have no corners: ${names.join(', ')}`);
  if (gaps.length) {
    const more = gaps.length > SHOWN ? ` and ${gaps.length - SHOWN} more` : '';
    warnings.push(`WARNING ${code} no corners for ${gaps.length}: ${names.slice(0, SHOWN).join(', ')}${more}`);
  }

  // Upcoming matches.
  let priced = 0;
  for (const f of L.upcoming) {
    const p = C.priceIn(L, f, null);
    if (p) { assert.ok(Number.isFinite(p.exp.total), `${code}: ${f.h} v ${f.a} has no finite total`); priced++; continue; }
    const t = C.buildTable(L.played, f.d), games = (c) => (t.teams[c] ? t.teams[c].n : 0);
    assert.ok(t.n < C.MIN_LEAGUE || games(f.h) < C.MIN_TEAM || games(f.a) < C.MIN_TEAM,
      `${code}: ${f.h} v ${f.a} is not priced, with ${t.n} league matches and ${games(f.h)} and ${games(f.a)} club games`);
  }

  // A finished match must not use its own result.
  let replayed = 0;
  for (const f of data.fixtures) {
    if (!C.rowsFrom([f], data.fxstats).length) continue;
    const fxstats = { ...data.fxstats, [f.id]: { [f.h]: { corners: 30 }, [f.a]: { corners: 0 } } };
    const was = C.priceIn(L, f, null);
    const is = C.priceIn({ ...L, played: C.rowsFrom(data.fixtures, fxstats) }, f, null);
    assert.equal(is && is.exp.total, was && was.exp.total, `${code}: ${f.h} v ${f.a} is priced from its own result`);
    if (was) replayed++;
  }

  // The share card.
  const card = C.shareCard(L, now);
  if (!card) {
    assert.ok(!C.nextRound(L.upcoming, now).some((f) => C.priceIn(L, f, null)), `${code}: no card, but a match can be priced`);
  } else {
    assert.equal(new Set(card.fixtures.flatMap((f) => [f.fx.h, f.fx.a])).size, card.fixtures.length * 2,
      `${code}: a club is on the card twice`);
    const near = (a, b, msg) => assert.ok(Math.abs(a - b) <= 1e-12, `${code}: ${msg}: ${a} v ${b}`);
    for (const f of card.fixtures) {
      near(f.exp.total, C.priceIn(L, f.fx, null).exp.total, 'the card and the price disagree');
      const home = L.played.filter((r) => r[1] === f.fx.h);
      if (home.length) near(f.home.won, home.reduce((x, r) => x + r[3], 0) / home.length, `${f.fx.h} home corners won`);
    }
    near(card.over95, L.played.filter((r) => r[3] + r[4] >= 10).length / L.played.length, 'over 9.5 rate');
  }

  summary.push(`${code} ${L.played.length} played, ${priced}/${L.upcoming.length} upcoming priced, ${replayed} replayed`);
}

console.log(`check-corners OK: ${[...warnings, ...summary].join('; ')}`);
