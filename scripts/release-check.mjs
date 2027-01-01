#!/usr/bin/env node
/* WHAT WOULD THE RECORD LOSE IF THE NEW METHOD WENT LIVE NOW?
 *
 * A round begun on the old method gets nothing more once the new code is live, so a
 * forecast the old job has not saved by then is never saved. Run this just before a
 * release, on a checkout with the newest fixtures and referees:
 *
 *     node scripts/release-check.mjs
 *
 * It asks the public site only: the connector for the logged accas and the match
 * record for graded matches. No key, no database, nothing written.
 *
 * WHAT IT CANNOT SEE. The site does not show a forecast until its match is graded.
 * So "saved" here is only what was seen. The rest is worked out from the old job's
 * own rule: it saves a round's players when it logs the acca, and a match forecast
 * once the referee has a card record, or twelve hours before kick-off (the new one: eighteen). "Should be
 * saved" means a run after that moment has it. Look at the last run to be sure.
 *
 * THE DAYS AHEAD. It then says what a release at each later hour would lose. That
 * takes every round open by then as begun, and no more referees as named, so it is
 * the most that could be lost. A referee named in time only makes it less.
 *
 * Exits 1 when something would be lost, 2 when the site could not be read.
 */
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..'), C = createRequire(import.meta.url)(join(root, 'assets', 'core.js'));
const OLD_WAIT_H = 12, DAY = 86400000;
const NAMES = { PL: 'Premier League', EFLC: 'Championship', LL: 'La Liga', SA: 'Serie A' };

/* One league. `rows` are the matches open now, as the record prices them, `accas`
   the logged ones, `graded` the graded matches and `fixtures` the whole list. */
export function plan({ code, rows, accas, graded, fixtures, now }) {
  const rounds = [...new Set(rows.map((r) => r.matchday))].sort((a, b) => a - b), byId = new Map(fixtures.map((f) => [f.id, f]));
  /* The round a leg of the all-leagues acca is from: its club's match nearest the first kick-off. */
  const roundOf = (club, at) => (fixtures.filter((f) => f.d && (f.h === club || f.a === club) && Math.abs(Date.parse(f.d) - at) < 3 * DAY)
    .sort((a, b) => Math.abs(Date.parse(a.d) - at) - Math.abs(Date.parse(b.d) - at))[0] || {}).r;
  const out = rounds.map((round) => {
    const seen = [];
    if (accas.some((a) => a.league === code && a.matchday === round)) seen.push('its acca');
    if (accas.some((a) => a.league === 'ALL' && (a.legs || []).some((l) => l.league === code && roundOf(l.club, Date.parse(a.kickoff_first)) === round))) seen.push('a leg of the all-leagues acca');
    const done = graded.filter((m) => m.league === code && m.md === round).length;
    if (done) seen.push(`${done} graded match${done === 1 ? '' : 'es'}`);
    const open = rows.filter((r) => r.matchday === round && !(r.kickoff && Date.parse(r.kickoff) <= now));
    const due = open.filter((r) => r.ref_carded || !r.kickoff || Date.parse(r.kickoff) - now <= OLD_WAIT_H * 3600000);
    const waiting = open.filter((r) => !due.includes(r));
    return { round, seen, begun: seen.length > 0, should: due, lost: seen.length ? waiting : [], open };
  });
  const last = Math.max(0, ...rounds), next = fixtures.filter((f) => f.r > last && !(f.d && Date.parse(f.d) <= now)).map((f) => f.r).sort((a, b) => a - b)[0];
  const free = out.find((o) => !o.begun);
  return { code, rounds: out, starts: free ? free.round : next ?? null, kickoff: (r) => (byId.get(r.fixture_id) || {}).d };
}

export function say(p, now) {
  const m = (r) => `${r.home} v ${r.away} (${r.kickoff ? new Date(r.kickoff).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : 'no time'}, ${r.referee || 'no referee named'})`;
  const lines = [`${NAMES[p.code]}`];
  for (const o of p.rounds) {
    lines.push(`  Round ${o.round}: ${o.open.length} still to play. ${o.begun ? `Begun on the old method. Seen: ${o.seen.join(', ')}.` : 'Nothing seen saved.'}`);
    if (!o.begun) continue;
    if (o.should.length) lines.push(`    Match forecast should be saved, if the job has run since: ${o.should.map(m).join('; ')}`);
    if (o.lost.length) lines.push(`    WOULD BE LOST if released now: ${o.lost.map(m).join('; ')}`);
  }
  if (!p.rounds.length) lines.push('  No round open.');
  lines.push(`  First round on the new method: ${p.starts ?? 'none left this season'}${p.rounds.some((o) => o.round === p.starts) ? ', if the old job has not started it' : ''}.`);
  return lines.join('\n');
}

/* What a release at each hour would lose, at worst, as stretches with one answer.
   `openAt(t)` is every league's open matches at that hour. */
export function ahead(openAt, now, hours = 168) {
  const out = [];
  for (let h = 0; h <= hours; h++) {
    const t = now + h * 3600000, lost = openAt(t).filter((r) => r.kickoff && Date.parse(r.kickoff) > t && !r.ref_carded && Date.parse(r.kickoff) - t > OLD_WAIT_H * 3600000);
    const by = {}; for (const r of lost) by[r.league] = (by[r.league] || 0) + 1;
    const key = JSON.stringify(by), last = out[out.length - 1];
    if (last && last.key === key) last.to = t + 3600000; else out.push({ from: t, to: t + 3600000, n: lost.length, by, key });
  }
  return out.map(({ key, ...o }) => o);
}

async function main() {
  const A = await import('./accas.mjs'), site = `https://${C.SITE}`, now = Date.now();
  const ask = async (league) => {
    const r = await fetch(`${site}/api/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'bookings_accas', arguments: { league } } }), signal: AbortSignal.timeout(20000) });
    const j = r.ok ? await r.json() : null, got = j && j.result && !j.result.isError && j.result.structuredContent;
    if (!got || !Array.isArray(got.accas)) throw new Error(`the logged accas for ${league} could not be read`);
    return got.accas;
  };
  let accas, record;
  try {
    accas = (await Promise.all([...A.LEAGUES.map((L) => L.code), 'all'].map(ask))).flat();
    const r = await fetch(`${site}/api/match-record`, { signal: AbortSignal.timeout(20000) });
    record = r.ok ? await r.json() : null;
    if (!record || !Array.isArray(record.matches)) throw new Error('the match record could not be read');
    /* A leg that did not load would make a begun round look clean. */
    const bare = accas.filter((a) => !(a.legs || []).length);
    if (bare.length) throw new Error(`the picks in ${bare.map((a) => a.id).join(', ')} could not be read`);
  } catch (e) { console.error(`Could not check: ${e.message}. Do not take this as clear.`); process.exit(2); }
  if (Object.values(record.modelVersions || {}).some((v) => C.onPageBasis(v))) { console.log('The new method is already live, so this check no longer applies.'); return; }
  let lost = 0;
  for (const L of A.LEAGUES) {
    const { rows } = A.matchesFor(L, now), fixtures = A.loadConsts(L.fixtures, [L.fx])[L.fx] || [];
    const p = plan({ code: L.code, rows, accas, graded: record.matches, fixtures, now });
    lost += p.rounds.reduce((n, o) => n + o.lost.length, 0);
    console.log(say(p, now) + '\n');
  }
  console.log(lost ? `${lost} match forecast${lost === 1 ? '' : 's'} would be lost. Better to wait until their referees are named or it is under ${OLD_WAIT_H} hours to kick-off, and the job has run.`
    : 'Nothing is known to be lost. Check that the job has run since the last referee was named.');
  const list = Object.fromEntries(A.LEAGUES.map((L) => [L.code, L])), at = (t) => new Date(t).toISOString().slice(0, 16).replace('T', ' ');
  const spans = ahead((t) => Object.entries(list).flatMap(([league, L]) => A.matchesFor(L, t).rows.map((r) => ({ ...r, league }))), now);
  const least = Math.min(...spans.map((s) => s.n));
  console.log('\nThe next seven days, at worst (UTC, if no more referees are named):');
  for (const s of spans) console.log(`  ${at(s.from)} to ${at(s.to)}  ${s.n}${s.n ? ` (${Object.entries(s.by).map(([c, n]) => `${NAMES[c]} ${n}`).join(', ')})` : ''}${s.n === least ? '  smallest' : ''}`);
  process.exitCode = lost ? 1 : 0;
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
