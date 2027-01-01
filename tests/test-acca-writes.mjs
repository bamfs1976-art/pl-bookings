// The write that logs an acca, when the database misbehaves.
//
// An acca is written once. If the job cannot read which ones are there it must
// write nothing, and an insert must never replace a row already there. This
// runs the real command against a record in memory that can be told to fail.
import { mkdtempSync, mkdirSync, cpSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const box = mkdtempSync(join(tmpdir(), 'acca-writes-'));
process.on('exit', () => rmSync(box, { recursive: true, force: true }));
for (const d of ['scripts', 'assets', 'data']) mkdirSync(join(box, d));
for (const f of ['scripts/accas.mjs', 'assets/core.js', 'assets/accas.js', 'assets/plmodel.js', 'assets/pricing.js', 'data/laliga_data.js']) cpSync(join(root, f), join(box, f));
const games = [['ATM', 'VAL'], ['RAY', 'GET'], ['ESP', 'BAR'], ['LEV', 'RSO']];
writeFileSync(join(box, 'data', 'laliga_fixtures.js'), `const LALIGA_FIXTURES = ${JSON.stringify(games.map(([h, a], i) => (
  { id: i + 1, d: new Date(Date.now() + 1728e5).toISOString(), r: 18, h, a, ref: null, st: 'NS' })))};\n`);

/* FAIL is "METHOD table": that request answers 503 and changes nothing. */
writeFileSync(join(box, 'net.mjs'), `
import { readFileSync, writeFileSync } from 'node:fs';
const F = process.env.BOX_DB, db = JSON.parse(readFileSync(F, 'utf8'));
globalThis.fetch = async (url, o = {}) => {
  const u = new URL(url), name = u.pathname.split('/').pop(), method = o.method || 'GET', t = db[name];
  if (u.hostname !== 'record.test') throw new Error('unexpected host ' + u.hostname);
  if (process.env.FAIL === method + ' ' + name) return { ok: false, status: 503, json: async () => ({ message: 'unavailable' }), text: async () => 'unavailable' };
  let hits = t;
  if (method === 'POST') {
    db.posts.push(name);
    const keys = u.searchParams.get('on_conflict').split(',');
    for (const r of JSON.parse(o.body)) {
      const i = t.findIndex((x) => keys.every((k) => x[k] === r[k]));
      if (i < 0) t.push(r); else if (!/ignore-duplicates/.test(o.headers.Prefer)) t[i] = { ...t[i], ...r };
    }
  } else {
    for (const [k, v] of u.searchParams) {
      if (v.startsWith('eq.')) hits = hits.filter((r) => String(r[k]) === v.slice(3));
      if (v.startsWith('in.')) hits = hits.filter((r) => v.includes('"' + r[k] + '"'));
      if (v === 'is.null') hits = hits.filter((r) => r[k] == null);
    }
    if (method === 'PATCH') for (const r of hits) Object.assign(r, JSON.parse(o.body));
  }
  writeFileSync(F, JSON.stringify(db));
  return { ok: true, status: 200, json: async () => hits, text: async () => '' };
};
`);
const DB = join(box, 'db.json');
const set = (d) => writeFileSync(DB, JSON.stringify({ plb_accas: [], plb_acca_legs: [], plb_card_predictions: [], plb_match_predictions: [], posts: [], ...d }));
const db = () => JSON.parse(readFileSync(DB, 'utf8'));
const run = (cmd, FAIL = '') => {
  const r = spawnSync(process.execPath, ['--import', join(box, 'net.mjs'), join(box, 'scripts', 'accas.mjs'), cmd], {
    encoding: 'utf8', env: { PATH: process.env.PATH, BOX_DB: DB, FAIL, SUPABASE_URL: 'https://record.test', SUPABASE_SERVICE_ROLE_KEY: 'x', API_FOOTBALL_KEY: 'x' } });
  return { code: r.status, out: r.stdout + r.stderr };
};
const build = (FAIL) => run('build', FAIL);
const ID = 'LL:2026-27:18';
/* What was advised, settled since, and nothing like what would be built now. */
const LOGGED = { plb_accas: [{ id: ID, status: 'lost', priced_odds: 99 }], plb_acca_legs: [1, 2, 3].map((leg) => ({ acca_id: ID, leg, player: 'Someone Else', carded: false })) };
let n = 0;
const t = (name, fn) => { fn(); n++; console.log(`  ok - ${name}`); };

t('a new acca is logged with its legs, once', () => {
  set({}); assert.equal(build().code, 0);
  const was = db(); assert.equal(was.plb_accas.length, 1); assert.equal(was.plb_acca_legs.length, 3);
  const r = build(); assert.equal(r.code, 0); assert.ok(!/::error::/.test(r.out)); assert.deepEqual(db(), was);
});
t('an acca already logged is left exactly as it is', () => {
  set(LOGGED); assert.equal(build().code, 0);
  assert.deepEqual(db().plb_accas, LOGGED.plb_accas); assert.deepEqual(db().plb_acca_legs, LOGGED.plb_acca_legs);
});
t('a failed read stops the run before anything is written', () => {
  set(LOGGED); const r = build('GET plb_accas');
  assert.notEqual(r.code, 0, 'the run carried on'); assert.match(r.out, /plb_accas: could not read \(503\)/);
  assert.deepEqual(db().posts, []); assert.deepEqual(db().plb_accas, LOGGED.plb_accas); assert.deepEqual(db().plb_acca_legs, LOGGED.plb_acca_legs);
  set({ plb_accas: [{ id: 'LL:2026-27:17', status: 'open' }] });
  assert.notEqual(build('GET plb_acca_legs').code, 0); assert.deepEqual(db().posts, []);
});
t('the insert itself never replaces a row', () => {
  assert.ok(!/merge-duplicates/.test(readFileSync(join(root, 'scripts/accas.mjs'), 'utf8')), 'something in accas.mjs merges into rows already there');
  /* Legs already there without their acca, so the job does write. */
  set({ plb_acca_legs: LOGGED.plb_acca_legs }); assert.equal(build().code, 0);
  assert.deepEqual(db().posts, ['plb_accas', 'plb_acca_legs']); assert.deepEqual(db().plb_acca_legs, LOGGED.plb_acca_legs);
});
t('an acca whose legs failed to write is named by the next run, and not filled in', () => {
  set({}); const r = build('POST plb_acca_legs');
  assert.notEqual(r.code, 0, 'the failure was silent');
  assert.equal(db().plb_accas.length, 1); assert.equal(db().plb_acca_legs.length, 0);
  const next = build();
  assert.equal(next.code, 0, 'the forecasts later in the run would be lost');
  assert.match(next.out, new RegExp(`::error::${ID} is logged with no legs`));
  assert.equal(db().plb_acca_legs.length, 0);
});
t('an acca is only a win when every leg it was logged with is there and booked', () => {
  const acca = (id) => ({ id, legs: 3, stake: 0.5, priced_odds: 30, status: 'open' });
  const legs = (id, carded) => carded.map((c, i) => ({ acca_id: id, leg: i + 1, player: 'Someone', fixture_id: 9, carded: c }));
  set({ plb_accas: [...['none', 'two', 'won', 'lost', 'wait'].map(acca), { ...acca('blank'), legs: null }],
    plb_acca_legs: [...legs('two', [true, true]), ...legs('won', [true, true, true]), ...legs('lost', [true, false]), ...legs('wait', [true, true, null])] });
  const r = run('settle'); assert.equal(r.code, 0, r.out);
  assert.deepEqual(Object.fromEntries(db().plb_accas.map((a) => [a.id, a.status])),
    { none: 'open', two: 'open', won: 'won', lost: 'lost', wait: 'open', blank: 'open' });
  assert.match(r.out, /::error::none .*0 of its 3 legs/);
});
console.log(`${n} checks: a logged acca is never overwritten, and a half-written one is named`);
