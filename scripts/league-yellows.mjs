#!/usr/bin/env node
/* Put each Premier League player's OFFICIAL league yellow count on his row.
 *
 *     node scripts/league-yellows.mjs              # fetch FPL, write data/pl_data.js
 *     node scripts/league-yellows.mjs --check      # report, write nothing
 *     node scripts/league-yellows.mjs --from f.json  # a saved bootstrap-static instead
 *
 * WHY A SECOND COUNT. The desk's `yc` comes with the form feed (API-Football)
 * and prices the season rate; that stays as it is. The ban factor
 * (PLDCore.banRiskFactor, research/ban-risk) switches on at exactly 4 league
 * yellows, so it needs the count the Premier League itself would ban on. On
 * 18 December 2026 `yc` said 5 for Janelt and Barcola; FPL, and the published
 * ban lists, said 4. FPL is the official game's own feed and the one the desk's
 * live ban strip already reads.
 *
 * WHAT IT WRITES: `lyc` (league yellows, FPL) on every PL_PLAYERS row it can
 * match, by club and PLDCore.matchSquadName (unique or nothing); `lyc:null` on
 * a row it cannot. A failed fetch or a feed that does not look like a Premier
 * League writes nothing at all, so a stale count is never replaced by a blank.
 * Also py/pm, the two previous seasons' league yellows and minutes from
 * data/pl_history.json (scripts/build-pl-history.py), for PLDCore.historyRate.
 * One object per line, as build_pl_data writes it; idempotent.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const C = require('../assets/core.js');
const CHECK = process.argv.includes('--check');
const fromArg = process.argv.indexOf('--from');
const FILE = join(root, 'data/pl_data.js');

async function bootstrap() {
  if (fromArg > 0) return JSON.parse(readFileSync(process.argv[fromArg + 1], 'utf8'));
  const res = await fetch('https://fantasy.premierleague.com/api/bootstrap-static/',
    { headers: { 'User-Agent': 'bookings-desk-data/1.0' } });
  if (!res.ok) throw new Error('FPL bootstrap HTTP ' + res.status);
  return res.json();
}

/* Pure, so tests/test-libs.mjs can run it on a fixture. Returns the new file
   text and a report; never throws on a name it cannot place. */
export function applyLeagueYellows(text, boot, clubCodes, history) {
  const past = history && history.players ? history.players : null;
  const teams = new Map((boot.teams || []).map((t) => [t.id, t.short_name]));
  const byClub = new Map();
  for (const el of boot.elements || []) {
    const c = teams.get(el.team);
    if (!c) continue;
    const full = ((el.first_name || '') + ' ' + (el.second_name || '')).trim();
    if (!byClub.has(c)) byClub.set(c, []);
    byClub.get(c).push({ full, web: el.web_name, yc: el.yellow_cards, code: el.code });
  }
  const unknown = [...byClub.keys()].filter((c) => !clubCodes.has(c));
  if (byClub.size < 20 || unknown.length) {
    return { text, ok: false, why: `feed clubs ${byClub.size}, unknown codes ${unknown.join(',') || 'none'}` };
  }
  let matched = 0, missed = 0;
  let inPlayers = false;
  const lines = text.split('\n').map((line) => {
    if (/^const /.test(line)) inPlayers = /^const PL_PLAYERS\b/.test(line);
    if (!inPlayers) return line;
    const m = /^(\s*\{c:"([A-Z]+)",n:"((?:[^"\\]|\\.)*)",.*?)(,lyc:(?:null|\d+))?(,py:(?:null|\d+),pm:(?:null|\d+))?(\},?\s*)$/.exec(line);
    if (!m || !/\byc:/.test(line)) return line;
    const squad = byClub.get(m[2]) || [];
    const name = JSON.parse('"' + m[3] + '"');
    let hit = C.matchSquadName(name, squad.map((x) => x.full));
    let row = hit && squad.find((x) => x.full === hit);
    if (!row) {
      hit = C.matchSquadName(name, squad.map((x) => x.web));
      row = hit && squad.find((x) => x.web === hit);
    }
    if (!row) {
      /* FPL's full names carry second surnames ("Moisés Caicedo Corozo") that
         the desk's "M. Caicedo" cannot reach; its web_name is the surname the
         shirt shows. Last resort, and still unique or nothing at the club. */
      const fold = (x) => String(x || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
      const last = fold(name).split(/\s+/).pop();
      const hits = squad.filter((x) => fold(x.web) === last);
      if (hits.length === 1) row = hits[0];
    }
    if (row && Number.isInteger(row.yc)) matched++; else missed++;
    /* py/pm: his league yellows and minutes over the two seasons before this
       one (data/pl_history.json, by FPL code), for PLDCore.historyRate. A row
       matched to FPL with no past minutes gets 0/0 (no history, which is a
       fact); an unmatched row gets null. Written only when a history is given. */
    let hist = '';
    if (past) {
      const h = row && row.code != null ? past[String(row.code)] : null;
      hist = row ? ',py:' + (h ? h[0] : 0) + ',pm:' + (h ? h[1] : 0) : ',py:null,pm:null';
    } else if (m[5]) hist = m[5];
    return m[1] + ',lyc:' + (row && Number.isInteger(row.yc) ? row.yc : 'null') + hist + m[6];
  });
  return { text: lines.join('\n'), ok: true, matched, missed };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const text = readFileSync(FILE, 'utf8');
  const start = text.indexOf('PL_PLAYERS');
  const codes = new Set([...text.slice(start).matchAll(/\{c:"([A-Z]+)"/g)].map((x) => x[1]));
  let boot;
  try { boot = await bootstrap(); } catch (e) { console.log('FPL unreachable, nothing written: ' + e.message); process.exit(0); }
  let history = null;
  try { history = JSON.parse(readFileSync(join(root, 'data/pl_history.json'), 'utf8')); } catch (e) { history = null; }
  const r = applyLeagueYellows(text, boot, codes, history);
  if (!r.ok) { console.log('Not a Premier League feed (' + r.why + '), nothing written.'); process.exit(0); }
  console.log(`league yellows: ${r.matched} rows matched, ${r.missed} not`);
  if (!CHECK && r.text !== text) writeFileSync(FILE, r.text);
}
