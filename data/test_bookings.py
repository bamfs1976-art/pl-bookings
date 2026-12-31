#!/usr/bin/env python3
"""The bookings ledger: the merge, and the two ways it silently loses cards.

    python3 data/test_bookings.py

The ledger is built from an INCREMENTAL harvest, which is where both of its
failure modes come from. A run ordinarily carries one round, so a rebuild that
replaced the ledger would throw away every earlier round; and a re-walk that
re-read a fixture already recorded would double it. Both produce a leaderboard
of plausible names and wrong numbers, which is the kind of wrong nobody spots.
"""

import json
import sys
import tempfile
from pathlib import Path

DATA = Path(__file__).resolve().parent
sys.path.insert(0, str(DATA))

import build_bookings as B  # noqa: E402

FAIL = []


def check(name, got, want):
    if got != want:
        FAIL.append(f"{name}: got {got!r}, expected {want!r}")


def row(fid, rd, club, player, yc=1, rc=0):
    return {"league": "LL", "fixture_id": fid, "round": rd, "club": club,
            "player": player, "yc": yc, "rc": rc, "min": 90}


EMPTY = {"season": "2026-27", "rounds": 0, "fixtures": [], "players": []}

# ---- the card count, per player per match --------------------------------
# A SECOND YELLOW IS ONE DISMISSAL. The feed reports it as two yellows and a
# red; counting all three gives a player three cards for one sending-off, and
# it would do it only for the players a leaderboard puts at the top.
check("a booking", B.cards_in({"yc": 1, "rc": 0}), 1)
check("a straight red", B.cards_in({"yc": 0, "rc": 1}), 1)
check("booking then a second yellow", B.cards_in({"yc": 2, "rc": 1}), 2)
check("a booking and a later straight red", B.cards_in({"yc": 1, "rc": 1}), 2)
check("nothing", B.cards_in({"yc": 0, "rc": 0}), 0)

# ---- the merge keeps what came before ------------------------------------
first = B.merge(EMPTY, [row(1, 1, "SEV", "A One"), row(2, 1, "BET", "B Two")], "2026-27")
check("first build, players", len(first["players"]), 2)
check("first build, rounds", first["rounds"], 1)
check("first build, fixtures", first["fixtures"], [1, 2])

# Round two arrives ALONE, which is what the incremental harvest returns.
second = B.merge(first, [row(3, 2, "SEV", "A One")], "2026-27")
check("round one survived the round-two build", len(second["players"]), 2)
a_one = [p for p in second["players"] if p["n"] == "A One"][0]
check("A One has both rounds", a_one["rds"], {"1": 1, "2": 1})
check("rounds advanced", second["rounds"], 2)
check("fixtures accumulated", second["fixtures"], [1, 2, 3])

# ---- and does not double a fixture it has already seen -------------------
# The harvest is told what to skip, but a manual run without --only-new, or a
# rebuild from a full-season file, re-reads everything.
again = B.merge(second, [row(1, 1, "SEV", "A One"), row(3, 2, "SEV", "A One")], "2026-27")
a_again = [p for p in again["players"] if p["n"] == "A One"][0]
check("a re-walked fixture is not counted twice", a_again["rds"], {"1": 1, "2": 1})
check("fixtures did not multiply", again["fixtures"], [1, 2, 3])

# ---- a player with no card never appears ---------------------------------
clean = B.merge(EMPTY, [row(1, 1, "SEV", "C Three", yc=0, rc=0)], "2026-27")
check("an unbooked player is not a row", clean["players"], [])
check("but his fixture is recorded", clean["fixtures"], [1])

# ---- ordering is by cards, most first ------------------------------------
many = B.merge(EMPTY, [
    row(1, 1, "SEV", "A One"), row(2, 2, "SEV", "A One"), row(3, 3, "SEV", "A One"),
    row(1, 1, "BET", "B Two"), row(2, 2, "BET", "B Two"),
    row(1, 1, "VAL", "D Four"),
], "2026-27")
check("ordered by cards", [p["n"] for p in many["players"]], ["A One", "B Two", "D Four"])

# ---- the last-five window is answerable from the ledger alone ------------
# The page slices on rounds; this is the arithmetic it does, checked here so a
# ledger shape change that breaks it fails in the data tests rather than on
# the page.
win = [r for r in range(max(1, many["rounds"] - 4), many["rounds"] + 1)]
last5 = {p["n"]: sum(v for k, v in p["rds"].items() if int(k) in win)
         for p in many["players"]}
check("last five rounds, full window", last5, {"A One": 3, "B Two": 2, "D Four": 1})
narrow = [r for r in range(3, 4)]
just3 = {p["n"]: sum(v for k, v in p["rds"].items() if int(k) in narrow)
         for p in many["players"]}
check("a one-round window sees only that round", just3,
      {"A One": 1, "B Two": 0, "D Four": 0})

# ---- the faces, and the one man they must never belong to ----------------
# The ledger spells a player the player-match feed's way and the squads spell
# him the squad feed's way, so this join is the reason the page can show a face
# at all. It is also the most dangerous join in the pipeline: everywhere else a
# wrong match costs a rate, here it puts a photograph of the wrong man beside a
# public statement about how often he has been booked.
def with_squad(players, ledger_names):
    """Run attach_photos against a written-out squad file for one league."""
    rows = ",\n".join(
        '  {c:"%s",n:"%s",ph:%s}' % (c, n, f'"{ph}"' if ph else "null")
        for c, n, ph in players)
    led = {"season": "2026-27", "rounds": 1, "fixtures": [1],
           "players": [{"n": n, "c": c, "rds": {"1": 1}} for c, n in ledger_names]}
    name, konst = B.DATA_FOR["LL"]
    real = B.DATA / name
    keep = real.read_text(encoding="utf-8") if real.exists() else None
    try:
        real.write_text(f"const {konst} = [\n{rows},\n];\n", encoding="utf-8")
        B.attach_photos(led, "LL")
    finally:
        if keep is None:
            real.unlink()
        else:
            real.write_text(keep, encoding="utf-8")
    return {p["n"]: p.get("ph") for p in led["players"]}


check("the abbreviated forename the Championship is full of",
      with_squad([("BIR", "B. Osayi-Samuel", "face1")],
                 [("BIR", "Bright Osayi-Samuel")]),
      {"Bright Osayi-Samuel": "face1"})
check("an appended surname does not lose the man",
      with_squad([("ARS", "Gabriel Martinelli Silva", "face2")],
                 [("ARS", "Gabriel Martinelli")]),
      {"Gabriel Martinelli": "face2"})
# THE NEGATIVE CASES. Two men who merely look alike, and one man at the wrong
# club. Both would be invisible on the page: a plausible face beside a real name.
check("two men sharing an initial and a surname get no face at all",
      with_squad([("TOT", "B. Johnson", "face3"), ("TOT", "B. Johnson", "face4")],
                 [("TOT", "Brennan Johnson")]),
      {"Brennan Johnson": None})
check("a surname alone is not a man",
      with_squad([("BOU", "Eli Kroupi", "face5")], [("BOU", "Junior Kroupi")]),
      {"Junior Kroupi": None})
check("the same club, or no face",
      with_squad([("SEV", "Gorka Guruzeta", "face6")], [("ATH", "Gorka Guruzeta")]),
      {"Gorka Guruzeta": None})
check("one man listed twice with one photograph is not an ambiguity",
      with_squad([("VAL", "H. Duro", "face7"), ("VAL", "Hugo Duro", "face7")],
                 [("VAL", "Hugo Duro")]),
      {"Hugo Duro": "face7"})
# A HYPHENATED SURNAME IS ONE SURNAME. Derby, November 2026: the squad's
# "C. Taylor" (Charlie, a defender) gave his face to Corey Blackett-Taylor,
# because the name rule let "C. Taylor" drop "Blackett".
check("half a hyphenated surname is not the man",
      with_squad([("DER", "C. Taylor", "face8")],
                 [("DER", "Charlie Taylor"), ("DER", "Corey Blackett-Taylor")]),
      {"Charlie Taylor": "face8", "Corey Blackett-Taylor": None})
check("nor does an initial stand for the second half of one",
      with_squad([("TOT", "L. Williams-Barnett", "face9"), ("TOT", "B. Williams", "face10")],
                 [("TOT", "L. Williams-Barnett")]),
      {"L. Williams-Barnett": "face9"})
check("the same surname written with or without its hyphen is one man",
      with_squad([("BOL", "S. Iling-Junior", "face11"), ("POR", "R. Kavuma McQueen", "face12")],
                 [("BOL", "Samuel Iling Junior"), ("POR", "Ryan Kavuma-McQueen")]),
      {"Samuel Iling Junior": "face11", "Ryan Kavuma-McQueen": "face12"})
check("a hyphenated forename may still be shortened to its initial",
      with_squad([("CRY", "J. Mateta", "face13")], [("CRY", "Jean-Philippe Mateta")]),
      {"Jean-Philippe Mateta": "face13"})
# AND IT IS REBUILT, NOT INHERITED. A photograph carried over from the shipped
# ledger would outlive the transfer that made it wrong.
stale = {"season": "2026-27", "rounds": 1, "fixtures": [1],
         "players": [{"n": "Nobody At All", "c": "VAL", "rds": {"1": 1},
                      "ph": "https://example.invalid/old.png"}]}
B.attach_photos(stale, "LL")
check("a face that no longer joins is dropped, not kept",
      stale["players"][0].get("ph"), None)

# ---- a ledger that will not parse stops the build ------------------------
with tempfile.TemporaryDirectory() as d:
    bad = Path(d) / "x.js"
    bad.write_text("const X = {not json};\n", encoding="utf-8")
    try:
        B.load_shipped(bad)
        FAIL.append("a corrupt ledger was read as empty — the next build would "
                    "have thrown the season away and re-walked the whole fixture list")
    except SystemExit:
        pass
    missing = Path(d) / "none.js"
    check("a ledger that does not exist yet is empty, not an error",
          B.load_shipped(missing)["players"], [])

# ---- appearances, for "booked in X of last 5" ----------------------------
def app(fid, rd, club, player, mins=90, yc=0, rc=0):
    r = row(fid, rd, club, player, yc=yc, rc=rc)
    r["min"] = mins
    return r


ap1 = B.merge(EMPTY, [app(1, 1, "SEV", "A One", yc=1), app(2, 2, "SEV", "A One"),
                      app(3, 3, "SEV", "A One", mins=0),
                      app(4, 3, "SEV", "E Five", mins=0, yc=1)], "2026-27")
apps = {a["n"]: a["r"] for a in ap1["apps"]}
check("an unused substitute is not an appearance", apps["A One"], [1, 2])
check("a player booked from the bench was in the match", apps["E Five"], [3])
# A RE-WALK ADDS NOTHING. The first run after appearances arrived re-reads
# fixtures whose cards are already in the ledger; that must fill in who played
# without doubling a single card.
re = B.merge(ap1, [app(1, 1, "SEV", "A One", yc=1), app(2, 2, "SEV", "A One")], "2026-27")
check("a re-walk does not double appearances",
      {a["n"]: a["r"] for a in re["apps"]}["A One"], [1, 2])
check("nor the card it re-reads",
      [p["rds"] for p in re["players"] if p["n"] == "A One"][0], {"1": 1})
backfill = B.merge({"season": "2026-27", "rounds": 1, "fixtures": [1],
                    "players": [{"n": "A One", "c": "SEV", "rds": {"1": 1}}]},
                   [app(1, 1, "SEV", "A One", yc=1)], "2026-27")
check("a ledger from before appearances picks them up on the re-walk",
      backfill["apps"], [{"c": "SEV", "n": "A One", "r": [1], "f": [0], "m": [90]}])
check("each appearance keeps its minutes, for the price top-up",
      {a["n"]: a["m"] for a in re["apps"]}["A One"], [90, 90])
check("while its card stays at one",
      backfill["players"][0]["rds"], {"1": 1})
long = B.merge(EMPTY, [app(i, i, "SEV", "A One") for i in range(1, 9)], "2026-27")
check("only the last five appearances are kept", long["apps"][0]["r"], [4, 5, 6, 7, 8])

# ---- A ROUND OUT OF ITS ORDER ---------------------------------------------
# Round 9 brought forward to September, round 2 moved back to November. The
# last five are the last five he PLAYED, so the early one ages out like any
# other match and the late one counts as the latest.
WHEN = {("SEV", r): "2026-%02d-%02d" % (m, d) for r, m, d in [
    (1, 8, 15), (9, 9, 2), (3, 9, 5), (4, 9, 12), (5, 9, 19), (6, 9, 26), (7, 10, 3), (2, 11, 4)]}
odd = [app(r, r, "SEV", "A One", yc=1 if r in (9, 2) else 0) for r in (1, 9, 3, 4, 5, 6, 7, 2)]
moved = B.merge(EMPTY, odd, "2026-27", WHEN)
check("the last five by date, not by round number", moved["apps"][0]["r"], [2, 4, 5, 6, 7])
check("and the date the kept ones start from", moved["apps"][0].get("from"), "2026-09-12")
check("a round at a time gives the same as all at once",
      B.merge(B.merge(EMPTY, odd[:5], "2026-27", WHEN), odd[5:], "2026-27", WHEN)["apps"], moved["apps"])
check("a run that drops nothing keeps the date it had",
      B.merge(moved, [], "2026-27", WHEN)["apps"][0].get("from"), "2026-09-12")
check("nothing dropped says no start date",
      B.merge(EMPTY, odd[:4], "2026-27", WHEN)["apps"][0].get("from"), None)
check("a round with no date falls back to the round numbers for him",
      B.merge(EMPTY, odd, "2026-27", {k: v for k, v in WHEN.items() if k[1] != 9})["apps"][0]["r"],
      [4, 5, 6, 7, 9])

check("form reads most recent first",
      B.form_string([1, 2, 3, 5, 6], {"6": 1, "2": 1}), "10010")
check("a second yellow is one booked match, not two",
      B.form_string([4], {"4": 2}), "1")
check("fewer than five is fewer than five", B.form_string([2, 3], {}), "00")


def form_with_squad(players, led, when=None):
    """Run attach_form against a written-out squad file for one league."""
    rows = ",\n".join('  {c:"%s",n:"%s"}' % (c, n) for c, n in players)
    name, konst = B.DATA_FOR["LL"]
    real = B.DATA / name
    keep = real.read_text(encoding="utf-8") if real.exists() else None
    try:
        real.write_text(f"const {konst} = [\n{rows},\n];\n", encoding="utf-8")
        B.attach_form(led, "LL", when)
    finally:
        if keep is None:
            real.unlink()
        else:
            real.write_text(keep, encoding="utf-8")
    return led["form"]


def led_of(apps, players=()):
    return {"season": "2026-27", "rounds": 3, "fixtures": [1], "players": list(players),
            "apps": [{"c": c, "n": n, "r": r} for c, n, r in apps]}


check("the badge is keyed the way the desk spells him",
      form_with_squad([("BIR", "B. Osayi-Samuel")],
                      led_of([("BIR", "Bright Osayi-Samuel", [1, 2, 3])],
                             [{"n": "Bright Osayi-Samuel", "c": "BIR", "rds": {"3": 1}}])),
      {"BIR|B. Osayi-Samuel": "100"})
check("an unbooked regular reads all zeros, not missing",
      form_with_squad([("SEV", "Isaac Romero")], led_of([("SEV", "Isaac Romero", [1, 2])])),
      {"SEV|Isaac Romero": "00"})
check("a squad name matching two men gets no badge",
      form_with_squad([("TOT", "B. Johnson")],
                      led_of([("TOT", "Brennan Johnson", [1]), ("TOT", "Ben Johnson", [2])])),
      {})
split = led_of([("LEE", "A. Stach", [3, 4]), ("LEE", "Anton Stach", [1, 2, 5])],
               [{"n": "A. Stach", "c": "LEE", "rds": {"4": 1}},
                {"n": "Anton Stach", "c": "LEE", "rds": {"5": 1}}])
split["apps"][0]["f"] = [3, 2]
split["apps"][1]["f"] = [2, 0, 3]
check("one man under two feed spellings is one record, not a refusal",
      form_with_squad([("LEE", "A. Stach")], split), {"LEE|A. Stach": "11000"})
check("and his fouls are joined across both spellings",
      split["fouls"], {"LEE|A. Stach": "32302"})
check("the same round under both spellings is one booking, not two",
      form_with_squad([("LEE", "A. Stach")],
                      led_of([("LEE", "A. Stach", [4]), ("LEE", "Anton Stach", [4, 5, 6])],
                             [{"n": "A. Stach", "c": "LEE", "rds": {"4": 1}},
                              {"n": "Anton Stach", "c": "LEE", "rds": {"4": 1}}])),
      {"LEE|A. Stach": "001"})
check("one feed player claimed by two squad names gets no badge",
      form_with_squad([("TOT", "B. Johnson"), ("TOT", "Ben Johnson")],
                      led_of([("TOT", "Ben Johnson", [1])])),
      {})
check("the same club, or no badge",
      form_with_squad([("ATH", "Gorka Guruzeta")], led_of([("SEV", "Gorka Guruzeta", [1])])),
      {})
order = led_of([("SEV", "Isaac Romero", [2, 5, 6, 7, 9])],
               [{"n": "Isaac Romero", "c": "SEV", "rds": {"5": 1, "2": 1}}])
order["apps"][0]["f"] = [4, 1, 2, 3, 5]
check("form reads in the order the matches were played",
      form_with_squad([("SEV", "Isaac Romero")], order, WHEN), {"SEV|Isaac Romero": "10010"})
check("and so do the fouls", order["fouls"], {"SEV|Isaac Romero": "43215"})
two = led_of([("SEV", "I. Romero", [9, 3, 4]), ("SEV", "Isaac Romero", [5, 6, 7])],
             [{"n": "I. Romero", "c": "SEV", "rds": {"9": 1}}])
check("one man under two spellings keeps his last five by date",
      form_with_squad([("SEV", "Isaac Romero")], two, WHEN), {"SEV|Isaac Romero": "00000"})
stale_form = led_of([("SEV", "Isaac Romero", [1])])
stale_form["form"] = {"VAL|Gone": "11111"}
check("form is rebuilt, never inherited",
      form_with_squad([("SEV", "Isaac Romero")], stale_form), {"SEV|Isaac Romero": "0"})

# ---- fouls per appearance, for the "1+ fouls" strip ----------------------
def fapp(fid, rd, player, fouls, mins=90):
    r = app(fid, rd, "SEV", player, mins=mins)
    r["fouls"] = fouls
    return r


fl = B.merge(EMPTY, [fapp(1, 1, "A One", 2), fapp(2, 2, "A One", None),
                     fapp(3, 3, "A One", 1)], "2026-27")
check("fouls ride with the rounds, null read as nought",
      (fl["apps"][0]["r"], fl["apps"][0]["f"]), ([1, 2, 3], [2, 0, 1]))
check("a first walk over every fixture completes the fouls", fl["apps_fouls"], True)
partial = B.merge({"season": "2026-27", "rounds": 2, "fixtures": [1, 2, 9],
                   "players": [], "apps": [{"c": "SEV", "n": "A One", "r": [1, 2]}]},
                  [fapp(3, 3, "A One", 1)], "2026-27")
check("an incremental run over an old ledger does not claim the fouls are complete",
      partial["apps_fouls"], False)
check("and keeps the unknown rounds unknown", partial["apps"][0]["f"], [None, None, 1])
check("a strip with an unknown game is no strip", B.fouls_string([1, 2, 3], [None, 0, 1]), None)
check("fouls read most recent first, capped at one digit",
      B.fouls_string([1, 2, 3, 4], [12, 0, 3, 1]), "1309")
done = B.merge(fl, [fapp(4, 4, "A One", 3)], "2026-27")
check("once complete, an incremental run keeps it complete", done["apps_fouls"], True)

foul_led = led_of([("SEV", "Isaac Romero", [1, 2, 3])])
foul_led["apps"][0]["f"] = [2, 0, 1]
form_with_squad([("SEV", "Isaac Romero")], foul_led)
check("the fouls strip is keyed the way the desk spells him",
      foul_led["fouls"], {"SEV|Isaac Romero": "102"})

# ---- the harvest reads the ledger it is told to skip ---------------------
# The ledger is a script, and the harvest read it as JSON: every run died on
# the comment line and the ledgers stopped at round two or three.
import harvest_apifootball as H  # noqa: E402
with tempfile.TemporaryDirectory() as d:
    led_js = Path(d) / "x_bookings.js"
    led_js.write_text("// Auto-generated.\nconst X = " + json.dumps(
        {"fixtures": [7, 8], "players": [], "apps_fouls": True,
         "apps": [{"c": "SEV", "n": "A One", "r": [1], "f": [2]}]}) + ";\n", encoding="utf-8")
    check("the harvest reads a shipped ledger", H.ledger_skip(led_js), {7, 8})
    old_js = Path(d) / "y_bookings.js"
    old_js.write_text("const Y = " + json.dumps({"fixtures": [7, 8], "players": []}) + ";\n",
                      encoding="utf-8")
    check("a ledger from before appearances is walked again", H.ledger_skip(old_js), set())
    check("no ledger yet skips nothing", H.ledger_skip(Path(d) / "none.js"), set())
    # The build runs when the harvest fails, and writes an empty `apps`. That
    # ledger still has no appearances and must still be walked.
    failed_js = Path(d) / "w_bookings.js"
    failed_js.write_text("const W = " + json.dumps(
        {"fixtures": [7, 8], "players": [], "apps": []}) + ";\n", encoding="utf-8")
    check("an empty appearance list after a failed harvest is walked again",
          H.ledger_skip(failed_js), set())
    # Appearances without fouls per match: one more walk, then never again.
    nofouls = Path(d) / "v_bookings.js"
    nofouls.write_text("const V = " + json.dumps(
        {"fixtures": [7, 8], "players": [],
         "apps": [{"c": "SEV", "n": "A One", "r": [1]}]}) + ";\n", encoding="utf-8")
    check("a ledger with appearances but no fouls is walked again",
          H.ledger_skip(nofouls), set())
    junk = Path(d) / "z_bookings.js"
    junk.write_text("const Z = {not json};\n", encoding="utf-8")
    try:
        H.ledger_skip(junk)
        FAIL.append("a corrupt ledger was read as empty by the harvest")
    except SystemExit:
        pass

# ---- and the shipped ledgers are already folded ----------------------------
# Every build folds, so a committed ledger holding two rows for one man means
# the fold was skipped or broken. Checked against the real files.
for lg, (fname, _konst) in B.OUT_FOR.items():
    path = Path(__file__).resolve().parent / fname
    if not path.exists():
        continue
    led = B.load_shipped(path)
    keys = sorted({(p["c"], p["n"]) for p in led.get("players") or []}
                  | {(a["c"], a["n"]) for a in led.get("apps") or []})
    # The ids the build itself joined on, from both blocks: a check that
    # ignores them would ask the ledger to merge what the build, rightly,
    # refuses to (two different feed ids are never one man by name).
    known = {(a["c"], a["n"]): a["id"] for a in led.get("apps") or [] if a.get("id") is not None}
    known.update({(p["c"], p["n"]): p["id"] for p in led.get("players") or [] if p.get("id") is not None})
    canon = B.identities(keys, known)
    unfolded = sorted(f"{c} {n} -> {canon[(c, n)]}" for c, n in keys if canon[(c, n)] != n)
    check(f"{fname} holds one row per player", unfolded[:3], [])

# ---- one row per player, however the feed spells him ---------------------
# On 24 November 2026 the ledgers held 286 pairs like "Matt Crooks" and
# "M. Crooks": one man, two rows, his cards split and his badge refused.
spell = B.merge(EMPTY, [row(11, 1, "HUL", "Matt Crooks"), row(12, 4, "HUL", "M. Crooks"),
                        row(13, 5, "HUL", "M. Crooks")], "2026-27")
check("two spellings fold into one row", [p["n"] for p in spell["players"]], ["Matt Crooks"])
check("and keep every card", sum(spell["players"][0]["rds"].values()), 3)
check("his appearances fold under the same name", [a["n"] for a in spell["apps"]], ["Matt Crooks"])
check("all three appearances survive", spell["apps"][0]["r"], [1, 4, 5])
again = B.merge(spell, [], "2026-27")
check("folding is stable on a rebuild", again["players"], spell["players"])
# A shipped ledger that already holds both spellings heals on its next build.
split = {"season": "2026-27", "rounds": 5, "fixtures": [11, 12],
         "players": [{"n": "M. Crooks", "c": "HUL", "rds": {"1": 1, "6": 1}},
                     {"n": "Matt Crooks", "c": "HUL", "rds": {"4": 1, "5": 1}}],
         "apps": [{"c": "HUL", "n": "M. Crooks", "r": [1, 6], "f": [2, 1]},
                  {"c": "HUL", "n": "Matt Crooks", "r": [4, 5], "f": [3, 0]}]}
healed = B.merge(split, [], "2026-27")
check("a split ledger heals", [(p["n"], p["rds"]) for p in healed["players"]],
      [("Matt Crooks", {"1": 1, "4": 1, "5": 1, "6": 1})])
check("with its fouls in round order", healed["apps"][0]["f"], [2, 3, 0, 1])
# AMBIGUITY JOINS NOBODY. "J. Smith" could be either written-out Smith.
amb = B.merge(EMPTY, [row(21, 1, "BOU", "J. Smith"), row(22, 2, "BOU", "James Smith"),
                      row(23, 3, "BOU", "John Smith")], "2026-27")
check("an initial matching two players joins neither", len(amb["players"]), 3)
# Two written-out forenames are two people.
two = B.merge(EMPTY, [row(31, 1, "NFO", "Brennan Johnson"), row(32, 2, "NFO", "Ben Johnson")], "2026-27")
check("Brennan and Ben Johnson stay apart", len(two["players"]), 2)
# The feed's id joins spellings the name rule cannot, and different ids never join.
idr = lambda fid, rd, n, pid: dict(row(fid, rd, "BIR", n), player_id=pid)
byid = B.merge(EMPTY, [idr(41, 1, "Paik Seung-Ho", 7), idr(42, 2, "Seung Ho Paik", 7)], "2026-27")
check("the same feed id is one player", len(byid["players"]), 1)
check("and the row keeps the id", byid["players"][0].get("id"), 7)
apart = B.merge(EMPTY, [idr(51, 1, "J. Smith", 8), idr(52, 2, "James Smith", 9)], "2026-27")
check("different feed ids never join by name", len(apart["players"]), 2)
# Different clubs are different players, whatever the name.
clubs = B.merge(EMPTY, [row(61, 1, "ARS", "Ben White"), row(62, 2, "BHA", "B. White")], "2026-27")
check("the same name at two clubs stays two rows", len(clubs["players"]), 2)

# THE BEST MATCH WINS, A TIE JOINS NOBODY. Derby, December 2026: "C.
# Blackett-Taylor" matched Corey Blackett-Taylor (two words shared) and
# Charlie Taylor (one), so the old any-single-match rule joined neither.
der = B.merge(EMPTY, [row(71, 2, "DER", "Corey Blackett-Taylor"), row(72, 8, "DER", "C. Blackett-Taylor"),
                      row(73, 4, "DER", "Charlie Taylor"), row(74, 9, "DER", "C. Taylor")], "2026-27")
der_rows = {p["n"]: p["rds"] for p in der["players"]}
check("the two Blackett-Taylor spellings are one row",
      der_rows.get("Corey Blackett-Taylor"), {"2": 1, "8": 1})
check("Charlie Taylor keeps his own card", der_rows.get("Charlie Taylor"), {"4": 1})
check("an initial and a surname shared by two men still joins nobody",
      der_rows.get("C. Taylor"), {"9": 1})
check("and nothing is lost", sum(sum(v.values()) for v in der_rows.values()), 4)

# THE VERDICT GOES LAST. It used to sit above the "one row per player"
# block, so every check below it could fail without failing the run.
if FAIL:
    print("FAIL")
    for f in FAIL:
        print("  -", f)
    sys.exit(1)
print(f"bookings ledger OK: {5 + 21 + 33 + 14 + 4 + 4 + 4 + 9} checks — second yellows counted once, the "
      "merge keeps earlier rounds and never doubles a fixture, unbooked players "
      "stay out, the last five are the last five played, a face is attached "
      "only to the man it belongs to, appearances survive a re-walk, the "
      "last-5 badge joins one man or none, one player is one row however the feed "
      "spells him (and an ambiguous name joins nobody), and the harvest can read the ledger")
