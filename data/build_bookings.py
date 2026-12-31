#!/usr/bin/env python3
"""The bookings ledger — who has been booked, and in which rounds.

    python3 data/harvest_apifootball.py --player-matches --league LL \\
        --season 2026 --out ll_player_matches_2627.json \\
        --only-new laliga_bookings.json
    python3 data/build_bookings.py --league LL \\
        --from ll_player_matches_2627.json

WHY A LEDGER AND NOT A TABLE OF PLAYER-MATCHES. The page needs two things: how
many cards a player has this season, and how many he has in the last five
rounds. Both are answerable from the ROUNDS HE WAS BOOKED IN and nothing else,
so that is all this stores — one row per booked player, a list of round
numbers. The per-player-per-match harvest it is built from is 10,000 rows a
season and would be a third of a megabyte in the repository by May; this is a
few hundred rows and stays small, because a player who has never been booked
does not appear at all.

IT IS APPEND-SAFE, AND THAT MATTERS MORE THAN IT LOOKS. The harvest is
incremental — `--only-new` skips fixtures already recorded — so a run
ordinarily carries only the newest round. Rebuilding the ledger from that
alone would silently throw away every earlier round, and the page would look
right: a leaderboard with plausible names and small numbers. So a run MERGES
into the shipped ledger, and the fixtures already recorded are what tells the
harvest what it may skip. The two halves are the same list.

ROUNDS, NOT DATES. "The last five games" is per LEAGUE, and a league plays a
round at a time; using dates would make a Friday-night fixture and the
following Monday's part of different windows depending on when the page was
opened. `rounds` is the highest round the ledger has seen. It is NOT where the
window ends: a match of round 23 can be brought forward to round 14's week. The
page works out which rounds the league has really played from its fixtures
(roundsPlayed in assets/core.js).

APPEARANCES, FOR "BOOKED IN X OF LAST 5". A card count alone cannot say
how often a player is booked when he plays: two cards in five appearances and
two in five rounds he mostly sat out read the same. So the ledger also keeps,
for every player who got on the pitch, the rounds of his last five
appearances (`apps`). Five, not the season: that is all the badge asks, and
it keeps the file a few kilobytes rather than a few hundred. Rounds are a set,
so a re-walked fixture adds nothing it has not already added. LAST BY DATE, not
by round number, or a match brought forward would count as his latest for weeks
(play_dates). `from` is the date of the oldest one kept, once any is dropped.

THE BADGE IS JOINED HERE, like the faces. `form` maps each squad player, as
the desk's own dataset spells him, to his last appearances most recent first:
"1" booked, "0" not. The page reads that string and does no name matching of
its own. It is rebuilt from `apps` and `rds` every run.

A SECOND YELLOW IS ONE DISMISSAL, NOT TWO CARDS — the same convention the
match record uses (see scripts/accas.mjs outcomeTotals). API-Football reports
it on the player line as yc=2, rc=1 for that match; counting the yellows and
the red would give that player three cards for one sending-off. The ledger
therefore records, per round, the number of CARDS SHOWN with a second yellow
counted once: a straight red alone is one, a booking is one, a booking
followed by a second yellow is two.
"""

import argparse
import datetime as dt
import json
import sys
from pathlib import Path

DATA = Path(__file__).resolve().parent
sys.path.insert(0, str(DATA))

import build_pl_data as P  # noqa: E402
import leagues  # noqa: E402

OUT_FOR = {
    "PL": ("pl_bookings.js", "PL_BOOKINGS"),
    "EFLC": ("eflc_bookings.js", "EFLC_BOOKINGS"),
    "LL": ("laliga_bookings.js", "LALIGA_BOOKINGS"),
    "SA": ("seriea_bookings.js", "SERIEA_BOOKINGS"),
}

# The shipped dataset each ledger borrows its faces from. Same division, same
# club codes, and — the whole reason the join happens HERE — a name written the
# other feed's way. See attach_photos.
DATA_FOR = {
    "PL": ("pl_data.js", "PL_PLAYERS"),
    "EFLC": ("eflc_data.js", "EFLC_PLAYERS"),
    "LL": ("laliga_data.js", "LALIGA_PLAYERS"),
    "SA": ("seriea_data.js", "SERIEA_PLAYERS"),
}


# The fixture list each ledger takes its match dates from.
FIXTURES_FOR = {
    "PL": ("pl_fixtures.js", "PL_FIXTURES"),
    "EFLC": ("eflc_fixtures.js", "EFLC_FIXTURES"),
    "LL": ("laliga_fixtures.js", "LALIGA_FIXTURES"),
    "SA": ("seriea_fixtures.js", "SERIEA_FIXTURES"),
}


# How many appearances the ledger keeps per player, and so the most the
# badge can ever show. The page reads it back as the length of each string.
APPS_KEEP = 5


def played(row):
    """Did he get on the pitch? Minutes say so; a card says so too, because a
    player booked in the match was in it, and without that a booked row could
    fall outside his own appearances and show as 3 of 2."""
    return int(row.get("min") or 0) > 0 or cards_in(row) > 0


def play_dates(fixtures):
    """{(club, round): kick-off} from a fixture list."""
    return {(f[side], int(f["r"])): str(f["d"]) for f in fixtures for side in ("h", "a")
            if f.get(side) and f.get("r") is not None and f.get("d")}


def play_order(club, rounds, when):
    """His rounds in the order they were played, oldest first. By round number
    if any of them has no date: half an order is a wrong one."""
    rounds = sorted(int(r) for r in rounds)
    if when and all((club, r) in when for r in rounds):
        rounds.sort(key=lambda r: when[(club, r)])
    return rounds


def cards_in(row):
    """Cards shown to one player in one match, second yellow counted once.

    yc is the number of yellows the feed reports and rc the dismissals. A
    second yellow appears as yc=2, rc=1 — two yellows and a red for what a
    reader, and every card market, counts as two cards. So a dismissal that
    followed a booking adds nothing beyond the yellows, and a STRAIGHT red
    (rc=1, yc=0) is the one card it is.
    """
    yc = int(row.get("yc") or 0)
    rc = int(row.get("rc") or 0)
    if rc and yc >= 2:
        return yc            # booking + second yellow: the two yellows ARE the cards
    return yc + rc


def load_shipped(path):
    """The ledger already in the repository, or an empty one."""
    if not path.exists():
        return {"season": None, "rounds": 0, "fixtures": [], "players": [], "apps": []}
    src = path.read_text(encoding="utf-8")
    start = src.find("{")
    end = src.rfind("}")
    if start < 0 or end < 0:
        sys.exit(f"ERROR: {path.name} is present but has no object in it")
    try:
        return json.loads(src[start:end + 1])
    except ValueError as e:
        sys.exit(f"ERROR: {path.name} will not parse: {e}")


def shared_words(ta, tb):
    """Written-out words (not initials) the two names have in common."""
    return len({t for t in ta if len(t) > 1} & {t for t in tb if len(t) > 1})


def identities(names, ids):
    """Which spellings at a club are one player. Returns {(club, name): canonical name}.

    THE FEED SPELLS ONE MAN TWO WAYS. API-Football writes "Matt Crooks" in one
    round and "M. Crooks" in the next, and a ledger keyed on the name gives him
    two rows: his cards split, and the last-5 badge, which refuses a squad name
    matching two feed rows, disappears. On 24 November 2026 the four ledgers
    held 286 such pairs among the booked rows.

    Two kinds of evidence, strongest first:
      1. the feed's own player id, which every harvest from 24 November 2026
         carries (map_fixture_player);
      2. the name, through build_pl_data.same_tokens, and only when the match
         is MUTUAL AND UNIQUE: each spelling is the other's only best match at
         the club (best = most written-out words shared; see shared_words). "J. Smith" beside "James Smith" and "John Smith" joins
         neither, and two written-out forenames never join ("Brennan Johnson",
         "Ben Johnson"), so a wrong join costs a merge, never another man's cards.
    Two rows with DIFFERENT ids are never joined by name.

    NOT THE PHOTOGRAPH. Its URL carries a feed id too, but the photograph is
    joined to the ledger by name (attach_photos), so it inherits any mistake
    that join makes: in November 2026 Charlie Taylor at Derby carried Corey
    Blackett-Taylor's face, and trusting it merged two players.

    The canonical spelling is the fullest one (most letters), so the record
    reads "Matt Crooks", and the choice is the same for a player's cards and his
    appearances because both are resolved here together.
    """
    parent = {k: k for k in names}

    def find(k):
        while parent[k] != k:
            parent[k] = parent[parent[k]]
            k = parent[k]
        return k

    def union(a, b):
        ra, rb = find(a), find(b)
        if ra == rb:
            return
        ia, ib = group_id(ra), group_id(rb)
        if ia is not None and ib is not None and ia != ib:
            return
        parent[rb] = ra

    members = {}

    def group_id(root):
        for k in names:
            if find(k) == root and ids.get(k) is not None:
                return ids[k]
        return None

    by_id = {}
    for k in names:
        if ids.get(k) is not None:
            by_id.setdefault((k[0], ids[k]), []).append(k)
    for ks in by_id.values():
        for k in ks[1:]:
            parent[find(k)] = find(ks[0])

    by_club = {}
    for k in names:
        by_club.setdefault(k[0], []).append((k, P.name_tokens(k[1])))
    for club, rows in by_club.items():
        hits = {}
        for k, t in rows:
            found = [(j, shared_words(t, u)) for j, u in rows if j != k and P.same_tokens(t, u)]
            # THE BEST MATCH, NOT ANY MATCH. "C. Blackett-Taylor" passes
            # same_tokens against "Corey Blackett-Taylor" (two words shared)
            # and against "Charlie Taylor" (one), and a rule that wanted a
            # single match joined neither, so Corey's cards sat on two rows.
            # Only the candidates sharing the most written-out words count;
            # a tie at the top is still nobody ("C. Taylor" beside Charlie and
            # Corey), and the join must still be each side's only best.
            top = max((n for _, n in found), default=0)
            hits[k] = [j for j, n in found if n == top]
        for k, t in rows:
            if len(hits[k]) == 1:
                j = hits[k][0]
                if hits[j] == [k]:
                    union(k, j)

    for k in names:
        members.setdefault(find(k), []).append(k)
    canon = {}
    for root, ks in members.items():
        best = max(ks, key=lambda k: (len("".join(P.name_tokens(k[1]))), len(k[1]), k[1]))
        for k in ks:
            canon[k] = best[1]
    return canon


def merge(shipped, rows, season, when=None):
    """Fold a player-matches harvest into the shipped ledger."""
    by_key = {}
    ids = {}
    for p in shipped.get("players") or []:
        by_key[(p["c"], p["n"])] = {
            "n": p["n"], "c": p["c"],
            "rds": {int(k): int(v) for k, v in (p.get("rds") or {}).items()},
        }
        if p.get("id") is not None:
            ids[(p["c"], p["n"])] = int(p["id"])
    fixtures = {int(f) for f in (shipped.get("fixtures") or [])}
    # round -> fouls committed in it, per player. None where the ledger was
    # written before fouls were kept; a full re-walk fills those in.
    apps = {}
    # MINUTES PER APPEARANCE, beside the fouls. data/topup_cards.py adds the
    # games the feed's season summary has not caught up with to the price
    # files, and a booking without the minutes it came in would overstate the
    # player's rate.
    mins = {}
    froms = {}
    for a in shipped.get("apps") or []:
        if a.get("from"):
            froms[(a["c"], a["n"])] = a["from"]
        fl = a.get("f") or [None] * len(a.get("r") or [])
        apps[(a["c"], a["n"])] = {int(x): (None if v is None else int(v))
                                  for x, v in zip(a.get("r") or [], fl)}
        ml = a.get("m") or [None] * len(a.get("r") or [])
        mins[(a["c"], a["n"])] = {int(x): (None if v is None else int(v))
                                  for x, v in zip(a.get("r") or [], ml)}
        if a.get("id") is not None:
            ids.setdefault((a["c"], a["n"]), int(a["id"]))

    seen_fixtures = set()
    for r in rows:
        fid = r.get("fixture_id")
        rd = r.get("round")
        if fid is None or rd is None:
            continue
        seen_fixtures.add(int(fid))
        if r.get("club") and r.get("player") and r.get("player_id") is not None:
            ids[(r["club"], r["player"])] = int(r["player_id"])
        # Appearances before the card check, and before the already-recorded
        # skip: a set of rounds cannot double, and the first run after this
        # field arrived has to re-walk fixtures the cards already hold.
        if played(r) and r.get("club") and r.get("player"):
            # NULL FOULS ARE ZERO for this feed, measured rather than assumed:
            # API-Football never writes an explicit 0 (see the verdict in
            # data/player_matches_status.txt and build_match_history.py).
            apps.setdefault((r["club"], r["player"]), {})[int(rd)] = int(r.get("fouls") or 0)
            mins.setdefault((r["club"], r["player"]), {})[int(rd)] = int(r.get("min") or 0)
        n = cards_in(r)
        if not n:
            continue
        key = (r.get("club"), r.get("player"))
        if not key[0] or not key[1]:
            continue
        e = by_key.setdefault(key, {"n": key[1], "c": key[0], "rds": {}})
        # A fixture already in the ledger is not re-added: the harvest is
        # incremental, but a re-walk (a rebuilt ledger, a manual run without
        # --only-new) must not double every count it re-reads.
        if int(fid) in fixtures:
            continue
        e["rds"][int(rd)] = e["rds"].get(int(rd), 0) + n

    # FOULS ARE COMPLETE once one run has re-read every fixture the ledger
    # holds. Until then the harvest keeps walking the season (ledger_skip in
    # harvest_apifootball.py), and after it never needs to again.
    # NINETY PER CENT, not all: a fixture the feed refuses is skipped by the
    # harvest, and demanding every one would re-walk the whole season on
    # every run while it kept refusing. An ordinary incremental run reads a
    # round, nowhere near this.
    apps_fouls = bool(shipped.get("apps_fouls")) or (
        bool(seen_fixtures) and len(fixtures & seen_fixtures) >= 0.9 * len(fixtures))
    fixtures |= seen_fixtures

    # ONE ROW PER PLAYER. Every spelling in the cards and the appearances is
    # resolved together (identities), then folded onto its canonical name. A
    # round held under both spellings keeps the larger count: the same booking
    # read twice is still one booking. Runs on every build, so the shipped
    # ledgers heal on their next run and stay healed.
    canon = identities(sorted(set(by_key) | set(apps)), ids)
    spellings = {}
    for (c, n), cn in canon.items():
        spellings.setdefault((c, cn), []).append((c, n))
    folded = {}
    for (c, n), e in by_key.items():
        cn = canon[(c, n)]
        f = folded.setdefault((c, cn), {"n": cn, "c": c, "rds": {}})
        for rd, v in e["rds"].items():
            f["rds"][rd] = max(f["rds"].get(rd, 0), v)
    by_key = folded
    fapps = {}
    for (c, n), rs in apps.items():
        cn = canon[(c, n)]
        f = fapps.setdefault((c, cn), {})
        for rd, v in rs.items():
            if rd not in f or f[rd] is None:
                f[rd] = v
    apps = fapps
    fmins = {}
    for (c, n), rs in mins.items():
        f = fmins.setdefault((c, canon[(c, n)]), {})
        for rd, v in rs.items():
            if v is not None and (rd not in f or f[rd] is None):
                f[rd] = v
    mins = fmins
    pid_of = {}
    for (c, n), pid in ids.items():
        if (c, n) in canon:
            pid_of.setdefault((c, canon[(c, n)]), pid)

    players = sorted(
        (dict({"n": e["n"], "c": e["c"], "rds": {str(k): v for k, v in sorted(e["rds"].items())}},
              **({"id": pid_of[(e["c"], e["n"])]} if (e["c"], e["n"]) in pid_of else {}))
         for e in by_key.values() if e["rds"]),
        key=lambda p: (-sum(p["rds"].values()), p["c"], p["n"]))
    app_rows = []
    for (c, n), rs in sorted(apps.items()):
        if not rs:
            continue
        kept = play_order(c, rs, when)[-APPS_KEEP:]
        r = sorted(kept)
        a = {"c": c, "n": n, "r": r, "f": [rs[k] for k in r],
             "m": [mins.get((c, n), {}).get(k) for k in r]}
        since = [v for v in (froms.get(k) for k in spellings.get((c, n), [])) if v]
        if len(kept) < len(rs) and when and all((c, k) in when for k in rs):
            a["from"] = when[(c, kept[0])]
        elif since:
            a["from"] = max(since)
        if (c, n) in pid_of:
            a["id"] = pid_of[(c, n)]
        app_rows.append(a)
    rounds = max([int(k) for p in players for k in p["rds"]] or [0])
    return {
        "season": season or shipped.get("season"),
        "rounds": max(rounds, int(shipped.get("rounds") or 0)),
        "fixtures": sorted(fixtures),
        "players": players,
        # THE FEED ID TRAVELS WITH THE APPEARANCES TOO. A spelling seen only in
        # appearances (no card yet) kept its id for one build and lost it on
        # the next, so the same two rows were "different ids, never joined"
        # one morning and joined by name the next. Atlético's "M. Llorente"
        # (feed id unlike Marcos Llorente's 753) is the case that showed it.
        "apps": app_rows,
        "apps_fouls": apps_fouls,
    }


def form_string(rounds, rds):
    """His last appearances, most recent first: "1" booked, "0" not. The
    rounds come in the order played, oldest first (play_order)."""
    return "".join("1" if int(rds.get(str(r), 0) or 0) > 0 else "0"
                   for r in list(rounds)[::-1][:APPS_KEEP])


def fouls_string(rounds, fouls):
    """Fouls committed in his last appearances, most recent first, one digit
    each (9 means nine or more). None if any of them is not known: a strip
    with a gap in it would read the gap as a clean game."""
    pairs = list(zip(rounds, fouls))[::-1][:APPS_KEEP]
    if not pairs or any(f is None for _, f in pairs):
        return None
    return "".join(str(min(9, int(f))) for _, f in pairs)


def attach_form(led, league, when=None):
    """Join each squad player to his appearances, the way attach_photos joins
    a face, and write `form` keyed "club|name" as the DESK spells him.

    AMBIGUITY IS REFUSED BOTH WAYS. A squad name that matches two feed
    players, or a feed player claimed by two squad names, gets no badge: a
    wrong one puts another man's bookings beside this man's price.

    Returns (joined, squad players with an appearance to join to). Mutates
    the ledger.
    """
    led["form"] = {}
    led["fouls"] = {}
    name, konst = DATA_FOR[league]
    src = DATA / name
    if not src.exists() or not led.get("apps"):
        return 0, 0
    squad = P.js_array(src.read_text(encoding="utf-8"), konst, label=name)
    rds = {(p["c"], p["n"]): p.get("rds") or {} for p in led.get("players") or []}
    by_club = {}
    for a in led["apps"]:
        by_club.setdefault(a["c"], []).append((P.name_tokens(a["n"]), a))

    # squad key -> the feed entries it matches; feed entry -> squad keys
    hits, claims = {}, {}
    for s in squad:
        c, n = s.get("c"), s.get("n")
        if not c or not n:
            continue
        toks = P.name_tokens(n)
        found = [a for t, a in by_club.get(c, []) if P.same_tokens(toks, t)]
        if not found:
            continue
        key = f"{c}|{n}"
        hits[key] = found
        for a in found:
            claims.setdefault((a["c"], a["n"]), set()).add(key)

    joined = 0
    for key, found in hits.items():
        # ONE MAN, TWO SPELLINGS. The player-match feed writes some players
        # differently from one fixture to the next — "A. Stach" in two rounds,
        # "Anton Stach" in three — so his appearances arrive as two records,
        # and the squad name matched both and was refused. Refusing is right
        # for two DIFFERENT men; it is wrong when every record names the same
        # one. So the records are folded together when each matches each of
        # the others, and refused, as before, when any pair does not.
        if len(found) > 1 and not all(
                P.same_tokens(P.name_tokens(x["n"]), P.name_tokens(y["n"]))
                for i, x in enumerate(found) for y in found[i + 1:]):
            continue
        if any(len(claims[(a["c"], a["n"])]) != 1 for a in found):
            continue
        rounds, fouls_by, booked = set(), {}, {}
        for a in found:
            fl = a.get("f") or [None] * len(a["r"])
            for r, f in zip(a["r"], fl):
                rounds.add(int(r))
                if fouls_by.get(int(r)) is None:
                    fouls_by[int(r)] = f
            for r, v in (rds.get((a["c"], a["n"])) or {}).items():
                # max, not sum: a round is one match, so two spellings of it
                # are the same booking seen twice, never two bookings.
                booked[str(r)] = max(int(v or 0), int(booked.get(str(r), 0)))
        keep = play_order(found[0]["c"], rounds, when)[-APPS_KEEP:]
        led["form"][key] = form_string(keep, booked)
        fs = fouls_string(keep, [fouls_by.get(r) for r in keep])
        if fs:
            led["fouls"][key] = fs
        joined += 1
    return joined, len(hits)


def hyphen_parts(name):
    """The pieces of a hyphenated LAST word, folded: "Corey Blackett-Taylor"
    gives {"blackett", "taylor"}. A hyphenated forename is not one ("J.
    Mateta" is a fair way to write Jean-Philippe Mateta), and "C. Taylor"
    gives none."""
    flat = P.fold_letters(leagues.strip_accents(name or "")).lower().split()
    if not flat or "-" not in flat[-1]:
        return set()
    return set(P.name_tokens(flat[-1]))


def hyphens_kept(parts, toks):
    """A HYPHENATED NAME IS NOT HALF A NAME. same_tokens splits on the hyphen,
    so "C. Taylor" covers "Corey Blackett-Taylor" by dropping "Blackett", and
    at Derby that gave Corey Blackett-Taylor the photograph of the squad's
    "C. Taylor", a defender who is Charlie Taylor. For the photograph only:
    every piece of a hyphenated surname on one side must be written on the other,
    with or without the hyphen, so "Iling Junior" still finds "S. Iling-Junior"
    and "Bae Jun-Ho" still finds "Jun-Ho Bae". Pairs with no hyphen are left
    to same_tokens exactly as before."""
    return parts <= set(toks)


def attach_photos(led, league):
    """Give each booked player his face, from the division's own dataset.

    WHY THE JOIN IS HERE AND NOT ON THE PAGE. The ledger writes a player the
    way API-Football's player-match feed spells him — "Bright Osayi-Samuel" —
    and the shipped squads write him the way that division's squad feed does:
    "B. Osayi-Samuel". An exact match on club and name finds 3 of the
    Championship's 85 booked players. The rule that reconciles those two
    spellings already exists, is already tested against real names in both
    directions (data/test_names.py), and is written in Python. Re-implementing
    it in the browser to run on every render is how this repository has
    produced two joins that disagree every previous time, so the page does no
    joining at all: it reads `ph` off the row.

    AMBIGUITY IS REFUSED, NOT GUESSED, and here that matters more than it does
    anywhere else in the pipeline. Everywhere else a wrong join costs a rate;
    on this page it puts a PHOTOGRAPH OF THE WRONG MAN next to a public claim
    about how often he has been booked. So a name matching two players at the
    club yields no photograph, and he keeps his monogram.

    Returns (matched, total). Mutates the ledger's rows.
    """
    name, konst = DATA_FOR[league]
    src = DATA / name
    if not src.exists():
        return 0, len(led.get("players") or [])
    squad = P.js_array(src.read_text(encoding="utf-8"), konst, label=name)

    # Tokenise the squad ONCE. This runs over a few hundred booked players
    # against a few hundred squad rows; tokenising inside the inner loop is
    # the same work several hundred times over.
    by_club = {}
    for s in squad:
        if not s.get("ph"):
            continue
        by_club.setdefault(s.get("c"), []).append(
            (P.name_tokens(s.get("n")), s["ph"], hyphen_parts(s.get("n"))))

    matched = 0
    for p in led.get("players") or []:
        p.pop("ph", None)
        toks = P.name_tokens(p.get("n"))
        parts = hyphen_parts(p.get("n"))
        hits = [ph for t, ph, sp in by_club.get(p.get("c"), [])
                if P.same_tokens(toks, t)
                and hyphens_kept(parts, t) and hyphens_kept(sp, toks)]
        # `set` rather than `len(hits) == 1`: one man listed twice in a squad
        # with the same photograph is not an ambiguity, two men are.
        if len(set(hits)) == 1:
            p["ph"] = hits[0]
            matched += 1
    return matched, len(led.get("players") or [])


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--league", default="EFLC", choices=sorted(OUT_FOR))
    ap.add_argument("--from", dest="src",
                    help="the player-matches harvest to fold in; omit to re-attach "
                         "photographs to the shipped ledger without harvesting")
    ap.add_argument("--season", help="e.g. 2026-27; kept from the ledger if omitted")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    L = leagues.LEAGUES[args.league]
    name, konst = OUT_FOR[args.league]
    out = DATA / name

    # NO HARVEST IS A VALID RUN. A round of football changes who is in the
    # ledger; a squad refresh changes what they look like, and the two arrive
    # on different schedules. Folding in nothing is a faithful round-trip —
    # merge() rebuilds every row from the shipped file — so this re-attaches
    # the faces and rewrites, rather than making a new photograph wait for
    # somebody to be booked.
    rows = []
    src = DATA / args.src if args.src else None
    if src is not None and not src.exists():
        print(f"{args.src} not present — nothing to fold in; "
              "re-attaching photographs only.")
    elif src is not None:
        rows = json.loads(src.read_text(encoding="utf-8"))
        rows = [r for r in rows if (r.get("league") or args.league) == args.league]

    shipped = load_shipped(out)
    if not (shipped.get("players") or rows):
        print(f"{L.name}: no ledger and nothing harvested — nothing to write.")
        return
    before = len(shipped.get("players") or [])
    fx_name, fx_konst = FIXTURES_FOR[args.league]
    fx_src = DATA / fx_name
    when = play_dates(P.js_array(fx_src.read_text(encoding="utf-8"), fx_konst, label=fx_name)) \
        if fx_src.exists() else None
    led = merge(shipped, rows, args.season, when)
    # AFTER the merge, and every run. merge() rebuilds each row from n, c and
    # rds alone, so a photograph never survives from the shipped file — which
    # is what makes this self-healing: a player the squad feed had no face for
    # in August picks one up on the first build after it does, and a player
    # who has moved clubs loses one that is no longer his.
    faces, of = attach_photos(led, args.league)
    formed, form_of = attach_form(led, args.league, when)

    total = sum(sum(int(v) for v in p["rds"].values()) for p in led["players"])
    print(f"{L.name}: {len(rows)} player-match rows folded in")
    print(f"  {len(led['players'])} booked player(s) (was {before}), "
          f"{total} card(s), rounds 1-{led['rounds']}, "
          f"{len(led['fixtures'])} fixture(s) recorded")
    print(f"  {faces} of {of} with a photograph"
          + (f" ({of - faces} draw a monogram)" if of > faces else ""))
    print(f"  {len(led['apps'])} player(s) with an appearance; "
          f"{formed} of {form_of} joined to the squad for the last-5 badge")
    if led["players"]:
        top = led["players"][0]
        print(f"  most booked: {top['n']} ({top['c']}) "
              f"{sum(int(v) for v in top['rds'].values())}")
    if args.dry_run:
        print("  --dry-run: nothing written")
        return

    stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%MZ")
    out.write_text(
        f"// Auto-generated by data/build_bookings.py. Do not hand-edit.\n"
        f"// {L.name} {led['season']}: who has been booked and in which rounds,\n"
        f"// and each player's last {APPS_KEEP} appearances for the last-5 badge.\n"
        f"// {len(led['players'])} player(s), {total} card(s), "
        f"{len(led['fixtures'])} fixture(s) recorded. Built {stamp}.\n"
        f"//\n"
        f"// A second yellow counts ONCE, as the dismissal it is — the same\n"
        f"// convention the match record uses.\n"
        f"const {konst} = " + json.dumps(led, ensure_ascii=False) + ";\n",
        encoding="utf-8")
    print(f"  {name} written")


if __name__ == "__main__":
    main()
