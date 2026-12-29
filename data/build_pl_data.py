#!/usr/bin/env python3
"""
Build the Bookings Desk Premier League dataset for 2026-27.

Inputs (harvested from ScoutingStats, logged in):
  pl_players.json     2025-26 Premier League players (league 8, season 25583)
  champ_promoted.json 2025-26 Championship players for the 3 promoted clubs
  pl_refs.json        PL referee card rates (build_refs.py, from the free
                      football-data.co.uk mirror at datasets/football-datasets)

Optional input (free FPL feed, no cookie — data/harvest_fpl_squads.py):
  promoted_squads.json  The promoted clubs' full 2026-27 squads with NO form.
                        The Championship feed only ever returned the handful of
                        players who cleared its minutes floor, which left three
                        clubs as six forwards and no defenders. These rows fill
                        the squad out and are flagged NEW, not EFL, because
                        they carry no rate at all.

Optional input (API-Football — data/harvest_apifootball.py --league PL):
  pl_af_players.json    The same 2025-26 Premier League season, from the other
                        feed. Read for ONE field: fouls won. ScoutingStats maps
                        fd90 <- fouls_drawn_p90 and returns it empty, so 456 of
                        the 456 PL rows shipped fw:null while the Championship
                        desk had the number for its own three clubs all along —
                        the call that carries it is already made daily for the
                        relegated three (see the data-refresh workflow).
                        FILL ONLY: it never overwrites a value, never adds a
                        player, and touches no other field. Booking risk is
                        yc_p90*2 + fouls_COMMITTED_p90, so nothing here can move
                        a published price — which is what keeps this separate
                        from the open question of whether pl_data.js should be
                        built on an API-Football basis at all.

Output: pl_data.js with PL_PLAYERS, CLUBS and REFS. index.html loads this file
directly via <script src="data/pl_data.js"> — there is no hand-copy step, so
regenerating this file is all a data refresh needs. Keep the const names stable.

pl_data.js is ALSO the cache of the last good harvest. The raw JSONs above are
gitignored (large, regenerable), so a refresh that cannot reach ScoutingStats
has no Premier League rows at all — and a build that took that literally would
rewrite the shipped file as an empty one and a bot would commit it. Instead any
source that is missing today is read back out of the file it produced last
time. That is what makes a partial refresh possible: the FPL squads leg below
needs no cookie and no key, so it can land on its own without the rest of the
pipeline being reachable.

2026-27 lineup: 17 continuing PL clubs (drop Burnley, West Ham, Wolves) plus
Coventry, Ipswich, Hull (promoted, flagged EFL as clubs; their players are EFL
where a Championship rate exists and NEW where none does).
Booking risk = yc_p90*2 + fouls_p90, the same metric as the WC desk.
"""

import json
import os
import re
import sys
from collections import Counter
from pathlib import Path

DATA = Path(__file__).resolve().parent
sys.path.insert(0, str(DATA))
import leagues  # noqa: E402

OUT = DATA / "pl_data.js"
LOW_MIN = 450
MIN_FLOOR = 180   # two full matches: the least the low-sample flag will vouch for
FULL_SEASON_MIN = 38 * 90   # the football one player can play in a 38-round season

# The API-Football harvest of the Premier League, written every run by the
# refresh workflow's "--league PL --out" step at the season scripts/
# form-season.mjs picks. It was read for fouls won only; it is now also the
# league's FORM source, for the reason below.
AF_FILL = "pl_af_players.json"

# The ScoutingStats export this desk was originally built on: league 8, season
# 25583, i.e. 2025-26. Preferred when it is present, because it is the basis
# every published Premier League number has been computed from to date and a
# silent change of basis is not something a refresh should do on its own.
#
# It is, however, no longer harvested. The workflow step is gated on a cookie
# and wrapped in continue-on-error, and it has been exiting in about a second;
# the build has been falling back to reading the form back out of the shipped
# pl_data.js on every run. So the Premier League form is a frozen copy of
# 2025-26 with no route to any other season, which is the fact that matters
# here: FORM_SEASON below could not be moved while this was the only source,
# because moving it would not move the form — it would only stop the guard
# complaining that the form had not moved.
SS_FORM = "pl_players.json"

# THE FORM SOURCE: API-Football only, by decision on 11 October 2026.
#
# ScoutingStats used to come first so that restoring the cookie restored the
# old basis exactly. The cookie expired (the harvest answered 403), the
# Premier League flipped to 2026-27 form the same day, and the owner chose to
# move the desk to API-Football for good rather than keep a basis that needs a
# browser session renewed by hand. A pl_players.json left on disk is now
# ignored: a file appearing must not silently change what every published
# number is computed from, in either direction.
#
# map_player() in harvest_apifootball.py already emits mk()'s shape — minutes,
# yellows, reds, fouls committed and drawn per 90, position, crest, photograph
# — and says so in its own docstring. Nothing is converted here and no extra
# call is made.
FORM_SOURCES = (AF_FILL,)

# The season the shipped FORM describes, in API-Football's vocabulary (a season
# named by its starting year, so 2025 is 2025-26). NOT the season being played:
# this desk is built for 2026-27 and prices it off the last completed season.
#
# This is the DECLARED season of the ScoutingStats export, which names seasons
# by an internal id that does not convert — so when that export is the form,
# this constant is the only thing that can say which season it is, and the
# fouls-won fill refuses a harvest stamped as any other.
#
# When the form comes from API-Football instead, the file stamps its own
# season and there is nothing left to declare: form_season() below returns what
# the form actually was rather than what this line asserts. That is what makes
# the transition safe. The old arrangement had one file supplying the form and
# another supplying fouls won, with no season in common to check — which is why
# a mismatch had to be asserted by hand, and why moving this line by hand while
# the form stayed frozen would have joined one season's fouls to another
# season's players and looked entirely correct doing it.
#
# AND IT IS NO LONGER MOVED BY HAND. The Premier League reaches round six in a
# few weeks and form_pl flips to 2026; on that morning this constant becomes a
# statement about a season the desk has stopped using, and the person who has
# to notice is the one person nobody has scheduled. Editing it TODAY does not
# help either — the league has played three rounds, its form is genuinely
# 2025-26, and a 2026 here would be wrong for three weeks and right by
# accident afterwards.
#
# So it moves itself. PL_FORM_SEASON is set by data-refresh.yml from the same
# expression that decides which season to HARVEST the form at, which is what
# data-refresh.yml already says out loud beside that step: "form_pl is the
# automatic form of exactly the quantity build_pl_data.FORM_SEASON names". The
# two were described as moving together and only one of them could move.
#
# The literal below is the answer for a developer machine running the build by
# hand with no workflow around it, and for that only. check-build-data.mjs
# asserts the workflow passes the variable and passes the SAME expression the
# harvest uses, because a build and a harvest that disagree about the season
# produce a page of entirely plausible numbers — see fill_fouls_won.
FORM_SEASON_DECLARED = "2025"
FORM_SEASON = (os.environ.get("PL_FORM_SEASON") or "").strip() or FORM_SEASON_DECLARED

# Which season the form ACTUALLY came from this run, set by build_players().
# None before then, and None for the whole run when the form was reused from
# the shipped file, since that is a copy of whatever basis last harvested.
_FORM_SEASON_USED = None


def form_season():
    """The season this build's form is in, measured where it can be measured.

    Falls back to FORM_SEASON — the season the workflow harvested the form at
    — which is the right answer for the ScoutingStats basis, whose export names
    seasons by an internal id that does not convert, and the only available one
    when the form was reused from the shipped file.
    """
    return _FORM_SEASON_USED or FORM_SEASON

# The share of players that must end up carrying a fouls-won number before
# the build will ship. This is what the fouls-won guard actually protects:
# not that any particular top-up matched, but that the column is not a page
# of dashes reading as "the source has none". Comfortably under the ~72%
# the primary source alone provides, and far above the ~0% a real outage
# would leave.
FW_MIN_COVERAGE = 0.5

DROP = {"Burnley", "West Ham United", "Wolverhampton Wanderers"}  # relegated

# The promoted three. Their form comes from the Championship feed, which is the
# only part of this pipeline with no Premier League fallback — so it is the
# only part that can go missing without anything else looking wrong.
PROMOTED = {"COV", "IPS", "HUL"}
# A club needs a squad, not a handful of names. Fifteen is the floor the CI
# guard already applies to the shipped file; applying it HERE means a bad
# harvest never reaches the file in the first place.
MIN_SQUAD = 15
# And a squad is not a squad without defenders. This is the check that would
# have caught the real hole: for a year the promoted clubs carried six
# forwards and nothing else, which no row count can see. A booking model
# without centre-backs and holding midfielders is missing exactly the players
# it exists to rate.
REQUIRED_POS = {"GK", "DF", "MF", "FW"}


# Reported in football order rather than alphabetical: "no GK, DF, MF" is the
# order a reader thinks in, and "no DF, GK, MF" reads like a sorting accident.
POS_ORDER = ["GK", "DF", "MF", "FW"]


def _n_players(n):
    return f"{n} player" + ("" if n == 1 else "s")


def coverage_problems(rows, clubs=None):
    """Every reason a set of clubs' data is not fit to ship, as plain
    sentences. Empty list means it is. Pure — takes rows, touches nothing.

    `clubs` defaults to the promoted three, which is the only set with no
    Premier League fallback and so the only one this file has to judge. The
    Championship desk passes its whole 24, because there every club is in that
    position: no higher-division feed sits behind any of them."""
    problems = []
    by_club = {}
    for r in rows:
        if not r:
            continue
        by_club.setdefault(r["c"], []).append(r)
    for short in sorted(PROMOTED if clubs is None else clubs):
        squad = by_club.get(short, [])
        if not squad:
            problems.append(f"{short}: no players at all")
            continue
        if len(squad) < MIN_SQUAD:
            problems.append(f"{short}: {_n_players(len(squad))}, need at least {MIN_SQUAD}")
        have = {r["p"] for r in squad}
        missing = [q for q in POS_ORDER if q in REQUIRED_POS and q not in have]
        if missing:
            problems.append(f"{short}: no {', '.join(missing)} in the squad")
    return problems
POS = {"Goalkeeper": "GK", "Defender": "DF", "Midfielder": "MF", "Attacker": "FW"}

SHORT = {
    "Arsenal": "ARS", "Aston Villa": "AVL", "AFC Bournemouth": "BOU", "Brentford": "BRE",
    "Brighton & Hove Albion": "BHA", "Chelsea": "CHE", "Crystal Palace": "CRY",
    "Everton": "EVE", "Fulham": "FUL", "Leeds United": "LEE", "Liverpool": "LIV",
    "Manchester City": "MCI", "Manchester United": "MUN", "Newcastle United": "NEW",
    "Nottingham Forest": "NFO", "Sunderland": "SUN", "Tottenham Hotspur": "TOT",
    "Coventry City": "COV", "Ipswich Town": "IPS", "Hull City": "HUL",
}


def num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def load_optional(name):
    """A source that may not have been harvested yet. Missing is not an error;
    a malformed file is."""
    if not (DATA / name).exists():
        return []
    return load(name)


def load(name):
    d = json.loads((DATA / name).read_text(encoding="utf-8"))
    return d["players"] if isinstance(d, dict) and "players" in d else d


def stamp(name):
    """(league, season) off a harvest file, or (None, None) if it carries none.

    Harvests written before the stamp existed are bare arrays. Absent is
    therefore "cannot tell", which is not the same as "wrong" — the caller
    reports it and carries on rather than refusing to build on a file that was
    perfectly good yesterday.
    """
    path = DATA / name
    if not path.exists():
        return None, None
    d = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(d, dict):
        return None, None
    return d.get("league"), d.get("season")


# --- reading the shipped file back in -------------------------------------
NAME_BY_SHORT = {v: k for k, v in SHORT.items()}
POS_NAME = {v: k for k, v in POS.items()}


def quote_keys(js):
    """Quote the unquoted object keys in a machine-written JS object literal.

    Tracks string state so a player named "Smith, jr: II" is left alone, and
    takes no allowlist of key names — build_club_splits.py patches caH/caA into
    the same file afterwards, and a fixed list would have gone stale silently
    the first time a field was added."""
    out, i, n, in_str = [], 0, len(js), False
    while i < n:
        ch = js[i]
        if in_str:
            out.append(ch)
            if ch == "\\" and i + 1 < n:
                out.append(js[i + 1])
                i += 2
                continue
            if ch == '"':
                in_str = False
            i += 1
            continue
        if ch == '"':
            in_str = True
            out.append(ch)
            i += 1
            continue
        m = re.match(r"[A-Za-z_][A-Za-z_0-9]*(?=:)", js[i:])
        if m and (not out or out[-1] in "{,"):
            out.append('"' + m.group(0) + '"')
            i += m.end()
            continue
        out.append(ch)
        i += 1
    return "".join(out)


def js_array(src, name, label=None):
    """Parse `const NAME = [...]` out of a generated dataset file.

    Safe here because main() writes it: JSON scalars, one object per line,
    trailing comma. This is not a JavaScript parser and must not be pointed at
    a hand-written file.

    `label` NAMES THE FILE IN THE ERROR. build_bookings.py reads the other two
    divisions' datasets through this to find a player's photograph, and without
    it a malformed laliga_data.js reported itself as pl_data.js — which is the
    kind of message that sends someone to read the wrong file."""
    m = re.search(r"^const " + name + r" = \[$(.*?)^\];$", src, re.S | re.M)
    if not m:
        raise SystemExit(f"ERROR: {label or OUT.name} has no `const {name} = [` "
                         "block, so it cannot serve as the previous harvest. It "
                         "was not written by this script.")
    body = quote_keys(m.group(1)).strip().rstrip(",")
    return json.loads("[" + body + "]")


def shipped_rows():
    """The last good harvest, in the SOURCE shape mk() consumes, grouped by
    basis. Round-trips exactly: mk() recomputes y and r from yc, min and f,
    which are all carried on the shipped row."""
    if not OUT.exists():
        return {}
    src = OUT.read_text(encoding="utf-8")
    imgs = {c["short"]: c.get("img") for c in js_array(src, "CLUBS")}
    out = {}
    for p in js_array(src, "PL_PLAYERS"):
        out.setdefault(p.get("b"), []).append({
            "team": NAME_BY_SHORT.get(p["c"]), "n": p["n"],
            "pos": POS_NAME.get(p.get("p"), p.get("p")),
            "min": p.get("min"), "yc": p.get("yc"), "rc": p.get("rc"),
            "fc90": p.get("f"), "fd90": p.get("fw"),
            # tid is not emitted, and nothing downstream reads it — the club
            # crest comes from img, which CLUBS does carry.
            "tid": None, "img": imgs.get(p["c"]),
        })
    return out


def source(name, basis, shipped, reused):
    """This run's harvest for one source, or the last one if it didn't run.

    Falling back is the difference between a partial refresh and a destroyed
    dataset: without a cookie there is no pl_players.json, and taking that at
    face value would ship an empty league. Every fallback is named on stdout so
    a refresh never quietly re-commits stale data while looking like it worked.
    """
    fresh = load_optional(name)
    if fresh:
        return fresh
    kept = shipped.get(basis, [])
    if kept:
        reused.append(f"{name} ({_n_players(len(kept))} kept from the previous build)")
    return kept


def pl_form(shipped, reused):
    """The Premier League form rows, from the first source that harvested.

    Records the season alongside them when the source stamps one, which is what
    lets fill_fouls_won check the join against the form it was actually given
    rather than against a line someone has to remember to edit.
    """
    global _FORM_SEASON_USED
    _FORM_SEASON_USED = None
    for name in FORM_SOURCES:
        fresh = load_optional(name)
        if not fresh:
            continue
        _, season = stamp(name)
        # Named on stdout every run, with the season read off the file.
        print(f"Premier League form: {name} (API-Football)"
              + (f", season {season}." if season else " (no season stamp)."))
        _FORM_SEASON_USED = season
        return fresh
    kept = shipped.get("PL", [])
    if kept:
        reused.append(f"{' / '.join(FORM_SOURCES)} "
                      f"({_n_players(len(kept))} kept from the previous build)")
    return kept


def build_players():
    shipped = shipped_rows()
    reused = []
    rows = []
    # PER SOURCE, not once for the build: each feed is a different season's
    # record and the floor is a share of the football in it. The Premier
    # League form flips to the season being played at round six; the
    # Championship rows behind the promoted clubs never do, because a promoted
    # club's prior-tier form is last season's by definition.
    form = pl_form(shipped, reused)
    form_floor = low_sample_floor(form)
    for p in form:
        if p.get("team") in DROP:
            continue
        rows.append(mk(p, "PL", low_min=form_floor))
    champ = source("champ_promoted.json", "EFL", shipped, reused)
    # ALWAYS THE FULL FLOOR: this source is last season's Championship by
    # definition (prior_eflc), a completed season. Measuring it off the rows
    # gave a different floor when the build fell back to the 74 shipped
    # promoted-club rows instead of the whole division, so a fallback quietly
    # re-flagged players nobody had touched (test_fpl_squads round trip).
    champ_floor = LOW_MIN
    for p in champ:
        rows.append(mk(p, "EFL", low_min=champ_floor))
    # The promoted clubs' remaining squad, from the free FPL feed, with no form
    # attached. Loaded AFTER champ_promoted so the de-duplication below keeps
    # the Championship rate wherever one exists: a real number must never be
    # overwritten by a blank one, and the order is the only thing enforcing
    # that.
    for p in source("promoted_squads.json", "NEW", shipped, reused):
        rows.append(mk(p, "NEW"))
    if reused:
        print("Reusing the previous build for sources that did not harvest:")
        for r in reused:
            print("  - " + r)
    # De-duplicate on (club, name): a harvest that repeats a player (the
    # promoted-club feeds have done this) must never fan out into the shipped
    # data — duplicate rows in a prediction product erode trust instantly.
    seen, deduped = set(), []
    for r in rows:
        if not r:
            continue
        key = (r["c"], r["n"])
        if key in seen:
            continue
        seen.add(key)
        deduped.append(r)
    deduped = reconcile_squads(deduped)
    # After the de-duplication, so a player is filled once and on the row that
    # actually ships, and after the basis labels are set, because a fill must
    # never look like a change of source: a row filled here is still a
    # ScoutingStats row that gained one field.
    fill_fouls_won(deduped)
    return deduped


def club_short_by_fpl_id(teams):
    """FPL team id -> this dataset's club code, and the clubs it could not map.

    FPL's own short_name is already this dataset's vocabulary, so that is tried
    first and the full name second. An unmapped club must be reported rather
    than skipped: silently dropping one reads as "that club has no squad",
    which is indistinguishable from a feed that genuinely omits it.
    """
    by_id, unmapped = {}, []
    names = {leagues.strip_accents(n).lower(): s for n, s in SHORT.items()}
    for t in teams or []:
        short = (t.get("short_name") or "").upper()
        if short in NAME_BY_SHORT:
            by_id[t.get("id")] = short
            continue
        key = leagues.strip_accents(t.get("name") or "").lower()
        hit = names.get(key) or next(
            (s for n, s in names.items() if key and n.startswith(key)), None)
        if hit:
            by_id[t.get("id")] = hit
        else:
            unmapped.append(f'{t.get("name")} ({short})')
    return by_id, unmapped


def reconcile_squads(rows, squads=None, transfers=None, *,
                     short_of=None, name_of=None, make=None, league="PL",
                     min_clubs=18, min_players=400):
    """Move, add and retire players so the squads are THIS season's.

    TWO SOURCES, IN ORDER. The FPL feed decides first, then the committed
    overlay of moves the feed has not caught up with (data/transfers.json)
    gets the last word. The order is not a preference, it is a correctness
    requirement: the overlay names players the feed still lists, so running it
    FIRST would delete a row that the feed pass then re-created as an arrival —
    the player would come back, on basis NEW, with his card rate thrown away.
    """
    rows = _reconcile_against_feed(rows, squads, short_of=short_of,
                                   name_of=name_of, make=make,
                                   min_clubs=min_clubs, min_players=min_players)
    return apply_transfers(rows, transfers, league=league)


def _reconcile_against_feed(rows, squads=None, *,
                            short_of=None, name_of=None, make=None,
                            min_clubs=18, min_players=400):
    """The FPL pass: who the free feed says is where.

    THE FAILURE THIS EXISTS FOR. The player-to-club mapping for the seventeen
    established clubs comes from the ScoutingStats harvest, which needs a
    browser cookie. When that stops working the build falls back to the
    previous one — correctly, because a partial refresh beats a destroyed
    dataset — and then every morning it reports success while the squads stand
    still. Measured against the FPL feed on 19 August 2026, three weeks into a
    transfer window: 40 players priced at a club they had left, 106 rows for
    players no longer in the division, 118 players in the league with no row.
    Nothing throws, and every one of those rows looks complete.

    So the FREE feed decides who is where. FPL's bootstrap is keyless, current,
    and already what this app trusts for fixtures and live cards, so agreeing
    with it is internal consistency rather than a new dependency.

    WHAT MOVES AND WHAT DOES NOT. A club is a fact about today and comes from
    the feed. A CARD RATE IS A PROPERTY OF THE PLAYER — how often he fouls, how
    often that becomes a booking — so it travels with him to his new club
    rather than being discarded as though he had just been born. A player the
    feed has and the dataset does not arrives on basis NEW with null rates, the
    same treatment the promoted clubs' squads already get: a dash, sorted below
    anyone with evidence, filling in as minutes accumulate. A player the feed
    does not have has left the division and his row goes.

    AMBIGUITY IS LEFT ALONE. Where a name answers to more than one player in
    the feed the shipped row is kept exactly as it is and counted, because
    moving a player to a club on a guess is the failure this is meant to
    prevent, not commit.

    Called with no squads, or with a feed too small to be this division, it
    returns `rows` untouched — the fallback that keeps a broken harvest from
    emptying the desk is the whole reason the staleness went unseen, and
    removing it here would trade a silent staleness for a silent deletion.
    """
    # THE THREE LOOKUPS THAT WERE PREMIER LEAGUE GLOBALS. The Championship and
    # La Liga need this same reconcile against their own rosters, and copying
    # it for each of them would be three implementations of "who plays for whom
    # now" — which is exactly the shape of duplication that has cost this
    # repository a season's data more than once. The PL's own maps are the
    # defaults, so its path is unchanged.
    short_of = short_of or SHORT.get
    name_of = name_of or NAME_BY_SHORT.get
    make = make or mk
    if squads is None:
        squads = load_optional("fpl_squads.json")
    if not squads:
        print("No fpl_squads.json — squads left exactly as the sources gave "
              "them. Transfers will NOT be reflected.")
        return rows

    feed = []
    for s in squads:
        short = s.get("c") or short_of(s.get("team"))
        toks = name_tokens(s.get("n"))
        if short and toks:
            feed.append({"c": short, "n": s.get("n"), "pos": s.get("pos"), "toks": toks,
                         "wtoks": tuple(name_tokens(s.get("w"))) if s.get("w") else None})

    # THE FLOOR IS THE CALLER'S, because 18 was a Premier League number. The
    # Championship has 24 clubs, so a fixed 18 would accept a roster missing
    # SIX of them and retire every player at all six — and absence in a roster
    # means "has left", which is the one reading that deletes people. Each desk
    # passes the division it expects.
    clubs = {f["c"] for f in feed}
    if len(clubs) < min_clubs or len(feed) < min_players:
        print(f"the roster holds {len(feed)} players across {len(clubs)} "
              f"clubs, against the {min_clubs} clubs and {min_players} players "
              "this division should have — squads left untouched rather than "
              "emptied.")
        return rows

    buckets = {}
    for f in feed:
        for t in set(f["toks"]):
            buckets.setdefault(t, []).append(f)
    # THE SHIRT NAME, as a last resort. FPL names a player in full and also by
    # the name on his shirt; a player known by a nickname his full name does
    # not contain ("Costinha" is João Pedro Loureiro da Costa) matched nothing
    # and was retired as having left the division, with three yellows and a
    # red on his record (owner's report, 20 December 2026). Used only when the
    # full name finds nobody, and only when the shirt name is EXACTLY the
    # row's name and belongs to ONE player in the whole feed, so a shirt name
    # like "Gabriel" or "Danilo" can never join the wrong man.
    shirts = {}
    for f in feed:
        if f.get("wtoks"):
            shirts.setdefault(f["wtoks"], []).append(f)

    moved, kept, retired, ambiguous = [], set(), [], []
    claims = {}   # id(row) -> the ONE feed player it answers to
    for r in rows:
        toks = name_tokens(r.get("n"))
        hits, seen_ids = [], set()
        for t in set(toks):
            for f in buckets.get(t, ()):
                if id(f) in seen_ids:
                    continue
                seen_ids.add(id(f))
                if same_tokens(toks, f["toks"]):
                    hits.append(f)
        if not hits:
            by_shirt = shirts.get(tuple(toks), [])
            if len(by_shirt) == 1:
                hits = by_shirt
        if not hits:
            retired.append(r)
            continue
        if len({h["c"] for h in hits}) > 1:
            ambiguous.append(r)
            kept.update(id(h) for h in hits)
            continue
        f = hits[0]
        if len(hits) == 1:
            claims[id(r)] = f
        kept.update(id(h) for h in hits)
        if f["c"] != r["c"]:
            moved.append((r["n"], r["c"], f["c"]))
            r["c"] = f["c"]
            # AND EVERY OTHER TRACE OF THE OLD CLUB. build_clubs names a club
            # from the _club of whichever of its players it sees first and
            # takes the badge from the first _img, so a row that changed `c`
            # and kept these renamed the club it arrived at: the first run of
            # this produced "MUN Aston Villa" and "LIV Aston Villa", and
            # build_club_splits refused to write against the wreckage. The club
            # identity must come from the code, and the crest from somebody who
            # was already there.
            r["_club"] = name_of(f["c"])
            r["_tid"] = None
            r["_img"] = None

    # By identity, not equality: two rows can compare equal (the same player
    # arriving from two sources) and dropping both would be a silent deletion.
    dropped = {id(r) for r in retired}
    out = [r for r in rows if id(r) not in dropped]
    arrivals = [f for f in feed if id(f) not in kept]
    for f in arrivals:
        row = make({"team": name_of(f["c"]), "n": f["n"], "pos": f["pos"],
                  "min": 0, "yc": None, "rc": None, "fc90": None, "fd90": None,
                  "tid": None, "img": None}, "NEW")
        if row:
            out.append(row)

    # A MOVE CAN COLLIDE WITH A ROW ALREADY AT THE DESTINATION. Taiwo Awoniyi
    # was in the dataset twice — a Premier League row at Nottingham Forest and,
    # because the promoted-club fill reads the same FPL feed, a formless row at
    # Coventry. They did not collide while they sat at different clubs, so the
    # de-duplication earlier in build_players let both through; moving the
    # first one put two Awoniyis in one squad. The row with EVIDENCE wins: a
    # card rate beats no rate, and more minutes beat fewer, because the whole
    # point of keeping the old row is the form on it.
    def evidence(r):
        return (r.get("y") is not None, r.get("f") is not None, num(r.get("min")) or 0)

    # AND THE SAME MAN SPELT TWO WAYS IS ALSO ONE PLAYER. The promoted clubs
    # carry both a Championship row ("F. Onyeka") and an FPL fill row ("Frank
    # Onyeka") for the same person, because the de-duplication above keys on
    # the exact name. That is why Coventry, Ipswich and Hull were shipping
    # squads of 55 to 58 against a real 25 to 30 — the risk table listed half
    # of each squad twice, at two different rates.
    #
    # Collapsed only where ONE SIDE IS AN ABBREVIATION, which is the shape
    # these duplicates take. Matching on the full join instead would merge
    # Arsenal's Gabriel with Arsenal's Gabriel Jesus: a one-token name is
    # covered by any name containing it, and they are two players.
    # THE INITIAL MUST STAND FOR THE FORENAME AND NOTHING ELSE. same_tokens is
    # a join rule and deliberately loose: it calls "B. Thomas" a match for
    # "Brandon Thomas-Asante", because an initial plus a token the longer name
    # contains is enough to JOIN on. Used to COLLAPSE rows it deleted a
    # footballer: Coventry's Thomas-Asante was folded into Bobby Thomas's row
    # on every build, so he never shipped, and Bobby Thomas shipped twice.
    # Collapsing needs more: the initial begins the other forename, the
    # SURNAMES (last tokens) are the same, and anything between is in the
    # longer name. "M. Cho" is still Mohamed-Ali Cho and "S. Egeli" is still
    # Sindre Walle Egeli.
    def abbreviated(ta, tb):
        def ini(a, b):
            return (len(a) >= 2 and len(b) >= 2 and len(a[0]) == 1 and len(b[0]) > 1
                    and b[0].startswith(a[0]) and a[-1] == b[-1]
                    and _covers(a[1:-1], b[1:-1]))
        return ini(ta, tb) or ini(tb, ta)

    # AND A DROPPED MIDDLE NAME. The form feed wrote "Caleb Marfo Yirenkyi"
    # and the FPL feed "Caleb Yirenkyi": no initial on either side, so the rule
    # above let both through and Coventry shipped him twice, once with three
    # yellows and once with none. Collapsed when BOTH names have a forename
    # and a surname, those two agree, and one name's tokens all sit inside the
    # other's. Gabriel and Gabriel Jesus stay two players: a one-token name
    # has no surname to agree on.
    def middle_dropped(ta, tb):
        return (len(ta) >= 2 and len(tb) >= 2 and len(ta) != len(tb)
                and ta[0] == tb[0] and ta[-1] == tb[-1]
                and (_covers(ta, tb) or _covers(tb, ta)))

    # AND A PLAYER KNOWN BY ONE NAME, OR BY HALF OF HIS. "Emersonn" and
    # "Emersonn Correia da Silva" share no surname, nor do "G. Simeone" and
    # "Giuliano Simeone Baldini", so both rules above let both rows through
    # even though the pass above had already joined them to one feed player.
    # A looser NAME rule would fold Gabriel into Gabriel Jesus, so this one
    # asks the feeds instead:
    #   - the same provider id, read off the photograph address, on names that
    #     agree (a photograph can be filled by initial and surname, so the id
    #     alone could be another man's face). Id 0 is a blank picture, and one
    #     worn anywhere on names that disagree is a placeholder; or
    #   - FPL's own entry: one row is its shirt name exactly, the other its
    #     full name exactly, neither row fits anybody else in the feed, nobody
    #     else in the division wears that name, and no two ids disagree.
    # Two rows the feed gives to two different players are never joined.
    wearers = {}
    for r in out:
        if provider_id(r.get("ph")):
            wearers.setdefault(provider_id(r["ph"]), []).append(name_tokens(r.get("n")))
    shared = {i for i, names in wearers.items()
              if any(not same_tokens(x, y) for x in names for y in names)}

    def same_record(a, z):
        ia, iz = provider_id(a.get("ph")), provider_id(z.get("ph"))
        ta, tz = name_tokens(a.get("n")), name_tokens(z.get("n"))
        f, fz = claims.get(id(a)), claims.get(id(z))
        if f is not None and fz is not None and f is not fz:
            return False
        if ia and iz and ia != iz:
            return False
        if ia and iz and ia not in shared and same_tokens(ta, tz):
            return True
        if f is None or fz is not f or not f.get("wtoks"):
            return False
        return (len(shirts[f["wtoks"]]) == 1
                and sorted((ta, tz)) == sorted((f["wtoks"], f["toks"])))

    same_man = []
    for r in out:
        i = next((i for i, k in enumerate(same_man)
                  if k["c"] == r["c"] and same_record(k, r)), None)
        if i is None:
            same_man.append(r)
            continue
        stays, goes = same_man[i], r
        if evidence(r) > evidence(stays):
            stays, goes = r, stays
        # HIS PHOTOGRAPH STAYS WITH HIM, unless it is only a placeholder.
        face = provider_id(goes.get("ph"))
        if not stays.get("ph") and face and face not in shared:
            stays["ph"] = goes["ph"]
        same_man[i] = stays
    if len(same_man) < len(out):
        print(f"    {len(out) - len(same_man)} row(s) for a player already "
              "listed under another form of his name collapsed")
    out = same_man

    best, canon = {}, {}
    for r in out:
        toks = name_tokens(r.get("n"))
        seen = canon.setdefault(r["c"], [])
        # UNIQUE OR NOTHING: a name that could be two of the players already
        # seen at this club joins neither.
        hits = [k for k in seen if k == toks or abbreviated(toks, k)
                or middle_dropped(toks, k)]
        key = hits[0] if len(hits) == 1 else None
        if key is None:
            key = toks
            seen.append(key)
        cell = (r["c"], key)
        if cell not in best or evidence(r) > evidence(best[cell]):
            best[cell] = r
    collapsed = len(out) - len(best)
    if collapsed:
        print(f"    {collapsed} duplicate row(s) collapsed after the moves, "
              "keeping the row with a rate on it")
    out = [r for r in out if any(r is v for v in best.values())]

    print(f"Squads reconciled against the FPL feed: {len(moved)} moved, "
          f"{len(arrivals)} joined, {len(retired)} left the division, "
          f"{len(ambiguous)} left alone as ambiguous "
          f"({len(rows)} rows in, {len(out)} out).")
    for n, a, b in sorted(moved)[:40]:
        print(f"    {n} {a} -> {b}")
    if len(moved) > 40:
        print(f"    ... and {len(moved) - 40} more")
    for r in ambiguous:
        print(f"    AMBIGUOUS, left at {r['c']}: {r['n']}")
    return out


def apply_transfers(rows, entries=None, league="PL"):
    """Moves the free feed has not caught up with yet.

    WHY THIS EXISTS, given that reconcile_squads already follows a live feed.
    FPL's bootstrap is current for most purposes and it is what decides squad
    membership — but it is not instant. A player can be gone from a club for
    days while the feed still lists him, and for those days the desk prices him
    at a club he has left. Cristian Romero was the case that prompted this: the
    22 August refresh ran cleanly against a 600-player feed, dropped the 43
    players the feed no longer had, and kept him at Tottenham, because as far
    as FPL was concerned he was still there.

    AND IT CANNOT BE A HAND EDIT. data/pl_data.js is rewritten by the refresh
    workflow three times a day, so a row deleted by hand is back within eight
    hours. That is the same reason data/appointments.json exists for referees,
    and this file is the same shape of answer: committed evidence, re-applied
    on every build.

    THE PRECEDENCE IS THE OPPOSITE WAY ROUND from appointments, on purpose.
    There the harvest runs three times a day and the overlay is a snapshot, so
    the harvest wins. Here the overlay is a person who has read the news and
    the feed is the one lagging, so the overlay wins — which makes it far more
    dangerous, and everything below is the containment:

      - it MOVES OR REMOVES an existing row and can never create one. An entry
        naming nobody is reported, not invented; a booking model that prices a
        player who does not exist is worse than one that is a week stale.
      - it matches on the same whole-name rule as the feed pass, UNIQUE OR
        NOTHING. Surname alone would price a fixture off a namesake.
      - it checks `from`. If the dataset already has the player somewhere else,
        the entry is stale or wrong and is reported rather than applied — this
        is what stops an old entry dragging a player back out of the club he
        has since joined.
      - it says when an entry has become REDUNDANT, so entries get deleted once
        the feed agrees instead of accumulating into a second, unreviewed
        source of truth.
    """
    if entries is None:
        entries = load_transfers()
    entries = [e for e in entries
               if str(e.get("league") or "PL").upper() == league.upper()]
    if not entries:
        return rows

    applied, redundant, disagreed, unmatched, ambiguous = [], [], [], [], []
    out = list(rows)
    for e in entries:
        toks = name_tokens(e.get("player"))
        if not toks:
            continue
        frm, to = e.get("from"), e.get("to")
        hits = [r for r in out if same_tokens(toks, name_tokens(r.get("n")))]

        if not hits:
            # Already gone, or never here. Either way there is nothing to do
            # and the entry has done its job or was never needed.
            redundant.append(f"{e['player']} — no row in the dataset")
            continue
        if len(hits) > 1:
            ambiguous.append(f"{e['player']} matches {len(hits)} rows "
                             f"({', '.join(sorted(r['c'] for r in hits))})")
            continue

        row = hits[0]
        if to and row["c"] == to:
            redundant.append(f"{e['player']} — the feed already has him at {to}")
            continue
        if frm and row["c"] != frm:
            disagreed.append(f"{e['player']}: the overlay says he left {frm}, "
                             f"the dataset has him at {row['c']}")
            continue

        if not to:
            out = [r for r in out if r is not row]
            applied.append(f"{e['player']} {row['c']} -> out of the division")
            continue

        # A move within the division. Same rule as the feed pass: the club
        # identity comes from the CODE and every trace of the old club goes,
        # or build_clubs names the destination after the club he left.
        clash = [r for r in out
                 if r is not row and r["c"] == to
                 and same_tokens(toks, name_tokens(r.get("n")))]
        if clash:
            disagreed.append(f"{e['player']}: {to} already has a row for him, "
                             "so the move would duplicate rather than move")
            continue
        applied.append(f"{e['player']} {row['c']} -> {to}")
        row["c"] = to
        row["_club"] = NAME_BY_SHORT.get(to)
        row["_tid"] = None
        row["_img"] = None

    if applied or disagreed or ambiguous or redundant:
        print(f"data/transfers.json: {len(applied)} applied, "
              f"{len(redundant)} redundant, {len(disagreed)} refused, "
              f"{len(ambiguous)} ambiguous.")
    for line in applied:
        print(f"    OVERLAY {line}")
    for line in redundant:
        print(f"    REDUNDANT — delete this entry: {line}")
    for line in disagreed:
        # Loud: an entry that no longer describes the dataset is the one that
        # will eventually move somebody to the wrong club.
        print(f"    REFUSED {line}")
    for line in ambiguous:
        print(f"    AMBIGUOUS, left alone: {line}")
    return out


def load_transfers():
    """The committed transfer overlay, or nothing."""
    path = DATA / "transfers.json"
    if not path.exists():
        return []
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        # Loud and empty, like the appointments overlay: a corrupt file must
        # not silently become "no transfers", which is a squad list quietly
        # reverting to whatever the feed last said.
        print(f"  WARNING: transfers.json could not be read ({exc}) — "
              "no overlay applied")
        return []
    return payload.get("transfers") or []


def low_sample_floor(rows, full=LOW_MIN):
    """The minutes below which a rate from THESE rows is a low sample.

    LOW_MIN is 450 — five matches of a 38-round season, about an eighth of the
    football one player can play in it. Read against the season BEING PLAYED
    it is not that quantity at all. Six rounds in, 450 minutes is 83% of every
    minute there has been, so all but a handful of ever-presents fail it and
    the desk flags the entire division "low sample".

    That is not hypothetical. La Liga crossed round 6 on 12 September 2026 and
    the form flipped to 2026-27 exactly as scripts/form-season.mjs intends.
    The rebuild was complete — 20 clubs, 642 players, check-laliga green — and
    eleven of the twenty clubs came out with not one player over 450 minutes.
    check-lineup-pricing stopped the commit with "LALIGA_PLAYERS carries 9
    clubs — a division has dropped out of the loop". Nothing had dropped out.
    The floor was measuring a completed season against a fortnight of one, and
    had it shipped, four fifths of the La Liga desk's candidates would have
    vanished behind a flag that means "we do not trust this number".

    So the floor is the same SHARE of whatever football the source contains,
    measured off the source rather than plumbed through from the workflow:
    Segunda rows from a completed season and La Liga rows from a live one
    arrive in the same build and need different answers, and only the rows
    know which is which. The busiest player is the yardstick because a
    division's ever-present is a stable maximum over several hundred rows, not
    a number any one harvest can move.

    Never below MIN_FLOOR, two full matches. It was one match, and the
    Premier League's first live-form build on 11 October 2026 showed why that
    is too few: a player booked once in his ninety-odd minutes came out at a
    card per 90 with no flag, and check-data stopped two such rows topping
    the division. One booking in one match is a coin landing heads, not a
    rate; two matches is the least football the flag should vouch for.
    """
    busiest = max((num(r.get("min")) or 0 for r in (rows or [])), default=0)
    return max(MIN_FLOOR, min(full, int(round(busiest * full / FULL_SEASON_MIN))))


def mk(p, basis, resolve=None, low_min=LOW_MIN):
    """One source row into a shipped player row.

    `resolve` maps a feed's club name to a short code; it defaults to this
    league's SHORT map. The Championship builder passes its own, so the risk
    formula, the per-90 conversions and the fouls-won key fallbacks are shared
    rather than reimplemented — the arithmetic here is the product.

    `low_min` is the low-sample floor for the season THIS source covers — see
    low_sample_floor. It defaults to the completed-season figure, which is the
    right answer for a roster feed carrying no minutes at all.
    """
    club = p.get("team")
    short = (resolve or SHORT.get)(club)
    if not short:
        return None
    mins = num(p.get("min")) or 0
    yc = num(p.get("yc"))
    rc = num(p.get("rc"))
    fc90 = num(p.get("fc90"))
    # Fouls won (fouls drawn) per 90. ScoutingStats key varies by export; try
    # the parallels of fc90 in order. Absent in older harvests -> stays null,
    # and the app hides the metric until a refresh populates it.
    fw90 = num(p.get("fd90"))
    if fw90 is None:
        fw90 = num(p.get("fw90"))
    if fw90 is None:
        fw90 = num(p.get("fouls_drawn_p90"))
    yc90 = round(yc / mins * 90, 3) if (yc is not None and mins > 0) else None
    risk = round((yc90 * 2) + fc90, 3) if (yc90 is not None and fc90 is not None) else None
    return {
        "c": short, "n": p.get("n"), "p": POS.get(p.get("pos"), p.get("pos") or ""),
        "min": int(mins), "yc": int(yc) if yc is not None else None,
        "rc": int(rc) if rc is not None else None,
        "y": yc90, "f": fc90, "fw": (round(fw90, 3) if fw90 is not None else None),
        "r": risk,
        "ls": (mins < low_min), "b": basis,
        # ph: the player's photograph. inj: injured/unavailable per the feed.
        # Both stay None when the source did not supply them, so a desk shows
        # a monogram and no flag rather than a broken image and a false "fit".
        "ph": p.get("photo") or None,
        "inj": (True if p.get("inj") is True else None),
        "_club": club, "_tid": p.get("tid"), "_img": p.get("img"),
        "_fouls": (fc90 * mins / 90) if (fc90 is not None) else 0,
    }


# strip_accents removes COMBINING marks — every Spanish, French and Portuguese
# diacritic, and Gyökeres's umlaut. It does not touch ø, æ, ß, ł or ð, which
# are distinct letters rather than a letter plus a mark and survive NFKD whole.
# So "Nørgaard" and "Norgaard" share no key at all, on either stage, and two
# feeds that disagree about one character drop the player silently: the
# matched-nothing guard only fires when the join finds NOBODY, and a handful of
# Scandinavians going missing among 456 matches is exactly the size of failure
# it cannot see. Both feeds happen to write "Nørgaard" today, which is luck
# rather than a property of either.
#
# Folded here rather than in leagues.strip_accents, which the club joins for
# three leagues depend on — a shared primitive is the wrong place to widen for
# one caller's benefit.
FOLD = {"ø": "o", "æ": "ae", "œ": "oe", "ß": "ss", "đ": "d", "ð": "d",
        "ł": "l", "þ": "th", "ŋ": "n", "ı": "i"}


def fold_letters(text):
    """The letters NFKD leaves alone, in their conventional Latin form."""
    for a, b in FOLD.items():
        text = text.replace(a, b).replace(a.upper(), b.upper())
    return text


def name_keys(name):
    """A player's name as join keys, longest-confidence first.

    The two feeds do not spell a player the same way. ScoutingStats writes him
    out ("Christian Nørgaard"); API-Football abbreviates the forename
    ("C. Nørgaard"). Accents survive in one and not always the other. So the
    full name is tried first and an initial-plus-surname key second — the same
    two-stage join build_refs.py already uses for officials, for the same
    reason.

    Returns (full, initial) or (None, None) for a name with no letters in it.
    """
    parts = name_tokens(name)
    if not parts:
        return None, None
    return " ".join(parts), parts[0][0] + " " + parts[-1]


def name_tokens(name):
    """The name as folded, accent-stripped, alphabetic tokens."""
    flat = fold_letters(leagues.strip_accents(name or "")).lower()
    return tuple("".join(ch if ch.isalpha() else " " for ch in flat).split())


def provider_id(photo):
    """API-Football's player id, which is the file name of his photograph.
    None for id 0, which is a blank face and nobody's."""
    m = re.search(r"api-sports\.io/football/players/0*(\d+)\.", photo or "")
    return m.group(1) if m and m.group(1) != "0" else None


def _covers(small, big):
    """Is every token of `small` present in `big`, an initial standing for a
    token it begins? A multiset, so a repeated token needs a repeat to match."""
    pool = list(big)
    for tok in small:
        hit = next((x for x in pool if x == tok), None)
        if hit is None and len(tok) == 1:
            hit = next((x for x in pool if x.startswith(tok)), None)
        if hit is None:
            return False
        pool.remove(hit)
    return True


def same_person(a, b):
    """One player written two ways.

    name_keys covers the two shapes the fouls-won join meets: a forename
    abbreviated, and an accent that did or did not survive. It does NOT cover
    the shape the FPL feed is full of, because FPL prints the whole legal name
    and the desks print the football one:

        David Raya              David Raya Martín
        Gabriel Martinelli      Gabriel Martinelli Silva
        Bruno Guimarães         Bruno Guimarães Rodriguez Moura

    On all three the initial-plus-surname key compares "raya" with "martin"
    and misses — the extra surname moves the last token. It also misses a feed
    that writes the family name first (Mitoma Kaoru against Kaoru Mitoma).

    So the middle stage is token coverage: one name's tokens all appear in the
    other's, order ignored, an initial allowed to stand for the token it
    begins. That absorbs an appended surname, an inserted middle name, a
    reversal, and "M. van Ewijk" against "Milan van Ewijk" in one rule.

    IT IS DELIBERATELY NOT A SIMILARITY SCORE. Every stage here is an exact
    statement about tokens, so two different players never "nearly" match:
    Eli Kroupi and Junior Kroupi share a surname and are not the same man, and
    Igor Jesus is not Igor Julio dos Santos de Paulo. Both are correctly
    refused. What this cannot do is decide between two men who really do match
    — the caller must treat more than one hit as unknown rather than picking,
    because attaching one player's record to another is silent and permanent.

    WHAT IT CANNOT DO is reconcile two transliterations of the same name —
    "Yegor Yarmolyuk" against "Yehor Yarmoliuk" shares no token with the
    other. That player reads as one departure and one arrival, which is wrong
    but visibly wrong, and the arrival prices at no rate rather than at
    somebody else's.
    """
    return same_tokens(name_tokens(a), name_tokens(b))


def same_tokens(ta, tb):
    """same_person, on names already tokenised. Callers comparing one name
    against hundreds tokenise once and use this."""
    if not ta or not tb:
        return False
    if ta == tb:
        return True
    if _covers(ta, tb) or _covers(tb, ta):
        return True
    # THE INITIAL-PLUS-SURNAME STAGE ONLY APPLIES TO AN ACTUAL ABBREVIATION.
    # Applied between two written-out forenames it is not a weak match, it is a
    # wrong one: "Brennan Johnson" and "Ben Johnson" are two Premier League
    # players, as are "Jay Dasilva" and "Josh Dasilva", and this rule called
    # each pair one man. That is the failure that attaches one player's
    # disciplinary record to another, so the stage is now reachable only when
    # one side really has been abbreviated to an initial — which is the case it
    # was written for ("C. Nørgaard", "M. van Ewijk").
    if len(ta[0]) > 1 and len(tb[0]) > 1:
        return False
    return ta[0][:1] == tb[0][:1] and ta[-1] == tb[-1]


def fill_photos(rows, roster, resolve=None, label="the roster"):
    """Give every faceless row a photograph from the season-less roster.

    WHY THIS EXISTS. A photograph is a fact about a PERSON, and until now every
    desk but the Premier League took it from the same season-scoped form
    harvest that supplies his rate. So the face lived or died with the form,
    and on 10 September 2026 the Championship lost all 445 of them in one
    refresh: data/eflc_data.js went from 575 faces in 763 rows to 126 in 761,
    and check-booked.mjs stopped the fixtures workflow because 15 of 85 booked
    players had a face.

    Measured on a runner that day, the feed was blameless: /players carries a
    photograph for 20 of 20 rows in the CURRENT season and the completed one
    alike, map_player keeps it for 20 of 20 and mk() keeps it for 20 of 20. The
    loss was ours, in the assembly below the mapping.

    /players/squads is the answer because it takes NO SEASON AT ALL, returns a
    photograph for 37 of 37, and the roster harvest already calls it once per
    club for membership. The face costs nothing extra and no form-season flip
    can empty it again.

    A FILL, NEVER AN OVERWRITE: a row that already has a face keeps it, and
    nothing else on the row is touched. Ambiguity is refused rather than
    guessed, by the same index the Premier League desk uses, because a wrong
    join here puts one man's face beside another man's card record.
    """
    if not roster:
        print(f"Photographs: {label} did not harvest, so faces come only from "
              "the form sources; a monogram is the fallback.")
        return 0
    exact, initial, _ = fouls_won_index(roster, resolve=resolve)
    filled = 0
    for r in rows:
        if r.get("ph"):
            continue
        full, ini = name_keys(r.get("n"))
        if full is None:
            continue
        rec = exact.get((r["c"], full)) or initial.get((r["c"], ini))
        if rec and rec.get("ph"):
            r["ph"] = rec["ph"]
            filled += 1
    have = sum(1 for r in rows if r.get("ph"))
    print(f"Photographs: filled {filled} from {label}; {have} of {len(rows)} "
          "rows carry a face.")
    return filled


def fouls_won_index(rows, resolve=None):
    """(club, name key) -> {"fw": fouls won, "ph": photograph}, from the
    API-Football squads.

    `resolve` maps a feed's club name to a short code and defaults to this
    league's map, exactly as mk() does. The other three desks pass their own so
    they can fill photographs from their own roster rather than reimplementing
    a join that already refuses ambiguity.

    TWO FIELDS OFF ONE JOIN. This read fd90 alone, and the photograph sitting
    in the same row went unread — so the Premier League shipped 74 faces out of
    606 while the join itself was matching 403 players, and every combined view
    drew a monogram for a player the desk could perfectly well picture. The
    Championship and La Liga are built entirely from this feed and carry ~80%
    photographs; the Premier League is built from FPL and only meets
    API-Football here.

    A ROW IS INDEXED IF IT CARRIES EITHER. Gating the photograph on a
    fouls-won number would have thrown away the faces of everyone the
    statistics feed has nothing on yet, which in August is most of a promoted
    club.

    Ambiguity is dropped rather than guessed. Two players at one club who share
    an initial and a surname collapse to the same second-stage key, and picking
    either would attach one man's fouls — or one man's FACE — to the other
    silently, so the key is removed and those players keep their dash and their
    monogram.

    THE CLASH TEST IS NOW PER PLAYER, not per value. It compared fouls-won
    numbers, so two different men who happened to share an initial, a surname
    and an fd90 did not count as a clash and one of them won the key. Harmless
    while the payload was that same number; not harmless at all once the payload
    is a photograph of somebody's face.
    """
    exact, initial, clash = {}, {}, set()
    seen = {}
    short_of = resolve or SHORT.get
    for r in rows or []:
        short = r.get("c") or short_of(r.get("team"))
        if not short:
            continue
        fw = num(r.get("fd90"))
        ph = r.get("photo") or None
        if fw is None and not ph:
            continue
        full, ini = name_keys(r.get("n"))
        if not full:
            continue
        rec = {"fw": fw, "ph": ph}
        exact[(short, full)] = rec
        key = (short, ini)
        if key in seen and seen[key] != full:
            clash.add(key)
        seen[key] = full
        initial[key] = rec
    for key in clash:
        initial.pop(key, None)
    return exact, initial, len(clash)


def fill_fouls_won(rows):
    """Fill fw from the API-Football harvest, where and only where it is null.

    A fill, not a merge: an existing number always wins, no row is created, and
    no other field is read. The failure this guards against is the one a join
    makes silently — matching almost nothing and looking exactly like a feed
    that simply had no data. So the match rate is printed every run, and a join
    that had gaps to fill and closed none of them stops the build instead of
    shipping a league of dashes that reads as "the source has no fouls".
    """
    src = load_optional(AF_FILL)
    gaps = [r for r in rows if r.get("fw") is None]
    if not src:
        if gaps:
            print(f"Fouls won: {AF_FILL} not harvested, so the dash stays on "
                  f"{_n_players(len(gaps))}.")
        return 0

    # Which season, and whose. Both would produce a page of entirely plausible
    # numbers if they were wrong, which is the only reason this is checked at
    # all: last season's fouls on this season's players is not a visible error.
    af_league, af_season = stamp(AF_FILL)
    want = form_season()
    if af_season is None:
        print(f"Fouls won: {AF_FILL} carries no season stamp (harvested before "
              f"they existed), so it is being taken as {want}. The next "
              "refresh stamps it.")
    elif af_season != want or (af_league or "PL") != "PL":
        sys.exit(
            f"ERROR: {AF_FILL} holds {af_league or '?'} season {af_season}, but "
            f"this build's form is PL season {want}.\n"
            "Filling from it would put one season's fouls won on another "
            "season's players, and every number would look right.\n\n"
            # THE REMEDY IS NOT "move FORM_SEASON", which is what this said
            # before and which would have been wrong every time it was
            # followed. The form was a frozen ScoutingStats export; moving the
            # line would not have moved the form, it would only have silenced
            # the one check standing between a stale basis and this season's
            # fouls. The form source is the thing that has to move.
            f"The form came from {SS_FORM}, which names seasons by an internal "
            f"id and is pinned to 2025-26. Either re-harvest to match it:\n"
            f"    API_FOOTBALL_SEASON={want} python3 "
            f"data/harvest_apifootball.py --league PL --out {AF_FILL}\n"
            f"or let {AF_FILL} be the form as well as the fill, which is what "
            f"happens on its own as soon as {SS_FORM} stops arriving.")

    exact, initial, clashes = fouls_won_index(src)

    def hit(row):
        full, ini = name_keys(row["n"])
        if full is None:
            return None, None
        if (row["c"], full) in exact:
            return exact[(row["c"], full)], "exact"
        if (row["c"], ini) in initial:
            return initial[(row["c"], ini)], "initial"
        return None, None

    # THE PHOTOGRAPH, FIRST, AND OVER EVERY ROW.
    #
    # Above the fouls-won early returns on purpose, because the two fields are
    # independent and the returns below are about fouls:
    #
    #   "every row already carries one"  — a fully covered fouls column says
    #       nothing about faces, and skipping the photographs there was a real
    #       bug in the first version of this change, caught by its own test.
    #   "not one carries a fouls number" — a season rollover hands back squads
    #       without statistics. Those squads still have photographs, and that
    #       is exactly when the desk most wants them.
    #
    # `gaps` is the rows missing a fouls-won NUMBER, which has nothing to do
    # with which rows are missing a face: in the Premier League set 337 rows had
    # the number and no face. Walking the gaps would have carried the join's
    # reach across only by coincidence.
    #
    # Still a FILL: an existing photograph always wins and nothing else on the
    # row is touched.
    faces = 0
    for r in rows:
        if r.get("ph"):
            continue
        rec, _ = hit(r)
        if rec and rec["ph"]:
            r["ph"] = rec["ph"]
            faces += 1
    have = sum(1 for r in rows if r.get("ph"))
    if faces or have < len(rows):
        print(f"Photographs: filled {faces}, {have} of {len(rows)} rows now "
              "carry a face; the rest draw a monogram.")

    if not gaps:
        print(f"Fouls won: every row already carries one; {AF_FILL} not needed.")
        return 0

    # AN EMPTY FEED AND A BROKEN JOIN ARE NOT THE SAME FAILURE, and the refusal
    # below used to treat them as one.
    #
    # The comment above says they are indistinguishable in the shipped file, and
    # that is true — but they are perfectly distinguishable HERE, in the source:
    # count the rows that actually carry a fouls-won number. None at all is an
    # upstream that returned squads without statistics, which is what happens
    # when API-Football rolls a season over. Rows that carry numbers plus a join
    # that matches nothing is a broken key, which is the thing worth stopping
    # for.
    #
    # Conflating them cost a whole day of refreshes. The 10 August run died
    # here, so referees, fixtures, injuries and every other desk stayed frozen
    # on 6 August data four days before the Championship opened — over one
    # supplementary column. Worse, the error names three source rows whatever
    # the cause, so the message read as "the names do not match" and sent the
    # next reader into name_keys() when nothing was wrong with it.
    carrying = sum(1 for r in src if num(r.get("fd90")) is not None)
    if not carrying:
        print(f"::warning::Fouls won: {AF_FILL} holds {len(src)} rows and not "
              "one of them carries a fouls-won number — the feed returned "
              "squads without statistics, which is what a season rollover "
              f"looks like. {_n_players(len(gaps))} keep the value from the "
              "previous build rather than the refresh stopping here.")
        return 0

    by_exact = by_initial = 0
    for r in gaps:
        rec, how = hit(r)
        if rec is None or rec["fw"] is None:
            continue
        r["fw"] = rec["fw"]
        if how == "exact":
            by_exact += 1
        else:
            by_initial += 1

    filled = by_exact + by_initial
    if not filled:
        # WHAT THE GUARD IS ACTUALLY FOR, restated because the original test
        # was a proxy that stopped tracking it.
        #
        # The fear is shipping a league of DASHES that reads as "the source has
        # no fouls won" — indistinguishable, in the file, from a source that
        # genuinely had none. That is a fact about the SHIPPED COVERAGE, and the
        # test was "did this top-up match anything", which is a different
        # question and answers the first one only while the two move together.
        #
        # They stopped moving together the day the promoted clubs arrived. This
        # is a FILL: it touches only rows the primary source left null, and by
        # August those rows are precisely the players last season's Premier
        # League cannot describe — 120 of the 186 gaps are Coventry, Hull and
        # Ipswich, who spent it in the Championship. A source that cannot reach
        # them matching none of them is arithmetic, not a broken join, and it
        # took every desk down for a day over a column that was 72% populated.
        #
        # So the refusal now asks the real question: would this build ship
        # without meaningful fouls-won coverage? If the primary source is
        # working, no, and the fill is supplementary. If it is not, that is the
        # league of dashes and it still stops.
        reachable = {SHORT.get(r.get("team")) for r in src}
        reachable.discard(None)
        stranded = sum(1 for r in gaps if r["c"] not in reachable)
        have = sum(1 for r in rows if r.get("fw") is not None)
        coverage = have / len(rows) if rows else 0.0
        why = (f"{AF_FILL} holds {len(src)} rows, {carrying} of them carrying a "
               f"fouls-won number, and {len(gaps)} players want one — but the "
               f"join matched none of them.\n"
               f"  {stranded} of those {len(gaps)} play for a club the source "
               "does not cover at all, so no key could ever reach them.\n"
               "  a source row WITH a number: "
               + ", ".join([str(r.get("n")) for r in src
                            if num(r.get("fd90")) is not None][:3])
               + "\n  a player wanting one: "
               + ", ".join(r["n"] for r in gaps[:3]))
        if coverage >= FW_MIN_COVERAGE:
            print(f"::warning::Fouls won: {why}\n  Shipping anyway: "
                  f"{have} of {len(rows)} players ({coverage:.0%}) carry a "
                  "fouls-won number from the primary source, so this is a "
                  "top-up that reached nobody, not a league of dashes.")
            return 0
        sys.exit(
            f"ERROR: {why}\n\nAnd only {have} of {len(rows)} players "
            f"({coverage:.0%}) carry a fouls-won number at all, which is under "
            f"the {FW_MIN_COVERAGE:.0%} floor — this would ship a column of "
            "dashes that reads as 'the source has none'.")
    print(f"Fouls won: filled {filled} of {len(gaps)} missing "
          f"({by_exact} on full name, {by_initial} on initial + surname)"
          + (f"; {clashes} ambiguous key(s) left alone" if clashes else ""))
    return filled


def club_basis(bases):
    """A club's basis describes its TEAM aggregate, not its players.

    A promoted club now carries two kinds of row: the few with real
    Championship form (EFL) and the rest with none yet (NEW). Both produce the
    same team aggregate — none — so the club label's job is only to say "not on
    Premier League data", which EFL already means everywhere in the app. The
    EFL/NEW distinction lives where it changes what a reader should believe:
    on the player row.

    Derived from the whole squad rather than read off whichever row happened to
    load first, so the label cannot flip when a harvest changes order.

    A NEW ROW DOES NOT DISQUALIFY AN ESTABLISHED CLUB. Before the squads were
    reconciled against the FPL feed, NEW appeared only at promoted clubs, so
    "anything other than all-PL means EFL" and "this club has no Premier League
    data" were the same statement. They stopped being the same the moment a
    signing could land at any of the twenty: one arrival with no form flipped
    Manchester City to EFL, which blanks the team aggregate, the home/away
    splits and the club-level inputs the model prices with — the whole desk,
    over one transfer. A club with twenty-seven Premier League-rated players
    and two newcomers plainly IS on Premier League data. A promoted club, whose
    rows are all EFL and NEW, plainly is not.

    AND A SIGNING FROM THE CHAMPIONSHIP DOES NOT DEMOTE ONE EITHER. The first
    version of the rule above was still a set test, so one EFL row was enough:
    Crystal Palace signed Romain Esse from Coventry and Liverpool signed Lewis
    Koumas from Hull, and both clubs lost their team aggregate over a single
    player. Meanwhile Coventry gained a Premier League row when Awoniyi joined,
    which a "has any PL row" rule would have let claim an aggregate it has no
    season behind.

    So the question is proportional, and it is asked only of the rows that
    carry form at all: is this club's form PREDOMINANTLY Premier League form?
    A squad of thirty-three with one Championship row is; a promoted club with
    one Premier League signing among twenty-five Championship rows is not.
    NEW rows carry no form and cannot answer either way, so they do not vote."""
    counts = Counter(bases)
    pl, efl = counts.get("PL", 0), counts.get("EFL", 0)
    return "PL" if pl and pl >= efl else "EFL"


def club_games(season=None):
    """Matches each club has finished in the FORM season, or None.

    None means the form is a completed season, so every club played 38. Once
    the Premier League flips to the season being played (round six), the form
    is a few weeks of football and dividing a club's yellows by 38 shrank every
    club's cards-against rate about six-fold: Arsenal came out at 0.21 a game
    in the first live-form build on 11 October 2026. Counted off the committed
    fixture file, finished matches only."""
    season = str(season or form_season())
    path = DATA / "pl_fixtures.js"
    if not path.exists():
        return None
    try:
        fx = js_array(path.read_text(encoding="utf-8"), "PL_FIXTURES", label=path.name)
    except SystemExit:
        return None
    dates = sorted(f["d"] for f in fx if f.get("d"))
    if not dates or dates[0][:4] != season:
        return None
    games = Counter()
    for f in fx:
        if f.get("st") == "FT":
            games[f["h"]] += 1
            games[f["a"]] += 1
    return games


# Below this many counted matches a fouls-a-game average is noise. Six is also
# the round at which the player form flips to the season being played.
MIN_FOUL_MATCHES = 6


def club_fouls_pg(stem, folder=None):
    """{short: fouls a game this season} for one desk, off its match records.

    For the Championship, La Liga and Serie A. They summed their players' fouls
    and divided by a full season, 46 or 38, which was right while the form was
    a completed season. Once it became the season being played, half a season
    over a full one halved the column on all three desks. The player rows are
    also the wrong thing to add up: they follow a player to his new club, and
    at a promoted club they hold last season's fouls.

    So count what each side committed in each finished match, from the fixture
    file and the match stats this repository already ships. Both halves of the
    division come from the same matches, so a match with no count yet, or one
    left over from another season, cannot skew it. A club with too few counted
    matches is absent, and a missing or unreadable file gives {}: that costs
    the column, not the build."""
    folder = Path(folder or DATA)
    const = stem.upper()
    fx_path, st_path = folder / f"{stem}_fixtures.js", folder / f"{stem}_fxstats.js"
    try:
        fixtures = js_array(fx_path.read_text(encoding="utf-8"), f"{const}_FIXTURES",
                            label=fx_path.name)
        text, mark = st_path.read_text(encoding="utf-8"), f"const {const}_FXSTATS = "
        stats, _ = json.JSONDecoder().raw_decode(text, text.index(mark) + len(mark))
        total, played = Counter(), Counter()
        for f in fixtures:
            if f.get("st") != "FT":
                continue
            sides = stats.get(str(f["id"])) or {}
            for club in (f["h"], f["a"]):
                n = (sides.get(club) or {}).get("fouls")
                if n is not None:
                    total[club] += n
                    played[club] += 1
    except (OSError, ValueError, SystemExit, AttributeError, KeyError, TypeError) as e:
        print(f"WARNING: no club fouls a game for {const}: {e!r}")
        return {}
    return {c: round(total[c] / n, 1) for c, n in played.items() if n >= MIN_FOUL_MATCHES}


def build_clubs(players, games=None):
    by = {}
    for p in players:
        c = p["c"]
        d = by.setdefault(c, {"short": c, "name": p["_club"], "tid": p["_tid"],
                              "img": None, "bases": [], "yc": 0, "fouls": 0.0,
                              "players": 0})
        # First NON-NULL crest, not the first player's. Squads are a mix of
        # sources and only some carry a badge — the FPL fill-in rows carry
        # none — so keying off whichever row sorted first would blank a club
        # whose first row happened to be a fill-in.
        if d["img"] is None and p["_img"]:
            d["img"] = p["_img"]
        d["bases"].append(p["b"])
        # Premier League rows only. A promoted club on PL basis after the flip
        # still carries Championship rows for players yet to play, and their
        # yellows are a 46-game season's — not this club's games so far.
        if p["b"] == "PL":
            d["yc"] += (p["yc"] or 0)
            d["fouls"] += p["_fouls"]
        d["players"] += 1
    for d in by.values():
        d["basis"] = club_basis(d["bases"])
    clubs = []
    for c, d in by.items():
        played = 38 if games is None else games.get(c, 0)
        if d["basis"] == "PL" and played:
            # PL minutes are league-only, so team per-game rates are reliable.
            # Per game PLAYED in the form season, not per 38 (club_games).
            ca = round(d["yc"] / played, 2)
            fm = round(d["fouls"] / played, 1)
        else:
            # Championship minutes include cup games, so the team per-game
            # aggregate is not comparable; a NEW club has no minutes at all.
            # Omit rather than ship a wrong number.
            ca = None
            fm = None
        clubs.append({"short": c, "name": d["name"], "img": d["img"], "basis": d["basis"],
                      "ca": ca, "fm": fm, "squad": d["players"]})
    clubs.sort(key=lambda x: (x["ca"] is None, -(x["ca"] or 0)))
    return clubs


# The reverse of the abbreviated names main() emits for REFS.
REF_FIELD = {"n": "name", "region": "region", "matches": "matches", "ypg": "ypg",
             "red": "red_pg", "pen": "pen_pg", "fpg": "fouls_pg", "cpf": "cards_per_foul"}


def last_season_refs(rows):
    """LAST SEASON'S VIEW of REFS rows that scripts/ref-season.mjs switched to
    this season: the l* columns back in the ordinary fields, borrowing
    restored, officials new this season dropped. Untouched rows come back as
    they were. The twin of PLDCore.lastSeasonRefs, for every Python reader of
    a shipped REFS block, so a rebuild never mistakes this season's figures
    for last season's and writes them back as if they were."""
    out = []
    for r in rows or []:
        if "lmatches" not in r:
            out.append(r)
            continue
        if r.get("lmatches") is None:
            continue
        o = {k: v for k, v in r.items()
             if k not in ("sy", "sl", "lmatches", "lypg", "lred", "lfpg", "lcpf", "lborrowed", "borrowed")}
        o.update(matches=r["lmatches"], ypg=r.get("lypg"), red=r.get("lred"),
                 fpg=r.get("lfpg"), cpf=r.get("lcpf"))
        if r.get("lborrowed"):
            o["borrowed"] = r["lborrowed"]
        out.append(o)
    return out


def shipped_refs():
    if not OUT.exists():
        return []
    return [{REF_FIELD[k]: v for k, v in r.items() if k in REF_FIELD}
            for r in last_season_refs(js_array(OUT.read_text(encoding="utf-8"), "REFS"))]


def build_refs():
    """Referees, with the same previous-build fallback as the players.

    In the refresh workflow build_refs.py always runs first, so pl_refs.json is
    always there — but it is gitignored like every other raw harvest, and a
    build that crashed on its absence could not be run standalone at all. It
    also means a rebuild triggered for the players' sake cannot destroy the
    referee table as a side effect."""
    path = DATA / "pl_refs.json"
    if path.exists():
        refs = list(json.loads(path.read_text(encoding="utf-8"))["refs"])
    else:
        refs = shipped_refs()
        if refs:
            print(f"Reusing the previous build for pl_refs.json ({len(refs)} referees kept).")
    refs.sort(key=lambda r: -(r.get("ypg") or 0))
    return refs


def _league():
    """The Premier League's registry entry. Imported lazily inside a function
    because leagues.py has no dependency on this module and should not gain
    one — the registry is the lower layer."""
    import leagues
    return leagues.get("PL")


def jsval(x):
    if x is None:
        return "null"
    if isinstance(x, bool):
        return "true" if x else "false"
    if isinstance(x, str):
        return json.dumps(x, ensure_ascii=False)
    return str(x)


def player_row(p):
    """One shipped player as the text that goes in the file.

    A FUNCTION, not an inline join, so a test can call the real emitter rather
    than reimplement it. That distinction is not academic: ph and inj were
    added to mk() and left out of the writer's key list, the refresh ran green,
    and pl_data.js came out byte-identical with no photographs in it. A test
    that rebuilds the row itself passes happily through exactly that.

    ph/inj are emitted only when present, so a source that never carried them
    adds nothing rather than a column of nulls — the desks already read a
    missing field as "no photo, nothing known".
    """
    parts = [
        f'c:{jsval(p["c"])}', f'n:{jsval(p["n"])}', f'p:{jsval(p["p"])}',
        f'min:{p["min"]}', f'yc:{jsval(p["yc"])}', f'rc:{jsval(p["rc"])}',
        f'y:{jsval(p["y"])}', f'f:{jsval(p["f"])}', f'fw:{jsval(p["fw"])}',
        f'r:{jsval(p["r"])}', f'ls:{jsval(p["ls"])}', f'b:{jsval(p["b"])}',
    ]
    if p.get("ph"):
        parts.append(f'ph:{jsval(p["ph"])}')
    if p.get("inj"):
        parts.append('inj:true')
    return "{" + ",".join(parts) + "}"


def main():
    players = build_players()
    problems = coverage_problems(players)
    if problems:
        sys.exit(
            "ERROR: the promoted-club (Championship) data is incomplete, so "
            "pl_data.js was NOT rewritten:\n  - "
            + "\n  - ".join(problems)
            + "\n\nThe Championship harvest only ever returns the players who cleared "
              "its minutes floor, so it cannot fill a squad on its own and nothing "
              "downstream can reconstruct a missing centre-back. Run\n"
              "    python3 data/harvest_fpl_squads.py\n"
              "which takes the squads from the free FPL feed with no cookie and no "
              "key, and writes promoted_squads.json. Those rows carry no form by "
              "design — they fill in as Premier League minutes accumulate."
        )
    clubs = build_clubs(players, club_games())
    refs = build_refs()

    lines = ["// Auto-generated by build_pl_data.py. ScoutingStats 2025-26 form.",
             "// 2026-27 Premier League. Promoted clubs flagged EFL (Championship basis);",
             "// their players without a Championship rate are flagged NEW, rates null.",
             # The league's suspension rule, from data/leagues.py — shipped so the
             # page computes with it instead of hardcoding thresholds. The
             # Premier League's gates (19, 32) differ from the Championship's
             # (19, 37) because the seasons are different lengths, and that is
             # exactly the kind of constant that rots when it is written twice.
             "const SUSPENSION = " + json.dumps(_league().suspension_scheme) + ";",
             "const CLUBS = ["]
    for c in clubs:
        lines.append("  {" + ",".join([
            f'short:{jsval(c["short"])}', f'name:{jsval(c["name"])}', f'img:{jsval(c["img"])}',
            f'basis:{jsval(c["basis"])}', f'ca:{jsval(c["ca"])}', f'fm:{jsval(c["fm"])}',
            f'squad:{c["squad"]}',
        ]) + "},")
    lines.append("];")
    lines.append("const PL_PLAYERS = [")
    pout = sorted(players, key=lambda x: (x["c"], x["r"] is None, -(x["r"] or 0), x["n"] or ""))
    for p in pout:
        lines.append("  " + player_row(p) + ",")
    lines.append("];")
    lines.append("const REFS = [")
    for r in refs:
        lines.append("  {" + ",".join([
            f'n:{jsval(r["name"])}', f'region:{jsval(r.get("region") or "")}',
            f'matches:{jsval(r.get("matches"))}', f'ypg:{jsval(r.get("ypg"))}',
            f'red:{jsval(r.get("red_pg"))}', f'pen:{jsval(r.get("pen_pg"))}',
            f'fpg:{jsval(r.get("fouls_pg"))}', f'cpf:{jsval(r.get("cards_per_foul"))}',
        ]) + "},")
    lines.append("];")
    OUT.write_text("\n".join(lines), encoding="utf-8")

    # report
    print(f"players: {len(players)}  clubs: {len(clubs)}  refs: {len(refs)}")
    print(f"size: {OUT.stat().st_size/1024:.1f} KB")
    print("club cards-against per game (tier basis):")
    for c in clubs:
        ca = "  -" if c["ca"] is None else f"{c['ca']:>4}"
        fm = "   -" if c["fm"] is None else f"{c['fm']:>5}"
        print(f"   {ca}  {fm} fm  {c['short']} {c['name']} ({c['basis']}, {c['squad']} players)")


if __name__ == "__main__":
    main()
