// Tests for the MCP connector (netlify/lib/mcp.js, netlify/lib/desk.mjs,
// netlify/lib/record.mjs, netlify/functions/mcp.mjs) — run with:
//   node tests/test-mcp.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

let passed = 0;
async function t(name, fn) {
  await fn();
  passed++;
  console.log('  ok - ' + name);
}

/* ---- protocol ---- */
console.log('protocol');
const P = require('../netlify/lib/mcp.js');
const SERVER = { name: 'test', title: 'Test', version: '0', instructions: 'x' };
const TOOLS = [{ name: 'echo', description: 'e', inputSchema: { type: 'object' }, run: (a) => ({ a }) }];
const call = (msg) => P.handleBody(JSON.stringify(msg), SERVER, TOOLS);

await t('protocol: initialize echoes a supported version', async () => {
  const r = await call({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } });
  assert.equal(r.status, 200);
  assert.equal(r.body.result.protocolVersion, '2025-03-26');
});
await t('protocol: unknown method is -32601', async () => {
  const r = await call({ jsonrpc: '2.0', id: 2, method: 'nope' });
  assert.equal(r.body.error.code, -32601);
});
await t('protocol: invalid JSON is -32700, never 500', async () => {
  const r = await P.handleBody('{not json', SERVER, TOOLS);
  assert.ok(r.status === 200 || r.status === 400);
  assert.equal(r.body.error.code, -32700);
});
await t('protocol: tools/list returns the tools passed in', async () => {
  const r = await call({ jsonrpc: '2.0', id: 3, method: 'tools/list' });
  assert.deepEqual(r.body.result.tools.map((x) => x.name), ['echo']);
});

/* ---- pricing adapter ---- */
console.log('desk');
const D = await import('../netlify/lib/desk.mjs');
const A = await import('../scripts/accas.mjs');

await t('desk: leagueCode maps "la liga" to LL and "xyz" to null', () => {
  assert.equal(D.leagueCode('la liga'), 'LL');
  assert.equal(D.leagueCode('Premier League'), 'PL');
  assert.equal(D.leagueCode('SA'), 'SA');
  assert.equal(D.leagueCode('xyz'), null);
});
await t('desk: pickRound skips a straggler round', () => {
  const fx = [];
  for (let i = 0; i < 9; i++) fx.push({ r: 16, st: 'FT' });
  fx.push({ r: 16, st: 'NS' });
  for (let i = 0; i < 10; i++) fx.push({ r: 17, st: 'NS' });
  assert.equal(D.pickRound(fx), 17);
  assert.equal(D.pickRound([{ r: 3, st: 'NS' }, { r: 3 }]), 3);
  assert.equal(D.pickRound([{ r: 3, st: 'FT' }]), null);
});
for (const code of ['PL', 'EFLC', 'LL', 'SA']) {
  await t(`desk: roundPicks ${code} never returns a finished fixture`, () => {
    const r = D.roundPicks(code);
    assert.ok(r.picks.length > 0, 'no picks');
    const fx = D._fixtures(code);
    for (const p of r.picks) {
      const f = fx.find((x) => x.id === p.fixture_id);
      assert.ok(f && (!f.st || f.st === 'NS'), `${p.player} is in a started fixture`);
      assert.equal(f.r, r.matchday);
    }
  });
}
await t('desk: roundPicks probs equal sideTop for the same inputs', () => {
  const r = D.roundPicks('LL', { limit: 3 });
  const p = r.picks[0];
  const again = D._sidePrice('LL', p.fixture_id, p.club);
  const hit = again.find((c) => c.p.n === p.player);
  assert.ok(hit, 'player not in sideTop');
  assert.equal(Math.round(hit.prob * 1e4) / 1e4, p.prob);
});
await t('desk: priced_odds < fair_odds for every pick', () => {
  for (const p of D.roundPicks('PL').picks) assert.ok(p.priced_odds < p.fair_odds);
});
await t('desk: playerCheck finds an accented name without accents', () => {
  const r = D.playerCheck('alvaro mantilla');
  assert.equal(r.player, 'Álvaro Mantilla');
  assert.ok(r.prob > 0 && r.prob < 1);
  assert.ok('ref_factor' in r.inputs && 'y90_shrunk' in r.inputs);
});
await t('desk: playerCheck on a common name returns a list to choose from', () => {
  const r = D.playerCheck('Silva');
  assert.ok(Array.isArray(r.matches) && r.matches.length > 1);
});
await t('desk: playerCheck uses his next game even when it is a straggler', () => {
  const open = D._fixtures('PL').filter((f) => !f.st || f.st === 'NS').sort((a, b) => String(a.d).localeCompare(String(b.d)));
  const fx = open.find((f) => f.r < D.pickRound(D._fixtures('PL')));
  if (!fx) { console.log('    (no straggler in today\'s data; skipped)'); return; }
  const names = D._players('PL').filter((p) => p.c === fx.h && p.min > 0).map((p) => p.n);
  const name = names.find((n) => !Array.isArray(D.playerCheck(n, 'PL').matches));
  const r = D.playerCheck(name, 'PL');
  assert.equal(r.fixture_id, fx.id);
});
await t('desk: fixtureBoard accepts a club name', () => {
  const r = D.fixtureBoard('Man Utd');
  assert.ok(r.home === 'MUN' || r.away === 'MUN');
  assert.ok(r.p_over_3_5 > 0 && r.p_over_3_5 < 1);
  assert.equal(r.top_home.length, 3);
});
await t('desk: refereeCheck on an unknown official is factor 1, not carded', () => {
  const r = D.refereeCheck('Nobody Atall', 'PL');
  assert.equal(r.ref_carded, false);
  assert.equal(r.factor, 1);
});
await t('desk: refereeCheck on a known official returns his record', () => {
  const r = D.refereeCheck('Attwell');
  assert.equal(r.referee, 'Stuart Attwell');
  assert.equal(r.ref_carded, true);
  assert.ok(r.factor > 0);
});

/* ---- record and accas ---- */
console.log('record');
const R = await import('../netlify/lib/record.mjs');

await t('record: no service key gives a clear failure message', async () => {
  const saved = process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  try {
    await assert.rejects(() => R.record({}), /not configured/i);
  } finally { if (saved !== undefined) process.env.SUPABASE_SERVICE_ROLE_KEY = saved; }
});
await t('record: accas filtered by league, legs attached, newest first', async () => {
  const seen = [];
  const stub = async (url) => {
    seen.push(String(url));
    const body = String(url).includes('plb_acca_legs')
      ? [{ acca_id: 'LL:1', leg: 1, player: 'A', club: 'RAC', prob: 0.3, fair_odds: 3.33, priced_odds: 3.13, carded: true }]
      : [{ id: 'LL:1', league: 'LL', matchday: 17, kickoff_first: '2026-12-21', legs: 3, stake: 0.5, fair_odds: 29.45, priced_odds: 24.46, status: 'open', returns: null }];
    return { ok: true, json: async () => body };
  };
  const r = await R.accasFor('LL', stub);
  assert.equal(r.accas.length, 1);
  assert.equal(r.accas[0].legs.length, 1);
  assert.equal(r.accas[0].legs[0].booked, true);
  assert.ok(seen[0].includes('league=eq.LL'));
  assert.ok(seen[0].includes('order=kickoff_first.desc'));
});
await t('record: unknown league is refused before any fetch', async () => {
  let called = false;
  await assert.rejects(() => R.accasFor('Bundesliga', async () => { called = true; }), /Unknown league/);
  assert.equal(called, false);
});

console.log(`\n${passed} tests passed`);
