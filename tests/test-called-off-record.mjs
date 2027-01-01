// The public record and matches that will not be played.
//
// scripts/accas.mjs writes the accas and forecasts the desk is graded on. This
// runs its real commands in a temporary copy of the repository, against a
// record kept in memory, so nothing outside the test is read or written.
import { mkdtempSync, mkdirSync, cpSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { CALLED_OFF } = createRequire(import.meta.url)('../assets/accas.js');
const box = mkdtempSync(join(tmpdir(), 'called-off-'));
process.on('exit', () => rmSync(box, { recursive: true, force: true }));
for (const d of ['scripts', 'assets', 'data']) mkdirSync(join(box, d));
for (const f of ['scripts/accas.mjs', 'assets/core.js', 'assets/accas.js', 'assets/plmodel.js', 'assets/pricing.js']) cpSync(join(root, f), join(box, f));

/* Stands in for the database and for the results feed. Conflicts are settled
   as PostgREST does: ignore-duplicates keeps the old row, merge replaces it. */
writeFileSync(join(box, 'net.mjs'), `
import { readFileSync, writeFileSync } from 'node:fs';
const F = process.env.BOX_DB, db = JSON.parse(readFileSync(F, 'utf8'));
const ok = (x) => ({ ok: true, status: 200, json: async () => x, text: async () => '' });
globalThis.fetch = async (url, o = {}) => {
  const u = new URL(url);
  if (u.hostname === 'v3.football.api-sports.io') return ok({ response: [db.results[u.searchParams.get('id')]].filter(Boolean) });
  if (u.hostname !== 'record.test') throw new Error('unexpected host ' + u.hostname);
  const t = db[u.pathname.split('/').pop()], body = o.body && JSON.parse(o.body);
  if (o.method === 'POST') {
    const keys = u.searchParams.get('on_conflict').split(',');
    for (const r of body) {
      const i = t.findIndex((x) => keys.every((k) => String(x[k]) === String(r[k])));
      if (i < 0) t.push(r); else if (/merge/.test(o.headers.Prefer)) t[i] = { ...t[i], ...r };
    }
  }
  const hits = t.filter((r) => [...u.searchParams].every(([k, v]) => {
    if (['select', 'limit', 'on_conflict'].includes(k)) return true;
    const [op, x] = [v.slice(0, v.indexOf('.')), v.slice(v.indexOf('.') + 1)], y = r[k] ?? null;
    if (op === 'is') return y === null;
    if (op === 'eq') return String(y) === x;
    if (op === 'lt') return y !== null && new Date(y) < new Date(x);
    if (op === 'in') return x.includes('"' + y + '"');
    throw new Error('filter ' + v);
  }));
  if (o.method === 'PATCH') hits.forEach((r) => Object.assign(r, body));
  if (o.method) writeFileSync(F, JSON.stringify(db));
  return ok(hits);
};
`);
const DB = join(box, 'db.json');
const TABLES = { plb_accas: [], plb_acca_legs: [], plb_card_predictions: [], plb_match_predictions: [], results: {} };
const reset = () => writeFileSync(DB, JSON.stringify(TABLES));
const db = () => JSON.parse(readFileSync(DB, 'utf8'));
const run = (cmd) => {
  const r = spawnSync(process.execPath, ['--import', join(box, 'net.mjs'), join(box, 'scripts', 'accas.mjs'), cmd], {
    encoding: 'utf8', env: { PATH: process.env.PATH, BOX_DB: DB, SUPABASE_URL: 'https://record.test', SUPABASE_SERVICE_ROLE_KEY: 'x', API_FOOTBALL_KEY: 'x' }
  });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
};
const logAll = () => ['build', 'predict', 'match-predict'].forEach(run);
/* Kick-off is hours from now: match forecasts wait for the referee until six
   hours before, and these matches have none. */
const at = (h) => new Date(Date.now() + h * 36e5).toISOString();
/* Made-up clubs and squads, so a transfer or a relegation cannot break this.
   Each side has one player well clear of the rest, and no two are level. */
const LL = [[1, 'LA', 'LB'], [2, 'LC', 'LD'], [3, 'LE', 'LF'], [4, 'LG', 'LH']];
const SA = [[11, 'TA', 'TB'], [12, 'TC', 'TD'], [13, 'TE', 'TF'], [14, 'TG', 'TH']];
for (const [file, konst, list] of [['laliga', 'LALIGA_PLAYERS', LL], ['seriea', 'SERIEA_PLAYERS', SA]]) {
  const players = list.flatMap(([, h, a]) => [h, a]).flatMap((c, k) => Array.from({ length: 14 }, (_, i) => {
    const min = 1200 - 20 * i, yc = i ? 1 + (i % 3) : 5 + k;
    return { c, n: `${c} Player ${String.fromCharCode(65 + i)}`, p: ['DF', 'MF', 'FW'][i % 3], min, yc, rc: 0, y: +(yc / (min / 90)).toFixed(3), f: 1.2 };
  }));
  const refs = [{ n: 'Made Up Referee', matches: 10, ypg: 4, red: 0.1, pen: null, fpg: 24, cpf: 0.17 }];
  writeFileSync(join(box, 'data', `${file}_data.js`), `const ${konst} = ${JSON.stringify(players)};\nconst REFS = ${JSON.stringify(refs)};\n`);
}
/* `over` changes one match, by id; everything else is not started. */
function fixtures(over = {}, h = 3) {
  for (const [file, konst, list] of [['laliga', 'LALIGA_FIXTURES', LL], ['seriea', 'SERIEA_FIXTURES', SA]]) {
    const rows = list.map(([id, home, away]) => ({ id, d: at(h), r: 18, h: home, a: away, ref: null, st: 'NS', ...over[id] }));
    writeFileSync(join(box, 'data', `${file}_fixtures.js`), `const ${konst} = ${JSON.stringify(rows)};\n`);
  }
}
const idsIn = (d) => ({
  legs: new Set(d.plb_acca_legs.map((r) => r.fixture_id)), players: new Set(d.plb_card_predictions.map((r) => r.fixture_id)),
  matches: new Set(d.plb_match_predictions.map((r) => r.fixture_id))
});
let n = 0;
const t = (name, fn) => { reset(); fn(); n++; console.log(`  ok - ${name}`); };

/* The likeliest leg of each division, so the called-off match is one the acca
   would certainly take. */
reset(); fixtures(); logAll();
const first = db(), top = (lg) => first.plb_acca_legs.find((l) => l.acca_id.startsWith(`${lg}:`) && l.leg === 1).fixture_id;
const OFF_LL = top('LL'), OFF_SA = top('SA');
assert.equal(first.plb_match_predictions.length, 8, 'with nothing called off every match is logged');
assert.ok(first.plb_accas.some((a) => a.league === 'ALL'), 'the cross-league acca is built');

for (const st of CALLED_OFF) t(`${st}: no new leg and no new forecast`, () => {
  fixtures({ [OFF_LL]: { st }, [OFF_SA]: { st } }); logAll();
  const d = db(), seen = idsIn(d);
  for (const [what, ids] of Object.entries(seen)) for (const id of [OFF_LL, OFF_SA]) assert.ok(!ids.has(id), `${st} match ${id} is logged in ${what}`);
  assert.equal(d.plb_match_predictions.length, 6); assert.equal(seen.players.size, 6);
  for (const a of ['LL', 'SA', 'ALL']) assert.equal(d.plb_acca_legs.filter((l) => l.acca_id.startsWith(`${a}:`)).length, 3, `the ${a} acca is short`);
});

t('a match postponed after it was logged keeps every row as it was', () => {
  fixtures(); logAll(); const was = db();
  fixtures({ [OFF_LL]: { st: 'PST' }, [OFF_SA]: { st: 'PST' } }); logAll();
  assert.deepEqual(db(), was);
});

t('a postponed match is logged once it has a new date', () => {
  fixtures({ [OFF_LL]: { st: 'PST' } }); logAll();
  assert.ok(!idsIn(db()).matches.has(OFF_LL));
  const was = db(), d = at(5);
  fixtures({ [OFF_LL]: { st: 'NS', d } }); logAll();
  const now = db(), row = now.plb_match_predictions.find((r) => r.fixture_id === OFF_LL);
  assert.equal(row && row.kickoff, d, 'the match forecast is missing, or has the old date');
  assert.ok(now.plb_card_predictions.some((r) => r.fixture_id === OFF_LL && r.kickoff === d), 'no player forecast');
  assert.deepEqual(now.plb_match_predictions.slice(0, was.plb_match_predictions.length), was.plb_match_predictions);
  assert.deepEqual(now.plb_accas, was.plb_accas, 'the acca already logged was rewritten');
});

t('and can be a leg, when no acca has been logged for its round', () => {
  fixtures({ [OFF_LL]: { st: 'NS', d: at(5) } }); logAll();
  assert.ok(db().plb_acca_legs.some((l) => l.acca_id.startsWith('LL:') && l.fixture_id === OFF_LL));
});

/* The connector's function carries a named list of files. One this script needs
   and the list lacks is a function that fails on its first call. */
{
  const need = [...readFileSync(join(root, 'scripts/accas.mjs'), 'utf8').matchAll(/require\(join\(root, 'assets', '([\w.]+)'\)\)/g)].map((m) => `assets/${m[1]}`);
  const list = /\[functions\."mcp"\][\s\S]*?included_files = \[([\s\S]*?)\]/.exec(readFileSync(join(root, 'netlify.toml'), 'utf8'))[1];
  assert.ok(need.includes('assets/core.js'));
  for (const f of need) assert.ok(list.includes(`"${f}"`), `netlify.toml does not send ${f} with the MCP function`);
}
console.log(`${n} checks: called-off matches stay out of new rows, and logged rows stay put`);
