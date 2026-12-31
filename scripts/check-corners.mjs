#!/usr/bin/env node
/* The corners numbers, on the desk's own data: `node scripts/check-corners.mjs`.
 *
 * tests/test-corners.mjs pins the maths. This loads each league's real files
 * the way data-frame.html does and checks what the adapter in assets/corners.js
 * makes of them:
 *   1. finished Premier League, La Liga and Serie A matches have corner counts.
 *      Matches over three days old without them are named, as a warning. With
 *      --strict (the CI step) a league also fails when there are more than 10
 *      of them and more than 5% of its finished ones;
 *   2. every club in the fixtures has a name;
 *   3. every upcoming match in those leagues is priced, unless the league or a
 *      club has too few games (the start of a season);
 *   4. the Championship is never priced;
 *   5. a finished match's own corners do not change its expected total;
 *   6. each league's share card agrees with the prices and the raw rows;
 *   7. data/corner_odds.js, when there is one, holds a build time and over
 *      chances on half lines, and nothing else. Its age is not checked here:
 *      the site hides an old file.
 *
 * Every workflow runs it, through check-all.mjs, before data is pushed. A gap
 * in the corner counts must not stop that push (team sheets included), so
 * there it only warns. check-all.mjs shows only the last line of a passing
 * guard, so the warnings are printed first and again in that line.
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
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
const STRICT = process.argv.includes('--strict');

function load(file, prefix) {
  const c = vm.createContext({ window: {} });
  for (const name of ['data', 'fixtures', 'fxstats']) {
    vm.runInContext(readFileSync(join(root, 'data', `${file}_${name}.js`), 'utf8'), c);
  }
  return vm.runInContext(`({ CLUBS: CLUBS, fixtures: ${prefix}_FIXTURES, fxstats: ${prefix}_FXSTATS })`, c);
}

// Corner counts on finished matches, for every league before anything can fail.
const summary = [], warnings = [], tooMany = [];
const loaded = LEAGUES.map(([code, file, prefix]) => [code, load(file, prefix)]);
for (const [code, data] of loaded) {
  if (code === 'EFLC') continue;
  const due = data.fixtures.filter((f) => ['FT', 'AET', 'PEN'].includes(f.st) && Date.parse(f.d) < now - LATE);
  const gaps = due.filter((f) => !C.rowsFrom([f], data.fxstats).length);
  if (!gaps.length) continue;
  const names = gaps.map((f) => `${f.d.slice(0, 10)} ${f.h} v ${f.a} (${f.id})`);
  const more = gaps.length > SHOWN ? ` and ${gaps.length - SHOWN} more` : '';
  warnings.push(`WARNING ${code} no corners for ${gaps.length}: ${names.slice(0, SHOWN).join(', ')}${more}`);
  console.log(warnings[warnings.length - 1]);
  if (gaps.length > Math.max(MIN_GAPS, MAX_GAP * due.length)) {
    tooMany.push(`${code}: ${gaps.length} of ${due.length} finished matches have no corners: ${names.join(', ')}`);
  }
}
if (STRICT) assert.ok(!tooMany.length, tooMany.join('; '));

// Market chances: derived numbers only.
const oddsFile = join(root, 'data', 'corner_odds.js');
if (existsSync(oddsFile)) {
  const c = vm.createContext({});
  vm.runInContext(readFileSync(oddsFile, 'utf8'), c);
  const odds = JSON.parse(vm.runInContext('JSON.stringify(CORNER_ODDS)', c));
  assert.deepEqual(Object.keys(odds).sort(), ['built', 'fixtures'], 'corner_odds.js: only built and fixtures');
  assert.ok(/^\d{4}-\d\d-\d\dT\d\d:\d\dZ$/.test(odds.built) && Number.isFinite(Date.parse(odds.built)),
    'corner_odds.js: built is not a time');
  for (const [id, lines] of Object.entries(odds.fixtures)) {
    assert.ok(/^\d+$/.test(id) && lines && typeof lines === 'object' && !Array.isArray(lines),
      `corner_odds.js: ${id} is not a match with its lines`);
    for (const [line, p] of Object.entries(lines)) {
      assert.ok(/^\d+\.5$/.test(line), `corner_odds.js: ${id} has ${line}, which is not a half line`);
      assert.ok(typeof p === 'number' && p > 0 && p < 1, `corner_odds.js: ${id} at ${line} is not a chance between 0 and 1`);
    }
  }
  summary.push(`${Object.keys(odds.fixtures).length} market chances sound`);
}

for (const [code, data] of loaded) {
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

  // A page may choose the matches: then those, and only those.
  const some = L.upcoming.filter((f) => C.priceIn(L, f, null)).slice(-2);
  if (some.length) assert.deepEqual(C.shareCard(L, now, some).fixtures.map((f) => f.fx.id).sort(), some.map((f) => f.id).sort(), `${code}: the card is not of the matches chosen`);
  assert.equal(C.shareCard(L, now, []), null, `${code}: no matches chosen, and a card of others`);

  summary.push(`${code} ${L.played.length} played, ${priced}/${L.upcoming.length} upcoming priced, ${replayed} replayed`);
}

console.log(`check-corners OK: ${[...warnings, ...summary].join('; ')}`);
