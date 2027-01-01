/* Flag & Card: the graded record and the logged accas, for the MCP connector.

   THE RECORD is whatever /api/model-calibration (players) and
   /api/match-record (matches) serve: their handlers are called in-process, so
   the connector and the Guide can never report different numbers. Both need
   the service-role key; without it this says so rather than answering with
   an empty record that reads like a perfect one.

   THE ACCAS are read the way /today reads them, with the public publishable
   key: plb_accas and plb_acca_legs are public-read under RLS, so this needs
   no secret. */
import { createRequire } from 'node:module';
import { leagueCode } from './desk.mjs';

const require = createRequire(import.meta.url);
const C = require('../../assets/core.js');
const SUPABASE_URL = (process.env.SUPABASE_URL || 'https://knodunjnsxelmpziupwk.supabase.co').replace(/\/+$/, '');
/* Public by design: the same key today.html ships to every browser. */
const PUBLISHABLE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_xCECe0czArDwwIBtR8Mzxg_tuhyGYu-';

export async function accasFor(code, fetchImpl = fetch) {
  const lc = code ? leagueCode(code) : null;
  if (code && !lc && String(code).toUpperCase() !== 'ALL') {
    throw new Error(`Unknown league "${code}". Use Premier League, Championship, La Liga, Serie A or all.`);
  }
  const h = { apikey: PUBLISHABLE_KEY, Authorization: 'Bearer ' + PUBLISHABLE_KEY };
  const filter = lc ? `&league=eq.${lc}` : String(code || '').toUpperCase() === 'ALL' ? '&league=eq.ALL' : '';
  const res = await fetchImpl(`${SUPABASE_URL}/rest/v1/plb_accas?select=*${filter}&order=kickoff_first.desc&limit=10`, { headers: h, signal: AbortSignal.timeout(5000) });
  if (!res || !res.ok) throw new Error('The acca record could not be read just now. Try again shortly.');
  const accas = await res.json();
  if (!accas.length) return { accas: [] };
  const ids = accas.map((a) => `"${a.id}"`).join(',');
  const lr = await fetchImpl(`${SUPABASE_URL}/rest/v1/plb_acca_legs?select=*&order=leg.asc&acca_id=in.(${encodeURIComponent(ids)})`, { headers: h, signal: AbortSignal.timeout(5000) });
  const legs = lr && lr.ok ? await lr.json() : [];
  const by = {};
  for (const l of legs) (by[l.acca_id] = by[l.acca_id] || []).push(l);
  return {
    stake_note: 'Each acca is logged before kick-off at a 50p stake and never revised; priced odds include an assumed 6% card-market margin.',
    method_note: 'method "current" means every chance in the acca is the number our pages show. "older" means it was logged on '
      + 'the method we used before that. Give the two apart and never add their profit together. "unknown" means the picks '
      + 'could not be read just now, so say that and count the acca in neither.',
    accas: accas.map((a) => ({
      method: !(by[a.id] || []).length ? 'unknown' : by[a.id].every((l) => C.onPageBasis(l.model_version)) ? 'current' : 'older',
      id: a.id, league: a.league, matchday: a.matchday, kickoff_first: a.kickoff_first,
      status: a.status, stake: a.stake, fair_odds: a.fair_odds, priced_odds: a.priced_odds,
      returns: a.returns ?? null, profit: a.pl ?? null,
      legs: (by[a.id] || []).map((l) => ({
        leg: l.leg, player: l.player, club: l.club, league: l.league, prob: l.prob,
        fair_odds: l.fair_odds, priced_odds: l.priced_odds, referee: l.referee ?? null,
        booked: l.carded ?? null,
      })),
    })),
  };
}

async function body(handler, event) {
  const r = await handler(event);
  return r && r.statusCode === 200 ? JSON.parse(r.body) : null;
}

export async function record({ league, site = 'https://' + require('../../assets/core.js').SITE } = {}) {
  const page = site + '/record';
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error('The graded record is not configured on this server (no Supabase service key). '
      + `It is published at ${page}.`);
  }
  const lc = league ? leagueCode(league) : null;
  if (league && !lc) throw new Error(`Unknown league "${league}". Use Premier League, Championship, La Liga or Serie A.`);
  const ev = { queryStringParameters: lc ? { league: lc } : {} };
  let [players, matches] = await Promise.all([
    body(require('../functions/model-calibration.js').handler, ev),
    body(require('../functions/match-record.js').handler, ev),
  ]);
  /* The match record lists every graded fixture, hundreds by midseason and far
     too much for a chat. The connector keeps the summaries and the ten most
     recent; the full list stays on /record. */
  const short = (m) => {
    if (!m || !Array.isArray(m.matches)) return m;
    const { matches: list, ...summary } = m;
    return { ...summary, recent: list.slice(0, 10), listed_on_page: list.length };
  };
  if (matches) matches = { ...short(matches), older: short(matches.older) || null };
  /* Of the rounds, only those the method changed in: the rest say nothing new. */
  if (players && Array.isArray(players.rounds)) {
    const { rounds, ...rest } = players;
    players = { ...rest, changedRounds: rounds.filter((r) => r.older > 0) };
  }
  if (!players && !matches) throw new Error(`The graded record could not be read just now. It is published at ${page}.`);
  return {
    method: 'The headline figures count only forecasts saved with the same numbers our pages show, usually before team sheets '
      + 'are out. They began again at zero, each league at its own round, so n of 0 means nothing saved that way has '
      + 'finished yet. older, in players and in matches, is the older method: those numbers were worked out separately from our pages and '
      + 'the two did not always agree. Say how many are graded before quoting either, give the older one only as the older '
      + 'method, and never add the two together.',
    what: 'players: every logged player forecast on each league\'s current model, graded against real team sheets '
      + '(Brier against a base-rate baseline, reliability, hit rate of up to 20 top-rated players in each league in each round). When a league\'s model changed partway '
      + 'through a round, only players added after the change count in that round, so its top 20 is not the highest '
      + 'chances we logged. That can only have happened before the record began again: a round now keeps one method. changedRounds lists those rounds, with older as the forecasts left out. '
      + 'matches: every fixture forecast logged before kick-off on each league\'s current model, graded against the '
      + 'real card count. In both, modelVersions lists each league\'s current model version. A league missing from '
      + 'byLeague has nothing graded on it yet, and forecasts on older versions are counted under superseded. When '
      + 'mixedVersions is true the total covers more than one version, so do not describe it as one model\'s record.',
    players, matches, page,
  };
}
