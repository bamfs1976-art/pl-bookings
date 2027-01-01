/* Flag & Card: the pricing the MCP connector serves.

   NO MATHS LIVES HERE. Every probability is produced by the functions
   scripts/accas.mjs already exports (the one server-side pricing path, which
   `accas.mjs verify` and the guards hold to the desks) and by PLDCore. This
   file only chooses the round, finds the fixture or player someone named, and
   lays the answer out. If a number here ever differs from the desk, this file
   is wrong.

   Two choices that differ from the acca logger, both on purpose:
   - THE ROUND. The logger stays on a round until its last match in turn has
     kicked off (openMatches in scripts/accas.mjs), which for a whole weekend
     can be a round with one match left. A reader asking for "this round" means
     the next real one, so pickRound takes the earliest round with at least half
     its fixtures unstarted, and finished fixtures are never offered.
   - THE DERBY BOOST. The pages apply it to every player in a derby (and
     matchesFor does too); the acca logger does not. The connector answers
     for the pages. */
import { createRequire } from 'node:module';
import * as A from '../../scripts/accas.mjs';

const require = createRequire(import.meta.url);
const C = require('../../assets/core.js');
/* The Premier League page prices through assets/plmodel.js (a fitted model
   on the odds scale, with venue and game-state terms), not the shrink-then-
   hazard path the other desks use. It attaches itself to the global object
   and reads PLDCore from there. */
if (!globalThis.PLDCore) globalThis.PLDCore = C;
require('../../assets/plmodel.js');

const TTL_MS = 5 * 60 * 1000;
const ALIASES = {
  pl: 'PL', epl: 'PL', 'premier league': 'PL', premiership: 'PL', england: 'PL',
  eflc: 'EFLC', championship: 'EFLC', 'efl championship': 'EFLC', 'the championship': 'EFLC',
  ll: 'LL', laliga: 'LL', 'la liga': 'LL', spain: 'LL', primera: 'LL',
  sa: 'SA', seriea: 'SA', 'serie a': 'SA', italy: 'SA',
};
const LEAGUE_NAMES = { PL: 'Premier League', EFLC: 'Championship', LL: 'La Liga', SA: 'Serie A' };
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
  /* The season's absences, one row per man per match he missed. No file, or an
     unreadable or old one, is an empty list: nobody is marked on a guess, and the
     answers say so. */
  const injConst = L.players.replace('_PLAYERS', '_INJURIES');
  let inj = C.injuryList(null);
  try {
    const f = A.loadConsts(L.data.replace('_data.js', '_injuries.js'), [injConst, injConst + '_BUILT']);
    inj = C.injuryList(f[injConst], f[injConst + '_BUILT']);
  } catch (_) { /* no list */ }
  const injuries = inj.rows;
  /* Who has played this season. Missing or unreadable, the squad file goes by
     itself, as on the pages. */
  let ledger = null;
  const bookConst = L.players.replace('_PLAYERS', '_BOOKINGS');
  try { ledger = A.loadConsts(L.data.replace('_data.js', '_bookings.js'), [bookConst])[bookConst] || null; } catch (_) { ledger = null; }
  let pl = null, plDraw = null;
  if (code === 'PL') {
    /* Built exactly as /today builds it (today.html, L.pl). */
    const st = A.loadConsts('data/pl_fxstats.js', ['PL_FXSTATS']).PL_FXSTATS || {};
    plDraw = C.drawTable(fixtures, st);
    pl = globalThis.PLModel.create({
      model: A.loadConsts('data/model.js', ['CARD_MODEL']).CARD_MODEL,
      sim: A.loadConsts('data/sim_model.js', ['SIM_MODEL']).SIM_MODEL,
      refs, players, ledger, fixtures, injuries, magnet: (opp) => C.magnetFactor(plDraw, opp).value,
    });
  }
  const v = {
    L, players, fixtures, refs, clubs: d.CLUBS || [], sheets, injuries, noList: inj.ok ? {} : { note_injuries: C.injuryNote([LEAGUE_NAMES[code]]) }, pl, plDraw,
    shareMin: pl ? pl.shareMin : C.shareMinutes(players, ledger, fixtures),
    avgs: A.leagueAverages(refs), leagueRed: C.leagueRedRate(refs),
    derbies: A.derbySet(code), boost: A.DERBY_BOOST_FOR(code),
  };
  memo.set(code, { at: Date.now(), v });
  return v;
}
export const _fixtures = (code) => league(code).fixtures;
export const _players = (code) => league(code).players;
export const _sheets = (code) => league(code).sheets;
export const _injuries = (code) => league(code).injuries;

function refFor(g, name) {
  if (!name) return null;
  const hit = C.matchRefName(name, g.refs.map((r) => r.n));
  return hit ? g.refs.find((r) => r.n === hit) || null : null;
}

/* Everything one fixture is priced with, in the order the pages apply it. */
function context(g, fx) {
  const ref = refFor(g, fx.ref);
  if (g.pl) {
    const derby = g.pl.isDerby(fx.h, fx.a);
    return { ref, rf: ref ? g.pl.refFactor(ref) : 1, derby, factor: null };
  }
  const rf = ref ? C.refCardFactor(ref, g.avgs, {}) : 1;
  const derby = g.derbies.has([fx.h, fx.a].sort().join('|'));
  return { ref, rf, derby, factor: rf * (derby ? g.boost : 1) };
}

/* A confirmed team sheet, as the pages read it: PLDCore.lineupRoles over the
   club's squad, null when there is no sheet or it does not fully resolve. */
function rolesFor(g, fx, club) {
  const sheet = g.sheets[String(fx.id)] && g.sheets[String(fx.id)][club];
  if (!sheet) return null;
  return C.lineupRoles(sheet, g.players.filter((p) => p.c === club).map((p) => p.n));
}
/* BOTH SIDES OR NEITHER, the pages' rule: a match total priced half off a
   real XI and half off last season's minutes answers two questions. */
function fixtureRoles(g, fx) {
  const h = rolesFor(g, fx, fx.h), a = rolesFor(g, fx, fx.a);
  return h && a ? { [fx.h]: h, [fx.a]: a } : null;
}

function sidePrice(g, fx, club, useXi = true) {
  const ctx = context(g, fx);
  const opp = club === fx.h ? fx.a : fx.h;
  const roles = useXi ? fixtureRoles(g, fx) : null;
  const r = roles ? roles[club] : null;
  if (g.pl) {
    /* Each man's chance in this match, from the board the total is made of, as
       the shared pages show it. `full` is his chance over a full match, which is
       what the Premier League page shows. A team sheet moves the first, not the
       second. */
    const b = g.pl.board(fx.h, fx.a, ctx.ref, ctx.derby, undefined, undefined,
      roles && { home: roles[fx.h], away: roles[fx.a] }, fx.r, fx.id);
    const side = b ? b[club === fx.h ? 'home' : 'away'] : { ps: [], all: [] };
    const rows = side.all.map((c) => ({ ...c, role: r ? (r[c.p.n] || null) : undefined }))
      .sort((x, y) => y.prob - x.prob);
    return { ctx, magnet: C.magnetFactor(g.plDraw, opp).value, rows, ps: side.ps, xi: !!roles, roles };
  }
  const magnet = A.magnetFor(g.L, g.fixtures, fx, opp).value;
  /* The pages' own sums. `ps` has the men who are in the total and on no list. */
  const side = C.sideCards({ players: g.players, share: g.shareMin, club, factor: ctx.factor, opponent: magnet, roles: r, injuries: g.injuries, fxId: fx.id }) || { ps: [], all: [] };
  const rows = side.all.map((x) => ({ ...x, ...(r ? { role: r[x.p.n] || null } : {}) })).sort((a, b) => b.prob - a.prob);
  return { ctx, magnet, rows, ps: side.ps, xi: !!r, roles };
}
export const _price = sidePrice;
/* The chances a side's totals are added up from. Every row allows for his minutes
   already, so nothing here weighs them again. A side says what it added up, men who
   are on no list included. */
export function _sideChances(sp, roles, scale) {
  if (sp.ps) return sp.ps;
  const ps = sp.rows.map((x) => x.prob);
  return roles ? C.fillUnknownStarter(ps, sp.rows.map((x) => roles[x.p.n] || null), roles, scale) : ps;
}
/* The Premier League's full-match chance, under its own name. The other leagues'
   rows have none. */
const fullMatch = (row) => (row && row.full != null ? { prob_full_match: r4(row.full) } : {});
/* The chance he plays at all. A team sheet settles it, so then there is none. */
const chancePlays = (row) => (row && row.plays != null && row.role === undefined ? { chance_plays: r4(row.plays) } : {});
export function _sidePrice(code, fixtureId, club, useXi = true) {
  const g = league(code);
  return sidePrice(g, g.fixtures.find((f) => f.id === fixtureId), club, useXi);
}

/* Team-sheet status for one player, from the same resolved roles. */
function lineup(g, fx, club, name) {
  const roles = fixtureRoles(g, fx);
  if (!roles) {
    const any = g.sheets[String(fx.id)];
    return any ? { lineup_confirmed: false, starting: null, note_lineup: 'A team sheet is in but did not fully match the squad, so prices use season minutes.' }
      : { lineup_confirmed: false, starting: null };
  }
  const role = roles[club][name] || null;
  const starting = _starting(roles[club], name);
  return { lineup_confirmed: true, starting, on_bench: role === 'sub',
    ...(starting === null ? { note_lineup: 'He is not named on the team sheet we have. One starter on it is not in our list.' } : {}) };
}
export const _lineup = lineup;
/* Null when the sheet does not name him and one of its starters is not in our
   list: no surname links the two, but that is not proof. */
export function _starting(roles, name) {
  return roles[name] ? roles[name] === 'start' : C.unknownStarters(roles) ? null : false;
}

/* ---- who is not playing ----
   The pages show an OUT or DOUBT chip beside the price and leave the choice to
   the reader. A pick list handed to an assistant has no chip to see, so here a
   man the feed says is OUT leaves the lists and gets no price of his own. A
   DOUBT stays, flagged, at a lower chance. The totals allow for both: the minutes
   those men leave go to their team-mates (PLDCore.playingShares).

   The join is PLDCore.unavailable, this fixture's rows only. ONE ROW THAT FITS
   TWO SQUAD PLAYERS DROPS NEITHER: a chip on the wrong man is a nuisance, but
   dropping the wrong man hides a real price. */
export function _availability(squad, rows, fxId, p) {
  const rec = C.unavailable(p.n, p.c, rows, fxId, squad.filter((x) => x.c === p.c).map((x) => x.n));
  if (!rec) return null;
  return { status: C.availabilityLabel(rec).out ? 'OUT' : 'DOUBT', reason: rec.reason || null };
}
/* A confirmed team sheet is newer than the feed: if he is named, he is fit. */
function availability(g, fx, p) {
  const roles = fixtureRoles(g, fx);
  if (roles && roles[p.c] && roles[p.c][p.n]) return null;
  return _availability(g.players, g.injuries, fx.id, p);
}
/* One side's rows split into those who can play and those who are out. When a
   starter is not in our list, a man the sheet does not name is neither: he is
   not offered as a pick. */
export function _splitOut(g, fx, rows) {
  const playing = [], out = [], roles = fixtureRoles(g, fx);
  for (const c of rows) {
    const a = availability(g, fx, c.p);
    const r = roles && roles[c.p.c];
    if (a && a.status === 'OUT') out.push({ player: c.p.n, club: c.p.c, reason: a.reason });
    else if (!(C.unknownStarters(r) && !r[c.p.n])) playing.push({ ...c, availability: a });
  }
  return { playing, out };
}
/* False means the feed names nobody for this match, which is what an unchecked
   match looks like too. It is not a clean bill of health. */
const availabilityListed = (g, fx) => g.injuries.some((r) => r.fx === fx.id);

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
  const picks = [], outBy = new Map(fxs.map((f) => [f.id, []]));
  for (const fx of fxs) {
    for (const club of [fx.h, fx.a]) {
      const { ctx, rows } = sidePrice(g, fx, club);
      const { playing, out } = _splitOut(g, fx, rows);
      outBy.get(fx.id).push(...out);
      for (const c of playing.slice(0, 8)) {
        if (!(c.prob > 0)) continue;
        picks.push({
          player: c.p.n, club, fixture: fixtureLabel(fx), fixture_id: fx.id, kickoff: fx.d,
          prob: r4(c.prob), ...fullMatch(c), fair_odds: fair(c.prob), priced_odds: priced(c.prob),
          referee: fx.ref || null, ref_factor: r4(ctx.rf), ref_carded: !!ctx.ref, derby: ctx.derby,
          ...lineup(g, fx, club, c.p.n), availability: c.availability,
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
    fixtures: fxs.map((f) => ({ fixture_id: f.id, fixture: fixtureLabel(f), kickoff: f.d, matchday: f.r, referee: f.ref || null,
      out: outBy.get(f.id), availability_listed: availabilityListed(g, f) })),
    picks: picks.slice(0, Math.max(1, Math.min(50, n))),
  };
  Object.assign(out, g.noList);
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
  const sp = sidePrice(g, fx, p.c);
  const { ctx, magnet, rows } = sp;
  const row = rows.find((r) => r.p === p);
  const prob = row ? row.prob : 0;
  const avail = availability(g, fx, p);
  const isOut = !!avail && avail.status === 'OUT';
  const rated = !isOut && !!row && (g.pl ? prob != null : p._y90 != null);
  const isHome = fx.h === p.c;
  /* `minutes` is what his rate comes from. For a man up from the division below
     that is last season, and his share of a match is not. */
  const from = !g.pl && row ? row : { yc: p.yc, mins: p.min, y90: p._y90 };
  const counted = g.shareMin(p) === from.mins ? {} : { minutes_counted: g.shareMin(p) };
  let inputs;
  if (g.pl) {
    const sim = g.pl.simFor(fx.h, fx.a);
    inputs = {
      engine: 'Premier League page model (assets/plmodel.js): season base price, then referee, derby, venue, game state, opponent and ban terms on the odds scale, then his chance of playing and his share of the match if he does',
      minutes: p.min, yellows: p.yc,
      ...counted,
      minutes_weight: row && row.full > 0 ? r4(row.prob / row.full) : null, ...chancePlays(row),
      base_prob: row ? r4(g.pl.pModelBase(p)) : null,
      referee: fx.ref || null, ref_factor: r4(ctx.rf), ref_carded: !!ctx.ref,
      derby: ctx.derby, derby_factor: ctx.derby ? 1.08 : 1,
      venue_factor: r4(typeof C.venueFactor === 'function' ? C.venueFactor(isHome) : 1),
      game_state_factor: (() => { const c = g.pl.chaseFor(sim, isHome); return c == null ? null : r4(c); })(),
      opponent_magnet: r4(magnet), ban_factor: g.pl.banFactor(p, fx.r),
    };
  } else {
    inputs = {
      engine: sp.xi ? 'season rate shrunk to his position, over the confirmed XI\'s minutes' : 'season rate shrunk to his position, over his minutes if he plays, times his chance of playing',
      minutes: from.mins, yellows: from.yc, ...counted, y90_shrunk: from.y90 == null ? null : r4(from.y90),
      minutes_weight: row ? r4(row.weight) : null, ...chancePlays(row),
      referee: fx.ref || null, ref_factor: r4(ctx.rf), ref_carded: !!ctx.ref,
      derby: ctx.derby, derby_boost: ctx.derby ? g.boost : 1,
      opponent_magnet: r4(magnet), ban_factor: C.banRiskFactor(p.lyc, fx.r, pick.lc),
    };
  }
  return {
    ...(rated ? {} : { note: isOut
      ? `Out of this match${avail.reason ? ` (${avail.reason})` : ''}, so the desk gives him no price.`
      : g.pl
      ? 'Not rated: no usable record this season, or flagged unavailable, so the desk gives him no price. That is not a 0% chance.'
      : p._y90 == null && Number(g.shareMin(p)) > 0
      ? 'Not rated: he has played this season but has no usable record, so he counts in the match total at the average for his position and has no chance of his own.'
      : 'Not rated: no league minutes this season, so the desk gives him no booking chance. That is a gap in the data, not a 0% chance.' }),
    player: p.n, club: p.c, league: pick.lc, position: p.p || null,
    fixture: fixtureLabel(fx), fixture_id: fx.id, kickoff: fx.d, matchday: fx.r,
    prob: rated ? r4(prob) : null, ...(rated ? fullMatch(row) : {}), fair_odds: rated && prob > 0 ? fair(prob) : null, priced_odds: rated && prob > 0 ? priced(prob) : null,
    inputs,
    ...lineup(g, fx, p.c, p.n), availability: avail, ...g.noList,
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
    const hs = sidePrice(g, fx, fx.h), as = sidePrice(g, fx, fx.a);
    const home = hs.rows, away = as.rows;
    const hr = hs.roles && hs.roles[fx.h], ar = as.roles && as.roles[fx.a];
    const hv = _sideChances(hs, hr, C.unlistedScale(hr, fx.h, g.players));
    const av = _sideChances(as, ar, C.unlistedScale(ar, fx.a, g.players));
    const unlisted = C.unknownStarters(hr) + C.unknownStarters(ar);
    const m = C.teamCardMarkets(hv, av, [3.5, 4.5, 5.5]);
    const lamRed = (ctx.ref && ctx.ref.red != null) ? Number(ctx.ref.red) : g.leagueRed;
    const bp = C.bookingPointsMarkets(hv, av, lamRed, [35.5, 45.5, 55.5]);
    const hp = _splitOut(g, fx, home), ap = _splitOut(g, fx, away);
    const out = [...hp.out, ...ap.out];
    const top = (rows, club) => rows.slice(0, 3).map((c) => ({ player: c.p.n, prob: r4(c.prob), ...fullMatch(c), fair_odds: fair(c.prob), ...lineup(g, fx, club, c.p.n), availability: c.availability }));
    return {
      league: lc, fixture: fixtureLabel(fx), fixture_id: fx.id, kickoff: fx.d, matchday: fx.r,
      home: fx.h, away: fx.a, referee: fx.ref || null, ref_factor: r4(ctx.rf), ref_carded: !!ctx.ref, derby: ctx.derby,
      exp_cards: r2(m.expected), exp_cards_home: r2(m.expectedHome), exp_cards_away: r2(m.expectedAway),
      p_over_3_5: r4(m.over[3.5]), p_over_4_5: r4(m.over[4.5]), p_over_5_5: r4(m.over[5.5]),
      p_both_carded: r4(m.bothCarded), p_both_two: r4(m.bothTwo),
      exp_booking_points: r2(bp.expected),
      p_points_over_35_5: r4(bp.over[35.5]), p_points_over_45_5: r4(bp.over[45.5]), p_points_over_55_5: r4(bp.over[55.5]),
      top_home: top(hp.playing, fx.h), top_away: top(ap.playing, fx.a),
      out, availability_listed: availabilityListed(g, fx),
      ...(out.length ? { note_out: 'Players listed in out are left off the top risks. The match totals give most of their minutes to their team-mates until the team sheets are confirmed.' } : {}),
      ...g.noList,
      ...(unlisted ? { starters_not_listed: unlisted, note_lineup: 'A starter who is not in our list counts in the match totals at an average chance, or a goalkeeper\'s if he is the goalkeeper. Players that team sheet does not name are left off the top risks.' } : {}),
      priced_off: hs.xi ? 'confirmed team sheets' : 'season minutes and the injury list (no confirmed team sheets yet)',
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
