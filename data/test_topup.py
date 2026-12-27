#!/usr/bin/env python3
"""Tests for the price top-up: `python3 data/test_topup.py` (wired into CI).

The season summary the price files are built from lags the card-by-card
record by a day or more. data/topup_cards.py closes that gap. These pin what
it may and may not do, and that the shipped files carry no gap.
"""
import sys
from pathlib import Path

DATA = Path(__file__).resolve().parent
sys.path.insert(0, str(DATA))
import topup_cards as T  # noqa: E402

passed = 0


def t(name, cond, detail=""):
    global passed
    assert cond, f"{name}: {detail}"
    passed += 1
    print("  ok - " + name)


FIX = [{"id": 1, "d": "2026-11-01", "r": 11, "h": "AAA", "a": "BBB", "st": "FT"},
       {"id": 2, "d": "2026-11-08", "r": 12, "h": "BBB", "a": "AAA", "st": "FT"}]
LEDGER = {"apps": [{"c": "AAA", "n": "John Booked", "r": [11, 12], "f": [1, 3], "m": [90, 70]}]}


def row(**kw):
    r = {"c": "AAA", "n": "J. Booked", "b": "PL", "min": 900, "yc": 1, "rc": 0,
         "y": 0.1, "f": 1.0, "fw": 0.5, "r": 1.2}
    r.update(kw)
    return r


ev = {"1": [{"c": "AAA", "n": "John Booked", "k": "Y"}], "2": [{"c": "AAA", "n": "John Booked", "k": "Y"}]}

ch = T.plan([row()], ev, FIX, LEDGER, "PL", False)
c = ch.get(("AAA", "J. Booked"), {})
t("a booking the summary lacks is added", c.get("yc") == 2, c)
t("with the minutes of that game from the ledger", c.get("min") == 970, c)
t("and its fouls in the foul rate", abs(c.get("f") - round((1.0 * 900 / 90 + 3) / 970 * 90, 3)) < 1e-9, c)
t("the risk score is recomputed as 2y + f", abs(c["r"] - round(2 * c["y"] + c["f"], 3)) < 1e-9, c)

t("a row already level is left alone", T.plan([row(yc=2)], ev, FIX, LEDGER, "PL", False) == {})
t("a row ahead of the record is left alone", T.plan([row(yc=3)], ev, FIX, LEDGER, "PL", False) == {})

ch = T.plan([row(b="EFL", sc=1, sm=900)], ev, FIX, LEDGER, "PL", True)
c = ch.get(("AAA", "J. Booked"), {})
t("a last-season row keeps its season, only the this-season counters move",
  "yc" not in c and c.get("sc") == 2 and c.get("sm") == 970, c)

ev2 = {"2": [{"c": "AAA", "n": "John Booked", "k": "Y2"}], "1": [{"c": "AAA", "n": "John Booked", "k": "Y"}]}
c = T.plan([row()], ev2, FIX, LEDGER, "PL", False).get(("AAA", "J. Booked"), {})
t("a second yellow counts as a yellow and a red, as the summary counts it",
  c.get("yc") == 2 and c.get("rc") == 1, c)

evd = {"1": [{"c": "AAA", "n": "John Booked", "k": "Y"}, {"c": "AAA", "n": "James Booked", "k": "Y"}],
       "2": [{"c": "AAA", "n": "John Booked", "k": "Y"}]}
t("a name that could be two players is not topped up",
  T.plan([row()], evd, FIX, LEDGER, "PL", False) == {})

c = T.plan([row()], ev, FIX, {"apps": []}, "PL", False).get(("AAA", "J. Booked"), {})
t("with no minutes on record, a booked game counts as a full match", c.get("min") == 990, c)

# THE LOW-SAMPLE FLAG FOLLOWS THE MINUTES. On 27 December 2026 M. Bard went from
# 164 minutes to 254 here, past the floor of 201, and kept the flag he had at
# 164, so the desk gave him no price. Four players on two other desks had the
# same stale flag and nothing caught them.
full = row(n="Ever Present", min=1530, ls=False)      # sets the floor at 201
LOW = {"apps": [{"c": "AAA", "n": "John Booked", "r": [12], "f": [3], "m": [90]}]}
ch = T.plan([full, row(min=164, ls=True)], ev, FIX, LOW, "PL", False)
c = ch.get(("AAA", "J. Booked"), {})
t("a top-up past the floor clears the low-sample flag", c.get("min") == 254 and c.get("ls") is False, c)
t("and touches nobody else", list(ch) == [("AAA", "J. Booked")], ch)
c = T.plan([full, row(min=100, ls=True)], ev, FIX, LOW, "PL", False).get(("AAA", "J. Booked"), {})
t("a top-up still short of the floor keeps the flag", c.get("min") == 190 and "ls" not in c, c)
c = T.plan([full, row(yc=2, min=254, ls=True)], ev, FIX, LOW, "PL", False)
t("a stale flag on a row already level is put right", c == {("AAA", "J. Booked"): {"ls": False}}, c)
c = T.plan([full, row(n="Edge", min=201, yc=0, ls=False), row(n="J. Booked", min=1530, ls=False)],
           ev, FIX, LOW, "PL", False)
t("when the busiest player's minutes rise, the floor rises with them",
  c.get(("AAA", "Edge")) == {"ls": True}, c)
c = T.plan([full, row(b="EFL", min=434, sc=1, sm=100, ls=True)], ev, FIX, LOW, "PL", True)
t("a last-season row's flag is not judged by this season's floor",
  "ls" not in c.get(("AAA", "J. Booked"), {}), c)

src = '  {c:"AAA",n:"J. Booked",p:"DF",min:900,yc:1,rc:0,y:0.1,f:1.0,fw:0.5,r:1.2,ls:false,b:"PL",ph:"x"},\n  {c:"AAA",n:"Other",min:5,yc:0},'
new, done = T.apply(src, {("AAA", "J. Booked"): {"yc": 2, "min": 970}})
t("only the named fields on the named row are rewritten",
  done == 1 and 'min:970,yc:2,rc:0,y:0.1' in new and new.split("\n")[1] == src.split("\n")[1], new)

# J. Giménez left Atlético for Deportivo and his La Liga row held 3 cards in 215
# minutes while his own season counter said 4 in 1,094. Clearing his flag would
# have priced him at nearly four times his real rate.
c = T.plan([full, row(yc=3, min=215, sc=4, sm=1094, ls=True)], ev, FIX, LOW, "PL", True)
t("a row missing part of its own season keeps its flag", c == {}, c)

new, done = T.apply(src, {("AAA", "J. Booked"): {"ls": True}})
t("the flag is rewritten in the file", done == 1 and 'r:1.2,ls:true,b:"PL"' in new, new)

# THE SHIPPED FILES CARRY NO GAP. Every workflow that changes either side runs
# the top-up before it commits, so a file trailing the record means one of
# them stopped doing so.
# The Premier League file is levelled once a day, before its model is rebuilt
# (see topup_cards.py), so between refreshes it may trail by design.
for code, (data, konst, basis, has_sc, evf, evc, ledf, fxf, fxc) in T.LEAGUES.items():
    if code == "PL":
        continue
    paths = [DATA / data, DATA / evf, DATA / ledf, DATA / fxf]
    if not all(p.exists() for p in paths):
        continue
    rows = T.P.js_array(paths[0].read_text(encoding="utf-8"), konst)
    events = T.load_obj(paths[1])
    fixtures = T.P.js_array(paths[3].read_text(encoding="utf-8"), fxc)
    gap = T.plan(rows, events, fixtures, T.load_obj(paths[2]), basis, has_sc)
    t(f"{data} is level with the card-by-card record", not gap,
      f"{len(gap)} row(s) trail it, e.g. {list(gap.items())[:3]}; run data/topup_cards.py")

print(f"\ntopup OK: {passed} checks")
