/* PLDCore — the desk's pure logic, extracted so it can be unit-tested.
   Loaded by index.html before the app script (functions on the PLDCore
   global) and required directly by tests/test-core.mjs under node.
   No DOM, no fetch, no state — every function here is a pure calculation. */

(function (global) {
  'use strict';

  /* ---- booking risk ----
     risk = yellow cards per 90 × 2 + fouls committed per 90.
     Yellow rate is weighted double because the market pays on cards;
     fouls per 90 carries the volume signal. */
  function riskScore(y90, f90) {
    if (y90 == null || f90 == null || !isFinite(y90) || !isFinite(f90)) return null;
    return Math.round((y90 * 2 + f90) * 1000) / 1000;
  }

  /* ---- this season's rates, and when to trust them --------------------
   *
   * Both halves of the risk score have a baked 2025-26 rate and, eventually,
   * a 2026-27 one. Yellow cards arrive from the FPL API; fouls arrive from
   * data/core_insights.js. They are governed by ONE rule, here, for a reason
   * that took a season to become visible: if the two halves switched onto
   * live data at different thresholds, the score would be part this season
   * and part last, and no label on the page could honestly describe it.
   *
   * The rule is a switch, not a blend. 450 minutes — five full matches — is
   * where a rate stops being noise, and it is the threshold the desk has
   * always used for yellows. A blend would be defensible too, but it would
   * mean every displayed rate is a number the player has never had, and this
   * desk shows its rates.
   *
   * Below the threshold the baked rate is returned unchanged, so a player
   * with two appearances is priced on a full season of last year rather than
   * on 180 minutes of this one.
   */
  const MIN_LIVE_MINUTES = 450;

  function per90(count, minutes) {
    const c = Number(count), m = Number(minutes);
    if (!isFinite(c) || !isFinite(m) || m <= 0) return null;
    return c / (m / 90);
  }

  /* Returns {rate, live}. `live` is what the page's "live rate" marker means:
     this number came from this season. A null baked rate with too few live
     minutes stays null — an unknown rate is not a zero one. */
  function liveRate(bakedRate, count, minutes, minMinutes) {
    const floor = minMinutes == null ? MIN_LIVE_MINUTES : Number(minMinutes);
    const m = Number(minutes);
    if (isFinite(m) && m >= floor) {
      const r = per90(count, minutes);
      if (r != null) return { rate: r, live: true };
    }
    return { rate: bakedRate == null ? null : Number(bakedRate), live: false };
  }

  /* ---- the id join, re-checked on every page load ---------------------
   *
   * core_insights.js is keyed by the official FPL player id and so is the
   * bootstrap, so the join is an integer lookup — which is exactly why it
   * needs guarding. If the upstream ever renumbers, every foul rate lands on
   * the wrong player and every number on the page stays plausible. There is
   * no shape guard for "correct data about the wrong person".
   *
   * So the vendored file carries the web name beside the id and the app
   * checks the pairing against the feed it already has. Comparison is on
   * normalised names because the two sources punctuate differently
   * ("Bruno G." against "Bruno Guimarães"); a prefix match either way is
   * enough to say it is the same person and not enough to accept a different
   * one.
   */
  /* normName strips COMBINING accents, via NFD. It cannot touch letters that
     are their own character rather than a letter plus a mark — ø, æ, ß, đ, ł
     decompose to nothing, so "Nørgaard" normalises to "n rgaard" and would
     never match a feed that writes "Norgaard". Folded here rather than in
     normName because normName is what the REFEREE join uses, and loosening
     that would let two officials collide. */
  function foldLetters(s) {
    return s.replace(/ø/g, 'o').replace(/æ/g, 'ae').replace(/å/g, 'a')
      .replace(/ß/g, 'ss').replace(/đ/g, 'd').replace(/ð/g, 'd')
      .replace(/ł/g, 'l').replace(/þ/g, 'th');
  }

  /* ---- pricing off a confirmed XI ---------------------------------------
   *
   * When a lineup is known, a player's expected minutes stop being a share of
   * last season's and become a fact about tonight. The replacement has one
   * hard constraint and it is arithmetic, not taste.
   *
   * CONSERVE THE ELEVEN. A team plays 990 player-minutes in a match — eleven
   * shirts for ninety minutes — and `minuteWeights(mins, 11)` already spreads
   * exactly that much across a squad (measured on the shipped Championship
   * data: 10.95 to 11.00 per club). Any XI weighting must land on the same
   * total, or fixtures with a known lineup would run systematically hotter or
   * cooler than fixtures without one, and that difference would be an artefact
   * of HAVING the team sheet rather than of anything on it.
   *
   * This is where the obvious numbers fail. "90 for a starter, 20 for a
   * substitute" is the intuitive rule and it totals 11 + 9x0.22 = 13.0 — about
   * eighteen per cent more football than gets played, inflating every over-line
   * on every fixture the desk knows most about. "90 and 0" conserves the total
   * but prices a named substitute as though he could not be booked, which is
   * false and worst in the tails where the over-lines live.
   *
   * So the minutes are shared out rather than assigned: the bench collectively
   * gets SUBS_USED x SUB_MINUTES, the starters get what remains, and each side
   * of that split is divided by however many players are actually on it. The
   * bench size comes from the lineup itself — a Championship seven and a
   * Premier League nine are different denominators for the same pool of
   * substitute minutes, and hardcoding either would misprice the other.
   */
  const MATCH_MINUTES = 90;
  const XI_SIZE = 11;
  /* Five substitutions, which is the rule in all three divisions the desks
     cover. Not a modelling choice — a competition rule, and the day it changes
     this is where it changes. */
  const SUBS_USED = 5;
  /* The mean a substitute plays GIVEN he comes on. Substitutions cluster
     between the 60th and 80th minute, so a shade over twenty is the honest
     middle; it is the one free parameter here and it moves the split rather
     than the total, which is why the total is the thing guarded. */
  const SUB_MINUTES = 20;

  /* Expected minutes for one starter and one named substitute, given the
     shape of a lineup. Returned as MINUTES, not weights, so a caller can see
     what it is being told: 81 and 11 reads as a claim about football, 0.9 and
     0.12 reads as a number that fell out of something. */
  function lineupMinutes(starters, bench) {
    const ns = Math.max(0, Math.floor(Number(starters) || 0));
    const nb = Math.max(0, Math.floor(Number(bench) || 0));
    if (!ns) return null;
    const pool = XI_SIZE * MATCH_MINUTES;              // 990 player-minutes
    /* A bench shorter than the permitted substitutions cannot supply more
       than it has; a longer one shares the same pool more thinly. */
    const benchPool = Math.min(SUBS_USED, nb) * SUB_MINUTES;
    return {
      starter: (pool - benchPool) / ns,
      sub: nb ? benchPool / nb : 0,
      total: pool,
    };
  }

  /* The weights themselves, aligned to whatever order the caller passed.
     `roles` is one entry per squad member: 'start', 'sub', or anything else
     (including null) for a player not in the squad list at all, who gets zero
     because he is not at the ground. `unknown` is how many starters are not in
     our list: they take their minutes, so the listed ones keep only their own. */
  function xiWeights(roles, unknown) {
    const list = Array.isArray(roles) ? roles : [];
    const ns = list.filter((r) => r === 'start').length;
    const nb = list.filter((r) => r === 'sub').length;
    const m = lineupMinutes(ns && ns + (unknown || 0), nb);
    if (!m) return list.map(() => 0);
    return list.map((r) => (r === 'start' ? m.starter / MATCH_MINUTES
      : r === 'sub' ? m.sub / MATCH_MINUTES : 0));
  }

  /* ---- one player, two feeds --------------------------------------------
   *
   * THE JS TWIN OF data/build_pl_data.py's `name_keys`, and deliberately the
   * same rule rather than a new one: full name first, initial-plus-surname
   * second. Ported because the lineup layer runs on the desks and that rule
   * only existed in Python, and because the alternative — reaching for
   * `joinLooksRight` — is wrong here in a way that is easy to miss.
   *
   * THE TWO JOINS ARE COMPLEMENTARY, NOT INTERCHANGEABLE. Measured on real
   * pairs:
   *
   *                                  joinLooksRight   playerKeys
   *   "Bruno G."  <- Bruno Guimarães       yes            no
   *   "Toti"      <- Toti Gomes            yes            no
   *   "C. Nørgaard" <- Christian Nørgaard   no            yes
   *   "J. Strand Larsen" <- Jørgen ...      no            yes
   *
   * joinLooksRight absorbs a TRAILING abbreviation, which is what a vendored
   * bundle does to a long surname. API-Football abbreviates the FORENAME,
   * which is the opposite end of the string. A previous attempt at this
   * feature used one rule and lost Toti Gomes and A. Guðjohnsen — a
   * single-token name and a letter NFD cannot decompose — so both tiers run,
   * in this order, and neither is dropped as redundant.
   */
  /* A page asks about the same few hundred names thousands of times, and folding one
     is slow on a phone. Each is folded once and its keys are kept. */
  const KEYS = new Map();
  function playerKeys(name) {
    const raw = String(name || '');
    let k = KEYS.get(raw);
    if (k !== undefined) return k;
    const parts = normName(foldLetters(raw.toLowerCase())).split(' ').filter(Boolean), last = parts[parts.length - 1];
    k = parts.length ? { full: parts.join(' '), initial: parts[0][0] + ' ' + last, last, tight: parts.join('') } : null;
    if (KEYS.size > 20000) KEYS.clear();
    KEYS.set(raw, k);
    return k;
  }

  /* One squad name for a published one, or null. UNIQUE OR NOTHING, the rule
     every join in this repository already follows: two players at a club who
     share an initial and a surname collapse to one key, and picking either
     would attach one man's minutes to the other silently. `squad` is a list of
     names; the return is the matching entry or null. */
  function matchSquadName(published, squad) {
    const names = Array.isArray(squad) ? squad : [];
    const want = playerKeys(published);
    if (!want) return null;
    const keyed = names.map((n) => ({ n, k: playerKeys(n) })).filter((x) => x.k);
    const uniq = (hits) => (hits.length === 1 ? hits[0].n : null);
    let hit = uniq(keyed.filter((x) => x.k.full === want.full));
    if (hit) return hit;
    hit = uniq(keyed.filter((x) => x.k.initial === want.initial));
    if (hit) return hit;
    /* The trailing-abbreviation tier, which is the one playerKeys cannot see.
       Last, so it can never override an exact or initial match. */
    return uniq(keyed.filter((x) => joinLooksRight(x.n, published)));
  }

  /* ---- who is not available to be booked --------------------------------
   *
   * A player who is out cannot be carded, and until now the boards rated him
   * exactly as though he were playing — a 40% top risk who is not in the
   * squad. docs/desk-parity.md has listed this as "open — needs a key" since
   * the desk was built.
   *
   * ON THE SAME JOIN AS THE TEAM SHEETS, deliberately. The injury feed spells
   * a player its own way and the squads spell him theirs, which is the join
   * this repository has been bitten by more than any other; a second
   * implementation here would be the fifth. matchSquadName's rule is unique or
   * nothing, so two players at a club who look alike produce no flag rather
   * than the wrong man flagged as injured.
   *
   * THE MARK LOWERS HIS CHANCE, and by how much was measured: playingShares.
   * It never takes it to nothing. The feed reports "Questionable" as readily as
   * "Missing Fixture", and about one man in twenty it has as missing plays. */
  /* THE FEED IS A SEASON OF ABSENCES, NOT TODAY'S LIST. Every row carries the
     fixture he missed (fx), and the file holds every fixture the harvest has
     seen. Two bugs came from reading it as one list:
       - a player listed against several fixtures handed matchSquadName the
         same name several times, its unique-or-nothing rule saw "two" players,
         and he got NO flag: Kluivert, Wieffer and Diarra, all out, all unflagged;
       - a player listed once, weeks ago, kept that row for every later match:
         Cash read OUT on a day he started.
     So: with a fixture id, only that fixture's rows count, and no row for it
     means no flag. The names are de-duplicated before the join either way.

     ONE ROW THAT FITS TWO MEN MARKS NEITHER. "M. Rodriguez" is two players at
     Alaves. `squad` is the club's names, and with it a row that also fits another
     of them is nobody's, unless it is exactly one man's name. */
  function unavailable(name, club, list, fxId, squad) {
    if (!name || !Array.isArray(list) || !list.length) return null;
    if (squad && club && fxId != null) return absentees(list, club, fxId, squad.includes(name) ? squad : squad.concat(name)).get(name) || null;
    let mine = list.filter((r) => r && (!club || r.c === club));
    if (fxId != null) mine = mine.filter((r) => r.fx === fxId);
    if (!mine.length) return null;
    const hit = matchSquadName(name, Array.from(new Set(mine.map((r) => r.n))));
    if (!hit) return null;
    if (squad && squad.some((n) => n !== name && matchSquadName(n, [hit]))) return null;
    return mine.find((r) => r.n === hit) || null;
  }

  /* WHO IS ON THE LIST FOR ONE CLUB IN ONE MATCH: a Map from our name for him to
   * his row. Worked out once a match, rows against men, and kept with the list. A
   * page asks for it once for every man and every time it prices the match.
   *
   * It is the join above, with two additions:
   *   - a row that is exactly one man's name is his, whoever else it might fit;
   *   - a squad name of one word ("Moncayola") takes a row with that surname
   *     ("J. Moncayola") when nobody else there has it and the row fits no one else. */
  const ABSENT = new WeakMap();
  function absentees(list, club, fxId, squad) {
    let kept = ABSENT.get(list);
    if (!kept || kept.size !== list.length || kept.ends[0] !== list[0] || kept.ends[1] !== list[list.length - 1]) {
      const byMatch = new Map();
      list.forEach((r) => {
        if (!r) return;
        const k = r.fx + '|' + r.c;
        if (!byMatch.has(k)) byMatch.set(k, []);
        byMatch.get(k).push(r);
      });
      ABSENT.set(list, kept = { size: list.length, ends: [list[0], list[list.length - 1]], byMatch, done: new Map() });
    }
    const mine = kept.byMatch.get(fxId + '|' + club);
    if (!mine) return NOBODY;
    const key = fxId + '|' + club, same = (a) => a.length === squad.length && a.every((n, i) => n === squad[i]);
    const was = kept.done.get(key);
    if (was && same(was.squad)) return was.out;
    const names = squad.join('|');
    const keyed = (list) => Array.from(new Set(list)).map((n) => ({ n, k: playerKeys(n) })).filter((x) => x.k);
    if (!SQUADS.has(names)) {
      if (SQUADS.size > 400) SQUADS.clear();
      SQUADS.set(names, keyed(squad));
    }
    const men = SQUADS.get(names), out = new Map();
    /* Every man each row fits, and how. */
    const rows = keyed(mine.map((r) => r.n)).map((r) => {
      const a = r.k, fits = [];
      men.forEach((m) => {
        const b = m.k, full = a.full === b.full, initial = a.initial === b.initial;
        const loose = a.tight.startsWith(b.tight) || b.tight.startsWith(a.tight);
        if (full || initial || loose) fits.push({ m, full, initial, loose });
      });
      return { n: r.n, k: a, fits, named: fits.filter((f) => f.full).length === 1 };
    });
    const only = (a) => (a.length === 1 ? a[0] : null);
    const give = (m, r) => out.set(m.n, mine.find((x) => x.n === r.n));
    new Set(rows.flatMap((r) => r.fits.map((f) => f.m))).forEach((m) => {
      const his = rows.map((r) => ({ r, f: r.fits.find((f) => f.m === m) })).filter((x) => x.f);
      const hit = only(his.filter((x) => x.f.full)) || only(his.filter((x) => x.f.initial)) || only(his.filter((x) => x.f.loose));
      if (hit && (hit.r.named ? hit.f.full : hit.r.fits.length === 1)) give(m, hit.r);
    });
    rows.filter((r) => !r.fits.length && rows.every((o) => o === r || o.k.last !== r.k.last)).forEach((r) => {
      const m = only(men.filter((x) => x.k.last === r.k.last));
      if (m && m.k.full === r.k.last && !out.has(m.n)) give(m, r);
    });
    kept.done.set(key, { squad: squad.slice(), out });
    return out;
  }
  const NOBODY = new Map(), SQUADS = new Map();

  /* THE INJURY LIST, WHEN IT IS FRESH ENOUGH TO PRICE WITH.
   * { rows, ok, why }: `rows` is the list, or an empty one when it is missing
   * ('missing') or too old ('old'). `built` is the time the harvest wrote in the
   * file.
   *
   * TWO DAYS. The harvest runs four times a day and a data change goes live at most
   * six hours later, so a healthy file is under a day old. Marks a day older than
   * that still help, two days older help a little, and at three they are worth no
   * more than none (research/playing-chance).
   *
   * A file from before the harvest wrote the time has none. It is used until
   * UNDATED_UNTIL, which only has to cover the first run after this went live. */
  const INJURIES_MAX_HOURS = 48, UNDATED_UNTIL = Date.UTC(2027, 0, 15);
  function injuryList(rows, built, now) {
    const at = now == null ? Date.now() : Number(new Date(now));
    if (!Array.isArray(rows)) return { rows: [], ok: false, why: 'missing' };
    const t = built ? Date.parse(built) : NaN;
    const old = isFinite(t) ? at - t > INJURIES_MAX_HOURS * 36e5 : at > UNDATED_UNTIL;
    return old ? { rows: [], ok: false, why: 'old' } : { rows, ok: true, why: null };
  }
  /* What the reader is told, once on a page. `names` is the leagues without a list. */
  function injuryNote(names) {
    const n = (names || []).filter(Boolean).map((x) => String(x).replace(/^EFL /, '').replace(/^(?=Premier League$|Championship$)/, 'the '));
    if (!n.length) return '';
    const list = n.length === 1 ? n[0] : n.slice(0, -1).join(', ') + ' and ' + n[n.length - 1];
    return 'We do not have an up-to-date list of who is out for ' + list
      + '. The chances there do not allow for injuries and bans.';
  }

  /* 'OUT', 'DOUBT' or null for each of `names` in ONE match. `squad` is every name at
     the club, these among them, for telling two men apart. No match number, no
     marks: the list is a whole season of absences. */
  function matchMarks(names, club, list, fxId, squad) {
    if (fxId == null || !Array.isArray(list)) return names.map(() => null);
    const gone = absentees(list, club, fxId, squad || names);
    return names.map((n) => {
      const lab = gone.size ? availabilityLabel(gone.get(n)) : null;
      return lab && lab.text;
    });
  }

  /* The words the feed uses, and what a reader should take from them. Kept as
     a lookup rather than a two-state flag because "out" and "a doubt" are
     genuinely different answers and collapsing them decides for the reader. */
  function availabilityLabel(rec) {
    if (!rec) return null;
    const t = String(rec.type || '').toLowerCase();
    const out = t.indexOf('missing') === 0 || t === 'suspended';
    return {
      text: out ? 'OUT' : 'DOUBT',
      out: out,
      title: (rec.type || 'Unavailable')
        + (rec.reason ? ' — ' + rec.reason : '')
        + '. Reported by the injury list. Until the team sheets are in, his chance of a card is lower because of it.',
    };
  }

  /* WHO IS LISTED FOR ONE SIDE OF A MATCH, and the mark beside each name.
   * o = { squad (the club's names as we spell them), club, sheet (the club's team
   * sheet, or nothing), injuries (the feed's list), fxId }. Gives a function from
   * a name to { listed, mark: { text, title } or null, canStart, unnamed }.
   *
   * A team sheet that is out beats the injury feed, which has had men OUT who
   * were starting. A man certainly not on it is not listed. Where we cannot be
   * sure it is not him, he stays and the feed speaks for him.
   *
   * One rule for every page and every share card, so they name the same men. */
  function squadStatus(o) {
    const said = (name) => {
      const lab = availabilityLabel(unavailable(name, o.club, o.injuries, o.fxId, o.squad));
      return lab && { text: lab.text, title: lab.title };
    };
    const roles = o.sheet ? lineupRoles(o.sheet, o.squad) : null;
    const feed = (name) => ({ listed: true, mark: said(name), canStart: !roles });
    if (!roles) return feed;
    const start = o.sheet.start, bench = o.sheet.sub || [], on = start.concat(bench);
    const parts = (n) => ((playerKeys(n) || {}).full || '').split(' ');
    const taken = {}, unknown = unknownStarters(roles);
    let unplaced = null;
    const maybeHim = (name) => {
      const his = parts(name);
      unplaced = unplaced || on.filter((n, i) => {
        const hit = matchSquadName(n, o.squad), fresh = hit && !taken[hit];
        if (hit) taken[hit] = true;
        return !fresh && i >= start.length;
      }).map(parts);
      return !bench.length
        || on.some((n) => matchSquadName(n, [name]))
        || unplaced.some((theirs) => his.length < 2 || theirs.length < 2
          || (his[0][0] === theirs[0][0] && his[1][0] === theirs[1][0])
          || theirs.some((w) => w.length > 1 && his.indexOf(w) >= 0));
    };
    return (name) => {
      const role = roles[name];
      if (role === 'start') {
        const was = unknown ? said(name) : null;
        return { listed: true, mark: null, canStart: !(was && was.text === 'OUT') };
      }
      if (role === 'sub') {
        return { listed: true, mark: { text: 'SUB', title: 'Named as a substitute. This does not change the card price.' } };
      }
      if (unknown) {
        const hurt = said(name);
        return { listed: true, unnamed: true, canStart: false, mark: maybeHim(name) || (hurt && hurt.text === 'OUT') ? hurt
          : { text: 'NOT IN', title: 'Not on the team sheet we have.' } };
      }
      return maybeHim(name) ? feed(name) : { listed: false, mark: null };
    };
  }

  /* One club's sheet as a squad-name -> role map, or NULL.
   *
   * ALL ELEVEN OR NONE, and this is the rule that stops the conservation above
   * turning into a weapon. xiWeights divides the starters' share by however
   * many starters it is GIVEN: hand it nine because two names did not resolve
   * against the squad and it hands each of them 99 minutes, which is not a
   * football match. A partial join is exactly what this repository keeps being
   * bitten by, so a sheet that does not fully resolve is not used at all and
   * the fixture keeps the squad weighting it always had.
   *
   * The bench is allowed to resolve partially. A substitute who cannot be
   * found is simply not on the list — he takes no share and the other named
   * substitutes divide the same pool — whereas an unresolved STARTER would
   * silently promote his ten team-mates.
   */
  /* THE MATCHDAY A DESK OPENS ON. One implementation, because it was four:
   * eflc.html and laliga.html each had a `nextRound()` for the This Matchday
   * tab and a separate rule inside `initRounds()` for the Fixtures dropdown,
   * and the two answered differently for several hours of every matchday.
   *
   * The dropdown advanced at the LAST KICK-OFF of the round; the tab advanced
   * at midnight after the last fixture's DATE. So on 17 August 2026, with
   * Cardiff v Wrexham kicking off at 19:00 as the last game of Matchday 1, the
   * Fixtures tab offered Matchday 2 from 19:00 while This Matchday still
   * showed Matchday 1 — and it did so from the moment the game kicked off,
   * with the match still being played.
   *
   * DAY GRANULARITY WINS, and the reason is the same one the live-ticker
   * docstring gives: a desk that drops a match while people are watching it is
   * the worst thing this product can do. A fixture in progress has not been
   * played, and neither has one that kicked off an hour ago.
   *
   * Dates are compared as UTC calendar days (`YYYY-MM-DD`), which is how the
   * fixture files store them, so this does not depend on the reader's clock
   * beyond which day it is for them.
   *
   * `now` is injectable so the guard can walk an hour at a time across a real
   * boundary rather than trusting a description of what it does.
   */
  function currentRound(fixtures, now) {
    const list = Array.isArray(fixtures) ? fixtures : [];
    const today = new Date(now == null ? Date.now() : now).toISOString().slice(0, 10);
    /* FOLLOW THE FOOTBALL, NOT THE LOWEST ROUND NUMBER.
     *
     * This used to return the lowest round having any fixture today or later,
     * which is right only while rounds partition the calendar — and the note
     * below already knew they do not. La Liga's jornada 1 carried four
     * postponed fixtures on 25-27 August, so from 15 August onwards the lowest
     * round with anything ahead of it was 1, and the desk sat on "Matchday 1,
     * Sat Aug 15 - Thu Aug 27" for thirteen days. On 24 August it showed that
     * round's ten fixtures, six of them already played, while the two La Liga
     * matches actually kicking off that evening were jornada 2 and appeared
     * nowhere.
     *
     * So: the round of the SOONEST UNPLAYED FIXTURE. Whatever is on next is
     * the matchday this desk is about. Ties go to the HIGHER round, so a day
     * carrying both a straggler and the new round's opener reads as the new
     * round rather than being dragged back.
     *
     * THIS CAN GO BACKWARDS, and that is the fixture list being out of order
     * rather than the rule being wrong. Simulated hour by hour across all
     * three shipped seasons it is identical to the old rule for the Premier
     * League and the Championship — zero differences, zero decreases — and
     * decreases exactly twice in La Liga: 2 -> 1 on 25 August, when the only
     * match in the division is a postponed jornada 1 fixture, and 6 -> 4 on
     * 4 September, after jornada 6's opener was brought forward to the 3rd.
     * Both times the lower round is the football that is actually on. A desk
     * that refused to move would be showing a matchday with nothing in it.
     */
    let soonest = null, round = null, latest = null;
    for (const f of list) {
      if (!f || f.r == null) continue;
      if (latest == null || f.r > latest) latest = f.r;
      /* Today counts as upcoming all day, whatever the kick-off time. That IS
         the fix for the mid-match rollover — anything finer re-introduces it,
         and a match in progress has not been played. */
      const day = f.d ? String(f.d).slice(0, 10) : '';
      if (!day || day < today) continue;
      if (soonest == null || day < soonest || (day === soonest && f.r > round)) {
        soonest = day; round = f.r;
      }
    }
    /* Nothing ahead means the list is spent, and the answer is the LAST round,
       not the first. Both of the older rules fell back to the lowest round, so
       on the day after the season ended each desk would have swung from
       Matchday 46 to Matchday 1 — a fixture list from nine months ago
       presented as the next thing to happen. Caught by a property rather than
       an example in check-matchday.mjs. Also the right answer for a stale
       fixture file, which is the same state reached by a different route. */
    return round != null ? round : latest;
  }

  /* HAS THIS FIXTURE BEEN PLAYED? One list of finished statuses, because it
     was two: eflc.html and laliga.html each carried their own
     ['FT','AET','PEN'] inside playedFor(), which counts appearances toward a
     suspension ladder — a rule where a disagreement bans the wrong player.

     A MATCH IN PROGRESS IS NOT PLAYED, which is the same principle
     currentRound above is built on: 1H, HT and 2H are all live football, and a
     desk that files them under "done" drops them out of the view while people
     are watching. Anything unrecognised is treated as not played, so a status
     this list has never seen keeps its fixture visible rather than hiding it. */
  const PLAYED_STATUS = ['FT', 'AET', 'PEN'];
  function isPlayed(fx) {
    return !!fx && PLAYED_STATUS.indexOf(String(fx.st)) >= 0;
  }

  /* ---- a starter the usual join cannot place -----------------------------
   *
   * One such name used to void his whole side, and with it the match: 4 of 14
   * sides on 30 December 2026. So once matchSquadName has had every name on
   * the sheet, a leftover starter is tried against the squad players nobody on
   * the sheet has claimed. FOR TEAM SHEETS ONLY: matchSquadName's other callers
   * have no sheet to rule the rest of the squad out with.
   *
   * WHAT IS NOT HERE MATTERS MORE. Both obvious rules pair different people:
   *   - "same surname, only one of them left" makes M. James of Wrexham into
   *     A. James, and Arnau Martínez of Valencia into M. Martinez;
   *   - "one letter out" makes Kamada into Kamara, Hernández into Fernández
   *     and Johnson into Johnston.
   * So a surname must be the same once spaces and two ways of writing Cyrillic
   * (yu / iu, and ie / e after the first syllable, so that Nielson is not
   * Nelson) are set aside, and the first names must not disagree.
   * The evidence is in docs/lineup-pricing.md. */
  function nameWords(name) {
    const k = playerKeys(name);
    return k ? k.full.split(' ') : [];
  }
  function plainSpelling(word) {
    return word.replace(/(^|[^aeiou])y(?=[aeiou])/g, '$1i').replace(/([aeiou][^aeiou]+)ie/g, '$1e');
  }
  /* The same with every ie as e, for asking who he MIGHT be. */
  function loosestSpelling(word) {
    return plainSpelling(word).replace(/ie/g, 'e');
  }
  function sheetNameFits(published, squadName) {
    const a = nameWords(published), b = nameWords(squadName);
    if (a.length < 2 || !b.length) return false;
    /* Squads list some players by surname alone: Catena, Bremer. */
    if (b.length === 1) return b[0] === a[a.length - 1];
    if (plainSpelling(a.slice(1).join('')) !== plainSpelling(b.slice(1).join(''))) return false;
    const x = a[0], y = b[0];
    if (y === 'junior') return true;        // Eli Junior Kroupi, listed as Junior Kroupi
    if (x[0] !== y[0]) return false;
    return x.length === 1 || y.length === 1 || x.replace(/y/g, 'i') === y.replace(/y/g, 'i');
  }

  /* Whether he might be this squad player without our being able to say so:
     any of his surnames appears in the squad player's name, or they share a
     first name written in full (Álvaro Carreras is our Álvaro Fernández). A
     single word can be a nickname, so there one shared first letter is enough:
     Getafe's Djené is D. Dakonam in our list. */
  function mightBe(published, squadName) {
    const his = nameWords(published).map(loosestSpelling), theirs = nameWords(squadName).map(loosestSpelling);
    if (!theirs.length) return false;
    if ((his.length === 1 || theirs.length === 1) && his[0][0] === theirs[0][0]) return true;
    if (his[0].length > 1 && his[0] === theirs[0]) return true;
    return (his.length > 1 ? his.slice(1) : his).some((w) => theirs.indexOf(w) >= 0);
  }

  /* The key a starter who is not in our list takes in the roles map. No squad
     player has an empty name, so a page looking players up never meets it. */
  const UNKNOWN_STARTER = '';
  function unknownStarters(roles) {
    return roles && roles[UNKNOWN_STARTER] ? 1 : 0;
  }

  /* ONE starter who is not in our list is carried, not two. The side still has
     eleven starters, so nobody else's minutes move, and fillUnknownStarter
     gives him the average starter's chance. If he might be somebody we do
     list, the side is not used: that man would be priced as not playing. */
  function lineupRoles(sheet, squadNames) {
    if (!sheet || !Array.isArray(sheet.start) || sheet.start.length !== XI_SIZE) return null;
    const squad = Array.isArray(squadNames) ? squadNames : [];
    if (!squad.length) return null;
    const place = (n) => ({ n, hit: matchSquadName(n, squad) });
    const start = sheet.start.map(place), sub = (sheet.sub || []).map(place);
    const placed = start.concat(sub);
    const free = squad.filter((s) => !placed.some((p) => p.hit === s));
    const left = placed.filter((p) => !p.hit);
    const fits = left.map((p) => free.filter((s) => sheetNameFits(p.n, s)));
    left.forEach((p, i) => {
      if (start.indexOf(p) < 0 || fits[i].length !== 1) return;
      const only = fits[i][0];
      /* Listed as "Junior Kroupi" or just "Catena", he has no first name to
         check, so nobody else in the squad may have that surname. */
      const words = nameWords(only), last = words[words.length - 1];
      if ((words.length === 1 || words[0] === 'junior')
        && squad.some((s) => s !== only && nameWords(s).indexOf(last) >= 0)) return;
      if (fits.filter((f) => f.indexOf(only) >= 0).length === 1) p.hit = only;
    });

    const roles = {};
    for (const p of start) {
      if (!p.hit && (!nameWords(p.n).length || free.some((s) => mightBe(p.n, s)))) return null;
      roles[p.hit || UNKNOWN_STARTER] = 'start';
    }
    /* Eleven DISTINCT entries. Two feed names collapsing onto one squad member,
       or two starters we do not list, would leave the side ten strong. */
    if (Object.keys(roles).length !== XI_SIZE) return null;
    for (const p of sub) if (p.hit && !roles[p.hit]) roles[p.hit] = 'sub';
    return roles;
  }

  /* A side's chances with that starter added at the end, as the average of the
     ten we do list, times `scale` from unlistedScale. `list` is each player's
     role, in the order of `ps`. Leaving him out reads about 0.16 cards low every
     time. The average misses by about 0.04 for an outfield player, and by 0.12
     to 0.16, always too high, for a goalkeeper, which is why he has a scale. */
  function fillUnknownStarter(ps, list, roles, scale) {
    if (!unknownStarters(roles)) return ps;
    const known = ps.filter((p, i) => list[i] === 'start' && isFinite(p));
    return known.length ? ps.concat(known.reduce((s, p) => s + p, 0) / known.length * (scale == null ? 1 : scale)) : ps;
  }

  /* 1, unless none of the ten we list is a goalkeeper. Then he is the
     goalkeeper, and this is how often this league's keepers are booked against
     its other players, per minute. A keeper so priced misses by 0.01 to 0.02. */
  function unlistedScale(roles, club, players) {
    if (!unknownStarters(roles)) return 1;
    const ten = players.filter((p) => p.c === club && roles[p.n] === 'start');
    if (ten.some((p) => !p.p || p.p === 'GK')) return 1;
    const rate = (keeper) => {
      let cards = 0, mins = 0;
      players.forEach((p) => {
        if (p.p && (p.p === 'GK') === keeper && p.min > 0 && p.yc != null) { cards += Number(p.yc); mins += Number(p.min); }
      });
      return cards / mins;
    };
    const scale = rate(true) / rate(false);
    return isFinite(scale) ? scale : 1;
  }

  /* The same starter as a row for the live view, or no rows. `ps` is what
     fillUnknownStarter returned and `listed` how many players it was given. */
  function unlistedStarter(club, ps, listed, name) {
    return ps.slice(listed).map((p) => ({ name: name || 'Starter not in our list', club, pre: p, match: p }));
  }

  /* The live view's rows for sideCards' `rest`. A man with no record is named once
     he is booked, so that his card is taken off what is still to come. */
  function inPlayRest(club, rest, states) {
    return (rest || []).map((r) => ({ name: r.p && states && states[club + '|' + r.p.n] ? r.p.n : r.n, club, pre: r.prob, match: r.prob }));
  }

  /* Said once under a list of a side's likeliest players, when it is true of a side
     there: sideCards' `rest` has a man of ours who is in the total and not listed. */
  function unlistedNote(sides) {
    return (sides || []).some((s) => s && (s.rest || []).some((r) => r.p))
      ? ' Some players count in the match total but are not listed, because we have no booking record for them.' : '';
  }

  /* What a page says about the team sheets behind a match's numbers. */
  function lineupStatus(m) {
    if (!m || !m.xi) return 'Line-ups not confirmed';
    const n = m.xiUnknown || 0;
    return 'Line-ups confirmed' + (!n ? '' : '. ' + (n === 1 ? '1 starter is' : n + ' starters are')
      + ' not in our list, so we use an average chance');
  }

  function joinLooksRight(vendoredName, feedName) {
    const a = playerKeys(vendoredName), b = playerKeys(feedName);
    /* A prefix match either way absorbs "Bruno G." against "Bruno Guimarães".
       It must stay a PREFIX: a substring match would pair "Rice" with
       "Maurice", and a renumbering by one is exactly what this guards. */
    return !!(a && b) && (a.tight.startsWith(b.tight) || b.tight.startsWith(a.tight));
  }

  /* ---- name normalisation ----
     Used to match FPL feed players to the baked squads: strip accents,
     lowercase, collapse every non-letter run to a single space. */
  function normName(s) {
    return String(s || '')
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z]+/g, ' ')
      .trim();
  }

  /* ---- one official, two feeds ------------------------------------------
   *
   * The appointment overlay and the card table are different sources and they
   * spell the same referee differently. On the Championship's opening round
   * the overlay named all twelve officials and the desk matched ONE of them:
   * "Andrew Kitchen", because that feed happened to write him in full. The
   * other eleven arrived as "F. Hallam", "M. Donohue", "A. Herczeg" against a
   * card table holding "Farai Hallam", "Matthew Donohue" and "A Herczeg" — an
   * abbreviation, a fuller name, and the same abbreviation with a full stop.
   *
   * An exact string lookup misses all three, and misses them SILENTLY: an
   * appointment the desk cannot resolve is priced at refFactor = 1, which
   * looks exactly like a fixture with no official appointed. The referee is
   * the largest single multiplier these desks apply, so eleven of twelve
   * matches were about to be priced as though nobody had been named.
   *
   * This is build_refs.canonical_referees' problem in the other direction —
   * there, folding two spellings in one feed into one official; here, finding
   * which official in one feed a spelling from another feed means — and it is
   * deliberately the same rule, so the two cannot disagree about what one
   * person looks like:
   *
   *   same first initial, and one name's surnames are a CONTIGUOUS RUN of the
   *   other's, in order.
   *
   * Contiguous and ordered because surname order is identity: "Busquets
   * Ferrer" and "Ferrer Busquets" are two families. Ambiguity resolves to
   * null rather than to a guess — "J. Smith" against a table holding both
   * Josh and Jarred Smith is not a lookup, and pricing a match off the wrong
   * referee is worse than pricing it off none.
   */
  function refNameParts(s) {
    const parts = normName(s).split(' ').filter(Boolean);
    return parts.length ? { initial: parts[0][0], surnames: parts.slice(1) } : null;
  }

  /* A referee's name, shortened for a cell that has room for about twenty
   * characters. ONE implementation, because there were four and they
   * disagreed: eflc.html, laliga.html and today.html each took the LAST token,
   * index.html took the initial plus everything after the first.
   *
   * THE LAST TOKEN IS WRONG FOR SPANISH NAMES, which carry two surnames —
   * paternal then maternal — and it is the paternal one people use. Every La
   * Liga official was displayed by the surname nobody says: "Vega" for Adrián
   * Cordero Vega, "Escuderos" for Isidro Díaz de Mera Escuderos, "Apezteguia"
   * for Iosu Galech Apezteguia. The RFEF's own designation sheet says
   * "Adrián Cordero" while the desk said "Vega".
   *
   * WHY NOT THE PATERNAL SURNAME ALONE, which is what the federation prints:
   * it collides. The shipped twenty contain both Alejandro Hernández and
   * Francisco Hernández Maeso, and Gil, García and Martínez are as common in
   * Spain as Smith is in England. Spanish football commentary names referees by
   * BOTH surnames for exactly that reason — Gil Manzano, Soto Grado, Martínez
   * Munuera — so that is what this returns.
   *
   * THE HARD PART IS WHERE THE GIVEN NAMES END, and token count does not say:
   *   José Luis Munuera Montero      2 given + 2 surnames
   *   Ricardo De Burgos Bengoetxea   1 given + 2 surnames, one with a particle
   * Both are four tokens. The particle is the signal — "de", "del", "la" and
   * their kin only ever begin a surname — so this takes the last two tokens and
   * extends left while the token before is one. That resolves
   * "Isidro Díaz de Mera Escuderos" to "Díaz de Mera Escuderos" correctly, at
   * five tokens.
   *
   * ENGLISH DESKS ARE UNTOUCHED. All 22 Premier League and all 30 Championship
   * officials are two tokens, and two tokens returns the surname exactly as
   * before — checked across the three shipped tables, not assumed.
   */
  const NAME_PARTICLES = new Set([
    'de', 'del', 'la', 'las', 'lo', 'los', 'y', 'da', 'das', 'do', 'dos',
    'van', 'von', 'di', 'du', "d'", 'st', 'mc', 'mac'
  ]);

  /* Only for the borrowed-referee tooltip below, which has to name the
     competition a record came from — "27 match(es) in the EFLC" tells a reader
     nothing. The desks each know their own league's name; none of them knows
     the others', which is exactly why this sits here. */
  const LEAGUE_LABEL = {
    PL: 'Premier League', EFLC: 'EFL Championship', LL: 'La Liga', SA: 'Serie A'
  };

  function refShort(name) {
    const parts = String(name == null ? '' : name).trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '';
    /* The given name survives as an initial. Dropping it entirely reads
       better, and it made "E Bell" and "J Bell" — both Championship officials —
       the same cell, along with Lewis and Josh Smith. index.html already kept
       the initial for that reason; the three copies that did not were the ones
       with the ambiguity. */
    const initial = parts[0] ? parts[0][0].toUpperCase() + '. ' : '';
    /* One or two tokens is "Given Surname" — every English official, and the
       single-surname Spanish case. */
    if (parts.length <= 2) return initial + parts[parts.length - 1];
    let from = parts.length - 2;
    /* A particle can sit in two places and they need different handling:
         Ricardo | De Burgos | Bengoetxea      it STARTS the paternal surname
         Isidro  | Díaz de Mera | Escuderos    it is INSIDE one
       Taking the particle alone gets the first right and the second wrong —
       "de Mera Escuderos", which drops Díaz. So absorb the particle, and if it
       was not the first thing after the given name, absorb the token before it
       too. Stopping at index 1 is what keeps the given name out. */
    while (from > 1 && NAME_PARTICLES.has(parts[from - 1].toLowerCase())) {
      from--;
      if (from > 1) from--;
    }
    return initial + parts.slice(from).join(' ');
  }

  /* THE REFEREE LINE ON A FIXTURE CARD, in one place, because there are THREE
   * states and two of the four pages could only draw two of them.
   *
   *   rated      an official is named and the desk has his card record.
   *   unrated    an official is named and the desk has NO record for him, so
   *              the match prices at the league rate. This is ordinary — Rob
   *              Jones, Carlos Muñiz and Manuel Jesús Orellana are all being
   *              appointed this season with nothing behind them — and it is
   *              NOT the same fact as nobody having been appointed.
   *   none       no official yet.
   *
   * eflc.html and laliga.html collapsed the middle state into "Ref —", which
   * is this repository's oldest bug wearing a different hat: check-referees
   * opens by recording that "a neutral referee looks exactly like no referee",
   * and that is precisely what the header said while the panel two lines below
   * it said "appointed". today.html was fixed on 24 August and the desks were
   * not, so the rule existed three times and one of the three was right.
   *
   * Returns the text and the tooltip; the caller escapes and wraps, because
   * the three pages differ in markup and none of them should be building the
   * SENTENCE. `shorten` is passed in rather than assumed so that a caller who
   * wants the full name can have it.
   */
  /* The same marker, for a REFEREE TABLE rather than a fixture line.
     A table listing "Tony Harrington · 11 matches · 2.97 yellows" inside the
     Championship desk is a factual claim that he took eleven Championship
     matches, and he took none — they were Premier League. The fixture line has
     carried its dagger since refLabel gained the state; the tables need the
     same one from the same place, or the page contradicts itself. */
  function refBorrowNote(r) {
    if (!r || !r.borrowed) return null;
    return {
      mark: '†',
      title: r.matches + ' match(es) in the '
        + (LEAGUE_LABEL[r.borrowed] || r.borrowed)
        + ', not this division — the rate is scaled to this league and does '
        + 'not count toward its average'
    };
  }

  function refLabel(state, shorten) {
    const cut = typeof shorten === 'function' ? shorten : refShort;
    const r = state || {};
    /* FOUR STATES NOW, and the new one is the honest half of cross_refs.py.
       An official carrying a BORROWED record is priced off a real number, but
       one measured in a different competition — Josh Smith's 27 Championship
       matches on a Premier League appointment. Showing that as an ordinary
       rating would be quietly passing off one league's evidence as another's,
       which is the sort of thing nobody can catch by looking at the page. */
    if (r.ref && r.ref.n && r.ref.borrowed) {
      return {
        text: 'Ref ' + cut(r.ref.n) + '†',
        title: 'No record in this division — priced off ' + r.ref.matches
          + ' match(es) in the ' + (LEAGUE_LABEL[r.ref.borrowed] || r.ref.borrowed)
          + ', scaled to this league’s card rate',
        state: 'borrowed'
      };
    }
    if (r.ref && r.ref.n) return { text: 'Ref ' + cut(r.ref.n), title: null, state: 'rated' };
    if (r.name) {
      return {
        text: 'Ref ' + cut(r.name) + '*',
        title: 'Appointed, but no card record yet — this match prices at the league rate',
        state: 'unrated'
      };
    }
    return { text: 'Ref —', title: null, state: 'none' };
  }

  function matchRefName(name, known) {
    const names = Array.isArray(known) ? known : Object.keys(known || {});
    if (!name) return null;
    /* Exact first, so a table that already agrees is never reinterpreted. */
    if (names.indexOf(name) > -1) return name;
    const want = refNameParts(name);
    if (!want || !want.surnames.length) return null;
    /* Then on the normalised form, which is what closes "A. Herczeg" against
       "A Herczeg" — the same abbreviation differing only by a full stop. */
    const flat = normName(name);
    const same = names.filter((n) => normName(n) === flat);
    if (same.length === 1) return same[0];
    if (same.length > 1) return null;

    const runIn = (a, b) => a.length <= b.length
      && b.some((_, i) => b.slice(i, i + a.length).join(' ') === a.join(' '));
    const hits = names.filter((n) => {
      const has = refNameParts(n);
      if (!has || has.initial !== want.initial || !has.surnames.length) return false;
      return runIn(want.surnames, has.surnames) || runIn(has.surnames, want.surnames);
    });
    if (hits.length) return hits.length === 1 ? hits[0] : null;

    /* MIDDLE INITIALS. "J. A. Gonzalez Esteban" is Jon Ander González
       Esteban, but read as initial J plus surnames [a, gonzalez, esteban] the
       "a" is no run of [ander, gonzalez, esteban], so the two spellings never
       met and scripts/ref-season.mjs gave him a second row (fixtures job, 21-22
       December 2026, stopped by check-referees). Last tier: set the abbreviated
       name's one-letter middle tokens aside, match its surnames as a run, and
       require the fuller name to carry given names starting with those
       letters, in order, before the run. Still unique or nothing. */
    const initials = (p) => {
      let k = 0;
      while (k < p.surnames.length - 1 && p.surnames[k].length === 1) k++;
      return { mids: p.surnames.slice(0, k), core: p.surnames.slice(k) };
    };
    const coversInitials = (ab, full) => {
      const a = initials(ab);
      if (!a.mids.length || ab.initial !== full.initial) return false;
      const f = full.surnames;
      for (let i = 0; i + a.core.length <= f.length; i++) {
        if (f.slice(i, i + a.core.length).join(' ') !== a.core.join(' ')) continue;
        const before = f.slice(0, i);
        if (before.length < a.mids.length) continue;
        if (a.mids.every((m, j) => before[j] && before[j][0] === m)) return true;
      }
      return false;
    };
    const mid = names.filter((n) => {
      const has = refNameParts(n);
      if (!has || !has.surnames.length) return false;
      return coversInitials(want, has) || coversInitials(has, want);
    });
    return mid.length === 1 ? mid[0] : null;
  }

  /* ---- a referee's record THIS season ----
     Since 13 December 2026 the referee tables carry this season's record
     (scripts/ref-season.mjs, by the same count). This counts the finished league games
     he has refereed this season, from the fixture list and the feed's cards
     per fixture, so a card can print the two side by side. The fixture's
     official is joined to the table's spelling through matchRefName, the
     same rule the desks price with. */
  function refSeason(fixtures, fxstats, refName, knownNames) {
    if (!refName || !fxstats || !Array.isArray(fixtures)) return null;
    const known = knownNames && knownNames.length ? knownNames : [refName];
    let n = 0, yc = 0;
    for (const f of fixtures) {
      if (!f || f.st !== 'FT' || !f.ref) continue;
      if (matchRefName(f.ref, known) !== refName) continue;
      const st = fxstats[String(f.id)];
      const h = st && st[f.h], a = st && st[f.a];
      if (!h || !a) continue;
      n++;
      yc += Number(h.yc || 0) + Number(a.yc || 0);
    }
    return { n, ypg: n ? yc / n : null };
  }

  /* ---- pick tracker money math ---- */
  function pickPL(p) {
    if (!p) return 0;
    if (p.status === 'won') return (Number(p.stake) || 0) * ((Number(p.odds) || 0) - 1);
    if (p.status === 'lost') return -(Number(p.stake) || 0);
    return 0; /* pending and void return the stake: zero P/L */
  }

  function summarisePicks(picks) {
    const arr = Array.isArray(picks) ? picks.filter(Boolean) : [];
    const settled = arr.filter((p) => p.status === 'won' || p.status === 'lost');
    const won = arr.filter((p) => p.status === 'won').length;
    const lost = arr.filter((p) => p.status === 'lost').length;
    const pending = arr.filter((p) => p.status === 'pending').length;
    const hit = settled.length ? (100 * won / settled.length) : null;
    const staked = settled.reduce((s, p) => s + (Number(p.stake) || 0), 0);
    const pl = arr.reduce((s, p) => s + pickPL(p), 0);
    const roi = staked ? (100 * pl / staked) : null;
    return { count: arr.length, won, lost, pending, settled: settled.length, hit, staked, pl, roi };
  }

  /* ---- implied booking probability ----
     Maps a risk score to a model-implied P(booked in a match) with a
     logistic curve. Calibration anchors the curve to the data itself:
     the league base booking rate is total yellows per player-match
     (Σ yc / Σ min/90) over the baked season, and the intercept is chosen
     so the minutes-weighted league-average risk lands exactly on that
     base rate. The slope is fixed — one anchor point only pins the
     intercept — at a value that keeps the spread sensible across the
     observed risk range. An estimate, not a market price. */
  const LOGISTIC_SLOPE = 1.1;

  function calibrate(players) {
    let yc = 0, matches = 0, riskW = 0, w = 0;
    (players || []).forEach((p) => {
      if (!p) return;
      const m = Number(p.min) || 0;
      if (m > 0 && p.yc != null) { yc += Number(p.yc) || 0; matches += m / 90; }
      if (p.r != null && m > 0) { riskW += p.r * m; w += m; }
    });
    const baseRate = matches > 0 ? Math.min(0.9, Math.max(0.01, yc / matches)) : 0.12;
    const avgRisk = w > 0 ? riskW / w : 1.0;
    const b = LOGISTIC_SLOPE;
    const a = Math.log(baseRate / (1 - baseRate)) - b * avgRisk;
    return { a, b, baseRate, avgRisk };
  }

  function impliedProb(risk, calib) {
    if (risk == null || !isFinite(risk) || !calib) return null;
    const p = 1 / (1 + Math.exp(-(calib.a + calib.b * risk)));
    return Math.min(0.95, Math.max(0.005, p));
  }

  function fairOdds(prob) {
    if (prob == null || !(prob > 0)) return null;
    return 1 / prob;
  }

  /* Edge of a bookmaker's decimal price against the model probability:
     (odds × p − 1) × 100. Positive means the price pays more than the
     model thinks the chance is worth. */
  function edgePct(bookOdds, prob) {
    const o = Number(bookOdds);
    if (!isFinite(o) || o <= 1 || prob == null || !(prob > 0)) return null;
    return (o * prob - 1) * 100;
  }

  /* ---- the market side of the value chart ----
     A decimal price turned back into the probability it implies. This is the
     RAW implied chance and it is deliberately not called "the market's view",
     because it is not: it includes the bookmaker's margin, so it is biased
     high. A 2.50 shot reads as 40% when the bookmaker's own opinion might be
     37% with 3 points of margin on top.

     THE MARGIN CANNOT BE REMOVED FROM ONE PRICE. De-vigging needs every
     outcome in the market — for "player booked" that means the unbooked side
     too, which no one publishes. Anything else is a guess with a formula
     wrapped round it, so this returns the raw number and the caller is
     expected to show the margin as a band rather than pretend it away. */
  function marketProb(bookOdds) {
    const o = Number(bookOdds);
    if (!isFinite(o) || o <= 1) return null;
    return 1 / o;
  }

  /* The same price with an ASSUMED margin stripped out, for drawing the
     "this is still inside the bookmaker's cut" band. `margin` is the
     overround as a fraction (0.06 = 6%). Explicitly an assumption: it is a
     band on the chart, never a number quoted at a player. */
  const TYPICAL_CARD_MARGIN = 0.06;
  /* The same assumption for the GOALS markets, which are cut finer than the
     card markets: match odds, both-teams-to-score and the goal over-lines are
     the most competitive books on a football match, card markets among the
     least. A separate constant rather than one number reused, because pricing
     a 1X2 leg at the card margin would overstate the drag and quietly flatter
     nothing — it is simply a different market. Assumption, not a quote: it is
     stated wherever a priced number derived from it is printed. */
  const TYPICAL_GOAL_MARGIN = 0.05;
  function marketProbDeVig(bookOdds, margin) {
    const raw = marketProb(bookOdds);
    if (raw == null) return null;
    const m = margin == null ? TYPICAL_CARD_MARGIN : Number(margin);
    if (!isFinite(m) || m < 0 || m >= 1) return raw;
    return raw * (1 - m);
  }

  /* One row of the value chart, and the two thresholds are not the same
     thing — which is the distinction the chart exists to draw.

     To be +EV you must beat the RAW implied probability: stake × odds pays
     only if prob × odds > 1, i.e. prob > 1/odds. The margin makes that bar
     HARDER, not easier, because it inflates the implied number you have to
     clear.

     The de-vigged line sits BELOW the raw one and is the bookmaker's own
     opinion. A model landing between the two disagrees with him — it thinks
     the event likelier than he does — and still loses money, because the
     disagreement is smaller than his cut. That band is where a naive "our
     number is higher than his" read manufactures value out of the vig, and
     it is drawn on the chart for exactly that reason. */
  function valuePoint(prob, bookOdds, margin) {
    const market = marketProb(bookOdds);
    if (prob == null || market == null) return null;
    const fair = marketProbDeVig(bookOdds, margin);
    return {
      model: prob,
      market,
      fair,
      edge: edgePct(bookOdds, prob),
      /* The only one of these worth acting on. */
      beatsPrice: prob > market,
      /* Beats the bookmaker's opinion but not his margin: a disagreement
         that does not pay. */
      insideMargin: prob > fair && prob <= market
    };
  }

  /* ══════════════════════════════════════════════════════════════════
     MODEL v2 — accuracy work (see docs/modelling-review.md).
     All pure, all unit-tested. Three families:
       Tier 1  empirical-Bayes shrinkage + log-odds context (ref/derby)
               + calibration metrics (Brier, log-loss, reliability).
       Tier 2  a fitted logistic GLM (glmProb) whose coefficients live in
               data/model.js — season-prior until a match-level fit runs.
       Tier 3  a Negative-Binomial fouls forecast + a mechanistic
               two-stage fouls→card model.
     ══════════════════════════════════════════════════════════════════ */

  /* ---- Tier 1a: empirical-Bayes shrinkage ----
     A per-90 rate off few minutes is mostly noise (1 yellow in 500 mins
     reads as 0.18/90). Shrink the raw count toward a prior mean, weighted by
     exposure in matches (mins/90): rate = (events + mean·k) / (matches + k).
     k is the prior strength in matches — larger k pulls harder. As matches
     grow the estimate approaches the raw rate. */
  /* How many matches of evidence the position average is worth. ONE value
     for every desk, the PL model builder and the acca engine;
     scripts/check-shrink.mjs holds them to it. 20, not 6, since 21 December
     2026: tested out of sample on 3,088 Premier League appearances, see
     that guard and docs/model.md. */
  const SHRINK_MATCHES = 20;
  function shrinkRate(events, mins, priorMean90, strengthMatches) {
    const ex = (Number(mins) || 0) / 90;
    const k = strengthMatches > 0 ? strengthMatches : SHRINK_MATCHES;
    const m = priorMean90 == null ? 0 : priorMean90;
    if (!(ex > 0)) return m;
    return ((Number(events) || 0) + m * k) / (ex + k);
  }

  /* ---- a player's rate over this season AND the two before it ----
   *
   * THE DECISION (owner, 22 December 2026; research/form-history). The
   * Premier League desk used to price a player on this season alone, pulled
   * to his position's average with 6 games. On ten seasons of match data:
   *   - 6 games trusted an early-season record far too much (this season
   *     alone with 35 games beat it by about +300 log-likelihood), and
   *   - his previous seasons add on top: this season plus the two before,
   *     pulled with HISTORY_K = 25 games, beat the best this-season-only
   *     setting in every unseen season, 2021-22 to 2025-26 (+172 in total).
   * Bookmakers lean on long records the same way; Florentino (0 yellows this
   * season, 6 in the two before) was 8% here and 35% at bet365.
   *
   * `py`/`pm` are the two previous seasons' LEAGUE yellows and minutes
   * (scripts/build-pl-history.py, joined by scripts/league-yellows.mjs).
   * A player with no past league minutes prices on this season with the
   * same K, which is what the test did. Fouls are not touched. */
  const HISTORY_K = 25;
  function historyRate(yc, mins, py, pm, prior) {
    return shrinkRate((Number(yc) || 0) + (Number(py) || 0),
      (Number(mins) || 0) + (Number(pm) || 0), prior, HISTORY_K);
  }

  /* ---- Tier 1b: log-odds context ----
     A referee's card rate (or a derby) should multiply the ODDS, not the
     probability. prob×1.3 sends a 72% pick to 94%; odds×1.3 sends it to 77%.
     scaleOdds multiplies the odds of p by factor f; contextProb chains the
     referee and derby odds-factors and clamps. */
  function logit(p) { return Math.log(p / (1 - p)); }
  function invLogit(x) { return 1 / (1 + Math.exp(-x)); }
  function scaleOdds(p, f) {
    if (p == null || !(p > 0) || !(p < 1) || !(f > 0)) return p;
    const o = (p / (1 - p)) * f;
    return o / (1 + o);
  }
  /* Chains the fixture's odds-factors and clamps. `chaseFactorV` is
     optional and defaults to neutral, so a caller that predates the
     simulator wiring — or a service worker serving a stale index.html —
     gets exactly the old three-factor answer. */
  function contextProb(baseP, refFactor, derbyFactor, venueFactorV, chaseFactorV, magnetFactorV, banFactorV) {
    if (baseP == null) return null;
    let p = scaleOdds(baseP, refFactor == null ? 1 : refFactor);
    p = scaleOdds(p, derbyFactor == null ? 1 : derbyFactor);
    p = scaleOdds(p, venueFactorV == null ? 1 : venueFactorV);
    p = scaleOdds(p, chaseFactorV == null ? 1 : chaseFactorV);
    p = scaleOdds(p, magnetFactorV == null ? 1 : magnetFactorV);
    p = scaleOdds(p, banFactorV == null ? 1 : banFactorV);
    return Math.min(0.95, Math.max(0.005, p));
  }

  /* ---- one yellow from a ban ----
   *
   * THE TEST (research/ban-risk, 18 December 2026; the owner asked for it the
   * same day). Ten Premier League seasons of per-match cards: a player on 4
   * league yellows before his club's 19th game, one booking from a one-match
   * ban, was booked about 10-20% less than his own record says, against
   * players on 2 or 3 yellows and against players on 4 once the cut-off had
   * passed. Fitted on 2016-21, it improved the forecasts for 2021-26. No sign
   * of players taking a card on purpose to serve the ban at a convenient time,
   * and their minutes do not drop.
   *
   * THE FACTOR is the gentle end of that range, 0.90, and ONLY the case that
   * was tested: the Premier League's 5-in-19 rule. The 10-in-32 rule pointed
   * the same way on far too few games to trust, and the other three divisions
   * run different rules (La Liga and Serie A ban at every fifth yellow, all
   * season) that were not tested, so they return 1.
   *
   * `yellows` is the player's LEAGUE yellow count this season from the
   * official source (FPL), NOT the desk's `yc`: on 18 December 2026 that
   * disagreed with FPL for Janelt and Barcola, and a count one too high is
   * exactly the error that switches this on or off. Unknown -> 1.
   * `matchNo` is the number of the match being priced in the club's league
   * season (the gameweek, the same reading the desk's ban strip uses). */
  const BAN_RISK_FACTOR = 0.90;
  const BAN_RISK_RULES = { PL: [{ n: 5, upTo: 19 }] };
  function banRiskFactor(yellows, matchNo, league) {
    const rules = BAN_RISK_RULES[league || 'PL'];
    const y = Number(yellows), m = Number(matchNo);
    if (!rules || yellows == null || matchNo == null || !Number.isInteger(y) || !(m > 0)) return 1;
    for (const r of rules) if (y === r.n - 1 && m <= r.upTo) return BAN_RISK_FACTOR;
    return 1;
  }

  /* ---- the strongest games: the share card's selection ----
     The home page's "Share strongest games" card. Pure, so the selection is
     tested rather than trusted: unplayed fixtures kicking off within `days`
     of `now`, the highest expected cards first, at most `limit`, each with its
     three highest player prices. Every number is passed in from the page's
     own pricing; this only chooses and orders.

     REFEREE-DRIVEN: scripts/check-ref-factor.mjs found the referee adds
     little once the teams are known (this season's record, shrunk, is level
     with ignoring him). So a game whose referee adjustment is
     STRONGEST_REF_FLAG or more is tagged, and the card says why. */
  const STRONGEST_DAYS = 7, STRONGEST_LIMIT = 6, STRONGEST_REF_FLAG = 1.15;

  /* KICK-OFF TIMES NOT YET SET. Until a league schedules a round, the feed
     files every match in it at one placeholder time (La Liga's round 16 all
     read Sunday 16:00 in December 2026), and a card printing that time states
     something nobody has decided. A round of five or more fixtures that all
     share one timestamp is treated as unscheduled, EXCEPT the last two rounds
     of a season, which really are played simultaneously. Returns the set of
     fixture ids whose time is to be confirmed. */
  function kickoffTbc(fixtures) {
    const byRound = {};
    let maxR = 0;
    for (const f of fixtures || []) {
      if (!f || f.r == null) continue;
      (byRound[f.r] = byRound[f.r] || []).push(f);
      maxR = Math.max(maxR, Number(f.r) || 0);
    }
    const out = new Set();
    for (const [r, fs] of Object.entries(byRound)) {
      if (fs.length < 5 || Number(r) >= maxR - 1) continue;
      const t = fs[0].d;
      if (t && fs.every((f) => f.d === t)) fs.forEach((f) => out.add(String(f.id)));
    }
    return out;
  }
  function strongestGames(rows, opts) {
    const o = opts || {};
    const now = Date.parse(o.now || new Date().toISOString());
    const until = now + (o.days == null ? STRONGEST_DAYS : o.days) * 86400000;
    const flag = o.refFlag == null ? STRONGEST_REF_FLAG : o.refFlag;
    return (rows || [])
      .filter((r) => {
        const t = Date.parse(r && r.kickoff);
        return isFinite(t) && t > now && t <= until && !r.finished
          && isFinite(Number(r.exp)) && Number(r.exp) > 0;
      })
      .sort((a, b) => Number(b.exp) - Number(a.exp) || String(a.kickoff).localeCompare(String(b.kickoff)))
      .slice(0, o.limit == null ? STRONGEST_LIMIT : o.limit)
      .map((r) => Object.assign({}, r, {
        refDriven: Number(r.refFactor) >= flag,
        picks: (r.picks || []).filter((x) => x && x.prob > 0)
          .slice().sort((a, b) => b.prob - a.prob).slice(0, 3)
      }));
  }

  /* The rounds a league has really played, in the order it played them. A round
     counts once half its matches have finished, and takes its place from the
     day of its middle one. So two matches of round 23 brought forward to
     December do not make round 23 the latest, and one match moved to the spring
     does not move its round. */
  function roundsPlayed(fixtures) {
    const by = {};
    (fixtures || []).forEach((f) => {
      if (f && f.r != null && f.d) (by[f.r] = by[f.r] || []).push(f);
    });
    return Object.keys(by).map((r) => {
      const done = by[r].filter(isPlayed).map((f) => Date.parse(f.d)).sort((a, b) => a - b);
      return done.length && done.length * 2 >= by[r].length ? { r: Number(r), at: done[(done.length - 1) >> 1] } : null;
    }).filter(Boolean).sort((a, b) => a.at - b.at || a.r - b.r).map((x) => x.r);
  }
  /* "rounds 13–17", or "rounds 3, 5–8" when they are not next to each other. */
  function roundsText(rounds) {
    const list = (rounds || []).slice().sort((a, b) => a - b), runs = [];
    list.forEach((r) => {
      const last = runs[runs.length - 1];
      if (last && r === last[1] + 1) last[1] = r; else runs.push([r, r]);
    });
    return !list.length ? '' : (list.length > 1 ? 'rounds ' : 'round ')
      + runs.map(([a, b]) => (a === b ? a : a + '\u2013' + b)).join(', ');
  }

  /* The date of the last finished match with corner counts, as 'YYYY-MM-DD', or
     null. What a card means by "Results to", the same as the corners pages. */
  function resultsTo(fixtures, stats) {
    return (fixtures || []).reduce((to, f) => {
      const s = (stats || {})[f.id] || {}, has = (c) => s[c] && s[c].corners != null;
      const day = String(f.d).slice(0, 10);
      return isPlayed(f) && has(f.h) && has(f.a) && (!to || day > to) ? day : to;
    }, null);
  }

  /* ---- one day's referees, each against his own league ----
     Every league is on the card, and they do not card alike, so a plain rate
     would only rank the leagues. `sl` is the league average the referee rule
     uses (refCardFactor). Worked in the two decimals the card prints, so the
     difference is always the one between the two numbers a reader can see.
     A borrowed record belongs to another division's average, so it is left out.
     rows = [{ ref, league, ... }]. Null when fewer than DAY_REFS_MIN can be
     listed. */
  const DAY_REFS_MATCHES = 5, DAY_REFS_MIN = 3, DAY_REFS_EACH = 3;
  function dayReferees(rows) {
    const cents = (v) => (typeof v === 'number' && isFinite(v) && v > 0 ? Math.round(v * 100) : null);
    const order = (a, b) => b.ref.matches - a.ref.matches || String(a.ref.n).localeCompare(String(b.ref.n));
    const all = [];
    (rows || []).forEach((row) => {
      const ref = row && row.ref;
      if (!ref || !ref.n || ref.borrowed || !(ref.matches >= DAY_REFS_MATCHES)) return;
      const rate = cents(ref.ypg), average = cents(ref.sl);
      if (rate == null || average == null || rate === average) return;
      all.push(Object.assign({}, row, { rate: rate / 100, average: average / 100, diff: (rate - average) / 100 }));
    });
    /* One man can have two matches, or a record in two leagues under two
       spellings. The record with more matches is the one kept. */
    const kept = [];
    all.slice().sort((a, b) => b.ref.matches - a.ref.matches).forEach((row) => {
      if (!matchRefName(row.ref.n, kept.map((k) => k.ref.n))) kept.push(row);
    });
    if (kept.length < DAY_REFS_MIN) return null;
    const side = (sign) => kept.filter((r) => r.diff * sign > 0)
      .sort((a, b) => Math.round((b.diff - a.diff) * sign * 100) || order(a, b)).slice(0, DAY_REFS_EACH);
    return { more: side(1), fewer: side(-1) };
  }

  /* ---- how often a match gets its cards ----
     COUNTS OF WHAT HAPPENED, for two share cards. No price reads any of this.

     A side's cards are its yellows and reds added together, as the feed gives
     them. The feed is not consistent about a second yellow and the red after it:
     that man can be one, two or three cards, most often one.

     A finished match with no count for either side is left out for both. Past
     CARD_GAP of a side's matches, or a referee's, there is no answer at all: a
     count with holes in it is not a count. */
  const CARD_GAP = 0.1;
  function matchCards(f, fxstats) {
    const st = fxstats && fxstats[String(f.id)];
    const of = (c) => {
      const s = st && st[c];
      if (!s || s.yc == null || s.rc == null) return null;
      const n = Number(s.yc) + Number(s.rc);
      return isFinite(n) ? n : null;
    };
    const h = of(f.h), a = of(f.a);
    return h == null || a == null ? null : { h, a };
  }
  const gapTooBig = (gone, n) => gone > (gone + n) * CARD_GAP;

  /* Each club's matches, and in how many IT was shown 2+ cards (`shown`) and its
     opponent was (`drew`). `share` is how often a side in this league is. */
  function cardTally(fixtures, fxstats) {
    const clubs = {};
    let sides = 0, hits = 0;
    (fixtures || []).forEach((f) => {
      if (!f || !isPlayed(f)) return;
      const c = matchCards(f, fxstats);
      [[f.h, c && c.h, c && c.a], [f.a, c && c.a, c && c.h]].forEach(([club, own, other]) => {
        const t = clubs[club] || (clubs[club] = { n: 0, shown: 0, drew: 0, gone: 0 });
        if (!c) { t.gone++; return; }
        t.n++; sides++;
        if (own >= 2) { t.shown++; hits++; }
        if (other >= 2) t.drew++;
      });
    });
    return { clubs, share: sides ? hits / sides : null };
  }

  /* CARD CLASHES: a side often shown 2+ cards, against one whose opponents
     often are, among the matches of the next few days.

     Both counts must be two matches in three or better, from CLASH_MATCHES or
     more, and above the league's own share: in La Liga two in three is less than
     the average side. THE ORDER is the average of the two shares, each first pulled to its
     league's own by CLASH_PULL matches of it, so 8 of 8 does not pass 17 of 18.
     Level ones go by kick-off, then league, then the match's number. A match has
     one row: whichever way round is stronger, the home side's if they are level.

     leagues = [{ code, fixtures, fxstats }]. Gives { rows, without, counted }:
     `without` is the leagues with a match to come, matches played and no counts at
     all, and `counted` is how many of the rest there are. `rows` is empty when
     there are fewer than CLASH_MIN. */
  const CLASH_MATCHES = 8, CLASH_PULL = 10, CLASH_MIN = 3, CLASH_LIMIT = 6;
  function cardClashes(leagues, opts) {
    const o = opts || {}, now = Date.parse(o.now || new Date().toISOString());
    const until = now + (o.days == null ? STRONGEST_DAYS : o.days) * 86400000;
    const rows = [], without = [];
    let counted = 0;
    (leagues || []).forEach((L) => {
      const due = (L.fixtures || []).filter((f) => {
        const t = Date.parse(f && f.d), st = String((f && f.st) || 'NS').toUpperCase();
        return isFinite(t) && t > now && t <= until && (st === 'NS' || st === 'TBD');
      });
      if (!due.length) return;
      const T = cardTally(L.fixtures, L.fxstats);
      if (T.share == null && Object.keys(T.clubs).length) { without.push(L.code); return; }
      counted++;
      const often = (hit, n) => hit * 3 >= n * 2 && hit > n * T.share;
      const pulled = (hit, n) => (hit + CLASH_PULL * T.share) / (n + CLASH_PULL);
      const pair = (f, side, rival) => {
        const s = T.clubs[side], r = T.clubs[rival];
        if (!s || !r || s.n < CLASH_MATCHES || r.n < CLASH_MATCHES || gapTooBig(s.gone, s.n) || gapTooBig(r.gone, r.n)) return null;
        if (!often(s.shown, s.n) || !often(r.drew, r.n)) return null;
        return { code: L.code, fx: f, side, rival, shown: s.shown, of: s.n, drew: r.drew, rivalOf: r.n,
          score: Math.round((pulled(s.shown, s.n) + pulled(r.drew, r.n)) / 2 * 1e9) / 1e9 };
      };
      due.forEach((f) => {
        const a = pair(f, f.h, f.a), b = pair(f, f.a, f.h);
        const best = a && b ? (b.score > a.score ? b : a) : a || b;
        if (best) rows.push(best);
      });
    });
    rows.sort((a, b) => b.score - a.score || Date.parse(a.fx.d) - Date.parse(b.fx.d)
      || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0) || Number(a.fx.id) - Number(b.fx.id));
    return { rows: rows.length < CLASH_MIN ? [] : rows.slice(0, CLASH_LIMIT), without, counted };
  }

  /* For every referee in a league's table, in how many of his matches there were
     4+ cards (`four`) and both sides were shown 2+ (`both`), of `n`.

     THE SAME MATCHES AS HIS YELLOW CARD AVERAGE, or nothing: refSeason's rule
     for which are his, and when `n` is not the row's own `matches` one of the two
     files is behind the other and he is left out. So is a row that two different
     men's names both join ("E Bell" for an Elliot and an Edward). */
  /* Two first names no man has both of. A letter fits any name it begins, Sam is
     Samuel, and the short forms that are not simply cut off are listed. */
  const SHORT_NAMES = { andy: 'andrew', steve: 'stephen', steven: 'stephen', tony: 'anthony', tom: 'thomas', mike: 'michael', dave: 'david', bobby: 'robert', bob: 'robert', jim: 'james', bill: 'william', will: 'william' };
  const twoMen = (a, b) => {
    const [x, y] = [a, b].map((n) => normName(n).split(' ')[0]).map((n) => SHORT_NAMES[n] || n);
    return !x.startsWith(y) && !y.startsWith(x);
  };
  function refCardCounts(fixtures, fxstats, refs) {
    const list = Array.isArray(refs) ? refs : [], known = list.map((r) => r.n), joined = {}, got = {};
    (fixtures || []).forEach((f) => {
      if (!f || f.st !== 'FT' || !f.ref) return;
      if (!(f.ref in joined)) joined[f.ref] = matchRefName(f.ref, known);
      const n = joined[f.ref];
      if (!n) return;
      const t = got[n] || (got[n] = { n: 0, four: 0, both: 0, gone: 0, as: [] });
      if (t.as.indexOf(f.ref) < 0) t.as.push(f.ref);
      const c = matchCards(f, fxstats);
      if (!c) { t.gone++; return; }
      t.n++;
      if (c.h + c.a >= 4) t.four++;
      if (c.h >= 2 && c.a >= 2) t.both++;
    });
    const out = {};
    list.forEach((r) => {
      const t = got[r.n];
      if (!t || !t.n || t.n !== r.matches || gapTooBig(t.gone, t.n)) return;
      if (t.as.some((a, i) => t.as.slice(i + 1).some((b) => twoMen(a, b)))) return;
      out[r.n] = { n: t.n, four: t.four, both: t.both };
    });
    return out;
  }

  /* ---- the opponent: card magnets ----
     Some sides get their opponents booked more than others do. Measured, not
     assumed: scripts/check-magnet.mjs walks eight seasons (2018/19-2025/26) of
     the Premier League, La Liga and Serie A forward, about 15,800 team-games,
     predicting each side's yellows from what was known before kick-off (its
     own rate, the referee, home or away). The opponent's "cards drawn" (the
     yellows ITS opponents have been shown, per game, to date) adds to that:
     fitted on 2018/19-2022/23, it improves the prediction on the three unseen
     seasons, and sides facing the top third of magnets took about 0.35 more
     yellows a game than sides facing the bottom third, against a gate of 0.2.
     It survives a team-strength control (goal difference) almost unchanged.

     MAGNET_WEIGHT is the exponent fitted on the training seasons. The cap
     (±10%) is the agreed limit, close to what the measured spread implies, and
     it also bounds any overlap with the Premier League's game-state factor.

     NOT THE CHAMPIONSHIP. The record has no Championship seasons, and its own
     2026-27 games show no effect yet, so that desk does not use it (the guard
     asserts as much) until its own data says otherwise. */
  const MAGNET_WEIGHT = 0.59, MAGNET_SHRINK = 5, MAGNET_CAP = 0.10, MAGNET_MIN_FIXTURES = 30;
  const MAGNET_LEAGUES = ['PL', 'LL', 'SA'];

  /* Cards drawn per club from finished fixtures: for each club, games played
     and the yellows shown to its opponents. `before` (ISO date) keeps only
     fixtures that kicked off earlier, for walking a record forward. */
  function drawTable(fixtures, fxstats, opts) {
    const o = opts || {};
    const clubs = {};
    let cards = 0, sides = 0, n = 0;
    for (const f of fixtures || []) {
      if (!f || f.st !== 'FT') continue;
      if (o.before && !(String(f.d || '') < String(o.before))) continue;
      const st = fxstats && fxstats[String(f.id)];
      const h = st && st[f.h], a = st && st[f.a];
      if (!h || !a || h.yc == null || a.yc == null) continue;
      const hy = Number(h.yc), ay = Number(a.yc);
      if (!isFinite(hy) || !isFinite(ay)) continue;
      const H = clubs[f.h] || (clubs[f.h] = { n: 0, drawn: 0 });
      const A = clubs[f.a] || (clubs[f.a] = { n: 0, drawn: 0 });
      H.n++; A.n++; H.drawn += ay; A.drawn += hy;
      cards += hy + ay; sides += 2; n++;
    }
    return { clubs, fixtures: n, perSide: sides ? cards / sides : null };
  }

  /* The factor for a side facing `opp`. Shrunk towards the league with
     MAGNET_SHRINK games of weight, raised to MAGNET_WEIGHT, clamped to ±10%.
     Neutral (1) with no table, too few fixtures, or an unknown club. */
  function magnetFactor(table, opp) {
    const L = table && Number(table.perSide);
    if (!table || !(L > 0) || !(table.fixtures >= MAGNET_MIN_FIXTURES)) return { value: 1, rate: null, league: null, n: 0 };
    const c = table.clubs && table.clubs[opp];
    const n = c ? c.n : 0, drawn = c ? c.drawn : 0;
    const rate = (drawn + MAGNET_SHRINK * L) / (n + MAGNET_SHRINK);
    const raw = Math.pow(rate / L, MAGNET_WEIGHT);
    const value = Math.min(1 + MAGNET_CAP, Math.max(1 - MAGNET_CAP, raw));
    return { value, rate: n ? drawn / n : null, league: L, n };
  }

  /* ---- venue ----
     Away sides collect more cards than home sides, consistently and across
     every season in the record. The desk already applies this at fixture
     level through the home/away cards-against split; these are the
     per-player equivalents, taken from the forecast branch's model.py. */
  const HOME_FACTOR = 0.95, AWAY_FACTOR = 1.08;
  function venueFactor(isHome) {
    if (isHome == null) return 1;
    return isHome ? HOME_FACTOR : AWAY_FACTOR;
  }

  /* ---- game state (chase) ----
     A side being outplayed chases the game and fouls tactically; a
     comfortable favourite does not. Fed by the match model below, which
     vendors Plsimulator's fitted ratings.

     The argument is the player's OWN side's expected result share
     (simResultShare: P(win) + P(draw)/2), not its raw win probability —
     see the note there, it is the difference between redistributing risk
     across a mismatch and inflating it league-wide. So an underdog prices
     up and a heavy favourite prices down. Neutral at 1.0 when nothing is
     supplied, so an unrated fixture behaves exactly as it did before the
     wiring. Clamped hard — this is a nudge, not a re-rating. */
  const CHASE_SLOPE = 0.30, CHASE_MIN = 0.85, CHASE_MAX = 1.20;
  function chaseFactor(winProb) {
    /* Guard the value before coercing: Number(null) and Number('') are both
       0, which would read "no simulator input" as "certain to lose" and
       quietly mark up every unwired fixture. */
    if (winProb == null || winProb === '' || typeof winProb === 'boolean') return 1;
    const w = Number(winProb);
    if (!isFinite(w) || w < 0 || w > 1) return 1;
    return Math.min(CHASE_MAX, Math.max(CHASE_MIN, 1 + (0.5 - w) * CHASE_SLOPE));
  }

  /* ══════════════════════════════════════════════════════════════════
     THE MATCH MODEL — Plsimulator's fitted ratings, reproduced exactly.

     The desk models cards. It has never modelled the match those cards
     are shown in, so `chaseFactor` above sat inert: nothing could tell it
     who was likely to be chasing. Plsimulator fits that model weekly and
     publishes it as a bundle (`model.json`), which `data/sim_model.js`
     vendors in club-code form.

     What follows is the bundle's own arithmetic, ported function for
     function from `plsim/models.py` so the two products cannot drift:

       lambda_home = BASE_H x attack(home) x defence(away) x homeAdv(home)
       lambda_away = BASE_A x attack(away) x defence(home)

     then a Poisson product over the scoreline grid with the Dixon-Coles
     (1997) low-score correction, which lifts 0-0 and 1-1 and trims 1-0 and
     0-1 — the four scorelines independent Poisson is known to get wrong.
     Note the asymmetry is deliberate and matches the source: the home
     side's own home-advantage rating multiplies its rate, the away side
     has no equivalent term.

     Two numbers come out that the desk wants:
       - win probability per side, which is what `chaseFactor` consumes;
       - P(margin <= 1), the fitted closeness of the fixture.
     ══════════════════════════════════════════════════════════════════ */

  /* Per-team goal cap for the grid, matching the source model's MAX_GOALS.
     P(11+ goals for one side) is ~3e-4 at the highest rate the bundle
     produces and the residual is normalised across the grid below, which
     leaves the recovered mean a hair under the goal rate. Same cap, same
     normalisation, same tiny bias as Plsimulator — deliberately, so the
     two products agree to floating point. */
  const SIM_MAX_GOALS = 10;

  function simPositive(v) {
    const n = Number(v);
    return (isFinite(n) && n > 0) ? n : null;
  }

  /* Goal rates for one fixture. `home`/`away` are keys into model.teams —
     club short codes in the vendored bundle. Null when either side is
     unknown or its ratings are unusable, which is the honest answer: a
     promoted club the simulator has not rated yet must not be silently
     handed league-average strength. */
  function simLambdas(home, away, model) {
    if (!model || !model.teams) return null;
    const th = model.teams[home], ta = model.teams[away];
    if (!th || !ta) return null;
    const c = model.constants || {};
    const bh = simPositive(c.BASE_H), ba = simPositive(c.BASE_A);
    if (bh == null || ba == null) return null;
    const attH = simPositive(th.attack), defH = simPositive(th.defence);
    const attA = simPositive(ta.attack), defA = simPositive(ta.defence);
    if (attH == null || defH == null || attA == null || defA == null) return null;
    /* Per-club home advantage defaults to neutral, exactly as the source
       model does (`th.get("home", 1.0)`). */
    const advH = simPositive(th.home) == null ? 1 : simPositive(th.home);
    return { lh: bh * attH * defA * advH, la: ba * attA * defH };
  }

  /* Poisson pmf for 0..n, built by recurrence (p_k = p_{k-1} x lam / k) so
     no factorial table is needed and nothing overflows. */
  /* ---- suspension watch ------------------------------------------------
   *
   * P(a player collects at least `need` more cautions over `matches`), from a
   * per-90 yellow rate and the share of a match he is expected to play.
   * Cautions in a season behave close enough to Poisson for this: they are
   * rare, roughly independent between matches, and the alternative — a
   * binomial on P(carded) — throws away the fact that a player can be booked
   * only once per match anyway, which is the same thing to two decimals at
   * these rates.
   *
   * This exists because a suspension strip has to answer "how likely is a ban
   * in the next three matches", not "what is his card rate". The second is
   * not a substitute for the first: a defender on four cautions and a modest
   * rate is in far more danger than a wild midfielder on none.
   */
  function pCardsAtLeast(y90, expMin, matches, need) {
    /* Same rule as suspensionCycle: a null rate is unknown, not zero. Without
       this, a player with no card rate reads as "0% chance of a ban" — the
       most reassuring possible answer about someone nobody has measured. */
    if (y90 == null || expMin == null || matches == null || need == null) return null;
    const y = Number(y90), m = Number(expMin), k = Number(matches), n = Number(need);
    if (!isFinite(y) || y < 0 || !isFinite(m) || m <= 0) return null;
    if (!isFinite(k) || k <= 0 || !isFinite(n)) return null;
    if (n <= 0) return 1;                       // already there
    const lam = y * (m / 90) * k;
    if (!(lam > 0)) return 0;
    /* 1 - P(fewer than `need`), summed on the low side where the terms are
       largest, so the subtraction never loses the answer to rounding. */
    let term = Math.exp(-lam), below = term;
    for (let i = 1; i < n; i++) {
      term *= lam / i;
      below += term;
    }
    return Math.min(1, Math.max(0, 1 - below));
  }

  /* Where a player sits in his current cycle, and what he needs for a ban.
   * Spain: every five cautions is one match, the counter restarts, and the
   * next five carry the same penalty (RFEF art. 112 — see
   * docs/spain-suspensions.md). So the position in the cycle is the season
   * total modulo the threshold, NOT the total itself: a player on ten has
   * served two bans and is on zero again, not eight-tenths of the way to a
   * third. */
  /* The next ban a player is heading for, under whichever scheme his league
   * actually uses. ONE function, because the two schemes are easy to mix up
   * and the failure is silent both ways round: England's ladder applied to
   * Spain invents bans nobody serves, and Spain's cycle applied to England
   * forgives a player who has already used up his 5- and 10-rungs.
   *
   * scheme, from data/leagues.py and shipped in each dataset:
   *   {kind:'cycle',  at, ban}                    Spain — repeats, no gate
   *   {kind:'ladder', rungs:[{at,ban,by}], review} England — cumulative,
   *                                                escalating, gated by the
   *                                                club's match number
   *   {kind:'ladder', rungs:[...], then_every: n}  Italy — the same ladder
   *                                                shape with an OPEN TAIL:
   *                                                after the last rung every
   *                                                n further cautions is
   *                                                another ban, for ever.
   *                                                Nobody is ever "dead" on
   *                                                a ladder with a tail.
   *
   * `played` is how many league matches the player's CLUB has played, which
   * is what the English gates are measured in. It is ignored by a cycle.
   *
   * Returns {need, ban, at, by, dead} or null:
   *   need  cautions still required for the next ban
   *   ban   matches that ban costs
   *   at    the threshold it is counted to
   *   by    the club match it must be reached by, null if ungated
   *   dead  true when every rung is out of reach — the player cannot be
   *         suspended by accumulation again this season, which is a real
   *         state a watchlist must not hide by showing the last rung anyway
   */
  function nextSuspension(seasonCards, played, scheme) {
    if (seasonCards == null || !scheme) return null;
    const c = Number(seasonCards);
    if (!isFinite(c) || c < 0) return null;

    if (scheme.kind === 'cycle') {
      const cyc = suspensionCycle(c, scheme.at);
      if (!cyc) return null;
      return { need: cyc.need, ban: scheme.ban || 1, at: scheme.at,
               by: null, dead: false, inCycle: cyc.inCycle, served: cyc.served };
    }

    const rungs = (scheme.rungs || []).slice().sort((a, b) => a.at - b.at);
    const p = Number(played);
    for (const r of rungs) {
      if (c >= r.at) continue;                     // already passed this rung
      /* A gate is a DEADLINE on the club's match number. Once it is behind
         you the rung can no longer be reached however many cautions follow,
         so the watch has to move on to the next one rather than keep
         counting toward a ban that cannot happen. */
      if (r.by != null && isFinite(p) && p >= r.by) continue;
      return { need: r.at - c, ban: r.ban, at: r.at, by: r.by, dead: false,
               inCycle: c, served: rungs.filter((x) => c >= x.at).length };
    }
    /* THE TAIL. Italy's Codice di Giustizia Sportiva bans at the 5th, 10th,
       14th, 17th and 19th caution and then at EVERY caution after that. The
       rungs above stop at 19; `then_every` says what happens past the last
       one. The next threshold is the first step past the current count, and
       the ban is the last rung's, because nothing in the Italian rule ever
       escalates the ban itself. A player on twenty-three has served eight
       bans and is one caution from the ninth. */
    const step = Number(scheme.then_every);
    if (rungs.length && isFinite(step) && step > 0) {
      const last = rungs[rungs.length - 1];
      const past = Math.max(0, Math.floor(c) - last.at);
      const target = last.at + step * (Math.floor(past / step) + 1);
      return { need: target - c, ban: last.ban, at: target, by: null, dead: false,
               inCycle: c, served: rungs.length + Math.floor(past / step) };
    }
    return { need: null, ban: null, at: null, by: null, dead: true,
             inCycle: c, served: rungs.filter((x) => c >= x.at).length };
  }

  function suspensionCycle(seasonCards, threshold) {
    /* null and undefined are REJECTED, not coerced. Number(null) is 0, so
       without this an unknown card count becomes "on zero, needs five" —
       which is a confident claim about a player nobody has counted. The whole
       strip rests on "no data" and "no cards" being different answers, and
       this is where that distinction is either kept or quietly lost. */
    if (seasonCards == null || threshold == null) return null;
    const c = Number(seasonCards), t = Number(threshold);
    if (!isFinite(c) || c < 0 || !isFinite(t) || t <= 0) return null;
    const inCycle = Math.floor(c) % t;
    return { inCycle, need: t - inCycle, served: Math.floor(Math.floor(c) / t) };
  }

  function simPoissonPmf(lam, n) {
    const p = [Math.exp(-lam)];
    for (let k = 1; k <= n; k++) p[k] = p[k - 1] * lam / k;
    return p;
  }

  /* The Dixon-Coles correction, applied to the four low scorelines only.
     Returned normalised, so the grid is a proper distribution whatever the
     correction and the goal cap did to the total. */
  function simScoreGrid(lh, la, rho, maxGoals) {
    if (!(lh > 0) || !(la > 0)) return null;
    const n = (maxGoals == null || !(maxGoals >= 1)) ? SIM_MAX_GOALS : Math.floor(maxGoals);
    const G = n + 1;
    const ph = simPoissonPmf(lh, n), pa = simPoissonPmf(la, n);
    const grid = new Array(G * G);
    for (let h = 0; h < G; h++) {
      for (let a = 0; a < G; a++) grid[h * G + a] = ph[h] * pa[a];
    }
    const r = Number(rho);
    if (isFinite(r) && r !== 0) {
      /* Clamped at zero: at the fitted rho (~-0.09) no real goal rate can
         drive a tau negative, but a corrupt bundle should degrade to a
         zero cell rather than a negative probability. */
      const tau = (i, t) => { grid[i] = Math.max(0, grid[i] * t); };
      tau(0, 1 - lh * la * r);        // 0-0
      tau(1, 1 + lh * r);             // 0-1
      tau(G, 1 + la * r);             // 1-0
      tau(G + 1, 1 - r);              // 1-1
    }
    let total = 0;
    for (let i = 0; i < grid.length; i++) total += grid[i];
    if (!(total > 0)) return null;
    for (let i = 0; i < grid.length; i++) grid[i] /= total;
    return grid;
  }

  /* The goal lines folded out of the grid alongside the result. Not a
     parameter with a default scattered at each call site, because two callers
     with two default lists is how the desk ends up publishing two different
     "over 2.5" numbers for one fixture. */
  const SIM_GOAL_LINES = [0.5, 1.5, 2.5, 3.5];

  /* Fold a grid into the numbers the desk uses. `close` is P(margin <= 1)
     — a draw or a one-goal win either way. That is the fitted "tight
     match" signal: cards follow games that stay live, which is not the
     same set as the historic rivalries in the derby list.
   *
   * BTTS AND THE OVER-LINES COME OUT OF THE SAME WALK, deliberately. They are
   * sums over the identical grid the result probabilities are read from, so
   * computing them anywhere else would be a second implementation of one
   * distribution — and the two would drift the first time the goal cap or the
   * Dixon-Coles correction moved. The extra cost is four comparisons a cell.
   *
   * `over` is keyed by line and strictly OVER: a 2-2 draw does not settle
   * over 3.5. The half-lines mean no scoreline sits on the line, but the
   * comparison is written `>` rather than `>=` so an integer line passed by a
   * caller settles the way a book would settle it. */
  function simOutcomes(grid, maxGoals, lines) {
    if (!Array.isArray(grid) || !grid.length) return null;
    const n = (maxGoals == null || !(maxGoals >= 1)) ? SIM_MAX_GOALS : Math.floor(maxGoals);
    const G = n + 1;
    if (grid.length !== G * G) return null;
    const ls = (Array.isArray(lines) && lines.length) ? lines : SIM_GOAL_LINES;
    let home = 0, draw = 0, away = 0, close = 0, expH = 0, expA = 0, btts = 0;
    const over = {};
    for (const l of ls) over[l] = 0;
    for (let h = 0; h < G; h++) {
      for (let a = 0; a < G; a++) {
        const p = grid[h * G + a];
        if (h > a) home += p; else if (h === a) draw += p; else away += p;
        if (Math.abs(h - a) <= 1) close += p;
        expH += h * p; expA += a * p;
        if (h >= 1 && a >= 1) btts += p;
        const tot = h + a;
        for (const l of ls) if (tot > l) over[l] += p;
      }
    }
    return { home, draw, away, close, expH, expA, btts, over };
  }

  /* A side's expected RESULT SHARE: P(win) + P(draw)/2.

     This, not the raw win probability, is what the game-state factor must
     be fed, and the reason is calibration rather than taste. `chaseFactor`
     is neutral at 0.5, but a win probability cannot average 0.5 across a
     three-way market — the draw takes roughly a quarter of the mass, so
     the average side's win probability is nearer 0.37. Feeding it raw
     marks up BOTH sides of an even fixture (measured: x1.013 and x1.068 on
     Arsenal-City), drifting every player's number upward by a few percent
     league-wide on no evidence at all, and pulling the model off the base
     rate the logistic is anchored to.

     Result share is the standard two-way reduction of a three-way market —
     the same W + D/2 that points-share and win-expectancy use. The two
     sides' shares sum to exactly 1, so their chase factors are mirror
     images about 1.0 and the league's expected card total is unchanged:
     the factor redistributes risk between the sides of a mismatch instead
     of inflating it everywhere. Null in, null out. */
  function simResultShare(sim, isHome) {
    if (!sim || isHome == null) return null;
    const w = Number(isHome ? sim.home : sim.away), d = Number(sim.draw);
    if (!isFinite(w) || !isFinite(d)) return null;
    return Math.min(1, Math.max(0, w + d / 2));
  }

  /* One call per fixture: ratings in, everything the desk needs out.
     Null when the fixture cannot be rated — callers treat that as "no
     simulator input" and every factor downstream stays neutral. */
  function simFixture(home, away, model, opts) {
    const lam = simLambdas(home, away, model);
    if (lam == null) return null;
    const n = (opts && opts.maxGoals) || SIM_MAX_GOALS;
    const rho = (model.constants || {}).DC_RHO;
    const grid = simScoreGrid(lam.lh, lam.la, rho, n);
    if (grid == null) return null;
    const o = simOutcomes(grid, n, opts && opts.goalLines);
    if (o == null) return null;
    return {
      lh: lam.lh, la: lam.la,
      home: o.home, draw: o.draw, away: o.away,
      close: o.close, expH: o.expH, expA: o.expA,
      btts: o.btts, over: o.over,
    };
  }

  /* ---- hazard form of the card forecast ----
     P(booked in a full match) = yellows/90 x every match factor, capped at
     CARD_CHANCE_CAP; spread over the minutes he plays as a constant hazard,
     lambda = -ln(1 - P) x (expected minutes / 90), P(card) = 1 - exp(-lambda).

     WHY THE RATE IS THE CHANCE (changed 21 December 2026). This used to be
     lambda = yellows/90 x minutes/90, which treats the rate as a Poisson mean
     and reads 0.30 a match as a 26% chance. But a player is booked at most
     once a match (a second yellow is a red), so his yellows per 90 already IS
     his chance of a booking in a full 90. The old form under-priced every
     player, by y^2/2 roughly, and summed over a squad it cost every match
     about half a card: the logged record had the desks at 3.59 cards a match
     against 4.24 actual, and rebuilding the season with this form closed
     nearly all of it in all four divisions. docs/model.md has the test.

     Minutes still enter through the hazard, so half a match at 30% is
     1 - 0.7^0.5 (16.3%), and two halves compose back into exactly 30%. */
  const CARD_CHANCE_CAP = 0.9;
  const CARD_CONVERSION = 'full90';
  function cardLambda(y90, expMin, factors) {
    const y = Number(y90), m = Number(expMin);
    if (!isFinite(y) || y < 0 || !isFinite(m) || m <= 0) return null;
    const f = factors || {};
    const mul = [f.ref, f.venue, f.derby, f.opponent, f.chase, f.ban]
      .reduce((acc, v) => acc * (isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 1), 1);
    const p = Math.min(CARD_CHANCE_CAP, y * mul);
    return p > 0 ? -Math.log(1 - p) * (m / 90) : 0;
  }
  /* THE season base probability, for every desk.
   *
   * P(booked in a full match) from a per-90 yellow rate: the rate itself,
   * times any factors, capped (see cardLambda). One definition, because until this
   * existed the three desks had two, and the difference was visible the
   * moment they appeared on one page together.
   *
   * WHY NOT THE GLM. data/model.js also carries a logistic over (yellow rate,
   * foul rate, position), and the Premier League desk priced through it. Run
   * over the shipped squads it comes out at a mean of 20.2% against an
   * observed 17.4% cards per 90, with a top end of 62%; the hazard gives
   * 16.0% and 40%. Those are not close calls:
   *
   *   - A 0.174 rate is a 17.4% full-match chance. (This note once said
   *     the hazard's 16.0% reproduced the league's rate; it did not, and the
   *     1.4 points per player is the half-card a match the record missed.)
   *   - The most-carded player in a division picks up about twelve yellows
   *     in thirty-eight matches. That is ~32%, not 62%.
   *   - The GLM's foul term (weight 1.1 per foul/90) dominates its top end,
   *     and a foul-heavy player is not the same as a booked player. That is
   *     the same finding that took the Championship desk off the foul-heavy
   *     risk score as a PRICE a year ago — it stayed a good RANKING, which
   *     is what the risk column still is.
   *
   * The GLM is not deleted: `basis` in data/model.js is still "season-prior",
   * meaning those coefficients were set rather than fitted. If the Tier 2
   * fitter ever accumulates enough real match rows to flip it to "match-fit",
   * a fitted logistic may well beat this — but it would have to be shown to
   * be calibrated first, which is what scripts/check-models.mjs now measures.
   */
  function pCardSeason(y90, factors) {
    return pCardFromLambda(cardLambda(y90, 90, factors));
  }

  function pCardFromLambda(lam) {
    const l = Number(lam);
    if (!isFinite(l) || l < 0) return null;
    /* Capped just below certainty. Past lambda ~37 the exponential
       underflows and 1 - exp(-l) rounds to exactly 1, which would hand the
       value layer a fair price of 1.00 and an infinite implied edge. No
       real player gets near it — lambda 7 is already 0.999 — so the cap
       only ever catches a bad input. */
    return Math.min(0.999, 1 - Math.exp(-l));
  }

  /* ---- Tier 1c: calibration metrics ----
     preds is an array of {p, y} with y in {0,1}. */
  function brier(preds) {
    const a = (preds || []).filter((d) => d && d.p != null && (d.y === 0 || d.y === 1));
    if (!a.length) return null;
    return a.reduce((s, d) => s + (d.p - d.y) * (d.p - d.y), 0) / a.length;
  }
  function logLoss(preds) {
    const a = (preds || []).filter((d) => d && d.p != null && (d.y === 0 || d.y === 1));
    if (!a.length) return null;
    const e = 1e-15;
    return -a.reduce((s, d) => {
      const p = Math.min(1 - e, Math.max(e, d.p));
      return s + (d.y * Math.log(p) + (1 - d.y) * Math.log(1 - p));
    }, 0) / a.length;
  }
  function reliability(preds, bins) {
    const nb = bins > 0 ? bins : 10;
    const a = (preds || []).filter((d) => d && d.p != null && (d.y === 0 || d.y === 1));
    const acc = Array.from({ length: nb }, (_, i) => ({ lo: i / nb, hi: (i + 1) / nb, n: 0, sp: 0, sy: 0 }));
    a.forEach((d) => { const i = Math.min(nb - 1, Math.max(0, Math.floor(d.p * nb))); acc[i].n++; acc[i].sp += d.p; acc[i].sy += d.y; });
    return acc.map((b) => ({ lo: b.lo, hi: b.hi, n: b.n, meanP: b.n ? b.sp / b.n : null, obs: b.n ? b.sy / b.n : null }));
  }

  /* ---- Tier 2: logistic GLM inference ----
     coef = {intercept, weights:{feature:beta}}; feats = {feature:value}.
     Missing features contribute nothing (treated as 0). */
  function glmProb(feats, coef) {
    if (!coef || coef.intercept == null) return null;
    let z = coef.intercept;
    const w = coef.weights || {};
    for (const k in w) { const v = feats ? feats[k] : null; if (v != null && isFinite(v)) z += w[k] * v; }
    return Math.min(0.999, Math.max(0.001, invLogit(z)));
  }

  /* ---- Tier 3: fouls forecast + two-stage card ---- */
  function gammaln(x) {
    const g = [76.18009172947146, -86.50532032941677, 24.01409824083091,
      -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
    let y = x, tmp = x + 5.5; tmp -= (x + 0.5) * Math.log(tmp);
    let ser = 1.000000000190015;
    for (let j = 0; j < 6; j++) { y++; ser += g[j] / y; }
    return -tmp + Math.log(2.5066282746310005 * ser / x);
  }
  /* Expected fouls in a match = per-90 rate × expected 90s played. */
  function expectedFouls(foulRate90, expMinutes) {
    if (foulRate90 == null || !isFinite(foulRate90)) return null;
    return foulRate90 * ((expMinutes == null ? 90 : expMinutes) / 90);
  }
  /* P(count > line) for a Negative Binomial with mean mu and size r
     (variance = mu + mu²/r; r→∞ is Poisson). For an over-line.5 market pass
     the integer line (e.g. 1 for over 1.5). */
  function nbTailProb(mu, r, line) {
    if (mu == null || !(mu > 0)) return null;
    const size = r > 0 ? r : 8;
    /* r -> infinity IS Poisson, and this function said so in its own comment
       while returning NaN for it: gammaln(k + Infinity) is Infinity, and the
       log-pmf then differences two infinities. sumNegBin hands back an
       infinite size whenever the moment match comes out under-dispersed, so
       this is reachable, and a NaN here renders as "NaN%" on a fixture card. */
    if (!isFinite(size)) {
      let cdfP = 0, term = Math.exp(-mu);
      for (let k = 0; k <= line; k++) {
        cdfP += term;
        term *= mu / (k + 1);
      }
      return Math.min(1, Math.max(0, 1 - cdfP));
    }
    const p = size / (size + mu);
    let cdf = 0;
    for (let k = 0; k <= line; k++) {
      const logpmf = gammaln(k + size) - gammaln(size) - gammaln(k + 1) + size * Math.log(p) + k * Math.log(1 - p);
      cdf += Math.exp(logpmf);
    }
    return Math.min(1, Math.max(0, 1 - cdf));
  }
  /* Mechanistic card chance: bookings ~ Poisson(expFouls × perFoulHazard),
     so P(≥1 caution) = 1 − exp(−expFouls × hazard). The hazard is the
     league cards-per-foul, scaled by the referee. */
  function cardProbFromFouls(expFouls, perFoulHazard) {
    if (expFouls == null || perFoulHazard == null || !(perFoulHazard >= 0)) return null;
    return Math.min(0.95, Math.max(0.005, 1 - Math.exp(-expFouls * perFoulHazard)));
  }
  /* Minutes-weighted league mean of a per-90 rate. The same weighting
     build-model.mjs uses, because a rate averaged over PLAYERS rather than
     over MINUTES is dominated by squad players with 90 minutes and a fluke. */
  function leagueRate90(players, key) {
    var sw = 0, sv = 0;
    (players || []).forEach(function (p) {
      var m = Number(p && p.min) || 0, v = p ? p[key] : null;
      if (m > 0 && v != null && isFinite(v)) { sw += m; sv += v * m; }
    });
    return sw > 0 ? sv / sw : null;
  }
  /* THE TWO-STAGE HAZARD, in one place.
   *
   * Cards per foul, anchored so a player on the league's average foul rate
   * comes out at the league's base card rate:
   *
   *     P(card) = 1 - exp(-fouls x hazard),  solved at the league average
   *     =>  hazard = -ln(1 - baseRate) / foulLeague
   *
   * This is NOT the raw cards-per-foul the referee table carries. On Premier
   * League data the referee tables average 0.174 and this anchoring gives
   * 0.196 — a 12% gap, because the referee figure counts every card in the
   * match against every foul in it, while this one is calibrated to the
   * per-player probability the desk actually prints.
   *
   * It lives here because build-model.mjs bakes it for the Premier League and
   * the other two desks have no model file and must derive it at runtime. Two
   * implementations of that line is how the three desks would go back to
   * pricing different things — which is what check-models.mjs exists to catch.
   */
  function twoStageHazard(baseRate, foulLeague) {
    if (!(baseRate > 0) || !(baseRate < 1) || !(foulLeague > 0)) return null;
    return -Math.log(1 - baseRate) / foulLeague;
  }
  /* ONE POPULATION FOR BOTH HALVES OF THAT RATIO.
   *
   * The hazard is a league's cards divided by that league's fouls, so the two
   * have to be measured over the same players or it is not a rate of anything.
   * The desks were dividing calibrate(EVERY player).baseRate by a foul rate
   * averaged over RATED players only — everyone with both a yellow rate and a
   * foul rate. A player with minutes and yellows but no fouls figure therefore
   * contributed cards to the numerator and nothing to the denominator.
   *
   * WHICH WAY THAT BIT depends entirely on how those players card, so it is
   * worth having measured rather than reasoned. There are 40 to 47 of them per
   * desk and they card at 0.038 to 0.045 per player-match against the rated
   * population's 0.166 to 0.209 — about a quarter of the rate, because a feed
   * that has no fouls for a player is generally not recording his yellows
   * properly either. So they DILUTED the numerator and the hazard read LOW:
   * the Championship by 5.4%, La Liga by 7.0%, Serie A by 4.6%. The desks were
   * under-pricing a card on the fouls path, not over-pricing it.
   *
   * That was invisible for as long as every row had a foul rate, which was
   * true of the ScoutingStats export the Premier League was built from: rated
   * and all were the same set, and the runtime answer matched the one
   * build-model.mjs bakes, to four decimal places. Moving the Premier League
   * onto API-Football, where some rows carry yellows and no fouls, pulled them
   * apart — 0.1852 against a baked 0.192, a 3.5% gap, on a constant three
   * desks price fouls with. tests/test-core.mjs caught it before it shipped.
   *
   * So the filter lives HERE, next to the arithmetic that depends on it,
   * rather than being restated at each call site where one copy can drift.
   * calibrate() itself is untouched: over every player is the right population
   * for the logistic the desks print, and only this ratio needs the narrower
   * one.
   */
  function leagueHazard(players) {
    var rated = (players || []).filter(function (p) {
      return p && p.y != null && p.f != null;
    });
    if (!rated.length) return null;
    return twoStageHazard(calibrate(rated).baseRate, leagueRate90(rated, 'f'));
  }
  /* MATCH FOULS: the sum of a set of player-level Negative Binomials.
   *
   * A sum of independent NB(mu_i, r) is NOT itself Negative Binomial unless
   * every mu_i is equal, so this moment-matches one instead — exact in the
   * mean and the variance, approximate only in the shape:
   *
   *     mu  = SUM mu_i
   *     var = SUM (mu_i + mu_i^2 / r)      each player's own NB variance
   *     r_eff = mu^2 / (var - mu)
   *
   * REUSING THE PLAYER-LEVEL r WOULD BE WRONG, and wrong in the direction
   * that matters: a match total of ~22 fouls with r = 6 implies a standard
   * deviation near 10, which prices the tails of a foul market at roughly
   * twice their real width. Twenty-odd fouls from twenty-two players is a
   * much tighter thing than one player's two.
   *
   * Falls back to Poisson (r_eff -> Infinity) when the matched variance is
   * not above the mean, which is what under-dispersed input means.
   */
  function sumNegBin(mus, r) {
    var list = (Array.isArray(mus) ? mus : []).map(Number)
      .filter(function (m) { return isFinite(m) && m > 0; });
    if (!list.length) return null;
    var size = r > 0 ? r : 8, mu = 0, vr = 0;
    list.forEach(function (m) { mu += m; vr += m + (m * m) / size; });
    if (!(mu > 0)) return null;
    var eff = vr > mu ? (mu * mu) / (vr - mu) : Infinity;
    return { mu: mu, size: eff };
  }
  /* A referee's card multiplier, from two signals rather than one.

     Yellows per game (ypg) is the obvious measure but it is contaminated: a
     referee shows more cards partly because the fixtures he draws are more
     foul-heavy. Cards per foul (cpf) divides that out and isolates how
     readily HE reaches for the card given the same provocation — and since
     the desk already models each club's foul and card propensity separately,
     leaning on ypg alone double-counts the teams.

     Both inputs are ratios against the league average, so they are combined
     as a weighted geometric mean (the natural average of ratios, neutral at
     1.0) and clamped. With cpf missing — an official with no fouls data yet —
     it degrades to the shipped ypg-only behaviour, so nothing regresses. */
  /* THIS SEASON, PULLED TOWARDS THE LEAGUE (owner's decision, 13 December
     2026). A domestic referee row written by scripts/ref-season.mjs carries
     this season's record: `matches`, `sy` (yellows in them, both sides) and
     `sl` (the league's yellows a game this season). Its factor is

         ((sy + K x sl) / (matches + K)) / sl,   K = REF_SEASON_K games,

     clamped like the rest. An official with no games yet is exactly 1, and
     one with a handful is pulled most of the way to the league. Tested in
     scripts/check-ref-factor.mjs on seven Premier League seasons: it removes
     the harm last season's record did (+73 log-likelihood over 2,300
     matches, +50 on the three latest) and is level with ignoring the
     referee, where last season's record lost to it every recent season.
     Rows without `sl` (the European table) keep the formula below. */
  const REF_SEASON_K = 10;

  function refCardFactor(ref, league, opts) {
    const o = opts || {};
    const w = (o.cpfWeight == null) ? 0.5 : o.cpfWeight;
    const lo = (o.lo == null) ? 0.75 : o.lo, hi = (o.hi == null) ? 1.3 : o.hi;
    const L = league || {};
    const pos = (x) => (typeof x === 'number' && isFinite(x) && x > 0);
    if (ref && pos(ref.sl)) {
      const n = Math.max(0, Number(ref.matches) || 0);
      const y = isFinite(Number(ref.sy)) ? Number(ref.sy) : (Number(ref.ypg) || 0) * n;
      const k = (o.k == null) ? REF_SEASON_K : o.k;
      return Math.min(hi, Math.max(lo, ((y + k * ref.sl) / (n + k)) / ref.sl));
    }
    const rY = (ref && pos(ref.ypg) && pos(L.avgYpg)) ? ref.ypg / L.avgYpg : null;
    const rC = (ref && pos(ref.cpf) && pos(L.avgCpf)) ? ref.cpf / L.avgCpf : null;
    let f;
    if (rY != null && rC != null) f = Math.pow(rY, 1 - w) * Math.pow(rC, w);
    else if (rY != null) f = rY;
    else if (rC != null) f = rC;
    else return 1;
    return Math.min(hi, Math.max(lo, f));
  }
  /* Exponential recency weight for a match `gwsAgo` gameweeks in the past
     (0 = the most recent). `decay` is the per-gameweek retention (0.97 keeps
     97% of the weight each week back), matching the match-model recency
     decay on gameweekedge.co.uk. Weights the GLM fit so recent form counts
     for more than early-season noise. decay 1 = no decay (uniform). */
  function recencyWeight(gwsAgo, decay) {
    const d = (decay == null) ? 0.97 : decay;
    const g = Math.max(0, Number(gwsAgo) || 0);
    if (!(d > 0 && d <= 1)) return 1;
    return Math.pow(d, g);
  }

  /* ---- team card markets ----
     The desk prices individual players, but the liquid card markets are
     team-level: total cards over/under, and both teams to be carded. Both
     fall straight out of the per-player probabilities we already compute.

     Each player is one Bernoulli trial (booked or not) with his own p, so
     the number of cards in a match is Poisson-binomial. That has an exact
     distribution — no simulation needed — built by folding one player in at
     a time: after each player the array holds P(exactly k cards so far).
     n players cost O(n^2), which at ~30 rated players a side is nothing.

     The independence assumption is the honest limit: cards cluster (a
     flashpoint books two players at once), so the tails are slightly
     thinner than reality. Stated in the Guide rather than fudged. */
  /* Expected-minutes weights for a squad.
     A player's implied P(card) is P(booked | he plays 90). Summing that over
     a 25-man squad prices a match with 50 players on the pitch, which is how
     you end up quoting 9 expected cards instead of 4. Only 11 a side start,
     so each player's chance is weighted by the share of the team's minutes
     he actually takes: w_i = min_i / Σmin × 11, capped at 1.

     Normalising within the squad rather than dividing by a fixed season
     length keeps it honest for the promoted clubs, whose minutes come from a
     46-game Championship season, and for any partial harvest.

     This is the minutes-aware correction the forecast branch applies as
     `expected minutes / 90`, in the form the shipped data can support. */
  function minuteWeights(mins, xi) {
    const n = (xi == null) ? 11 : Number(xi);
    const list = (Array.isArray(mins) ? mins : []).map((m) => {
      const v = Number(m);
      return isFinite(v) && v > 0 ? v : 0;
    });
    const total = list.reduce((s, v) => s + v, 0);
    if (!(total > 0)) return list.map(() => 0);

    /* THE CAP HAS TO REDISTRIBUTE, not evaporate. Nobody plays more than a
       whole match, so a share above 1 is clipped — but the football it
       represents still happened, and the old one-pass `Math.min(1, share)`
       simply dropped it. The sum then came out UNDER n, which understates a
       club's whole match and under-prices every card market in its fixtures.
       11 -> 9.43 was the measured worst case.
       INVISIBLE UNTIL THE SQUADS WERE RIGHT. With 40-player squads — last
       season's appearances, departed players included — no individual share
       ever reached 1/11 of the total, so nothing capped and the sum was
       exactly n by luck. Reconciling the Championship and La Liga down to real
       31-man squads concentrated the minutes and the flaw surfaced at once.
       Water-filling: clip whoever is over, share what they gave up among
       those still under, repeat. It terminates because each pass caps at
       least one more player, and it stops early when none is over. */
    const w = list.map((v) => (v / total) * n);
    for (let pass = 0; pass < w.length; pass++) {
      let spill = 0, room = 0;
      for (let i = 0; i < w.length; i++) {
        if (w[i] > 1) { spill += w[i] - 1; w[i] = 1; }
        else if (w[i] > 0) { room += 1 - w[i]; }
      }
      if (!(spill > 1e-12) || !(room > 1e-12)) break;
      /* Proportional to the room each still has, so a player already near a
         full match takes less of the spill than a squad player — the same
         shape the minutes themselves have. */
      const share = Math.min(1, spill / room);
      for (let i = 0; i < w.length; i++) {
        if (w[i] < 1 && w[i] > 0) w[i] += (1 - w[i]) * share;
      }
    }
    return w;
  }

  /* WHOSE MINUTES ARE THEY. A player who came up from the division below (EFL on
     the Premier League's rows, L1, SEG and SB on the others) has LAST season's
     minutes there in `min`. Set beside team-mates on this season's, one who has
     not played since August took a regular's share of his side's cards. So this
     gives the minutes a player's share is worked out from. His rate still comes
     from `min`.

     - Premier League, an EFL row: the minutes the bookings ledger has for him at
       this club, found by his feed number. It keeps his last five games, and not
       every game's minutes. What it does not have counts as none.
     - The other three: `sm`, his minutes at this club this season, whatever his row
       is marked. None written down counts as none, so a man who has not played
       has no share at all. A man with no rate (NEW) has his minutes too: he plays
       them, so his team-mates do not. sideCards says what he counts for.
     - Any other Premier League row: his `min`, as before.

     WHEN. The squads turn over to this season at about six rounds
     (scripts/form-season.mjs). Until then every row is last season's, and one man
     on two games beside ten on thirty-eight would have no share, so all of them
     stay on last season. The rows say which season they are: the busiest man of a
     season being played cannot have more minutes than there have been, give or
     take SHARE_SPARE rounds. How many there have been is the ledger's rounds for
     the Premier League and the most anyone has in `sm` for the others. With
     neither, nothing is known, and nothing changes.

     IN AUGUST the ledger can still be last season's, 38 rounds long. `fixtures`,
     the league's list, says which season it is: a ledger from another one is not
     read, and a ledger cannot have more rounds than the list has had. A caller
     without the list goes by the ledger alone.

     NEVER AN EMPTY SIDE. A club must have eleven men on this season's minutes, or
     its rows stay as they were.

     `full(club)` on the answer is the player-minutes a club has had this season,
     eleven a game, for a club of the other three that is on them. It is null for
     every other club, and those go by minuteWeights as before.

     The live feed's minutes are not used: only one page has them, and the same
     match would then read differently on the others. */
  const SHARE_SPARE = 3, SHARE_OWN = ['EFLC', 'LL', 'SA'];
  /* The year a list of matches starts in: '2026-27' is 2026. */
  function seasonStart(fixtures) {
    const first = (Array.isArray(fixtures) ? fixtures : []).map((f) => Date.parse(f && f.d)).filter(isFinite)
      .reduce((a, b) => Math.min(a, b), Infinity);
    if (!isFinite(first)) return null;
    const d = new Date(first);
    return d.getUTCFullYear() - (d.getUTCMonth() < 5 ? 1 : 0);
  }
  function shareMinutes(players, ledger, fixtures) {
    const list = Array.isArray(players) ? players : [];
    const num = (v) => Number(v) || 0, on = {}, played = {}, asBefore = (p) => (p ? p.min : 0);
    const own = list.reduce((b, p) => b || (p && SHARE_OWN.indexOf(p.b) >= 0 ? p.b : null), null);
    const starts = seasonStart(fixtures), says = parseInt(ledger && ledger.season, 10);
    if (starts != null && isFinite(says) && says !== starts) return asBefore;

    let now, rounds;
    if (own) {
      now = (p) => num(p.sm);
      rounds = list.reduce((m, p) => Math.max(m, num(p && p.sm)), 0) / MATCH_MINUTES;
    } else {
      ((ledger && ledger.apps) || []).forEach((a) => {
        if (a.id != null) played[a.c + '|' + a.id] = (a.m || []).reduce((t, m) => t + num(m), 0);
      });
      now = (p) => {
        if (p.b !== 'EFL') return p.min;
        const id = /\/players\/(\d+)\./.exec(p.ph || '');
        return (id && played[p.c + '|' + id[1]]) || 0;
      };
      rounds = num(ledger && ledger.rounds);
      if (starts != null) rounds = Math.min(rounds, roundsPlayed(fixtures).length);
    }
    let most = 0;
    list.forEach((p) => {
      if (!p) return;
      if (p.b === (own || 'PL')) most = Math.max(most, num(p.min));
      if (own ? now(p) > 0 : p.b === 'PL' && num(p.min) > 0) on[p.c] = (on[p.c] || 0) + 1;
    });
    if (!(rounds > 0 && most > 0 && most <= (rounds + SHARE_SPARE) * MATCH_MINUTES)) return asBefore;
    const share = (p) => (p && on[p.c] >= XI_SIZE ? now(p) : asBefore(p));
    if (own) {
      const games = {}, sum = {};
      (fixtures || []).forEach((f) => { if (isPlayed(f)) [f.h, f.a].forEach((c) => { games[c] = (games[c] || 0) + 1; }); });
      list.forEach((p) => { if (p) sum[p.c] = (sum[p.c] || 0) + now(p); });
      share.full = (c) => (on[c] >= XI_SIZE ? Math.max(sum[c], (games[c] || 0) * XI_SIZE * MATCH_MINUTES) : null);
    }
    return share;
  }

  /* WILL HE PLAY, AND FOR HOW LONG. For every league and every page.
   *
   * `weights` is each man's usual share of a match, 0 to 1, and `marks` his mark in
   * the injury list for this match ('OUT', 'DOUBT' or null). For each man:
   *   plays  the chance he plays at all
   *   mins   his share of the match if he does
   *   share  the two together, the share to expect
   *
   * THE SIDE'S MINUTES STAY THE SAME. What an absent man leaves goes to the others,
   * in proportion to their chance of playing, and nobody is surer than PLAYS_MAX.
   * With so many out that the rest cannot fill it, `short` is what is left over, in
   * men. Somebody plays it, and the caller adds him.
   *
   * NOT FOR A TEAM SHEET, which says who plays.
   *
   * Fitted on 12 October to 30 November 2026 and tested on December
   * (research/playing-chance). August and September were not tested. */
  const PLAYS = { base: -0.547, share: 2.049, low: 1.996, out: -3.879, doubt: -2.098 };
  const PLAYS_MINS = { base: 0.416, share: 0.532 }, PLAYS_MAX = 0.97;
  function playingShares(weights, marks) {
    const w = (weights || []).map((x) => Math.min(1, Math.max(0, Number(x) || 0)));
    const want = w.reduce((a, b) => a + b, 0);
    const mins = w.map((x) => Math.min(1, PLAYS_MINS.base + PLAYS_MINS.share * x));
    let plays = w.map((x, i) => {
      if (!x) return 0;
      const mark = marks && marks[i];
      const z = PLAYS.base + PLAYS.share * x + PLAYS.low * Math.min(x, 0.4)
        + (mark === 'OUT' ? PLAYS.out : mark === 'DOUBT' ? PLAYS.doubt : 0);
      return 1 / (1 + Math.exp(-z));
    });
    /* The minutes go to the men with no mark. A man marked OUT or DOUBT keeps the chance
       his mark gives him, however few team-mates are left to share them. */
    const marked = (i) => !!(marks && marks[i]);
    const sum = (pick) => plays.reduce((t, x, i) => t + (!pick || pick(i) ? x * mins[i] : 0), 0);
    const set = (i) => marked(i) || plays[i] >= PLAYS_MAX, open = (i) => !set(i);
    for (let n = 0; n <= w.length; n++) {
      const left = Math.max(0, want - sum(set)), got = sum(open);
      if (!(got > 0) || Math.abs(got - left) < 1e-12) break;
      plays = plays.map((x, i) => (set(i) ? x : Math.min(PLAYS_MAX, x * left / got)));
    }
    const short = want - sum();
    return { plays, mins, share: plays.map((x, i) => x * mins[i]), short: short > 1e-6 ? short : 0 };
  }

  /* ONE SIDE FROM FULL-MATCH CHANCES, which is how the Premier League is priced.
   * o: { full (each man's chance over a full match), mins (his minutes, for his
   * share), marks, roles and named (the team sheet, and each man's part in it),
   * scale (from unlistedScale) }. `ps` is every chance added up, in the order given
   * and then anybody we cannot name. `men` is each man's plays and share. */
  function sideFromFull(o) {
    if (o.roles) {
      const w = xiWeights(o.named, unknownStarters(o.roles));
      return { ps: fillUnknownStarter(lambdasFromWeights(o.full, w), o.named, o.roles, o.scale), men: w.map((share) => ({ share })) };
    }
    const s = playingShares(minuteWeights(o.mins, XI_SIZE), o.marks), ps = lambdasFromWeights(o.full, s.share);
    const each = ps.reduce((a, b) => a + b, 0) / s.share.reduce((a, b) => a + b, 0);
    if (isFinite(each)) for (let left = s.short; left > 1e-6; left -= 1) ps.push(each * Math.min(1, left));
    return { ps, men: s.share.map((share, i) => ({ share, plays: s.plays[i], mark: (o.marks && o.marks[i]) || null })) };
  }

  /* ONE SIDE OF ONE MATCH in the Championship, La Liga and Serie A: each man's
     chance of a card, and the chances the total is added up from. Every page and
     the connector call this, so a match has one answer.

     HIS SHARE is his minutes this season over the minutes his club has had, or his
     part of the eleven on the team sheet. It is never more than he has played: the
     eleven used to be spread over the men with a rate, so at a promoted club, where
     men with none play up to half the minutes, the rest were given their games. A
     man who played half of them was priced as if he played them all.

     NO RATE (NEW). His own few games this season were tried as one and did no better
     on past rounds than the average for his position, so the average is what he
     counts for. He is in the total and on no list: a chance that is only his position's
     says nothing about him.

     NOT IN THE FILE. Minutes the squad file cannot account for (a man since sold)
     are played by somebody. They count at the average of the men who are listed.

     A MAN WHO MOVED inside the division has his old club's games in `min` and `yc`,
     and sometimes a few of this club's: data/topup_cards.py adds a booking the season
     figures lack, with that game's minutes, or ninety if none are written down. When
     he has played more for this one, `sc` and `sm` are the longer record and his rate
     comes from them, or a card in one early game would put him first.

     HE MAY NOT PLAY. Until the team sheets are in, his chance is the chance he plays
     (playingShares) times his chance of a card in the minutes he would play.

     o: { players, share (from shareMinutes), club, factor, opponent, roles, injuries
     (from injuryList), fxId (the match, or no marks are read) }. `rest` is the men in
     the total and on no list. On a row `share` is his usual part of a match, `weight`
     the part to expect in this one, `plays` the chance he plays and `mins90` his
     minutes if he does. docs/model.md has the test. */
  function sideCards(o) {
    const share = o.share || ((p) => p.min), roles = o.roles || null, num = (v) => Number(v) || 0;
    const mine = o.players.filter((p) => p.c === o.club);
    const season = share.full ? share.full(o.club) : null, full = roles ? null : season;
    const plays = (p) => (roles ? !!roles[p.n] : num(share(p)) > 0);
    /* A listed man the sheet leaves out stays on the list with no share. */
    const rated = mine.filter((p) => p._y90 != null && (plays(p) || num(share(p)) > 0));
    const others = mine.filter((p) => p._y90 == null && plays(p) && (roles || full));
    if (!rated.length && !others.length) return null;
    const men = rated.concat(others), named = men.map((p) => (roles && roles[p.n]) || null);
    const w = roles ? xiWeights(named, unknownStarters(roles))
      : full ? men.map((p) => Math.min(1, share(p) * XI_SIZE / full))
        : minuteWeights(men.map(share), XI_SIZE);

    const marks = roles ? [] : matchMarks(men.map((p) => p.n), o.club, o.injuries, o.fxId, mine.map((p) => p.n));
    const s = roles ? { plays: w.map(() => 1), mins: w, share: w, short: 0 } : playingShares(w, marks);

    const sums = {};
    const usual = (pos) => {
      if (!sums.all) {
        sums.all = [0, 0];
        o.players.forEach((p) => {
          if (!(num(p.min) > 0) || p.y == null) return;
          [sums.all, p.p ? (sums['p' + p.p] = sums['p' + p.p] || [0, 0]) : null].forEach((s) => { if (s) { s[0] += p.y * p.min; s[1] += num(p.min); } });
        });
      }
      const s = (pos && sums['p' + pos]) || sums.all;
      return s[1] ? s[0] / s[1] : 0.15;
    };
    const chance = (y, x) => pCardFromLambda(cardLambda(y, Math.max(0, x) * MATCH_MINUTES, { ref: o.factor, opponent: o.opponent })) || 0;
    const lams = [];
    const priced = (y, i) => { lams[i] = -Math.log(1 - chance(y, 1)); return s.plays[i] * chance(y, s.mins[i]); };
    const all = rated.map((p, i) => {
      const moved = season && SHARE_OWN.indexOf(p.b) >= 0 && p.sc != null && num(p.sm) > num(p.min);
      const yc = moved ? p.sc : p.yc, mins = moved ? p.sm : p.min;
      const y90 = moved ? shrinkRate(yc, mins, usual(p.p), SHRINK_MATCHES) : p._y90;
      return { p, prob: priced(y90, i), weight: s.share[i], share: w[i], plays: s.plays[i], mins90: s.mins[i] * MATCH_MINUTES,
        expMin: Math.max(0, s.share[i]) * MATCH_MINUTES, mark: marks[i] || null, y90, yc, mins };
    });
    const rest = others.map((p, i) => ({ p, n: 'A player with no record yet', prob: priced(usual(p.p), rated.length + i) }));
    /* The minutes nobody listed plays, at the average rate of the men who do. */
    let gap = s.short + (full ? XI_SIZE - w.reduce((a, b) => a + b, 0) : 0);
    if (gap > 1e-6) {
      const lam = lams.reduce((t, l, i) => t + l * s.share[i], 0) / s.share.reduce((a, b) => a + b, 0);
      for (; isFinite(lam) && gap > 1e-6; gap -= 1) rest.push({ n: 'A player not in our list', prob: pCardFromLambda(lam * Math.min(1, gap)) });
    }
    const ps = fillUnknownStarter(all.concat(rest).map((r) => r.prob), named, roles, unlistedScale(roles, o.club, o.players));
    ps.slice(all.length + rest.length).forEach((prob) => rest.push({ n: 'Starter not in our list', prob }));
    return { ps, all, rest, top: likeliest(all) };
  }
  /* A side's four likeliest. A man who is OUT keeps his small chance and is not one
     of them. */
  function likeliest(all) {
    return all.filter((r) => r.mark !== 'OUT').sort((a, b) => b.prob - a.prob).slice(0, 4);
  }

  /* Per-player card chances for a side, scaled to expected minutes. */
  /* Per-player lambdas from probabilities and a WEIGHTING, whatever produced
     it. Split out of matchLambdas so the XI path and the squad path share one
     clamp instead of two copies of it — the byte-identity the lineup work
     promises is then true by construction rather than by inspection. */
  function lambdasFromWeights(probs, weights) {
    const w = Array.isArray(weights) ? weights : [];
    return (Array.isArray(probs) ? probs : []).map((p, i) => {
      const v = Number(p);
      return isFinite(v) && v > 0 ? Math.min(0.999, v) * (w[i] || 0) : 0;
    });
  }

  function matchLambdas(probs, mins, xi) {
    return lambdasFromWeights(probs, minuteWeights(mins, xi));
  }

  function cardCountDist(ps) {
    const list = (Array.isArray(ps) ? ps : [])
      .map(Number)
      .filter((p) => isFinite(p) && p > 0)
      .map((p) => Math.min(0.999, p));
    let dist = [1];
    for (const p of list) {
      const next = new Array(dist.length + 1).fill(0);
      for (let k = 0; k < dist.length; k++) {
        next[k] += dist[k] * (1 - p);
        next[k + 1] += dist[k] * p;
      }
      dist = next;
    }
    return dist;
  }

  /* P(total cards > line). Lines are the market's .5 values, so "over 4.5"
     means 5 or more; a whole number is treated as strictly greater. */
  function probOverCards(ps, line) {
    const dist = cardCountDist(ps);
    const need = Math.floor(Number(line) || 0) + 1;
    let acc = 0;
    for (let k = need; k < dist.length; k++) acc += dist[k];
    return Math.min(1, Math.max(0, acc));
  }

  function expectedCards(ps) {
    return (Array.isArray(ps) ? ps : [])
      .map(Number)
      .filter((p) => isFinite(p) && p > 0)
      .reduce((s, p) => s + Math.min(0.999, p), 0);
  }

  /* Both teams carded: neither side gets through clean. */
  function probBothCarded(homePs, awayPs) {
    const clean = (ps) => (Array.isArray(ps) ? ps : [])
      .map(Number)
      .filter((p) => isFinite(p) && p > 0)
      .reduce((acc, p) => acc * (1 - Math.min(0.999, p)), 1);
    return Math.min(1, Math.max(0, (1 - clean(homePs)) * (1 - clean(awayPs))));
  }

  /* BOTH TEAMS TO GET n OR MORE CARDS — the generalisation of the above.
   *
   * probBothCarded is this at n = 1, and its shortcut (1 minus the product of
   * every player staying clean) only works at n = 1. For n >= 2 the side's
   * whole Poisson-binomial distribution is needed, which cardCountDist
   * already builds.
   *
   * THE TWO SIDES ARE TREATED AS INDEPENDENT, and that is an assumption, not
   * a derivation. They are not independent: one flashpoint books a man from
   * each team, and a referee losing control books five across both. The error
   * runs one way — real matches produce joint outcomes more often than
   * independence predicts — so this UNDERSTATES the true chance, and the
   * understatement grows with n. Treat BTC2 as a floor rather than a price,
   * the same caution the Guide already gives for O5.5 and above.
   */
  function probBothAtLeast(homePs, awayPs, n) {
    const need = Math.max(1, Math.floor(Number(n) || 1));
    const side = (ps) => {
      const dist = cardCountDist(ps);
      if (!dist || !dist.length) return 0;
      let acc = 0;
      for (let k = need; k < dist.length; k++) acc += dist[k];
      return Math.min(1, Math.max(0, acc));
    };
    return Math.min(1, Math.max(0, side(homePs) * side(awayPs)));
  }

  /* ---- booking points ---------------------------------------------------
   * The market bookmakers actually price for cards is BOOKING POINTS, not a
   * card count: 10 a yellow, 25 a red. The desks priced only the count, so
   * the one line a punter is most likely to be shown was the one number the
   * app could not give.
   *
   * It needs no new data. The yellow side is the exact Poisson-binomial the
   * over/under lines already use. The red side is the referee's OWN red rate
   * — REFS carry `red`, reds per game, measured the same way as `ypg` — so a
   * fixture with an official appointed is priced by him, and one without by
   * the league average. That is the same rule the yellow side already
   * follows, rather than a second convention invented for reds.
   *
   * Reds are modelled as Poisson and truncated: at a realistic rate (0.0-0.8
   * a game) the tail past six is ~1e-8, but a bad feed could hand this a
   * nonsense rate, so the truncated mass is normalised back rather than
   * silently dropped. Without that, a corrupt λ would quietly return
   * probabilities that do not sum to one. */
  const YELLOW_POINTS = 10;
  const RED_POINTS = 25;
  const MAX_REDS = 6;

  function bookingPointsDist(ps, lambdaRed) {
    const yd = cardCountDist(ps);
    const lam = Math.max(0, Number(lambdaRed) || 0);
    const rd = [];
    let p = Math.exp(-lam);
    for (let r = 0; r <= MAX_REDS; r++) { rd.push(p); p = (p * lam) / (r + 1); }
    const mass = rd.reduce((s, v) => s + v, 0) || 1;
    for (let r = 0; r < rd.length; r++) rd[r] /= mass;

    const out = new Array(YELLOW_POINTS * (yd.length - 1) + RED_POINTS * MAX_REDS + 1).fill(0);
    for (let y = 0; y < yd.length; y++) {
      if (!yd[y]) continue;
      for (let r = 0; r <= MAX_REDS; r++) {
        out[YELLOW_POINTS * y + RED_POINTS * r] += yd[y] * rd[r];
      }
    }
    return out;
  }

  function expectedPoints(ps, lambdaRed) {
    return YELLOW_POINTS * expectedCards(ps) + RED_POINTS * Math.max(0, Number(lambdaRed) || 0);
  }

  /* P(points > line). Same convention as probOverCards: a .5 line means the
     next whole number up. Points come in steps of 5, so "over 35.5" is 40 or
     more from yellows alone, or 35 with a red — the granularity is real and
     the line should be read against it rather than as a smooth quantity. */
  function probOverPoints(ps, lambdaRed, line) {
    const d = bookingPointsDist(ps, lambdaRed);
    const need = Math.floor(Number(line) || 0) + 1;
    let acc = 0;
    for (let k = need; k < d.length; k++) acc += d[k];
    return Math.min(1, Math.max(0, acc));
  }

  /* ---- the division's own averages, which every referee factor is measured
     against ------------------------------------------------------------
     Weighted by matches refereed, because an unweighted mean lets an official
     with three games swing the baseline as hard as one with thirty — the same
     reason a player's rate is shrunk elsewhere.

     A BORROWED ROW IS NOT PART OF THE DIVISION. data/cross_refs.py fills a
     table with an official who has a record in a NEIGHBOURING competition and
     none here — Josh Smith's 27 Championship matches, standing in for the
     Premier League record he does not have. Those matches were played in
     another league and are already counted in its baseline; counting them here
     too would move the number that the borrowed row is then measured against,
     which is circular. So the average is over what this division actually
     refereed, and `borrowed` rows are priced by it without contributing to it.

     ONE IMPLEMENTATION, and that is the point of putting it here. This loop
     existed four times — once per desk plus leagueRedRate below — all
     identical, and the exclusion above would have had to be remembered in
     every one of them. Three of the four are now callers. */
  /* LAST SEASON'S VIEW of a referee table that scripts/ref-season.mjs has
     switched to this season: the l* columns back in the ordinary fields,
     borrowing restored, and officials new this season left out. A table it
     has not touched comes back as it was. For the guards that still check
     last season's join (a full season covered, borrowed rates scaled). */
  function lastSeasonRefs(refs) {
    return (Array.isArray(refs) ? refs : []).filter((r) => r && (!('lmatches' in r) || r.lmatches != null))
      .map((r) => {
        if (!('lmatches' in r)) return r;
        const { sy, sl, lmatches, lypg, lred, lfpg, lcpf, lborrowed, ...rest } = r;
        const o = Object.assign(rest, { matches: lmatches, ypg: lypg, red: lred, fpg: lfpg, cpf: lcpf });
        if (lborrowed) o.borrowed = lborrowed;
        return o;
      });
  }

  function leagueRates(refs) {
    let yW = 0, ym = 0, cW = 0, cm = 0, rW = 0, rm = 0;
    for (const r of (Array.isArray(refs) ? refs : [])) {
      if (!r || r.borrowed) continue;
      const g = Number(r.matches);
      if (!(isFinite(g) && g > 0)) continue;
      const y = Number(r.ypg), c = Number(r.cpf), d = Number(r.red);
      if (isFinite(y)) { yW += y * g; ym += g; }
      if (isFinite(c)) { cW += c * g; cm += g; }
      if (isFinite(d) && d >= 0) { rW += d * g; rm += g; }
    }
    return {
      avgYpg: ym ? yW / ym : null,
      avgCpf: cm ? cW / cm : null,
      avgRed: rm ? rW / rm : 0,
      matches: ym,
    };
  }

  /* The league's red rate alone — used when no official is appointed. Kept as
     its own name because that is what the booking-points market asks for, but
     it is the same sum. */
  function leagueRedRate(refs) { return leagueRates(refs).avgRed; }

  function bookingPointsMarkets(homePs, awayPs, lambdaRed, lines) {
    const all = [].concat(homePs || [], awayPs || []);
    const ls = (Array.isArray(lines) && lines.length) ? lines : [35.5, 45.5, 55.5];
    const over = {};
    for (const l of ls) over[l] = probOverPoints(all, lambdaRed, l);
    return {
      expected: Math.round(expectedPoints(all, lambdaRed) * 10) / 10,
      lambdaRed: Math.round(Math.max(0, Number(lambdaRed) || 0) * 100) / 100,
      over,
    };
  }

  /* One call for a fixture: the whole team-card board. */
  function teamCardMarkets(homePs, awayPs, lines) {
    const all = [].concat(homePs || [], awayPs || []);
    const ls = (Array.isArray(lines) && lines.length) ? lines : [3.5, 4.5, 5.5];
    const over = {};
    for (const l of ls) over[l] = probOverCards(all, l);
    return {
      expected: Math.round(expectedCards(all) * 100) / 100,
      expectedHome: Math.round(expectedCards(homePs) * 100) / 100,
      expectedAway: Math.round(expectedCards(awayPs) * 100) / 100,
      over,
      bothCarded: probBothCarded(homePs, awayPs),
      /* Both sides on two or more. The liquid step up from BTC, and the one
         the desk had every input for and did not price. */
      bothTwo: probBothAtLeast(homePs, awayPs, 2),
    };
  }

  /* ---- accas over MATCH markets -----------------------------------------
   *
   * The desks already log a player acca — three men most likely to be booked
   * in a round. This is the same idea one level up: the markets on the board
   * above, one leg a match.
   *
   * TWO RULES, and they are the whole of it.
   *
   * ONE LEG PER MATCH. Over 3.5 and both-teams-carded in the same fixture are
   * two readings of one distribution: the outcomes that produce four cards are
   * largely the outcomes that book both sides. Multiplying them prices a
   * strong correlation as independence, which is the single most flattering
   * mistake an acca can make. So a board contributes at most one leg, and the
   * caller picks which.
   *
   * ACROSS MATCHES IS NOT INDEPENDENT EITHER — it is only much closer. Two
   * fixtures on one afternoon share nothing but the competition's temperament
   * and whatever a round of football has in common; different referees,
   * different players, different grounds. The residual correlation is positive
   * (a strict weekend is strict everywhere), so the product OVERSTATES a
   * multi-leg acca's chance slightly, in the opposite direction to BTC2's
   * floor. Both are stated where the number is printed.
   */
  function matchLegOptions(board) {
    if (!board) return [];
    const out = [];
    const push = (market, label, prob) => {
      const p = Number(prob);
      /* A leg at 0 or 1 is not a leg: one cannot be won and the other pays
         nothing, and both would poison the product. */
      if (isFinite(p) && p > 0 && p < 1) out.push({ market, label, prob: p });
    };
    push('BTC', 'Both teams carded', board.bothCarded);
    push('BTC2', 'Both teams 2+ cards', board.bothTwo);
    Object.keys(board.over || {}).forEach((line) => {
      push('O' + line, 'Over ' + line + ' cards', board.over[line]);
    });
    return out.sort((a, b) => b.prob - a.prob);
  }

  /* The same shape as matchLegOptions, over the GOALS markets the match model
     prices. Fed a simFixture() result, so the numbers are the fitted grid's
     own and not a second opinion about the same fixture.
   *
   * ONE SIDE OF THE MATCH ODDS, never both. Home-win and away-win are
   * mutually exclusive readings of one distribution — the most extreme
   * correlation on the board, and an acca that took both would be pricing a
   * guaranteed loser as a product of two live chances. The stronger side is
   * offered and the other is not on the list at all, so no caller can reach
   * it by accident. The draw is left out for the same reason.
   *
   * Note what this does NOT include: the two sides' individual over-lines and
   * correct score. They are on the same grid and would break the one-leg-per-
   * match rule from the inside if a caller took two of them. */
  function simLegOptions(sim, home, away) {
    if (!sim) return [];
    const out = [];
    const push = (market, label, prob) => {
      const p = Number(prob);
      if (isFinite(p) && p > 0 && p < 1) out.push({ market, label, prob: p });
    };
    const hp = Number(sim.home), ap = Number(sim.away);
    if (isFinite(hp) && isFinite(ap)) {
      const homeBest = hp >= ap;
      push('WIN', (homeBest ? (home || 'Home') : (away || 'Away')) + ' to win',
        homeBest ? hp : ap);
    }
    push('BTTS', 'Both teams to score', sim.btts);
    Object.keys(sim.over || {}).forEach((line) => {
      push('OG' + line, 'Over ' + line + ' goals', sim.over[line]);
    });
    return out.sort((a, b) => b.prob - a.prob);
  }

  /* ---- building a multi-market acca with no fixture used twice -----------
   *
   * The one-leg-per-match rule above says a board contributes at most one
   * leg. That is easy to honour for a single-market acca — take the top N
   * boards — and easy to get wrong the moment an acca spans markets, because
   * the fixture that tops the over-lines is very often the fixture that tops
   * both-teams-carded. Picking each market's best three independently is the
   * natural thing to write and it silently double-counts a fixture.
   *
   * So the allocation is the whole job here: fill every bucket's quota from
   * the boards available, using no fixture more than once, at the highest
   * joint probability the board allows.
   *
   * WHY NOT JUST TAKE EACH BUCKET'S BEST IN TURN. Filling buckets in order
   * spends the strongest fixtures on whichever market happens to be listed
   * first: a fixture can be the best available in two buckets at once, and
   * which bucket gets it should be decided by what the OTHER bucket loses,
   * not by the order the markets were written down in.
   *
   * BE HONEST ABOUT THE SIZE OF THAT. Measured on the 2026-27 opening round,
   * optimal allocation beat bucket-order by 0.59% of the joint probability —
   * real, and nearly a rounding difference. The optimisation is not why this
   * function exists. It exists because filling buckets independently REPEATS
   * A FIXTURE, and that is a correctness bug rather than a small loss; having
   * to solve the conflict anyway, solving it well costs little.
   *
   * SO IT IS SOLVED, NOT APPROXIMATED. Greedy runs first — it is a good
   * answer and it seeds the bound — then a branch-and-bound over the
   * remaining assignments improves it to the optimum. The search is bounded
   * by `maxNodes`; a board big enough to hit that cap keeps the greedy
   * answer and reports `exact: false`, so a slow page is never the failure
   * mode and a wrong claim about optimality never ships.
   *
   * Scored in LOG probability, not probability: the product of nine legs
   * around 0.6 is ~1e-2, and the comparisons that drive the pruning are
   * better behaved as a sum than as a float that small.
   *
   * `buckets` is [{ key, need, options: [{ id, prob, keys?, ... }] }].
   *
   * WHAT MUST NOT REPEAT IS THE CALLER'S TO DECLARE, via `keys` — a list of
   * exclusivity tokens, defaulting to [id]. Two options sharing any token
   * cannot both be picked. Options may carry any other fields; they come
   * back untouched.
   *
   * THE DEFAULT IS NOT ALWAYS ENOUGH, and finding that out cost a rendered
   * page. Excluding on the fixture id alone is exactly right for an acca over
   * ONE ROUND, where each club plays once and distinct fixtures therefore
   * means distinct clubs. Over a SEVEN-DAY WINDOW it is not: a club can play
   * twice, and the first build of the cross-league nine-fold duly took
   * "both teams carded" in two different Osasuna matches. Distinct fixtures,
   * both legs leaning on one side's discipline, priced as independent.
   *
   * So a caller whose window can contain a club twice passes both clubs as
   * keys, which subsumes fixture-distinctness — two legs on one match share
   * both clubs and collide on the first.
   */
  function accaAllocate(buckets, opts) {
    const tokens = (o) => (Array.isArray(o.keys) && o.keys.length
      ? o.keys.filter((k) => k != null).map(String)
      : [String(o.id)]);
    const bs = (Array.isArray(buckets) ? buckets : []).map((b) => ({
      key: b && b.key,
      need: Math.max(0, Math.floor(Number(b && b.need) || 0)),
      options: (b && Array.isArray(b.options) ? b.options : [])
        .filter((o) => o && (o.id != null || (Array.isArray(o.keys) && o.keys.length))
          && isFinite(Number(o.prob)) && Number(o.prob) > 0 && Number(o.prob) < 1)
        /* Sorted descending so the optimistic bound below is sound: the first
           `need` entries are the most any bucket could contribute. */
        .sort((x, y) => Number(y.prob) - Number(x.prob)),
    })).filter((b) => b.need > 0);
    if (!bs.length) return null;
    /* A bucket with fewer options than its quota cannot be filled, and a
       partly-filled acca is not the acca that was asked for. Null, not a
       short one — a five-leg answer to a nine-fold question is the kind of
       silent substitution the caller cannot see. */
    if (bs.some((b) => b.options.length < b.need)) return null;

    const lg = (o) => Math.log(Number(o.prob));

    /* GREEDY: repeatedly take the single best (bucket, fixture) still going.
       Note this cannot be improved by swapping a chosen option for an unused
       fixture within the same bucket — when that slot was filled, every
       still-unused fixture was already available and lost the comparison. So
       the only move that can improve it is a swap BETWEEN buckets, which is
       exactly what the search below explores. */
    const gPick = bs.map(() => []);
    const gUsed = new Set();
    for (;;) {
      let bi = -1, bo = null;
      for (let i = 0; i < bs.length; i++) {
        if (gPick[i].length >= bs[i].need) continue;
        for (const o of bs[i].options) {
          if (tokens(o).some((k) => gUsed.has(k))) continue;
          if (!bo || Number(o.prob) > Number(bo.prob)) { bi = i; bo = o; }
          break;   // options are sorted, so the first free one is this bucket's best
        }
      }
      if (bi < 0) break;
      gPick[bi].push(bo); tokens(bo).forEach((k) => gUsed.add(k));
    }

    /* GREEDY CAN STRAND ITSELF, and an incomplete greedy is not evidence the
       board is unfillable. Two buckets can both be able to price the same
       three fixtures while only one of them can price a fourth; greedy hands
       the shared fixture to whichever bucket wanted it most and leaves the
       narrow bucket a slot short, even though swapping would have filled
       both. So a short greedy seeds nothing and the search below decides
       feasibility — it is exhaustive, so a null from here means no assignment
       exists, not that the first heuristic gave up. */
    const gFull = gPick.every((p, i) => p.length === bs[i].need);
    let best = gFull ? gPick.map((a) => a.slice()) : null;
    let bestScore = gFull
      ? best.reduce((s, a) => s + a.reduce((t, o) => t + lg(o), 0), 0)
      : -Infinity;

    /* The most each bucket could score in isolation, and the suffix sums of
       that — an upper bound on everything still to be assigned. */
    const head = bs.map((b) => {
      let s = 0;
      for (let i = 0; i < b.need; i++) s += lg(b.options[i]);
      return s;
    });
    const tail = new Array(bs.length + 1).fill(0);
    for (let i = bs.length - 1; i >= 0; i--) tail[i] = tail[i + 1] + head[i];

    const cap = (opts && opts.maxNodes) || 400000;
    let nodes = 0, capped = false;
    const used = new Set();
    const pick = bs.map(() => []);

    function bucket(bi, score) {
      if (capped) return;
      if (bi === bs.length) {
        if (score > bestScore) { bestScore = score; best = pick.map((a) => a.slice()); }
        return;
      }
      if (score + tail[bi] <= bestScore) return;    // cannot catch up, whatever it picks
      combo(bi, 0, score);
    }
    /* Options are chosen in increasing index order within a bucket, so the
       three ways to write one set of three do not get searched three times. */
    function combo(bi, from, score) {
      if (capped) return;
      const b = bs[bi];
      if (pick[bi].length === b.need) { bucket(bi + 1, score); return; }
      if (++nodes > cap) { capped = true; return; }
      const last = b.options.length - (b.need - pick[bi].length);
      for (let i = from; i <= last; i++) {
        const o = b.options[i];
        const tk = tokens(o);
        if (tk.some((k) => used.has(k))) continue;
        tk.forEach((k) => used.add(k)); pick[bi].push(o);
        combo(bi, i + 1, score + lg(o));
        pick[bi].pop(); tk.forEach((k) => used.delete(k));
        if (capped) return;
      }
    }
    bucket(0, 0);
    if (!best) return null;      // no assignment fills every quota without repeating

    const groups = bs.map((b, i) => ({ key: b.key, options: best[i].slice() }));
    return { exact: !capped, groups, picks: groups.reduce((a, g) => a.concat(g.options), []) };
  }

  /* Price a set of legs. `margin` defaults to the card-market margin the app
     already models; the priced odds are what a book would actually offer, and
     the drag is how much of the fair price the margin takes once it has
     compounded over every leg — which is the honest argument against adding a
     fourth. */
  function accaPrice(legs, margin) {
    const ps = (Array.isArray(legs) ? legs : [])
      .map((l) => Number(l && typeof l === 'object' ? l.prob : l))
      .filter((p) => isFinite(p) && p > 0 && p < 1);
    if (ps.length < 2) return null;             // a single is not an acca
    const m = margin == null ? TYPICAL_CARD_MARGIN : Number(margin);
    const prob = ps.reduce((a, p) => a * p, 1);
    const fair = ps.reduce((a, p) => a / p, 1);
    const priced = ps.reduce((a, p) => a * ((1 / p) * (1 - m)), 1);
    return {
      legs: ps.length,
      prob,
      fairOdds: fair,
      pricedOdds: priced,
      marginDrag: fair > 0 ? 1 - priced / fair : 0,
    };
  }

  /* ---- rest days and rotation: assets/rotation.js -----------------------
   * DEFINED THERE, NOT HERE. Gameweek Edge vendors that file on its own, and
   * a rule that exists in two places is the failure this project met three
   * times in one day — a season's cup dates, 111 team-fixtures of squads and
   * 28% of a season's team sheets, each lost to a second copy of a club map.
   *
   * Re-exported below so PLDCore.restDays and friends keep working for
   * everything that already calls them. Load order matters in the browser:
   * assets/rotation.js goes before assets/core.js.
   */
  /* BOUND LAZILY, not at load. Ten guards run core.js in a bare vm context
     that has neither `require` nor a window, and none of them touch rotation —
     throwing at load time took all ten down to enforce a dependency they do
     not have. So the error arrives when a rotation function is actually
     CALLED, and it names the cause. It also means rotation.js may be loaded
     after core.js without anything breaking. */
  function fromRotation(name) {
    return function () {
      const R = (global && global.PLDRotation)
        || (typeof require === 'function' ? require('./rotation.js') : null);
      if (!R || typeof R[name] !== 'function') {
        throw new Error('PLDCore.' + name + ' needs assets/rotation.js loaded first');
      }
      return R[name].apply(null, arguments);
    };
  }
  const restDays = fromRotation('restDays');
  const restBucket = fromRotation('restBucket');
  const previousMatch = fromRotation('previousMatch');
  const euroAway72h = fromRotation('euroAway72h');
  const rotationRisk = fromRotation('rotationRisk');
  const rotationBand = fromRotation('rotationBand');

  /* ---- derbies -----------------------------------------------------------
   * A MANUAL LIST, and it has to be: no feed carries "these two dislike each
   * other". Kept here so the backtest's control, all three desks' derby pill
   * and the /derbies list read the same pairs.
   *
   * ONE LIST FOR THREE DIVISIONS. This used to be three: this array for the
   * Premier League, and a near-identical `var DERBIES` inlined in eflc.html
   * and again in laliga.html, each with its own local isDerby. Three copies of
   * one rule is how they come to disagree, and the copies were already only
   * reachable from inside their own page — which is why a list spanning the
   * three divisions could not be shown at all until they were folded together.
   *
   * THE RIVALRY NAME IS THE THIRD ELEMENT, not a comment. It was a comment in
   * all three copies, which meant the pages knew a fixture was a derby but
   * could not say WHICH — every one of them rendered the same bare word
   * "derby". A name no code can read is a name the reader never sees.
   *
   * Clubs come and go — Wolves, West Ham and Burnley went down, so the Premier
   * League's West Midlands pair is Villa and Coventry this season and West Ham
   * v Millwall is a Championship fixture — which is why these are pair lists
   * rather than cluster lists, and why every short code is checked against the
   * shipped club list by scripts/check-derbies.mjs. A guessed code produces a
   * derby that does not exist: the first Championship list flagged Bristol
   * City v Millwall, which is not one.
   */
  const DERBIES_BY_LEAGUE = {
    PL: [
      ['LIV', 'EVE', 'Merseyside'],
      ['ARS', 'TOT', 'North London'],
      ['MCI', 'MUN', 'Manchester'],
      ['AVL', 'COV', 'West Midlands'],
      ['LIV', 'MUN', 'North West'],
      ['NEW', 'SUN', 'Tyne-Wear'],
      ['LEE', 'MUN', 'Roses'],
      ['LEE', 'HUL', 'Yorkshire'],
      ['CRY', 'BHA', 'M23'],
      ['CHE', 'TOT', 'London'],
      ['ARS', 'CHE', 'London'],
      ['CHE', 'FUL', 'West London'],
      ['BRE', 'FUL', 'West London'],
    ],
    EFLC: [
      ['BLB', 'BUR', 'East Lancashire'],
      ['BLB', 'PRE', 'Lancashire'],
      ['BUR', 'PRE', 'Lancashire'],
      ['BOL', 'BLB', 'Lancashire'],
      ['BOL', 'PRE', 'Lancashire'],
      ['BRC', 'CAR', 'Severnside'],
      ['BRC', 'SWA', 'Severnside'],
      ['CAR', 'SWA', 'South Wales'],
      ['CHA', 'MIL', 'South London'],
      ['MIL', 'WHU', 'Dockers'],
      ['POR', 'SOU', 'South Coast'],
      ['BIR', 'WBA', 'West Midlands'],
      ['BIR', 'WOL', 'West Midlands'],
      ['WBA', 'WOL', 'Black Country'],
    ],
    LL: [
      ['RMA', 'BAR', 'El Clásico'],
      ['RMA', 'ATM', 'El Derbi madrileño'],
      /* Named last, because it is the one pair here with no settled name of
         its own — it is a rivalry between the two clubs that contest the other
         two fixtures above, rather than a local derby. It carried no comment
         at all in the La Liga copy, which is how the gap survived. */
      ['ATM', 'BAR', 'Atlético–Barcelona'],
      ['SEV', 'BET', 'El Gran Derbi'],
      ['ATH', 'RSO', 'Basque derby'],
      ['ATH', 'ALA', 'Basque'],
      ['RSO', 'ALA', 'Basque'],
      ['BAR', 'ESP', 'Barcelona derby'],
      ['VAL', 'LEV', 'Valencia derby'],
      ['VAL', 'VIL', 'Valencian community'],
      ['LEV', 'VIL', 'Valencian community'],
      ['CEL', 'DEP', 'O Noso Derbi — Galician'],
      ['SEV', 'MAL', 'Andalusian'],
      ['BET', 'MAL', 'Andalusian'],
    ],
    /* Serie A, in the codes data/leagues.py assigns (SERIEA_SHORT). Only the
       pairs every Italian source names as a derby by title; a rivalry between
       clubs from different cities carries its title where it has one (the
       Derby d'Italia) and is left out where it does not.

       BOTH CLUBS MUST BE IN THE DIVISION, and check-derbies.mjs fails the
       build when one is not: a pair naming a relegated club is a fixture that
       can never be played and a boost that can never be applied. The Genoa
       and Sampdoria, Verona and Venezia, and Tuscan pairs are real derbies
       and are left out for exactly that reason until both clubs are up. */
    SA: [
      ['INT', 'ACM', 'Derby della Madonnina'],
      ['ROM', 'LAZ', 'Derby della Capitale'],
      ['JUV', 'TOR', 'Derby della Mole'],
      ['INT', 'JUV', "Derby d'Italia"],
      ['BGN', 'FIO', "Derby dell'Appennino"],
      ['NAP', 'ROM', 'Derby del Sole'],
      ['CAG', 'NAP', 'Derby del Mediterraneo'],
      ['UDI', 'VEN', 'Derby del Triveneto'],
      ['PAR', 'BGN', "Derby dell'Emilia"],
      ['PAR', 'SAS', "Derby dell'Emilia"],
      ['BGN', 'SAS', "Derby dell'Emilia"],
    ],
  };

  /* THE DEFAULT IS THE PREMIER LEAGUE, so every existing caller — the
     backtest's control, the desk's model, the share cards — keeps working
     unchanged with two arguments. */
  const DERBY_NAMES = {};
  Object.keys(DERBIES_BY_LEAGUE).forEach((code) => {
    const m = {};
    DERBIES_BY_LEAGUE[code].forEach((d) => { m[[d[0], d[1]].sort().join('|')] = d[2] || ''; });
    DERBY_NAMES[code] = m;
  });

  /* The Premier League's own pairs, still two-element, still exported under
     the old name: this is what plmodel.js and the backtest read. */
  const DERBIES = DERBIES_BY_LEAGUE.PL.map((d) => [d[0], d[1]]);

  function derbyKey(home, away) {
    return [String(home || ''), String(away || '')].sort().join('|');
  }

  /* WHICH METHOD MADE A SAVED FORECAST, stamped on every row of the record and
     read back by everything that counts it (netlify/lib/versions.js). One league,
     one version at a time: two are never added together.

     `play` means the number is the page's own, from assets/pricing.js, and allows for
     the chance that a player does not play: his minutes, and an OUT or DOUBT mark
     known when it was saved. Rows saved before that start `desk`: they came from a
     separate copy of the sums, which left out players' share of the match and who was
     out. (`page` was the name while this was built. Nothing was saved on it.) The rest is built
     from the constants, so changing one changes the stamp by itself. The Premier
     League counts two earlier seasons (HISTORY_K) and says so. */
  /* CHANGING HOW A MATCH IS PRICED? Then this changes too, or old and new forecasts
     are added together. scripts/check-record-basis.mjs goes red until it does. Put
     the old value in RECORD_BEFORE, and give the reason for the change where the
     pages explain the older method. */
  const RECORD_BASIS = 'play', RECORD_BEFORE = 'desk';
  function recordVersion(code) {
    const v = RECORD_BASIS + '-' + CARD_CONVERSION + '/k' + SHRINK_MATCHES;
    return code === 'PL' ? v + '/hist' + HISTORY_K : v;
  }
  /* The one before it: what the record's headline counted until then. The pages
     show it apart, as the older method. */
  function olderRecordVersion(code) { return recordVersion(code).replace(RECORD_BASIS, RECORD_BEFORE); }
  function onPageBasis(version) { return String(version || '').indexOf(RECORD_BASIS + '-') === 0; }

  function isDerby(home, away, league) {
    const m = DERBY_NAMES[league || 'PL'];
    return !!m && Object.prototype.hasOwnProperty.call(m, derbyKey(home, away));
  }

  /* '' when the pair is not a derby, so a caller can print this straight into
     a label without first asking isDerby. */
  function derbyName(home, away, league) {
    const m = DERBY_NAMES[league || 'PL'];
    return (m && m[derbyKey(home, away)]) || '';
  }

  /* Every pair in one league, as objects rather than positional arrays,
     because the /derbies list reads these by name. */
  function derbyPairs(league) {
    return (DERBIES_BY_LEAGUE[league] || []).map(
      (d) => ({ a: d[0], b: d[1], name: d[2] || '' }));
  }

  /* ═══════════════════════════════════════════════════════════════════════
     THE CLOCK — 24 HOUR, FOR EVERY READER, IN ONE PLACE
     ═══════════════════════════════════════════════════════════════════════

     Ten call sites across four pages formatted a kick-off, and they did not
     agree. Five passed `undefined` as the locale, which means THE READER'S
     locale decides the clock — so the same 15:30 fixture rendered "16:30" to a
     British reader and "04:30 PM" to an American one, on a desk whose fixture
     headers, /today calendar and acca lines are all timestamps. The other five
     hardcoded "en-GB" and were 24-hour by accident of that locale rather than
     by decision.

     hourCycle:'h23' rather than hour12:false. The two agree in every locale
     tested here, but they do not mean the same thing: hour12:false asks for
     "not 12-hour" and lets the locale pick between h23 (00-23) and h24
     (01-24), so midnight can come out as "24:05". h23 asks for the thing we
     actually want.

     THE LOCALE IS LEFT ALONE. Only the clock is pinned; weekday and month
     names still come from the reader's own locale, because "make the clock
     24-hour" is not the same request as "make the app English". A caller that
     wants a fixed language passes one, and the two sites that already did keep
     doing it. */
  const CLOCK = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };

  /* NULL IS NOT A DATE, AND new Date(null) DOES NOT SAY SO — it is the epoch,
     a perfectly valid Thursday in 1970, so an isNaN check waves it through and
     a fixture with no kick-off renders as "Thu, Jan 1, 00:00" instead of
     nothing. Same for 0 and ''. The callers that guarded with `if (!iso)`
     before now delegate that here, so the rule holds wherever the helper is
     used rather than wherever somebody remembered. */
  function asDate(v) {
    if (v == null || v === '' || v === 0) return null;
    const d = v instanceof Date ? v : new Date(v);
    return isNaN(d) ? null : d;
  }

  /* "16:30" */
  function clock(iso, locale) {
    const d = asDate(iso);
    return d ? d.toLocaleTimeString(locale, CLOCK) : '';
  }

  /* "Sat 16:30", or "SAT 16:30" when `upper` — the terse fixture header. */
  function dayClock(iso, locale, upper) {
    const d = asDate(iso);
    if (!d) return '';
    const day = d.toLocaleDateString(locale, { weekday: 'short' });
    return (upper ? day.toUpperCase() : day) + ' ' + clock(d, locale);
  }

  /* "Sat 30 Aug, 16:30".

     BUILT FROM PARTS, not from one toLocaleString call, so the separator is
     ours to choose: the acca fixture line has always joined with a space and
     the fixture headers with a comma, and unifying them would be a rendering
     change nobody asked for. Verified to reproduce toLocaleString's own output
     exactly, comma included, across en-GB, en-US, es-ES and de-DE. */
  function dateClock(iso, locale, sep) {
    const d = asDate(iso);
    if (!d) return '';
    return d.toLocaleDateString(locale,
      { weekday: 'short', day: 'numeric', month: 'short' })
      + (sep == null ? ', ' : sep) + clock(d, locale);
  }

  /* ---- booked in X of last 5 ----
     A card count cannot say how often a player is booked WHEN HE PLAYS: two
     in five appearances and two in five rounds he mostly sat out read the
     same. The bookings ledger answers it. Its `form` map is keyed "club|name"
     the way the desk's own dataset spells him, and holds his last appearances
     most recent first, "1" booked and "0" not. data/build_bookings.py does the
     name join, once, in Python, so nothing here matches names.

     BELOW FORM_MIN APPEARANCES THERE IS NO BADGE. "Booked in 1 of last 1" is a
     coin toss dressed as form, and early in a season or after a transfer it
     would be the loudest thing on the row. */
  const FORM_MIN = 3;
  function bookedForm(ledger, club, name) {
    const s = ledger && ledger.form ? ledger.form[club + '|' + name] : null;
    if (typeof s !== 'string' || !/^[01]{1,5}$/.test(s) || s.length < FORM_MIN) return null;
    const dots = s.split('').map((ch) => ch === '1');
    const x = dots.filter(Boolean).length, n = dots.length;
    return { x, n, dots, hot: x >= 2, short: x + ' of ' + n, text: 'Booked in ' + x + ' of last ' + n };
  }
  /* The same strip for FOULS: the ledger's `fouls` map holds his fouls in
     each of his last appearances, most recent first, one digit each. A dot
     is a game with at least one. Amber from four in five, because a foul in
     a game is ordinary for a midfielder in a way a booking is not. */
  function foulForm(ledger, club, name) {
    const s = ledger && ledger.fouls ? ledger.fouls[club + '|' + name] : null;
    if (typeof s !== 'string' || !/^[0-9]{1,5}$/.test(s) || s.length < FORM_MIN) return null;
    const counts = s.split('').map(Number);
    const dots = counts.map((c) => c >= 1);
    const x = dots.filter(Boolean).length, n = counts.length;
    return { x, n, dots, counts, hot: x >= 4, short: x + ' of ' + n,
             text: '1+ fouls in ' + x + ' of last ' + n };
  }
  /* The badge as markup, so four desks draw one badge. Plain text in and out:
     every character here is fixed or a digit, so nothing needs escaping.
     `big` adds the words and a dot per appearance, for the player profile. */
  function bookedFormHtml(f, big) {
    if (!f) return '';
    const trail = f.dots.map((d) => (d ? '\u25cf' : '\u25cb')).join('');
    const words = f.text + ' appearances';
    const body = big
      ? f.text + '<span class="bform-dots" aria-hidden="true">'
        + f.dots.map((d) => '<i class="' + (d ? 'on' : 'off') + '"></i>').join('') + '</span>'
      /* The short form is "2 of 5" on screen and the whole sentence to a
         screen reader, which would otherwise hear two bare numbers. */
      : '<span aria-hidden="true">' + f.short + '</span><span class="bform-sr">' + words + '</span>';
    const hot = f.hot != null ? f.hot : f.x >= 2;
    return '<span class="bform' + (big ? ' bform-lg' : '') + (hot ? ' bform-hot' : '')
      + '" title="' + words + ', most recent first: ' + trail + '">' + body + '</span>';
  }

  /* ---- the weekly stat pack ------------------------------------------
   *
   * One matchday of one league, as a plain object: each club's yellows,
   * fouls and corners for and against per game, the appointed referee's
   * record, and the desk's own prices for the match and its highest-priced
   * players. The image card and both text formats read ONLY from this
   * object, so they cannot disagree with each other — and the prices in it
   * are the desk's own priced rows, passed in, never recomputed here.
   *
   * Averages are whole-season, over the finished fixtures the per-fixture
   * stats file holds. A venue split was considered and rejected: ten games
   * in, it rests on about five games a side. Every average carries its
   * sample, and a corner figure the feed did not send stays null rather
   * than counting as zero. Nothing here prices off corners.
   */
  const PACK_TOP = 3;
  const DISCORD_LIMIT = 2000;
  /* The site's address. Printed, never fetched from: pages use relative paths,
     so the same files work at any address. assets/share.js loads without this
     file and holds its own copy; scripts/check-brand.mjs keeps the two equal. */
  const SITE = 'flagandcard.netlify.app';
  const PACK_FOOTER = '18+ only. Research, not advice: a modelled chance is not a certainty. '
    + 'Help: BeGambleAware.org. ' + SITE;

  /* The feed hands some names over HTML-encoded ("O&apos;Nien"). A page
     that sets them through innerHTML shows the apostrophe; a canvas card and
     a pasted text block print the code. The pack is plain text, so it decodes. */
  const PACK_ENTITIES = { '&apos;': "'", '&#39;': "'", '&quot;': '"', '&amp;': '&', '&lt;': '<', '&gt;': '>' };
  function packPlain(s) {
    return s == null ? s : String(s).replace(/&(apos|#39|quot|amp|lt|gt);/g, (m) => PACK_ENTITIES[m]);
  }

  function packCount(st, code) {
    const c = st && st[code];
    return c && typeof c === 'object' ? c : null;
  }

  /* Whole-season per-game averages for one club, for and against. */
  function packTeamForm(fixtures, fxstats, code) {
    let n = 0, yf = 0, ya = 0, ff = 0, fa = 0, cn = 0, cf = 0, ca = 0;
    for (const f of fixtures || []) {
      if (!f || f.st !== 'FT' || (f.h !== code && f.a !== code)) continue;
      const st = fxstats && fxstats[String(f.id)];
      const opp = f.h === code ? f.a : f.h;
      const me = packCount(st, code), them = packCount(st, opp);
      if (!me || !them) continue;
      n++;
      yf += Number(me.yc) || 0; ya += Number(them.yc) || 0;
      ff += Number(me.fouls) || 0; fa += Number(them.fouls) || 0;
      if (me.corners != null && them.corners != null) {
        cn++; cf += Number(me.corners); ca += Number(them.corners);
      }
    }
    return {
      played: n,
      yellowsFor: n ? yf / n : null, yellowsAgainst: n ? ya / n : null,
      foulsFor: n ? ff / n : null, foulsAgainst: n ? fa / n : null,
      cornersPlayed: cn,
      cornersFor: cn ? cf / cn : null, cornersAgainst: cn ? ca / cn : null,
    };
  }

  /* League per-game totals, both sides added, over the same fixtures. */
  function packLeagueAvg(fixtures, fxstats) {
    let n = 0, y = 0, fl = 0, cn = 0, c = 0, last = null;
    for (const f of fixtures || []) {
      if (!f || f.st !== 'FT') continue;
      const st = fxstats && fxstats[String(f.id)];
      const h = packCount(st, f.h), a = packCount(st, f.a);
      if (!h || !a) continue;
      n++;
      y += (Number(h.yc) || 0) + (Number(a.yc) || 0);
      fl += (Number(h.fouls) || 0) + (Number(a.fouls) || 0);
      if (h.corners != null && a.corners != null) { cn++; c += Number(h.corners) + Number(a.corners); }
      if (f.d && (!last || f.d > last)) last = f.d;
    }
    return {
      matches: n, yellows: n ? y / n : null, fouls: n ? fl / n : null,
      cornerMatches: cn, corners: cn ? c / cn : null,
      dataTo: last ? String(last).slice(0, 10) : null,
    };
  }

  /* The pack itself. `rows` are the desk's priced fixtures — the same objects
     its match cards are built from: { fx, m, ref, factor, home:{top}, away:{top} }. */
  function statPack(input) {
    const o = input || {};
    const fixtures = o.fixtures || [], fxstats = o.fxstats || {};
    const nameOf = (c) => packPlain((o.clubName && o.clubName[c]) || c);
    const top = Math.max(1, o.topN || PACK_TOP);
    const rows = (o.rows || []).filter((r) => r && r.fx && r.fx.h && r.fx.a).slice()
      .sort((x, y) => String(x.fx.d || '').localeCompare(String(y.fx.d || ''))
        || String(x.fx.h).localeCompare(String(y.fx.h)));
    const avg = packLeagueAvg(fixtures, fxstats);
    return {
      v: 1,
      league: o.league || null, leagueName: o.leagueName || o.league || '',
      round: o.round != null ? o.round : null, roundWord: o.roundWord || 'Matchday',
      season: o.season || null,
      dataTo: avg.dataTo,
      leagueAvg: { matches: avg.matches, yellows: avg.yellows, fouls: avg.fouls,
                   cornerMatches: avg.cornerMatches, corners: avg.corners },
      fixtures: rows.map((r) => {
        const fx = r.fx, m = r.m || {}, rr = r.ref || {};
        const rec = rr.ref || null;
        const referee = rec
          ? { name: packPlain(rec.n), matches: rec.matches != null ? rec.matches : null,
              yellowsPerGame: rec.ypg != null ? Number(rec.ypg) : null,
              factor: r.factor != null && isFinite(r.factor) ? Number(r.factor) : null,
              appointed: !!rr.appointed }
          : (rr.name ? { name: packPlain(rr.name), matches: null, yellowsPerGame: null, factor: null,
                         appointed: !!rr.appointed } : null);
        const cands = [];
        for (const side of ['home', 'away']) {
          const club = side === 'home' ? fx.h : fx.a;
          for (const t of ((r[side] || {}).top || [])) {
            if (t && t.p && t.prob != null && isFinite(t.prob)) {
              cands.push({ name: packPlain(t.p.n), club: club, prob: Number(t.prob) });
            }
          }
        }
        cands.sort((a, b) => b.prob - a.prob);
        return {
          id: fx.id != null ? fx.id : null, kickoff: fx.d || null,
          home: fx.h, away: fx.a, homeName: nameOf(fx.h), awayName: nameOf(fx.a),
          teams: { home: packTeamForm(fixtures, fxstats, fx.h),
                   away: packTeamForm(fixtures, fxstats, fx.a) },
          referee,
          model: { expectedCards: m.expected != null ? Number(m.expected) : null,
                   over35: m.over && m.over[3.5] != null ? Number(m.over[3.5]) : null,
                   bothCarded: m.bothCarded != null ? Number(m.bothCarded) : null },
          top: cands.slice(0, top),
        };
      }),
      footer: PACK_FOOTER,
      /* The players' chances allow for their likely minutes, and the page says so. */
      ...(o.inMatch ? { inMatch: true } : {}),
    };
  }

  /* ---- formatting, shared by every pack output ---- */
  const packN1 = (v) => (v == null || !isFinite(v) ? '—' : Number(v).toFixed(1));
  const packN2 = (v) => (v == null || !isFinite(v) ? '—' : Number(v).toFixed(2));
  const packPct = (v) => (v == null || !isFinite(v) ? '—' : (Number(v) * 100).toFixed(1) + '%');
  /* Kick-off in UK time, whatever the reader's device says: a pasted pack is
     read by people in other zones, and "UK" on the label says which clock. */
  function packKickoff(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d)) return '';
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(d);
    const g = (t) => (parts.find((p) => p.type === t) || {}).value || '';
    return `${g('weekday')} ${g('day')} ${g('month')} ${g('hour')}:${g('minute')} UK`;
  }
  function packTitle(pack) {
    return `${pack.leagueName} · ${pack.roundWord} ${pack.round} · card stats pack`;
  }
  function packAvgLine(pack) {
    const a = pack.leagueAvg || {};
    return `League average a game: ${packN1(a.yellows)} yellows, ${packN1(a.fouls)} fouls`
      + (a.corners != null ? `, ${packN1(a.corners)} corners` : '')
      + ` (${a.matches || 0} matches${pack.dataTo ? ', to ' + pack.dataTo : ''})`;
  }
  function packRefLine(f) {
    const r = f.referee;
    if (!r) return 'Referee: not yet appointed';
    if (r.yellowsPerGame == null) return `Referee: ${r.name} · no card record yet`;
    return `Referee: ${r.name} · ${packN2(r.yellowsPerGame)} yellows a game`
      + (r.matches != null ? ` over ${r.matches} matches` : '')
      + (r.factor != null ? ` · priced ×${packN2(r.factor)}` : '');
  }
  function packModelLine(f) {
    const m = f.model || {};
    return `Model: ${packN1(m.expectedCards)} expected cards · over 3.5 cards ${packPct(m.over35)}`
      + ` · both teams carded ${packPct(m.bothCarded)}`;
  }
  function packTopLine(f, inMatch) {
    if (!f.top || !f.top.length) return 'Highest-priced players: —';
    return 'Highest-priced players' + (inMatch ? ', likely minutes allowed for' : '') + ': ' + f.top.map((t) => `${t.name} (${t.club}) ${packPct(t.prob)}`).join(' · ');
  }
  const packFA = (a, b) => `${packN1(a)} / ${packN1(b)}`;

  /* Reddit: one table per fixture. */
  function statPackMarkdown(pack) {
    const out = [`## ${packTitle(pack)}`, '', packAvgLine(pack), ''];
    for (const f of pack.fixtures || []) {
      const h = f.teams.home, a = f.teams.away;
      out.push(`### ${f.homeName} v ${f.awayName}${f.kickoff ? ' · ' + packKickoff(f.kickoff) : ''}`, '',
        packRefLine(f), '',
        `| per game | ${f.homeName} | ${f.awayName} |`,
        '|:--|--:|--:|',
        `| Games | ${h.played} | ${a.played} |`,
        `| Yellows for / against | ${packFA(h.yellowsFor, h.yellowsAgainst)} | ${packFA(a.yellowsFor, a.yellowsAgainst)} |`,
        `| Fouls for / against | ${packFA(h.foulsFor, h.foulsAgainst)} | ${packFA(a.foulsFor, a.foulsAgainst)} |`,
        `| Corners for / against | ${packFA(h.cornersFor, h.cornersAgainst)} | ${packFA(a.cornersFor, a.cornersAgainst)} |`,
        '', packModelLine(f), '', packTopLine(f, pack.inMatch), '');
    }
    out.push('---', '', `*${pack.footer}*`);
    return out.join('\n');
  }

  /* Discord: no tables (Discord does not render them) and messages of at most
     2,000 characters, so the pack is split into numbered parts. */
  function statPackDiscord(pack, limit) {
    const max = limit || DISCORD_LIMIT;
    const blocks = (pack.fixtures || []).map((f) => {
      const h = f.teams.home, a = f.teams.away;
      return [
        `**${f.homeName} v ${f.awayName}**${f.kickoff ? ' · ' + packKickoff(f.kickoff) : ''}`,
        packRefLine(f),
        `Yellows for / against: ${f.home} ${packFA(h.yellowsFor, h.yellowsAgainst)} · ${f.away} ${packFA(a.yellowsFor, a.yellowsAgainst)}`,
        `Fouls for / against: ${f.home} ${packFA(h.foulsFor, h.foulsAgainst)} · ${f.away} ${packFA(a.foulsFor, a.foulsAgainst)}`,
        `Corners for / against: ${f.home} ${packFA(h.cornersFor, h.cornersAgainst)} · ${f.away} ${packFA(a.cornersFor, a.cornersAgainst)}`,
        packModelLine(f),
        packTopLine(f, pack.inMatch),
      ].join('\n');
    });
    const head = `**${packTitle(pack)}**\n${packAvgLine(pack)}`;
    const foot = `*${pack.footer}*`;
    /* Reserve room for the "(n/N)" prefix and the footer on every part, so
       the split never has to be redone once the count is known. */
    const room = max - 12 - foot.length - 2;
    const parts = [];
    let cur = head;
    for (const b of blocks) {
      if ((cur + '\n\n' + b).length > room && cur !== head) { parts.push(cur); cur = b; }
      else cur = cur + '\n\n' + b;
    }
    parts.push(cur);
    return parts.map((p, i) => (parts.length > 1 ? `(${i + 1}/${parts.length}) ` : '') + p + '\n\n' + foot);
  }

  /* ---- model v line: the comparison log --------------------------------
   *
   * A reader types a bookmaker's odds into a desk's price check and logs it.
   * The entry is a FROZEN snapshot: the odds, the model's chance and what the
   * odds implied at that moment. Nothing live is stored, which keeps the price
   * check's rule that a price is only true for minutes. After the match the
   * bookings ledger settles it, and the summary answers one question: when the
   * model said it beat the price, did it?
   *
   * Stake-free on purpose. Results are counted at level stakes, one unit a
   * comparison, so the record measures the model, not anyone's staking.
   */
  const LINE_STATUSES = ['pending', 'booked', 'not booked', 'void', 'unknown'];

  function lineEntry(input) {
    const o = input || {}, fx = o.fixture || {}, pl = o.player || {};
    const odds = Number(o.odds), prob = Number(o.prob);
    if (!(odds > 1) || !(prob > 0 && prob < 1) || !fx.id || !pl.n || !pl.c) return null;
    const v = valuePoint(prob, odds, o.margin);
    if (!v) return null;
    return {
      id: o.id || ('l' + Number(o.ts || 0).toString(36) + Math.random().toString(36).slice(2, 7)),
      ts: o.ts || null, league: o.league || null,
      fixtureId: fx.id, round: fx.r != null ? fx.r : null, kickoff: fx.d || null,
      home: fx.h || null, away: fx.a || null,
      player: pl.n, club: pl.c,
      odds, model: prob, implied: v.market, impliedFair: v.fair, edge: v.edge,
      verdict: v.beatsPrice ? 'beats the price' : (v.insideMargin ? 'inside the margin' : 'below the price'),
      status: 'pending', settledBy: null,
    };
  }

  /* Settle one entry against a division's bookings ledger.
     booked:     he has a card in that round;
     not booked: he appeared in that round with no card;
     void:       the fixture is recorded and he did not appear;
     unknown:    the ledger no longer holds that round of his appearances
                 (it keeps the last five), so it cannot say: settle by hand;
     pending:    the fixture is not recorded yet.
     A settled entry is never re-settled here; a hand setting always stands. */
  function settleLine(entry, ledger) {
    if (!entry || entry.status !== 'pending' || !ledger) return entry;
    const fixtures = (ledger.fixtures || []).map(String);
    if (fixtures.indexOf(String(entry.fixtureId)) < 0) return entry;
    const same = (row) => row && row.c === entry.club
      && (row.n === entry.player || normName(row.n) === normName(entry.player));
    const done = (status) => Object.assign({}, entry, { status, settledBy: 'ledger' });
    /* EVERY matching row, not the first: the feed can spell one player two
       ways ("Rúben" and "Ruben"), and the ledger then splits his appearances
       across two rows. Reading only the first settled a game he played as
       "unknown". */
    const pls = (ledger.players || []).filter(same);
    if (pls.some((pl) => pl.rds && Number(pl.rds[String(entry.round)]) > 0)) return done('booked');
    const rounds = [];
    /* `from` is the date of the oldest appearance the ledger still holds. It
       decides when it is there, because a match brought forward keeps its high
       round number and one moved back its low one. */
    const froms = (ledger.apps || []).filter(same).map((a) => Date.parse(a.from)).filter(isFinite);
    (ledger.apps || []).filter(same).forEach((a) => (Array.isArray(a.r) ? a.r : []).forEach((x) => rounds.push(Number(x))));
    if (rounds.indexOf(Number(entry.round)) >= 0) return done('not booked');
    const at = Date.parse(entry.kickoff);
    if (froms.length && isFinite(at)) return done(at < Math.max.apply(null, froms) ? 'unknown' : 'void');
    if (rounds.length >= 5 && Math.min.apply(null, rounds) > Number(entry.round)) return done('unknown');
    return done('void');
  }

  function lineSummary(entries) {
    const all = (entries || []).filter(Boolean);
    const settled = all.filter((e) => e.status === 'booked' || e.status === 'not booked');
    const booked = settled.filter((e) => e.status === 'booked').length;
    const mean = (a, k) => (a.length ? a.reduce((t, e) => t + e[k], 0) / a.length : null);
    const beats = settled.filter((e) => e.verdict === 'beats the price');
    const beatsBooked = beats.filter((e) => e.status === 'booked').length;
    const units = beats.reduce((a, e) => a + (e.status === 'booked' ? e.odds - 1 : -1), 0);
    return {
      logged: all.length,
      pending: all.filter((e) => e.status === 'pending').length,
      voided: all.filter((e) => e.status === 'void').length,
      unknown: all.filter((e) => e.status === 'unknown').length,
      settled: settled.length, booked,
      observed: settled.length ? booked / settled.length : null,
      meanModel: mean(settled, 'model'), meanImplied: mean(settled, 'implied'),
      beats: { n: beats.length, booked: beatsBooked,
               observed: beats.length ? beatsBooked / beats.length : null,
               meanModel: mean(beats, 'model'), meanImplied: mean(beats, 'implied'),
               units, roi: beats.length ? units / beats.length : null },
      buckets: reliability(settled.map((e) => ({ p: e.model, y: e.status === 'booked' ? 1 : 0 })), 5),
    };
  }

  /* ---- in play: the forecast with part of the match gone ----------------
   *
   * A pre-match chance is a chance over ninety minutes. At the 60th minute a
   * player who is still clean has a third of the match left, but NOT a third
   * of the cards: cards bunch late. So the share of the match still to come is
   * read off the league's own card clock, built from the minute of every card
   * this season (data/*_cardevents.js), not from the minutes on the clock.
   *
   * THE ARITHMETIC. A pre-match chance p is a Poisson chance, p = 1 - e^-L.
   * If a share S of the league's cards are still to come, the rate still to
   * come is L*S, so the chance from here is 1 - (1 - p)^S. At kick-off S = 1
   * and the price is the desk's own, to the digit; at full time S = 0.
   *
   * ADDED TIME. A first-half stoppage card is stored with its added minutes
   * (45+3 files as 48) and, from the harvest that added it, the added part in
   * `x`. With `x` a 45+3 card counts at 45, which is when it happened on the
   * live clock. Without it (older rows) it counts at 48: a small overstatement
   * of what is left at half-time, stated on the panel. */
  const CLOCK_MIN_CARDS = 50;
  function cardClock(events) {
    const mins = [];
    for (const id of Object.keys(events || {})) {
      for (const c of events[id] || []) {
        const m = Number(c && c.m);
        if (!isFinite(m) || m < 0) continue;
        const x = Number(c.x) || 0;
        const base = m - x;
        mins.push(x > 0 && base <= 45 ? 45 : m);
      }
    }
    if (mins.length < CLOCK_MIN_CARDS) return null;
    const after = [];
    for (let t = 0; t <= 90; t++) {
      let k = 0;
      for (const m of mins) if (m > t) k++;
      after.push(k / mins.length);
    }
    return { n: mins.length, after };
  }

  function clockShare(clock, minute, finished) {
    if (finished) return 0;
    if (minute == null || !isFinite(Number(minute))) return 1;
    const t = Math.max(0, Math.min(90, Math.floor(Number(minute))));
    return clock && clock.after ? clock.after[t] : null;
  }

  function inPlayChance(pre, share) {
    const p = Number(pre);
    if (!isFinite(p) || p <= 0 || share == null) return share == null ? null : 0;
    if (share >= 1) return p;
    return 1 - Math.pow(1 - Math.min(0.999, p), Math.max(0, Math.min(1, share)));
  }

  /* A player's state from a live index row: counts as {yc, rc, off}. */
  function liveState(s) {
    if (!s) return null;
    if (s.rc > 0 || s.off) return 'sent-off';
    if (s.yc > 0) return 'booked';
    return null;
  }

  /* The events feed spells a player its own way; the desk spells him the
     squad's way. The join is matchSquadName, unique or nothing, so a feed
     name that fits two squad players marks neither. Returns
     { 'CLUB|desk name': 'booked' | 'sent-off' }. */
  function inPlayStates(idx, elClub, squads) {
    const out = {};
    for (const key of Object.keys(idx || {})) {
      const club = elClub && elClub[key];
      const st = liveState(idx[key]);
      if (!club || !st) continue;
      const feed = key.slice(key.indexOf('|') + 1);
      const desk = matchSquadName(feed, (squads && squads[club]) || []);
      if (!desk) continue;
      const k = club + '|' + desk;
      if (out[k] !== 'sent-off') out[k] = st;
    }
    return out;
  }

  /* One fixture in play.
     input: { home, away (club codes), players: [{ name, club, pre, match? }],
              minute, finished, cards: { home: {yc, rc}, away: {yc, rc} },
              state(club, name) -> 'booked' | 'sent-off' | null,
              clock, lines }
     `pre` is the chance the desk prints for the player; `match` (default
     `pre`) is the chance the desk folds into its match lines, which on the
     Premier League desk is weighted by expected minutes. Booked and sent-off
     players leave the remaining-cards sums: a second yellow is not priced. */
  function inPlayFixture(input) {
    const o = input || {};
    const lines = Array.isArray(o.lines) && o.lines.length ? o.lines : [3.5];
    const share = clockShare(o.clock, o.minute, o.finished);
    const tally = (s) => ({ yc: Number(s && s.yc) || 0, rc: Number(s && s.rc) || 0 });
    const ch = tally(o.cards && o.cards.home), ca = tally(o.cards && o.cards.away);
    const sofar = ch.yc + ch.rc + ca.yc + ca.rc;
    const preH = [], preA = [], remH = [], remA = [];
    const players = (o.players || []).map((p) => {
      const state = (typeof o.state === 'function' && o.state(p.club, p.name)) || null;
      const m = p.match != null ? p.match : p.pre;
      (p.club === o.home ? preH : preA).push(m);
      if (!state) (p.club === o.home ? remH : remA).push(inPlayChance(m, share));
      return { name: p.name, club: p.club, pre: p.pre, state,
               now: state ? null : inPlayChance(p.pre, share) };
    });
    players.sort((a, b) => (a.state ? 0 : 1) - (b.state ? 0 : 1)
      || (b.now == null ? -1 : b.now) - (a.now == null ? -1 : a.now) || b.pre - a.pre);
    const pre = teamCardMarkets(preH, preA, lines);
    const over = {};
    for (const l of lines) {
      const need = l - sofar;
      over[l] = { pre: pre.over[l],
        now: share == null ? null : need < 0 ? 1 : probOverCards(remH.concat(remA), need) };
    }
    const rest = share == null ? null : Math.round(expectedCards(remH.concat(remA)) * 100) / 100;
    return {
      minute: o.minute == null ? null : Number(o.minute), finished: !!o.finished, share,
      cards: { home: ch, away: ca, total: sofar },
      expected: { pre: pre.expected, rest, total: rest == null ? null : Math.round((sofar + rest) * 100) / 100 },
      over, players,
    };
  }

  /* ---- why this price: the same price, rebuilt one step at a time --------
   *
   * Every desk price is a season yellow rate run through a few adjustments.
   * This rebuilds it through the SAME functions the desk prices with, one
   * adjustment at a time, and says in a sentence what each one did. The last
   * running chance must equal the price the desk printed; when it does not,
   * `ok` is false and the view says so rather than showing sums that do not
   * add up.
   *
   * Two engines, because the desks combine adjustments two ways:
   *   'lambda' (Championship, La Liga, Serie A): the rate is scaled by
   *     expected minutes and each factor, then 1 - e^-rate (cardLambda);
   *   'odds' (Premier League): each factor scales the ODDS of a booking
   *     (contextProb), so a factor moves a long shot more than a near-cert.
   *
   * spec: { engine, rate: {yc, minutes, prior, priorLabel, strength} | null,
   *         base (odds: the desk's starting chance), expMin (lambda, null =
   *         full match), minutesSource ('sheet' | 'share'),
   *         factors: [{ key: 'referee'|'derby'|'venue'|'gameState'|'opponent'|'ban', value,
   *                     name, appointed, isHome }],
   *         price (what the desk printed), leagueRate (league yellows per 90) } */
  const WHY_KEYS = ['base', 'shrink', 'minutes', 'referee', 'derby', 'venue', 'gameState', 'opponent', 'ban'];
  function whyPct(v) { return v == null ? '—' : (v * 100).toFixed(1) + '%'; }
  function whyX(v) { return '×' + Number(v).toFixed(2); }

  function factorSentence(f, chance) {
    const v = Number(f.value), at = ': ' + whyPct(chance) + '.';
    if (f.key === 'referee') {
      if (!f.name) return 'No referee appointed yet, so the league’s average referee is used: no change.';
      if (!isFinite(v) || v === 1) return 'Referee ' + f.name
        + ' has no league games this season to move the price, so the league average is used: no change.';
      return 'Referee ' + f.name + ' has shown ' + (v > 1 ? 'more' : 'fewer')
        + ' yellow cards than the league average this season, pulled towards it while his sample is small ('
        + whyX(v) + ')' + at;
    }
    if (f.key === 'derby') return 'This is a derby, which raises card rates (' + whyX(v) + ')' + at;
    if (f.key === 'venue') return (f.isHome ? 'Playing at home lowers' : 'Playing away raises')
      + ' card rates (' + whyX(v) + ')' + at;
    if (f.key === 'gameState') return 'The match model expects this side to '
      + (v > 1 ? 'be on the back foot, which raises' : 'have the upper hand, which lowers')
      + ' card rates (' + whyX(v) + ')' + at;
    if (f.key === 'opponent') {
      const who = f.name || 'This opponent';
      const rates = (f.rate != null && f.league != null)
        ? ', whose opponents are shown ' + Number(f.rate).toFixed(2) + ' yellow cards a game (league '
          + Number(f.league).toFixed(2) + ')' : '';
      return 'Faces ' + who + rates + ', which ' + (v > 1 ? 'raises' : 'lowers')
        + ' card rates (' + whyX(v) + ')' + at;
    }
    if (f.key === 'ban') {
      const count = f.yellows != null ? ' (' + f.yellows + ' league yellow cards, banned at ' + (f.at || 5) + ')' : '';
      return 'One booking from a ban' + count + '. Players in this spot are booked less often than their record says ('
        + whyX(v) + ')' + at;
    }
    return f.key + ' (' + whyX(v) + ')' + at;
  }

  function priceSteps(spec) {
    const s = spec || {};
    const steps = [];
    const push = (key, label, chance, sentence) => steps.push({ key, label, chance, sentence });
    const r = s.rate;
    let y90 = null;
    if (r && Number(r.minutes) > 0 && r.yc != null) {
      const mins = Number(r.minutes), yc = Number(r.yc);
      const raw = yc / (mins / 90);
      push('base', 'Season rate', pCardSeason(raw), (r.span || 'This season') + ': ' + yc + ' yellow card' + (yc === 1 ? '' : 's')
        + ' in ' + Math.round(mins) + ' minutes, ' + raw.toFixed(2) + ' per 90 minutes. Over a full match that is '
        + whyPct(pCardSeason(raw)) + '.');
      y90 = shrinkRate(yc, mins, r.prior, r.strength);
      const games = Math.round(mins / 90);
      push('shrink', 'Weighted to the average', pCardSeason(y90), 'With about ' + games + ' full match'
        + (games === 1 ? '' : 'es') + ' played, the rate is weighted towards the ' + (r.priorLabel || 'league')
        + ' average of ' + Number(r.prior).toFixed(2) + ' per 90, giving ' + y90.toFixed(2) + ' per 90: '
        + whyPct(pCardSeason(y90)) + '.');
    }
    const factors = (s.factors || []).filter((f) => f && WHY_KEYS.indexOf(f.key) >= 0);
    let final = null, note = null;

    if (s.engine === 'lambda') {
      if (y90 == null) return { ok: false, final: null, price: s.price, steps, versus: null, note: null };
      const mayMiss = s.plays != null && Number(s.plays) < 1;
      const m = s.expMin == null ? 90 : Number(s.expMin);
      if (s.expMin != null) {
        const c = pCardFromLambda(cardLambda(y90, m, {}));
        push('minutes', mayMiss ? 'Minutes if he plays' : 'Expected minutes', c, (mayMiss ? 'If he plays, expected to play ' : 'Expected to play ') + Math.round(m) + ' minutes'
          + (s.minutesSource === 'sheet' ? ', from the published team sheet'
            : ', from this player’s share of the club’s minutes') + ': ' + whyPct(c) + '.');
      }
      let cum = 1;
      for (const f of factors) {
        const v = Number(f.value);
        if (f.key !== 'referee' && (!isFinite(v) || v === 1)) continue;
        if (isFinite(v) && v > 0) cum *= v;
        const c = pCardFromLambda(cardLambda(y90, m, { ref: cum }));
        push(f.key, f.key, c, factorSentence(f, c));
      }
      final = pCardFromLambda(cardLambda(y90, m, { ref: cum }));
      if (mayMiss) {
        final *= Number(s.plays);
        push('plays', 'Chance he plays', final, (s.mark === 'OUT' ? 'The injury list has him out of this match. '
          : s.mark === 'DOUBT' ? 'The injury list has him as a doubt for this match. ' : '')
          + 'We put the chance that he plays at ' + whyPct(Number(s.plays)) + ', so his chance of a card is ' + whyPct(final) + '.');
      }
    } else {
      let base = s.base;
      if (base == null && y90 != null) base = pCardSeason(y90);
      if (base == null) return { ok: false, final: null, price: s.price, steps, versus: null, note: null };
      if (y90 == null || Math.abs(pCardSeason(y90) - base) > 1e-12) {
        steps.length = 0;
        push('base', 'Risk score', base, 'No usable yellow-card rate yet, so the price starts from the player’s '
          + 'risk score: ' + whyPct(base) + '.');
      }
      const val = {};
      for (const f of factors) val[f.key] = f.value;
      const ctx = (upto) => {
        const on = (k) => (factors.findIndex((f) => f.key === k) <= upto && val[k] != null ? val[k] : 1);
        return contextProb(base, on('referee'), on('derby'), on('venue'), on('gameState'), on('opponent'), on('ban'));
      };
      factors.forEach((f, i) => {
        const v = Number(f.value);
        if (f.key !== 'referee' && (!isFinite(v) || v === 1)) return;
        const c = ctx(i);
        push(f.key, f.key, c, factorSentence(f, c));
      });
      final = contextProb(base, val.referee == null ? 1 : val.referee, val.derby == null ? 1 : val.derby,
        val.venue == null ? 1 : val.venue, val.gameState == null ? 1 : val.gameState,
        val.opponent == null ? 1 : val.opponent, val.ban == null ? 1 : val.ban);
      note = 'On this desk each adjustment scales the odds of a booking rather than the chance itself, '
        + 'and a price stays between 0.5% and 95%.';
    }
    const ok = final != null && s.price != null && Math.abs(final - Number(s.price)) < 1e-9;
    let versus = null;
    if (ok && Number(s.leagueRate) > 0) {
      const typical = pCardSeason(Number(s.leagueRate));
      const ratio = final / typical;
      versus = { typical, ratio, sentence: 'A typical player in this league carries ' + whyPct(typical)
        + ' over a full match, so this price is about ' + ratio.toFixed(1) + ' times that.' };
    }
    return { ok, final, price: s.price, steps, versus, note };
  }

  /* ---- referee appointment alerts, every league ---------------------------
   *
   * ONE BROWSER, ONE SUBSCRIPTION, ONE STARRED LIST ON THE SERVER. The four
   * desks each keep their own stars, so the keys that travel with the
   * subscription carry their league: "EFLC:BUR|J. Laurent", "LL:…", "SA:…".
   * Premier League keys keep the form they have always had ("ARS|Gabriel"),
   * so no existing subscriber loses an alert. Club codes are only unique
   * WITHIN a league, which is why the prefix is needed at all.
   *
   * A desk that signs up or re-syncs replaces only its own league's keys
   * (mergeWatch); without that, starring a Championship player would wipe
   * the same browser's Premier League list. */
  const WATCH_LEAGUES = ['PL', 'EFLC', 'LL', 'SA'];
  const WATCH_PREFIX = /^(EFLC|LL|SA):/;
  const WATCH_MAX = 200;

  function watchLeague(key) {
    if (typeof key !== 'string') return null;
    const m = WATCH_PREFIX.exec(key);
    return m ? m[1] : 'PL';
  }
  function watchKeyFor(league, key) {
    return league === 'PL' || !league ? key : league + ':' + key;
  }
  function watchBody(key) {
    return String(key).replace(WATCH_PREFIX, '');
  }

  function mergeWatch(existing, incoming, league) {
    const lg = WATCH_LEAGUES.indexOf(league) >= 0 ? league : 'PL';
    const out = [], seen = {};
    const add = (k) => { if (!seen[k] && out.length < WATCH_MAX) { seen[k] = true; out.push(k); } };
    for (const k of incoming || []) if (typeof k === 'string' && watchLeague(k) === lg) add(k);
    for (const k of existing || []) if (typeof k === 'string' && watchLeague(k) !== lg) add(k);
    return out;
  }

  /* The starred names at either club in one fixture, for one league. A key is
     "CLUB|Player": the club is matched whole, so CHE never matches MCHE. */
  function watchedFor(watch, fixture, league) {
    const lg = league || 'PL', hit = [];
    for (const k of watch || []) {
      if (typeof k !== 'string' || watchLeague(k) !== lg) continue;
      const body = watchBody(k), bar = body.indexOf('|');
      if (bar < 1) continue;
      const club = body.slice(0, bar);
      if (club === fixture.h || club === fixture.a) hit.push(body.slice(bar + 1));
    }
    return hit;
  }

  /* The official's yellow cards a game, joined by the same name rule the
     desks use, and the league average the desks weigh referees against. */
  function refRateFor(name, refs) {
    if (!name) return null;
    const list = (refs || []).filter((r) => r && r.n);
    const hit = matchRefName(name, list.map((r) => r.n));
    const r = hit ? list.find((x) => x.n === hit) : null;
    return r && r.ypg != null && isFinite(Number(r.ypg)) ? Number(r.ypg) : null;
  }

  /* The words. The number says what it is (yellow cards, not all cards) and
     carries the league figure beside it, so it is a comparison and not a
     bare statistic. */
  function refAlertText(news, names, ypg, leagueYpg) {
    const n = names || [];
    const who = n.length === 1 ? n[0]
      : n.length === 2 ? n[0] + ' and ' + n[1]
        : n[0] + ' and ' + (n.length - 1) + ' others';
    let rate = '';
    if (ypg != null && isFinite(ypg)) {
      rate = ' · ' + ypg.toFixed(2) + ' yellow cards a game';
      if (leagueYpg != null && isFinite(leagueYpg)) {
        rate += ' (league ' + leagueYpg.toFixed(2)
          + (ypg > leagueYpg ? ', stricter' : ypg < leagueYpg ? ', more lenient' : '') + ')';
      }
    } else {
      rate = ' · no card record yet';
    }
    return {
      title: (news.changed ? 'Referee changed: ' : 'Referee appointed: ') + news.h + ' v ' + news.a,
      body: (news.changed ? news.ref + ' replaces ' + news.was : news.ref) + rate + ' · affects ' + who,
    };
  }

  /* ---- the day's standouts, for the homepage ----
     The page hands over rows it has already priced, shaped
       { id, league, kickoff, started, off, home, away,
         cards, over35, corners, over95,
         players: [{ name, club, prob, mark, confirmed, min, clubMatches, yc }] }
     with chances from 0 to 1 and a missing number as null. This only chooses:
     nothing here prices, reads a clock or changes a row. */

  /* A booking chance takes the player to be on the pitch all match, so a player
     who rarely plays would top the page on a price he is unlikely to get the
     chance to earn. Regular is at least half of his club's league minutes this
     season, or a confirmed starter. Unknown minutes do not count. Before the
     club has finished a match there is nothing to judge, so nobody is ruled
     out. */
  function isRegular(player) {
    if (player.confirmed || !player.clubMatches) return true;
    return isNumber(player.min) && player.min * 2 >= player.clubMatches * 90;
  }

  function isNumber(v) { return typeof v === 'number' && isFinite(v); }

  /* An unknown kick-off sorts after every known one. */
  function kickoffOrder(row) {
    var d = asDate(row.kickoff);
    return d ? d.getTime() : Number.MAX_VALUE;
  }

  /* Ties settle the same way whatever order the rows arrived in: earlier
     kick-off, lower id, then name. Two leagues can share an id, so the league
     comes last. */
  function standoutOrder(a, b) {
    return b.value - a.value
      || kickoffOrder(a.row) - kickoffOrder(b.row)
      || (Number(a.row.id) - Number(b.row.id) || 0)
      || String(a.name).localeCompare(String(b.name))
      || String(a.row.league).localeCompare(String(b.row.league));
  }

  /* The match with the most of `key`, or null when none has a number. */
  function topMatch(rows, key) {
    var best = rows.filter(function (r) { return isNumber(r[key]); })
      .map(function (r) { return { row: r, value: r[key], name: r.home }; })
      .sort(standoutOrder)[0];
    return best ? best.row : null;
  }

  /* { player, cards, corners, double, priced, firstKickoff }. Any pick can be
     null. A player with a mark (DOUBT, OUT, SUB or any other) neither leads nor
     goes into the double, whose two players come from different matches. */
  function standouts(rows) {
    var open = (rows || []).filter(function (r) { return !r.started && !r.off; });

    var priced = open.filter(function (r) {
      return [r.cards, r.over35, r.corners, r.over95].some(isNumber)
        || (r.players || []).some(function (p) { return isNumber(p.prob); });
    });
    var first = priced.slice().sort(function (a, b) { return kickoffOrder(a) - kickoffOrder(b); })[0];

    var eligible = [];
    open.forEach(function (r) {
      (r.players || []).forEach(function (p) {
        if (isNumber(p.prob) && !p.mark && isRegular(p)) {
          eligible.push({ row: r, player: p, value: p.prob, name: p.name });
        }
      });
    });
    eligible.sort(standoutOrder);

    var lead = eligible[0];
    var second = eligible.filter(function (e) { return e.row !== lead.row; })[0];
    var pick = function (e) { return { row: e.row, player: e.player }; };

    return {
      player: lead ? pick(lead) : null,
      cards: topMatch(open, 'cards'),
      corners: topMatch(open, 'corners'),
      double: second
        ? { legs: [pick(lead), pick(second)], prob: lead.value * second.value }
        : null,
      priced: priced.length,
      firstKickoff: first && asDate(first.kickoff) ? first.kickoff : null,
    };
  }

  const PLDCore = {
    clock, dayClock, dateClock, CLOCK,
    rotationRisk, rotationBand,
    restDays, restBucket, previousMatch, euroAway72h,
    isDerby, derbyName, derbyPairs, DERBIES, DERBIES_BY_LEAGUE,
    riskScore, normName, matchRefName, refShort, refLabel, refBorrowNote, leagueRates, unavailable, injuryList, injuryNote, matchMarks, availabilityLabel, squadStatus, pickPL, summarisePicks, calibrate, impliedProb, fairOdds, edgePct, LOGISTIC_SLOPE,
    per90, liveRate, joinLooksRight, foldLetters, MIN_LIVE_MINUTES,
    lineupMinutes, xiWeights, SUBS_USED, SUB_MINUTES,
    playerKeys, matchSquadName, lineupRoles, unknownStarters, fillUnknownStarter, unlistedScale,
    unlistedStarter, inPlayRest, unlistedNote, lineupStatus, currentRound, isPlayed, PLAYED_STATUS,
    marketProb, marketProbDeVig, valuePoint, TYPICAL_CARD_MARGIN, TYPICAL_GOAL_MARGIN,
    cardCountDist, probOverCards, expectedCards, probBothCarded, probBothAtLeast, teamCardMarkets,
    bookingPointsDist, expectedPoints, probOverPoints, leagueRedRate,
    bookingPointsMarkets, YELLOW_POINTS, RED_POINTS,
    minuteWeights, shareMinutes, playingShares, sideFromFull, likeliest, sideCards, matchLambdas, lambdasFromWeights,
    venueFactor, chaseFactor, cardLambda, banRiskFactor, historyRate, HISTORY_K, BAN_RISK_FACTOR, BAN_RISK_RULES, drawTable, magnetFactor, strongestGames, dayReferees, cardTally, cardClashes, refCardCounts, CLASH_MATCHES, CLASH_MIN, CARD_GAP, resultsTo, roundsPlayed, roundsText, kickoffTbc,
    STRONGEST_DAYS, STRONGEST_LIMIT, STRONGEST_REF_FLAG, MAGNET_WEIGHT, MAGNET_CAP, MAGNET_SHRINK,
    MAGNET_MIN_FIXTURES, MAGNET_LEAGUES, pCardFromLambda, pCardSeason, CARD_CHANCE_CAP, CARD_CONVERSION, SHRINK_MATCHES, recordVersion, olderRecordVersion, onPageBasis,
    HOME_FACTOR, AWAY_FACTOR,
    simLambdas, simPoissonPmf, simScoreGrid, simOutcomes, simFixture, simResultShare,
    SIM_MAX_GOALS, SIM_GOAL_LINES,
    shrinkRate, logit, invLogit, scaleOdds, contextProb,
    pCardsAtLeast, suspensionCycle, nextSuspension,
    brier, logLoss, reliability, glmProb,
    gammaln, expectedFouls, nbTailProb, cardProbFromFouls, recencyWeight, refCardFactor, REF_SEASON_K, lastSeasonRefs,
    leagueRate90, twoStageHazard, leagueHazard, sumNegBin,
    matchLegOptions, simLegOptions, accaAllocate, accaPrice,
    bookedForm, bookedFormHtml, foulForm, FORM_MIN, refSeason,
    statPack, packTeamForm, packLeagueAvg, statPackMarkdown, statPackDiscord, packKickoff,
    packAvgLine, packTitle, PACK_TOP, DISCORD_LIMIT, PACK_FOOTER, SITE,
    lineEntry, settleLine, lineSummary, LINE_STATUSES,
    cardClock, clockShare, inPlayChance, inPlayStates, inPlayFixture, CLOCK_MIN_CARDS,
    priceSteps,
    WATCH_LEAGUES, watchLeague, watchKeyFor, mergeWatch, watchedFor, refRateFor, refAlertText,
    isRegular, standouts,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = PLDCore;
  global.PLDCore = PLDCore;
})(typeof window !== 'undefined' ? window : globalThis);
