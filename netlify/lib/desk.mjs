/* Bookings Desk — the pricing the MCP connector serves.

   NO MATHS LIVES HERE. Every probability is produced by the functions
   scripts/accas.mjs already exports (the one server-side pricing path, which
   `accas.mjs verify` and the guards hold to the desks) and by PLDCore. This
   file only chooses the round, finds the fixture or player someone named, and
   lays the answer out. If a number here ever differs from the desk, this file
   is wrong.

   Two choices that differ from the acca logger, both on purpose:
   - THE ROUND. The logger takes the first round with any unplayed fixture,
     which for a whole weekend can be a round whose one straggler is all that
     is left. A reader asking for "this round" means the next real one, so
     pickRound takes the earliest round with at least half its fixtures
     unstarted, and finished fixtures are never offered.
   - THE DERBY BOOST. The pages apply it to every player in a derby (and
     matchesFor does too); the acca logger does not. The connector answers
     for the pages. */
import { createRequire } from 'node:module';
import * as A from '../../scripts/accas.mjs';

const require = createRequire(import.meta.url);
const C = require('../../assets/core.js');

const TTL_MS = 5 * 60 * 1000;
const ALIASES = {
  pl: 'PL', epl: 'PL', 'premier league': 'PL', premiership: 'PL', england: 'PL',
  eflc: 'EFLC', championship: 'EFLC', 'efl championship': 'EFLC', 'the championship': 'EFLC',
  ll: 'LL', laliga: 'LL', 'la liga': 'LL', spain: 'LL', primera: 'LL',
  sa: 'SA', seriea: 'SA', 'serie a': 'SA', italy: 'SA',
};
/* Words people use for clubs that the data spells otherwise. An empty string
   drops the word. Whole phrases the data spells differently are mapped first. */
const WORD_ALIASES = { utd: 'united', spurs: 'tottenham', wolves: 'wolverhampton', forest: 'nottingham', atleti: 'atletico', barca: 'barcelona', fc: '', afc: '' };
const PHRASE_ALIASES = { 'athletic bilbao': 'athletic club', bilbao: 'athletic club', 'man city': 'manchester city', 'man utd': 'manchester united', 'man united': 'manchester united' };

const fold = (s) => C.normName(C.foldLetters(String(s || '').toLowerCase()));
const r4 = (v) => Math.round(Number(v) * 10000) / 10000;
const r2 = (v) => Math.round(v * 100) / 100;
const fair = (p) => r2(1 / p);
const priced = (p) => r2((1 / p) * (1 - C.TYPICAL_CARD_MARGIN));

export function leagueCode(input) {
  if (!input) return null;
  const k = String(input).trim().toLowerCase();
  if (ALIASES[k]) return ALIASES[k];
  const u = k.toUpperCase();
  return A.LEAGUES.some((L) => L.code === u) ? u : null;
}

/* Earliest round with at least half its fixtures unstarted. */
export function pickRound(fixtures) {
  const by = new Map();
  for (const f of fixtures || []) {
    if (f.r == null) continue;
    const b = by.get(f.r) || { n: 0, open: 0 };
    b.n++; if (openFx(f)) b.open++;
    by.set(f.r, b);
  }
  for (const r of [...by.keys()].sort((a, b) => a - b)) {
    const b = by.get(r);
    if (b.open > 0 && b.open * 2 >= b.n) return r;
  }
  return null;
}

/* ---- one league's data, loaded once per TTL ---- */
const memo = new Map();
function league(code) {
  const hit = memo.get(code);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.v;
  const L = A.LEAGUES.find((x) => x.code === code);
  if (!L) throw new Error(`No ${code} desk. Leagues: ${A.LEAGUES.map((x) => x.code).join(', ')}.`);
  const d = A.loadConsts(L.data, [L.players, 'REFS', 'CLUBS']);
  const fixtures = A.loadConsts(L.fixtures, [L.fx])[L.fx] || [];
  const players = d[L.players] || [];
  const pr = A.priors(players);
  for (const p of players) p._y90 = A.shrunk(p, pr);
  const refs = d.REFS || [];
  let sheets = {};
  try { sheets = A.loadConsts('data/lineups.js', ['__LINEUP_SHEETS']).__LINEUP_SHEETS || {}; } catch (_) { sheets = {}; }
  const v = {
    L, players, fixtures, refs, clubs: d.CLUBS || [], sheets,
    avgs: A.leagueAverages(refs), leagueRed: C.leagueRedRate(refs),
    derbies: A.derbySet(code), boost: A.DERBY_BOOST_FOR(code),
  };
  memo.set(code, { at: Date.now(), v });
  return v;
}
export const _fixtures = (code) => league(code).fixtures;
export const _players = (code) => league(code).players;

function refFor(g, name) {
  if (!name) return null;
  const hit = C.matchRefName(name, g.refs.map((r) => r.n));
  return hit ? g.refs.find((r) => r.n === hit) || null : null;
}

/* Everything one fixture is priced with, in the order the pages apply it. */
function context(g, fx) {
  const ref = refFor(g, fx.ref);
  const rf = ref ? C.refCardFactor(ref, g.avgs, {}) : 1;
  const derby = g.derbies.has([fx.h, fx.a].sort().join('|'));
  return { ref, rf, derby, factor: rf * (derby ? g.boost : 1) };
}

function sidePrice(g, fx, club) {
  const ctx = context(g, fx);
  const opp = club === fx.h ? fx.a : fx.h;
  const magnet = A.magnetFor(g.L, g.fixtures, fx, opp).value;
  return { ctx, magnet, rows: A.sideTop(g.players, club, ctx.factor, magnet, g.L.code, fx.r) };
}
export function _sidePrice(code, fixtureId, club) {
  const g = league(code);
  return sidePrice(g, g.fixtures.find((f) => f.id === fixtureId), club).rows;
}

/* Confirmed team sheet: null if none yet, else whether he starts. */
function lineup(g, fx, club, name) {
  const side = g.sheets[String(fx.id)] && g.sheets[String(fx.id)][club];
  if (!side) return { lineup_confirmed: false, starting: null };
  const starts = !!C.matchSquadName(name, side.start || []);
  const bench = !starts && !!C.matchSquadName(name, side.sub || []);
  return { lineup_confirmed: true, starting: starts, on_bench: bench };
}

/* Open = not played AND not yet kicked off. The status alone is not enough:
   the bundled data is only as fresh as the last deploy (data-only commits
   deploy at most every six hours), so a fixture can still read NS after it
   has been played. The clock is the check that cannot go stale. */
function openFx(f) {
  if (!f || C.isPlayed(f) || (f.st && f.st !== 'NS')) return false;
  const t = f.d ? Date.parse(f.d) : NaN;
  return !isFinite(t) || t > Date.now();
}
export const _openFx = openFx;
/* A club's next unplayed fixture by kick-off, whatever round it belongs to:
   a straggler tonight is still his next game. */
function nextFor(g, clubs) {
  return g.fixtures.filter((f) => openFx(f) && (clubs.includes(f.h) || clubs.includes(f.a)))
    .sort((a, b) => String(a.d).localeCompare(String(b.d)))[0] || null;
}
function fixtureLabel(f) { return `${f.h} v ${f.a}`; }

export function roundPicks(code, { matchday, limit = 10 } = {}) {
  const g = league(code);
  const asked = matchday != null && matchday !== '';
  const md = asked ? Number(matchday) : pickRound(g.fixtures);
  if (md == null || !Number.isFinite(md)) return { league: code, matchday: null, picks: [], note: 'No unplayed round in the dataset.' };
  /* Unless a matchday was asked for, unplayed fixtures left over from earlier
     rounds (a postponed game, or tonight's Monday match) are included: a
     reader asking who might be booked next means them too. */
  const fxs = g.fixtures.filter((f) => openFx(f) && (f.r === md || (!asked && f.r < md)));
  const rounds = [...new Set(fxs.map((f) => f.r))].sort((a, b) => a - b);
  const picks = [];
  for (const fx of fxs) {
    for (const club of [fx.h, fx.a]) {
      const { ctx, rows } = sidePrice(g, fx, club);
      for (const c of rows.slice(0, 8)) {
        if (!(c.prob > 0)) continue;
        picks.push({
          player: c.p.n, club, fixture: fixtureLabel(fx), fixture_id: fx.id, kickoff: fx.d,
          prob: r4(c.prob), fair_odds: fair(c.prob), priced_odds: priced(c.prob),
          referee: fx.ref || null, ref_factor: r4(ctx.rf), ref_carded: !!ctx.ref, derby: ctx.derby,
          ...lineup(g, fx, club, c.p.n),
        });
      }
    }
  }
  picks.sort((a, b) => b.prob - a.prob);
  const n = Number.isFinite(Number(limit)) && limit !== null && limit !== '' ? Number(limit) : 10;
  const out = {
    league: code, matchday: md, rounds_included: rounds,
    round_rule: asked ? `Matchday ${md} as asked; only fixtures not yet kicked off.`
      : `The next round is the earliest with at least half its fixtures unplayed (matchday ${md}); `
        + 'unplayed stragglers from earlier rounds are included. Fixtures already kicked off are left out.',
    fixtures: fxs.map((f) => ({ fixture_id: f.id, fixture: fixtureLabel(f), kickoff: f.d, matchday: f.r, referee: f.ref || null })),
    picks: picks.slice(0, Math.max(1, Math.min(50, n))),
  };
  if (!picks.length) out.note = asked ? `No unplayed fixtures in matchday ${md}.` : 'No unplayed fixtures found.';
  return out;
}

function codesFor(code) {
  const c = leagueCode(code);
  if (code && !c) throw new Error(`Unknown league "${code}". Use Premier League, Championship, La Liga or Serie A.`);
  return c ? [c] : A.LEAGUES.map((L) => L.code);
}

export function playerCheck(name, code) {
  const q = fold(name);
  if (!q) throw new Error('Give a player name.');
  /* Tiers, strictest first; the first tier with any hit decides. The desk
     stores most players as initial plus surname, so a full name has to meet
     it through PLDCore.playerKeys, the key every other join uses. */
  const qk = C.playerKeys(name);
  const qw = q.split(' ');
  const tiers = [
    (n, k) => n === q,
    (n, k) => !!(qk && k && qw.length > 1 && (k.full === qk.full || k.initial === qk.initial)),
    (n, k) => qw.every((w) => n.split(' ').includes(w)),
    (n, k) => q.length >= 3 && n.includes(q),
  ];
  let hits = [];
  for (const test of tiers) {
    for (const lc of codesFor(code)) {
      for (const p of league(lc).players) {
        if (test(fold(p.n), C.playerKeys(p.n))) hits.push({ lc, p });
      }
    }
    if (hits.length) break;
  }
  const pick = hits.length === 1 ? hits[0] : null;
  if (!pick) {
    if (!hits.length) throw new Error(`No player matching "${name}". Try the surname as the desk spells it.`);
    return { matches: hits.slice(0, 15).map((h) => ({ player: h.p.n, club: h.p.c, league: h.lc })),
      note: 'Several players match. Ask again with the full name, the league or the club.' };
  }
  const g = league(pick.lc);
  const p = pick.p;
  const fx = nextFor(g, [p.c]);
  if (!fx) return { player: p.n, club: p.c, league: pick.lc, note: 'No unplayed fixture for his club in the dataset.' };
  const { ctx, magnet, rows } = sidePrice(g, fx, p.c);
  const row = rows.find((r) => r.p === p);
  const squad = g.players.filter((x) => x.c === p.c && x._y90 != null);
  const w = C.minuteWeights(squad.map((x) => x.min), 11);
  const prob = row ? row.prob : 0;
  const rated = p._y90 != null && !!row;
  return {
    ...(rated ? {} : { note: 'Not rated: no league minutes this season, so the desk gives him no booking chance. That is a gap in the data, not a 0% chance.' }),
    player: p.n, club: p.c, league: pick.lc, position: p.p || null,
    fixture: fixtureLabel(fx), fixture_id: fx.id, kickoff: fx.d, matchday: fx.r,
    prob: rated ? r4(prob) : null, fair_odds: rated && prob > 0 ? fair(prob) : null, priced_odds: rated && prob > 0 ? priced(prob) : null,
    inputs: {
      minutes: p.min, yellows: p.yc, y90_shrunk: p._y90 == null ? null : r4(p._y90),
      minutes_weight: row ? r4(w[squad.indexOf(p)]) : null,
      referee: fx.ref || null, ref_factor: r4(ctx.rf), ref_carded: !!ctx.ref,
      derby: ctx.derby, derby_boost: ctx.derby ? g.boost : 1,
      opponent_magnet: r4(magnet), ban_factor: C.banRiskFactor(p.lyc, fx.r, pick.lc),
    },
    ...lineup(g, fx, p.c, p.n),
  };
}

function clubMatch(g, raw) {
  const q = PHRASE_ALIASES[fold(raw)] || String(raw || '');
  const qs = fold(q).split(' ').filter(Boolean).map((w) => (w in WORD_ALIASES ? WORD_ALIASES[w] : w)).filter(Boolean);
  if (!qs.length) return [];
  const up = String(q).trim().toUpperCase();
  const code = g.clubs.filter((c) => c.short === up);
  if (code.length) return code;
  const exact = g.clubs.filter((c) => fold(c.name) === fold(q));
  if (exact.length) return exact;
  return g.clubs.filter((c) => {
    const words = fold(c.name).split(' ');
    return qs.every((w) => words.some((x) => x.startsWith(w)));
  });
}

export function fixtureBoard(query, code) {
  const found = [];
  for (const lc of codesFor(code)) for (const c of clubMatch(league(lc), query)) found.push({ lc, c });
  if (found.length > 1) {
    return { matches: found.map((x) => ({ club: x.c.name, code: x.c.short, league: x.lc })),
      note: 'Several clubs match. Ask again with the full club name or its three-letter code.' };
  }
  for (const { lc, c } of found) {
    const g = league(lc);
    const fx = nextFor(g, [c.short]);
    if (!fx) continue;
    const ctx = context(g, fx);
    const home = sidePrice(g, fx, fx.h).rows, away = sidePrice(g, fx, fx.a).rows;
    const m = C.teamCardMarkets(home.map((c) => c.prob), away.map((c) => c.prob), [3.5, 4.5, 5.5]);
    const lamRed = (ctx.ref && ctx.ref.red != null) ? Number(ctx.ref.red) : g.leagueRed;
    const bp = C.bookingPointsMarkets(home.map((c) => c.prob), away.map((c) => c.prob), lamRed, [35.5, 45.5, 55.5]);
    const top = (rows, club) => rows.slice(0, 3).map((c) => ({ player: c.p.n, prob: r4(c.prob), fair_odds: fair(c.prob), ...lineup(g, fx, club, c.p.n) }));
    return {
      league: lc, fixture: fixtureLabel(fx), fixture_id: fx.id, kickoff: fx.d, matchday: fx.r,
      home: fx.h, away: fx.a, referee: fx.ref || null, ref_factor: r4(ctx.rf), ref_carded: !!ctx.ref, derby: ctx.derby,
      exp_cards: r2(m.expected), exp_cards_home: r2(m.expectedHome), exp_cards_away: r2(m.expectedAway),
      p_over_3_5: r4(m.over[3.5]), p_over_4_5: r4(m.over[4.5]), p_over_5_5: r4(m.over[5.5]),
      p_both_carded: r4(m.bothCarded), p_both_two: r4(m.bothTwo),
      exp_booking_points: r2(bp.expected),
      p_points_over_35_5: r4(bp.over[35.5]), p_points_over_45_5: r4(bp.over[45.5]), p_points_over_55_5: r4(bp.over[55.5]),
      top_home: top(home, fx.h), top_away: top(away, fx.a),
    };
  }
  throw new Error(`No unplayed fixture found for "${query}". Use a club name or its three-letter code.`);
}

export function refereeCheck(name, code) {
  if (!name || typeof name !== 'string' || fold(name).length < 3) throw new Error('Give a referee name.');
  const qw = fold(name).split(' ');
  const wordsMatch = (n) => { const w = fold(n).split(' '); return qw.every((x) => w.includes(x)); };
  for (const lc of codesFor(code)) {
    const g = league(lc);
    const ref = refFor(g, name) || g.refs.find((r) => wordsMatch(r.n));
    if (!ref) continue;
    const next = g.fixtures.find((f) => openFx(f) && f.ref && refFor(g, f.ref) === ref);
    return {
      referee: ref.n, league: lc, ref_carded: true, factor: r4(C.refCardFactor(ref, g.avgs, {})),
      matches: ref.matches, yellows_per_game: ref.ypg, reds_per_game: ref.red, fouls_per_game: ref.fpg,
      league_yellows_per_game: g.avgs.avgYpg == null ? null : r2(g.avgs.avgYpg),
      last_season: { matches: ref.lmatches ?? null, yellows_per_game: ref.lypg ?? null },
      next_appointment: next ? { fixture: fixtureLabel(next), kickoff: next.d } : null,
    };
  }
  /* No card record. If he is appointed somewhere, say where: an official
     the desk knows nothing about is still the man in the middle. */
  for (const lc of codesFor(code)) {
    const g = league(lc);
    const next = g.fixtures.filter((f) => openFx(f) && f.ref && (wordsMatch(f.ref) || C.matchRefName(name, [f.ref])))
      .sort((a, b) => String(a.d).localeCompare(String(b.d)))[0];
    if (next) {
      return { referee: next.ref, league: lc, ref_carded: false, factor: 1,
        next_appointment: { fixture: fixtureLabel(next), kickoff: next.d },
        note: 'Appointed, but the desk holds no card record for him, so his games are priced as a neutral referee (factor 1).' };
    }
  }
  return { referee: name, ref_carded: false, factor: 1,
    note: 'No card record for this official in the desk, so the desk prices his games as a neutral referee (factor 1).' };
}
