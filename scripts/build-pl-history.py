#!/usr/bin/env python3
"""Each Premier League player's league yellows and minutes in the two seasons
before this one, for the history rate (PLDCore.historyRate).

    python3 -I scripts/build-pl-history.py 2026-27

THE DECISION (owner, 22 December 2026; tested in research/form-history). A
player's price is his yellows over THIS season plus the previous two full
seasons, pulled towards his position's average with HISTORY_K games. On ten
seasons it beat this season alone in every unseen season, 2021-22 to 2025-26.

Reads the public FPL archive (github.com/vaastav/Fantasy-Premier-League,
players_raw.csv per season; used with a link back). Writes data/pl_history.json:
{"for": "2026-27", "seasons": [...], "players": {fpl code: [yellows, minutes]}}.
FPL's `code` is the same player across seasons and is what the live bootstrap
carries, so scripts/league-yellows.mjs joins it to the desk's rows.

RUN ONCE A SEASON, in the summer, with the new season's name. A file built for
another season is refused by scripts/check-pl-history.mjs, so a stale history
cannot quietly price a new season.
"""
import csv, io, json, sys, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
season = sys.argv[1] if len(sys.argv) > 1 else "2026-27"
start = int(season[:4])
prev = [f"{y}-{str(y + 1)[2:]}" for y in (start - 2, start - 1)]
BASE = "https://raw.githubusercontent.com/vaastav/Fantasy-Premier-League/master/data/{}/players_raw.csv"
out = {}
for s in prev:
    with urllib.request.urlopen(BASE.format(s), timeout=60) as r:
        rows = list(csv.DictReader(io.StringIO(r.read().decode("utf-8", "replace"))))
    if len(rows) < 400:
        sys.exit(f"ERROR: {s} has {len(rows)} players, not a Premier League season. Nothing written.")
    for p in rows:
        y, m = int(float(p.get("yellow_cards") or 0)), int(float(p.get("minutes") or 0))
        if m <= 0:
            continue
        a = out.setdefault(p["code"], [0, 0])
        a[0] += y; a[1] += m
    print(f"{s}: {len(rows)} players")
(ROOT / "data" / "pl_history.json").write_text(
    json.dumps({"for": season, "seasons": prev, "players": out}, separators=(",", ":")) + "\n")
print(f"data/pl_history.json: {len(out)} players with minutes in {', '.join(prev)}")
