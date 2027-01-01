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
const { currentVersion } = require('../netlify/lib/versions.js');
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

/* For tests that name a real player and are not about fitness: without this
   they would go red on the day he is injured, with nothing wrong in the code. */
function everyoneFit(code, fn) {
  const inj = D._injuries(code), saved = inj.slice();
  inj.length = 0;
  try { return fn(); } finally { inj.push(...saved); }
}
await t('accas: finds the repository root from a nested folder (bundled into a function)', () => {
  const { join, dirname } = require('node:path');
  const here = dirname(new URL(import.meta.url).pathname);
  const root = join(here, '..');
  assert.equal(A.findRoot(join(root, 'netlify', 'functions')), root);
  assert.equal(A.findRoot(join(root, 'scripts')), root);
});
/* Two months on the lists are too old to use, and every answer has to say so. */
await t('desk: every answer says when there is no list of who is out', async () => {
  const now = Date.now, later = now() + 60 * 864e5;
  try {
    Date.now = () => later;
    const Old = await import('../netlify/lib/desk.mjs?old-list');
    for (const code of ['PL', 'LL']) {
      const fx = Old._fixtures(code).filter((f) => Old._openFx(f)).sort((a, b) => String(a.d).localeCompare(String(b.d)))[0];
      const picks = Old.roundPicks(code, { matchday: fx ? fx.r : 38 });
      assert.match(picks.note_injuries || '', /up-to-date list of who is out/, `${code}: round picks`);
      if (!fx || !picks.picks.length) continue;
      assert.match(Old.fixtureBoard(fx.h, code).note_injuries || '', /up-to-date list/, `${code}: a match`);
      const top = picks.picks[0]; assert.match(Old.playerCheck(top.player, code).note_injuries || '', /up-to-date list/, `${code}: a player`);
    }
  } finally { Date.now = now; }
});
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
    if (r.matchday == null) { console.log(`    (${code} has no unplayed round; skipped)`); return; }
    assert.ok(r.picks.length > 0, 'no picks');
    const fx = D._fixtures(code);
    for (const p of r.picks) {
      const f = fx.find((x) => x.id === p.fixture_id);
      assert.ok(f && D._openFx(f), `${p.player} is in a started fixture`);
      assert.ok(r.rounds_included.includes(f.r) && f.r <= r.matchday);
    }
  });
}
await t('desk: roundPicks probs equal the shared side price for the same inputs', () => {
  const r = D.roundPicks('LL', { limit: 3 });
  const p = r.picks[0];
  const again = D._sidePrice('LL', p.fixture_id, p.club).rows;
  const hit = again.find((c) => c.p.n === p.player);
  assert.ok(hit, 'player not in the shared side price');
  assert.equal(Math.round(hit.prob * 1e4) / 1e4, p.prob);
});
await t('desk: priced_odds < fair_odds for every pick', () => {
  for (const p of D.roundPicks('PL').picks) assert.ok(p.priced_odds < p.fair_odds);
});
await t('desk: playerCheck finds an accented name without accents', () => {
  const r = everyoneFit('LL', () => D.playerCheck('alvaro mantilla'));
  assert.equal(r.player, 'Álvaro Mantilla');
  assert.ok(r.prob > 0 && r.prob < 1);
  assert.ok('ref_factor' in r.inputs && 'y90_shrunk' in r.inputs);
});
await t('desk: playerCheck on a common name returns a list to choose from', () => {
  const r = D.playerCheck('Silva');
  assert.ok(Array.isArray(r.matches) && r.matches.length > 1);
});
await t('desk: playerCheck uses his next game even when it is a straggler', () => {
  const open = D._fixtures('PL').filter((f) => D._openFx(f)).sort((a, b) => String(a.d).localeCompare(String(b.d)));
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

/* ---- the function ----
   Netlify Functions API v2 (a default export taking a Web Request). A v1
   `handler` export makes Netlify transpile the file to CommonJS, which cannot
   carry scripts/accas.mjs's top-level await: the first deploy failed exactly
   that way. */
console.log('function');
const F = await import('../netlify/functions/mcp.mjs');
const send = async (method, body) => {
  const res = await F.default(new Request('https://flagandcard.netlify.app/api/mcp',
    { method, body: body === undefined ? undefined : body }));
  const text = await res.text();
  return { statusCode: res.status, body: text, headers: res.headers };
};
const H = async (ev) => send(ev.httpMethod, ev.body);
await t('function: v2 default export, no v1 handler, routed at /api/mcp', async () => {
  const mod = await import('../netlify/functions/mcp.mjs');
  assert.equal(typeof mod.default, 'function');
  assert.equal('handler' in mod, false);
  assert.equal(mod.config.path, '/api/mcp');
});
const post = async (msg) => {
  const r = await H({ httpMethod: 'POST', body: JSON.stringify(msg) });
  return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
};
const NAMES = ['bookings_round_picks', 'bookings_player', 'bookings_fixture', 'bookings_referee', 'bookings_accas', 'bookings_record'];

await t('function: GET lists six tools and how to add it', async () => {
  const r = await H({ httpMethod: 'GET' });
  assert.equal(r.statusCode, 200);
  const b = JSON.parse(r.body);
  assert.deepEqual(b.tools.map((x) => x.name), NAMES);
  assert.match(b.add_to_claude, /https:\/\/flagandcard\.netlify\.app\/api\/mcp/);
});
await t('function: links follow the Netlify address it was asked at, and nothing else', async () => {
  const ask = async (site, body) => (await F.default(new Request(site + '/api/mcp', body
    ? { method: 'POST', body: JSON.stringify(body) } : { method: 'GET' }))).json();
  for (const [from, want] of [['https://deploy-preview-7--flagandcard.netlify.app', 'https://deploy-preview-7--flagandcard.netlify.app'],
    ['https://flagandcard.netlify.app', 'https://flagandcard.netlify.app'],
    ['https://example.com', 'https://flagandcard.netlify.app'], ['http://deploy-preview-7--flagandcard.netlify.app', 'https://flagandcard.netlify.app'],
    ['https://deploy-preview-7--flagandcard.netlify.app.example.com', 'https://flagandcard.netlify.app']]) {
    assert.equal((await ask(from)).site, want);
    /* No service key here, so the tool says where the record is published. */
    const r = await ask(from, { jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'bookings_record', arguments: {} } });
    assert.ok(JSON.stringify(r).includes(want + '/record'), JSON.stringify(r));
  }
});
await t('function: OPTIONS is 204', async () => {
  assert.equal((await H({ httpMethod: 'OPTIONS' })).statusCode, 204);
});
await t('function: tools/list matches GET', async () => {
  const r = await post({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  assert.deepEqual(r.body.result.tools.map((x) => x.name), NAMES);
  for (const x of r.body.result.tools) assert.equal(x.annotations.readOnlyHint, true);
});
await t('function: round picks returns picks and the caveat', async () => {
  const r = await post({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'bookings_round_picks', arguments: { league: 'la liga', limit: 5 } } });
  const out = r.body.result.structuredContent;
  assert.ok(out.picks.length > 0 && out.picks.length <= 5);
  assert.match(out.caveat, /18\+/);
  assert.match(out.caveat, /not yet backtested/);
});
await t('function: a bad league is a tool failure, not a crash', async () => {
  const r = await post({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'bookings_round_picks', arguments: { league: 'Bundesliga' } } });
  assert.equal(r.status, 200);
  assert.equal(r.body.result.isError, true);
});
await t('function: unknown tool is a protocol error, not a 500', async () => {
  const r = await post({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'nope' } });
  assert.equal(r.status, 200);
  assert.ok(r.body.error);
});
await t('function: PUT is 405', async () => {
  assert.equal((await H({ httpMethod: 'PUT' })).statusCode, 405);
});

/* ---- the Premier League prices like the Premier League page ---- */
console.log('pl page parity');
globalThis.PLDCore = globalThis.PLDCore || require('../assets/core.js');
require('../assets/plmodel.js');
const PLD = A.loadConsts('data/pl_data.js', ['PL_PLAYERS', 'REFS']);
const PLM = globalThis.PLModel.create({
  model: A.loadConsts('data/model.js', ['CARD_MODEL']).CARD_MODEL,
  sim: A.loadConsts('data/sim_model.js', ['SIM_MODEL']).SIM_MODEL,
  refs: PLD.REFS, players: PLD.PL_PLAYERS,
  /* The connector's own list, so everyoneFit() empties both. */
  injuries: D._injuries('PL'),
  ledger: A.loadConsts('data/pl_bookings.js', ['PL_BOOKINGS']).PL_BOOKINGS,
  magnet: (() => {
    const fx = A.loadConsts('data/pl_fixtures.js', ['PL_FIXTURES']).PL_FIXTURES;
    const st = A.loadConsts('data/pl_fxstats.js', ['PL_FXSTATS']).PL_FXSTATS;
    const tbl = globalThis.PLDCore.drawTable(fx, st);
    return (opp) => globalThis.PLDCore.magnetFactor(tbl, opp).value;
  })(),
});
const plRef = (name) => {
  if (!name) return null;
  const hit = globalThis.PLDCore.matchRefName(name, PLD.REFS.map((r) => r.n));
  return hit ? PLD.REFS.find((r) => r.n === hit) : null;
};
/* A player's chance in this match is the one the board is made of. The number on
   the Premier League page is his chance over a full match, under its own name. */
const inMatch = (fx, name) => { const b = PLM.board(fx.h, fx.a, plRef(fx.ref), PLM.isDerby(fx.h, fx.a), undefined, undefined, null, fx.r, fx.id); return [...b.home.all, ...b.away.all].find((x) => x.p.n === name).prob; };
/* The odds are the in-match chance's, never the full-match one's. */
const oddsOf = (row, prob) => {
  assert.equal(row.fair_odds, Math.round(100 / prob) / 100, `${row.player}: fair odds of another chance`);
  assert.equal(row.priced_odds, Math.round((100 / prob) * (1 - globalThis.PLDCore.TYPICAL_CARD_MARGIN)) / 100, `${row.player}: priced odds of another chance`);
};
await t('pl: a player\'s chance is the shared pages\', and his full-match one is the PL page\'s', () => {
  const r = everyoneFit('PL', () => D.playerCheck('Maguire', 'PL'));
  const fx = D._fixtures('PL').find((f) => f.id === r.fixture_id);
  const c = PLM.candidates(fx.h, fx.a, plRef(fx.ref), PLM.isDerby(fx.h, fx.a), undefined, fx.r).find((x) => x.p.n === r.player);
  const mine = everyoneFit('PL', () => inMatch(fx, r.player));
  assert.equal(r.prob, Math.round(mine * 1e4) / 1e4);
  assert.equal(r.prob_full_match, Math.round(c.prob * 1e4) / 1e4);
  oddsOf(r, mine);
  assert.ok(r.prob_full_match > r.prob, 'the two chances are the same number');
});
await t('pl: the fixture board is the PL page\'s board (plmodel.board)', () => {
  const r = D.fixtureBoard('MUN', 'PL');
  const fx = D._fixtures('PL').find((f) => f.id === r.fixture_id);
  const b = PLM.board(fx.h, fx.a, plRef(fx.ref), PLM.isDerby(fx.h, fx.a), undefined, undefined, null, fx.r, fx.id);
  assert.equal(r.p_over_3_5, Math.round(b.over[3.5] * 1e4) / 1e4);
  assert.equal(r.p_both_carded, Math.round(b.bothCarded * 1e4) / 1e4);
});
await t('pl: round picks are plmodel prices', () => {
  const r = D.roundPicks('PL', { limit: 1 });
  const p = r.picks[0];
  const fx = D._fixtures('PL').find((f) => f.id === p.fixture_id);
  const c = PLM.candidates(fx.h, fx.a, plRef(fx.ref), PLM.isDerby(fx.h, fx.a), undefined, fx.r).find((x) => x.p.n === p.player);
  assert.equal(p.prob, Math.round(inMatch(fx, p.player) * 1e4) / 1e4);
  assert.equal(p.prob_full_match, Math.round(c.prob * 1e4) / 1e4);
  /* Fifty, because the likeliest man plays nearly every minute, and his two chances round alike. */
  for (const q of D.roundPicks('PL', { limit: 50 }).picks) oddsOf(q, inMatch(D._fixtures('PL').find((f) => f.id === q.fixture_id), q.player));
});

/* ---- a confirmed team sheet reprices, as the pages do ---- */
console.log('team sheets');
/* THE SHEET IS MADE HERE, NOT READ FROM data/lineups.js. That file holds only
   the current matchday, so a test pinned to one real fixture in it goes red as
   soon as the sheet rolls off, with nothing wrong in the code. */
await t('xi: a resolving sheet reprices a side off the named XI', () => {
  const fx = D._fixtures('LL')[0];
  const sheetFor = (club) => {
    const names = D._players('LL').filter((p) => p.c === club).map((p) => p.n);
    const own = names.filter((n) => globalThis.PLDCore.matchSquadName(n, names) === n);
    assert.ok(own.length > 11, `${club}: squad too small to name an XI`);
    return { start: own.slice(0, 11), sub: own.slice(11, 20) };
  };
  const sheets = D._sheets('LL');
  const key = String(fx.id);
  const had = sheets[key];
  sheets[key] = { [fx.h]: sheetFor(fx.h), [fx.a]: sheetFor(fx.a) };
  try {
    const withXi = D._sidePrice('LL', fx.id, fx.h, true);
    const without = D._sidePrice('LL', fx.id, fx.h, false);
    assert.ok(withXi.xi, 'sheet did not resolve');
    const differs = withXi.rows.some((r) => {
      const o = without.rows.find((x) => x.p === r.p);
      return o && Math.abs(o.prob - r.prob) > 1e-6;
    });
    assert.ok(differs, 'the XI changed nothing');
    const bench = withXi.rows.find((r) => r.role === null);
    if (bench) assert.equal(bench.prob, 0);
  } finally {
    if (had) sheets[key] = had; else delete sheets[key];
  }
});

/* ---- who cannot be booked because he is not playing ----
   27 December 2026: Levi Colwill, banned, was priced at 24% and Jorrel Hato,
   injured, sat in Chelsea's top three. The feed listed both as out and the
   connector never read it. THE ROWS ARE MADE HERE, not read from the data
   files, for the reason the team-sheet test gives above. */
console.log('availability');
/* Runs fn with exactly these absences (and this sheet) for one fixture. */
function withFeed(code, fx, rows, sheet, fn) {
  const inj = D._injuries(code), sheets = D._sheets(code), key = String(fx.id);
  const saved = inj.slice(), had = sheets[key];
  inj.length = 0;
  inj.push(...rows.map((r) => ({ type: 'Missing Fixture', reason: 'Yellow Cards', fx: fx.id, ...r })));
  delete sheets[key];
  if (sheet) sheets[key] = sheet;
  try { return fn(); } finally {
    inj.length = 0; inj.push(...saved);
    if (had) sheets[key] = had; else delete sheets[key];
  }
}
const nextOpen = (code) => D._fixtures(code).filter((f) => D._openFx(f))
  .sort((a, b) => String(a.d).localeCompare(String(b.d)))[0];
for (const code of ['PL', 'EFLC', 'LL', 'SA']) {
  const fx = nextOpen(code);
  if (!fx) { console.log(`    (${code} has no open fixture; availability skipped)`); continue; }
  const board = () => D.fixtureBoard(fx.h, code);
  const picks = () => D.roundPicks(code, { matchday: fx.r, limit: 50 });
  const clean = withFeed(code, fx, [], null, board);
  const star = clean.top_home[0].player;
  const out = [{ c: fx.h, n: star }];

  await t(`availability: ${code} drops a player who is out from the fixture's top risks`, () => {
    const r = withFeed(code, fx, out, null, board);
    assert.ok(!r.top_home.some((x) => x.player === star), `${star} is out and still listed`);
    assert.equal(r.top_home.length, 3, 'the next man should move up');
    assert.deepEqual(r.out, [{ player: star, club: fx.h, reason: 'Yellow Cards' }]);
  });
  await t(`availability: ${code} drops him from round picks and moves the ninth man up`, () => {
    const all = D._sidePrice(code, fx.id, fx.h, false).rows.filter((c) => c.prob > 0);
    const names = (r) => r.picks.filter((x) => x.fixture_id === fx.id).map((x) => x.player);
    const sideOf = (p) => D._players(code).some((x) => x.c === fx.h && x.n === p);
    const r = withFeed(code, fx, out, null, picks);
    assert.ok(!names(r).includes(star), `${star} is out and still a pick`);
    const f = r.fixtures.find((x) => x.fixture_id === fx.id);
    assert.deepEqual(f.out, [{ player: star, club: fx.h, reason: 'Yellow Cards' }]);
    const cut = r.picks[r.picks.length - 1].prob;
    if (all[8] && all[8].prob > cut) assert.ok(names(r).filter(sideOf).includes(all[8].p.n), 'nobody took his place');
  });
  await t(`availability: ${code} gives him no price and says why`, () => {
    const r = withFeed(code, fx, out, null, () => D.playerCheck(star, code));
    if (Array.isArray(r.matches)) return;
    assert.equal(r.prob, null);
    assert.equal(r.fair_odds, null);
    assert.equal(r.priced_odds, null);
    assert.deepEqual(r.availability, { status: 'OUT', reason: 'Yellow Cards' });
    assert.match(r.note, /out/i);
  });
  /* His minutes go to the others (PLDCore.playingShares), so nobody else is less likely
     than he was, and the match has about as many cards as before. */
  await t(`availability: ${code} gives his minutes to his team-mates and leaves the match total about where it was`, () => {
    const r = withFeed(code, fx, out, null, board);
    assert.ok(Math.abs(r.exp_cards - clean.exp_cards) < 0.35, `${clean.exp_cards} to ${r.exp_cards}`);
    const was = D._sidePrice(code, fx.id, fx.h, false).rows, now = withFeed(code, fx, out, null, () => D._sidePrice(code, fx.id, fx.h, false).rows);
    const base = withFeed(code, fx, [], null, () => D._sidePrice(code, fx.id, fx.h, false).rows), of = (rows, n) => rows.find((x) => x.p.n === n).prob;
    assert.equal(was.length, now.length, 'he has gone from the squad');
    for (const x of base) if (x.p.n !== star) assert.ok(of(now, x.p.n) >= x.prob - 1e-9, `${x.p.n} is less likely with ${star} out`);
    assert.ok(of(now, star) > 0 && of(now, star) < of(base, star) / 2, `${star} is out: ${of(base, star)} to ${of(now, star)}`);
    assert.match(r.note_out, /team-mates/i);
  });
  await t(`availability: ${code} keeps, flags and lowers a doubt`, () => {
    const rows = [{ c: fx.h, n: star, type: 'Questionable', reason: 'Knock' }];
    const r = withFeed(code, fx, rows, null, () => D.playerCheck(star, code)), was = withFeed(code, fx, [], null, () => D.playerCheck(star, code));
    assert.deepEqual(withFeed(code, fx, rows, null, board).out, []);
    if (Array.isArray(r.matches)) return;
    assert.deepEqual(r.availability, { status: 'DOUBT', reason: 'Knock' });
    assert.ok(r.prob > 0 && r.prob < was.prob, `a doubt: ${was.prob} to ${r.prob}`);
    assert.ok(r.inputs.chance_plays < was.inputs.chance_plays);
  });
  await t(`availability: ${code} ignores an absence from another match`, () => {
    const r = withFeed(code, fx, [{ c: fx.h, n: star, fx: -1 }], null, board);
    assert.equal(r.top_home[0].player, star);
    assert.equal(r.availability_listed, false, 'no rows for this match is not a clean bill of health');
  });
  await t(`availability: ${code} believes a confirmed team sheet over the feed`, () => {
    const sheetFor = (club) => {
      const names = D._players(code).filter((p) => p.c === club).map((p) => p.n);
      const own = names.filter((n) => globalThis.PLDCore.matchSquadName(n, names) === n);
      if (club === fx.h) own.sort((a, b) => (b === star) - (a === star));
      return { start: own.slice(0, 11), sub: own.slice(11, 20) };
    };
    const sheet = { [fx.h]: sheetFor(fx.h), [fx.a]: sheetFor(fx.a) };
    const r = withFeed(code, fx, out, sheet, board);
    assert.equal(r.priced_off, 'confirmed team sheets', 'sheet did not resolve');
    assert.deepEqual(r.out, [], `${star} is named in the XI and was dropped`);
  });
}
await t('availability: one feed row that fits two squad players drops neither', () => {
  const squad = [{ n: 'Jorge Silva', c: 'X' }, { n: 'João Silva', c: 'X' }];
  const rows = [{ c: 'X', n: 'J. Silva', type: 'Missing Fixture', reason: 'Injury', fx: 1 }];
  for (const p of squad) assert.equal(D._availability(squad, rows, 1, p), null, p.n);
  assert.equal(D._availability(squad.slice(0, 1), rows, 1, squad[0]).status, 'OUT');
  /* Exactly one man's name is his row, and the other man's still not. */
  const two = [{ n: 'J. Silva', c: 'X' }, { n: 'João Silva', c: 'X' }];
  assert.equal(D._availability(two, rows, 1, two[0]).status, 'OUT'); assert.equal(D._availability(two, rows, 1, two[1]), null);
});

/* ---- final-review findings ---- */
console.log('review fixes');
await t('fix: full names resolve to the desk\'s initial-and-surname spelling', () => {
  for (const [q, want] of [['Declan Rice', 'D. Rice'], ['Harry Maguire', 'H. Maguire'], ['H. Maguire', 'H. Maguire']]) {
    const r = D.playerCheck(q, 'PL');
    assert.equal(r.player, want, q);
  }
});
await t('fix: a surname prefers whole-word hits over substrings', () => {
  const r = D.playerCheck('Rice', 'PL');
  assert.equal(r.player, 'D. Rice');
});
await t('fix: an unrated player says so rather than reading as 0%', () => {
  const g = D._players('PL').find((p) => !(Number(p.min) > 0) && D._fixtures('PL').some((f) => D._openFx(f) && (f.h === p.c || f.a === p.c)));
  const r = everyoneFit('PL', () => D.playerCheck(g.n, 'PL'));
  if (Array.isArray(r.matches)) return;
  assert.equal(r.prob, null);
  assert.match(r.note, /not rated/i);
});
await t('fix: a man we have no minutes for is not said to have missed the season', () => {
  /* A made-up man in a real club, so the answer never depends on who is out of the files today. */
  for (const code of ['EFLC', 'LL', 'SA']) {
    const men = D._players(code), fx = D._fixtures(code).find((f) => D._openFx(f));
    if (!fx) continue;
    const mate = men.find((p) => p.c === fx.h), man = { ...mate, n: 'Q. Zzyzxman', min: 0, yc: null, y: null, _y90: null, sc: null, sm: null, b: 'NEW' };
    men.push(man);
    try {
      const r = D.playerCheck('Zzyzxman', code);
      assert.equal(r.prob, null, code); assert.match(r.note, /we have no minutes on file for him/, code); assert.doesNotMatch(r.note, /no league minutes/, code);
    } finally { men.splice(men.indexOf(man), 1); }
  }
});
await t('fix: a two-word partial referee name finds his record', () => {
  const r = D.refereeCheck('Gil Manzano', 'LL');
  assert.equal(r.ref_carded, true);
  assert.notEqual(r.factor, 1);
});
await t('fix: an appointed official with no record still gets his next appointment', () => {
  const g = (code) => D._fixtures(code).filter((f) => f.ref && D._openFx(f));
  let found = null;
  for (const code of ['PL', 'EFLC', 'LL', 'SA']) {
    for (const f of g(code)) {
      const r = D.refereeCheck(f.ref, code);
      if (!r.ref_carded) { found = r; break; }
    }
    if (found) break;
  }
  if (!found) { console.log('    (every appointed official has a record today; skipped)'); return; }
  assert.ok(found.next_appointment, 'next_appointment missing');
  assert.equal(found.factor, 1);
});
await t('fix: an ambiguous club name returns a list, not a guess', () => {
  const r = D.fixtureBoard('City');
  assert.ok(Array.isArray(r.matches) && r.matches.length > 1);
});
await t('fix: Inter and Athletic Bilbao resolve', () => {
  assert.ok([D.fixtureBoard('Inter').home, D.fixtureBoard('Inter').away].includes('INT') || /INT|INTER/.test(JSON.stringify(D.fixtureBoard('Inter'))));
  const a = D.fixtureBoard('Athletic Bilbao');
  assert.ok(a.home === 'ATH' || a.away === 'ATH');
});
await t('fix: a fixture past its kick-off is not open, whatever its status says', () => {
  const past = { st: 'NS', d: '2000-01-01T00:00:00+00:00' };
  const future = { st: 'NS', d: '2999-01-01T00:00:00+00:00' };
  assert.equal(D._openFx(past), false);
  assert.equal(D._openFx(future), true);
  assert.equal(D._openFx({ st: 'FT', d: '2999-01-01T00:00:00+00:00' }), false);
});
await t('fix: round picks include unplayed stragglers from earlier rounds and say so', () => {
  const fx = D._fixtures('PL');
  const md = D.pickRound(fx);
  const strag = fx.filter((f) => f.r < md && D._openFx(f));
  const r = D.roundPicks('PL', { limit: 50 });
  assert.ok(r.round_rule && /straggler|earlier/i.test(r.round_rule));
  if (!strag.length) return;
  assert.ok(r.rounds_included.includes(strag[0].r));
  assert.ok(r.fixtures.some((f) => f.fixture_id === strag[0].id));
});
await t('fix: the record answer is chat-sized (recent fixtures only)', async () => {
  const real = globalThis.fetch;
  process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'x';
  globalThis.fetch = async (url, opts = {}) => {
    const m = /^(\d+)-(\d+)$/.exec((opts.headers || {}).Range || '0-999');
    const from = +m[1], to = Math.min(+m[2], 699);
    const rows = [];
    for (let i = from; i <= to; i++) rows.push(String(url).includes('match_predictions')
      ? { season: '2026-27', league: 'PL', matchday: 1, kickoff: '2026-12-01', home: 'A', away: 'B', exp_cards: 4, p_over_3_5: 0.5, p_over_4_5: 0.3, exp_points: 45, points_total: 40, cards_total: 4, referee: null, ref_carded: true, ref_factor: 1, derby: false, model_version: currentVersion('PL') }
      : { season: '2026-27', league: 'PL', md: 1, prob: 0.2, carded: i % 5 === 0, model_version: currentVersion('PL'), logged_at: '2026-12-01' });
    return { ok: true, json: async () => rows };
  };
  try {
    const r = await R.record({});
    assert.ok(r.matches.recent.length <= 10);
    assert.equal(r.matches.matches, undefined);
    assert.equal(r.matches.overall.n, 700);
    assert.ok(JSON.stringify(r).length < 20000, `record is ${JSON.stringify(r).length} characters`);
  } finally { globalThis.fetch = real; }
});
await t('the record answer says when its total covers more than one model', async () => {
  const real = globalThis.fetch;
  process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'x';
  const row = (league) => ({ season: '2030-31', league, md: 1, prob: 0.2, carded: false, model_version: currentVersion(league), logged_at: '2030-10-01' });
  globalThis.fetch = async (url) => ({ ok: true, json: async () => (String(url).includes('match_predictions') ? [] : [row('PL'), row('EFLC')]) });
  try {
    const all = await R.record({});
    const mixed = currentVersion('PL') !== currentVersion('EFLC');
    assert.deepEqual([all.players.n, all.players.mixedVersions, all.players.modelVersion], [2, mixed, mixed ? null : currentVersion('PL')]);
    assert.match(all.what, /mixedVersions is true the total covers more than one version/);
    assert.match(all.what, /up to 20 top-rated players in each league in each round/);
    assert.match(all.what, /A league missing from byLeague has nothing graded/);
    assert.match(all.what, /changed partway through a round, only players added after the change count/);
    assert.ok(!('rounds' in all.players) && Array.isArray(all.players.changedRounds));
    const one = await R.record({ league: 'Championship' });
    assert.deepEqual([one.players.n, one.players.mixedVersions, one.players.modelVersion], [1, false, currentVersion('EFLC')]);
  } finally { globalThis.fetch = real; }
});
await t('fix: record rejects an unknown league', async () => {
  process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'x';
  await assert.rejects(() => R.record({ league: 'xyz' }), /Unknown league/);
});

console.log(`\n${passed} tests passed`);
