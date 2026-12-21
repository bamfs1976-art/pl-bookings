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
    season: '2026-27', league: ['PL', 'EFLC', 'LL', 'SA'][i % 4], md: 1 + (i % 10),
    prob: 0.2, carded: i % 5 === 0, model_version: 'desk-hazard/k6', logged_at: '2026-12-01T00:00:00Z',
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

console.log('match-record');
await t('the match record counts every graded fixture', async () => {
  const s = fakeServer(1800, 1000, (i) => ({
    season: '2026-27', league: 'PL', matchday: 1 + (i % 38), kickoff: '2026-12-01T00:00:00Z',
    home: 'A', away: 'B', exp_cards: 4, p_over_3_5: 0.5, p_over_4_5: 0.3, exp_points: 45,
    points_total: 40, cards_total: 4, referee: null, ref_carded: false, ref_factor: 1, derby: false, model_version: 'm',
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
  const rows = [mk(0, 'desk-full90/k20', 5), mk(1, 'desk-full90/k20', 5),
    ...Array.from({ length: 30 }, (_, i) => mk(i + 2, 'desk-hazard/k6', 3))];
  const real = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => rows });
  try {
    delete require.cache[require.resolve('../netlify/functions/match-record.js')];
    const mod = require('../netlify/functions/match-record.js');
    const d = JSON.parse((await mod.handler({ queryStringParameters: {} })).body);
    assert.equal(d.modelVersion, 'desk-full90/k20');
    assert.equal(d.overall.n, 2);
    assert.equal(d.overall.actual, 5);
    assert.equal(d.superseded['desk-hazard/k6'], 30);
  } finally { globalThis.fetch = real; }
});

console.log(`\n${passed} tests passed`);
