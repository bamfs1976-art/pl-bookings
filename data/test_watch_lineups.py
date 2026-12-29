#!/usr/bin/env python3
"""Tests for the line-up watcher: `python3 data/test_watch_lineups.py` (in CI).

No key and no network: the clock, the feed and the sleep are all passed in.
"""
import datetime as dt
import sys
import tempfile
from pathlib import Path

DATA = Path(__file__).resolve().parent
sys.path.insert(0, str(DATA))
import harvest_apifootball as H  # noqa: E402
import watch_lineups as W  # noqa: E402

passed = 0


def t(name, cond, detail=""):
    global passed
    assert cond, f"{name}: {detail}"
    passed += 1
    print("  ok - " + name)


def at(hhmm):
    h, m = hhmm.split(":")
    return dt.datetime(2026, 12, 29, int(h), int(m), tzinfo=dt.timezone.utc)


def sheet(tag="a"):
    xi = [f"{tag}{i}" for i in range(11)]
    return {"AAA": {"start": xi, "sub": ["s1"]}, "BBB": {"start": xi, "sub": []}}


# ---- which matches are asked about ------------------------------------------
KO = {"1": at("19:45"), "2": at("20:00"), "3": at("20:15"), "4": at("23:00")}
t("nothing is asked about before the last hour", W.due(KO, at("18:44")) == [])
t("a match is asked about from an hour before kick-off", W.due(KO, at("18:45")) == ["1"])
t("a match that has kicked off is not asked about", W.due(KO, at("19:45")) == ["2", "3"])
t("a match with a sheet is left alone", W.due(KO, at("18:55"), {"1"}) == [])
t("until one more look for a late change", W.due(KO, at("19:30"), {"1", "2", "3"}) == ["1"])

# ---- when to publish --------------------------------------------------------
A, B = sheet("a"), sheet("b")
t("no new sheet, nothing to publish", not W.ready(KO, {}, {}, at("19:30")))
t("an unchanged sheet is not published again", not W.ready(KO, {"1": A}, {"1": A}, at("19:30")))
t("a new sheet waits for matches kicking off soon after", not W.ready(KO, {}, {"1": A}, at("18:50")))
t("it goes once all of that group are in",
  W.ready(KO, {}, {"1": A, "2": A, "3": A}, at("18:55")))
t("it goes half an hour before kick-off whatever is missing",
  W.ready(KO, {}, {"1": A}, at("19:15")))
t("a match much later does not hold it back",
  W.ready({"1": KO["1"], "4": KO["4"]}, {}, {"1": A}, at("18:46")))
t("a late correction goes straight away", W.ready(KO, {"1": A}, {"1": B}, at("19:30")))
t("a sheet dropping out of the file is not news", not W.ready(KO, {"1": A}, {}, at("19:30")))

# ---- what the file holds ----------------------------------------------------
kept = W.merge(KO, {"1": A, "9": A}, {"2": B}, at("19:50"))
t("a match being played keeps its sheet, an unknown one goes", sorted(kept) == ["1", "2"], kept)
t("a match over two hours old is dropped", "1" not in W.merge(KO, {"1": A}, {}, at("21:50")))
t("the newest sheet wins", W.merge(KO, {"1": A}, {"1": B}, at("19:00"))["1"] == B)

# ---- how long to sleep ------------------------------------------------------
end = at("23:30")
t("ten minutes between looks in the last hour", W.nap(KO, at("19:00"), end) == 600)
t("sleeps until the last hour opens", W.nap(KO, at("18:30"), end) == 15 * 60)
t("never sleeps past half an hour, so moved kick-offs are seen",
  W.nap(KO, at("12:00"), end) == 1800)
t("stops when nothing kicks off before the end",
  W.nap({"4": at("23:00")}, at("12:00"), at("17:30")) is None)
t("stops at the end of its time", W.nap(KO, end, end) is None)
t("does not sleep over the end", W.nap(KO, at("19:00"), at("19:05")) == 300)

# ---- the file it reads back is the file the harvester writes ----------------
odd = {"7": {"AAA": {"start": ['O\'Shea "x"', "Ñ{start:"] + ["p"] * 9, "sub": []},
             "BBB": {"start": ["q"] * 11, "sub": ["z"]}}}
real = H.DATA
with tempfile.TemporaryDirectory() as d:
    H.DATA = Path(d)
    try:
        H.emit_lineups(odd, "now")
        t("the published file reads back exactly", W.read_sheets(Path(d) / "lineups.js") == odd)
        t("no file reads as no sheets", W.read_sheets(Path(d) / "none.js") == {})
    finally:
        H.DATA = real

# ---- the loop, start to finish, on a pretend clock --------------------------
clock = [at("17:00")]
asked, wrote = [], []
sheets_from = {"1": at("18:50"), "2": at("19:05"), "3": at("19:20")}


def fake_fetch(ids):
    asked.append((clock[0], tuple(ids)))
    if clock[0] < at("18:50"):
        raise RuntimeError("feed down")
    return {i: A for i in ids if clock[0] >= sheets_from[i]}


def fake_sleep(s):
    clock[0] += dt.timedelta(seconds=s)


KO3 = {k: KO[k] for k in "123"}
disk = {}


def run_once():
    def write(s):
        disk.clear()
        disk.update(s)
        wrote.append((clock[0], sorted(s)))
    return W.watch(at("22:30"), kickoffs=lambda: KO3, fetch=fake_fetch,
                   released=lambda: dict(disk), write=write,
                   sleep=fake_sleep, now=lambda: clock[0])


t("a failed look does not end the watch, and sheets are published", run_once() is True)
t("the first release lands before the first kick-off",
  wrote[0][0] <= KO["1"] - dt.timedelta(minutes=20), wrote)
while run_once():
    pass
t("every match is published before it starts",
  all(any(i in s and when < KO[i] for when, s in wrote) for i in "123"), wrote)
t("three kick-offs in half an hour take at most two releases", len(wrote) <= 2, wrote)
t("it finishes once the last match has started", clock[0] <= at("20:45"), clock)
t("a match costs three or so looks, not seven",
  all(sum(i in ids for _, ids in asked) <= 4 for i in "123"), asked)
t("no match is asked about outside its last hour",
  all(when >= KO[i] - W.WINDOW and when < KO[i] for when, ids in asked for i in ids))

# ---- it covers all four desks -----------------------------------------------
t("all four leagues are watched", sorted(W.LEAGUES) == ["EFLC", "LL", "PL", "SA"])
for code in W.LEAGUES:
    n = len(W.read_kickoffs([code]))
    t(f"{code} kick-off times are read from its fixture file", n >= 300 or n > 0, n)

print(f"\n{passed} checks passed")
