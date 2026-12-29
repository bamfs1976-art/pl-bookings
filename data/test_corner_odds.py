#!/usr/bin/env python3
"""Tests for the corner market chances: `python3 data/test_corner_odds.py`.

data/fetch_corner_odds.py turns Bzzoiro's consensus prices into an over chance
with the margin removed. These pin that no price reaches the file or the log,
which fixtures are asked about, and when the old file is kept. All the prices
here are made up.
"""
import contextlib
import datetime as dt
import io
import json
import os
import sys
import tempfile
from pathlib import Path

DATA = Path(__file__).resolve().parent
sys.path.insert(0, str(DATA))
import fetch_corner_odds as F  # noqa: E402

passed = 0


def t(name, cond, detail=""):
    global passed
    assert cond, f"{name}: {detail}"
    passed += 1
    print("  ok - " + name)


NOW = dt.datetime(2026, 12, 29, 14, 5, tzinfo=dt.timezone.utc)


def fx(i, d, h="AAA", a="BBB", r=18, st="NS"):
    return {"id": i, "d": d, "r": r, "h": h, "a": a, "st": st}


def ev(i, d, h, a):
    return {"id": i, "event_date": d, "home_team": h, "away_team": a}


def price(line, outcome, odds, book="consensus"):
    return {"bookmaker_slug": book, "line": line, "outcome": outcome, "decimal_odds": odds,
            "bookmaker_count": 3}


CLUBS = {"AAA": {"name": "Alpha United"}, "BBB": {"name": "Beta City"},
         "CCC": {"name": "Gamma FC"}, "DDD": {"name": "Delta"}}
KO = "2026-12-30T15:00:00+00:00"

# ---- margin removed -------------------------------------------------------
m = F.margin_free(1.647, 2.143)
t("margin removed in proportion", round(m, 6) == round((1 / 1.647) / (1 / 1.647 + 1 / 2.143), 6), m)
t("the pair the JavaScript test uses", round(m, 6) == 0.565435, m)
t("a price of evens or less, or none, is no chance",
  F.margin_free(1.0, 2.0) is None and F.margin_free(None, 2.0) is None and F.margin_free(2.0, "x") is None)

# ---- joining --------------------------------------------------------------
events = [ev(11, "2026-12-30T15:00:00Z", "Alpha", "Beta"),
          ev(12, "2026-12-30T17:30:00Z", "Gamma", "Delta")]
t("joined by kick-off minute and club name", F.join(events, [fx(1, KO)], CLUBS) == {1: 11})
t("another minute does not join", F.join(events, [fx(1, "2026-12-30T15:01:00+00:00")], CLUBS) == {})
t("another club does not join", F.join(events, [fx(1, KO, "CCC", "DDD")], CLUBS) == {})
t("two candidates join neither", F.join(events + [ev(13, KO, "Alpha", "Beta")], [fx(1, KO)], CLUBS) == {})

# ---- the file contents ----------------------------------------------------
LEAGUES = {"PL": {"fixtures": [fx(1557540, KO), fx(2, "2026-12-30T17:30:00+00:00", "CCC", "DDD")],
                  "clubs": CLUBS}}
EVENTS = {"PL": events}
ODDS = {11: [price(9.5, "over", 1.647), price(9.5, "under", 2.143),
             price(10.0, "over", 1.9), price(10.0, "under", 1.9),
             price(10.5, "over", 2.1),
             price(8.5, "over", 1.3, "somebook"), price(8.5, "under", 3.4, "somebook")],
        12: []}
built = F.build(EVENTS, ODDS, LEAGUES, NOW)
out = json.dumps(built)
t("derived chances only", '"over"' not in out and '"under"' not in out and '"books"' not in out, out)
t("half lines only", "10.0" not in out, out)
t("consensus, with both sides, rounded; nothing for a match with no price",
  built == {"built": "2026-12-29T14:05Z", "fixtures": {"1557540": {"9.5": 0.565}}}, out)
# A chance that rounds to 0 or 1 says nothing, and check-corners.mjs refuses it.
edge = F.chances([price(1.5, "over", 1.001), price(1.5, "under", 5000),
                  price(20.5, "over", 5000), price(20.5, "under", 1.001),
                  price(9.5, "over", 1.647), price(9.5, "under", 2.143)])
t("a line rounding to 0 or 1 is dropped", edge == {"9.5": 0.565}, edge)
t("no raw price anywhere", "1.647" not in out and "2.143" not in out, out)

# ---- unconfirmed times, as PLDCore.kickoffTbc -----------------------------
block = [fx(i, KO, r=16) for i in range(1, 6)]
late = [fx(90, "2027-05-30T18:00:00+00:00", r=38)]
t("five in a round at one time are unconfirmed", F.kickoff_tbc(block + late) == {"1", "2", "3", "4", "5"})
t("four are not", F.kickoff_tbc(block[:4] + late) == set())
t("one different time clears the round",
  F.kickoff_tbc(block[:4] + [fx(5, "2026-12-30T17:00:00+00:00", r=16)] + late) == set())
t("the last two rounds really are simultaneous",
  F.kickoff_tbc([fx(i, KO, r=37) for i in range(1, 6)] + late) == set())
t("the third from last is not", len(F.kickoff_tbc([fx(i, KO, r=36) for i in range(1, 6)] + late)) == 5)

# ---- which fixtures are asked about ---------------------------------------
rows = [fx(1, KO), fx(2, KO, st="PST"), fx(3, KO, st="CANC"), fx(4, KO, st="ABD"), fx(5, KO, st="AWD"),
        fx(6, KO, st="WO"), fx(7, KO, st="FT"), fx(8, KO, st="AET"), fx(9, KO, st="PEN"),
        fx(10, "2026-12-29T14:00:00+00:00", st="1H"), fx(11, "2027-01-07T14:05:00+00:00"),
        fx(12, "2027-01-07T14:06:00+00:00")]
t("not finished, not called off, not kicked off, within nine days",
  [f["id"] for f in F.eligible(rows, NOW)] == [1, 11], [f["id"] for f in F.eligible(rows, NOW)])
tbc = [fx(i, KO, r=16) for i in range(20, 25)] + late
t("an unconfirmed time is left out", F.eligible(tbc, NOW) == [])

# ---- the desk's own files -------------------------------------------------
desk = F.load_desk()
for code in ("PL", "LL", "SA"):
    L = desk[code]
    names = {c for f in L["fixtures"] for c in (f["h"], f["a"])}
    t(f"{code}: fixtures and every club name read", L["fixtures"] and names <= set(L["clubs"]),
      names - set(L["clubs"]))
t("the three tested leagues only", sorted(desk) == ["LL", "PL", "SA"])


# ---- a whole run, with the service stood in -------------------------------
def run(fixtures, evs, key="made-up-key", fail_league=None):
    """main() against made-up data. Returns (exit, file text or None, log, calls)."""
    calls = []

    def fake_get(path, params, k):
        calls.append((path, params))
        if path == "events/":
            if params["league_id"] == fail_league:
                raise OSError("down")
            return {"results": evs.get(params["league_id"], [])}
        return {"results": ODDS[11]}

    desk_now = {c: {"fixtures": fixtures.get(c, []), "clubs": CLUBS} for c in ("PL", "LL", "SA")}
    real = F.get, F.load_desk, os.environ.get("BZZOIRO_API_KEY")
    F.get, F.load_desk = fake_get, lambda: desk_now
    os.environ["BZZOIRO_API_KEY"] = key
    log, code = io.StringIO(), 0
    try:
        with tempfile.TemporaryDirectory() as tmp, contextlib.redirect_stdout(log):
            path = Path(tmp) / "corner_odds.js"
            path.write_text("old", encoding="utf-8")
            try:
                F.main([str(path)], NOW)
            except SystemExit as e:
                code = e.code
            except OSError as e:
                code = str(e)  # the write itself
            text = path.read_text(encoding="utf-8")
    finally:
        F.get, F.load_desk = real[0], real[1]
        os.environ.pop("BZZOIRO_API_KEY", None)
        if real[2] is not None:
            os.environ["BZZOIRO_API_KEY"] = real[2]
    return code, text, log.getvalue(), calls


two = {"PL": [fx(1, KO), fx(2, KO, "CCC", "DDD")]}
code, text, log, calls = run(two, {1: events[:1]})
t("half joined is enough to write", code == 0 and text != "old", (code, log))
t("the file is the one const", "const CORNER_ODDS = " in text
  and json.loads(text[text.index("{"):text.rindex("}") + 1]) ==
  {"built": "2026-12-29T14:05Z", "fixtures": {"1": {"9.5": 0.565}}}, text)
t("no price in the log or the file", not any(p in log + text for p in ("1.647", "2.143", "2.1,")), log)
t("a joined count per league", "PL: 1 of 2 fixtures joined, 1 with corner prices" in log, log)
t("no request for a league with nothing due", [p["league_id"] for path, p in calls if path == "events/"] == [1])

three = {"PL": two["PL"] + [fx(3, KO, "DDD", "CCC")]}
code, text, log, _ = run(three, {1: events[:1]})
t("under half joined keeps the old file and fails", code not in (0, None) and text == "old", (code, log))

code, text, log, _ = run({**two, "SA": [fx(9, KO)]}, {1: events[:1], 4: events[:1]}, fail_league=4)
t("one league failing leaves the old file",
  code == "ERROR: request failed (OSError); the old file is kept." and text == "old", (code, text))

code, text, log, calls = run({"PL": [fx(7, KO, st="FT")]}, {})
t("nothing due: nothing written, one line, no request, exit 0",
  code == 0 and text == "old" and calls == [] and len(log.strip().splitlines()) == 1, (code, log))

code, text, log, calls = run(two, {}, key="")
t("no key: nothing written, exit 0", code == 0 and text == "old" and calls == [] and "BZZOIRO_API_KEY" in log, log)

# ---- nothing priced, a league that joins nothing, and the write itself ------
keep = ODDS[11]
ODDS[11] = []
code, text, log, _ = run(two, {1: events})
ODDS[11] = keep
t("no match priced: the old file is kept and the log says so",
  code == 0 and text == "old" and "no match has a price" in log.lower(), (code, log))

both = [fx(1, KO), fx(2, "2026-12-30T17:30:00+00:00", "CCC", "DDD")]
code, text, log, _ = run({"PL": both, "SA": [fx(9, KO, "CCC", "DDD")]}, {1: events})
t("a league with matches due that joins none is warned about",
  code == 0 and text != "old" and "WARNING: SA: none of 1 due fixtures joined" in log, (code, log))
t("and a league that joins is not", "WARNING: PL" not in log, log)

real_replace = os.replace
seen = []


def broken_replace(src, dst):
    seen.append((Path(src).name, Path(dst).name, Path(src).read_text(encoding="utf-8")[:2], Path(dst).read_text()))
    raise OSError("disc")


os.replace = broken_replace
try:
    code, text, log, _ = run(two, {1: events})
finally:
    os.replace = real_replace
t("written to a temporary file, then moved over the old one",
  seen == [("corner_odds.js.tmp", "corner_odds.js", "//", "old")] and text == "old", (seen, text))


# ---- nothing from the service or the key is ever echoed -------------------
SECRET, PRICE = "made-up-key-123", "7.77"


def run_url(error, key=SECRET):
    """main() with urlopen raising. Returns (exit, all output, calls, old file kept)."""
    calls = []

    def fake_urlopen(req, timeout=None):
        calls.append(req)
        raise error

    desk_now = {c: {"fixtures": two.get(c, []), "clubs": CLUBS} for c in ("PL", "LL", "SA")}
    real = F.urllib.request.urlopen, F.load_desk, F.time.sleep, os.environ.get("BZZOIRO_API_KEY")
    F.urllib.request.urlopen, F.load_desk, F.time.sleep = fake_urlopen, lambda: desk_now, lambda s: None
    os.environ["BZZOIRO_API_KEY"] = key
    log, code = io.StringIO(), 0
    try:
        with tempfile.TemporaryDirectory() as tmp, contextlib.redirect_stdout(log), contextlib.redirect_stderr(log):
            path = Path(tmp) / "corner_odds.js"
            path.write_text("old", encoding="utf-8")
            try:
                F.main([str(path)], NOW)
            except SystemExit as e:
                code = e.code
            except Exception as e:  # noqa: BLE001 - what a traceback would show
                code = f"traceback {type(e).__name__}: {e}"
            kept = path.read_text(encoding="utf-8") == "old"
    finally:
        F.urllib.request.urlopen, F.load_desk, F.time.sleep = real[:3]
        os.environ.pop("BZZOIRO_API_KEY", None)
        if real[3] is not None:
            os.environ["BZZOIRO_API_KEY"] = real[3]
    return code, log.getvalue() + str(code), calls, kept


message = f"bad header Token {SECRET} price {PRICE}"
code, out, calls, kept = run_url(ValueError(message))
t("a failed request: neither the key nor a price is echoed", SECRET not in out and PRICE not in out, out)
t("the type is named on the retries and the failure", out.count("ValueError") == 3, out)
t("a clean exit, the old file kept",
  isinstance(code, str) and code.startswith("ERROR: request failed (ValueError)") and kept, code)

code, out, _, _ = run_url(F.urllib.error.HTTPError("http://x/?k=" + SECRET, 401, message, {}, None))
t("an HTTP error gives its status and nothing else",
  out.count("HTTPError 401") == 3 and SECRET not in out and PRICE not in out, out)

for bad in ("abc def", "abc\ndef", "abc\tdef"):
    code, out, calls, kept = run_url(ValueError("unused"), key=bad)
    t(f"a key with whitespace ({bad!r}) is refused before any request",
      calls == [] and kept and code == "ERROR: BZZOIRO_API_KEY contains whitespace: no request made."
      and "abc" not in out, (code, out))

print(f"test_corner_odds OK: {passed} checks")
