#!/usr/bin/env python3
"""The market's chance of over each total-corners line, for upcoming matches.

    BZZOIRO_API_KEY=... python3 data/fetch_corner_odds.py [output file]

Source: Bzzoiro's free API (sports.bzzoiro.com, v2), its consensus price on
total corners. Its licence allows derived outputs and no raw redistribution
(research/bzzoiro-probe.md), and this repository is public. So the file holds
only the over chance with the margin removed: never a price, a bookmaker's name
or a link, and nothing here prints one.

An event joins a fixture by league and kick-off minute, then by club name. A
fixture that does not join exactly once gets no market chance rather than the
wrong one. Only the leagues the corners model is tested on are asked about.

Writes data/corner_odds.js:
    const CORNER_ODDS = {"built": "...", "fixtures": {"<fixtureId>": {"9.5": 0.548}}};
The old file is left alone with no key, with no match due or none priced, and,
as errors, with a key holding whitespace, when a request fails or when under
half of the due fixtures join. An error is named by its type and HTTP status
only: its text could repeat the key or a price.
"""
import datetime as dt
import json
import os
import sys
import time
import unicodedata
import urllib.parse
import urllib.request
from pathlib import Path

DATA = Path(__file__).resolve().parent
sys.path.insert(0, str(DATA))
from build_pl_data import js_array  # noqa: E402

API = "https://sports.bzzoiro.com/api/v2/"
# code: (Bzzoiro league id, data file name, constant prefix)
LEAGUES = {"PL": (1, "pl", "PL"), "LL": (3, "laliga", "LALIGA"), "SA": (4, "seriea", "SERIEA")}
AHEAD = dt.timedelta(days=9)
# Finished, then called off: the same two lists as assets/corners.js.
NOT_DUE = {"FT", "AET", "PEN", "PST", "CANC", "ABD", "AWD", "WO"}
# Words that say nothing about which club it is.
NOISE = {"fc", "cf", "afc", "ac", "as", "ssc", "us", "sc", "calcio", "de", "del", "club",
         "the", "and", "hove", "albion", "city", "united", "town", "1907", "1909", "1913"}


def describe(e):
    """An error without its text: the type, and the status if it has one."""
    status = getattr(e, "code", None)
    return type(e).__name__ + (f" {status}" if isinstance(status, int) else "")


def get(path, params, key):
    url = API + path + "?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, headers={"Authorization": f"Token {key}",
                                               "User-Agent": "corner-odds-fetch/1.0"})
    for attempt in range(3):
        try:
            return json.load(urllib.request.urlopen(req, timeout=60))
        except Exception as e:  # noqa: BLE001 - network retries
            if attempt == 2:
                raise
            print(f"  retry after {describe(e)}")
            time.sleep(3)


def load_desk():
    """{code: {"fixtures": [...], "clubs": {short: {"name": ...}}}} from data/."""
    out = {}
    for code, (_, name, prefix) in LEAGUES.items():
        read = lambda file, const: js_array((DATA / file).read_text(encoding="utf-8"), const, file)  # noqa: E731
        out[code] = {"fixtures": read(f"{name}_fixtures.js", f"{prefix}_FIXTURES"),
                     "clubs": {c["short"]: c for c in read(f"{name}_data.js", "CLUBS")}}
    return out


def kickoff_tbc(fixtures):
    """Ids whose kick-off time is not set yet. The same rule as PLDCore.kickoffTbc
    in assets/core.js: a round of five or more all at one time, except the last
    two rounds of a season. It needs the whole season's fixtures."""
    rounds = {}
    for f in fixtures:
        if f.get("r") is not None:
            rounds.setdefault(f["r"], []).append(f)
    last = max(rounds, default=0)
    return {str(f["id"]) for r, fs in rounds.items()
            if len(fs) >= 5 and r < last - 1 and fs[0].get("d") and len({f["d"] for f in fs}) == 1
            for f in fs}


def eligible(fixtures, now):
    """The fixtures to ask about: due in the next nine days, at a confirmed time."""
    tbc = kickoff_tbc(fixtures)
    return [f for f in fixtures
            if f["st"] not in NOT_DUE and str(f["id"]) not in tbc
            and now < dt.datetime.fromisoformat(f["d"]) <= now + AHEAD]


def margin_free(over, under):
    """The over chance from a pair of decimal prices, margin removed in
    proportion, as marketOver in assets/corners.js. None without both."""
    try:
        o, u = float(over), float(under)
    except (TypeError, ValueError):
        return None
    if not (o > 1 and u > 1):
        return None
    return (1 / o) / (1 / o + 1 / u)


def words(name):
    flat = unicodedata.normalize("NFKD", name or "").encode("ascii", "ignore").decode().lower()
    toks = "".join(ch if ch.isalnum() else " " for ch in flat).split()
    return {t for t in toks if t not in NOISE} or set(toks)


def join(events, fixtures, clubs):
    """{fixtureId: eventId}. Same kick-off minute first, then names."""
    out = {}
    for f in fixtures:
        same = [e for e in events if e["event_date"][:16] == f["d"][:16]]
        hn, an = words(clubs[f["h"]]["name"]), words(clubs[f["a"]]["name"])
        hits = [e for e in same if words(e["home_team"]) & hn and words(e["away_team"]) & an]
        if len(hits) == 1:
            out[f["id"]] = hits[0]["id"]
    return out


def chances(rows):
    """{"9.5": over chance} from one event's odds rows."""
    prices = {}
    for r in rows:
        if r.get("bookmaker_slug") != "consensus" or r.get("line") is None:
            continue
        # HALF LINES ONLY. A whole line (10.0) can land exactly and return the
        # stake, so its prices do not answer "over or under".
        line = float(r["line"])
        if line % 1 == 0.5:
            prices.setdefault(str(line), {})[r.get("outcome")] = r.get("decimal_odds")
    out = {line: margin_free(p.get("over"), p.get("under")) for line, p in prices.items()}
    rounded = {line: round(q, 3) for line, q in out.items() if q is not None}
    return {line: q for line, q in rounded.items() if 0 < q < 1}


def build(events_by_league, odds_by_event, leagues, now):
    """The file's contents. leagues: {code: {"fixtures": due ones, "clubs": ...}}."""
    fixtures = {}
    for code, L in leagues.items():
        for fid, eid in join(events_by_league.get(code, []), L["fixtures"], L["clubs"]).items():
            lines = chances(odds_by_event.get(eid, []))
            if lines:
                fixtures[str(fid)] = lines
    return {"built": now.strftime("%Y-%m-%dT%H:%MZ"), "fixtures": fixtures}


def fetch(leagues, now, key):
    """(joined pairs by league, the file's contents) from the service."""
    events, odds, joined = {}, {}, {}
    for code, L in leagues.items():
        if not L["fixtures"]:
            continue
        events[code] = get("events/", {"league_id": LEAGUES[code][0], "date_from": now.date().isoformat(),
                                       "date_to": (now + AHEAD).date().isoformat(), "limit": 100},
                           key)["results"]
        joined[code] = join(events[code], L["fixtures"], L["clubs"])
        for eid in joined[code].values():
            odds[eid] = get("odds/", {"event_id": eid, "market": "total_corners", "limit": 50},
                            key)["results"]
    return joined, build(events, odds, leagues, now)


def write(target, payload):
    """Through a temporary file, so a run cut short never leaves half a file."""
    tmp = target.with_name(target.name + ".tmp")
    try:
        tmp.write_text(
            "// Auto-generated by data/fetch_corner_odds.py. Do not hand-edit.\n"
            "// Over chances with the margin removed, derived from sports.bzzoiro.com.\n"
            "const CORNER_ODDS = " + json.dumps(payload, separators=(",", ":")) + ";\n", encoding="utf-8")
        os.replace(tmp, target)
    finally:
        tmp.unlink(missing_ok=True)


def main(argv=None, now=None):
    argv = sys.argv[1:] if argv is None else argv
    target = Path(argv[0]) if argv else DATA / "corner_odds.js"
    now = now or dt.datetime.now(dt.timezone.utc)
    key = os.environ.get("BZZOIRO_API_KEY", "").strip()
    if not key:
        print("BZZOIRO_API_KEY not set: corner market chances left as they were.")
        return
    if any(ch.isspace() for ch in key):
        sys.exit("ERROR: BZZOIRO_API_KEY contains whitespace: no request made.")
    leagues = {code: {"fixtures": eligible(L["fixtures"], now), "clubs": L["clubs"]}
               for code, L in load_desk().items()}
    total = sum(len(L["fixtures"]) for L in leagues.values())
    if not total:
        print("No match due in the next nine days: nothing written.")
        return

    try:
        joined, payload = fetch(leagues, now, key)
    except Exception as e:  # noqa: BLE001 - never echo what the service or the key put in it
        sys.exit(f"ERROR: request failed ({describe(e)}); the old file is kept.")

    for code, pairs in joined.items():
        priced = sum(1 for fid in pairs if str(fid) in payload["fixtures"])
        print(f"{code}: {len(pairs)} of {len(leagues[code]['fixtures'])} fixtures joined, "
              f"{priced} with corner prices")
        if not pairs:
            print(f"WARNING: {code}: none of {len(leagues[code]['fixtures'])} due fixtures joined. "
                  "Check the club names and kick-off times.")
    n = sum(len(pairs) for pairs in joined.values())
    if n * 2 < total:
        sys.exit(f"ERROR: only {n} of {total} due fixtures joined to Bzzoiro events. "
                 "The names or the kick-off times no longer line up; the old file is kept.")
    if not payload["fixtures"]:
        print("No match has a price yet: the old file is kept.")
        return
    write(target, payload)
    print(f"{target.name}: {len(payload['fixtures'])} matches with a market chance")


if __name__ == "__main__":
    main()
