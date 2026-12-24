#!/usr/bin/env node
/* The history the Premier League prices on is the RIGHT seasons, and reaches
 * the rows.
 *
 * PLDCore.historyRate prices a player on this season plus the two before
 * (owner's decision, 22 December 2026; research/form-history). The two
 * previous seasons come from data/pl_history.json, built once a season by
 * scripts/build-pl-history.py. A file built for last season would quietly
 * price this one on the wrong years, so this fails the build when the file's
 * season is not the one the fixture list is playing, and when the rows have
 * stopped carrying py/pm (the join in scripts/league-yellows.mjs).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const C = require('../assets/core.js');
const load = (rel, name) => new Function(`${readFileSync(join(root, rel), 'utf8')}\n;return ${name};`)();

const h = JSON.parse(readFileSync(join(root, 'data/pl_history.json'), 'utf8'));
const fixtures = load('data/pl_fixtures.js', 'PL_FIXTURES');
const first = fixtures.map((f) => f.d).filter(Boolean).sort()[0];
const y = Number(first.slice(0, 4)) - (Number(first.slice(5, 7)) < 7 ? 1 : 0);
const season = `${y}-${String(y + 1).slice(2)}`;
assert.equal(h.for, season, `data/pl_history.json was built for ${h.for}, but the fixtures are ${season}: `
  + `run python3 -I scripts/build-pl-history.py ${season}`);
assert.deepEqual(h.seasons, [`${y - 2}-${String(y - 1).slice(2)}`, `${y - 1}-${String(y).slice(2)}`],
  'the history must be the two seasons immediately before this one');
assert.ok(Object.keys(h.players).length > 500, 'a history of fewer than 500 players is not two Premier League seasons');

const players = load('data/pl_data.js', 'PL_PLAYERS');
const carried = players.filter((p) => p.pm !== undefined).length;
assert.ok(carried / players.length > 0.95,
  `only ${carried} of ${players.length} rows carry py/pm: scripts/league-yellows.mjs has stopped joining the history`);
const withPast = players.filter((p) => Number(p.pm) > 0).length;
assert.ok(withPast > 250, `only ${withPast} rows have past league minutes; the join by FPL code is broken`);
assert.equal(typeof C.historyRate, 'function', 'assets/core.js no longer exports historyRate');
console.log(`check-pl-history OK: ${h.seasons.join(' and ')} for ${season}; ${carried} of ${players.length} rows carry the history, ${withPast} with past league minutes`);
