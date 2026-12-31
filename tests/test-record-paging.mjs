// The graded record must read every row, not the first 1,000.
// Supabase's PostgREST answers at most 1,000 rows per request whatever
// `limit` asks for, so a single fetch silently truncates the record.
// Run with: node tests/test-record-paging.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let passed = 0;
async function t(name, fn) { await fn(); passed++; console.log('  ok - ' + name); }

/* A fake PostgREST: honours the Range header, and never returns more than
   `cap` rows in one response, as the real server does. */
function fakeServer(total, cap, make) {
  const seen = [];
  const fetch = async (url, opts = {}) => {
    const range = (opts.headers && (opts.headers.Range || opts.headers.range)) || null;
    let from = 0, to = total - 1;
    if (range) { const m = /^(\d+)-(\d+)$/.exec(range); from = +m[1]; to = +m[2]; }
    const end = Math.min(to, from + cap - 1, total - 1);
    const rows = [];
    for (let i = from; i <= end; i++) rows.push(make(i));
    seen.push({ url: String(url), range });
    return { ok: true, status: 206, json: async () => rows };
  };
  return { fetch, seen };
}

console.log('rest');
const { fetchAllRows } = require('../netlify/lib/rest.js');
const { currentVersion, onCurrentModel, LEAGUES } = require('../netlify/lib/versions.js');

await t('fetchAllRows reads past the 1,000-row cap', async () => {
  const s = fakeServer(2500, 1000, (i) => ({ i }));
  const rows = await fetchAllRows('https://x/rest/v1/t?select=*', {}, { fetchImpl: s.fetch });
  assert.equal(rows.length, 2500);
  assert.equal(rows[2499].i, 2499);
  assert.equal(s.seen.length, 3);
});
await t('fetchAllRows stops at max', async () => {
  const s = fakeServer(5000, 1000, (i) => ({ i }));
  const rows = await fetchAllRows('https://x/t', {}, { fetchImpl: s.fetch, max: 1500 });
  assert.equal(rows.length, 1500);
});
await t('fetchAllRows on a failed page throws', async () => {
  await assert.rejects(() => fetchAllRows('https://x/t', {}, { fetchImpl: async () => ({ ok: false, status: 500 }) }));
});

console.log('model-calibration');
await t('the player record counts every graded forecast', async () => {
  const s = fakeServer(2600, 1000, (i) => ({
    season: '2026-27', league: LEAGUES[i % 4], md: 1 + (i % 10),
    prob: 0.2, carded: i % 5 === 0, model_version: currentVersion(LEAGUES[i % 4]), logged_at: '2026-12-01T00:00:00Z',
  }));
  const real = globalThis.fetch;
  process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'test-key';
  globalThis.fetch = s.fetch;
  try {
    delete require.cache[require.resolve('../netlify/functions/model-calibration.js')];
    const mod = require('../netlify/functions/model-calibration.js');
    const d = JSON.parse((await mod.handler({ queryStringParameters: {} })).body);
    assert.equal(d.n, 2600);
  } finally { globalThis.fetch = real; }
});

console.log('versions');
await t('the current version is the one the logger stamps', async () => {
  const A = await import('../scripts/accas.mjs');
  assert.deepEqual([...LEAGUES].sort(), A.LEAGUES.map((l) => l.code).sort());
  for (const code of LEAGUES) assert.equal(currentVersion(code), A.modelVersion(code), code);
});

/* Made-up versions: the Premier League is priced on v2 and the rest on v1. */
const now = (code) => (code === 'PL' ? 'v2' : 'v1');
const some = (n, league, version, over = {}) => Array.from({ length: n }, () => ({ season: '2030-31', league, model_version: version, ...over }));
const MIX = [...some(4, 'PL', 'v2'), ...some(5, 'EFLC', 'v1'), ...some(7, 'PL', 'v1'), ...some(6, 'LL', 'v0'),
  ...some(1, 'EFLC', null), ...some(2, 'EFLC', 'v1', { season: '2029-30' })];
await t('each league is counted on its own current version', async () => {
  const { season, rows, about } = onCurrentModel(MIX, null, now);
  assert.equal(season, '2030-31');
  assert.deepEqual([rows.filter((r) => r.league === 'PL').length, rows.filter((r) => r.league === 'EFLC').length, rows.length], [4, 5, 9]);
  assert.deepEqual(about, { modelVersion: null, mixedVersions: true,
    modelVersions: { PL: 'v2', EFLC: 'v1', LL: 'v1', SA: 'v1' }, superseded: { v1: 7, v0: 6, unversioned: 1 } });
});
await t('a retired version is not called current because it was graded last', async () => {
  /* La Liga's only graded rows, and the newest of all, are on a retired one. */
  const { rows, about } = onCurrentModel([...some(6, 'LL', 'v0'), ...some(4, 'PL', 'v2')], null, now);
  assert.deepEqual([rows.length, about.modelVersion, about.mixedVersions, about.superseded], [4, 'v2', false, { v0: 6 }]);
});
await t('one league is one version, and one with nothing graded names none', async () => {
  for (const [league, n, version] of [['PL', 4, 'v2'], ['EFLC', 5, 'v1'], ['LL', 0, null], ['SA', 0, null]]) {
    const { rows, about } = onCurrentModel(MIX, league, now);
    assert.deepEqual([rows.length, about.modelVersion, about.mixedVersions], [n, version, false], league);
  }
});

/* Both answers, over made-up rows on the real current versions. */
async function answer(name, rows, league) {
  const real = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => rows });
  try {
    const { handler } = require(`../netlify/functions/${name}.js`);
    return JSON.parse((await handler({ queryStringParameters: league ? { league } : {} })).body);
  } finally { globalThis.fetch = real; }
}
const honest = (d, codes) => {
  const used = [...new Set(codes.map(currentVersion))];
  assert.deepEqual([d.mixedVersions, d.modelVersion], [used.length > 1, used.length === 1 ? used[0] : null]);
  assert.deepEqual(d.modelVersions, Object.fromEntries(LEAGUES.map((c) => [c, currentVersion(c)])));
};

console.log('model-calibration, by league');
const picks = (n, league, md, carded, over = {}) => Array.from({ length: n }, (_, i) => (
  { season: '2030-31', league, md, prob: 0.2 + i / 1000, carded: carded(i), model_version: currentVersion(league), ...over }));
/* Three leagues share round 18. Fifteen each is under twenty for a league and
   over it together. */
const SHARED = [...picks(25, 'PL', 18, (i) => i >= 20), ...picks(15, 'EFLC', 18, (i) => i < 3), ...picks(15, 'SA', 18, () => false),
  ...picks(22, 'EFLC', 19, () => true), ...picks(30, 'LL', 18, () => true, { model_version: 'retired' })];
await t('the total is the sum of the leagues, whatever round numbers they share', async () => {
  const d = await answer('model-calibration', SHARED);
  assert.deepEqual(Object.fromEntries(Object.entries(d.byLeague).map(([k, x]) => [k, [x.n, x.topHits, x.topTot, x.mds]])),
    { PL: [25, 5, 20, 1], EFLC: [37, 23, 35, 2], SA: [15, 0, 15, 1] });
  assert.deepEqual([d.n, d.topHits, d.topTot, d.mds, d.gws], [77, 28, 70, 4, 4]);
  assert.deepEqual(d.superseded, { retired: 30 });
  honest(d, ['PL', 'EFLC', 'SA']);
});
await t('one league reads the same alone as in the total', async () => {
  const all = await answer('model-calibration', SHARED);
  for (const code of ['PL', 'EFLC', 'SA']) {
    const d = await answer('model-calibration', SHARED, code);
    for (const k of Object.keys(all.byLeague[code])) assert.deepEqual(d[k], all.byLeague[code][k], `${code} ${k}`);
    honest(d, [code]);
  }
  const none = await answer('model-calibration', SHARED, 'LL');
  assert.deepEqual([none.n, none.superseded], [0, { retired: 30 }]);
  honest(none, []);
});

await t('each round says what its top 20 was drawn from', async () => {
  /* The method changes partway through round 17: twenty-five players were
     already logged, and only four added later carry the new version. */
  const rows = [...picks(4, 'PL', 17, () => true), ...picks(25, 'PL', 17, () => false, { model_version: 'retired', prob: 0.6 }),
    ...picks(30, 'PL', 18, (i) => i >= 20), ...picks(3, 'EFLC', 17, () => false),
    ...picks(9, 'PL', 18, () => true, { season: '2029-30', model_version: 'retired' })];
  const PL = [{ league: 'PL', md: 17, n: 4, older: 25, topHits: 4, topTot: 4 }, { league: 'PL', md: 18, n: 30, older: 0, topHits: 10, topTot: 20 }];
  const EFLC = [{ league: 'EFLC', md: 17, n: 3, older: 0, topHits: 0, topTot: 3 }];
  const d = await answer('model-calibration', rows);
  assert.deepEqual(d.rounds, [...PL, ...EFLC]);
  assert.deepEqual([d.topHits, d.topTot, d.mds], [14, 27, 3]);
  const one = await answer('model-calibration', rows, 'PL');
  assert.deepEqual(one.rounds, PL);
});
await t('when every league has just changed, the counts are left out and still said', async () => {
  const d = await answer('model-calibration', LEAGUES.flatMap((l) => picks(5, l, 18, () => true, { model_version: 'retired' })));
  assert.deepEqual([d.configured, d.n, d.byLeague, d.rounds, d.superseded], [true, 0, {}, [], { retired: 20 }]);
  honest(d, []);
});
await t('a league we do not cover is not called an older version', async () => {
  const d = await answer('model-calibration', [...picks(2, 'PL', 1, () => true), ...picks(3, 'XX', 1, () => true, { model_version: currentVersion('PL') })]);
  assert.deepEqual([d.n, d.superseded], [2, {}]);
});

console.log('match-record');
await t('the match record counts every graded fixture', async () => {
  const s = fakeServer(1800, 1000, (i) => ({
    season: '2026-27', league: 'PL', matchday: 1 + (i % 38), kickoff: '2026-12-01T00:00:00Z',
    home: 'A', away: 'B', exp_cards: 4, p_over_3_5: 0.5, p_over_4_5: 0.3, exp_points: 45,
    points_total: 40, cards_total: 4, referee: null, ref_carded: false, ref_factor: 1, derby: false, model_version: currentVersion('PL'),
  }));
  const real = globalThis.fetch;
  globalThis.fetch = s.fetch;
  try {
    delete require.cache[require.resolve('../netlify/functions/match-record.js')];
    const mod = require('../netlify/functions/match-record.js');
    const d = JSON.parse((await mod.handler({ queryStringParameters: {} })).body);
    assert.equal(d.overall.n, 1800);
  } finally { globalThis.fetch = real; }
});

await t('the match record never pools two models', async () => {
  const mk = (i, v, cards) => ({ season: '2026-27', league: 'PL', matchday: 1, kickoff: `2026-12-${String(30 - (i % 20)).padStart(2, '0')}T15:00:00Z`,
    home: 'A', away: 'B', exp_cards: 4, p_over_3_5: 0.5, p_over_4_5: 0.3, exp_points: 45, points_total: 40,
    cards_total: cards, referee: null, ref_carded: true, ref_factor: 1, derby: false, model_version: v });
  const rows = [mk(0, currentVersion('PL'), 5), mk(1, currentVersion('PL'), 5),
    ...Array.from({ length: 30 }, (_, i) => mk(i + 2, 'desk-hazard/k6', 3))];
  const real = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => rows });
  try {
    delete require.cache[require.resolve('../netlify/functions/match-record.js')];
    const mod = require('../netlify/functions/match-record.js');
    const d = JSON.parse((await mod.handler({ queryStringParameters: {} })).body);
    assert.equal(d.modelVersion, currentVersion('PL'));
    assert.equal(d.overall.n, 2);
    assert.equal(d.overall.actual, 5);
    assert.equal(d.superseded['desk-hazard/k6'], 30);
  } finally { globalThis.fetch = real; }
});

await t('the match record counts each league on its own current model', async () => {
  const match = (league, cards, version = currentVersion(league)) => ({ season: '2030-31', league, matchday: 18, kickoff: '2030-12-26T15:00:00Z',
    home: 'A', away: 'B', exp_cards: 4, p_over_3_5: 0.5, p_over_4_5: 0.3, exp_points: 45, points_total: 40,
    cards_total: cards, referee: null, ref_carded: true, ref_factor: 1, derby: false, model_version: version });
  const rows = [match('PL', 5), match('PL', 3), match('EFLC', 6), match('LL', 9, 'retired'), match('PL', 9, 'retired')];
  const d = await answer('match-record', rows);
  assert.deepEqual([d.overall.n, d.byLeague.PL.n, d.byLeague.EFLC.n, d.byLeague.LL, d.matches.length], [3, 2, 1, undefined, 3]);
  assert.ok(d.matches.every((m) => m.actual !== 9), 'a retired forecast is listed');
  assert.deepEqual(d.superseded, { retired: 2 });
  honest(d, ['PL', 'EFLC']);
  const one = await answer('match-record', rows, 'EFLC');
  assert.deepEqual(one.byLeague, d.byLeague, 'asked for one league, the others look as if nothing is graded');
  assert.deepEqual([one.overall.n, one.overall.actual], [1, 6]);
  honest(one, ['EFLC']);
  const none = await answer('match-record', rows, 'LL');
  assert.deepEqual([none.n, none.superseded, none.matches, none.byLeague], [0, { retired: 2 }, [], d.byLeague]);
  honest(none, []);
  /* Every league changed at once: read, and nothing to list. */
  const all = await answer('match-record', LEAGUES.map((l) => match(l, 4, 'retired')));
  assert.deepEqual([all.configured, all.n, all.matches, all.superseded], [true, 0, [], { retired: 4 }]);
  assert.deepEqual((await answer('match-record', [])).matches, [], 'nothing graded at all reads as a failure');
});

console.log(`\n${passed} tests passed`);
