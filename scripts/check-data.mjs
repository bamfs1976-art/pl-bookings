// CI guard: the dataset ships as data/pl_data.js (loaded by index.html via
// <script src>), never as inline consts. Asserts the generated file parses
// with sane counts and that index.html has not regrown an inline copy.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dataSrc = readFileSync(join(root, 'data', 'pl_data.js'), 'utf8');
const ctx = {};
vm.createContext(ctx);
vm.runInContext(dataSrc + '\n;({CLUBS, PL_PLAYERS, REFS})', ctx);
const { CLUBS, PL_PLAYERS, REFS } = vm.runInContext('({CLUBS, PL_PLAYERS, REFS})', ctx);

// Tightened 2026-08-01. The old ">=400 players, >=1 EFL row" was loose enough
// to hide a real hole. Note the "528 players / 72 EFL" figure in docs/audit-2026-07.md was
// never real: those 72 rows were 6 unique forwards repeated 12x each, and the
// de-dup in 6ffde1e correctly collapsed them to 6. So the promoted clubs have
// never had a defender or midfielder in this dataset — a count assert alone
// can't see that, which is why the per-club and per-position floors below are
// the load-bearing ones.
assert.ok(Array.isArray(PL_PLAYERS) && PL_PLAYERS.length >= 450,
  `expected >=450 players in data/pl_data.js, got ${PL_PLAYERS && PL_PLAYERS.length} — re-run the harvest (data/harvest.py + build_pl_data.py)`);
assert.equal(CLUBS.length, 20, `expected 20 clubs, got ${CLUBS.length}`);
assert.ok(Array.isArray(REFS) && REFS.length >= 10,
  `expected >=10 referees, got ${REFS && REFS.length}`);

/* EVERY REFEREE HAS A NAME. The referee is the largest multiplier the desk
   applies and it is joined by exact name — a blank or whitespace name matches
   no fixture, so the official silently prices at neutral and the row still
   counts towards REFS.length above. A referee table can be the right size and
   useless. */
const nameless = REFS.filter((r) => !r || typeof r.n !== 'string' || !r.n.trim());
assert.equal(nameless.length, 0,
  `${nameless.length} referee row(s) have no name — they can never join to a ` +
  'fixture, so those matches price at a neutral official');

/* THE RATE IS DERIVABLE FROM THE COUNTS IT CAME FROM.
   The brief asked for "no player over a 100% card rate". Taken literally that
   would be `y < 1`, and it is the wrong test: Dário Essugo reads 6.92 yellows
   per 90 because he was booked twice in 26 minutes. That is arithmetic, not a
   fault — it is precisely what the low-sample flag and the shrinkage exist to
   handle, and rejecting it would throw away real rows.
   What IS a fault is a rate that does not follow from the counts beside it:
   minutes read as zero, a season total read as a rate, a column misaligned.
   That is what this catches, and it catches it however large or small the
   number happens to look. */
const inconsistent = PL_PLAYERS.filter((p) => {
  if (p.y == null || !(Number(p.min) > 0)) return false;
  return Math.abs(p.yc / (p.min / 90) - p.y) > 0.02;      /* published to 3dp */
});
assert.equal(inconsistent.length, 0,
  `${inconsistent.length} player(s) have a card rate that does not follow from ` +
  `their own yellow count and minutes ` +
  `(${inconsistent.slice(0, 3).map((p) => `${p.n}: ${p.y} vs ${p.yc}/${p.min}`).join(', ')})`);

/* An impossible rate is only impossible with the minutes to back it. A player
   over one card per 90 with a full season behind him would be a parsing
   fault; the same rate over 26 minutes is a footballer having a bad half hour.
   So the threshold is applied where the sample can carry it — and every such
   row must be flagged low-sample, because that flag is what stops it topping
   a ranking it has not earned. */
/* FROM 450 MINUTES, not from the low-sample floor. The floor scales with the
   season being played (180 minutes six rounds in), and a real player can card
   more than once per 90 over that much football: on 11 October 2026 Matt Crooks
   had 3 yellows in 204 minutes and Jacob Murphy 3 in 182, both confirmed round
   by round in the bookings ledger. Five full matches at that rate is still the
   parsing fault this exists to catch. */
/* UNLESS THE LEDGER SAYS IT HAPPENED. On 23 November 2026 Matt Crooks reached
   5 yellows in exactly 450 minutes, 1.00 a 90, and the bookings ledger
   confirms all five, round by round (1, 4, 5, 6 and 9). A parsing fault is a
   rate the match record does not back up; a rate it does back up is a
   footballer. So a high rate passes when the ledger, joined through the same
   unique-or-nothing name rule the desks use, holds at least that many cards
   for him at his club. The ledger can hold one man under two spellings, so
   every matching row counts. */
const ledgerCtx = vm.createContext({});
vm.runInContext(readFileSync(join(root, 'data', 'pl_bookings.js'), 'utf8') + ';this.L=PL_BOOKINGS;', ledgerCtx);
const LEDGER = ledgerCtx.L || { players: [] };
const C = createRequire(import.meta.url)('../assets/core.js');
const ledgerCards = (p) => (LEDGER.players || [])
  .filter((r) => r.c === p.c && (r.n === p.n || C.matchSquadName(r.n, [p.n]) === p.n))
  .reduce((s, r) => s + Object.values(r.rds || {}).reduce((a, b) => a + (Number(b) || 0), 0), 0);
const unflagged = PL_PLAYERS.filter((p) => p.y != null && Number(p.y) >= 1 && !p.ls
  && Number(p.min) >= 450 && ledgerCards(p) < Number(p.yc));
assert.equal(unflagged.length, 0,
  `${unflagged.length} player(s) card more than once per 90 without a ` +
  'low-sample flag — either the rate is wrong or the flag is (' +
  unflagged.slice(0, 5).map((p) => `${p.c} ${p.n}: ${p.yc} yc in ${p.min} min, y ${p.y}`).join('; ') + ')');

/* And the same shape of fault in minutes: a rate computed from zero minutes is
   not a rate. */
const ratedNoMinutes = PL_PLAYERS.filter((p) => p.y != null && !(Number(p.min) > 0));
assert.equal(ratedNoMinutes.length, 0,
  `${ratedNoMinutes.length} player(s) have a card rate but no minutes`);
// Promoted-club coverage is counted by CLUB, not by basis. The old assert here
// wanted 40 EFL rows, which could only ever be met by a Championship harvest
// that returns full squads — and it doesn't; it returns whoever cleared its
// minutes floor, which was six forwards. The squads are now filled from the
// free FPL feed with the rates left null (basis NEW), so what matters is that
// the three clubs have real squads, whatever each row's form came from.
const PROMOTED = ['COV', 'HUL', 'IPS'];
const efl = PL_PLAYERS.filter((p) => p.b === 'EFL').length;
const promotedRows = PL_PLAYERS.filter((p) => PROMOTED.includes(p.c)).length;
assert.ok(promotedRows >= 60,
  `expected >=60 promoted-club player rows across ${PROMOTED.join('/')}, got ${promotedRows} — ` +
  `run data/harvest_fpl_squads.py, then rebuild with data/build_pl_data.py`);

// The basis vocabulary is closed. A fourth value would silently render as no
// chip at all, which is how a player with no form comes to look like one with
// average form.
const BASES = new Set(['PL', 'EFL', 'NEW']);
const oddBasis = [...new Set(PL_PLAYERS.map((p) => p.b))].filter((b) => !BASES.has(b));
assert.equal(oddBasis.length, 0,
  `unknown player basis values: ${oddBasis.join(', ')} — expected one of ${[...BASES].join(', ')}`);

// The load-bearing one. NEW means "no card record yet", so its rates must be
// null and never zero: a zero yellow rate would rank a player the calmest
// defender in the division and put him top of every "safe" screen, which is a
// worse error than leaving him out was.
const fakedNew = PL_PLAYERS.filter((p) => p.b === 'NEW' &&
  (p.y != null || p.f != null || p.r != null || p.yc != null));
assert.equal(fakedNew.length, 0,
  `${fakedNew.length} NEW rows carry a rate instead of null (e.g. ${fakedNew.slice(0, 3).map((p) => `${p.c} ${p.n}`).join(', ')}) — ` +
  `a fabricated zero rates a player who has never played as the calmest in the league`);

// NEW used to exist ONLY because the promoted clubs had no other source, so
// any NEW row elsewhere meant a harvest had fallen through to the wrong feed
// and this asserted none. That stopped being true when the squads began being
// reconciled against the FPL feed: a signing at any of the twenty arrives with
// no form and is NEW by the same definition — "in this league, no card record
// yet" — and a transfer window produces plenty of them.
//
// The failure the old assertion was written for is still real and still worth
// catching: a club whose ENTIRE squad fell through to the formless fill, which
// would price nobody there and say nothing. That is a majority, not a
// handful — so the shape is now a ceiling per club rather than zero overall.
const bySquad = new Map();
for (const p of PL_PLAYERS) {
  const d = bySquad.get(p.c) || { all: 0, neu: 0 };
  d.all++;
  if (p.b === 'NEW') d.neu++;
  bySquad.set(p.c, d);
}
const fellThrough = [...bySquad.entries()]
  .filter(([c, d]) => !PROMOTED.includes(c) && d.neu > d.all / 2)
  .map(([c, d]) => `${c} (${d.neu}/${d.all})`);
assert.equal(fellThrough.length, 0,
  `established clubs whose squad is mostly formless NEW rows: ${fellThrough.join(', ')} — ` +
  'a few signings is a transfer window, a majority is a harvest that fell ' +
  'through to the FPL fill and priced nobody');

// The one that actually bites: a squad can only go missing club by club, and
// a club with a handful of rows is worse than useless in a risk table — it
// silently under-rates exactly the defenders and holding midfielders the
// promoted sides are picked for.
const squads = new Map();
for (const p of PL_PLAYERS) squads.set(p.c, (squads.get(p.c) || 0) + 1);
const thin = [...squads.entries()].filter(([, n]) => n < 15).sort((a, b) => a[1] - b[1]);
assert.equal(thin.length, 0,
  `clubs with under 15 players in data/pl_data.js: ${thin.map(([c, n]) => `${c} (${n})`).join(', ')} — ` +
  `the harvest is incomplete; every club needs a full squad before this ships`);
const missingClub = CLUBS.filter((c) => !squads.has(c.short)).map((c) => c.short);
assert.equal(missingClub.length, 0,
  `clubs with no players at all: ${missingClub.join(', ')}`);

// A club's `img` is its BADGE. Three harvesters feed this one field and two
// of them once filled it with the player's face, so Coventry, Hull and Ipswich
// shipped a squad member's headshot as the club crest — visible on the live
// page, invisible to every other check here. Nothing about a photo URL is
// malformed; it is just the wrong picture, which is why it needs saying out
// loud rather than being caught by a shape assertion.
const faces = CLUBS.filter((c) => c.img && /\/(players|photos)\//.test(c.img))
  .map((c) => `${c.short} -> ${c.img}`);
assert.equal(faces.length, 0,
  `clubs whose crest is a player photo, not a badge:\n  ${faces.join('\n  ')}`);

// A squad of only forwards is a harvest that half-failed. Bookings come from
// defenders and holding midfielders, so a club with no DF/MF row is actively
// misleading in a card-risk table, not merely incomplete.
const shapeless = [];
for (const c of CLUBS) {
  const squad = PL_PLAYERS.filter((p) => p.c === c.short);
  if (!squad.length) continue;
  const positions = new Set(squad.map((p) => p.p));
  if (!positions.has('DF') || !positions.has('MF')) {
    shapeless.push(`${c.short} (${[...positions].join('/') || 'none'})`);
  }
}
assert.equal(shapeless.length, 0,
  `clubs with no defenders or midfielders: ${shapeless.join(', ')} — ` +
  `a forwards-only squad under-rates exactly the players who collect cards`);

// No duplicate (club, name) rows — a repeated player in a prediction product
// reads as a data bug and erodes trust. The generator de-dupes; this guards
// the shipped file against a regression.
const keyCounts = new Map();
for (const p of PL_PLAYERS) {
  const k = `${p.c}|${p.n}`;
  keyCounts.set(k, (keyCounts.get(k) || 0) + 1);
}
const dups = [...keyCounts.entries()].filter(([, n]) => n > 1);
assert.equal(dups.length, 0,
  `duplicate player rows in data/pl_data.js: ${dups.map(([k, n]) => `${k} ×${n}`).join(', ')}`);

// Schema: every player carries the fouls-won slot (fw), null until a harvest
// with the fouls-drawn field populates it. Guards generator/data drift.
const missingFw = PL_PLAYERS.filter((p) => !('fw' in p)).length;
assert.equal(missingFw, 0, `${missingFw} player rows missing the fw (fouls won) field`);

// Each of the three promoted clubs must be flagged EFL (clearly separated
// from the 17 Premier League clubs in the shipped data). At CLUB level EFL
// means "not on Premier League data", which stays true once most of the squad
// is NEW — the club aggregate is withheld either way, and the EFL/NEW
// distinction lives on the player row where it changes what to believe.
//
// UNTIL THE FORM FLIPS. From round six the Premier League form is the season
// being played, and the promoted clubs have a Premier League record of their
// own in it; the build then labels a club PL when its rated rows are mostly PL
// (club_basis). So the rule is the one that holds both sides of the flip: a
// promoted club is PL only when most of its rated players are, and whichever
// label it carries, the club aggregate follows it.
for (const short of PROMOTED) {
  const club = CLUBS.find((c) => c.short === short);
  assert.ok(club, `promoted club ${short} is missing from CLUBS`);
  const rows = PL_PLAYERS.filter((p) => p.c === short && (p.b === 'PL' || p.b === 'EFL'));
  const pl = rows.filter((p) => p.b === 'PL').length;
  const want = pl && pl >= rows.length - pl ? 'PL' : 'EFL';
  assert.equal(club.basis, want,
    `promoted club ${short} is flagged ${club.basis} with ${pl} of ${rows.length} rated rows on PL form`);
  if (club.basis === 'EFL') {
    assert.equal(club.ca, null, `promoted club ${short} must not ship a team cards-against rate`);
    assert.equal(club.fm, null, `promoted club ${short} must not ship a team fouls-per-match rate`);
  }
}

// EVERY PL-basis club's cards-against is a per-GAME rate. Dividing a few
// weeks' yellows by 38 (the completed-season divisor) produced 0.21 for
// Arsenal on 11 October 2026. The floor is 0.4, not 0.7: six games in, a
// real club can be quiet (Coventry 0.67 on 13 October, with cards following
// players who moved), while the /38 fault lands near 0.2.
const oddCa = CLUBS.filter((c) => c.basis === 'PL' && !(c.ca >= 0.4 && c.ca <= 4));
assert.equal(oddCa.length, 0,
  `club cards-against outside 0.4-4 a game: ${oddCa.map((c) => `${c.short} ${c.ca}`).join(', ')}`);

const histSrc = readFileSync(join(root, 'data', 'ref_history.js'), 'utf8');
const hctx = {};
vm.createContext(hctx);
vm.runInContext(histSrc, hctx);
const REF_HISTORY = vm.runInContext('REF_HISTORY', hctx);
// The history starts at the 26-season epldata baseline and GROWS as
// data/extend_ref_history.py merges finished seasons, so assert a floor and
// the invariants rather than an exact count.
assert.ok(REF_HISTORY.seasons.length >= 26,
  `expected >=26 historical seasons (the 1992/93-2017/18 baseline), got ${REF_HISTORY.seasons.length}`);
assert.ok(REF_HISTORY.refs.length >= 40,
  `expected >=40 historical referees, got ${REF_HISTORY.refs.length}`);
// Spread into host arrays and compare as strings: the objects come from a vm
// realm, so deepStrictEqual would trip on prototype identity, not content.
const histLabels = [...REF_HISTORY.seasons].map((s) => s.s);
assert.equal(new Set(histLabels).size, histLabels.length,
  'duplicate season in ref_history.js — the extend script should replace, not append');
assert.equal(histLabels.join('|'), [...histLabels].sort().join('|'),
  'ref_history.js seasons are not in chronological order');
assert.equal(histLabels[0], '1992/93',
  `history should still start at the 1992/93 baseline, got ${histLabels[0]}`);
assert.ok(REF_HISTORY.seasons.every((s) => s.ypg > 0 && s.g > 0),
  'a historical season has a non-positive cautions-per-game or game count');
assert.ok(REF_HISTORY.span.endsWith(histLabels[histLabels.length - 1]),
  `span "${REF_HISTORY.span}" does not match the last season ${histLabels[histLabels.length - 1]}`);

// Head-to-head card history (data/build_h2h.py). Public-domain match
// records, so the shape is guaranteed; assert it stays sane and that the
// counting rule has not silently changed from yellows to all cards.
const h2hCtx = {};
vm.createContext(h2hCtx);
vm.runInContext(readFileSync(join(root, 'data', 'h2h.js'), 'utf8'), h2hCtx);
const H2H = vm.runInContext('H2H', h2hCtx);
assert.ok(H2H && H2H.pairs && H2H.meta, 'data/h2h.js missing {meta, pairs}');
assert.ok(H2H.meta.meetings >= 500,
  `expected >=500 head-to-head meetings, got ${H2H.meta.meetings}`);
assert.ok(H2H.meta.pairs >= 100,
  `expected >=100 club pairs with history, got ${H2H.meta.pairs}`);
// A yellows-only average lands near 4 a game. If this drifts past 6 the
// build has started counting reds, or booking points, into the same field.
assert.ok(H2H.meta.leagueAvgYellows > 2.5 && H2H.meta.leagueAvgYellows < 6,
  `h2h league average ${H2H.meta.leagueAvgYellows} implausible for yellows-only counting`);
for (const [k, p] of Object.entries(H2H.pairs)) {
  assert.ok(p.n > 0 && p.avg >= 0 && p.o45 >= 0 && p.o45 <= 1, `h2h pair ${k} has impossible values`);
  const [x, y] = k.split('|');
  assert.ok(x < y, `h2h pair key ${k} is not in sorted order — lookups will miss`);
}

// Card/fouls model (scripts/build-model.mjs). Assert the shape the app depends on.
const mctx = {};
vm.createContext(mctx);
vm.runInContext(readFileSync(join(root, 'data', 'model.js'), 'utf8'), mctx);
const MODEL = vm.runInContext('CARD_MODEL', mctx);
assert.ok(MODEL && MODEL.glm && MODEL.glm.weights && MODEL.glm.intercept != null,
  'data/model.js missing a glm {intercept, weights}');
for (const key of ['yc90', 'foul90']) assert.ok(Number.isFinite(MODEL.glm.weights[key]), `model glm weight ${key} not finite`);
assert.ok(MODEL.shrink && MODEL.shrink.strengthMatches > 0 && MODEL.shrink.ycMean && MODEL.shrink.foulMean,
  'data/model.js missing shrinkage priors');
assert.ok(MODEL.twoStage && MODEL.twoStage.baseHazard > 0, 'data/model.js missing twoStage.baseHazard');
assert.ok(MODEL.nbFouls && MODEL.nbFouls.dispersion > 0, 'data/model.js missing nbFouls.dispersion');
assert.ok(MODEL.baseRate > 0.05 && MODEL.baseRate < 0.4, `model baseRate ${MODEL.baseRate} implausible`);

// The match model (scripts/build-sim-model.mjs), vendored from Plsimulator.
// The desk degrades cleanly without it, so nothing here is fatal-by-absence —
// but a file that IS present and wrong would quietly misprice the game-state
// factor on every fixture, so what ships is checked hard.
const sctx = {};
vm.createContext(sctx);
vm.runInContext(readFileSync(join(root, 'data', 'sim_model.js'), 'utf8'), sctx);
const SIM_MODEL = vm.runInContext('SIM_MODEL', sctx);
assert.ok(SIM_MODEL && SIM_MODEL.teams && SIM_MODEL.constants,
  'data/sim_model.js missing teams/constants — re-run scripts/build-sim-model.mjs');
for (const key of ['BASE_H', 'BASE_A', 'DC_RHO']) {
  assert.ok(Number.isFinite(SIM_MODEL.constants[key]), `sim model constant ${key} not finite`);
}
assert.ok(SIM_MODEL.constants.DC_RHO < 0 && SIM_MODEL.constants.DC_RHO > -0.5,
  `sim model DC_RHO ${SIM_MODEL.constants.DC_RHO} outside the plausible fitted range`);
// Every club the desk lists must be rated, or that club's fixtures silently
// lose the game-state factor. The usual cause is a rename on either side —
// which is exactly the failure the short-code rekey exists to catch early.
const simRated = new Set(Object.keys(SIM_MODEL.teams));
/* ---- the suspension ladder ---------------------------------------------- */
/* This desk and the Championship run the SAME ladder with DIFFERENT gates —
   19/32 here against 19/37 there, because a Premier League season is 38 games
   and a Championship one is 46. Copying the wrong pair would move every
   player's cut-off by five matches and nothing on screen would look wrong. */
const SUSP = vm.runInContext("typeof SUSPENSION !== 'undefined' ? SUSPENSION : null", ctx);
let suspNote = 'no suspension scheme in pl_data.js yet';
if (SUSP) {
  assert.equal(SUSP.kind, 'ladder', `the PL scheme is "${SUSP.kind}", expected a ladder`);
  assert.equal(SUSP.cumulative, true, 'the English ladder does not reset when a ban is served');
  /* Compared as strings, not with deepEqual. These arrays are built inside a
     vm context, so their prototype is that realm's Array — and this file
     imports node:assert/strict, whose deepEqual is deepSTRICTEqual and
     compares prototypes. It fails on values that are identical. */
  assert.equal(SUSP.rungs.map((r) => r.at).join('/'), '5/10/15', 'rungs must be 5/10/15');
  assert.equal(SUSP.rungs.map((r) => r.ban).join('/'), '1/2/3',
    'the ten-rung is TWO matches, not one');
  assert.equal(SUSP.rungs.map((r) => r.by ?? '-').join('/'), '19/32/-',
    `gates are ${SUSP.rungs.map((r) => r.by).join('/')} — a 38-game season cuts ` +
    'off at 19 and 32; 37 is the Championship, whose season is eight games longer');
  suspNote = `ladder ${SUSP.rungs.map((r) => r.at).join('/')} gated ` +
    `${SUSP.rungs.map((r) => r.by ?? '-').join('/')}`;

  const deskCode = readFileSync(join(root, 'index.html'), 'utf8')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
  assert.ok(/PLDSuspension/.test(deskCode),
    'index.html does not use the shared suspension module');
  assert.ok(!/rungs\s*:/.test(deskCode),
    'index.html defines its own rungs instead of reading SUSPENSION');
  /* The ladder counts THIS season. `p.live.yc` is the 2026-27 count and
     `p.yc` is 2025-26; crediting a player with last season's cards would put
     him on the brink of a ban he is nowhere near. */
  const strip = /function renderSuspension\(\)([\s\S]*?)\n\}/.exec(deskCode);
  assert.ok(strip, 'index.html has no renderSuspension()');
  assert.ok(/p\.live\.yc/.test(strip[1]),
    'the strip does not read the live 2026-27 card count');
  assert.ok(!/p\.sc\s*=\s*p\.yc\b/.test(strip[1]),
    'the strip assigns last season\'s yc as this season\'s count');
}

const simMissing = CLUBS.filter((c) => !simRated.has(c.short)).map((c) => c.short);
assert.equal(simMissing.length, 0,
  `clubs unrated by the match model: ${simMissing.join(', ')} — re-run scripts/build-sim-model.mjs ` +
  `(a club renamed on either side needs an entry in its NAME_ALIASES table)`);
for (const [code, t] of Object.entries(SIM_MODEL.teams)) {
  assert.ok(t.attack > 0.3 && t.attack < 3, `sim model ${code} attack ${t.attack} implausible`);
  assert.ok(t.defence > 0.3 && t.defence < 3, `sim model ${code} defence ${t.defence} implausible`);
  assert.ok(t.home > 0.5 && t.home < 2, `sim model ${code} home advantage ${t.home} implausible`);
}
// A bundle nobody has refreshed for a season is worse than none: the ratings
// go stale silently while the factor keeps applying them with full confidence.
// Warn rather than fail — a stale model is still better than no model, and CI
// should not go red because a weekend passed.
const simAge = Math.round((Date.now() - Date.parse(SIM_MODEL.vendored)) / 86400000);
if (!Number.isFinite(simAge)) {
  console.warn('  warning: data/sim_model.js has no readable "vendored" date');
} else if (simAge > 45) {
  console.warn(`  warning: data/sim_model.js was vendored ${simAge} days ago (bundle ${SIM_MODEL.version}) — ` +
    `re-run scripts/build-sim-model.mjs to pick up Plsimulator's latest fit`);
}

const html = readFileSync(join(root, 'index.html'), 'utf8');
assert.ok(!/const\s+PL_PLAYERS\s*=\s*\[/.test(html),
  'index.html contains an inline PL_PLAYERS literal — the dataset must ship only in data/pl_data.js');
assert.ok(/<script\s+src="data\/pl_data\.js"><\/script>/.test(html),
  'index.html no longer loads data/pl_data.js');
assert.ok(/<script\s+src="data\/ref_history\.js"><\/script>/.test(html),
  'index.html no longer loads data/ref_history.js');
assert.ok(/<script\s+src="data\/h2h\.js"><\/script>/.test(html),
  'index.html no longer loads data/h2h.js');
assert.ok(/<script\s+src="data\/model\.js"><\/script>/.test(html),
  'index.html no longer loads data/model.js');
assert.ok(/<script\s+src="data\/sim_model\.js"><\/script>/.test(html),
  'index.html no longer loads data/sim_model.js');

/* ONE PLAYER, ONE ROW, in every division. The same man spelt two ways ships
   as two rows at two prices: "Caleb Marfo Yirenkyi" (3 yellows) beside
   "Caleb Yirenkyi" (none), and "B. Thomas" beside "Bobby Thomas", both at
   Coventry. Flagged when two rows at one club agree on forename and surname
   and one name holds every token of the other (a dropped middle name), or
   when one forename is an initial of the other's and the rest is identical.
   Two different men who share a surname ("Jay Dasilva", "Josh Dasilva") or a
   forename ("Gabriel", "Gabriel Jesus") are left alone. */
{
  const toks = (n) => String(n || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/\./g, '').split(/\s+/).filter(Boolean);
  const within = (a, b) => { const pool = [...b]; return a.every((t) => { const k = pool.indexOf(t); if (k < 0) return false; pool.splice(k, 1); return true; }); };
  const twins = (a, b) => {
    if (a.length < 2 || b.length < 2) return false;
    if (a[0] === b[0] && a[a.length - 1] === b[b.length - 1] && a.length !== b.length) return within(a, b) || within(b, a);
    const ini = (x, y) => x[0].length === 1 && y[0].length > 1 && y[0].startsWith(x[0])
      && x.slice(1).join(' ') === y.slice(1).join(' ');
    return ini(a, b) || ini(b, a);
  };
  const DIVISIONS = [['pl_data.js', 'PL_PLAYERS'], ['eflc_data.js', 'EFLC_PLAYERS'],
    ['laliga_data.js', 'LALIGA_PLAYERS'], ['seriea_data.js', 'SERIEA_PLAYERS']];
  const found = [];
  for (const [file, name] of DIVISIONS) {
    const c = {};
    vm.createContext(c);
    vm.runInContext(readFileSync(join(root, 'data', file), 'utf8') + `;this.__p=${name};`, c);
    const byClub = {};
    for (const p of c.__p || []) (byClub[p.c] = byClub[p.c] || []).push(p);
    for (const [club, rows] of Object.entries(byClub)) {
      for (let i = 0; i < rows.length; i++) for (let j = i + 1; j < rows.length; j++) {
        if (twins(toks(rows[i].n), toks(rows[j].n))) found.push(`${file} ${club}: "${rows[i].n}" / "${rows[j].n}"`);
      }
    }
  }
  assert.equal(found.length, 0, `${found.length} player(s) ship twice under two spellings: ${found.slice(0, 6).join('; ')}`);
}

console.log(`data guard OK: ${PL_PLAYERS.length} players (${promotedRows} at promoted clubs, ${efl} of them on Championship form), ` +
  `${CLUBS.length} clubs, ${REFS.length} refs, ${suspNote}, ` +
  `${REF_HISTORY.refs.length} historical refs over ${REF_HISTORY.seasons.length} seasons, ` +
  `match model ${SIM_MODEL.version} rating all ${simRated.size}, no inline dataset`);
