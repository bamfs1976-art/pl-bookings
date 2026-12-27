#!/usr/bin/env python3
"""Bring the price files up to the cards already shown: `python3 data/topup_cards.py`.

THE LAG. Each desk prices a player from his season totals: yellows, reds,
minutes and fouls (data/*_data.js). Those come from the feed's season summary
(API-Football /players), which catches up a day or more after a match. The
same feed's card-by-card record (data/*_cardevents.js, harvested per fixture)
and the bookings ledger (data/*_bookings.js) have the match within hours. So
on the morning after a round, a player booked the night before was priced as
if he had not been: on 5 December 2026, 4 to 8 players a division.

THE TOP-UP. For every row priced on THIS season's figures, the yellows (and
reds) in the card-by-card record are counted, joined to the row by name,
unique or nothing. Where the record holds more than the row, the row takes the
record's count, and with it the minutes and fouls of the games those extra
cards came in, from the ledger's appearances. The yellow rate (y), foul rate
(f), fouls-won rate (fw) and risk score (r = f + 2y) are recomputed the way
the builders compute them, and the low-sample flag (ls) is set again from the
new minutes, by the builders' own floor.

WHAT IT LEAVES ALONE.
  - Rows priced on last season (a promoted club's prior-tier form, a low-minute
    fallback): their yc/min are a different season. Only the this-season
    counters (sc/sm) on the three non-Premier League desks are topped up there.
  - A row ahead of the record. The season summary counts a second yellow as a
    yellow and a red; the record now agrees (a "Y2" counts in both), so a row
    still ahead is a different count, not a lag, and taking the lower number
    would be inventing a correction.
  - A name that joins two players, or none.

IDEMPOTENT. It only ever raises a count to the record's, and adds minutes only
for the cards it adds, so a second run, or a run over a file the season
summary has since caught up, changes nothing. (The low-sample flag is the one
exception to "only raises": it follows the minutes either way.) A game the summary lacks in
which the player was NOT booked still lacks its minutes until the summary
catches up: a small understatement of minutes, never a missing booking.

WHERE IT RUNS. data-refresh tops up all four BEFORE build-model.mjs, because
data/model.js bakes the Premier League's base hazard from pl_data.js and the
two must agree (tests/test-core.mjs). extra-feeds, which refreshes the record
several times a day, tops up the other three straight away (--league
EFLC,LL,SA): they derive their hazard at runtime. The Premier League desk
already switches to the live FPL card count in the browser past 450 minutes,
and its file is levelled at the next refresh.
"""
import json
import re
import sys
from pathlib import Path

DATA = Path(__file__).resolve().parent
sys.path.insert(0, str(DATA))
import build_pl_data as P  # noqa: E402

LEAGUES = {
    # code: (price file, const, basis of a this-season row, has sc/sm,
    #        cardevents file, const, ledger, fixtures file, const)
    "PL": ("pl_data.js", "PL_PLAYERS", "PL", False, "pl_cardevents.js", "PL_CARDEVENTS",
           "pl_bookings.js", "pl_fixtures.js", "PL_FIXTURES"),
    "EFLC": ("eflc_data.js", "EFLC_PLAYERS", "EFLC", True, "eflc_cardevents.js", "EFLC_CARDEVENTS",
             "eflc_bookings.js", "eflc_fixtures.js", "EFLC_FIXTURES"),
    "LL": ("laliga_data.js", "LALIGA_PLAYERS", "LL", True, "laliga_cardevents.js", "LALIGA_CARDEVENTS",
           "laliga_bookings.js", "laliga_fixtures.js", "LALIGA_FIXTURES"),
    "SA": ("seriea_data.js", "SERIEA_PLAYERS", "SA", True, "seriea_cardevents.js", "SERIEA_CARDEVENTS",
           "seriea_bookings.js", "seriea_fixtures.js", "SERIEA_FIXTURES"),
}
FULL_MATCH = 90   # minutes credited to a booked game the ledger has no minutes for


def load_obj(path):
    src = path.read_text(encoding="utf-8")
    return json.loads(src[src.find("{"):src.rfind("}") + 1])


def season_cards(events, fixtures):
    """{(club, name): [(date, fixture_id, round, kind)]} from the card-by-card record."""
    fx = {str(f["id"]): f for f in fixtures}
    out = {}
    for fid, cards in (events or {}).items():
        f = fx.get(str(fid))
        if not f:
            continue
        for e in cards or []:
            if e.get("c") and e.get("n") and e.get("k") in ("Y", "Y2", "R"):
                out.setdefault((e["c"], e["n"]), []).append((f.get("d") or "", str(fid), f.get("r"), e["k"]))
    return out


def join_unique(rows, keys):
    """Price row (club, name) -> the one record key that is the same player.
    Unique both ways or nothing, the rule every join on this desk follows."""
    by_club = {}
    for k in keys:
        by_club.setdefault(k[0], []).append((k, P.name_tokens(k[1])))
    hits, claims = {}, {}
    for r in rows:
        t = P.name_tokens(r.get("n"))
        found = [k for k, u in by_club.get(r.get("c"), []) if P.same_tokens(t, u)]
        if len(found) == 1:
            hits[(r["c"], r["n"])] = found[0]
            claims.setdefault(found[0], []).append((r["c"], r["n"]))
    return {rk: k for rk, k in hits.items() if len(claims[k]) == 1}


def plan(rows, events, fixtures, ledger, basis, has_sc):
    """The changes to make, as {(club, name): {field: value}}. Pure."""
    cards = season_cards(events, fixtures)
    joined = join_unique(rows, cards)
    led_apps = {}
    for a in (ledger or {}).get("apps") or []:
        led_apps.setdefault(a["c"], []).append(a)
    changes = {}
    for r in rows:
        key = (r["c"], r["n"])
        if key not in joined:
            continue
        ev = sorted(cards[joined[key]])
        ey = sum(1 for e in ev if e[3] in ("Y", "Y2"))
        er = sum(1 for e in ev if e[3] in ("R", "Y2"))
        this_season = r.get("b") == basis
        fields = {}
        # the cards and games the summary lacks: his latest bookings beyond its count
        cur_y = r.get("yc") if this_season else r.get("sc")
        cur_m = r.get("min") if this_season else r.get("sm")
        if cur_y is None or ey <= int(cur_y):
            continue
        extra = [e for e in ev if e[3] in ("Y", "Y2")][int(cur_y):]
        rounds = sorted({e[2] for e in extra if e[2] is not None})
        app = next((a for a in led_apps.get(r["c"], [])
                    if P.same_tokens(P.name_tokens(a["n"]), P.name_tokens(r["n"]))), None)
        add_m, add_f = 0, 0
        for rd in rounds:
            m = f = None
            if app and rd in (app.get("r") or []):
                i = app["r"].index(rd)
                m = (app.get("m") or [None] * len(app["r"]))[i]
                f = (app.get("f") or [None] * len(app["r"]))[i]
            add_m += m if m else FULL_MATCH
            add_f += f or 0
        new_m = int(cur_m or 0) + add_m
        if this_season:
            old_m = int(r.get("min") or 0)
            fouls = (r.get("f") or 0) * old_m / 90 + add_f
            won = (r.get("fw") or 0) * old_m / 90
            y = round(ey / new_m * 90, 3)
            f = round(fouls / new_m * 90, 3)
            fields.update({"yc": ey, "min": new_m, "y": y, "f": f, "fw": round(won / new_m * 90, 3),
                           "r": round(2 * y + f, 3)})
            if er > int(r.get("rc") or 0):
                fields["rc"] = er
        if has_sc and r.get("sc") is not None and ey > int(r.get("sc") or 0):
            fields["sc"] = ey
            fields["sm"] = int(r.get("sm") or 0) + add_m
        if fields:
            changes[key] = fields
    relevel_flags(rows, changes, basis)
    return changes


def relevel_flags(rows, changes, basis):
    """Bring the low-sample flag into line with the minutes, in `changes`.

    The builder sets the flag from the minutes it had. Minutes added here can
    carry a player past the floor, and a flag left behind costs him his price.
    The floor is a share of the busiest player's minutes, so it can move too:
    every this-season row is checked, not only the ones topped up.
    """
    now = [(r, (changes.get((r["c"], r["n"])) or {}).get("min", r.get("min")) or 0)
           for r in rows if r.get("b") == basis and "ls" in r]
    floor = P.low_sample_floor([{"min": m} for _, m in now])
    for r, m in now:
        c = changes.get((r["c"], r["n"])) or {}
        if m >= floor and (c.get("sm", r.get("sm")) or 0) > m:
            continue   # the row lacks part of his season: not a rate to vouch for
        if r["ls"] != (m < floor):
            changes.setdefault((r["c"], r["n"]), {})["ls"] = m < floor


NUM = r"-?[0-9.]+(?:e-?[0-9]+)?|null|true|false"


def apply(src, changes):
    """Rewrite only the named fields on the named rows; everything else byte for byte."""
    out, done = [], 0
    for line in src.split("\n"):
        m = re.match(r'^\s*\{c:"([^"]*)",n:("(?:[^"\\]|\\.)*")', line)
        if m:
            key = (m.group(1), json.loads(m.group(2)))
            for field, val in (changes.get(key) or {}).items():
                line, n = re.subn(r'([{,])' + field + r':(?:' + NUM + r')(?=[,}])',
                                  lambda mm: mm.group(1) + field + ":" + json.dumps(val), line, count=1)
                if n != 1:
                    raise SystemExit(f"ERROR: could not set {field} on {key}: the row changed shape")
            if key in changes:
                done += 1
        out.append(line)
    return "\n".join(out), done


def main():
    want = None
    if "--league" in sys.argv:
        want = set(sys.argv[sys.argv.index("--league") + 1].upper().split(","))
    total = 0
    for code, (data, konst, basis, has_sc, evf, evc, ledf, fxf, fxc) in LEAGUES.items():
        if want and code not in want:
            continue
        paths = [DATA / data, DATA / evf, DATA / ledf, DATA / fxf]
        if not all(p.exists() for p in paths):
            print(f"{code}: a file is missing, nothing topped up")
            continue
        src = (DATA / data).read_text(encoding="utf-8")
        rows = P.js_array(src, konst)
        events = P.js_object(paths[1].read_text(encoding="utf-8"), evc) if hasattr(P, "js_object") \
            else load_obj(paths[1])
        fixtures = P.js_array(paths[3].read_text(encoding="utf-8"), fxc)
        changes = plan(rows, events, fixtures, load_obj(paths[2]), basis, has_sc)
        new, done = apply(src, changes)
        if new != src:
            (DATA / data).write_text(new, encoding="utf-8")
        total += done
        names = ", ".join(f"{c} {n} {f.get('yc', f.get('sc', 'flag only'))}" for (c, n), f in list(changes.items())[:8])
        print(f"{code}: {done} player(s) topped up to the card-by-card record"
              + (f" ({names}{', ...' if len(changes) > 8 else ''})" if done else ""))
    print(f"topup_cards: {total} row(s) changed")


if __name__ == "__main__":
    main()
